import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import type { ProactiveCue } from "../../src/main/chat/prompt";
import { describeNight, LifeEngine } from "../../src/main/life/engine";
import { DEFAULT_LIFE, type LifeNotice, type LifeSettings } from "../../src/shared/life";
import type { Happening } from "../../src/shared/presets";

function setup(opts: { settings?: Partial<LifeSettings>; bedtime?: Partial<LifeSettings["bedtime"]>; canSpeak?: boolean; files?: string; presets?: boolean } = {}) {
    const dir = opts.files ?? mkdtempSync(join(tmpdir(), "phrolova-life-engine-"));
    let settings: LifeSettings = { ...DEFAULT_LIFE, ...opts.settings, bedtime: { ...DEFAULT_LIFE.bedtime, ...opts.bedtime } };
    const spoken: { cue: ProactiveCue; count: boolean; turn: number }[] = [];
    const notices: LifeNotice[] = [];
    const dims: number[] = [];
    const events: string[] = [];
    let screenOffs = 0;
    let comeOvers = 0;
    let turn = 0;
    const presets: Happening[] = [];
    const t = {
        /** Her pre-made lines asked for */
        presets,
        canSpeak: opts.canSpeak ?? true,
        settings: () => settings,
        spoken,
        notices,
        dims,
        events,
        screenOffs: () => screenOffs,
        comeOvers: () => comeOvers,
        engine: null as unknown as LifeEngine,
        /** Her reply to a turn: a sentence, then the end */
        reply(turnId: number, text: string, reason: "done" | "silent" | "error" | "interrupted" = "done") {
            if (text) t.engine.onChatEvent({ type: "sentence", turnId, index: 0, display: text, speak: text, emotion: "平静", action: null, goTo: null, doIt: null });
            t.engine.onChatEvent({ type: "end", turnId, reason });
        },
        tick(at: string, idleSec = 5, extra: { meeting?: boolean; busy?: boolean } = {}) {
            t.engine.tick({ now: new Date(at), idleSec, meeting: !!extra.meeting, busy: !!extra.busy });
        }
    };
    t.engine = new LifeEngine({
        statePath: opts.files ? join(dir, "life-state.json") : null,
        remindersPath: opts.files ? join(dir, "提醒.json") : null,
        getSettings: () => settings,
        saveSettings: (s) => (settings = s),
        out: {
            speak: (cue, o) => {
                if (!t.canSpeak) return null;
                spoken.push({ cue, count: o.count, turn: ++turn });
                return turn;
            },
            ...(opts.presets
                ? {
                      preset: (what: Happening) => {
                          presets.push(what);
                          return `预设：${what.kind}${what.kind === "bedtime" ? `.${what.step}` : ""}`;
                      }
                  }
                : {}),
            notice: (n) => notices.push(n),
            dim: (v) => dims.push(v),
            screenOff: () => screenOffs++,
            comeOver: () => comeOvers++,
            logEvent: (text) => events.push(text),
            changed: () => undefined
        }
    });
    return t;
}

