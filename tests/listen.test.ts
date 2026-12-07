import assert from "node:assert/strict";
import { test } from "node:test";

import { cleanHeard, Downsampler, inSpokenLanguage, rms, toPcm16, userEmotionFrom, Vad } from "../src/shared/listen.ts";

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
    const vad = new Vad("release");
    feed(vad, 0.002, 300);
    feed(vad, 0.1, 800);
    assert.equal(feed(vad, 0.002, 3000), "speech");
    assert.equal(vad.finish(), "done");
    const empty = new Vad("release");
    assert.equal(feed(empty, 0.002, 20000), "waiting"); // held without a word: still the holder's call
    assert.equal(empty.finish(), "nothing");
});

test("press again to send: pauses to think never end it", () => {
    const vad = new Vad("press");
    feed(vad, 0.002, 300);
    feed(vad, 0.1, 1000);
    assert.equal(feed(vad, 0.002, 5000), "speech"); // a long pause mid-sentence
    feed(vad, 0.1, 800);
    assert.equal(feed(vad, 0.002, 1000), "speech");
    assert.equal(vad.finish(), "done");
    assert.equal(vad.end, (300 + 1000 + 5000 + 800) / 20 + 10); // the quiet after the last word is not sent
});

test("press again to send: nobody speaking still gives up", () => {
    const vad = new Vad("press", { noSpeechMs: 15000 });
    assert.equal(feed(vad, 0.002, 14980), "waiting");
    assert.equal(feed(vad, 0.002, 20), "nothing");
});

test("a longer pause setting waits longer", () => {
    const vad = new Vad("pause", { endSilenceMs: 1500 });
    feed(vad, 0.002, 300);
    feed(vad, 0.1, 800);
    assert.equal(feed(vad, 0.002, 1400), "speech"); // the old 0.6 s would have ended it long ago
    assert.equal(feed(vad, 0.002, 100), "done");
});

test("a tap on the button: the sentence ends like the shortcut", () => {
    const tap = new Vad("release");
    tap.endOn("pause");
    feed(tap, 0.002, 300);
    feed(tap, 0.1, 800);
    assert.equal(feed(tap, 0.002, 600), "done");
    const press = new Vad("release");
    press.endOn("press");
    assert.equal(feed(press, 0.002, 15000), "nothing"); // and gives up like it when nothing is said
});

test("a sentence never runs past 55 s", () => {
    const vad = new Vad("press");
    feed(vad, 0.002, 200);
    feed(vad, 0.1, 54000);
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

test("audio from a phone that won't open a 16 kHz context is brought down to 16 kHz", () => {
    const down = new Downsampler(48000);
    // 48 kHz in, in uneven chunks: three input samples make one output sample, averaged
    const a = down.push(new Float32Array([0.3, 0.3, 0.3, 0.6, 0.6]));
    const b = down.push(new Float32Array([0.6, 0, 0, 0]));
    assert.equal(a.length + b.length, 3);
    assert.deepEqual([...a, ...b].map((x) => Math.round(x * 10) / 10), [0.3, 0.6, 0]);
    // 44.1 kHz: about 16000 samples a second come out
    const odd = new Downsampler(44100);
    let n = 0;
    for (let i = 0; i < 43; i++) n += odd.push(new Float32Array(1024)).length;
    assert.ok(Math.abs(n - (43 * 1024 * 16000) / 44100) <= 1);
    // already 16 kHz: passed through
    const same = new Float32Array([1, 2, 3]);
    assert.equal(new Downsampler(16000).push(same), same);
});
