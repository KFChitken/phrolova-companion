import { describe, expect, it } from "vitest";

import { rankDocuments, terms } from "../../src/main/chat/search";

describe("terms", () => {
    it("makes two-character pieces of Chinese and words of the rest", () => {
        expect([...terms("钢琴课 Piano 2")]).toEqual(["钢琴", "琴课", "piano"]);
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
});
