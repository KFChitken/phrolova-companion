import assert from "node:assert/strict";
import { test } from "node:test";

import { SAMPLE, StepSmoother } from "../src/shared/stepSmoother.ts";

const STEP = 1000 / 60;
const turnAbout = (angle: number): number[] => [0, 0, Math.sin(angle / 2), Math.cos(angle / 2)];
const sample = (x: number, angle = 0): number[] => [x, 0, 0, ...turnAbout(angle)];

function run(dts: number[], values: number[][]): Float64Array[] {
    const s = new StepSmoother(2 * STEP);
    return values.map((v, i) => {
        const out = new Float64Array(SAMPLE);
        s.push(dts[i]!, v, out);
        return out;
    });
}

test("a flip every physics step is taken out at 60 fps", () => {
    const n = 20;
    const out = run(
        Array(n).fill(STEP),
        Array.from({ length: n }, (_, i) => sample(1 + (i % 2 ? 0.005 : -0.005), i % 2 ? 0.02 : -0.02))
    );
    for (const o of out.slice(3)) {
        assert.ok(Math.abs(o[0]! - 1) < 1e-9, `position ${o[0]}`);
        assert.ok(Math.abs(o[5]!) < 1e-9, `turn ${o[5]}`);
    }
});

test("at 120 fps (a physics step every other frame) the flip is still taken out", () => {
    const n = 40;
    const out = run(
        Array(n).fill(STEP / 2),
        Array.from({ length: n }, (_, i) => sample(Math.floor(i / 2) % 2 ? 0.005 : -0.005))
    );
    for (const o of out.slice(6)) assert.ok(Math.abs(o[0]!) < 1e-9, `position ${o[0]}`);
});

test("a steady swing comes through one frame late at 60 fps, and its turn stays a unit turn", () => {
    const n = 12;
    const out = run(
        Array(n).fill(STEP),
        Array.from({ length: n }, (_, i) => sample(0.01 * i, 0.05 * i))
    );
    for (let i = 3; i < n; i++) {
        assert.ok(Math.abs(out[i]![0]! - 0.01 * (i - 1)) < 1e-9);
        const q = out[i]!;
        assert.ok(Math.abs(Math.hypot(q[3]!, q[4]!, q[5]!, q[6]!) - 1) < 1e-12);
        assert.ok(Math.abs(2 * Math.atan2(q[5]!, q[6]!) - 0.05 * (i - 1)) < 1e-4);
    }
});

test("the first sample, and the first after a reset, is drawn as it is", () => {
    const s = new StepSmoother(2 * STEP);
    const out = new Float64Array(SAMPLE);
    s.push(STEP, sample(3, 0.4), out);
    assert.deepEqual([...out].map((v) => +v.toFixed(12)), sample(3, 0.4).map((v) => +v.toFixed(12)));
    s.push(STEP, sample(5, 0.4), out);
    assert.ok(out[0]! > 3 && out[0]! < 5);
    s.reset();
    s.push(STEP, sample(-2, 0.1), out);
    assert.equal(out[0], -2);
});

test("q and -q are the same turn", () => {
    const s = new StepSmoother(2 * STEP);
    const out = new Float64Array(SAMPLE);
    const q = turnAbout(0.3);
    s.push(STEP, [0, 0, 0, ...q], out);
    s.push(STEP, [0, 0, 0, ...q.map((v) => -v)], out);
    const angle = 2 * Math.atan2(Math.abs(out[5]!), Math.abs(out[6]!));
    assert.ok(Math.abs(angle - 0.3) < 1e-9, `angle ${angle}`);
});

test("a frame as long as two physics steps is drawn as it is", () => {
    const out = run([STEP, 2 * STEP + 1], [sample(0), sample(1)]);
    assert.equal(out[1]![0], 1);
});
