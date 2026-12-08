import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { consolidate } from "../../src/main/chat/consolidate";
import { MemoryStore } from "../../src/main/chat/memory";
import { buildSystem } from "../../src/main/chat/prompt";
import { FakeProvider } from "../../src/main/chat/provider";
import { parseSentence } from "../../src/main/chat/text";
import type { NightSummary } from "../../src/main/life/bedtime";
import { LifeEngine } from "../../src/main/life/engine";
import { applyMood, describeMood, strengthNow } from "../../src/main/life/mood";
import { addNight, describePreviousNight } from "../../src/main/life/nights";
import { DEFAULT_LIFE, type LifeSettings, readMoodValue } from "../../src/shared/life";

function setup(opts: { settings?: Partial<LifeSettings>; bedtime?: Partial<LifeSettings["bedtime"]> } = {}) {
    let settings: LifeSettings = { ...DEFAULT_LIFE, ...opts.settings, bedtime: { ...DEFAULT_LIFE.bedtime, ...opts.bedtime } };
    const events: string[] = [];
    let changes = 0;
    let turn = 0;
    const engine = new LifeEngine({
        statePath: null,
        remindersPath: null,
        getSettings: () => settings,
        saveSettings: (s) => (settings = s),
        out: {
            speak: () => ++turn,
            notice: () => undefined,
            dim: () => undefined,
            screenOff: () => undefined,
            comeOver: () => undefined,
            logEvent: (text) => events.push(text),
            changed: () => changes++
        }
    });
    return {
        engine,
        events,
        changes: () => changes,
        setSettings: (s: Partial<LifeSettings>) => (settings = { ...settings, ...s }),
        tick: (at: string, idleSec = 5) => engine.tick({ now: new Date(at), idleSec, meeting: false, busy: false })
    };
}

const H = 3_600_000;

describe("her mood tag", () => {
    it("reads a word, a strength and a reason, in her own words", () => {
        expect(readMoodValue("懒得理他，2，又熬到三点")).toEqual({ kind: "mood", word: "懒得理他", strength: 2, reason: "又熬到三点", face: null });
        expect(readMoodValue("有点得意，因为他按时睡了")).toEqual({ kind: "mood", word: "有点得意", strength: 2, reason: "他按时睡了", face: null });
        expect(readMoodValue("烦，３")).toMatchObject({ word: "烦", strength: 3, reason: "" });
        expect(readMoodValue("烦, 7, 太吵")).toMatchObject({ strength: 3, reason: "太吵" });
        expect(readMoodValue("平常")).toEqual({ kind: "mood_clear" });
        expect(readMoodValue("消气了")).toEqual({ kind: "mood_clear" });
        expect(readMoodValue("烦，0")).toEqual({ kind: "mood_clear" });
        expect(readMoodValue("  ")).toBeNull();
    });

    it("comes out of a reply's tags with the face of that sentence, and the sentence stays clean", () => {
        const p = parseSentence("〔不悦·抱臂·心情=懒得理他，2，又熬到三点〕……你还知道回来？", null, new Date("2026-12-08T10:00:00"));
        expect(p.display).toBe("……你还知道回来？");
        expect(p.emotion).toBe("不悦");
        expect(p.action).toBe("抱臂");
        expect(p.commands).toEqual([{ kind: "mood", word: "懒得理他", strength: 2, reason: "又熬到三点", face: "不悦" }]);
        expect(parseSentence("〔平静·心情=平常〕算了。", null).commands).toEqual([{ kind: "mood_clear" }]);
    });
});

