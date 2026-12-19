import { describe, expect, it } from "vitest";

import { keywordLine, mentions, rankDocuments, terms } from "../../src/main/chat/search";

describe("terms", () => {
    it("makes two-character pieces of Chinese and words of the rest", () => {
        expect([...terms("钢琴课 Piano 2")]).toEqual(["钢琴", "琴课", "piano"]);
    });

    it("leaves out pieces with a particle or a pronoun, which any two texts share", () => {
        expect([...terms("我想去了医院")]).toEqual(["想去", "医院"]);
        expect([...terms("他说的是真的吗")]).toEqual([]);
    });
});

describe("rankDocuments", () => {
    const docs = [
        { id: "2026-10-01", text: "他说起小时候学钢琴的事，老师很凶。" },
        { id: "2026-10-05", text: "今天他加班到很晚，抱怨项目的截止日期。" },
        { id: "2026-10-09", text: "他养的猫叫年糕，今天把杯子打翻了。" },
        { id: "2026-10-12", text: "他又提到钢琴，说想重新开始练习。" }
    ];

    it("finds the entries that share words with the message, newest first on ties", () => {
        const found = rankDocuments("我今天又去上钢琴课了，老师夸我", docs, 3).map((d) => d.id);
        expect(found[0]).toBe("2026-10-01");
        expect(found).toContain("2026-10-12");
        expect(found).not.toContain("2026-10-09");
    });

    it("finds a rare word on its own", () => {
        expect(rankDocuments("年糕今天怎么样", docs, 3).map((d) => d.id)).toEqual(["2026-10-09"]);
    });

    it("returns nothing for unrelated or empty messages", () => {
        expect(rankDocuments("天气预报", docs, 3)).toEqual([]);
        expect(rankDocuments("", docs, 3)).toEqual([]);
    });

    it("needs a rare piece: her name and words most entries have don't make two texts about the same thing", () => {
        const diaries = [
            { id: "2026-11-01", text: "弗洛洛今天已经练了很久的琴，晚上他回来得很晚。" },
            { id: "2026-11-02", text: "弗洛洛在窗边等他，他已经很久没来了，晚上下了雨。" },
            { id: "2026-11-03", text: "晚上他说起猫，弗洛洛觉得已经很久没听他提过了。" },
            { id: "2026-11-04", text: "他晚上很早就睡了，弗洛洛已经习惯了。" },
            { id: "2026-11-05", text: "他问弗洛洛喜不喜欢下雨，晚上已经很冷了。" },
            { id: "2026-11-06", text: "他买了一盆薄荷，放在桌上。" }
        ];
        expect(rankDocuments("弗洛洛，我已经回来了，晚上好", diaries, 3)).toEqual([]);
        expect(rankDocuments("那盆薄荷还活着吗", diaries, 3).map((d) => d.id)).toEqual(["2026-11-06"]);
    });
});

describe("keywordLine", () => {
    it("reads the words of a 关键词 line, however they are separated", () => {
        expect(keywordLine("# 七丘\n\n关键词：七丘、2.4，露帕, 角斗 黑潮\n\n正文")).toEqual(["七丘", "2.4", "露帕", "角斗", "黑潮"]);
        expect(keywordLine("# 钢琴\n\n她也会弹一点钢琴。\n")).toBeNull();
        expect(keywordLine("关键词：\n")).toBeNull();
    });
});

describe("mentions", () => {
    it("finds a keyword said as a whole", () => {
        expect(mentions("你还记得七丘吗", "七丘")).toBe(true);
        expect(mentions("以前的弗洛洛是什么样的", "以前的弗洛洛")).toBe(true);
        expect(mentions("弗洛洛，晚安", "以前的弗洛洛")).toBe(false);
    });

    it("never counts one character, and numbers only standing alone", () => {
        expect(mentions("我在学钢琴", "琴")).toBe(false);
        expect(mentions("2.5 的剧情你还记得吗", "2.5")).toBe(true);
        expect(mentions("版本2.5里", "2.5")).toBe(true);
        expect(mentions("我考了92.5分", "2.5")).toBe(false);
        expect(mentions("2.55 版本", "2.5")).toBe(false);
        expect(mentions("1.2.5 版本", "2.5")).toBe(false);
        expect(mentions("2.5后日谈", "2.5后日谈")).toBe(true);
        expect(mentions("The LUNA one", "luna")).toBe(true);
        expect(mentions("lunar", "luna")).toBe(false);
    });
});
