import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { type ChatEvent, type ChatSettings, DEFAULT_CHAT_SETTINGS, HER_LINES } from "../../src/shared/chat";
import { normalizeChatSettings } from "../../src/shared/config";
import { ChatCore, historyFromLog, IDLE_MS, KEEP_HISTORY, leanContent, LINES, MAX_HISTORY } from "../../src/main/chat/core";
import { MemoryStore } from "../../src/main/chat/memory";
import { apiMessages, ChatError, FakeProvider } from "../../src/main/chat/provider";
import { UsageLedger } from "../../src/main/chat/usage";
import { DEFAULT_LIFE, type LifeCommand, type LifeSettings } from "../../src/shared/life";

const cores: ChatCore[] = [];
afterEach(() => {
    for (const c of cores.splice(0)) c.dispose();
    vi.useRealTimers();
});

function setup(
    opts: {
        replies?: string[];
        jsonReplies?: unknown[];
        delay?: number;
        noKey?: boolean;
        settings?: Partial<ChatSettings>;
        past?: Record<string, string>;
        life?: { settings?: LifeSettings; context?: () => string[]; commands?: { commands: LifeCommand[]; turnId: number }[] };
    } = {}
) {
    const dir = mkdtempSync(join(tmpdir(), "phrolova-core-"));
    const clock = { now: new Date("2026-12-06T20:00:00") };
    const memory = new MemoryStore(dir, "# 人设卡\n测试用的弗洛洛\n", () => clock.now, { past: opts.past });
    const ledger = new UsageLedger(join(dir, "usage.json"), () => memory.today());
    const provider = new FakeProvider({ replies: opts.replies ?? [], jsonReplies: opts.jsonReplies ?? [], delay: opts.delay ?? 0 });
    const settings: ChatSettings = { ...DEFAULT_CHAT_SETTINGS, ...opts.settings };
    const events: ChatEvent[] = [];
    const core = new ChatCore({
        memory,
        ledger,
        getProvider: () => (opts.noKey ? null : provider),
        getSettings: () => settings,
        emit: (e) => events.push(e),
        getLife: opts.life?.settings ? () => opts.life!.settings! : undefined,
        lifeContext: opts.life?.context,
        onCommands: opts.life?.commands ? (commands, turnId) => opts.life!.commands!.push({ commands, turnId }) : undefined,
        now: () => clock.now
    });
    core.init();
    cores.push(core);
    const sentences = () => events.filter((e) => e.type === "sentence");
    const ends = () => events.filter((e): e is Extract<ChatEvent, { type: "end" }> => e.type === "end");
    const log = () => memory.listLogDays().flatMap((d) => memory.readLog(d));
    return { dir, clock, memory, ledger, provider, settings, events, core, sentences, ends, log };
}

async function waitFor(check: () => boolean, ms = 2000): Promise<void> {
    const start = Date.now();
    while (!check()) {
        if (Date.now() - start > ms) throw new Error("timed out");
        await new Promise((r) => setTimeout(r, 2));
    }
}

