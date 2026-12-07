import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { type ChatEvent, DEFAULT_CHAT_SETTINGS } from "../../src/shared/chat";
import { DEFAULT_LIFE, type SeenLink } from "../../src/shared/life";
import { applyConsolidation, consolidate } from "../../src/main/chat/consolidate";
import { ChatCore } from "../../src/main/chat/core";
import { formatSeenItem, MemoryStore, parseSeen, type SeenItem } from "../../src/main/chat/memory";
import { type ProactiveInput, ProactiveScheduler } from "../../src/main/chat/proactive";
import { buildSystem, lifeRules, mustSpeak, type ProactiveCue, proactiveNote } from "../../src/main/chat/prompt";
import { FakeProvider } from "../../src/main/chat/provider";
import { UsageLedger } from "../../src/main/chat/usage";

const cores: ChatCore[] = [];
afterEach(() => {
    for (const c of cores.splice(0)) c.dispose();
});

const item = (title: string, extra: Partial<SeenItem> = {}): SeenItem => ({
    title,
    url: `https://example.com/${encodeURIComponent(title)}`,
    source: "Example",
    summary: "页面上说……",
    why: "",
    thought: "",
    told: false,
    said: false,
    ...extra
});

function setup(replies: string[] = [], share: SeenLink | null = null) {
    const dir = mkdtempSync(join(tmpdir(), "phrolova-share-"));
    const clock = { now: new Date("2026-12-07T19:00:00") };
    const memory = new MemoryStore(dir, "# 人设卡\n测试用的弗洛洛\n", () => clock.now);
    const ledger = new UsageLedger(join(dir, "usage.json"), () => memory.today());
    const provider = new FakeProvider({ replies });
    const events: ChatEvent[] = [];
    const cues: (ProactiveCue | null)[] = [];
    let pending = share;
    const core = new ChatCore({
        memory,
        ledger,
        getProvider: () => provider,
        getSettings: () => DEFAULT_CHAT_SETTINGS,
        emit: (e) => events.push(e),
        getLife: () => DEFAULT_LIFE,
        lifeContext: (cue) => {
            cues.push(cue);
            return pending ? [`你今天看到了「${pending.title}」`] : [];
        },
        takeShare: () => {
            const s = pending;
            pending = null;
            return s;
        },
        now: () => clock.now
    });
    core.init();
    cores.push(core);
    const ends = () => events.filter((e) => e.type === "end");
    const log = () => memory.listLogDays().flatMap((d) => memory.readLog(d));
    return { dir, clock, memory, provider, events, cues, core, ends, log };
}

async function waitFor(check: () => boolean, ms = 2000): Promise<void> {
    const start = Date.now();
    while (!check()) {
        if (Date.now() - start > ms) throw new Error("timed out");
        await new Promise((r) => setTimeout(r, 2));
    }
}

describe("telling you what she saw", () => {
    const link = { title: "一把 1714 年的小提琴要拍卖", url: "https://example.com/strad", source: "Example News" };

    it("a sentence tagged 分享 gets the link card under it, once, and the log keeps it", async () => {
        const t = setup(["〔思考·分享〕……有人在拍卖一把三百年前的琴。〔平静·分享〕琴还在，拉过它的人都不在了。"], link);
        t.core.proactive({ reason: "startup" });
        await waitFor(() => t.ends().length === 1);
        expect(t.cues[0]).toEqual({ reason: "startup" });
        expect(t.events.map((e) => e.type)).toEqual(["start", "sentence", "share", "sentence", "end"]);
        expect(t.events[2]).toEqual({ type: "share", turnId: 1, ...link });
        const her = t.log().find((e) => e.role === "assistant")!;
        expect(her.links).toEqual([link]);
        expect(her.proactive).toBe(true);
        // the context told her about it when she spoke first
        expect(t.provider.requests[0]!.messages[0]!.content).toContain("你今天看到了「一把 1714 年的小提琴要拍卖」");
    });

    it("nothing to share: the tag is just a tag; a message you wrote has no cue", async () => {
        const t = setup(["〔思考·分享〕嗯。"]);
        t.core.send("今天看到什么了", "pet");
        await waitFor(() => t.ends().length === 1);
        expect(t.cues).toEqual([null]);
        expect(t.events.some((e) => e.type === "share")).toBe(false);
        expect(t.log().find((e) => e.role === "assistant")!.links).toBeUndefined();
    });

    it("remembers the last week's finds, and recalls a day's notes when the talk touches them", async () => {
        const t = setup(["〔平静〕嗯。"]);
        t.memory.appendSeen("2026-12-07", ["## 10:00 出门", formatSeenItem(item("斯特拉迪瓦里拍卖", { thought: "琴比人活得久。", told: true, said: true }))].join("\n\n"));
        t.memory.appendSeen("2026-11-20", ["## 10:00 出门", formatSeenItem(item("英仙座流星雨", { summary: "流星雨的峰值在周四凌晨。" }))].join("\n\n"));
        t.core.send("流星雨是什么时候来着", "pet");
        await waitFor(() => t.ends().length === 1);
        const req = t.provider.requests[0]!;
        expect(req.system[1]!.text).toContain("<seen_online>");
        expect(req.system[1]!.text).toContain("12月7日「斯特拉迪瓦里拍卖」：琴比人活得久。（告诉过对方）");
        expect(req.system[1]!.text).not.toContain("英仙座"); // older than a week
        expect(req.messages[0]!.content).toContain('<seen day="2026-11-20">');
        expect(req.messages[0]!.content).toContain("不是对你说的话");
    });
});

