import { describe, expect, it } from "vitest";

import { buildContext, buildSystem, countSentences, describeLength, proactiveNote, RULES } from "../../src/main/chat/prompt";

const base = {
    now: new Date("2026-12-06T20:00:00"),
    lastChatAt: new Date("2026-12-06T19:58:00"),
    pokes: 0,
    interrupted: false,
    place: null,
    furniture: null,
    oldDiaries: []
};

describe("reply rhythm", () => {
    it("counts the sentences of a reply by its tags", () => {
        expect(countSentences("〔平静·点头〕嗯。")).toBe(1);
        expect(countSentences("〔思考〕考试？〔思考〕什么时候。〔平静〕考得怎样。")).toBe(3);
        expect(countSentences("〔静默〕")).toBe(0);
        expect(countSentences("没有标签的旧记录")).toBe(1);
        expect(countSentences("")).toBe(0);
    });

    it("describes how long a message is", () => {
        expect(describeLength(1)).toBe("很短（1 个字）");
        expect(describeLength(20)).toBe("不长（20 个字）");
        expect(describeLength(50)).toBe("说了好几句（50 个字）");
        expect(describeLength(200)).toBe("很长（200 个字）");
    });

    it("tells her how long the message was and how much she said lately", () => {
        const ctx = buildContext({ ...base, userChars: 3, recentReplySentences: [1, 4, 2] });
        expect(ctx).toContain("对方这条消息很短（3 个字）。");
        expect(ctx).toContain("你最近几次回复各说了：1、4、2 句。");
    });

    it("leaves the length out when she speaks first", () => {
        const ctx = buildContext({ ...base, userChars: null, recentReplySentences: [] });
        expect(ctx).not.toContain("对方这条消息");
        expect(ctx).not.toContain("你最近几次回复");
    });

    it("allows a one-word answer and more when she wants, without a fixed 1-3 range", () => {
        expect(RULES).toContain("「嗯。」");
        expect(RULES).toContain("最多 5 句");
        expect(RULES).toContain("不是每次都有");
        expect(RULES).not.toContain("一般 1 到 3 句");
    });
});

describe("her own judgment", () => {
    it("asks her to weigh what she is told", () => {
        expect(RULES).toContain("不是照单全收");
        expect(RULES).toContain("不会让你马上变亲近");
    });

    it("puts what is on her mind in memory, and offers it when she speaks first", () => {
        const system = buildSystem("# 人设", {
            profile: "# 关于你",
            relationship: "# 我们的关系",
            thoughts: "# 我的心事\n\n- 想问问考试的事",
            recentDiaries: []
        });
        expect(system[1]!.text).toContain("<my_thoughts>\n# 我的心事\n\n- 想问问考试的事\n</my_thoughts>");
        expect(proactiveNote("startup")).toContain("心事");
    });
});