describe("her promises", () => {
    it("keeps a reminder from her reply and brings it up on time, with a notification in her words", () => {
        const t = setup();
        t.engine.onCommands([{ kind: "remind", at: "2026-12-07T15:00", text: "交作业" }], new Date("2026-12-07T10:00:00"));
        expect(t.engine.status(new Date("2026-12-07T10:00:00")).reminders.map((r) => r.text)).toEqual(["交作业"]);
        expect(t.engine.context(new Date("2026-12-07T10:00:00"))).toContain("你记着的约定：12月7日 15:00 提醒「交作业」。");
        t.tick("2026-12-07T14:59:30");
        expect(t.spoken).toEqual([]);
        t.tick("2026-12-07T15:00:00");
        expect(t.spoken).toEqual([{ cue: { reason: "reminder", kind: "remind", text: "交作业", at: "2026-12-07T15:00", lateMs: 0 }, count: false, turn: 1 }]);
        t.reply(1, "……三点了。作业，交了吗。");
        expect(t.notices).toEqual([{ kind: "reminder", text: "……三点了。作业，交了吗。", level: "notify", turnId: 1 }]);
        // brought up once
        t.tick("2026-12-07T15:00:30");
        expect(t.spoken).toHaveLength(1);
        expect(t.engine.status(new Date("2026-12-07T15:01:00")).reminders).toEqual([]);
    });

    it("in a meeting, or when she can't speak, the reminder goes out as a plain notification", () => {
        const t = setup();
        t.engine.onCommands([{ kind: "remind", at: "2026-12-07T15:00", text: "开会" }], new Date("2026-12-07T10:00:00"));
        t.tick("2026-12-07T15:00:00", 5, { meeting: true });
        expect(t.spoken).toEqual([]);
        expect(t.notices).toEqual([{ kind: "reminder", text: "提醒：开会", level: "notify" }]);

        const mute = setup({ canSpeak: false });
        mute.engine.onCommands([{ kind: "remind", at: "2026-12-07T15:00", text: "喝水" }], new Date("2026-12-07T10:00:00"));
        mute.tick("2026-12-07T15:00:00");
        expect(mute.notices).toEqual([expect.objectContaining({ text: "提醒：喝水", level: "notify" })]);
    });

    it("waits for her to finish talking, then gives up after 10 minutes and notifies", () => {
        const t = setup();
        t.engine.onCommands([{ kind: "remind", at: "2026-12-07T15:00", text: "交作业" }], new Date("2026-12-07T10:00:00"));
        t.tick("2026-12-07T15:00:00", 5, { busy: true });
        t.tick("2026-12-07T15:05:00", 5, { busy: true });
        expect(t.notices).toEqual([]);
        t.tick("2026-12-07T15:10:00", 5, { busy: true });
        expect(t.notices).toEqual([expect.objectContaining({ text: "提醒：交作业" })]);
        expect(t.spoken).toEqual([]);
    });

    it("asks what she meant to ask only when you are here", () => {
        const t = setup();
        t.engine.onCommands([{ kind: "ask", at: "2026-12-07T20:00", text: "面试怎么样" }], new Date("2026-12-07T10:00:00"));
        t.tick("2026-12-07T20:00:00", 600);
        expect(t.spoken).toEqual([]);
        t.tick("2026-12-07T21:30:00", 5);
        expect(t.spoken[0]!.cue).toMatchObject({ reason: "reminder", kind: "ask", text: "面试怎么样" });
        t.reply(1, "……面试，怎么样了？");
        // a question in the chat is enough: no notification
        expect(t.notices).toEqual([expect.objectContaining({ level: "say" })]);
    });

    it("doesn't take reminders when that right is off", () => {
        const t = setup({ settings: { reminders: false } });
        t.engine.onCommands([{ kind: "remind", at: "2026-12-07T15:00", text: "交作业" }], new Date("2026-12-07T10:00:00"));
        expect(t.engine.status(new Date("2026-12-07T10:00:00")).reminders).toEqual([]);
    });
});