describe("a reply", () => {
    it("arrives as sentences with emotion and action, and is logged", async () => {
        const t = setup({ replies: ["〔微笑·点头〕……嗯，我在。〔思考〕今天的旋律，有些疲惫。"] });
        const id = t.core.send("你好", "pet");
        await waitFor(() => t.ends().length === 1);
        expect(t.events.map((e) => e.type)).toEqual(["user", "start", "sentence", "sentence", "end"]);
        const [a, b] = t.sentences() as Extract<ChatEvent, { type: "sentence" }>[];
        expect(a).toMatchObject({ turnId: id, index: 0, display: "……嗯，我在。", emotion: "微笑", action: "点头", goTo: null });
        expect(b).toMatchObject({ index: 1, display: "今天的旋律，有些疲惫。", emotion: "思考", action: null });
        expect(t.ends()[0]!.reason).toBe("done");
        const log = t.log();
        expect(log.map((e) => [e.role, e.text])).toEqual([
            ["user", "你好"],
            ["assistant", "……嗯，我在。今天的旋律，有些疲惫。"]
        ]);
        expect(log[1]!.raw).toContain("〔微笑·点头〕");
        expect(t.ledger.todayUsd()).toBeGreaterThan(0);
    });

    it("sends the character card, rules, memory and a context block", async () => {
        const t = setup();
        t.memory.writeProfile("# 关于你\n- 名字：Breeze\n");
        t.core.notePoke();
        t.core.notePoke();
        t.core.send("在吗", "pet");
        await waitFor(() => t.ends().length === 1);
        const req = t.provider.requests[0]!;
        expect(req.model).toBe("claude-sonnet-5-5");
        expect(req.system[0]!.text).toContain("测试用的弗洛洛");
        expect(req.system[0]!.text).toContain("〔情绪·动作〕");
        expect(req.system[1]!.text).toContain("名字：Breeze");
        expect(req.system.every((b) => b.cache_control?.type === "ephemeral")).toBe(true);
        const user = req.messages[0]!.content;
        expect(user).toMatch(/^<context>\n现在：2026年12月6日 星期日 20:00/);
        expect(user).toContain("戳了你 2 下");
        expect(user).toContain("这是你们第一次说话");
        expect(user).toContain("对方这条消息很短（2 个字）");
        expect(user).not.toContain("你最近几次回复");
        expect(user.endsWith("在吗")).toBe(true);
        // Pokes are only mentioned once
        t.core.send("再问一次", "pet");
        await waitFor(() => t.ends().length === 2);
        expect(t.provider.requests[1]!.messages[2]!.content).not.toContain("戳了你");
    });

    it("lets her judge for herself and keep her own rhythm", async () => {
        const t = setup({ replies: ["〔平静·点头〕嗯。", "〔思考〕考试？〔思考〕什么时候的事。〔平静〕考得怎样。"] });
        t.memory.writeThoughts("# 我的心事\n\n- 想问问那场考试后来怎样了。\n");
        t.core.send("嗯", "pet");
        await waitFor(() => t.ends().length === 1);
        t.core.send("今天考完了，终于可以休息一下了", "pet");
        await waitFor(() => t.ends().length === 2);
        const req = t.provider.requests[1]!;
        expect(req.system[0]!.text).toContain("说多少，由你自己的节奏决定");
        expect(req.system[0]!.text).toContain("你自己的判断");
        expect(req.system[0]!.text).not.toContain("一般 1 到 3 句");
        expect(req.system[1]!.text).toContain("<my_thoughts>");
        expect(req.system[1]!.text).toContain("那场考试");
        const user = req.messages[2]!.content;
        expect(user).toContain("对方这条消息不长（15 个字）");
        expect(user).toContain("你最近几次回复各说了：1 句");
    });

    it("with her lines from the game in her memory folder: the picked file comes first in every chat, kept an hour", async () => {
        const t = setup({ replies: ["〔平静〕嗯。", "〔平静〕嗯。", "〔平静〕……", "〔平静〕嗯。", "〔平静〕嗯。", "〔平静〕嗯。"] });
        expect(t.settings.herLines).toBe("curated");
        mkdirSync(join(t.dir, "游戏原文"));
        writeFileSync(join(t.dir, "游戏原文", "她说过的话（精选）.md"), "# 说明\n只给自己看。\n\n## 一组\n弗洛洛：测试的一句。\n", "utf8");
        writeFileSync(join(t.dir, "游戏原文", "她说过的话（全部）.md"), "## 全部的一组\n弗洛洛：全部里的一句。\n", "utf8");
        t.memory.writeProfile("# 关于你\n- 名字：Breeze\n");
        t.core.send("在吗", "pet");
        await waitFor(() => t.ends().length === 1);
        const req = t.provider.requests[0]!;
        expect(req.system).toHaveLength(3);
        expect(req.system[0]!.text).toMatch(/^这是你在游戏里说过的话/);
        expect(req.system[0]!.text).toContain("弗洛洛：测试的一句。");
        expect(req.system[0]!.text).not.toContain("只给自己看");
        // the hour-long breakpoint first, then the two five-minute ones: the API wants the longer ones in front
        expect(req.system.map((b) => b.cache_control)).toEqual([{ type: "ephemeral", ttl: "1h" }, { type: "ephemeral" }, { type: "ephemeral" }]);
        expect(req.system[1]!.text).toContain("测试用的弗洛洛");
        expect(req.system[2]!.text).toContain("名字：Breeze");
        // byte for byte the same next time, so it is read from the cache
        t.core.send("今天好冷", "pet");
        await waitFor(() => t.ends().length === 2);
        expect(t.provider.requests[1]!.system[0]).toEqual(req.system[0]);
        // her speaking first has it too, and so does the phone's pack
        t.clock.now = new Date("2026-12-06T21:00:00");
        expect(t.core.proactive({ reason: "startup" })).toBeTypeOf("number");
        await waitFor(() => t.ends().length === 3);
        expect(t.provider.requests[2]!.system[0]).toEqual(req.system[0]);
        expect(t.core.offlinePack().system[0]).toEqual(req.system[0]);
        // 「全部」 picked in the settings: the fuller file instead
        t.settings.herLines = "full";
        t.core.send("换一份", "pet");
        await waitFor(() => t.ends().length === 4);
        expect(t.provider.requests[3]!.system).toHaveLength(3);
        expect(t.provider.requests[3]!.system[0]!.text).toContain("弗洛洛：全部里的一句。");
        expect(t.provider.requests[3]!.system[0]!.text).not.toContain("测试的一句");
        // 「不带」: the prompt is as it was without them
        t.settings.herLines = "off";
        t.core.send("不带了", "pet");
        await waitFor(() => t.ends().length === 5);
        expect(t.provider.requests[4]!.system).toHaveLength(2);
        expect(t.provider.requests[4]!.system[0]!.text).toContain("测试用的弗洛洛");
        // picked but taken away: the same
        t.settings.herLines = "curated";
        rmSync(join(t.dir, "游戏原文"), { recursive: true });
        t.core.send("还在吗", "pet");
        await waitFor(() => t.ends().length === 6);
        expect(t.provider.requests[5]!.system).toHaveLength(2);
        expect(t.provider.requests[5]!.system[0]!.text).toContain("测试用的弗洛洛");
    });

    it("which file of her lines is kept: only the three choices, 精选 by default", () => {
        expect(DEFAULT_CHAT_SETTINGS.herLines).toBe("curated");
        expect(normalizeChatSettings({ herLines: "full" }).herLines).toBe("full");
        expect(normalizeChatSettings({ herLines: "off" }).herLines).toBe("off");
        expect(normalizeChatSettings({ herLines: "everything" }).herLines).toBe("curated");
        expect(normalizeChatSettings({}).herLines).toBe("curated");
        expect(HER_LINES.map((h) => h.file)).toEqual(["她说过的话（精选）.md", "她说过的话（全部）.md", null]);
    });

    it("knows her past: the overview always, an entry when the talk touches it, not twice in a row", async () => {
        const past = {
            "总览.md": "# 总览\n\n测试用的过去。\n",
            "赫卡忒.md": "# 赫卡忒\n\n关键词：赫卡忒、指挥棒\n\n她挥动指挥棒，赫卡忒便回应。\n"
        };
        const t = setup({ past, replies: ["〔平静〕……它在。", "〔平静〕嗯。", "〔平静〕又问？"] });
        t.core.send("赫卡忒还在吗", "pet");
        await waitFor(() => t.ends().length === 1);
        const first = t.provider.requests[0]!;
        expect(first.system[0]!.text).toContain("<her_past>");
        expect(first.system[0]!.text).toContain("测试用的过去");
        expect(first.messages[0]!.content).toContain('<past title="赫卡忒">');
        t.core.send("今天好冷", "pet");
        await waitFor(() => t.ends().length === 2);
        expect(t.provider.requests[1]!.messages[2]!.content).not.toContain("<past");
        t.core.send("赫卡忒平时做什么", "pet");
        await waitFor(() => t.ends().length === 3);
        // Already in the conversation from the first message
        expect(t.provider.requests[2]!.messages[4]!.content).not.toContain("<past");
    });

    it("recalls the paragraph of an old diary the talk touches, not the whole day, and not again right after", async () => {
        const t = setup({ replies: ["〔平静〕记得。", "〔平静〕嗯。", "〔平静〕说过了。"] });
        t.memory.writeDiary(
            "2026-11-20",
            "# 2026-11-20\n\n他今天很晚才回来，说加班到九点。现在想想，他已经连着加班一周了。\n\n他说起小时候学钢琴，老师很凶，后来就不练了。\n\n晚上下了雨，他叫了一声弗洛洛，我在窗边听了很久。\n"
        );
        t.core.send("我又想学钢琴了", "pet");
        await waitFor(() => t.ends().length === 1);
        const first = String(t.provider.requests[0]!.messages[0]!.content);
        expect(first).toContain("你想起了以前日记里的这几段（和现在的话未必有关，提不提由你）：");
        expect(first).toContain('<diary day="2026-11-20">\n他说起小时候学钢琴，老师很凶，后来就不练了。\n</diary>');
        expect(first).not.toContain("加班");
        expect(first).not.toContain("下了雨");
        // Her name and words every diary has don't bring a day back
        t.core.send("弗洛洛，你现在在干嘛", "pet");
        await waitFor(() => t.ends().length === 2);
        expect(String(t.provider.requests[1]!.messages[2]!.content)).not.toContain("<diary");
        // The same paragraph isn't put in front of her again right away: it is in the conversation already
        t.core.send("钢琴老师真的很凶", "pet");
        await waitFor(() => t.ends().length === 3);
        expect(String(t.provider.requests[2]!.messages[4]!.content)).not.toContain("<diary");
    });

    it("keeps history alternating; older messages keep only the time of their context, changed once", async () => {
        const t = setup({ replies: ["〔平静〕一。", "〔平静〕二。", "〔平静〕三。"] });
        t.core.send("甲", "pet");
        await waitFor(() => t.ends().length === 1);
        t.core.send("乙", "voice", { userEmotion: "开心" });
        await waitFor(() => t.ends().length === 2);
        const first = t.provider.requests[0]!.messages;
        const msgs = t.provider.requests[1]!.messages;
        expect(msgs.map((m) => m.role)).toEqual(["user", "assistant", "user"]);
        expect(msgs[1]!.content).toBe("〔平静〕一。");
        expect(msgs[2]!.content).toContain("语气听起来：开心");
        // the first message, now old, keeps its time and words but not the rest of its context
        expect(first[0]!.content).toContain("这是你们第一次说话。");
        expect(msgs[0]!.content).toBe(leanContent(first[0]!.content));
        expect(msgs[0]!.content).toBe("<context>\n现在：2026年12月6日 星期日 20:00（晚上）\n</context>\n甲");
        t.core.send("丙", "pet");
        await waitFor(() => t.ends().length === 3);
        const third = t.provider.requests[2]!.messages;
        // everything up to her previous reply is exactly what was sent last time (a cached prefix)
        expect(third.slice(0, 2)).toEqual(msgs.slice(0, 2));
        expect(third[2]!.content).not.toContain("语气听起来");
        expect(third[2]!.content).toMatch(/现在：.*\n<\/context>\n乙$/);
        expect(third[4]!.content).toContain("对方这条消息");
    });

    it("puts the message cache breakpoint on her latest reply, not on the newest message", () => {
        const api = apiMessages([
            { role: "user", content: "a" },
            { role: "assistant", content: "b" },
            { role: "user", content: "c" },
            { role: "assistant", content: "d" },
            { role: "user", content: "e" }
        ], { cacheLastReply: true });
        expect(api[3]!.content).toEqual([{ type: "text", text: "d", cache_control: { type: "ephemeral" } }]);
        expect(api.filter((m) => typeof m.content !== "string").length).toBe(1);
        expect(apiMessages([{ role: "user", content: "a" }], { cacheLastReply: true })).toEqual([{ role: "user", content: "a" }]);
    });

    it("only allows walking to furniture from the latest context", async () => {
        const t = setup({ replies: ["〔平静·去=钢琴〕我去弹一会儿。", "〔平静·去=钢琴〕再弹一会儿。"] });
        t.core.setContext({ place: "客厅", furniture: ["钢琴", "沙发"] });
        t.core.send("弹琴吧", "home");
        await waitFor(() => t.ends().length === 1);
        expect((t.sentences()[0] as { goTo: string | null }).goTo).toBe("钢琴");
        expect(t.provider.requests[0]!.messages[0]!.content).toContain("身边的家具：钢琴、沙发");
        t.core.setContext(null);
        t.core.send("再弹", "pet");
        await waitFor(() => t.ends().length === 2);
        expect((t.sentences()[1] as { goTo: string | null }).goTo).toBeNull();
    });

    it("asks for what she does in her room (「做=…」) only by its name in the room's list, once a reply", async () => {
        const t = setup({ replies: ["〔微笑·做=拉小提琴〕那就拉一段。〔平静·做=换唱片〕再换张唱片。", "〔平静·做=拉小提琴〕再拉一段。"] });
        const room = { kind: "study" as const, name: "弗洛洛的书房", things: null, flower: null, canDo: ["写谱子", "拉小提琴", "换唱片"], note: "" };
        t.core.setContext({ place: "弗洛洛的书房，在书桌前写谱子", furniture: null, room });
        t.core.send("拉首曲子吧", "home");
        await waitFor(() => t.ends().length === 1);
        const said = t.sentences() as { doIt: string | null }[];
        expect(said.map((s) => s.doIt)).toEqual(["拉小提琴", null]);
        // out of her rooms: nothing to do there
        t.core.setContext(null);
        t.core.send("再来", "pet");
        await waitFor(() => t.ends().length === 2);
        expect((t.sentences()[2] as { doIt: string | null }).doIt).toBeNull();
    });

    it("goes to one other room a reply (「去=…」), with what she does there, and lists her other rooms every message", async () => {
        const t = setup({ replies: ["〔微笑·去=观景台·做=看星星〕好，去看看。〔平静·去=卧室〕还是回卧室吧。", "〔平静·去=观景台〕再去一次。"] });
        const room = { kind: "study" as const, name: "弗洛洛的书房", things: null, flower: null, canDo: ["写谱子", "拉小提琴"], note: "" };
        const elsewhere = [
            { label: "卧室", canDo: ["躺着发呆", "睡觉"] },
            { label: "观景台", canDo: ["远眺", "看星星"] }
        ];
        t.core.setContext({ place: "弗洛洛的书房，在书桌前写谱子", furniture: null, room, elsewhere });
        t.core.send("去观景台看星星吗", "home");
        await waitFor(() => t.ends().length === 1);
        const said = t.sentences() as { goRoom?: string | null; doIt: string | null }[];
        expect(said.map((s) => s.goRoom ?? null)).toEqual(["观景台", null]);
        expect(said.map((s) => s.doIt)).toEqual(["看星星", null]);
        const asked = JSON.stringify(t.provider.requests[0]!.messages);
        expect(asked).toContain("家里别的地方：卧室（躺着发呆、睡觉）；观景台（远眺、看星星）");
        expect(asked).toContain("去=");
        // not picking her room herself (or out of her rooms): no list, no going
        t.core.setContext({ place: "弗洛洛的书房", furniture: null, room });
        t.core.send("再去", "home");
        await waitFor(() => t.ends().length === 2);
        expect((t.sentences()[2] as { goRoom?: string | null }).goRoom ?? null).toBeNull();
        expect(JSON.stringify(t.provider.requests.at(-1)!.messages)).not.toContain("家里别的地方");
    });

    it("carries a tag written on its own line over to the next sentence", async () => {
        const t = setup({ replies: ["〔害羞·歪头〕\n……别这样看着我。"] });
        t.core.send("你真好看", "pet");
        await waitFor(() => t.ends().length === 1);
        expect(t.sentences()).toEqual([expect.objectContaining({ display: "……别这样看着我。", emotion: "害羞", action: "歪头", index: 0 })]);
    });
});

