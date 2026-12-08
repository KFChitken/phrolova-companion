// Time spent together (a visit to her study, focus time she kept you company through) goes into the chat log and
// into her memory, even when nothing was said.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { buildConsolidationRequest, consolidate } from "../../src/main/chat/consolidate";
import { MemoryStore } from "../../src/main/chat/memory";
import { FakeProvider } from "../../src/main/chat/provider";
import { LifeEngine } from "../../src/main/life/engine";
import { type TogetherKind, worthRemembering } from "../../src/shared/chat";
import { DEFAULT_LIFE, type LifeSettings } from "../../src/shared/life";

function life() {
    let settings: LifeSettings = { ...DEFAULT_LIFE };
    const events: { text: string; together?: TogetherKind; ended?: boolean }[] = [];
    const engine = new LifeEngine({
        statePath: null,
        remindersPath: null,
        getSettings: () => settings,
        saveSettings: (s) => (settings = s),
        out: {
            speak: () => 1,
            notice: () => undefined,
            dim: () => undefined,
            screenOff: () => undefined,
            comeOver: () => undefined,
            logEvent: (text, together, ended) => events.push({ text, together, ended }),
            changed: () => undefined
        }
    });
    const tick = (at: string): void => engine.tick({ now: new Date(at), idleSec: 5, meeting: false, busy: false });
    return { engine, events, tick };
}

const EMPTY = { profile: "", relationship: "", thoughts: "", hobbies: "", diaries: [], signature: "", avatar_wish: "", mood: "", outing_wish: "" };

describe("focus time in her memory", () => {
    it("writes down a focus that ran its full time", () => {
        const t = life();
        t.engine.startFocus(25, new Date("2026-12-08T21:00:00"));
        t.tick("2026-12-08T21:10:00");
        t.tick("2026-12-08T21:25:30");
        expect(t.events).toEqual([
            { text: "对方开始专注 25 分钟，你陪着，不打扰。", together: "focus", ended: undefined },
            { text: "对方专注满了 25 分钟。", together: "focus", ended: true }
        ]);
    });

    it("writes down one ended early, with how long it went", () => {
        const t = life();
        t.engine.startFocus(50, new Date("2026-12-08T21:00:00"));
        t.engine.endFocus(new Date("2026-12-08T21:12:40"));
        expect(t.events[1]).toEqual({ text: "对方提前结束了专注：原定 50 分钟，专注了 12 分钟。", together: "focus", ended: true });
        t.engine.startFocus(25, new Date("2026-12-08T22:00:00"));
        t.engine.endFocus(new Date("2026-12-08T22:00:20"));
        expect(t.events[3]!.text).toBe("对方提前结束了专注：原定 25 分钟，专注了不到 1 分钟。");
        // nothing to end: nothing written
        t.engine.endFocus(new Date("2026-12-08T22:01:00"));
        expect(t.events.length).toBe(4);
    });

    it("writes down focus she was asked for in a reply", () => {
        const t = life();
        t.engine.onCommands([{ kind: "focus", minutes: 50 }], new Date("2026-12-08T10:00:00"));
        expect(t.events).toEqual([{ text: "对方开始专注 50 分钟，你陪着，不打扰。", together: "focus", ended: undefined }]);
    });

    it("does not claim a focus that ran out while the app was closed", () => {
        const t = life();
        t.engine.startFocus(25, new Date("2026-12-08T21:00:00"));
        t.tick("2026-12-08T23:00:00");
        expect(t.events.map((e) => e.text)).toEqual(["对方开始专注 25 分钟，你陪着，不打扰。"]);
    });
});

describe("folding time together into her memory", () => {
    it("is worth a call for time together, not for her own lines or other events", () => {
        const at = "2026-12-08T21:00:00.000Z";
        expect(worthRemembering([{ t: at, role: "assistant", text: "嗯。", proactive: true }])).toBe(false);
        expect(worthRemembering([{ t: at, role: "event", text: "你的心情过去了。" }])).toBe(false);
        expect(worthRemembering([{ t: at, role: "event", text: "对方专注满了 25 分钟。", together: "focus" }])).toBe(true);
        expect(worthRemembering([{ t: at, role: "user", text: "在吗" }])).toBe(true);
    });

    it("writes the diary of a silent evening in the study", async () => {
        const dir = mkdtempSync(join(tmpdir(), "phrolova-together-"));
        const m = new MemoryStore(dir, "# 人设", () => new Date("2026-12-08T23:00:00"));
        m.ensure();
        m.appendLog({ t: "2026-12-08T21:00:00.000Z", role: "event", text: "对方打开了书房「书房小样」，你在书桌前。", together: "study" });
        m.appendLog({ t: "2026-12-08T21:01:00.000Z", role: "event", text: "对方开始专注 25 分钟，你陪着，不打扰。", together: "focus" });
        m.appendLog({ t: "2026-12-08T21:26:00.000Z", role: "event", text: "对方专注满了 25 分钟。", together: "focus" });
        m.appendLog({
            t: "2026-12-08T21:40:00.000Z",
            role: "event",
            text: "对方离开了书房「书房小样」，在书房陪你待了 40 分钟。你在书房里：写谱子约 22 分钟、看书约 9 分钟、喝茶。",
            together: "study"
        });
        const req = buildConsolidationRequest(m, m.unconsolidated());
        expect(req.user).toContain("（对方专注满了 25 分钟。）");
        expect(req.user).toContain("写谱子约 22 分钟");
        expect(req.system[0]!.text).toContain("就算那段时间谁都没说话");
        const provider = new FakeProvider({ jsonReplies: [{ ...EMPTY, diaries: [{ day: "2026-12-08", text: "晚上他在书房学了一轮。" }] }] });
        const done = await consolidate(m, provider, "claude-opus-5-5");
        expect(done).not.toBeNull();
        expect(m.readDiary("2026-12-08")).toContain("晚上他在书房学了一轮。");
        expect(m.unconsolidated()).toEqual([]);
    });

    it("still skips a stretch with only her own lines", async () => {
        const dir = mkdtempSync(join(tmpdir(), "phrolova-together-"));
        const m = new MemoryStore(dir, "# 人设", () => new Date("2026-12-08T23:00:00"));
        m.ensure();
        m.appendLog({ t: "2026-12-08T21:00:00.000Z", role: "assistant", text: "该睡了。", proactive: true });
        const provider = new FakeProvider({ jsonReplies: [] });
        expect(await consolidate(m, provider, "claude-opus-5-5")).toBeNull();
        expect(provider.requests.length).toBe(0);
    });
});
