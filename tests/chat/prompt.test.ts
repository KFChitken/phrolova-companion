import { describe, expect, it } from "vitest";

import { buildContext, buildSystem, countSentences, describeLength, HER_LINES_NOTE, herLinesBlock, inLanguage, lifeRules, proactiveNote, RULES, teasingRule } from "../../src/main/chat/prompt";
import { DEFAULT_LIFE } from "../../src/shared/life";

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
        expect(proactiveNote({ reason: "startup" })).toContain("心事");
    });

    it("your listening, when the program keeps it, sits after her own memory in the cached block", () => {
        const memory = { profile: "", relationship: "", thoughts: "", recentDiaries: [] };
        const music = "- 最常听的歌（从 12月9日 开始记）：《晴天》— 周杰伦（5 次）";
        const text = buildSystem("# 人设", { ...memory, music })[1]!.text;
        expect(text).toMatch(/<\/memory>\n<their_music>\n程序从这台 Mac 的 Spotify 记下的对方的听歌习惯[^\n]*不用常提[^\n]*\n- 最常听的歌/);
        expect(text.endsWith("</their_music>")).toBe(true);
        expect(buildSystem("# 人设", memory)[1]!.text).not.toContain("their_music");
        expect(buildSystem("# 人设", { ...memory, music: "" })[1]!.text).not.toContain("their_music");
    });
});

describe("her temper and her rights", () => {
    it("tells her how to tease, and how freely, by the setting", () => {
        expect(RULES).toContain("# 你的脾气");
        expect(RULES).toContain("〔轻笑·别过脸·吐槽〕");
        expect(RULES).toContain("别过脸");
        expect(teasingRule("gradual")).toContain("还不熟时");
        expect(teasingRule("open")).toContain("一开始就放得开");
        const sys = buildSystem("# 人设", { profile: "", relationship: "", thoughts: "", recentDiaries: [] }, null, { ...DEFAULT_LIFE, teasing: "open" });
        expect(sys[0]!.text).toContain("一开始就放得开");
        expect(sys[0]!.text).toContain("# 你能让程序替你做的事");
    });

    it("lists only the rights that are on", () => {
        const on = lifeRules({ ...DEFAULT_LIFE, bedtime: { ...DEFAULT_LIFE.bedtime, enabled: true } });
        expect(on).toContain("提醒=2026-12-08 15:00 交作业");
        expect(on).toContain("问=");
        expect(on).toContain("今晚不催");
        expect(on).toContain("对方定的睡觉时间：工作日 0:30，周末（周五、周六晚上）1:30，催睡是「认真」档");
        const off = lifeRules({ ...DEFAULT_LIFE, reminders: false });
        expect(off).not.toContain("提醒=");
        expect(off).not.toContain("今晚不催");
        expect(off).toContain("睡觉=0:30");
        expect(off).toContain("专注=50");
    });

    it("names the rarer faces, 托腮 and 跳舞, and 唱歌 only when she may sing", () => {
        expect(RULES).toContain("期待＝");
        expect(RULES).toContain("落泪＝");
        expect(RULES).toContain("托腮");
        expect(RULES).toContain("「跳舞」");
        expect(lifeRules(DEFAULT_LIFE)).not.toContain("唱歌");
        expect(lifeRules({ ...DEFAULT_LIFE, sing: true })).toContain("〔微笑·唱歌〕");
    });

    it("counts her teasing and adds her life in the context", () => {
        const ctx = buildContext({ ...base, userChars: 3, recentReplySentences: [1], teased: { count: 2, of: 10 }, life: ["对方正在专注做事。"] });
        expect(ctx).toContain("你最近 10 次回复里吐槽了对方 2 次。");
        expect(ctx).toContain("对方正在专注做事。");
    });

    it("makes her speak for her rights, and says why", () => {
        const late = proactiveNote({ reason: "bedtime", step: "late", time: "00:30", level: "serious", minutesPast: 20, snoozes: 1 });
        expect(late).toContain("已经过了睡觉时间（00:30）20 分钟");
        expect(late).toContain("对方已经推迟了 1 次。");
        expect(late).toContain("这次一定要开口");
        expect(late).not.toContain("不必开口");
        expect(proactiveNote({ reason: "bedtime", step: "last", time: "00:30", level: "strict", minutesPast: 60, snoozes: 0 })).toContain("关掉显示器");
        expect(proactiveNote({ reason: "reminder", kind: "remind", text: "交作业", at: "2026-12-08T15:00", lateMs: 0 })).toContain("请你在 12月8日 15:00 提醒「交作业」");
        expect(proactiveNote({ reason: "reminder", kind: "remind", text: "交作业", at: "2026-12-08T15:00", lateMs: 3 * 3600_000 })).toContain("已经晚了约 3 小时");
        expect(proactiveNote({ reason: "reminder", kind: "ask", text: "面试怎么样", at: "2026-12-08T20:00", lateMs: 0 })).toContain("自然地问一句");
        expect(proactiveNote({ reason: "break", kind: "sit", minutes: 95 })).toContain("连续用电脑约 95 分钟");
        expect(proactiveNote({ reason: "return", awayMs: 3600_000 })).toContain("不必开口就只回〔静默〕");
    });
});

describe("her language", () => {
    const memory = { profile: "", relationship: "", thoughts: "", recentDiaries: [] };

    it("keeps the Chinese rules unchanged for Chinese", () => {
        expect(inLanguage(RULES, "zh")).toBe(RULES);
        expect(buildSystem("人设", memory)[0]!.text).toContain("- 用中文，只写她说出口的话。");
    });

    it("asks for English, with the tags still in Chinese, when she speaks English", () => {
        const en = inLanguage(RULES, "en");
        expect(en).not.toContain("- 用中文，只写她说出口的话。");
        expect(en).toContain("用英文说话");
        expect(en).toContain("标签〔…〕照旧用中文写");
        expect(en).toContain("每句不超过 20 个英文单词");
        expect(en).not.toContain("每句不超过 40 个字");
        const system = buildSystem("人设", memory, null, null, "en");
        expect(system[0]!.text).toContain("用英文说话");
        expect(system[0]!.text).toContain("人设");
    });
});

describe("her lines from the game", () => {
    it("leaves out the user's own note above the first heading, says what the lines are for, keeps them an hour", () => {
        const file = "# 测试样本\n只给自己看的说明。\n\n## 第一组\n（测试处境）\n> 对方：测试的前一句\n弗洛洛：测试的一句。\n\n## 第二组\n弗洛洛：又一句。\n";
        const block = herLinesBlock(file)!;
        expect(block.text).toBe(`${HER_LINES_NOTE}\n\n## 第一组\n（测试处境）\n> 对方：测试的前一句\n弗洛洛：测试的一句。\n\n## 第二组\n弗洛洛：又一句。`);
        expect(block.text).not.toContain("只给自己看的说明");
        expect(block.cache_control).toEqual({ type: "ephemeral", ttl: "1h" });
        // no instruction not to bring things up: what she says of it is hers to choose
        expect(HER_LINES_NOTE).toContain("聊不聊、聊多少由你");
    });

    it("a file without headings goes whole (Windows line ends too); an empty file or none adds nothing", () => {
        expect(herLinesBlock("弗洛洛：测试的一句。\r\n弗洛洛：又一句。\r\n")!.text).toBe(`${HER_LINES_NOTE}\n\n弗洛洛：测试的一句。\n弗洛洛：又一句。`);
        expect(herLinesBlock(null)).toBeNull();
        expect(herLinesBlock(" \n\n")).toBeNull();
    });
});
