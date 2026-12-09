import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { DEFAULT_CHAT_SETTINGS } from "../../src/shared/chat";
import { DEFAULT_LIFE, type OutingSettings } from "../../src/shared/life";
import { MemoryStore, parseSeen } from "../../src/main/chat/memory";
import { browseLoop, type BrowseReply, ChatError, FakeProvider } from "../../src/main/chat/provider";
import { UsageLedger } from "../../src/main/chat/usage";
import { BROWSE_SYSTEM, browseCost, cleanNotes, dueSlot, Outings, outingSlots, SUBMIT_TOOL } from "../../src/main/life/outings";

const away = (o: Partial<OutingSettings> = {}): OutingSettings => ({ ...DEFAULT_LIFE.outings, ...o });
const at = (t: string): Date => new Date(`2026-12-07T${t}:00`);
const H = 3600_000;

describe("when she goes out", () => {
    it("once a day: while you are away from 9, by 18:00 at the latest", () => {
        const s = away();
        expect(outingSlots(s)).toEqual([{ from: 540, by: 1080 }]);
        expect(dueSlot(at("08:30"), 3000, s, [], null)).toBeNull(); // too early
        expect(dueSlot(at("10:00"), 60, s, [], null)).toBeNull(); // you are here
        expect(dueSlot(at("10:00"), 25 * 60, s, [], null)).toEqual({ slot: 0, why: "away" });
        expect(dueSlot(at("18:00"), 5, s, [], null)).toEqual({ slot: 0, why: "due" });
        expect(dueSlot(at("18:00"), 5, s, [0], null)).toBeNull(); // already went
        // the Mac slept through the evening: made up later, but not after 23:00 (5 hours) or in the small hours
        expect(dueSlot(at("22:30"), 5, s, [], null)).toEqual({ slot: 0, why: "due" });
        expect(dueSlot(at("23:10"), 5, s, [], null)).toBeNull();
        expect(dueSlot(at("02:00"), 9999, s, [], null)).toBeNull();
    });

    it("twice a day: morning and afternoon, two hours apart at least", () => {
        const s = away({ perDay: 2 });
        expect(dueSlot(at("10:00"), 25 * 60, s, [], null)).toEqual({ slot: 0, why: "away" });
        // the afternoon one never goes before the morning one
        expect(dueSlot(at("12:00"), 25 * 60, s, [], null)?.slot).toBe(0);
        expect(dueSlot(at("13:30"), 5, s, [], null)).toEqual({ slot: 0, why: "due" });
        expect(dueSlot(at("14:00"), 25 * 60, s, [0], at("13:30").getTime())).toBeNull(); // too soon after
        expect(dueSlot(at("16:00"), 25 * 60, s, [0], at("13:30").getTime())).toEqual({ slot: 1, why: "away" });
        expect(dueSlot(at("18:00"), 5, s, [0], at("13:30").getTime())).toEqual({ slot: 1, why: "due" });
    });

    it("at set times; paused means never", () => {
        const s = away({ when: "fixed", perDay: 2, times: ["18:00", "12:00"] });
        expect(outingSlots(s)).toEqual([
            { from: 720, by: 720 },
            { from: 1080, by: 1080 }
        ]);
        expect(dueSlot(at("11:59"), 9999, s, [], null)).toBeNull(); // away doesn't matter at set times
        expect(dueSlot(at("12:00"), 5, s, [], null)).toEqual({ slot: 0, why: "due" });
        expect(outingSlots(away({ when: "fixed", perDay: 1, times: ["18:00", "12:00"] }))).toEqual([{ from: 1080, by: 1080 }]);
        expect(outingSlots(away({ perDay: 0 }))).toEqual([]);
        expect(dueSlot(at("18:00"), 5, away({ perDay: 0 }), [], null)).toBeNull();
    });
});

