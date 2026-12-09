import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { DEFAULT_CHAT_SETTINGS } from "../../src/shared/chat";
import { DEFAULT_LIFE, type OutingSettings } from "../../src/shared/life";
import { buildConsolidationRequest, consolidate } from "../../src/main/chat/consolidate";
import { FILES, MemoryStore, migrateHobbies, OLD_SELF_BAN, parseSeen } from "../../src/main/chat/memory";
import { buildSystem, lifeRules, mustSpeak, proactiveNote } from "../../src/main/chat/prompt";
import { FakeProvider } from "../../src/main/chat/provider";
import { parseSentence } from "../../src/main/chat/text";
import { UsageLedger } from "../../src/main/chat/usage";
import { BROWSE_SYSTEM, LOOKUP_SYSTEM, Outings } from "../../src/main/life/outings";
import defaultHobbies from "../../src/main/life/hobbies-default.md?raw";

const at = (t: string): Date => new Date(`2026-12-08T${t}:00`);

function setup(opts: { settings?: Partial<OutingSettings>; hobbies?: string } = {}) {
    const dir = mkdtempSync(join(tmpdir(), "phrolova-self-"));
    const clock = { now: at("10:00") };
    const memory = new MemoryStore(dir, "# 人设卡\n测试用的弗洛洛\n", () => clock.now, { hobbies: opts.hobbies ?? "# 我的爱好\n\n- 小提琴\n" });
    memory.ensure();
    memory.writeProfile("# 关于你\n\n## 确定的\n\n- 名字是小明，住在柏林。\n");
    const ledger = new UsageLedger(join(dir, "usage.json"), () => memory.today());
    const provider = new FakeProvider();
    let settings: OutingSettings = { ...DEFAULT_LIFE.outings, ...opts.settings };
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
    const aboutHer = {
        notes: {
            items: [
                { title: "玩家热议弗洛洛的强度", url: "https://example.com/tier", source: "Example 论坛", summary: "有玩家认为她在新版本里排不进第一梯队，也有人说配队得当很强。", why: "她自己" }
            ]
        },
        sources: [{ url: "https://example.com/tier", title: "Tier" }]
    };
    return { dir, clock, memory, ledger, provider, events, outings, aboutHer, set: (o: Partial<OutingSettings>) => (settings = { ...settings, ...o }) };
}