describe("interrupting", () => {
    it("keeps what was shown when there is no voice, and tells her next time", async () => {
        const t = setup({ delay: 3, replies: ["〔平静〕第一句话。〔平静〕第二句话还没有说完就被打断了。", "〔平静〕好。"] });
        t.core.send("说点什么", "pet");
        await waitFor(() => t.sentences().length === 1);
        t.core.interrupt("manual");
        expect(t.ends()[0]!.reason).toBe("interrupted");
        const said = t.log().filter((e) => e.role === "assistant");
        expect(said.map((e) => e.text)).toEqual(["第一句话。"]);
        expect(said[0]!.interrupted).toBe(true);
        t.core.send("继续", "pet");
        await waitFor(() => t.ends().length === 2);
        const msgs = t.provider.requests[1]!.messages;
        expect(msgs[1]).toEqual({ role: "assistant", content: "〔平静〕第一句话。" });
        expect(msgs[2]!.content).toContain("被打断");
    });

    it("cuts the sentence where the voice stopped", async () => {
        const t = setup({ replies: ["〔平静〕第一句话。〔微笑〕第二句话很长很长。"] });
        const id = t.core.send("说吧", "voice")!;
        // The voice reports playback, so the reply is not logged until it has been heard
        t.core.reportPlayback({ turnId: id, index: 0, phase: "start" });
        await waitFor(() => t.ends().length === 1);
        expect(t.log().filter((e) => e.role === "assistant")).toEqual([]);
        t.core.reportPlayback({ turnId: id, index: 0, phase: "end" });
        t.core.reportPlayback({ turnId: id, index: 1, phase: "start" });
        t.core.reportPlayback({ turnId: id, index: 1, phase: "progress", charIndex: 3 });
        t.core.interrupt("user_speaking");
        const said = t.log().filter((e) => e.role === "assistant");
        expect(said.map((e) => e.text)).toEqual(["第一句话。第二句……"]);
        expect(said[0]!.interrupted).toBe(true);
        expect(t.core.messages[t.core.messages.length - 1]).toEqual({ role: "assistant", content: "〔平静〕第一句话。〔微笑〕第二句……" });
        expect(t.events.filter((e) => e.type === "playback").length).toBe(4);
    });

    it("logs a voiced reply in full once its last sentence has been played", async () => {
        const t = setup({ replies: ["〔平静〕一句。〔平静〕两句。"] });
        const id = t.core.send("嗯", "voice")!;
        t.core.reportPlayback({ turnId: id, index: 0, phase: "start" });
        await waitFor(() => t.ends().length === 1);
        expect(t.core.busy()).toBe(true);
        t.core.reportPlayback({ turnId: id, index: 1, phase: "end" });
        expect(t.core.busy()).toBe(false);
        expect(t.log().filter((e) => e.role === "assistant").map((e) => [e.text, e.interrupted])).toEqual([["一句。两句。", undefined]]);
    });

    it("merges a message sent before she said anything with the next one", async () => {
        const t = setup({ delay: 20, replies: ["〔平静〕这句不会出现。", "〔平静〕两件事我都听到了。"] });
        t.core.send("第一件事", "pet");
        t.core.send("第二件事", "pet");
        await waitFor(() => t.ends().length === 2);
        expect(t.ends().map((e) => e.reason)).toEqual(["interrupted", "done"]);
        const msgs = t.provider.requests[1]!.messages;
        expect(msgs.length).toBe(1);
        expect(msgs[0]!.content).toContain("第一件事");
        expect(msgs[0]!.content).toContain("第二件事");
        expect(msgs[0]!.content).not.toContain("被打断");
    });
});