describe("her notes from the browse call", () => {
    const sources = [
        { url: "https://www.example.com/violin-auction", title: "A 1714 Stradivarius goes to auction" },
        { url: "https://news.example.org/a?b=1", title: "Moon" },
        { url: "https://xhamster.com/x", title: "no" }
    ];
    const note = (url: string, extra: Record<string, unknown> = {}) => ({ title: "一把 1714 年的小提琴", url, source: "Example", summary: "拍卖行说……", why: "她拉琴", ...extra });

    it("keeps only links the searches returned, cut to size, once each", () => {
        const notes = cleanNotes(
            {
                items: [
                    note("https://www.example.com/violin-auction/"), // trailing slash: still the same page
                    note("https://www.example.com/violin-auction"), // twice
                    note("https://made-up.example.net/page"), // never returned
                    note("javascript:alert(1)"),
                    note("https://xhamster.com/x"), // blocked site
                    note("https://news.example.org/a?b=1", { title: "月" + "亮".repeat(80), source: "", summary: "很长".repeat(300) }),
                    { title: "", url: "https://news.example.org/a?b=1", summary: "" }
                ]
            },
            sources,
            new Set()
        );
        expect(notes.map((n) => n.url)).toEqual(["https://www.example.com/violin-auction", "https://news.example.org/a?b=1"]);
        expect(Array.from(notes[1]!.title).length).toBe(40);
        expect(Array.from(notes[1]!.summary).length).toBe(300);
        expect(notes[1]!.source).toBe("news.example.org"); // no source given: the site
    });

    it("skips what she read in the last days, and anything that isn't notes", () => {
        expect(cleanNotes({ items: [note("https://www.example.com/violin-auction")] }, sources, new Set(["https://www.example.com/violin-auction"]))).toEqual([]);
        expect(cleanNotes(null, sources, new Set())).toEqual([]);
        expect(cleanNotes({ items: "x" }, sources, new Set())).toEqual([]);
    });
});

describe("the browse loop", () => {
    const submit = (items: unknown[]) => ({ type: "tool_use", id: "t1", name: SUBMIT_TOOL.name, input: { items } });
    const search = (url: string) => ({ type: "web_search_tool_result", tool_use_id: "s", content: [{ type: "web_search_result", url, title: "T", encrypted_content: "x" }] });
    const fetched = (url: string) => ({ type: "web_fetch_tool_result", tool_use_id: "f", content: { type: "web_fetch_result", url, content: { type: "document", title: "Page" } } });
    const usage = (input: number, searches = 0, fetches = 0) => ({ input_tokens: input, output_tokens: 100, server_tool_use: { web_search_requests: searches, web_fetch_requests: fetches } });
    const run = (replies: BrowseReply[], overBudget = () => false) => {
        const sent: unknown[][] = [];
        const result = browseLoop({ user: "去逛吧", submit: SUBMIT_TOOL, overBudget }, async (messages) => {
            sent.push(structuredClone(messages));
            const r = replies.shift();
            if (!r) throw new Error("no more replies");
            return r;
        });
        return { result, sent };
    };

    it("resumes a paused turn with the paused reply unchanged, and adds up what was spent", async () => {
        const paused: BrowseReply = { content: [search("https://a.example/1"), { type: "server_tool_use", id: "s2", name: "web_search", input: { query: "q" } }], stop_reason: "pause_turn", usage: usage(1000, 2) };
        const done: BrowseReply = { content: [fetched("https://b.example/2"), submit([{ title: "x" }])], stop_reason: "tool_use", usage: usage(3000, 1, 1) };
        const { result, sent } = run([paused, done]);
        const r = await result;
        expect(r.stop).toBe("submitted");
        expect(r.notes).toEqual({ items: [{ title: "x" }] });
        expect(r.usage.input).toBe(4000);
        expect([r.searches, r.fetches]).toEqual([3, 1]);
        expect(r.sources.map((s) => s.url)).toEqual(["https://a.example/1", "https://b.example/2"]);
        expect(sent[1]).toEqual([{ role: "user", content: "去逛吧" }, { role: "assistant", content: paused.content }]);
    });

    it("reminds once to hand in the notes, then gives up", async () => {
        const talk: BrowseReply = { content: [{ type: "text", text: "我找到了……" }], stop_reason: "end_turn", usage: usage(100) };
        const ok = run([talk, { content: [submit([])], stop_reason: "tool_use", usage: usage(100) }]);
        expect((await ok.result).stop).toBe("submitted");
        expect((ok.sent[1]![2] as { content: string }).content).toContain("submit_notes");
        const no = run([talk, { ...talk }]);
        expect((await no.result).stop).toBe("no_notes");
    });

    it("stops when over budget, on a refusal, and on a cut-off tool call", async () => {
        const paused: BrowseReply = { content: [search("https://a.example/1")], stop_reason: "pause_turn", usage: usage(1000, 1) };
        expect((await run([paused], () => true).result).stop).toBe("over_budget");
        expect((await run([{ content: [], stop_reason: "refusal", usage: usage(10) }]).result).stop).toBe("refusal");
        expect((await run([{ content: [submit([])], stop_reason: "max_tokens", usage: usage(10) }]).result).stop).toBe("max_tokens");
    });

    it("costs tokens at the model's price plus a cent a search", () => {
        expect(browseCost("claude-sonnet-5-5", { usage: { input: 100_000, cacheWrite: 0, cacheRead: 0, output: 2000 }, searches: 5 })).toBeCloseTo(0.2 + 0.02 + 0.05, 5);
    });
});

