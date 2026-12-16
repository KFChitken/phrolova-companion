// She knows what she did by herself (her little book, shared/doings.ts) and what is in the room she is in
// (shared/roomAbout.ts): what goes into her messages, and into her diary.
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { DEFAULT_CHAT_SETTINGS, type ChatEvent } from "../../src/shared/chat";
import type { RoomView } from "../../src/shared/roomAbout";
import { ChatCore } from "../../src/main/chat/core";
import { buildConsolidationRequest, consolidate } from "../../src/main/chat/consolidate";
import { DOINGS_DIR, DoingsBook } from "../../src/main/chat/doings";
import { MemoryStore } from "../../src/main/chat/memory";
import { FakeProvider } from "../../src/main/chat/provider";
import { UsageLedger } from "../../src/main/chat/usage";
import { doingOf } from "../../src/main/presets/brain";

const cores: ChatCore[] = [];
afterEach(() => {
    for (const c of cores.splice(0)) c.dispose();
});

function setup(replies: string[]) {
    const dir = mkdtempSync(join(tmpdir(), "phrolova-aware-"));
    const clock = { now: new Date("2026-12-11T15:00:00") };
    const memory = new MemoryStore(dir, "# 人设卡\n测试用的弗洛洛\n", () => clock.now);
    const ledger = new UsageLedger(join(dir, "usage.json"), () => memory.today());
    const provider = new FakeProvider({ replies, jsonReplies: [], delay: 0 });
    const book = new DoingsBook(dir, () => clock.now);
    const events: ChatEvent[] = [];
    const core = new ChatCore({
        memory,
        ledger,
        getProvider: () => provider,
        getSettings: () => DEFAULT_CHAT_SETTINGS,
        emit: (e) => events.push(e),
        doings: (since) => book.lines(since, memory.consolidatedUpTo()),
        doingsDiary: () => book.diary(memory.consolidatedUpTo()),
        now: () => clock.now
    });
    core.init();
    cores.push(core);
    const ends = () => events.filter((e) => e.type === "end").length;
    /** What the latest message she was sent says */
    const lastSent = (): string => {
        const req = provider.requests[provider.requests.length - 1]!;
        const content = req.messages[req.messages.length - 1]!.content;
        return typeof content === "string" ? content : JSON.stringify(content);
    };
    const later = (ms: number): void => {
        clock.now = new Date(clock.now.getTime() + ms);
    };
    return { dir, clock, memory, provider, book, core, ends, lastSent, later };
}

async function waitFor(check: () => boolean, ms = 2000): Promise<void> {
    const start = Date.now();
    while (!check()) {
        if (Date.now() - start > ms) throw new Error("timed out");
        await new Promise((r) => setTimeout(r, 2));
    }
}

const bedroom: RoomView = { kind: "bedroom", name: "弗洛洛的卧室", things: null, flower: "花_满天星", canDo: ["改谱子", "梳头"], note: "" };