describe("from the phone", () => {
    it("says where the message came from, and the context tells her", async () => {
        const t = setup({ replies: ["〔微笑〕在呢。"] });
        const id = t.core.send("在吗", "phone");
        await waitFor(() => t.ends().length === 1);
        expect(t.events.find((e) => e.type === "user")).toEqual({ type: "user", text: "在吗", source: "phone" });
        expect(t.events.find((e) => e.type === "start")).toEqual({ type: "start", turnId: id, proactive: false, source: "phone" });
        expect(JSON.stringify(t.provider.requests[0]!.messages)).toContain("用手机发给你的");
        expect(t.log().filter((e) => e.role === "user").map((e) => e.source)).toEqual(["phone"]);
    });

    it("doesn't wait for the Mac's voice: the reply is logged as soon as it is written", async () => {
        const t = setup({ replies: ["〔平静〕一句。", "〔平静〕手机上的回答。"] });
        // the Mac's voice is in use (it reported playback a moment ago)
        const voiced = t.core.send("嗯", "voice")!;
        t.core.reportPlayback({ turnId: voiced, index: 0, phase: "start" });
        t.core.reportPlayback({ turnId: voiced, index: 0, phase: "end" });
        await waitFor(() => t.ends().length === 1);
        t.core.send("我在外面", "phone");
        await waitFor(() => t.ends().length === 2);
        expect(t.core.busy()).toBe(false);
        expect(t.log().filter((e) => e.role === "assistant").map((e) => e.text)).toEqual(["一句。", "手机上的回答。"]);
    });

    it("a message typed at the Mac carries its own source", async () => {
        const t = setup({ replies: ["〔平静〕你回来了。"] });
        t.core.send("你好", "pet");
        await waitFor(() => t.ends().length === 1);
        expect(t.events.find((e) => e.type === "start")).toMatchObject({ source: "pet" });
    });
});

