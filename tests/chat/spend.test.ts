// Spending less on her (Breeze, 2026-12-09): memory folded in less often but never skipping anything, a shorter
// history with each request, a cheaper model deciding first whether she wants to speak, and a ledger by purpose.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { type ChatEvent, type ChatSettings, DEFAULT_CHAT_SETTINGS } from "../../src/shared/chat";
import { normalizeChatSettings } from "../../src/shared/config";
import { ChatCore, IDLE_MS, KEEP_HISTORY, MAX_HISTORY } from "../../src/main/chat/core";
import { buildJudgeRequest, judged, judgeModel, readVerdict } from "../../src/main/chat/judge";
import { MemoryStore } from "../../src/main/chat/memory";
import { ChatError, FakeProvider } from "../../src/main/chat/provider";
import { UsageLedger } from "../../src/main/chat/usage";

const cores: ChatCore[] = [];
afterEach(() => {
    for (const c of cores.splice(0)) c.dispose();
    vi.useRealTimers();
});

const FOLD = { profile: "# 关于你\n", relationship: "# 我们的关系\n", thoughts: "# 我的心事\n", hobbies: "", diaries: [], signature: "", avatar_wish: "", mood: "", outing_wish: "" };

function setup(opts: { replies?: string[]; jsonReplies?: unknown[]; settings?: Partial<ChatSettings>; context?: () => string[]; delay?: number } = {}) {
    const dir = mkdtempSync(join(tmpdir(), "phrolova-spend-"));
    const clock = { now: new Date("2026-12-09T20:00:00") };
    const memory = new MemoryStore(dir, "# 人设卡\n测试用的弗洛洛，嘴硬\n", () => clock.now);
    const ledger = new UsageLedger(join(dir, "usage.json"), () => memory.today());
    const provider = new FakeProvider({ replies: opts.replies ?? [], jsonReplies: opts.jsonReplies ?? [], delay: opts.delay ?? 0 });
    const settings: ChatSettings = { ...DEFAULT_CHAT_SETTINGS, model: "claude-opus-5-5", ...opts.settings };
    const events: ChatEvent[] = [];
    const images: number[] = [];
    const logs: string[] = [];
    const core = new ChatCore({
        memory,
        ledger,
        getProvider: () => provider,
        getSettings: () => settings,
        emit: (e) => events.push(e),
        lifeContext: opts.context,
        onImageCost: (usd) => images.push(usd),
        now: () => clock.now,
        log: (m) => logs.push(m)
    });
    core.init();
    cores.push(core);
    const ends = () => events.filter((e): e is Extract<ChatEvent, { type: "end" }> => e.type === "end");
    return { dir, clock, memory, ledger, provider, settings, events, core, ends, images, logs };
}

async function waitFor(check: () => boolean, ms = 2000): Promise<void> {
    const start = Date.now();
    while (!check()) {
        if (Date.now() - start > ms) throw new Error("timed out");
        await new Promise((r) => setTimeout(r, 2));
    }
}

const shot = () => ({ mediaType: "image/jpeg" as const, data: "AAAA", width: 320, height: 200, what: "Safari 的窗口" });

