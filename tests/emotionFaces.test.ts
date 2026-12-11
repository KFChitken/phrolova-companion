import assert from "node:assert/strict";
import { test } from "node:test";

import { EMOTIONS } from "../src/shared/chat.ts";
import { EMOTION_FACES, EMOTION_NOTES, faceWeights, resolveMorph, restingFace, SMILE_SHUT, toneOfFace } from "../src/shared/emotionFaces.ts";

/** The facial morphs on her own model that these faces use (read from her PMX; the model is not in the repository) */
const HERS = new Set([
    "まばたき",
    "にこり",
    "笑い目",
    "笑い",
    "口角上げ左",
    "口角上げ右",
    "口角下げ左",
    "口角下げ右",
    "照れ",
    "照れ2",
    "FaceRed",
    "困る",
    "困る左",
    "困る右",
    "怒り",
    "怒り左",
    "怒り右",
    "キリッ",
    "平行",
    "上",
    "上左",
    "上右",
    "下",
    "じと目",
    "悲しい目",
    "びっくり",
    "瞳小",
    "あ２",
    "ワ",
    "ん",
    "∧",
    "涙",
    "汗",
    "？",
    "……",
    "#",
    "星目"
]);
const hers = (n: string) => HERS.has(n);

test("every emotion has a face, and the notes are for emotions that exist", () => {
    for (const e of EMOTIONS) assert.ok(EMOTION_FACES[e], e);
    for (const e of Object.keys(EMOTION_NOTES)) assert.ok((EMOTIONS as readonly string[]).includes(e), e);
    for (const e of EMOTIONS) {
        const g = EMOTION_FACES[e].glance;
        if (g) assert.ok(Math.abs(g.yaw) <= 0.4 && Math.abs(g.pitch) <= 0.2, `${e}: a glance, not rolling her eyes away`);
    }
});

test("a morph a model has only as 左 + 右 is used as the pair; names are tried in order", () => {
    assert.deepEqual(resolveMorph(["口角上げ"], hers), ["口角上げ左", "口角上げ右"]);
    assert.deepEqual(resolveMorph(["困る"], hers), ["困る"], "the whole one first");
    assert.deepEqual(resolveMorph(["口角下げ", "嘴角下垂", "∧"], hers), ["口角下げ左", "口角下げ右"], "her split corners, not the later ∧");
    assert.deepEqual(resolveMorph(["眉"], (n) => n === "左眉" || n === "右眉"), ["左眉", "右眉"]);
    assert.deepEqual(resolveMorph(["口角上げ"], (n) => n === "口角上げ左"), [], "half a pair is not used");
    assert.deepEqual(resolveMorph(["nope"], hers), []);
});

test("微笑 is the smile from her walking up to you (HAPPY_FACE)", () => {
    const w = faceWeights(EMOTION_FACES.微笑, hers, undefined, true);
    assert.deepEqual(Object.fromEntries(w), { にこり: 0.65, 笑い目: 0.35, 口角上げ左: 0.3, 口角上げ右: 0.3, 照れ: 0.25 });
});

test("眯眼笑 is the smile's fullest from her walking up to you: eyes shut in a curve, not crossed with 笑い目", () => {
    assert.deepEqual(Object.fromEntries(faceWeights(EMOTION_FACES.眯眼笑, hers, undefined, true)), { にこり: 0.65, 笑い: 1, 口角上げ左: 0.55, 口角上げ右: 0.55, 照れ: 0.25 });
    const original = faceWeights(EMOTION_FACES.眯眼笑, hers);
    assert.equal(original.get("FaceRed"), 0.25, "her original's soft blush");
    assert.equal(original.has("笑い目"), false);
    assert.deepEqual(resolveMorph(SMILE_SHUT, hers), ["笑い"], "and her blinking waits while 笑い shows");
});