function setup(opts: { settings?: Partial<OutingSettings>; profile?: string } = {}) {
    const dir = mkdtempSync(join(tmpdir(), "phrolova-outings-"));
    const clock = { now: at("10:00") };
    const memory = new MemoryStore(dir, "# 人设卡\n测试用的弗洛洛\n", () => clock.now, { hobbies: "# 我的爱好\n\n- 小提琴\n- 红醋栗\n" });
    memory.ensure();
    if (opts.profile) memory.writeProfile(opts.profile);
    const ledger = new UsageLedger(join(dir, "usage.json"), () => memory.today());
    const provider = new FakeProvider();
    let settings = away(opts.settings);
    const events: string[] = [];
    const outings = new Outings({
        memory,
        ledger,
        getProvider: () => provider,
        chatSettings: () => DEFAULT_CHAT_SETTINGS,
        settings: () => settings,
        statePath: join(dir, "outings-state.json"),
        logEvent: (t) => events.push(t),
        changed: () => undefined,
        now: () => clock.now
    });
    const found = {
        notes: {
            items: [
                { title: "一把 1714 年的斯特拉迪瓦里要拍卖", url: "https://example.com/strad", source: "Example News", summary: "拍卖行说这把琴保存完好，估价两千万美元。", why: "她拉琴" },
                { title: "下周有英仙座流星雨", url: "https://example.org/meteor", source: "Sky", summary: "天文台说峰值在周四凌晨。", why: "她喜欢夜晚" }
            ]
        },
        sources: [
            { url: "https://example.com/strad", title: "Strad" },
            { url: "https://example.org/meteor", title: "Meteor" }
        ]
    };
    return { dir, clock, memory, ledger, provider, events, outings, found, set: (o: Partial<OutingSettings>) => (settings = { ...settings, ...o }) };
}