describe("deciding first whether she wants to speak", () => {
    it("asks the cheap model on cues that leave it up to her; a no costs no chat call", async () => {
        const t = setup({ context: () => ["你现在的心情：懒得理他（2/3），因为又熬到三点。"] });
        t.provider.decideReplies.push({ speak: false, why: "还在生气，不想理他" });
        const id = t.core.proactive({ reason: "return", awayMs: 3_600_000 });
        expect(id).toBeTypeOf("number");
        await waitFor(() => t.ends().length === 1);
        expect(t.ends()[0]).toMatchObject({ turnId: id, reason: "silent" });
        expect(t.provider.requests.length).toBe(0);
        expect(t.provider.decideRequests.length).toBe(1);
        const req = t.provider.decideRequests[0]!;
        expect(req.model).toBe("claude-haiku-5-5");
        // she decides as herself: her character card, her mood, the cue
        expect(req.system[0]!.text).toContain("测试用的弗洛洛");
        expect(req.system[0]!.text).toContain("拿不准的时候，选开口");
        const text = JSON.stringify(req.messages);
        expect(text).toContain("懒得理他");
        expect(text).toContain("刚回来");
        // the cue was taken back: the next message is not merged with it
        expect(t.core.messages).toEqual([]);
        expect(t.logs.some((l) => l.includes("还在生气"))).toBe(true);
        expect(t.ledger.breakdown().map((l) => [l.purpose, l.calls])).toEqual([["judge", 1]]);
    });

    it("goes on to the chat model on a yes, and that call counts as her speaking first", async () => {
        const t = setup({ replies: ["〔平静〕……回来了？"] });
        t.provider.decideReplies.push({ speak: true, why: "想问问他去哪了" });
        t.core.proactive({ reason: "startup" });
        await waitFor(() => t.ends().length === 1);
        expect(t.ends()[0]!.reason).toBe("done");
        expect(t.provider.requests.length).toBe(1);
        const purposes = Object.fromEntries(t.ledger.breakdown().map((l) => [l.purpose, l]));
        expect(purposes["judge"]!.models).toEqual({ "claude-haiku-5-5": 1 });
        expect(purposes["proactive"]!.models).toEqual({ "claude-opus-5-5": 1 });
    });

    it("never stands between her and what she has to say: bedtime, reminders, being shown something, sharing", async () => {
        for (const cue of [
            { reason: "reminder" as const, kind: "remind" as const, text: "交作业", at: "2026-12-09T20:00", lateMs: 0 },
            { reason: "bedtime" as const, step: "now" as const, time: "00:30", level: "serious" as const, minutesPast: 0, snoozes: 0 },
            { reason: "break" as const, kind: "sit" as const, minutes: 90 },
            { reason: "lookup" as const, topic: "我的新皮肤", found: "1. 「X」" },
            { reason: "look" as const, what: "Safari 的窗口" },
            { reason: "share" as const, awayMs: 1_800_000 }
        ]) {
            expect(judged(cue)).toBe(false);
        }
        for (const reason of ["startup", "return", "late_night"] as const) expect(judged({ reason })).toBe(true);
        expect(judged({ reason: "sense", what: "在听歌" })).toBe(true);
        expect(judged({ reason: "watch", what: "B站", note: "两个人在吵架。", moment: "" })).toBe(true);
        expect(judged({ reason: "watched", what: "B站", minutes: 20, summary: "一部短片。", file: false })).toBe(true);
        expect(judged({ reason: "watched", what: "短片.mp4", minutes: 20, summary: "一部短片。", file: true })).toBe(false);

        const t = setup({ replies: ["〔平静〕三点了，交作业。"] });
        t.core.proactive({ reason: "reminder", kind: "remind", text: "交作业", at: "2026-12-09T20:00", lateMs: 0 }, { count: false });
        await waitFor(() => t.ends().length === 1);
        expect(t.provider.decideRequests.length).toBe(0);
        expect(t.provider.requests.length).toBe(1);
    });

    it("can be switched off, or chosen as Sonnet; it is skipped when the chat model costs no more", async () => {
        expect(judgeModel("off", "claude-opus-5-5")).toBeNull();
        expect(judgeModel("claude-haiku-5-5", "claude-opus-5-5")).toBe("claude-haiku-5-5");
        expect(judgeModel("claude-sonnet-5-5", "claude-opus-5-5")).toBe("claude-sonnet-5-5");
        expect(judgeModel("claude-sonnet-5-5", "claude-sonnet-5-5")).toBeNull();
        expect(judgeModel("claude-haiku-5-5", "claude-haiku-5-5")).toBeNull();
        expect(judgeModel("claude-haiku-5-5", "claude-sonnet-5-5")).toBe("claude-haiku-5-5");

        const off = setup({ replies: ["〔平静〕嗯。"], settings: { proactiveJudge: "off" } });
        off.core.proactive({ reason: "startup" });
        await waitFor(() => off.ends().length === 1);
        expect(off.provider.decideRequests.length).toBe(0);
        expect(off.provider.requests.length).toBe(1);

        const sonnet = setup({ settings: { proactiveJudge: "claude-sonnet-5-5" } });
        sonnet.provider.decideReplies.push({ speak: false, why: "" });
        sonnet.core.proactive({ reason: "late_night" });
        await waitFor(() => sonnet.ends().length === 1);
        expect(sonnet.provider.decideRequests[0]!.model).toBe("claude-sonnet-5-5");
    });

    it("lets her speak when deciding fails, and counts what the failed call used", async () => {
        const t = setup({ replies: ["〔平静〕……嗯。"] });
        t.provider.decideReplies.push(new ChatError("busy", "overloaded", { input: 3000, cacheWrite: 0, cacheRead: 0, output: 0 }));
        t.core.proactive({ reason: "startup" });
        await waitFor(() => t.ends().length === 1);
        expect(t.ends()[0]!.reason).toBe("done");
        expect(t.ledger.breakdown().find((l) => l.purpose === "judge")?.calls).toBe(1);
        // anything unclear counts as wanting to speak
        expect(readVerdict(null).speak).toBe(true);
        expect(readVerdict({ why: "嗯" }).speak).toBe(true);
        expect(readVerdict({ speak: false }).speak).toBe(false);
    });

    it("陪你看: the one deciding reads the notes of the last few minutes (no picture: the notes stand for them)", async () => {
        const t = setup();
        t.provider.decideReplies.push({ speak: false, why: "没什么好说的" });
        t.core.proactive({ reason: "watch", what: "B站的窗口", note: "主角在雨里把伞扔了。", moment: "扔伞那一下" }, { count: false });
        await waitFor(() => t.ends().length === 1);
        const content = t.provider.decideRequests[0]!.messages[0]!.content as { type: string; text?: string }[];
        expect(content.some((c) => c.type === "image")).toBe(false);
        const text = JSON.stringify(content);
        expect(text).toContain("陪你看");
        expect(text).toContain("主角在雨里把伞扔了");
        expect(t.images.length).toBe(0);
    });

    it("sees what was said lately without the program's context blocks", () => {
        const dir = mkdtempSync(join(tmpdir(), "phrolova-judge-"));
        const memory = new MemoryStore(dir, "# 人设卡\n弗洛洛\n");
        const req = buildJudgeRequest(memory, [
            { role: "user", content: "<context>\n现在：某时\n对方这条消息很短（2 个字）。\n</context>\n晚安" },
            { role: "assistant", content: "〔平静〕……晚安。" },
            { role: "user", content: "<context>\n现在：第二天\n</context>\n（对方没有说话。对方刚打开电脑。）" }
        ]);
        const text = (req.messages[0]!.content as { type: string; text?: string }[]).map((c) => c.text ?? "").join("");
        expect(text).toContain("对方：晚安");
        expect(text).toContain("你：〔平静〕……晚安。");
        expect(text).not.toContain("很短（2 个字）");
        // the cue itself keeps its context: the time, her mood, what she can see
        expect(text).toContain("现在：第二天");
    });

    it("is saved in the settings, Haiku by default", () => {
        expect(DEFAULT_CHAT_SETTINGS.proactiveJudge).toBe("claude-haiku-5-5");
        expect(normalizeChatSettings({ proactiveJudge: "off" }).proactiveJudge).toBe("off");
        expect(normalizeChatSettings({ proactiveJudge: "claude-sonnet-5-5" }).proactiveJudge).toBe("claude-sonnet-5-5");
        expect(normalizeChatSettings({ proactiveJudge: "claude-opus-5-5" }).proactiveJudge).toBe("claude-haiku-5-5");
        expect(normalizeChatSettings({}).proactiveJudge).toBe("claude-haiku-5-5");
    });
});