describe("when Claude can't be used", () => {
    it("stops at the daily budget with a local line, without calling Claude", async () => {
        const t = setup({ settings: { dailyBudgetUsd: 0.5 } });
        t.ledger.add(0.6, "reply");
        t.core.send("在吗", "pet");
        await waitFor(() => t.ends().length === 1);
        expect(t.provider.requests.length).toBe(0);
        expect(t.ends()[0]!.reason).toBe("budget");
        expect(t.sentences()).toEqual([expect.objectContaining({ display: LINES.budget })]);
        expect(t.core.messages).toEqual([]);
        expect(t.log().some((e) => e.role === "event" && e.text.includes("上限"))).toBe(true);
    });

    it("says how to add a key when there is none", async () => {
        const t = setup({ noKey: true });
        t.core.send("在吗", "pet");
        await waitFor(() => t.ends().length === 1);
        const err = t.events.find((e) => e.type === "error") as Extract<ChatEvent, { type: "error" }>;
        expect(err.message).toContain("API 密钥");
        expect(err.fallbackLine).toContain("对话设置");
        expect(t.ends()[0]!.reason).toBe("error");
        expect(t.core.messages).toEqual([]);
    });

    it("forgets an unanswered message after a network error", async () => {
        const t = setup();
        t.provider.failWith = new ChatError("network", "socket hang up");
        t.core.send("在吗", "pet");
        await waitFor(() => t.ends().length === 1);
        expect((t.events.find((e) => e.type === "error") as { message: string }).message).toContain("网络");
        expect(t.core.messages).toEqual([]);
        expect(t.log().map((e) => e.role)).toEqual(["user", "event"]);
    });

    it("answers a refusal with her own line and drops the exchange from history", async () => {
        const t = setup();
        vi.spyOn(t.provider, "stream").mockResolvedValueOnce({ stopReason: "refusal", usage: { input: 10, cacheWrite: 0, cacheRead: 0, output: 0 } });
        t.core.send("越界的话", "pet");
        await waitFor(() => t.ends().length === 1);
        expect(t.sentences()).toEqual([expect.objectContaining({ display: LINES.refusal })]);
        expect(t.core.messages).toEqual([]);
    });
});

