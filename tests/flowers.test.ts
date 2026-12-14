import assert from "node:assert/strict";
import { test } from "node:test";

import { agoWords, bunchFor, flowerAge, flowerKind, flowerVase, flowerWords, parseFlowerChoice } from "../src/shared/flowers.ts";

const KINDS = ["满天星", "雏菊"];

test("a bunch's kind, from its object's name", () => {
    assert.equal(flowerKind("花_雏菊"), "雏菊");
    assert.equal(flowerKind("花_满天星.001"), "满天星");
    assert.equal(flowerKind("flowers_daisy"), "daisy");
    assert.equal(flowerWords("雏菊"), "白色雏菊");
    assert.equal(flowerVase("雏菊"), "带把手的奶白小陶罐");
    assert.equal(flowerVase("满天星"), "细长颈的青瓷瓶");
    assert.equal(flowerVase("铃兰"), "小瓶");
});

test("what she wrote when she thought it over: a kind she can have, and why", () => {
    assert.deepEqual(parseFlowerChoice("满天星：这几天总下雨，想要安静一点的", KINDS), { kind: "满天星", why: "这几天总下雨，想要安静一点的" });
    assert.deepEqual(parseFlowerChoice("白色雏菊: 他说喜欢", KINDS), { kind: "雏菊", why: "他说喜欢" });
    assert.deepEqual(parseFlowerChoice("雏菊", KINDS), { kind: "雏菊", why: "" });
    // no mark between them: the kind she names, her words as the reason
    assert.deepEqual(parseFlowerChoice("换成满天星吧", KINDS), { kind: "满天星", why: "换成满天星吧" });
    // the reason is kept short
    assert.equal(Array.from(parseFlowerChoice(`雏菊：${"很".repeat(100)}`, KINDS)!.why).length, 60);
});

test("empty, a kind she cannot have, or two at once: no change", () => {
    assert.equal(parseFlowerChoice("", KINDS), null);
    assert.equal(parseFlowerChoice("   ", KINDS), null);
    assert.equal(parseFlowerChoice(undefined, KINDS), null);
    assert.equal(parseFlowerChoice("玫瑰：想要红色的", KINDS), null);
    assert.equal(parseFlowerChoice("雏菊或者满天星", KINDS), null);
    assert.equal(parseFlowerChoice("雏菊：好看", []), null);
});

test("the bunch on her table: the one she picked, else the first", () => {
    const names = ["花_满天星", "花_雏菊"];
    assert.equal(bunchFor(names, "雏菊"), 1);
    assert.equal(bunchFor(names, "满天星"), 0);
    assert.equal(bunchFor(names, null), 0);
    // picked a kind this room does not have (another file of the room): the first
    assert.equal(bunchFor(names, "铃兰"), 0);
    assert.equal(bunchFor([], "雏菊"), -1);
});

test("how long ago she put them in, by the calendar", () => {
    const now = new Date(2026, 11, 13, 9, 0);
    assert.equal(flowerAge(new Date(2026, 11, 13, 1, 0).toISOString(), now), 0);
    assert.equal(flowerAge(new Date(2026, 11, 12, 23, 30).toISOString(), now), 1);
    assert.equal(flowerAge(new Date(2026, 11, 10, 12, 0).toISOString(), now), 3);
    assert.equal(flowerAge("not a time", now), null);
    assert.deepEqual([0, 1, 3, null].map(agoWords), ["今天", "昨天", "3 天前", "前些天"]);
});