describe("what each call was for", () => {
    it("records replies, pictures and memory by purpose; a failed fold still counts what it used", async () => {
        const t = setup({ replies: ["〔平静〕嗯。", "〔思考〕……这是什么。"] });
        t.core.send("在吗", "pet");
        await waitFor(() => t.ends().length === 1);
        t.core.send("你看这个", "pet", {}, { shot: shot() });
        await waitFor(() => t.ends().length === 2);
        t.provider.jsonFailUsage = { input: 20_000, cacheWrite: 0, cacheRead: 0, output: 1200 };
        await t.core.consolidateNow(); // no scripted JSON reply: fails part-way
        const lines = Object.fromEntries(t.ledger.breakdown().map((l) => [l.purpose, l]));
        expect(lines["reply"]!.calls).toBe(1);
        expect(lines["vision"]!.calls).toBe(1);
        expect(lines["memory"]!.calls).toBe(1);
        expect(lines["memory"]!.tokens.output).toBe(1200);
        expect(t.ledger.todayUsd()).toBeCloseTo(Object.values(lines).reduce((s, l) => s + l.usd, 0), 9);
    });
});

describe("folding into memory less often, without skipping anything", () => {
    it("waits for 30 quiet minutes", async () => {
        vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
        const t = setup({ replies: ["〔平静〕嗯。"], jsonReplies: [FOLD] });
        t.core.send("我叫 Breeze", "pet");
        await vi.advanceTimersByTimeAsync(10);
        await vi.advanceTimersByTimeAsync(10 * 60_000 + 10);
        expect(t.provider.requests.length).toBe(1);
        await vi.advanceTimersByTimeAsync(IDLE_MS - 10 * 60_000);
        expect(t.provider.requests.length).toBe(2);
        expect(t.memory.unconsolidated()).toEqual([]);
    });

    it("folds a study visit in with the next fold, and reminds her of it until then", async () => {
        const t = setup({ replies: ["〔平静〕嗯。", "〔平静〕……刚才写了一会儿谱子。"], jsonReplies: [FOLD] });
        t.memory.appendLog({ t: "2026-12-09T19:00:00.000Z", role: "event", text: "对方打开了书房「书房」，你在书桌前。", together: "study" });
        t.memory.appendLog({ t: "2026-12-09T19:40:00.000Z", role: "event", text: "对方在书房陪你待了 40 分钟。", together: "study" });
        t.core.send("刚才学得怎么样", "pet");
        await waitFor(() => t.ends().length === 1);
        const first = t.provider.requests[0]!.messages[0]!.content;
        expect(first).toContain("还没写进日记");
        expect(first).toContain("在书房陪你待了 40 分钟");
        await t.core.consolidateNow();
        // the fold takes everything since the last one: the visit and the talk after it
        const fold = t.provider.requests[1]!.messages[0]!.content;
        expect(fold).toContain("在书房陪你待了 40 分钟");
        expect(fold).toContain("刚才学得怎么样");
        expect(t.memory.unconsolidated()).toEqual([]);
        t.core.send("嗯", "pet");
        await waitFor(() => t.ends().length === 2);
        expect(t.provider.requests[2]!.messages.at(-1)!.content).not.toContain("还没写进日记");
    });

    it("starts no new fold when quitting (it is done after the next start); one already running gets its time, then stops and is counted", async () => {
        const t = setup({ replies: ["〔平静〕嗯。"] });
        t.core.send("晚安", "pet");
        await waitFor(() => t.ends().length === 1);
        await t.core.shutdown(50);
        expect(t.provider.requests.length).toBe(1);
        expect(t.memory.unconsolidated().length).toBe(2);

        const u = setup({ replies: ["〔平静〕嗯。"], jsonReplies: [FOLD], delay: 20 });
        u.core.send("晚安", "pet");
        await waitFor(() => u.ends().length === 1);
        void u.core.consolidateNow(); // takes ~200 ms with this delay
        await u.core.shutdown(20);
        expect(u.memory.unconsolidated().length).toBe(2);
        expect(u.ledger.breakdown().find((l) => l.purpose === "memory")?.tokens.input).toBe(2000);
    });
});

