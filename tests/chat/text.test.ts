import { describe, expect, it } from "vitest";

import { cutAt, parseSentence, SentenceSplitter, teasedIn, toSpeakText } from "../../src/main/chat/text";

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
        expect(parseSentence("〔微笑·点头〕我记住了。", null)).toEqual({
            display: "我记住了。",
            emotion: "微笑",
            action: "点头",
            goTo: null,
            goRoom: null,
            doIt: null,
            silent: false,
            teased: false,
            shared: false,
            commands: []
        });
    });

    it("reads 分享 and 换头像", () => {
        const p = parseSentence("〔思考·分享〕……有人在拍卖一把三百年前的小提琴。", null);
        expect(p).toMatchObject({ display: "……有人在拍卖一把三百年前的小提琴。", emotion: "思考", shared: true, commands: [] });
        const q = parseSentence("〔平静·点头·换头像〕好，我去找找。", null);
        expect(q).toMatchObject({ display: "好，我去找找。", shared: false, commands: [{ kind: "new_avatar" }] });
        // a bracket that only says 分享 is still her tag; ordinary words in square brackets stay text
        expect(parseSentence("【分享】看这个", null).shared).toBe(true);
        expect(parseSentence("【分享一下】看这个", null).display).toBe("【分享一下】看这个");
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

    it("reads 「做=…」 as one of the things she does in the room she is in", () => {
        const study = ["写谱子", "看书", "看窗外", "去窗边", "换唱片", "拉小提琴"];
        expect(parseSentence("〔微笑·做=拉小提琴〕那就拉一段。", null, new Date(), study)).toMatchObject({ display: "那就拉一段。", emotion: "微笑", doIt: "拉小提琴" });
        // near enough: one name holds the other, and only one does
        expect(parseSentence("〔平静·做=小提琴〕好。", null, new Date(), study).doIt).toBe("拉小提琴");
        expect(parseSentence("〔平静·做＝去窗边看看〕嗯。", null, new Date(), study).doIt).toBe("去窗边");
        expect(parseSentence("〔平静·做=窗〕嗯。", null, new Date(), study).doIt).toBeNull();
        // in her own words: every character of one in the other, in order (as you put it when you invite her)
        expect(parseSentence("〔开心·做=拉琴〕好呀。", null, new Date(), study).doIt).toBe("拉小提琴");
        expect(parseSentence("〔开心·做=拉会儿琴〕好呀。", null, new Date(), study).doIt).toBe("拉小提琴");
        expect(parseSentence("〔平静·做=换张唱片〕嗯。", null, new Date(), study).doIt).toBe("换唱片");
        expect(parseSentence("〔平静·做=看会儿书〕嗯。", null, new Date(), study).doIt).toBe("看书");
        expect(parseSentence("〔平静·做=写〕嗯。", null, new Date(), study).doIt).toBeNull();
        // not in this room, or no room
        expect(parseSentence("〔平静·做=躺着发呆〕嗯。", null, new Date(), study).doIt).toBeNull();
        expect(parseSentence("〔平静·做=拉小提琴〕嗯。", null).doIt).toBeNull();
        // the tag goes away either way
        expect(parseSentence("〔平静·做=飞〕嗯。", null, new Date(), study).display).toBe("嗯。");
    });

    it("reads 「去=…」 as another of her rooms, and 「做=…」 with it as what she does there", () => {
        const study = ["写谱子", "看书", "拉小提琴"];
        const places = [
            { label: "卧室", canDo: ["躺着发呆", "睡觉", "梳头", "改谱子", "摆花"] },
            { label: "观景台", canDo: ["远眺", "看星星", "喝茶"] }
        ];
        expect(parseSentence("〔微笑·去=观景台·做=看星星〕好，去看看。", null, new Date(), study, places)).toMatchObject({
            display: "好，去看看。",
            goRoom: "观景台",
            doIt: "看星星",
            goTo: null
        });
        // near enough, as 做=; what she does is looked up in that room, not this one
        expect(parseSentence("〔平静·去=去观景台吧·做=星星〕嗯。", null, new Date(), study, places)).toMatchObject({ goRoom: "观景台", doIt: "看星星" });
        expect(parseSentence("〔平静·去=卧室·做=拉小提琴〕嗯。", null, new Date(), study, places)).toMatchObject({ goRoom: "卧室", doIt: null });
        expect(parseSentence("〔开心·去=卧室·做=梳梳头〕好。", null, new Date(), study, places)).toMatchObject({ goRoom: "卧室", doIt: "梳头" });
        expect(parseSentence("〔开心·去=卧室·做=摆弄一下花〕好。", null, new Date(), study, places)).toMatchObject({ goRoom: "卧室", doIt: "摆花" });
        // no such room: neither (and 做= stays with the room she is in)
        expect(parseSentence("〔平静·去=阁楼〕嗯。", null, new Date(), study, places).goRoom).toBeNull();
        expect(parseSentence("〔平静·做=拉小提琴〕嗯。", null, new Date(), study, places)).toMatchObject({ goRoom: null, doIt: "拉小提琴" });
        // furniture in the room she walks round comes first
        expect(parseSentence("〔平静·去=钢琴〕嗯。", ["钢琴"], new Date(), null, [{ label: "钢琴", canDo: [] }])).toMatchObject({ goTo: "钢琴", goRoom: null });
        // no other rooms listed: nothing
        expect(parseSentence("〔平静·去=观景台〕嗯。", null, new Date(), study).goRoom).toBeNull();
    });

    it("ignores unknown words but keeps known ones", () => {
        const p = parseSentence("〔开心·点头〕好。", null);
        expect(p.emotion).toBeNull();
        expect(p.action).toBe("点头");
        expect(p.display).toBe("好。");
    });

    it("reads the newer faces and actions: 期待, 羞笑, 落泪…, 托腮, 跳舞", () => {
        expect(parseSentence("〔期待〕真的？", null)).toMatchObject({ emotion: "期待", action: null, display: "真的？" });
        expect(parseSentence("〔羞笑·别过脸〕才没有。", null)).toMatchObject({ emotion: "羞笑", action: "别过脸" });
        expect(parseSentence("〔落泪〕……谢谢。", null).emotion).toBe("落泪");
        expect(parseSentence("〔思考·托腮〕让我想想。", null)).toMatchObject({ emotion: "思考", action: "托腮" });
        expect(parseSentence("〔轻笑·跳舞〕那就跳一支。", null)).toMatchObject({ emotion: "轻笑", action: "跳舞", commands: [] });
    });

    it("〔唱歌〕 asks to sing once, however often it is written", () => {
        const p = parseSentence("〔微笑·唱歌〕给你唱一段。", null);
        expect(p).toMatchObject({ emotion: "微笑", display: "给你唱一段。", commands: [{ kind: "sing" }] });
        expect(parseSentence("〔唱歌·唱歌〕嗯。", null).commands).toEqual([{ kind: "sing" }]);
    });

    it("〔坐法杖〕 / 〔收起法杖〕: onto her wand, or off it (the first of them in a sentence)", () => {
        expect(parseSentence("〔微笑·坐法杖〕那我上去坐一会儿。", null)).toMatchObject({ emotion: "微笑", display: "那我上去坐一会儿。", commands: [{ kind: "wand", up: true }] });
        expect(parseSentence("〔平静·收起法杖〕坐够了。", null).commands).toEqual([{ kind: "wand", up: false }]);
        expect(parseSentence("〔收起法杖·坐法杖〕嗯？", null).commands).toEqual([{ kind: "wand", up: false }]);
        // in square brackets too, when every part is known
        expect(parseSentence("【坐法杖】好。", null).commands).toEqual([{ kind: "wand", up: true }]);
        expect(parseSentence("我想坐法杖。", null).commands).toEqual([]);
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

describe("tags for her rights and her temper", () => {
    const now = new Date(2026, 11, 7, 21, 0);

    it("marks teasing and keeps the action", () => {
        const p = parseSentence("〔轻笑·吐槽·别过脸〕……你是认真的？", null, now);
        expect(p).toMatchObject({ display: "……你是认真的？", emotion: "轻笑", action: "别过脸", teased: true, commands: [] });
        expect(teasedIn("〔轻笑·吐槽〕……你是认真的？")).toBe(true);
        expect(teasedIn("〔轻笑〕……嗯。")).toBe(false);
    });

    it("reads a reminder with its own spaces and commas", () => {
        const p = parseSentence("〔平静·点头·提醒=2026-12-08 15:00 交作业，别忘了带U盘〕好，明天下午三点叫你。", null, now);
        expect(p.display).toBe("好，明天下午三点叫你。");
        expect(p.action).toBe("点头");
        expect(p.commands).toEqual([{ kind: "remind", at: "2026-12-08T15:00", text: "交作业，别忘了带U盘" }]);
    });

    it("reads a reminder without the year, and a question she means to ask later", () => {
        expect(parseSentence("〔平静·提醒=12-09 9:05 给妈妈打电话〕嗯。", null, now).commands).toEqual([
            { kind: "remind", at: "2026-12-09T09:05", text: "给妈妈打电话" }
        ]);
        expect(parseSentence("〔思考·问=2026-12-10 20:00 看牙的结果〕……是吗。", null, now).commands).toEqual([
            { kind: "ask", at: "2026-12-10T20:00", text: "看牙的结果" }
        ]);
    });

    it("drops a reminder whose time or text makes no sense, but still hides the tag", () => {
        const p = parseSentence("〔平静·提醒=明天下午 交作业〕好。", null, now);
        expect(p.display).toBe("好。");
        expect(p.commands).toEqual([]);
        expect(parseSentence("〔平静·提醒=2026-02-30 10:00 什么〕好。", null, now).commands).toEqual([]);
    });

    it("reads bedtime, focus and tonight's exception", () => {
        expect(parseSentence("〔平静·睡觉=00:30〕记下了。", null, now).commands).toEqual([{ kind: "bedtime", weekday: "00:30", weekend: "00:30" }]);
        expect(parseSentence("〔平静·睡觉=工作日0:30，周末1:30〕记下了。", null, now).commands).toEqual([
            { kind: "bedtime", weekday: "00:30", weekend: "01:30" }
        ]);
        expect(parseSentence("〔平静·专注=50〕去吧。", null, now).commands).toEqual([{ kind: "focus", minutes: 50 }]);
        expect(parseSentence("〔平静·专注=2〕去吧。", null, now).commands).toEqual([]);
        expect(parseSentence("〔不悦·今晚不催〕……随你。", null, now).commands).toEqual([{ kind: "skip_tonight" }]);
    });

    it("leaves ordinary square brackets with these words alone", () => {
        expect(parseSentence("[吐槽大会] 很好笑", null, now).display).toBe("[吐槽大会] 很好笑");
    });
});

describe("English replies (「她说的语言」 English)", () => {
    it("ends a sentence at a full stop followed by a space or the next tag", () => {
        expect(split("〔平静〕I'm here. Take your time.〔微笑〕You're back?")).toEqual([
            "〔平静〕I'm here.",
            "Take your time.",
            "〔微笑〕You're back?"
        ]);
    });

    it("keeps numbers, versions, web addresses and ellipses inside the sentence", () => {
        expect(split("〔思考〕It's 3.5 hours, on v1.2 at example.com... maybe less. Fine.", 1)).toEqual([
            "〔思考〕It's 3.5 hours, on v1.2 at example.com...",
            "maybe less.",
            "Fine."
        ]);
    });

    it("waits after a full stop at the end of the buffer", () => {
        const s = new SentenceSplitter();
        expect(s.push("Wait.")).toEqual([]);
        expect(s.push(".")).toEqual([]);
        expect(s.push(" No")).toEqual(["Wait.."]);
        expect(s.flush()).toEqual(["No"]);
    });

    it("lets a long English sentence run longer before cutting it at a comma", () => {
        const sixtyOdd = "If you are going to ignore me, at least do it quietly, and";
        expect(sixtyOdd.length).toBeGreaterThan(55);
        const s = new SentenceSplitter();
        expect(s.push(sixtyOdd + " then leave the score where I can see it")).toEqual([]);
    });

    it("trails off an interrupted English line with three dots", () => {
        expect(cutAt("Some melodies can never be heard again.", 15)).toBe("Some melodies c...");
        expect(cutAt("今天的旋律很好听。", 4)).toBe("今天的旋……");
    });
});
