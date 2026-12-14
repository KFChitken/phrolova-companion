import assert from "node:assert/strict";
import { test } from "node:test";

import { CALM_FALL, CALM_RISE, CALM_TAU, CalmFilter, calmTau, followCalm, segmentDistance, stillness } from "../src/shared/calm.ts";
import { SAMPLE } from "../src/shared/stepSmoother.ts";

const DT = 1 / 60;
const sample = (x: number, angle = 0): number[] => [x, 0, 0, 0, 0, Math.sin(angle / 2), Math.cos(angle / 2)];

test("still below the still speed, moving from the moving speed up, a straight line between", () => {
    assert.equal(stillness(0, 0.2, 0.8), 1);
    assert.equal(stillness(0.2, 0.2, 0.8), 1);
    assert.ok(Math.abs(stillness(0.5, 0.2, 0.8) - 0.5) < 1e-12);
    assert.equal(stillness(0.8, 0.2, 0.8), 0);
    assert.equal(stillness(5, 0.2, 0.8), 0);
});

test("a piece takes a second to count as calm, and is let go in a moment", () => {
    let calm = 0,
        frames = 0;
    while (calm < 1 && frames < 1000) {
        calm = followCalm(calm, 1, DT);
        frames++;
    }
    assert.ok(Math.abs(frames * DT - CALM_RISE) < 2 * DT, `rose in ${frames * DT} s`);
    frames = 0;
    while (calm > 0 && frames < 1000) {
        calm = followCalm(calm, 0, DT);
        frames++;
    }
    assert.ok(Math.abs(frames * DT - CALM_FALL) < 2 * DT, `fell in ${frames * DT} s`);
    assert.equal(followCalm(0.4, 0.4, DT), 0.4);
    assert.equal(calmTau(0), 0);
    assert.equal(calmTau(1), CALM_TAU);
});

test("not calm: the sample comes through as it is", () => {
    const f = new CalmFilter();
    const out = new Float64Array(SAMPLE);
    for (const x of [1, 5, -3]) {
        f.push(DT, 0, sample(x, x / 10), out);
        assert.deepEqual([...out], sample(x, x / 10));
        // (and written over the sample itself, as the app calls it)
        const same = new Float64Array(sample(x, x / 10));
        f.push(DT, 0, same, same);
        assert.deepEqual([...same], sample(x, x / 10));
    }
});

test("calm: a wander of a second or so is taken out, where it is on average is kept", () => {
    const f = new CalmFilter();
    const out = new Float64Array(SAMPLE);
    f.push(DT, 0, sample(10, 0.2), out);
    let low = Infinity,
        high = -Infinity,
        turnLow = Infinity,
        turnHigh = -Infinity;
    for (let i = 1; i <= 20 * 60; i++) {
        // ±5 about 10, once a second (and its turn ±0.1 about 0.2)
        const wave = Math.sin((i / 60) * 2 * Math.PI);
        f.push(DT, 1, sample(10 + 5 * wave, 0.2 + 0.1 * wave), out);
        if (i > 10 * 60) {
            low = Math.min(low, out[0]!);
            high = Math.max(high, out[0]!);
            const angle = 2 * Math.atan2(out[5]!, out[6]!);
            turnLow = Math.min(turnLow, angle);
            turnHigh = Math.max(turnHigh, angle);
        }
    }
    assert.ok(high - low < 0.1, `position still wanders ${high - low}`);
    assert.ok(Math.abs((high + low) / 2 - 10) < 0.1);
    assert.ok(turnHigh - turnLow < 0.002, `turn still wanders ${turnHigh - turnLow}`);
    assert.ok(Math.abs((turnHigh + turnLow) / 2 - 0.2) < 0.002);
});

test("let go, the drawn piece comes back to the physics without a jump", () => {
    const f = new CalmFilter();
    const out = new Float64Array(SAMPLE);
    f.push(DT, 0, sample(0), out);
    for (let i = 0; i < 120; i++) f.push(DT, 1, sample(4), out);
    let calm = 1,
        last = out[0]!,
        biggest = 0;
    assert.ok(last < 2, "still far behind after 2 s calm");
    for (let i = 0; i < 30; i++) {
        calm = followCalm(calm, 0, DT);
        f.push(DT, calm, sample(4), out);
        biggest = Math.max(biggest, Math.abs(out[0]! - last));
        last = out[0]!;
    }
    assert.equal(last, 4);
    // (3.2 to go in 18 frames: evenly is 0.18 a frame)
    assert.ok(biggest < 0.3, `one frame moved it ${biggest}`);
});

test("q and -q are the same turn; a reset starts over", () => {
    const f = new CalmFilter();
    const out = new Float64Array(SAMPLE);
    const q = sample(0, 0.3);
    f.push(DT, 0, q, out);
    f.push(DT, 1, [0, 0, 0, ...q.slice(3).map((v) => -v)], out);
    assert.ok(Math.abs(2 * Math.atan2(Math.abs(out[5]!), Math.abs(out[6]!)) - 0.3) < 1e-9);
    f.reset();
    f.push(DT, 1, sample(7), out);
    assert.equal(out[0], 7);
});

test("how far a point is from a stick: its ends, its middle, a stick with no length", () => {
    // a forearm lying along x from 0 to 3, 2 above the point's height
    assert.equal(segmentDistance(1, 0, 0, 0, 2, 0, 3, 2, 0), 2);
    // off either end, the end counts
    assert.equal(segmentDistance(-4, 2, 0, 0, 2, 0, 3, 2, 0), 4);
    assert.equal(segmentDistance(3, 2, 5, 0, 2, 0, 3, 2, 0), 5);
    // a ball: both ends the same point
    assert.equal(segmentDistance(0, 3, 4, 0, 0, 0, 0, 0, 0), 5);
});