describe("what she did by herself", () => {
    it("is told once, after which only what is new; the rest of today stays in a line", async () => {
        const t = setup(["〔平静〕嗯。", "〔平静〕好。", "〔平静〕在。"]);
        t.book.note({ text: "随便走了走", group: "在桌面上" });
        t.later(60_000);
        t.core.send("在吗", "pet");
        await waitFor(() => t.ends() === 1);
        expect(t.lastSent()).toContain("你上次回话以后自己做过的事");
        expect(t.lastSent()).toContain("15:00 在桌面上：随便走了走");
        t.later(60_000);
        t.book.note({ text: "梳头", group: "在卧室里" });
        t.later(60_000);
        t.core.send("在干嘛", "home");
        await waitFor(() => t.ends() === 2);
        expect(t.lastSent()).toContain("15:02 在卧室里：梳头");
        expect(t.lastSent()).not.toContain("15:00 在桌面上");
        expect(t.lastSent()).toContain("今天早些时候你还在桌面上随便走了走");
        // nothing new since her reply
        t.later(60_000);
        t.core.send("嗯", "home");
        await waitFor(() => t.ends() === 3);
        expect(t.lastSent()).not.toContain("你上次回话以后");
    });

    it("is kept in her memory folder, a file a day, and goes to her diary", () => {
        const t = setup([]);
        t.book.note({ text: "抬手指挥了一段", group: "在桌面上" });
        const file = readFileSync(join(t.dir, DOINGS_DIR, "2026-12-11.jsonl"), "utf8");
        expect(JSON.parse(file.trim())).toMatchObject({ text: "抬手指挥了一段", group: "在桌面上" });
        const req = buildConsolidationRequest(t.memory, [{ t: t.clock.now.toISOString(), role: "user", text: "你好" }], null, [], null, "", t.book.diary(null));
        expect(req.user).toContain("<her_doings>");
        expect(req.user).toContain("15:00 在桌面上：抬手指挥了一段");
    });

    it("counts the pre-made lines she said, but not the touches (they have their own lines)", () => {
        expect(doingOf({ kind: "poke", zone: "head" }, "别闹。")).toBeNull();
        expect(doingOf({ kind: "outfit" }, "新衣服？")).toBeNull();
        expect(doingOf({ kind: "arrive", zone: "bedroom" }, "回卧室？我现在还不困呢。")).toEqual({ text: "对方来卧室看你时说了「回卧室？我现在还不困呢。」", gist: "说了句话" });
        // one the app had her say on her own: told with the touches' lines already
        expect(doingOf({ kind: "mumble" }, "……今天的风有点大。")).toMatchObject({ told: true, text: "自言自语，说了「……今天的风有点大。」" });
        // sitting on a window's edge: when it was, and not told some other way
        expect(doingOf({ kind: "perch", zone: "sit" }, "我在这儿坐一会儿。")).toEqual({ text: "在窗口上沿坐下时说了「我在这儿坐一会儿。」", gist: "说了句话" });
        expect(doingOf({ kind: "perch", zone: "fling" }, "你是想把我甩下去吗？")).toEqual({ text: "坐着的窗口被对方猛甩时说了「你是想把我甩下去吗？」", gist: "说了句话" });
        expect(doingOf({ kind: "perch", zone: "back" }, "又回到这里了。")?.text).toBe("被对方拎起来又放回窗沿时说了「又回到这里了。」");
        // …and all of her on top of a window (kneeling there, not on its edge)
        expect(doingOf({ kind: "perch", zone: "sit", top: true }, "我在这儿坐一会儿。")?.text).toBe("在窗口顶上坐下时说了「我在这儿坐一会儿。」");
        expect(doingOf({ kind: "perch", zone: "shift", top: true }, "坐久了，换个姿势。")?.text).toBe("在窗口顶上换姿势时说了「坐久了，换个姿势。」");
        // on her own platform, not a window
        expect(doingOf({ kind: "perch", zone: "sit", own: true }, "我在这儿坐一会儿。")?.text).toBe("在自己的台子边上坐下时说了「我在这儿坐一会儿。」");
        expect(doingOf({ kind: "perch", zone: "sit", top: true, own: true }, "我在这儿坐一会儿。")?.text).toBe("在自己的台子上坐下时说了「我在这儿坐一会儿。」");
        // at the bottom of the screen, where she stands: on its edge, or on the floor there
        expect(doingOf({ kind: "perch", zone: "sit", ground: true }, "我在这儿坐一会儿。")?.text).toBe("在屏幕最下沿坐下时说了「我在这儿坐一会儿。」");
        expect(doingOf({ kind: "perch", zone: "shift", top: true, ground: true }, "换个姿势。")?.text).toBe("在屏幕最下面换姿势时说了「换个姿势。」");
        expect(doingOf({ kind: "perch", zone: "ride", own: true }, "像坐在船上一样。")?.text).toBe("坐着的台子被对方拖着走时说了「像坐在船上一样。」");
        expect(doingOf({ kind: "perch", zone: "fling", top: true }, "你是想把我甩下去吗？")?.text).toBe("坐着的窗口被对方猛甩时说了「你是想把我甩下去吗？」");
        // on her lycoris wand
        expect(doingOf({ kind: "perch", zone: "call", own: true, wand: true }, "彼岸花，开吧。")).toEqual({ text: "召唤法杖时说了「彼岸花，开吧。」", gist: "说了句话" });
        expect(doingOf({ kind: "perch", zone: "sit", own: true, wand: true }, "还是坐在这里舒服。")?.text).toBe("召唤法杖坐上去时说了「还是坐在这里舒服。」");
        expect(doingOf({ kind: "perch", zone: "fling", own: true, wand: true }, "法杖可不是让你这样甩的。")?.text).toBe("坐着的法杖被对方猛甩时说了「法杖可不是让你这样甩的。」");
        expect(doingOf({ kind: "perch", zone: "charm", own: true, wand: true }, "今天的我，好像格外爱笑。")?.text).toBe("在法杖上心情好、撩着头发笑时说了「今天的我，好像格外爱笑。」");
        expect(doingOf({ kind: "perch", zone: "close", own: true, wand: true }, "坐够了，下去走走。")?.text).toBe("自己收起法杖跳下来时说了「坐够了，下去走走。」");
        expect(doingOf({ kind: "perch", zone: "down", own: true, wand: true }, "这么快就要我下来？")?.text).toBe("对方让你从法杖上下来时说了「这么快就要我下来？」");
    });
});