describe("her rights and her temper", () => {
    it("hands the commands in her tags to the program, and keeps them out of what is shown", async () => {
        const commands: { commands: LifeCommand[]; turnId: number }[] = [];
        const t = setup({ replies: ["〔平静·点头·提醒=2026-12-07 15:00 交作业〕记下了，明天三点叫你。"], life: { commands } });
        const id = t.core.send("明天下午三点提醒我交作业", "pet");
        await waitFor(() => t.ends().length === 1);
        expect(commands).toEqual([{ commands: [{ kind: "remind", at: "2026-12-07T15:00", text: "交作业" }], turnId: id }]);
        expect(t.sentences()).toEqual([expect.objectContaining({ display: "记下了，明天三点叫你。", action: "点头" })]);
    });

    it("tells her how often she teased lately, and what is going on in her life", async () => {
        const t = setup({
            replies: ["〔轻笑·别过脸·吐槽〕……你是认真的？", "〔平静〕嗯。"],
            life: { settings: { ...DEFAULT_LIFE, teasing: "open" }, context: () => ["对方正在专注做事，还剩约 20 分钟（一共 25 分钟）。对方不找你时，不要打扰。"] }
        });
        t.core.send("我觉得我是天才", "pet");
        await waitFor(() => t.ends().length === 1);
        expect(t.sentences()[0]).toMatchObject({ action: "别过脸", emotion: "轻笑" });
        t.core.send("真的", "pet");
        await waitFor(() => t.ends().length === 2);
        const req = t.provider.requests[1]!;
        expect(req.system[0]!.text).toContain("一开始就放得开");
        const user = req.messages[2]!.content;
        expect(user).toContain("你最近 1 次回复里吐槽了对方 1 次。");
        expect(user).toContain("对方正在专注做事");
    });

    it("still counts a tease that was cut off", async () => {
        const t = setup({ replies: ["〔轻笑·别过脸·吐槽〕……你是认真的？〔平静〕算了。", "〔平静〕嗯。"] });
        const id = t.core.send("我是天才", "voice")!;
        t.core.reportPlayback({ turnId: id, index: 0, phase: "start" });
        await waitFor(() => t.ends().length === 1);
        t.core.reportPlayback({ turnId: id, index: 0, phase: "progress", charIndex: 4 });
        t.core.send("真的", "voice");
        await waitFor(() => t.ends().length === 2);
        expect(t.core.messages[1]!.content).toMatch(/^〔轻笑·别过脸·吐槽〕/);
        expect(t.provider.requests[1]!.messages[2]!.content).toContain("你最近 1 次回复里吐槽了对方 1 次。");
    });

    it("speaks for her rights without counting against her day", async () => {
        const t = setup({ replies: ["〔平静〕……三点了。"] });
        const id = t.core.proactive({ reason: "reminder", kind: "remind", text: "交作业", at: "2026-12-07T15:00", lateMs: 0 }, { count: false });
        expect(id).toBeTypeOf("number");
        await waitFor(() => t.ends().length === 1);
        expect(t.memory.proactiveCount()).toBe(0);
        expect(t.provider.requests[0]!.messages[0]!.content).toContain("这次一定要开口");
    });
});

