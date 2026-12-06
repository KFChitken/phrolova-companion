import assert from "node:assert/strict";
import { test } from "node:test";

import { cleanHeard, inSpokenLanguage, rms, toPcm16, userEmotionFrom, Vad } from "../src/shared/listen.ts";

/** Feed a level for `ms` milliseconds (20 ms frames); returns the phase after */
function feed(vad: Vad, level: number, ms: number): string {
    let phase = vad.phase as string;
    for (let i = 0; i < ms / 20; i++) phase = vad.push(level);
    return phase;
}

test("a sentence starts on speech and ends after 0.6 s of quiet", () => {
    const vad = new Vad();
    assert.equal(feed(vad, 0.002, 1000), "waiting"); // room noise
    assert.equal(feed(vad, 0.1, 1500), "speech");
    assert.equal(feed(vad, 0.003, 400), "speech"); // a pause between words
    assert.equal(feed(vad, 0.1, 500), "speech");
    assert.equal(feed(vad, 0.003, 600), "done");
    // kept: 300 ms before the onset, 200 ms after the last speech
    assert.equal(vad.start, 50 - 15);
    assert.equal(vad.end, (1000 + 1500 + 400 + 500) / 20 + 10);
});

test("a short bump is not a sentence", () => {
    const vad = new Vad();
    feed(vad, 0.002, 500);
    feed(vad, 0.2, 100); // a click on the desk
    assert.equal(feed(vad, 0.002, 800), "waiting");
    assert.equal(feed(vad, 0.1, 400), "speech");
});

test("the noise floor follows a noisy room", () => {
    const vad = new Vad();
    assert.equal(feed(vad, 0.02, 2000), "waiting"); // a fan: louder than the fixed minimum, but steady
    assert.ok(vad.thresholds().start > 0.05);
    assert.equal(feed(vad, 0.2, 300), "speech");
});

test("nothing said for 8 s gives up", () => {
    const vad = new Vad();
    assert.equal(feed(vad, 0.002, 7980), "waiting");
    assert.equal(feed(vad, 0.002, 20), "nothing");
});

test("someone already talking when it starts is still heard", () => {
    const vad = new Vad();
    assert.equal(feed(vad, 0.15, 400), "speech");
});

test("hold to talk: quiet does not end it, letting go does", () => {
    const vad = new Vad(false);
    feed(vad, 0.002, 300);
    feed(vad, 0.1, 800);
    assert.equal(feed(vad, 0.002, 3000), "speech");
    assert.equal(vad.finish(), "done");
    const empty = new Vad(false);
    feed(empty, 0.002, 2000);
    assert.equal(empty.finish(), "nothing");
});

test("a sentence never runs past 30 s", () => {
    const vad = new Vad();
    feed(vad, 0.002, 200);
    feed(vad, 0.1, 29000);
    assert.equal(vad.phase, "speech");
    assert.equal(feed(vad, 0.1, 2000), "done");
});

test("pcm16 and levels", () => {
    const pcm = new DataView(toPcm16(new Float32Array([0, 1, -1, 2])));
    assert.deepEqual([0, 1, 2, 3].map((i) => pcm.getInt16(i * 2, true)), [0, 32767, -32768, 32767]);
    assert.ok(Math.abs(rms(new Float32Array([0.5, -0.5])) - 0.5) < 1e-9);
});

test("what she is told about how it sounded", () => {
    assert.equal(userEmotionFrom("HAPPY"), "开心");
    assert.equal(userEmotionFrom("NEUTRAL"), undefined);
    assert.equal(userEmotionFrom("SAD"), undefined); // too often said of calm speech
    assert.ok(inSpokenLanguage("zh") && inSpokenLanguage("EN") && inSpokenLanguage(null));
    assert.ok(!inSpokenLanguage("ja") && !inSpokenLanguage("ko"));
    assert.equal(userEmotionFrom(null), undefined);
    assert.equal(cleanHeard("<|zh|>你好 😊 呀 "), "你好 呀");
});