describe("she may look herself up", () => {
    it("is no longer kept away from herself: her hobbies have a section about her instead of a ban", () => {
        expect(BROWSE_SYSTEM).not.toContain("「弗洛洛 / Phrolova」这个角色相关的任何东西");
        expect(BROWSE_SYSTEM).toContain("弗洛洛 / Phrolova");
        expect(BROWSE_SYSTEM).toContain("剧透没关系");
        expect(BROWSE_SYSTEM).toContain("成人内容（包括成人向的同人）");
        expect(defaultHobbies).toContain("## 我自己");
        expect(defaultHobbies).not.toContain(OLD_SELF_BAN);

        // an older hobbies file loses the ban once and gains the section; her own edits stay
        const old = "# 我的爱好\n\n## 常去看的\n\n- 小提琴\n- 我加的：古琴\n\n## 最近好奇的\n\n- 后摇\n\n## 不去看的\n\n" + OLD_SELF_BAN + "\n- 政治、八卦、成人内容。\n";
        const next = migrateHobbies(old);
        expect(next).not.toContain(OLD_SELF_BAN);
        expect(next).toContain("我加的：古琴");
        expect(next.indexOf("## 我自己")).toBeLessThan(next.indexOf("## 最近好奇的"));
        expect(migrateHobbies(next)).toBe(next);
        // she deleted the section herself later: it doesn't come back
        const without = next.replace(/## 我自己[\s\S]*?(?=## 最近好奇的)/, "");
        expect(migrateHobbies(without)).toBe(without);

        // and the file on disk is fixed when memory starts up
        const dir = mkdtempSync(join(tmpdir(), "phrolova-self-mig-"));
        const m = new MemoryStore(dir, "# 人设", () => at("10:00"), { hobbies: old });
        m.ensure();
        expect(readFileSync(join(dir, FILES.hobbies), "utf8")).toContain("## 我自己");
        writeFileSync(join(dir, FILES.hobbies), without, "utf8");
        m.ensure();
        expect(readFileSync(join(dir, FILES.hobbies), "utf8")).not.toContain("## 我自己");
    });

    it("goes where she said she wants to next, and then lets the wish go", async () => {
        const t = setup();
        t.outings.setWish("玩家怎么评价我的新皮肤");
        expect(t.outings.status().wish).toBe("玩家怎么评价我的新皮肤");
        t.provider.browseReplies.push(t.aboutHer);
        t.provider.jsonReplies.push({ thoughts: ["排不进？配队都不会，还谈什么梯队。"], share: 0, opener: "", self_view: "# 别人眼里的我\n\n- 有人说我排不进第一梯队。可笑。" });
        await t.outings.goNow();
        const req = t.provider.browseRequests[0]!;
        expect(req.user).toContain("<her_wish>\n玩家怎么评价我的新皮肤\n</her_wish>");
        expect(req.user).not.toContain("小明");
        expect(t.outings.status().wish).toBeNull();
        // what she makes of it is hers, kept, and in front of her when she talks
        expect(t.memory.readSelfView()).toContain("可笑。");
        const thoughtsReq = t.provider.requests.at(-1)!;
        expect(thoughtsReq.system[0]!.text).toContain("<current_self_view>\n（还没有）");
        expect(thoughtsReq.system[0]!.text).toContain("认同、不服、嫌弃");
        const sys = buildSystem("人设", { profile: "", relationship: "", thoughts: "", recentDiaries: [], selfView: t.memory.readSelfView() })[1]!.text;
        expect(sys).toContain("<how_others_see_me>");
        expect(sys).toContain("不是你的记忆");
        // without anything about her, the file is left alone
        t.provider.browseReplies.push(t.aboutHer);
        t.provider.jsonReplies.push({ thoughts: ["嗯。"], share: 0, opener: "", self_view: "" });
        await t.outings.goNow();
        expect(t.memory.readSelfView()).toContain("可笑。");
    });

    it("says in reorganising that she may wish for her next outing, herself included", async () => {
        const dir = mkdtempSync(join(tmpdir(), "phrolova-self-con-"));
        const m = new MemoryStore(dir, "# 人设", () => at("20:00"));
        m.ensure();
        m.appendLog({ t: "2026-12-08T19:00:00.000Z", role: "user", text: "网上都说你新皮肤好看" });
        const req = buildConsolidationRequest(m, m.unconsolidated());
        expect(req.system[0]!.text).toContain("outing_wish");
        expect(req.system[0]!.text).toContain("「我自己」那一节是你对自己的好奇");
        const provider = new FakeProvider({
            jsonReplies: [{ profile: "", relationship: "", thoughts: "", hobbies: "", diaries: [], signature: "", avatar_wish: "", mood: "", outing_wish: "大家怎么说我的新皮肤" }]
        });
        const done = await consolidate(m, provider, "claude-opus-5-5");
        expect(done?.extras.outingWish).toBe("大家怎么说我的新皮肤");
    });
});

describe("looking something up from the chat", () => {
    it("comes from her tag, and her rules say when it's hers to use", () => {
        expect(parseSentence("〔思考·去查=玩家怎么评价我的强度〕……我去看看。", null).commands).toEqual([{ kind: "look_up", topic: "玩家怎么评价我的强度" }]);
        expect(lifeRules(DEFAULT_LIFE)).toContain("去查=要查的事");
        expect(lifeRules({ ...DEFAULT_LIFE, outings: { ...DEFAULT_LIFE.outings, lookUps: false } })).not.toContain("去查=");
    });

    it("is a small outing of its own: only the topic, three searches, then she tells you with the link", async () => {
        const t = setup();
        t.provider.browseReplies.push(t.aboutHer);
        t.provider.jsonReplies.push({ thoughts: ["他们懂什么。"], share: 1, opener: "网上有人说我排不进第一梯队。", self_view: "# 别人眼里的我\n\n- 强度？可笑。" });
        const r = await t.outings.lookUp("玩家怎么评价我的强度");
        expect(r).toMatchObject({ ok: true, items: 1, topic: "玩家怎么评价我的强度" });
        expect(r.found).toContain("「玩家热议弗洛洛的强度」（Example 论坛）");
        expect(r.found).toContain("你当时的感想：他们懂什么。");
        expect(r.found).toContain("你想好的开口：网上有人说我排不进第一梯队。");
        const req = t.provider.browseRequests[0]!;
        expect(req.system).toBe(LOOKUP_SYSTEM);
        expect(req.user).toContain("<look_up>\n玩家怎么评价我的强度\n</look_up>");
        expect(req.user).not.toContain("小明");
        expect(req.maxSearches).toBe(3);
        expect(req.maxFetches).toBe(2);
        expect(parseSeen(t.memory.readSeen(t.memory.today())!)[0]!.title).toBe("玩家热议弗洛洛的强度");
        expect(t.memory.readSeen(t.memory.today())).toContain("## 10:00 去查「玩家怎么评价我的强度」");
        expect(t.events.at(-1)).toContain("去网上查了「玩家怎么评价我的强度」");
        expect(t.outings.status().lookUps).toMatchObject({ today: 1, running: null });
        // the turn in which she tells you: she has to speak, and the link goes under the sentence she tags
        const cue = { reason: "lookup" as const, topic: r.topic, found: r.found };
        expect(mustSpeak(cue)).toBe(true);
        expect(proactiveNote(cue)).toContain("查完回来了");
        expect(proactiveNote(cue)).toContain("「分享」");
        expect(t.outings.takeShare()).toEqual({ title: "玩家热议弗洛洛的强度", url: "https://example.com/tier", source: "Example 论坛" });
        // it doesn't use up today's one thing from her outing
        expect(t.outings.takeShare()).toBeNull();
    });

    it("three times a day, half a dollar a day, and not when you switched it off", async () => {
        const t = setup();
        for (let i = 0; i < 3; i++) {
            t.provider.browseReplies.push({ notes: { items: [] }, sources: [] });
            expect((await t.outings.lookUp(`第 ${i + 1} 件事`)).ok).toBe(true);
        }
        expect(t.outings.lookUpContext()).toEqual(["今天你还能自己去网上查 0 次。"]);
        const r = await t.outings.lookUp("第 4 件事");
        expect(r).toMatchObject({ ok: false, note: "今天已经查了 3 次" });
        expect(proactiveNote({ reason: "lookup", topic: "第 4 件事", found: "", failed: r.note })).toContain("没去成：今天已经查了 3 次");
        // a new day starts over
        t.clock.now = new Date("2026-12-09T10:00:00");
        expect(t.outings.cannotLookUp()).toBeNull();

        const u = setup({ settings: { lookUps: false } });
        expect((await u.outings.lookUp("什么")).note).toContain("关着");
        expect(u.outings.lookUpContext()).toEqual([]);

        const v = setup();
        v.ledger.add(4.95, "reply");
        expect((await v.outings.lookUp("什么")).note).toContain("总花费");
    });
});