describe("her mood, kept", () => {
    it("lasts until she changes it, is told to her every message, and shows on the rights page", () => {
        const t = setup();
        const at = new Date("2026-12-08T10:00:00");
        t.engine.onCommands([{ kind: "mood", word: "懒得理他", strength: 2, reason: "又熬到三点", face: "不悦" }], at);
        expect(t.events).toEqual(["你的心情：懒得理他（2/3），因为又熬到三点。"]);
        const later = new Date("2026-12-08T15:00:00");
        const line = t.engine.context(later).find((l) => l.startsWith("你现在的心情"));
        expect(line).toContain("懒得理他（挺明显，2/3），因为又熬到三点。从约 5 小时前开始。");
        expect(t.engine.status(later).mood).toMatchObject({ word: "懒得理他", strength: 2, tone: "cold", face: "不悦" });

        // renewing it keeps when it began; she lets it go when she wants to
        t.engine.onCommands([{ kind: "mood", word: "懒得理他", strength: 3, reason: "", face: null }], later);
        expect(t.engine.status(later).mood).toMatchObject({ strength: 3, reason: "又熬到三点", face: "不悦", since: at.toISOString() });
        t.engine.onCommands([{ kind: "mood_clear" }], new Date("2026-12-08T18:00:00"));
        expect(t.engine.status(new Date("2026-12-08T18:00:00")).mood).toBeNull();
        expect(t.events[t.events.length - 1]).toBe("你「懒得理他」的心情过去了。");
        expect(t.engine.context(new Date("2026-12-08T18:00:00")).some((l) => l.includes("心情"))).toBe(false);
    });

    it("fades only after she leaves it alone for long, sooner with a milder temper", () => {
        const set = applyMood(null, { kind: "mood", word: "生气", strength: 3, reason: "", face: "不悦" }, 0, "free")!;
        expect(strengthNow(set, 47 * H, "free")).toBe(3);
        expect(strengthNow(set, 49 * H, "free")).toBe(2);
        expect(strengthNow(set, 61 * H, "free")).toBe(1);
        expect(strengthNow(set, 73 * H, "free")).toBe(0);
        // a milder temper caps it and lets it go sooner
        expect(strengthNow(set, 0, "normal")).toBe(2);
        expect(strengthNow(set, 0, "mild")).toBe(1);
        expect(strengthNow(set, 13 * H, "mild")).toBe(0);
        expect(applyMood(null, { kind: "mood", word: "生气", strength: 3, reason: "", face: null }, 0, "normal")!.strength).toBe(2);
        expect(describeMood(set, 50 * H, "free")).toContain("已经淡了一些");

        const t = setup();
        t.engine.onCommands([{ kind: "mood", word: "低落", strength: 1, reason: "一整天没人理", face: "哀伤" }], new Date("2026-12-08T10:00:00"));
        t.tick("2026-12-10T09:00:00");
        expect(t.engine.status(new Date("2026-12-10T09:00:00")).mood).not.toBeNull();
        t.tick("2026-12-10T10:30:00");
        expect(t.engine.status(new Date("2026-12-10T10:30:00")).mood).toBeNull();
        expect(t.events[t.events.length - 1]).toBe("你「低落」的心情慢慢淡了（很久没再想起它）。");
    });

    it("is what she looks at again when reorganising memory, and what she decides then sticks", () => {
        const t = setup();
        const at = new Date("2026-12-08T10:00:00");
        expect(t.engine.moodText(at)).toBe("平常，没有特别的心情。");
        t.engine.onCommands([{ kind: "mood", word: "不爽", strength: 2, reason: "被敷衍", face: "不悦" }], at);
        expect(t.engine.moodText(at)).toContain("你现在的心情：不爽");
        expect(t.engine.moodText(at)).not.toContain("想继续");
        t.engine.applyMoodText("不爽，1，他后来道歉了", new Date("2026-12-08T11:00:00"));
        expect(t.engine.status(new Date("2026-12-08T11:00:00")).mood).toMatchObject({ word: "不爽", strength: 1, reason: "他后来道歉了", face: "不悦" });
        t.engine.applyMoodText("", new Date("2026-12-08T11:00:00"));
        expect(t.engine.status(new Date("2026-12-08T11:00:00")).mood).not.toBeNull();
        t.engine.applyMoodText("平常", new Date("2026-12-08T12:00:00"));
        expect(t.engine.status(new Date("2026-12-08T12:00:00")).mood).toBeNull();
    });

    it("goes to reorganising memory as it stands, and comes back as she decided", async () => {
        const dir = mkdtempSync(join(tmpdir(), "phrolova-mood-"));
        const m = new MemoryStore(dir, "# 人设", () => new Date("2026-12-08T20:00:00"));
        m.ensure();
        m.appendLog({ t: "2026-12-08T19:00:00.000Z", role: "user", text: "对不起，昨晚又熬夜了" });
        const provider = new FakeProvider({
            jsonReplies: [{ profile: "", relationship: "", thoughts: "", hobbies: "", diaries: [], signature: "", avatar_wish: "", mood: "懒得理他，1，道歉了，但还没看到行动" }]
        });
        const done = await consolidate(m, provider, "claude-opus-5-5", null, [], "你现在的心情：懒得理他（挺明显，2/3），因为又熬到三点。");
        expect(done?.extras.mood).toBe("懒得理他，1，道歉了，但还没看到行动");
        const req = provider.requests[0]!;
        expect(req.messages[0]!.content).toContain("<current_mood>\n你现在的心情：懒得理他");
        expect(req.system[0]!.text).toContain("不用因为对方道歉或讨好就消气");
    });

    it("is in her rules: hers to decide, with the few lines she doesn't cross, and the strength her temper allows", () => {
        const memory = { profile: "", relationship: "", thoughts: "", recentDiaries: [] };
        const free = buildSystem("人设", memory, null, DEFAULT_LIFE)[0]!.text;
        expect(free).toContain("# 你的心情");
        expect(free).toContain("强弱从 1 到 3");
        expect(free).toContain("不拿「我要走了」");
        expect(free).toContain("心情不好的时候不用收着");
        expect(free).not.toContain("在道歉的时候，不怼");
        const mild = buildSystem("人设", memory, null, { ...DEFAULT_LIFE, temper: "mild" })[0]!.text;
        expect(mild).toContain("强弱从 1 到 1");
        expect(mild).toContain("不晾着对方");
    });
});