describe("her flowers", () => {
    const withBunches: RoomView = { ...bedroom, flower: "花_满天星", flowers: ["花_满天星", "花_雏菊"] };

    it("are hers to pick when she thinks it over, from what her bedroom has; the room then says she picked them", async () => {
        const t = setup(["〔平静〕嗯。", "〔平静〕是我挑的。"]);
        // no bedroom yet: nothing to pick from, nothing asked
        expect(buildConsolidationRequest(t.memory, [{ t: t.clock.now.toISOString(), role: "user", text: "你好" }]).user).not.toContain("<flowers>");
        t.core.setContext({ place: "弗洛洛的卧室", furniture: null, room: withBunches });
        expect(t.memory.flowers()).toMatchObject({ choices: ["满天星", "雏菊"], pick: null });
        t.core.send("我来了", "home");
        await waitFor(() => t.ends() === 1);
        expect(t.lastSent()).toContain("插什么花由你自己挑（能插的有满天星、白色雏菊），你还没挑过");
        const req = buildConsolidationRequest(t.memory, t.memory.unconsolidated());
        expect(req.user).toContain("卧室梳妆台上的花由你自己挑，能插的有：满天星、雏菊。");
        expect(req.user).toContain("现在插的是满天星，是先摆上的，你还没自己挑过。");
        expect(req.system[0]!.text).toContain("11. flowers：");
        t.provider.jsonReplies.push({ profile: "", relationship: "", thoughts: "", hobbies: "", diaries: [], signature: "", avatar_wish: "", mood: "", outing_wish: "", stage: "", flowers: "雏菊：他说喜欢" });
        const done = await consolidate(t.memory, t.provider, "claude-opus-5-5");
        expect(done?.flowers).toBe("雏菊：他说喜欢");
        expect(t.memory.flowers().pick).toMatchObject({ kind: "雏菊", why: "他说喜欢" });
        // not in yet (they go in when she sees to them): she knows she picked them
        t.core.send("梳妆台上的花呢", "home");
        await waitFor(() => t.ends() === 2);
        expect(t.lastSent()).toContain("你今天已经挑好要换成白色雏菊：他说喜欢，还没换上");
        // two days on, in: hers, and why
        t.later(2 * 86_400_000);
        t.core.setContext({ place: "弗洛洛的卧室", furniture: null, room: { ...withBunches, flower: "花_雏菊" } });
        expect(buildConsolidationRequest(t.memory, [{ t: t.clock.now.toISOString(), role: "user", text: "嗯" }]).user).toContain("现在插的是白色雏菊，2 天前你自己挑的（他说喜欢）。");
    });

    it("stay as they are when she leaves it empty or names ones she cannot have", async () => {
        const t = setup([]);
        t.core.setContext({ place: "弗洛洛的卧室", furniture: null, room: withBunches });
        t.memory.appendLog({ t: t.clock.now.toISOString(), role: "user", text: "晚安" });
        t.provider.jsonReplies.push({ profile: "", relationship: "", thoughts: "", hobbies: "", diaries: [], signature: "", avatar_wish: "", mood: "", outing_wish: "", stage: "", flowers: "玫瑰：想要红的" });
        const done = await consolidate(t.memory, t.provider, "claude-opus-5-5");
        expect(done?.flowers).toBe("");
        expect(t.memory.flowers().pick).toBeNull();
    });
});

