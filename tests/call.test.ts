import assert from "node:assert/strict";
import { test } from "node:test";

import {
    backgroundFor,
    bitsFor,
    CALL_BACKGROUNDS,
    CALL_DISTANCES,
    CALL_QUALITY,
    CallClock,
    CallKind,
    CallReader,
    callSize,
    DEFAULT_DISTANCE,
    floatToPcm16,
    nextQuality,
    packAudio,
    packControl,
    packVideo,
    pcm16ToFloat,
    validCallSize,
    validDistance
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
    // (how far behind: seconds of picture waiting to be sent)
    assert.equal(nextQuality(1, 2, 0), 3);
    assert.equal(nextQuality(1, 0.8, 0), 2);
    assert.equal(nextQuality(CALL_QUALITY.length - 1, 4, 0), CALL_QUALITY.length - 1);
    assert.equal(nextQuality(2, 0.02, 3), 2); // keeping up, but not for long enough yet
    assert.equal(nextQuality(2, 0.02, 8), 1);
    assert.equal(nextQuality(0, 0.02, 60), 0);
    assert.equal(nextQuality(2, 0.3, 30), 2); // in between: stay
});

test("the picture is the phone's screen shape, as sharp as the screen, in multiples of 16", () => {
    // an iPhone 16 (393×852 points, 3 pixels a point): 1179×2556 pixels, held to 2560 on the long side
    const iphone = callSize({ width: 393, height: 852, dpr: 3 });
    assert.deepEqual(iphone, { width: 1168, height: 2544 });
    assert.ok(Math.abs(iphone.width / iphone.height - 393 / 852) < 0.01);
    // saving data: half as many pixels on the long side
    assert.deepEqual(callSize({ width: 393, height: 852, dpr: 3 }, "saver"), { width: 576, height: 1280 });
    // a small screen is not blown up past its own pixels; sideways counts as upright
    assert.deepEqual(callSize({ width: 390, height: 844, dpr: 2 }), { width: 768, height: 1680 });
    assert.deepEqual(callSize({ width: 844, height: 390, dpr: 2 }), { width: 768, height: 1680 });
    // nonsense from the page: a sensible picture anyway
    const odd = callSize({ width: NaN, height: -1, dpr: 0 });
    assert.ok(odd.width % 16 === 0 && odd.height % 16 === 0 && odd.height <= 2560 && odd.width < odd.height);
    for (const size of [iphone, odd]) assert.deepEqual(validCallSize(size), size);
    assert.equal(validCallSize({ width: 1170, height: 2544 }), null); // not a multiple of 16
    assert.equal(validCallSize({ width: 2544, height: 1168 }), null); // sideways
    assert.equal(validCallSize({ width: 1600, height: 4096 }), null); // too big
    assert.equal(validCallSize("big"), null);
});

test("the bitrate follows the picture's size, within limits, and each step down halves it about", () => {
    const big = { width: 1168, height: 2544 };
    const best = bitsFor(0, big);
    assert.ok(best > 7_000_000 && best <= 12_000_000, `best ${best}`);
    assert.ok(bitsFor(0, { width: 64, height: 64 }) === 1_500_000);
    let last = best;
    for (let i = 1; i < CALL_QUALITY.length; i++) {
        const b = bitsFor(i, big);
        assert.ok(b < last && b > last * 0.4, `step ${i}: ${b}`);
        last = b;
    }
    assert.equal(bitsFor(99, big), bitsFor(CALL_QUALITY.length - 1, big));
});

test("how near the camera is: a known distance, or the nearest", () => {
    assert.equal(validDistance(0), 0);
    assert.equal(validDistance(2), 2);
    assert.equal(validDistance(3), DEFAULT_DISTANCE);
    assert.equal(validDistance("1"), DEFAULT_DISTANCE);
    assert.equal(CALL_DISTANCES.length, 3);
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