describe("speaking first", () => {
    it("can stay silent, leaving no trace", async () => {
        const t = setup({ replies: ["〔静默〕"] });
        expect(t.core.proactive({ reason: "startup" })).toBeTypeOf("number");
        await waitFor(() => t.ends().length === 1);
        expect(t.ends()[0]!.reason).toBe("silent");
        expect(t.sentences()).toEqual([]);
        expect(t.core.messages).toEqual([]);
        expect(t.log()).toEqual([]);
        expect(t.memory.proactiveCount()).toBe(1);
        expect(t.provider.requests[0]!.messages[0]!.content).toContain("主动开口的时机");
    });

    it("logs what she says as her own opening", async () => {
        const t = setup({ replies: ["〔平静〕……这么晚了，还不睡吗。"] });
        t.core.proactive({ reason: "late_night" });
        await waitFor(() => t.ends().length === 1);
        expect(t.log()).toEqual([expect.objectContaining({ role: "assistant", text: "……这么晚了，还不睡吗。", proactive: true })]);
        expect(t.core.messages.map((m) => m.role)).toEqual(["user", "assistant"]);
    });

    it("does not start while a reply is running or without a key", async () => {
        const t = setup({ delay: 5, replies: ["〔平静〕好长的一句话。"] });
        t.core.send("你好", "pet");
        expect(t.core.proactive({ reason: "return", awayMs: 3600_000 })).toBeNull();
        await waitFor(() => t.ends().length === 1);
        expect(setup({ noKey: true }).core.proactive({ reason: "startup" })).toBeNull();
    });
});

describe("history from the chat log", () => {
    it("rebuilds alternating turns and skips events and unanswered messages", () => {
        const msgs = historyFromLog([
            { t: "2026-12-06T10:00:00.000Z", role: "assistant", text: "……你来了。", raw: "〔平静〕……你来了。", proactive: true },
            { t: "2026-12-06T10:01:00.000Z", role: "user", text: "嗯" },
            { t: "2026-12-06T10:01:01.000Z", role: "user", text: "我回来了" },
            { t: "2026-12-06T10:01:05.000Z", role: "assistant", text: "欢迎。", raw: "〔微笑〕欢迎。" },
            { t: "2026-12-06T10:02:00.000Z", role: "event", text: "出错：网络" },
            { t: "2026-12-06T10:03:00.000Z", role: "user", text: "没回答的" }
        ]);
        expect(msgs.map((m) => m.role)).toEqual(["user", "assistant", "user", "assistant"]);
        expect(msgs[0]!.content).toContain("主动开了口");
        expect(msgs[2]!.content).toContain("嗯\n我回来了");
        expect(msgs[3]!.content).toBe("〔微笑〕欢迎。");
    });

    it("is loaded when the app starts again", async () => {
        const t = setup({ replies: ["〔平静〕记得。"] });
        t.core.send("还记得我吗", "pet");
        await waitFor(() => t.ends().length === 1);
        const again = new ChatCore({
            memory: t.memory,
            ledger: t.ledger,
            getProvider: () => t.provider,
            getSettings: () => t.settings,
            emit: () => {},
            now: () => t.clock.now
        });
        again.init();
        cores.push(again);
        expect(again.messages.map((m) => m.role)).toEqual(["user", "assistant"]);
        expect(again.lastChat()).not.toBeNull();
    });
});

describe("folding into memory", () => {
    const result = {
        profile: "# 关于你\n\n## 确定的\n\n- 名字：Breeze\n\n## 我猜的\n\n- 大概会弹钢琴（说起琴键很熟）\n\n## 存疑的\n\n- 说自己从不熬夜（可现在是晚上八点还在聊，再看看）\n",
        relationship: "# 我们的关系\n\n还算陌生，但她记住了对方的名字。\n\n## 为什么\n\n- 对方第一次就报了名字，很坦率。",
        thoughts: "# 我的心事\n\n- 想问问 Breeze 弹的是什么曲子。",
        diaries: [
            { day: "2026-12-06", text: "# 2026-12-06\n\n今天对方告诉我，叫 Breeze。" },
            { day: "1999-01-01", text: "不该写的日子" }
        ]
    };

    it("happens after 10 quiet minutes, with the memory model, and keeps backups", async () => {
        vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
        const t = setup({ replies: ["〔微笑〕Breeze……我记住了。"], jsonReplies: [result] });
        t.core.send("我叫 Breeze", "pet");
        await vi.advanceTimersByTimeAsync(10);
        expect(t.ends().length).toBe(1);
        await vi.advanceTimersByTimeAsync(IDLE_MS + 10);
        expect(t.provider.requests.length).toBe(2);
        const req = t.provider.requests[1]!;
        expect(req.model).toBe("claude-opus-5-5");
        expect(req.messages[0]!.content).toContain("对方：我叫 Breeze");
        expect(req.messages[0]!.content).toContain('days="2026-12-06"');
        expect(req.messages[0]!.content).toContain("<current_thoughts>");
        expect(req.system[0]!.text).toContain("## 我猜的");
        expect(t.memory.readProfile()).toContain("名字：Breeze");
        expect(t.memory.readProfile()).toContain("## 存疑的");
        expect(t.memory.readRelationship()).toContain("## 为什么");
        expect(t.memory.readThoughts()).toContain("什么曲子");
        expect(t.memory.readDiary("2026-12-06")).toContain("叫 Breeze");
        expect(t.memory.readDiary("1999-01-01")).toBeNull();
        expect(readdirSync(join(t.dir, "备份")).length).toBe(3); // the old 关于你, 我们的关系 and 我的心事
        expect(t.memory.unconsolidated()).toEqual([]);
        // Nothing new: no second call
        await t.core.consolidateNow();
        expect(t.provider.requests.length).toBe(2);
    });

    it("skips the call when only she spoke", async () => {
        const t = setup({ replies: ["〔平静〕……早。"] });
        t.core.proactive({ reason: "startup" });
        await waitFor(() => t.ends().length === 1);
        await t.core.consolidateNow();
        expect(t.provider.requests.length).toBe(1);
        expect(t.memory.unconsolidated()).toEqual([]);
    });

    it("leaves everything as it was when the call fails, and never deletes logs", async () => {
        const t = setup({ replies: ["〔平静〕嗯。"] });
        t.core.send("今天好累", "pet");
        await waitFor(() => t.ends().length === 1);
        const before = t.memory.readProfile();
        await t.core.consolidateNow(); // no scripted JSON reply: fails
        expect(t.memory.readProfile()).toBe(before);
        expect(t.memory.unconsolidated().length).toBe(2);
        expect(existsSync(join(t.dir, "聊天记录", "2026-12-06.jsonl"))).toBe(true);
        expect(readFileSync(join(t.dir, "聊天记录", "2026-12-06.jsonl"), "utf8")).toContain("今天好累");
    });
});