describe("the room she is in", () => {
    it("is told whole when you first write to her there, then in a line, and whole again when you name something in it", async () => {
        const t = setup(["〔平静〕嗯。", "〔平静〕好。", "〔平静〕是满天星。", "〔平静〕回来了。"]);
        t.core.setContext({ place: "弗洛洛的卧室，在梳妆台前梳头", furniture: null, room: bedroom });
        t.core.send("我来了", "home");
        await waitFor(() => t.ends() === 1);
        expect(t.lastSent()).toContain("四柱床的床头靠着后墙");
        expect(t.lastSent()).toContain("你在这里会做的事：改谱子、梳头");
        t.core.send("今天好累", "home");
        await waitFor(() => t.ends() === 2);
        expect(t.lastSent()).toContain("「弗洛洛的卧室」里有：四柱床");
        expect(t.lastSent()).toContain("梳妆台上一瓶满天星");
        expect(t.lastSent()).not.toContain("四柱床的床头靠着后墙");
        // what she does here, by the names 「做=…」 takes, with every message
        expect(t.lastSent()).toContain("你在这里会做的事：改谱子、梳头（平时由程序安排；想现在就去做，在标签里写「做=名字」）。");
        t.core.send("梳妆台上那瓶白花是什么？", "home");
        await waitFor(() => t.ends() === 3);
        expect(t.lastSent()).toContain("细长颈的青瓷瓶里插着满天星");
        // out of her home and back: whole again
        t.core.setContext(null);
        t.core.setContext({ place: "弗洛洛的卧室", furniture: null, room: bedroom });
        t.core.send("我回来了", "home");
        await waitFor(() => t.ends() === 4);
        expect(t.lastSent()).toContain("四柱床的床头靠着后墙");
    });

    it("tells her what you wrote about the room, and again when you change it", async () => {
        const t = setup(["〔平静〕嗯。", "〔平静〕好。"]);
        t.core.setContext({ place: "弗洛洛的卧室", furniture: null, room: bedroom });
        t.core.send("嗨", "home");
        await waitFor(() => t.ends() === 1);
        t.core.setContext({ place: "弗洛洛的卧室", furniture: null, room: { ...bedroom, note: "衣柜里那条白裙子是我送你的。" } });
        t.core.send("嗯", "home");
        await waitFor(() => t.ends() === 2);
        expect(t.lastSent()).toContain("对方写给你的、关于这个房间的话：衣柜里那条白裙子是我送你的。");
    });

    it("ignores a room view that is not one", async () => {
        const t = setup(["〔平静〕嗯。"]);
        t.core.setContext({ place: "车库", furniture: null, room: { kind: "garage" } as unknown as RoomView });
        t.core.send("嗨", "home");
        await waitFor(() => t.ends() === 1);
        expect(t.lastSent()).not.toContain("里有：");
    });
});
