import assert from "node:assert/strict";
import { test } from "node:test";

import {
    backgroundFor,
    CALL_BACKGROUNDS,
    CALL_QUALITY,
    CallClock,
    CallKind,
    CallReader,
    floatToPcm16,
    nextQuality,
    packAudio,
    packControl,
    packVideo,
    pcm16ToFloat
} from "../src/shared/call.ts";

test("call stream: messages come out as they went in, however the bytes are cut", () => {
    const a = packControl({ type: "config", codec: "avc1.42E01F", width: 720, height: 1280, description: "AQID" });
    const b = packVideo(true, 1234.5, new Uint8Array([9, 8, 7, 6]));
    const c = packAudio(1300.25, 32000, new Uint8Array([1, 0, 255, 127]));
    const all = new Uint8Array(a.length + b.length + c.length);
    all.set(a);
    all.set(b, a.length);
    all.set(c, a.length + b.length);
    for (const size of [1, 3, 7, 64, all.length]) {
        const reader = new CallReader();
        const got = [];
        for (let i = 0; i < all.length; i += size) got.push(...reader.push(all.slice(i, i + size)));
        assert.equal(got.length, 3, `chunks of ${size}`);
        assert.deepEqual(got[0], { kind: CallKind.Control, control: { type: "config", codec: "avc1.42E01F", width: 720, height: 1280, description: "AQID" } });
        assert.equal(got[1]!.kind, CallKind.Video);
        if (got[1]!.kind === CallKind.Video) {
            assert.equal(got[1]!.key, true);
            assert.equal(got[1]!.at, 1234.5);
            assert.deepEqual([...got[1]!.data], [9, 8, 7, 6]);
        }
        if (got[2]!.kind === CallKind.Audio) {
            assert.equal(got[2]!.at, 1300.25);
            assert.equal(got[2]!.sampleRate, 32000);
            assert.deepEqual([...got[2]!.pcm], [1, 0, 255, 127]);
        } else assert.fail("audio expected");
    }
});

test("call stream: a broken control message is skipped, the rest still read", () => {
    const bad = new Uint8Array([0, 0, 0, 0, 2, 123, 120]);
    const ok = packVideo(false, 1, new Uint8Array([1]));
    const reader = new CallReader();
    const got = reader.push(new Uint8Array([...bad, ...ok]));
    assert.equal(got.length, 1);
    assert.equal(got[0]!.kind, CallKind.Video);
});

test("her voice survives the trip as 16-bit PCM", () => {
    const samples = new Float32Array([0, 0.5, -0.5, 1, -1, 2, -2]);
    const back = pcm16ToFloat(floatToPcm16(samples));
    assert.equal(back.length, samples.length);
    for (const [i, v] of [0, 0.5, -0.5, 1, -1, 1, -1].entries()) assert.ok(Math.abs(back[i]! - v) < 0.001, `sample ${i}`);
});

test("picture quality steps down at once when the phone falls behind, and back up slowly", () => {
    assert.equal(nextQuality(1, 500_000, 0), 3);
    assert.equal(nextQuality(1, 200_000, 0), 2);
    assert.equal(nextQuality(CALL_QUALITY.length - 1, 900_000, 0), CALL_QUALITY.length - 1);
    assert.equal(nextQuality(2, 10_000, 3), 2); // keeping up, but not for long enough yet
    assert.equal(nextQuality(2, 10_000, 10), 1);
    assert.equal(nextQuality(0, 10_000, 60), 0);
    assert.equal(nextQuality(2, 60_000, 30), 2); // in between: stay
});

test("the phone's clock: a little delay, more when packets keep arriving late", () => {
    const clock = new CallClock(0.25);
    assert.equal(clock.anchored, false);
    // the first packet (Mac time 10 s) arrives at phone time 100 s: it plays at 100.25
    assert.equal(clock.toLocal(10_000, 100), 100.25);
    assert.equal(clock.toLocal(10_500, 100.4), 100.75);
    // on time: nothing changes
    clock.arrived(11_000, 101.0);
    assert.equal(clock.toLocal(11_000, 101), 101.25);
    // three late packets in a row: the delay grows
    clock.arrived(12_000, 102.3);
    clock.arrived(12_100, 102.4);
    clock.arrived(12_200, 102.5);
    const later = clock.toLocal(12_200, 102.5);
    assert.ok(later > 102.6, `re-anchored with more delay (${later})`);
    clock.reset();
    assert.equal(clock.anchored, false);
});

test("call backgrounds: a known one, or the first", () => {
    assert.equal(backgroundFor("sea").id, "sea");
    assert.equal(backgroundFor("nope").id, CALL_BACKGROUNDS[0]!.id);
    assert.equal(backgroundFor(null).id, CALL_BACKGROUNDS[0]!.id);
    for (const b of CALL_BACKGROUNDS) assert.match(b.top + b.bottom, /^#[0-9a-f]{6}#[0-9a-f]{6}$/);
});