describe("a shorter history with each request", () => {
    it("drops the oldest messages in one go, and folds them into memory first if they weren't yet", async () => {
        const replies = Array.from({ length: 30 }, (_, i) => `〔平静〕${i}。`);
        const t = setup({ replies, jsonReplies: [FOLD, FOLD] });
        const say = async (i: number): Promise<void> => {
            t.clock.now = new Date(t.clock.now.getTime() + 60_000);
            t.core.send(`第${i}句`, "pet");
            await waitFor(() => t.ends().length === i + 1);
        };
        const folds = () => t.provider.requests.filter((r) => JSON.stringify(r.messages).includes("<conversation>")).length;
        for (let i = 0; i < 15; i++) await say(i);
        // 15 replies: 30 messages, still within the limit
        expect(t.core.messages.length).toBe(MAX_HISTORY);
        expect(folds()).toBe(0);
        await say(15);
        expect(t.core.messages.length).toBe(KEEP_HISTORY);
        expect(t.core.messages[0]!.content).toContain("第6句");
        // what dropped out wasn't in her memory yet: folded in right after
        await waitFor(() => t.memory.unconsolidated().length === 0);
        expect(folds()).toBe(1);
        expect(t.provider.requests.at(-1)!.messages[0]!.content).toContain("第0句");
        // the next trim drops only what is already in memory: no new fold
        for (let i = 16; i < 22; i++) await say(i);
        expect(t.core.messages[0]!.content).toContain("第12句");
        await new Promise((r) => setTimeout(r, 20));
        expect(folds()).toBe(1);
        // the one after that drops things said since: folded in again
        for (let i = 22; i < 28; i++) await say(i);
        await waitFor(() => folds() === 2);
    });

    it("loads only the latest messages on start, with just their times", () => {
        const dir = mkdtempSync(join(tmpdir(), "phrolova-spend-"));
        const memory = new MemoryStore(dir, "# 人设卡\n");
        for (let i = 0; i < 40; i++) {
            memory.appendLog({ t: new Date(Date.UTC(2026, 11, 9, 10, i)).toISOString(), role: i % 2 ? "assistant" : "user", text: `${i}`, raw: i % 2 ? `〔平静〕${i}` : undefined });
        }
        const core = new ChatCore({ memory, ledger: new UsageLedger(join(dir, "u.json"), () => memory.today()), getProvider: () => null, getSettings: () => DEFAULT_CHAT_SETTINGS, emit: () => undefined });
        core.init();
        cores.push(core);
        expect(core.messages.length).toBe(KEEP_HISTORY);
        expect(core.messages[0]!.content).toMatch(/^<context>\n现在：[^\n]*\n<\/context>\n20$/);
    });
});
