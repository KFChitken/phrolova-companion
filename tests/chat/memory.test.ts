import { existsSync, mkdtempSync, readdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { contentHash, dayKey, DEFAULT_PROFILE, MemoryStore, shiftDay } from "../../src/main/chat/memory";

const at = (s: string): Date => new Date(s);

function store(now = at("2026-12-06T20:00:00")): { m: MemoryStore; dir: string; clock: { now: Date } } {
    const dir = mkdtempSync(join(tmpdir(), "phrolova-mem-"));
    const clock = { now };
    const m = new MemoryStore(dir, "# 人设卡\n测试人设\n", () => clock.now);
    m.ensure();
    return { m, dir, clock };
}

describe("days", () => {
    it("start at 4 AM local time", () => {
        expect(dayKey(at("2026-12-06T03:59:00"))).toBe("2026-12-05");
        expect(dayKey(at("2026-12-06T04:00:00"))).toBe("2026-12-06");
    });
    it("can be shifted across months", () => {
        expect(shiftDay("2026-12-01", 1)).toBe("2026-11-30");
        expect(shiftDay("2026-12-01", -1)).toBe("2026-12-02");
    });
});

describe("MemoryStore", () => {
    it("creates the starting files once and never overwrites them", () => {
        const { m, dir } = store();
        expect(readFileSync(join(dir, "人设卡.md"), "utf8")).toContain("测试人设");
        expect(m.readProfile()).toBe(DEFAULT_PROFILE);
        expect(m.readRelationship()).toContain("初识");
        m.writeProfile("# 关于你\n- 叫 Breeze\n");
        m.ensure();
        expect(m.readProfile()).toContain("Breeze");
    });

    it("keeps the old version in 备份/ whenever a file is rewritten", () => {
        const { m, dir } = store();
        m.writeProfile("# 关于你\n- 第一版\n");
        m.writeProfile("# 关于你\n- 第二版\n");
        m.writeProfile("# 关于你\n- 第二版\n"); // unchanged: no extra backup
        const backups = readdirSync(join(dir, "备份"));
        expect(backups.length).toBe(2);
        expect(backups.some((f) => readFileSync(join(dir, "备份", f), "utf8").includes("第一版"))).toBe(true);
    });

    it("appends chat log lines to the file of their day and reads them back", () => {
        const { m, dir } = store();
        m.appendLog({ t: at("2026-12-06T02:00:00").toISOString(), role: "user", text: "深夜好" });
        m.appendLog({ t: at("2026-12-06T09:00:00").toISOString(), role: "user", text: "早上好" });
        m.appendLog({ t: at("2026-12-06T09:00:05").toISOString(), role: "assistant", text: "……早。", raw: "〔平静〕……早。" });
        expect(m.listLogDays()).toEqual(["2026-12-05", "2026-12-06"]);
        expect(m.readLog("2026-12-06").map((e) => e.text)).toEqual(["早上好", "……早。"]);
        expect(m.recentLog(2).map((e) => e.text)).toEqual(["早上好", "……早。"]);
        expect(m.recentLog(10).length).toBe(3);
        expect(existsSync(join(dir, "聊天记录", "2026-12-05.jsonl"))).toBe(true);
    });

    it("tracks what has been folded into memory", () => {
        const { m } = store();
        const t1 = at("2026-12-06T09:00:00").toISOString();
        const t2 = at("2026-12-06T09:01:00").toISOString();
        m.appendLog({ t: t1, role: "user", text: "一" });
        m.appendLog({ t: t2, role: "user", text: "二" });
        expect(m.unconsolidated().length).toBe(2);
        m.markConsolidated(t1);
        expect(m.unconsolidated().map((e) => e.text)).toEqual(["二"]);
        m.markConsolidated(t2);
        expect(m.unconsolidated()).toEqual([]);
    });

    it("returns the last week of diaries and searches older ones", () => {
        const { m } = store(at("2026-12-10T12:00:00"));
        m.writeDiary("2026-11-01", "# 2026-11-01\n他说起学钢琴的事。");
        m.writeDiary("2026-12-04", "# 2026-12-04\n今天很安静。");
        m.writeDiary("2026-12-10", "# 2026-12-10\n他回来得很晚。");
        expect(m.recentDiaries(7).map((d) => d.day)).toEqual(["2026-12-04", "2026-12-10"]);
        const found = m.searchDiaries("我想重新学钢琴", { exclude: new Set(["2026-12-04", "2026-12-10"]), limit: 3 });
        expect(found.map((d) => d.day)).toEqual(["2026-11-01"]);
    });

    it("counts how often she spoke first today", () => {
        const { m, clock } = store();
        expect(m.proactiveCount()).toBe(0);
        m.bumpProactive();
        m.bumpProactive();
        expect(m.proactiveCount()).toBe(2);
        clock.now = at("2026-12-07T10:00:00");
        expect(m.proactiveCount()).toBe(0);
    });
});

describe("files the program ships", () => {
    const fresh = (legacy: string[] = []) => {
        const dir = mkdtempSync(join(tmpdir(), "phrolova-managed-"));
        return { dir, m: new MemoryStore(dir, "# 人设卡\n新版\n", () => at("2026-12-06T20:00:00"), { legacyPersonaHashes: legacy }) };
    };

    it("starts with her thoughts and a three-part profile", () => {
        const { m } = store();
        expect(m.readThoughts()).toContain("# 我的心事");
        expect(m.readProfile()).toContain("## 确定的");
        expect(m.readProfile()).toContain("## 我猜的");
        expect(m.readProfile()).toContain("## 存疑的");
    });

    it("replaces a character card nobody edited, keeping the old one in 备份/", () => {
        const old = "# 人设卡\n旧版\n";
        const { dir, m } = fresh([contentHash(old)]);
        writeFileSync(join(dir, "人设卡.md"), old);
        m.ensure();
        expect(m.readPersona()).toContain("新版");
        expect(existsSync(join(dir, "人设卡（新版）.md"))).toBe(false);
        expect(readdirSync(join(dir, "备份")).some((f) => readFileSync(join(dir, "备份", f), "utf8").includes("旧版"))).toBe(true);
    });

    it("never overwrites an edited card: the new one goes beside it, once", () => {
        const { dir, m } = fresh([contentHash("# 人设卡\n旧版\n")]);
        writeFileSync(join(dir, "人设卡.md"), "# 人设卡\n我自己改过的\n");
        m.ensure();
        expect(m.readPersona()).toContain("我自己改过的");
        expect(readFileSync(join(dir, "人设卡（新版）.md"), "utf8")).toContain("新版");
        // The user looked at it and deleted it: not written again for the same version
        unlinkSync(join(dir, "人设卡（新版）.md"));
        m.ensure();
        expect(existsSync(join(dir, "人设卡（新版）.md"))).toBe(false);
        expect(m.readPersona()).toContain("我自己改过的");
    });

    it("updates a file it wrote itself, and offers the next version of one the user changed", () => {
        const { dir, m } = fresh();
        expect(m.syncManaged("她的过去/总览.md", "第一版")).toBe("created");
        expect(m.syncManaged("她的过去/总览.md", "第一版")).toBe("unchanged");
        expect(m.syncManaged("她的过去/总览.md", "第二版")).toBe("updated");
        expect(readFileSync(join(dir, "她的过去", "总览.md"), "utf8")).toBe("第二版");
        writeFileSync(join(dir, "她的过去", "总览.md"), "第二版，加了我的补充");
        expect(m.syncManaged("她的过去/总览.md", "第三版")).toBe("offered");
        expect(m.syncManaged("她的过去/总览.md", "第三版")).toBe("kept");
        expect(readFileSync(join(dir, "她的过去", "总览（新版）.md"), "utf8")).toBe("第三版");
        expect(readFileSync(join(dir, "她的过去", "总览.md"), "utf8")).toContain("我的补充");
        // Once the user copies the new version over, it is tracked again
        writeFileSync(join(dir, "她的过去", "总览.md"), "第三版");
        expect(m.syncManaged("她的过去/总览.md", "第三版")).toBe("unchanged");
        expect(m.syncManaged("她的过去/总览.md", "第四版")).toBe("updated");
    });
});

describe("her past", () => {
    const past = {
        "总览.md": "# 总览\n\n她记得的一切。\n",
        "赫卡忒.md": "# 赫卡忒\n\n关键词：赫卡忒、指挥棒、召唤\n\n她挥动指挥棒，赫卡忒便回应。\n",
        "花海.md": "# 花海\n\n关键词：花海、彼岸、约定\n\n一片开满花的地方，那里有一个没完成的约定。也说到了指挥棒。\n"
    };
    const withPast = () => {
        const dir = mkdtempSync(join(tmpdir(), "phrolova-past-"));
        const m = new MemoryStore(dir, "# 人设卡\n", () => at("2026-12-06T20:00:00"), { past });
        m.ensure();
        return { dir, m };
    };

    it("is copied into her memory folder, overview apart from the entries", () => {
        const { dir, m } = withPast();
        expect(readFileSync(join(dir, "她的过去", "赫卡忒.md"), "utf8")).toContain("指挥棒");
        expect(m.readPastOverview()).toContain("她记得的一切");
        expect(m.listPastEntries().map((e) => e.id)).toEqual(["花海", "赫卡忒"]);
    });

    it("comes to mind by its keywords, not by a passing word in the text", () => {
        const { m } = withPast();
        expect(m.searchPast("你的指挥棒是做什么的", { exclude: new Set(), limit: 2 }).map((e) => e.id)).toEqual(["赫卡忒"]);
        expect(m.searchPast("你见过彼岸的花海吗", { exclude: new Set(), limit: 2 }).map((e) => e.id)).toEqual(["花海"]);
        expect(m.searchPast("你见过彼岸的花海吗", { exclude: new Set(["花海"]), limit: 2 })).toEqual([]);
        expect(m.searchPast("今天好累", { exclude: new Set(), limit: 2 })).toEqual([]);
    });

    it("leaves out the new versions offered beside edited entries, and entries the user wrote count too", () => {
        const { dir, m } = withPast();
        writeFileSync(join(dir, "她的过去", "赫卡忒（新版）.md"), "# 赫卡忒\n\n关键词：赫卡忒\n");
        writeFileSync(join(dir, "她的过去", "钢琴.md"), "# 钢琴\n\n她其实也会弹一点钢琴。\n");
        expect(m.listPastEntries().map((e) => e.id)).toEqual(["花海", "赫卡忒", "钢琴"]);
        expect(m.searchPast("你会弹钢琴吗", { exclude: new Set(), limit: 2 }).map((e) => e.id)).toEqual(["钢琴"]);
    });

    it("is not matched on its title: everyday titles would come up in small talk", () => {
        const dir = mkdtempSync(join(tmpdir(), "phrolova-past-"));
        const m = new MemoryStore(dir, "# 人设卡\n", () => at("2026-12-06T20:00:00"), {
            past: { "总览.md": "# 总览\n", "后来.md": "# 后来\n\n关键词：坠海、黑潮\n\n坠海以后，我没有死。\n" }
        });
        m.ensure();
        expect(m.searchPast("后来呢", { exclude: new Set(), limit: 2 })).toEqual([]);
        expect(m.searchPast("坠海以后呢", { exclude: new Set(), limit: 2 }).map((e) => e.id)).toEqual(["后来"]);
    });

    it("puts the entries a newer version dropped into 备份, but keeps the ones the user edited", () => {
        const dir = mkdtempSync(join(tmpdir(), "phrolova-past-"));
        const clock = () => at("2026-12-06T20:00:00");
        const v1 = {
            "总览.md": "# 总览\n\n第一版。\n",
            "旧篇.md": "# 旧篇\n\n关键词：旧篇\n\n只在第一版里。\n",
            "改过的旧篇.md": "# 改过的旧篇\n\n关键词：改过\n\n只在第一版里。\n",
            "留下.md": "# 留下\n\n关键词：留下\n\n两版都有。\n"
        };
        new MemoryStore(dir, "# 人设卡\n", clock, { past: v1 }).ensure();
        writeFileSync(join(dir, "她的过去", "改过的旧篇.md"), "# 改过的旧篇\n\n关键词：改过\n\n我加了自己的话。\n");
        const v2 = { "总览.md": "# 总览\n\n第二版。\n", "留下.md": v1["留下.md"], "新篇.md": "# 新篇\n\n关键词：新篇\n\n第二版才有。\n" };
        const m = new MemoryStore(dir, "# 人设卡\n", clock, { past: v2 });
        m.ensure();
        expect(m.readPastOverview()).toContain("第二版");
        expect(m.listPastEntries().map((e) => e.id)).toEqual(["改过的旧篇", "新篇", "留下"]);
        expect(existsSync(join(dir, "她的过去", "旧篇.md"))).toBe(false);
        const backups = readdirSync(join(dir, "备份"));
        expect(backups.filter((f) => f.startsWith("她的过去_旧篇-"))).toHaveLength(1);
        expect(backups.some((f) => f.startsWith("她的过去_改过的旧篇-"))).toBe(false);
        // Starting again changes nothing, and the edited entry is the user's for good
        m.ensure();
        expect(readFileSync(join(dir, "她的过去", "改过的旧篇.md"), "utf8")).toContain("我加了自己的话");
        expect(readdirSync(join(dir, "备份"))).toEqual(backups);
        // A store made without a shipped past takes nothing away
        new MemoryStore(dir, "# 人设卡\n", clock).ensure();
        expect(m.listPastEntries().map((e) => e.id)).toEqual(["改过的旧篇", "新篇", "留下"]);
    });

    it("works without any past at all", () => {
        const { m } = store();
        expect(m.readPastOverview()).toBeNull();
        expect(m.listPastEntries()).toEqual([]);
        expect(m.searchPast("赫卡忒", { exclude: new Set(), limit: 2 })).toEqual([]);
    });
});

describe("her past as shipped", () => {
    const dir = join(__dirname, "../../src/main/chat/her-past");
    const files = readdirSync(dir).filter((f) => f.endsWith(".md"));

    it("has an overview and entries that each name their keywords", () => {
        expect(files).toContain("总览.md");
        const entries = files.filter((f) => f !== "总览.md");
        expect(entries.length).toBeGreaterThanOrEqual(20);
        for (const f of entries) {
            const text = readFileSync(join(dir, f), "utf8");
            expect(text, f).toMatch(/^# .+\n\n关键词：.+\n/);
            expect(Array.from(text).length, f).toBeLessThan(900);
        }
    });

    it("comes to mind when asked about her, and stays quiet in small talk", () => {
        const past = Object.fromEntries(files.map((f) => [f, readFileSync(join(dir, f), "utf8")]));
        const m = new MemoryStore(mkdtempSync(join(tmpdir(), "phrolova-shipped-")), "# 人设卡\n", () => at("2026-12-06T20:00:00"), { past });
        m.ensure();
        const ids = (q: string) => m.searchPast(q, { exclude: new Set(), limit: 2 }).map((e) => e.id);
        const smallTalk = [
            "今天好累", "晚安", "早上好", "我去吃饭了", "我喜欢你", "你喜欢我吗", "你还记得我吗", "你还记得昨天说的吗",
            "我明天考试", "我一个人在家", "等我一下", "你有时间吗", "时间不早了", "我回来了", "你生气了吗",
            "我考了第一名", "我第一次吃这个", "热死了", "笑死了", "我现在在家", "后来呢", "我有一个问题", "我不能去",
            "你的声音好好听", "我上课走神了", "你的动作好可爱", "完美", "深夜了还不睡", "我上司又骂我", "我妹妹来了",
            "老师布置了作业", "我不看了", "快递还没来", "我买了新的手机", "交给我吧", "我在家里躺着", "我身边的人都很好",
            "这里的风景真好", "我会的", "我受伤了", "今晚看决赛", "我梦里见过你", "我三天没睡好", "给你买了礼物",
            "我不知道该怎么选择", "我奶奶住院了", "弗洛洛你在干嘛", "以前我也学过琴"
        ];
        for (const q of smallTalk) expect(ids(q), q).toEqual([]);
        expect(ids("你的眼罩下面是什么")).toContain("右眼");
        expect(ids("你妈妈呢")).toContain("母亲");
        expect(ids("赫卡忒是谁")).toContain("彼世与赫卡忒");
        expect(ids("你喜欢吃什么")).toContain("红醋栗");
        expect(ids("主塔上发生了什么")).toContain("主塔的争执");
        expect(ids("特莉丝是谁")).toContain("特莉丝");
        expect(ids("你在彼岸的小屋是什么样的")).toContain("彼岸里的家");
        expect(ids("你记得七丘吗")).toContain("七丘");
        expect(ids("你会拉琴吗")).toContain("小提琴");
        // the her who has remembered more: only the whole phrase brings it up, not her name alone
        expect(ids("以前的弗洛洛去哪了")).toContain("想起来的事");
        expect(ids("你变了")).toContain("想起来的事");
    });
});

describe("her flowers", () => {
    it("keeps the kinds her bedroom has and the bunch she picked, each without losing the other", () => {
        const { m, clock } = store();
        expect(m.flowers()).toEqual({ choices: [], pick: null, days: null });
        m.pickFlowers("雏菊", "他说喜欢");
        m.setFlowerChoices(["满天星", "雏菊"]);
        expect(m.flowers()).toEqual({ choices: ["满天星", "雏菊"], pick: { kind: "雏菊", why: "他说喜欢", at: clock.now.toISOString() }, days: 0 });
        m.setFlowerChoices(["满天星"]);
        clock.now = at("2026-12-09T09:00:00");
        expect(m.flowers()).toMatchObject({ choices: ["满天星"], pick: { kind: "雏菊" }, days: 3 });
        // the rest of her state stays
        m.setStage("熟悉");
        expect(m.flowers().pick?.kind).toBe("雏菊");
    });
});