describe("talking on the phone while the Mac was away", () => {
    it("gives the phone her prompt and the conversation, each message of yours cut to its time", async () => {
        const t = setup({ replies: ["〔平静〕嗯。"] });
        t.core.send("我出门了", "pet");
        await waitFor(() => t.ends().length === 1);
        const p = t.core.offlinePack();
        expect(p.system.map((b) => b.text).join("\n")).toContain("测试用的弗洛洛");
        expect(p.history.map((m) => m.role)).toEqual(["user", "assistant"]);
        expect(p.history[0]!.content).toBe(leanContent(p.history[0]!.content));
        expect(p.history[0]!.content).toContain("我出门了");
        expect(p.history[1]!.content).toBe("〔平静〕嗯。");
    });

    it("logs what was said there, goes on from it, and does what still makes sense of her tags", async () => {
        const commands: { commands: LifeCommand[]; turnId: number }[] = [];
        const t = setup({ replies: ["〔平静〕回来啦。"], life: { settings: DEFAULT_LIFE, commands } });
        // 20:00 at the Mac; the phone's lines are from 19:00–19:10 the same evening
        const ok = t.core.absorbOffline([
            { id: "aaaaaaaa", t: new Date("2026-12-06T19:00:00").toISOString(), role: "user", text: "在吗" },
            {
                id: "bbbbbbbb",
                t: new Date("2026-12-06T19:01:00").toISOString(),
                role: "assistant",
                text: "在。好，明天叫你。",
                raw: "〔平静·提醒=2026-12-07 15:00 交作业〕在。〔平静·提醒=2026-12-06 18:00 早就过了〕〔平静·放歌=晴天·睡觉=00:30〕好，明天叫你。"
            }
        ]);
        expect(ok).toBe(true);
        const log = t.log();
        expect(log.map((e) => [e.role, e.text, e.source, e.offline])).toEqual([
            ["user", "在吗", "phone", true],
            ["assistant", "在。好，明天叫你。", "phone", true]
        ]);
        // the reminder still ahead and the bedtime; not the past one, nor the song
        expect(commands).toHaveLength(1);
        expect(commands[0]!.commands.map((c) => c.kind)).toEqual(["remind", "bedtime"]);
        // the next message goes on from there
        t.core.send("我到家了", "pet");
        await waitFor(() => t.ends().length === 1);
        const sent = t.provider.requests.at(-1)!.messages;
        expect(sent.map((m) => m.role)).toEqual(["user", "assistant", "user"]);
        expect(sent[0]!.content).toContain("在吗");
        expect(sent[1]!.content).toContain("提醒=2026-12-07 15:00");
    });

    it("waits while she is replying, and puts lines from before her memory's last fold just after it", async () => {
        const t = setup({ replies: ["〔平静〕好。"], delay: 30 });
        t.core.send("等一下", "pet");
        expect(t.core.absorbOffline([{ id: "cccccccc", t: new Date().toISOString(), role: "user", text: "x" }])).toBe(false);
        await waitFor(() => t.ends().length === 1);
        const upTo = vi.spyOn(t.memory, "consolidatedUpTo").mockReturnValue(new Date("2026-12-06T19:30:00").toISOString());
        expect(t.core.absorbOffline([{ id: "dddddddd", t: new Date("2026-12-06T19:00:00").toISOString(), role: "user", text: "早先说的" }])).toBe(true);
        upTo.mockRestore();
        const line = t.log().find((e) => e.text === "早先说的")!;
        expect(Date.parse(line.t)).toBeGreaterThan(Date.parse(new Date("2026-12-06T19:30:00").toISOString()));
    });
});
