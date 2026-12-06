import { describe, expect, it } from "vitest";

import { cutAt, parseSentence, SentenceSplitter, toSpeakText } from "../../src/main/chat/text";

/** Feeds text in small pieces, like a stream */
function split(text: string, piece = 2): string[] {
    const s = new SentenceSplitter();
    const out: string[] = [];
    const chars = Array.from(text);
    for (let i = 0; i < chars.length; i += piece) out.push(...s.push(chars.slice(i, i + piece).join("")));
    return [...out, ...s.flush()];
}

describe("SentenceSplitter", () => {
    it("cuts at sentence ends and keeps tags with their sentence", () => {
        expect(split("〔平静·点头〕……嗯，我在。〔思考〕今天的旋律，有些疲惫？〔微笑〕去休息吧！")).toEqual([
            "〔平静·点头〕……嗯，我在。",
            "〔思考〕今天的旋律，有些疲惫？",
            "〔微笑〕去休息吧！"
        ]);
    });

    it("keeps closing quotes and repeated marks on the sentence", () => {
        expect(split("她说「走吧。」然后呢？！好", 1)).toEqual(["她说「走吧。」", "然后呢？！", "好"]);
    });

    it("never splits inside a tag, even with a full stop in it", () => {
        expect(split("〔平静。点头〕你好。", 1)).toEqual(["〔平静。点头〕你好。"]);
    });

    it("waits for the next character before cutting at the end of the buffer", () => {
        const s = new SentenceSplitter();
        expect(s.push("好。")).toEqual([]);
        expect(s.push("」")).toEqual([]);
        expect(s.push("下")).toEqual(["好。」"]);
        expect(s.flush()).toEqual(["下"]);
    });

    it("cuts a very long sentence at its last comma", () => {
        const long = "这一段旋律很长很长很长很长，" + "还在继续继续继续继续继续继续继续继续继续继续，" + "一直没有停下来一直没有停下来一直没有停下来一直没有停下来。";
        const parts = split(long, 5);
        expect(parts.length).toBeGreaterThan(1);
        expect(parts.join("")).toBe(long);
        for (const p of parts) expect(Array.from(p).length).toBeLessThanOrEqual(62);
    });

    it("cuts at newlines", () => {
        expect(split("第一行\n第二行")).toEqual(["第一行", "第二行"]);
    });
});

describe("parseSentence", () => {
    it("reads emotion and action and removes the tag", () => {
        expect(parseSentence("〔微笑·点头〕我记住了。", null)).toEqual({ display: "我记住了。", emotion: "微笑", action: "点头", goTo: null, silent: false });
    });

    it("accepts other brackets and separators", () => {
        const p = parseSentence("【害羞、歪头】……别看了。", null);
        expect(p.emotion).toBe("害羞");
        expect(p.action).toBe("歪头");
        expect(p.display).toBe("……别看了。");
    });

    it("leaves square brackets that are ordinary text alone", () => {
        expect(parseSentence("[注意] 这是普通文字。", null).display).toBe("[注意] 这是普通文字。");
    });

    it("marks 〔静默〕 as silent", () => {
        const p = parseSentence("〔静默〕", null);
        expect(p.silent).toBe(true);
        expect(p.display).toBe("");
    });

    it("only accepts a destination that is in the furniture list", () => {
        expect(parseSentence("〔平静·去=钢琴〕我去弹一会儿。", ["钢琴", "沙发"]).goTo).toBe("钢琴");
        expect(parseSentence("〔平静·去=阳台〕我去吹吹风。", ["钢琴"]).goTo).toBeNull();
        expect(parseSentence("〔平静·去=钢琴〕我去弹一会儿。", null).goTo).toBeNull();
    });

    it("ignores unknown words but keeps known ones", () => {
        const p = parseSentence("〔开心·点头〕好。", null);
        expect(p.emotion).toBeNull();
        expect(p.action).toBe("点头");
        expect(p.display).toBe("好。");
    });
});

describe("toSpeakText / cutAt", () => {
    it("drops stage directions, emoji and decorations but keeps ellipses", () => {
        expect(toSpeakText("（轻轻叹气）……好吧♪ 😊 *笑*")).toBe("……好吧");
    });

    it("cuts a sentence where the voice stopped", () => {
        expect(cutAt("今天的旋律很好听。", 4)).toBe("今天的旋……");
        expect(cutAt("短", 5)).toBe("短");
    });
});