describe("her notes on file", () => {
    it("are written and read back the same way", () => {
        const a = item("A", { why: "她拉琴", thought: "嗯。", told: true });
        const b = item("B");
        const parsed = parseSeen(`# 2026-12-07 她看到的\n\n（说明）\n\n## 10:00 出门\n\n${formatSeenItem(a)}\n\n${formatSeenItem(b)}\n`);
        expect(parsed).toEqual([a, b]);
    });

    it("the digest is newest first and stops at its length", () => {
        const dir = mkdtempSync(join(tmpdir(), "phrolova-seen-"));
        const m = new MemoryStore(dir, "# 人设", () => new Date("2026-12-07T12:00:00"));
        m.appendSeen("2026-12-06", formatSeenItem(item("昨天的")));
        m.appendSeen("2026-12-07", formatSeenItem(item("今天的")));
        expect(m.seenDigest().split("\n")).toEqual(["12月7日「今天的」", "12月6日「昨天的」"]);
        expect(m.seenDigest(7, 12)).toBe("12月7日「今天的」");
        m.markSeenSaid("2026-12-07", "https://example.com/never");
        expect(m.readSeen("2026-12-07")).not.toContain("已经说了");
    });
});

describe("reorganising memory", () => {
    it("also rewrites her hobbies, and hands back her signature and avatar wish", async () => {
        const dir = mkdtempSync(join(tmpdir(), "phrolova-consolidate-"));
        const m = new MemoryStore(dir, "# 人设", () => new Date("2026-12-07T20:00:00"), { hobbies: "# 我的爱好\n\n- 小提琴\n" });
        m.ensure();
        m.appendLog({ t: "2026-12-07T19:00:00.000Z", role: "user", text: "我最近在听后摇" });
        const provider = new FakeProvider({
            jsonReplies: [
                {
                    profile: "# 关于你\n\n## 确定的\n\n- 最近在听后摇。\n",
                    relationship: "# 我们的关系\n\n还不熟。\n",
                    thoughts: "# 我的心事\n\n- 后摇是什么？\n",
                    hobbies: "# 我的爱好\n\n- 小提琴\n\n## 最近好奇的\n\n- 后摇\n",
                    diaries: [],
                    signature: "今日休止。",
                    avatar_wish: ""
                }
            ]
        });
        const done = await consolidate(m, provider, "claude-opus-5-5", "旧签名");
        expect(done?.extras).toEqual({ signature: "今日休止。", avatarWish: "" });
        expect(m.readHobbies()).toContain("后摇");
        const user = provider.requests[0]!.messages[0]!.content;
        expect(user).toContain("<current_hobbies>");
        expect(user).toContain("<current_signature>\n旧签名");
        expect(provider.requests[0]!.system[0]!.text).toContain("avatar_wish");
        // an older reply without the new fields still works
        applyConsolidation(m, { profile: "", relationship: "", thoughts: "", diaries: [] } as never, []);
        expect(m.readHobbies()).toContain("后摇");
    });
});

describe("when she tells you", () => {
    const base = (now: string, idleSec: number, extra: Partial<ProactiveInput> = {}): ProactiveInput => ({
        now: new Date(now),
        idleSec,
        enabled: true,
        countToday: 0,
        busy: false,
        lastChatAt: null,
        ...extra
    });

    it("coming back after 20 minutes is enough when she has something; it doesn't need her daily turns", () => {
        const s = new ProactiveScheduler();
        s.startup(base("2026-12-07T10:00:00", 5, { enabled: false }));
        s.tick(base("2026-12-07T10:01:00", 5));
        expect(s.tick(base("2026-12-07T10:25:00", 5))).toBeNull(); // nothing to tell: 24 minutes isn't "back"
        const t = new ProactiveScheduler();
        t.startup(base("2026-12-07T10:00:00", 5, { enabled: false }));
        t.tick(base("2026-12-07T10:01:00", 5));
        const d = t.tick(base("2026-12-07T10:25:00", 5, { shareReady: true, enabled: false, countToday: 5 }));
        expect(d?.reason).toBe("share");
        expect(d?.reason === "share" && d.awayMs).toBeGreaterThanOrEqual(20 * 60_000);
    });

    it("an ordinary return wins when she may speak; focus keeps her quiet", () => {
        const s = new ProactiveScheduler();
        s.startup(base("2026-12-07T10:00:00", 5, { enabled: false }));
        s.tick(base("2026-12-07T10:01:00", 5));
        expect(s.tick(base("2026-12-07T11:00:00", 5, { shareReady: true }))?.reason).toBe("return");
        const q = new ProactiveScheduler();
        q.startup(base("2026-12-07T10:00:00", 5, { enabled: false }));
        q.tick(base("2026-12-07T10:01:00", 5));
        expect(q.tick(base("2026-12-07T11:00:00", 5, { shareReady: true, quiet: true }))).toBeNull();
    });

    it("the cue and the rules", () => {
        const cue: ProactiveCue = { reason: "share", awayMs: 25 * 60_000 };
        expect(mustSpeak(cue)).toBe(false);
        expect(proactiveNote(cue)).toContain("想告诉对方的事");
        expect(proactiveNote(cue)).toContain("〔静默〕");
        expect(lifeRules(DEFAULT_LIFE)).toContain("「分享」");
        expect(lifeRules(DEFAULT_LIFE)).toContain("「换头像」");
        expect(lifeRules({ ...DEFAULT_LIFE, avatarLocked: true, outings: { ...DEFAULT_LIFE.outings, perDay: 0 } })).not.toMatch(/换头像|标签里加「分享」/);
        const sys = buildSystem("# 人设", { profile: "", relationship: "", thoughts: "", recentDiaries: [] });
        expect(sys[1]!.text).not.toContain("<seen_online>");
    });
});