describe("bedtime through her", () => {
    it("speaks each step, notifies from 20 minutes past, dims, and turns the display off in strict mode", () => {
        const t = setup({ bedtime: { enabled: true, level: "strict" } });
        for (let ms = new Date("2026-12-07T23:59:30").getTime(); ms < new Date("2026-12-08T01:31:00").getTime(); ms += 30_000) {
            t.engine.tick({ now: new Date(ms), idleSec: 5, meeting: false, busy: false });
            // she finishes each reply right away
            const last = t.spoken[t.spoken.length - 1];
            if (last && !t.notices.some((n) => n.turnId === last.turn)) t.reply(last.turn, `第${last.turn}句`);
        }
        expect(t.spoken.map((s) => (s.cue.reason === "bedtime" ? [s.cue.step, s.cue.minutesPast, s.count] : null))).toEqual([
            ["soon", -30, false],
            ["now", 0, false],
            ["late", 20, false],
            ["last", 60, false]
        ]);
        expect(t.comeOvers()).toBe(1);
        expect(t.notices.map((n) => [n.level, n.text, n.action])).toEqual([
            ["say", "第1句", undefined],
            ["say", "第2句", undefined],
            ["notify", "第3句", "snooze"],
            ["screen_off", "第4句", "snooze"]
        ]);
        expect(t.screenOffs()).toBe(1);
        expect(t.dims[0]).toBe(0.15);
        expect(Math.max(...t.dims)).toBe(0.4);
        expect(t.engine.status(new Date("2026-12-08T01:31:00")).dimming).toBe(true);
    });

    it("「今晚不催」 from her reply undims and stops the night", () => {
        const t = setup({ bedtime: { enabled: true } });
        for (let ms = new Date("2026-12-08T00:29:30").getTime(); ms < new Date("2026-12-08T00:52:00").getTime(); ms += 30_000) {
            t.engine.tick({ now: new Date(ms), idleSec: 5, meeting: false, busy: false });
        }
        expect(t.dims[t.dims.length - 1]).toBeGreaterThan(0);
        t.engine.onCommands([{ kind: "skip_tonight" }], new Date("2026-12-08T00:52:00"));
        expect(t.dims[t.dims.length - 1]).toBe(0);
        expect(t.engine.context(new Date("2026-12-08T00:53:00"))).toContain("对方说过今晚别催睡觉，你答应了：今晚不再催对方去睡。别的话想说就说。");
        const before = t.spoken.length;
        t.tick("2026-12-08T01:40:00");
        expect(t.spoken.length).toBe(before);
    });

    it("a bedtime she suggests waits for your yes, then turns bedtime on", () => {
        const t = setup();
        t.engine.onCommands([{ kind: "bedtime", weekday: "00:30", weekend: "01:30" }], new Date("2026-12-07T22:00:00"));
        expect(t.notices).toEqual([expect.objectContaining({ kind: "bedtime", action: "rights", text: "弗洛洛提议你工作日 0:30、周末 1:30睡。点这里确认，才算数。" })]);
        expect(t.engine.status(new Date("2026-12-07T22:00:00")).proposal).toMatchObject({ weekday: "00:30", weekend: "01:30" });
        expect(t.engine.context(new Date("2026-12-07T22:00:00"))).toContain("你提议的睡觉时间（工作日 0:30、周末 1:30）还在等对方确认。");
        expect(t.settings().bedtime.enabled).toBe(false);
        t.engine.answerProposal(true);
        expect(t.settings().bedtime).toMatchObject({ enabled: true, weekday: "00:30", weekend: "01:30" });
        expect(t.events).toEqual(["对方确认了你提议的睡觉时间：工作日 0:30、周末 1:30。"]);
        expect(t.engine.status(new Date("2026-12-07T22:00:00")).proposal).toBeNull();
    });

    it("when she can't speak live, her pre-made lines say each step; the notifications carry them", () => {
        const t = setup({ bedtime: { enabled: true, level: "strict" }, canSpeak: false, presets: true });
        for (let ms = new Date("2026-12-07T23:59:30").getTime(); ms < new Date("2026-12-08T01:31:00").getTime(); ms += 30_000) {
            t.engine.tick({ now: new Date(ms), idleSec: 5, meeting: false, busy: false });
        }
        expect(t.spoken).toEqual([]);
        expect(t.presets).toEqual([
            { kind: "bedtime", step: "soon" },
            { kind: "bedtime", step: "now" },
            { kind: "bedtime", step: "late" },
            { kind: "bedtime", step: "last" }
        ]);
        // said out loud: no notification for the first two; the later ones in her words
        expect(t.notices.map((n) => [n.level, n.text, n.action])).toEqual([
            ["notify", "预设：bedtime.late", "snooze"],
            ["screen_off", "预设：bedtime.last", "snooze"]
        ]);
        expect(t.screenOffs()).toBe(1);
    });

    it("putting bedtime off, or 「今晚别管我」: a word from her, once", () => {
        const t = setup({ bedtime: { enabled: true }, presets: true });
        for (let ms = new Date("2026-12-08T00:29:30").getTime(); ms < new Date("2026-12-08T00:52:00").getTime(); ms += 30_000) {
            t.engine.tick({ now: new Date(ms), idleSec: 5, meeting: false, busy: false });
            const last = t.spoken[t.spoken.length - 1];
            if (last && !t.notices.some((n) => n.turnId === last.turn)) t.reply(last.turn, "去睡吧");
        }
        expect(t.engine.snooze(new Date("2026-12-08T00:52:00"))).toBe(true);
        expect(t.presets).toEqual([{ kind: "snooze" }]);
        t.engine.setSkipTonight(true, new Date("2026-12-08T00:53:00"));
        t.engine.setSkipTonight(true, new Date("2026-12-08T00:54:00"));
        expect(t.presets).toEqual([{ kind: "snooze" }, { kind: "tonight_off" }]);
        // taking it back says nothing
        t.engine.setSkipTonight(false, new Date("2026-12-08T00:55:00"));
        expect(t.presets).toHaveLength(2);
    });

    it("notes the night in her memory the next day", () => {
        expect(
            describeNight({ night: "2026-12-07", time: "00:30", bedAt: new Date("2026-12-08T00:30:00").getTime(), lastActive: new Date("2026-12-08T01:42:00").getTime(), nudges: 3, snoozes: 1, skip: false })
        ).toBe("12月7日晚上，对方定的睡觉时间是 0:30，过了点还在用电脑，最后一次是 01:42，你催了 3 次，对方推迟了 1 次。");
    });
});