describe("the nights behind you", () => {
    it("tells her the next day when you really went to bed, even though she let you off that night", () => {
        const t = setup({ bedtime: { enabled: true, weekday: "00:30", weekend: "00:30" } });
        t.tick("2026-12-07T23:50:00");
        t.engine.onCommands([{ kind: "skip_tonight" }], new Date("2026-12-07T23:55:00"));
        t.tick("2026-12-08T01:10:00");
        t.tick("2026-12-08T02:40:00", 0);
        // that night: she knows you asked her not to nag
        expect(t.engine.context(new Date("2026-12-08T02:41:00")).join("\n")).toContain("你答应了：今晚不再催");
        expect(t.engine.context(new Date("2026-12-08T02:41:00")).join("\n")).not.toContain("昨晚");
        // the morning after
        const morning = t.engine.context(new Date("2026-12-08T09:00:00")).join("\n");
        expect(morning).toContain("昨晚（12月7日）对方定的睡觉时间是 0:30，最后一次用电脑是 2:40，比定的晚了约 2 小时 10 分钟；那晚对方让你别催，你答应了。");
        expect(morning).toContain("要不要提、怎么想、在不在意，都由你");
        // noon hands the night over; she still knows in the afternoon, not once tonight's bedtime is near
        t.tick("2026-12-08T12:30:00", 600);
        expect(t.engine.context(new Date("2026-12-08T15:00:00")).join("\n")).toContain("昨晚（12月7日）");
        expect(t.engine.context(new Date("2026-12-08T23:45:00")).join("\n")).not.toContain("昨晚（12月7日）");
    });

    it("counts the late nights of the week, and the nights in a row you were on time", () => {
        const night = (day: string, lateMin: number | null): NightSummary => {
            const bedAt = new Date(`${day}T00:30:00`).getTime() + 24 * H;
            return { night: day, time: "00:30", bedAt, lastActive: lateMin === null ? null : bedAt + lateMin * 60_000, nudges: 0, snoozes: 0, skip: false };
        };
        let history: NightSummary[] = [];
        for (const [d, late] of [["2026-12-01", 90], ["2026-12-03", 45], ["2026-12-05", 10]] as const) history = addNight(history, night(d, late));
        const late = describePreviousNight(night("2026-12-07", 120), history);
        expect(late).toContain("最近 7 晚里有 3 晚过了点半小时还在用电脑。");

        let good: NightSummary[] = [];
        for (const d of ["2026-12-04", "2026-12-05", "2026-12-06"]) good = addNight(good, night(d, -20));
        const onTime = describePreviousNight(night("2026-12-07", 2), good);
        expect(onTime).toContain("对方按时离开了电脑（定的 0:30，最后一次是 0:32）");
        expect(onTime).toContain("已经连着 4 晚按时睡了。");
        // a night with no record breaks the run
        expect(describePreviousNight(night("2026-12-07", 2), addNight(good, night("2026-12-05", null)).filter((n) => n.night !== "2026-12-06"))).not.toContain("连着");
        // up past 4:30: only known that far
        expect(describePreviousNight(night("2026-12-07", 4 * 60), [])).toContain("到 4:30 都还在用电脑（程序只记到这时候）");
    });
});
