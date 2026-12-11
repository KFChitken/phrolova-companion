import assert from "node:assert/strict";
import { test } from "node:test";

import { type Doing, DOINGS_EARLIER_CHARS, DOINGS_SINCE_LINES, doingsDiary, doingsLines, gistOf, mergeDoings } from "../src/shared/doings.ts";

const at = (hh: number, mm: number): string => new Date(2026, 11, 11, hh, mm).toISOString();
const walk = (t: string, text = "随便走了走"): Doing => ({ t, text, group: "在桌面上" });
const room = (t: string, text: string): Doing => ({ t, text, group: "在卧室里" });
const said = (t: string, text: string, told = false): Doing => ({ t, text: `对方来卧室看你时说了「${text}」`, gist: "说了句话", ...(told ? { told } : {}) });

test("a run of one group is one line; the same thing again is counted", () => {
    const lines = mergeDoings([walk(at(14, 0)), walk(at(14, 5)), walk(at(14, 9), "给对方的鼠标让了让地方"), room(at(14, 20), "梳头"), room(at(14, 22), "摆花"), walk(at(14, 40))]);
    assert.equal(lines.length, 3);
    assert.deepEqual(lines[0]!.items, [
        { text: "随便走了走", n: 2 },
        { text: "给对方的鼠标让了让地方", n: 1 }
    ]);
    assert.equal(lines[0]!.t, at(14, 0));
    assert.deepEqual(
        lines[1]!.items.map((i) => i.text),
        ["梳头", "摆花"]
    );
});

test("her next message: what is new since her last reply, the rest of today in a line", () => {
    const book = [walk(at(9, 0)), room(at(10, 0), "改谱子"), said(at(10, 1), "早上好", true), walk(at(15, 0)), said(at(15, 2), "你来了啊"), room(at(15, 3), "梳头")];
    const lines = doingsLines(book, at(12, 0), at(8, 0));
    assert.match(lines[0]!, /^你上次回话以后自己做过的事/);
    assert.ok(lines[1]!.endsWith("在桌面上：随便走了走"), lines[1]);
    assert.ok(lines[2]!.includes("说了「你来了啊」"));
    assert.ok(lines[3]!.endsWith("在卧室里：梳头"));
    assert.equal(lines[4], "今天早些时候你还在桌面上随便走了走；在卧室里改谱子；说了句话（还没写进日记）。");
    // nothing new: nothing but the day so far
    assert.deepEqual(doingsLines(book, at(16, 0), at(8, 0)), [`今天早些时候你还${gistOf(book)}（还没写进日记）。`]);
    // already in her diary: not again
    assert.deepEqual(doingsLines(book, at(16, 0), at(16, 0)), []);
});

test("a line the app had her say on her own is told elsewhere: not twice", () => {
    const lines = doingsLines([said(at(15, 0), "早上好", true)], at(14, 0), null);
    assert.deepEqual(lines, []);
});

test("only the latest few lines, and how many more there were", () => {
    const many = Array.from({ length: DOINGS_SINCE_LINES + 3 }, (_, i) => ({ t: at(13, i), text: `第${i}件` }) satisfies Doing);
    const lines = doingsLines(many, null, null);
    assert.equal(lines.length, DOINGS_SINCE_LINES + 2);
    assert.equal(lines[1], "- （更早还有 3 件）");
    assert.ok(lines[lines.length - 1]!.endsWith(`第${DOINGS_SINCE_LINES + 2}件`));
});

test("the day so far stays short", () => {
    const busy = Array.from({ length: 40 }, (_, i): Doing => ({ t: at(9, i), text: `做了很多很多不一样的事情之${i}`, group: i % 2 ? "在书房里" : "在桌面上" }));
    const gist = gistOf(busy);
    assert.ok(Array.from(gist).length <= DOINGS_EARLIER_CHARS + 2, `${Array.from(gist).length}: ${gist}`);
    assert.ok(gist.endsWith("…") || gist.endsWith(" 等"));
});

test("her diary gets everything since memory was last reorganised", () => {
    const book = [walk(at(9, 0)), said(at(10, 1), "早上好", true), room(at(15, 3), "梳头")];
    assert.equal(doingsDiary(book, at(9, 30)), ["- 10:01 对方来卧室看你时说了「早上好」", "- 15:03 在卧室里：梳头"].join("\n"));
    assert.equal(doingsDiary(book, at(23, 0)), "");
});