describe("an outing", () => {
    it("goes when you have been away, keeps notes, and keeps one thing to tell you", async () => {
        const t = setup({ profile: "# 关于你\n\n## 确定的\n\n- 名字是小明，住在柏林。\n" });
        t.provider.browseReplies.push(t.found);
        t.provider.jsonReplies.push({ thoughts: ["琴还在，拉过它的人都不在了。", "凌晨的事，我替你看着。"], share: 1, opener: "有人要拍卖一把三百年前的琴。" });
        t.outings.tick({ now: at("10:00"), idleSec: 60 });
        expect(t.outings.current).toBeNull(); // you are here
        t.outings.tick({ now: at("10:00"), idleSec: 25 * 60 });
        const r = await t.outings.current!;
        expect(r).toMatchObject({ ok: true, items: 2 });

        // the browse call saw her hobbies, and nothing about you
        const req = t.provider.browseRequests[0]!;
        expect(req.user).toContain("红醋栗");
        expect(req.system).toBe(BROWSE_SYSTEM);
        expect(`${req.system}${req.user}`).not.toContain("小明");
        expect(req.user).not.toContain("also_for_them");
        expect(req.maxSearches).toBe(6);
        expect(req.blockedDomains).toContain("pornhub.com");
        // her thoughts were written with her character card, the notes wrapped as someone else's words
        const thoughtsReq = t.provider.requests.at(-1)!;
        expect(thoughtsReq.system[0]!.text).toContain("测试用的弗洛洛");
        expect(thoughtsReq.messages[0]!.content).toContain("不是对我说的");

        const file = t.memory.readSeen(t.memory.today())!;
        expect(file).toContain("## 10:00 出门");
        const items = parseSeen(file);
        expect(items.map((i) => [i.title, i.thought, i.told])).toEqual([
            ["一把 1714 年的斯特拉迪瓦里要拍卖", "琴还在，拉过它的人都不在了。", true],
            ["下周有英仙座流星雨", "凌晨的事，我替你看着。", false]
        ]);
        expect(t.events[0]).toContain("记下了 2 件事");
        expect(t.ledger.todayUsd()).toBeGreaterThan(0);
        expect(t.outings.status()).toMatchObject({ running: false, today: 1, share: { title: "一把 1714 年的斯特拉迪瓦里要拍卖" } });

        // offered when she speaks first, or in the evening; not in the middle of the day
        expect(t.outings.context(null, at("11:00"))).toEqual([]);
        expect(t.outings.context({ reason: "startup" }, at("11:00")).join("\n")).toContain("想好的开口：有人要拍卖一把三百年前的琴。");
        expect(t.outings.context(null, at("19:00")).join("\n")).toContain("「分享」");
        // she said it: the link, once; the notes say so
        expect(t.outings.takeShare()).toEqual({ title: "一把 1714 年的斯特拉迪瓦里要拍卖", url: "https://example.com/strad", source: "Example News" });
        expect(t.outings.takeShare()).toBeNull();
        expect(t.outings.shareReady()).toBe(false);
        expect(t.memory.seenDigest()).toContain("（告诉过对方）");
        expect(t.memory.recentSeenTitles()).toHaveLength(2);
        // the same day she goes out no more
        t.outings.tick({ now: at("12:30"), idleSec: 25 * 60 });
        expect(t.outings.current).toBeNull();
    });

    it("lets the thing go after being offered three times", async () => {
        const t = setup();
        t.provider.browseReplies.push(t.found);
        t.provider.jsonReplies.push({ thoughts: ["a", "b"], share: 2, opener: "" });
        await t.outings.goNow();
        for (let i = 0; i < 3; i++) expect(t.outings.context({ reason: "return", awayMs: H }, at("11:00")).length).toBe(2);
        expect(t.outings.shareReady()).toBe(false);
        expect(t.outings.context({ reason: "return", awayMs: H }, at("15:00"))).toEqual([]);
    });

    it("tells the browse call what you allowed, and nothing else", async () => {
        const t = setup({ settings: { forYou: "柏林的音乐会" } });
        await t.outings.goNow();
        expect(t.provider.browseRequests[0]!.user).toContain("柏林的音乐会");
    });

    it("keeps within the money: the day's cap for outings, and the whole day's budget", async () => {
        const t = setup({ settings: { dailyCapUsd: 0.3 } });
        t.ledger.add(4.9, "reply");
        expect((await t.outings.goNow()).note).toContain("总花费");
        const u = setup({ settings: { dailyCapUsd: 0.2 } });
        u.provider.browseReplies.push(u.found);
        u.provider.jsonReplies.push({ thoughts: [], share: 0, opener: "" });
        await u.outings.goNow(); // the fake browse costs about $0.2
        expect((await u.outings.goNow()).note).toContain("到了上限");
        // the browse call is told how much room is left
        const req = u.provider.browseRequests[0]!;
        expect(req.overBudget({ usage: { input: 50_000, cacheWrite: 0, cacheRead: 0, output: 0 }, searches: 6, fetches: 0 })).toBe(false);
        expect(req.overBudget({ usage: { input: 100_000, cacheWrite: 0, cacheRead: 0, output: 0 }, searches: 6, fetches: 0 })).toBe(true);
    });

    it("nothing worth noting is fine; a failure is tried again an hour later", async () => {
        const t = setup();
        t.provider.browseReplies.push({ notes: { items: [] }, sources: [] });
        expect(await t.outings.goNow()).toMatchObject({ ok: true, items: 0 });
        expect(t.events[0]).toContain("没看到");

        const u = setup();
        u.provider.failWith = new ChatError("network", "offline");
        u.clock.now = at("18:00");
        u.outings.tick({ now: at("18:00"), idleSec: 5 });
        expect(await u.outings.current!).toMatchObject({ ok: false });
        u.provider.failWith = null;
        u.provider.browseReplies.push(u.found);
        u.provider.jsonReplies.push({ thoughts: [], share: 0, opener: "" });
        u.clock.now = at("18:30");
        u.outings.tick({ now: at("18:30"), idleSec: 5 });
        expect(u.outings.current).toBeNull(); // not yet
        u.clock.now = at("19:05");
        u.outings.tick({ now: at("19:05"), idleSec: 5 });
        expect(await u.outings.current!).toMatchObject({ ok: true, items: 2 });
        const saved = JSON.parse(readFileSync(join(u.dir, "outings-state.json"), "utf8"));
        expect(saved.done).toEqual([0]);
    });

    it("keeps the notes when her thoughts fail", async () => {
        const t = setup();
        t.provider.browseReplies.push(t.found); // no JSON reply scripted: her thoughts fail
        expect(await t.outings.goNow()).toMatchObject({ ok: true, items: 2 });
        expect(parseSeen(t.memory.readSeen(t.memory.today())!).every((i) => !i.told && !i.thought)).toBe(true);
        expect(t.outings.shareReady()).toBe(false);
    });
});