test("on her model every face but 平静 moves something, and the drawn marks are at full weight", () => {
    assert.equal(faceWeights(EMOTION_FACES.平静, hers).size, 0);
    for (const e of EMOTIONS) {
        if (e === "平静") continue;
        const w = faceWeights(EMOTION_FACES[e], hers);
        assert.ok(w.size > 0, e);
        for (const v of w.values()) assert.ok(v > 0 && v <= 1, `${e}: ${v}`);
    }
    // the blush and the tears are the only drawn marks Breeze wants for now; on her original model they are full
    const marks: [string, string][] = [
        ["落泪", "涙"],
        ["羞笑", "FaceRed"],
        ["害羞", "FaceRed"],
        ["脸红", "FaceRed"]
    ];
    for (const [e, m] of marks) assert.equal(faceWeights(EMOTION_FACES[e as "落泪"], hers).get(m), 1, `${e} → ${m}`);
    for (const e of EMOTIONS)
        for (const fades of [false, true])
            for (const m of ["？", "……", "汗", "#", "星目"]) assert.equal(faceWeights(EMOTION_FACES[e], hers, undefined, fades).has(m), false, `${e} has no ${m}`);
    // the corners: both sides together
    for (const e of ["微笑", "轻笑"] as const) {
        const w = faceWeights(EMOTION_FACES[e], hers);
        assert.ok(w.get("口角上げ左")! > 0 && w.get("口角上げ左") === w.get("口角上げ右"), e);
    }
    for (const e of ["不悦", "哀伤"] as const) {
        const w = faceWeights(EMOTION_FACES[e], hers);
        assert.ok(w.get("口角下げ左")! > 0 && w.get("口角下げ左") === w.get("口角下げ右"), e);
    }
});

test("blushes: her original's soft blush (FaceRed) at full, never its red lines; a fixed model's by how shy she is", () => {
    for (const e of ["羞笑", "害羞", "脸红"] as const) {
        const w = faceWeights(EMOTION_FACES[e], hers);
        assert.equal(w.get("FaceRed"), 1, e);
        assert.ok(!w.has("照れ") && !w.has("照れ2"), `${e}: no red line drawings`);
    }
    const faded = (e: "羞笑" | "害羞" | "脸红") => faceWeights(EMOTION_FACES[e], hers, undefined, true).get("照れ")!;
    for (const e of ["羞笑", "害羞", "脸红"] as const) assert.ok(faded(e) > 0.3 && faded(e) < 1, `${e}: ${faded(e)}`);
    assert.ok(faded("害羞") < faded("羞笑") && faded("羞笑") < faded("脸红"), "the shyer, the redder");
    assert.equal(faceWeights(EMOTION_FACES.脸红, hers, undefined, true).get("照れ2"), 1, "and the shyest has the pink lines");
    assert.equal(faceWeights(EMOTION_FACES.微笑, hers).get("FaceRed"), 0.25, "a smile's faint blush is not forced on");
    // another model without FaceRed keeps its own 照れ
    assert.equal(faceWeights(EMOTION_FACES.害羞, (n) => n === "照れ").get("照れ"), 1);
});

test("a morph the blink drives is left to the blink", () => {
    const w = faceWeights(EMOTION_FACES.羞笑, hers, (n) => n === "笑い目");
    assert.equal(w.has("笑い目"), false);
    assert.ok(w.has("FaceRed"));
});

test("a mood's tone comes from the face she set it with", () => {
    assert.equal(toneOfFace("生气"), "cold");
    assert.equal(toneOfFace("无语"), "cold");
    assert.equal(toneOfFace("落泪"), "low");
    assert.equal(toneOfFace("期待"), "warm");
    assert.equal(toneOfFace("惊讶"), "calm");
    assert.equal(toneOfFace(null), "calm");
});

test("her resting face shows a mood she clearly has; a tear or a laugh is not held", () => {
    const mood = (tone: "cold" | "low" | "warm" | "calm", strength: number, face: (typeof EMOTIONS)[number] | null) => ({ tone, strength, face });
    assert.equal(restingFace(null), "平静");
    assert.equal(restingFace(mood("cold", 1, "生气")), "平静", "a little put out does not show while resting");
    assert.equal(restingFace(mood("cold", 2, "生气")), "生气");
    assert.equal(restingFace(mood("cold", 3, "思考")), "不悦");
    assert.equal(restingFace(mood("low", 2, "落泪")), "哀伤");
    assert.equal(restingFace(mood("warm", 2, "轻笑")), "微笑");
    assert.equal(restingFace(mood("warm", 3, "眯眼笑")), "微笑", "a laugh with her eyes shut is not held");
    assert.equal(restingFace(mood("warm", 2, "得意")), "得意");
    assert.equal(restingFace(mood("calm", 3, "思考")), "平静");
});