describe("focus and getting up, through her", () => {
    it("focus from her reply: quiet context, then she calls you when it is over", () => {
        const t = setup();
        t.engine.onCommands([{ kind: "focus", minutes: 50 }], new Date("2026-12-07T10:00:00"));
        expect(t.engine.focusing(new Date("2026-12-07T10:20:00"))).toBe(true);
        expect(t.engine.context(new Date("2026-12-07T10:20:00"))).toContain("对方正在专注做事，还剩约 30 分钟（一共 50 分钟）。对方不找你时，不要打扰。");
        t.tick("2026-12-07T10:50:00");
        expect(t.spoken.map((s) => s.cue)).toEqual([{ reason: "break", kind: "focus_end", minutes: 50 }]);
        expect(t.spoken[0]!.count).toBe(false);
    });

    it("the sitting nudge counts toward her day and is dropped if she can't say it", () => {
        const t = setup({ settings: { sitMinutes: 60 } });
        for (let ms = new Date("2026-12-07T09:00:00").getTime(); ms <= new Date("2026-12-07T10:00:00").getTime(); ms += 30_000) {
            t.engine.tick({ now: new Date(ms), idleSec: 5, meeting: false, busy: false });
        }
        expect(t.spoken.map((s) => [s.cue, s.count])).toEqual([[{ reason: "break", kind: "sit", minutes: 60 }, true]]);
        const mute = setup({ settings: { sitMinutes: 60 }, canSpeak: false });
        for (let ms = new Date("2026-12-07T09:00:00").getTime(); ms <= new Date("2026-12-07T10:00:00").getTime(); ms += 30_000) {
            mute.engine.tick({ now: new Date(ms), idleSec: 5, meeting: false, busy: false });
        }
        expect(mute.notices).toEqual([]);
        // with her pre-made lines, she still says something
        const lines = setup({ settings: { sitMinutes: 60 }, canSpeak: false, presets: true });
        for (let ms = new Date("2026-12-07T09:00:00").getTime(); ms <= new Date("2026-12-07T10:00:00").getTime(); ms += 30_000) {
            lines.engine.tick({ now: new Date(ms), idleSec: 5, meeting: false, busy: false });
        }
        expect(lines.presets).toEqual([{ kind: "sit" }]);
        expect(lines.notices).toEqual([]);
    });

    it("focus to the second, or counting up; what you studied goes into the record, and survives a restart", () => {
        const dir = mkdtempSync(join(tmpdir(), "phrolova-life-studied-"));
        const t = setup({ files: dir });
        // 25 minutes 30 seconds, run in full
        t.engine.startFocus(25.5, new Date("2026-12-07T10:00:00"));
        expect(t.events).toEqual(["对方开始专注 25 分 30 秒，你陪着，不打扰。"]);
        expect(t.engine.status(new Date("2026-12-07T10:00:00")).focusTotal).toBe(25.5 * 60_000);
        t.tick("2026-12-07T10:25:30");
        expect(t.events[1]).toBe("对方专注满了 25 分 30 秒。");
        expect(t.engine.status(new Date("2026-12-07T10:26:00")).studied.today).toBe(1530);
        // counting up: no set length, ended by hand, the pause left out
        t.engine.startFocus(0, new Date("2026-12-07T11:00:00"), true);
        expect(t.events[2]).toBe("对方开始专注（不定时，学完自己结束），你陪着，不打扰。");
        const st = t.engine.status(new Date("2026-12-07T11:00:00"));
        expect([st.focusOpen, st.focusTotal]).toEqual([true, 240 * 60_000]);
        t.engine.controlFocus("pause", new Date("2026-12-07T11:30:00"));
        t.engine.controlFocus("resume", new Date("2026-12-07T11:40:00"));
        // nothing to add to a focus that counts up
        t.engine.controlFocus("extend", new Date("2026-12-07T11:41:00"), 5);
        expect(t.engine.status(new Date("2026-12-07T11:41:00")).focusTotal).toBe(240 * 60_000);
        expect(t.engine.context(new Date("2026-12-07T11:50:00"))).toContain("对方正在专注做事（不定时，已经 40 分钟）。对方不找你时，不要打扰。");
        t.engine.endFocus(new Date("2026-12-07T12:15:00"));
        expect(t.events[3]).toBe("对方结束了专注，一共专注了 1 小时 5 分钟。");
        // ended early: only the time it ran
        t.engine.startFocus(50, new Date("2026-12-08T09:00:00"));
        t.engine.endFocus(new Date("2026-12-08T09:20:00"));
        expect(t.events[5]).toBe("对方提前结束了专注：原定 50 分钟，专注了 20 分钟。");
        const after = setup({ files: dir }).engine.status(new Date("2026-12-08T10:00:00")).studied;
        expect(after).toEqual({ today: 1200, week: 1530 + 3900 + 1200, streak: 2, days: [0, 0, 0, 0, 0, 1530 + 3900, 1200] });
    });

    it("remembers focus time, tonight and her promises across a restart", () => {
        const dir = mkdtempSync(join(tmpdir(), "phrolova-life-restart-"));
        const a = setup({ files: dir, bedtime: { enabled: true } });
        a.engine.startFocus(25, new Date("2026-12-07T23:00:00"));
        a.engine.setSkipTonight(true, new Date("2026-12-07T23:00:00"));
        a.engine.onCommands([{ kind: "remind", at: "2026-12-08T15:00", text: "交作业" }], new Date("2026-12-07T23:00:00"));
        const b = setup({ files: dir, bedtime: { enabled: true } });
        const st = b.engine.status(new Date("2026-12-07T23:10:00"));
        expect(st.focusUntil).toBe(new Date("2026-12-07T23:25:00").toISOString());
        expect(st.skipTonight).toBe(true);
        expect(st.reminders.map((r) => r.text)).toEqual(["交作业"]);
    });
});
