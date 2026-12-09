// The room's looped recordings: the end of each is blended into its start so the loop has no seam to hear. Rain
// blended into rain keeps its loudness at constant power; a clock's ticks that come round in step with the loop's
// length must not swell to double where the two copies overlap.
import { describe, expect, test } from "vitest";

import { seamlessLoop } from "../../src/renderer/src/study/sounds";

const RATE = 1000;

/** Just enough of an AudioContext and its buffers for seamlessLoop */
function buffer(channels: Float32Array[]): AudioBuffer {
    return {
        numberOfChannels: channels.length,
        length: channels[0]!.length,
        sampleRate: RATE,
        getChannelData: (c: number) => channels[c]!
    } as unknown as AudioBuffer;
}
const ctx = {
    createBuffer: (ch: number, length: number) => buffer(Array.from({ length: ch }, () => new Float32Array(length)))
} as unknown as BaseAudioContext;

function rms(x: Float32Array, from: number, to: number): number {
    let s = 0;
    for (let i = from; i < to; i++) s += x[i]! * x[i]!;
    return Math.sqrt(s / (to - from));
}

function noise(n: number, seed: number): Float32Array {
    let v = seed;
    const out = new Float32Array(n);
    for (let i = 0; i < n; i++) {
        v = (v * 1103515245 + 12345) % 2147483648;
        out[i] = (v / 2147483648) * 2 - 1;
    }
    return out;
}

describe("seamlessLoop", () => {
    test("rain: the blend keeps its loudness (constant power) and the loop is the seam shorter", () => {
        const x = noise(12 * RATE, 3);
        const out = seamlessLoop(ctx, buffer([x]), 1.5);
        expect(out.length).toBe(12 * RATE - 1.5 * RATE);
        const y = out.getChannelData(0);
        const mid = rms(y, 0.5 * RATE, 1 * RATE);
        const rest = rms(y, 4 * RATE, 8 * RATE);
        expect(mid / rest).toBeGreaterThan(0.85);
        expect(mid / rest).toBeLessThan(1.15);
    });

    test("a clock: a loop whose end carries on into its start comes out as that loop, ticks neither doubled nor louder", () => {
        // a tick every 0.5 s over the room's hush, a loop of 6 s, then the seam's 1.5 s again
        const loop = noise(6 * RATE, 5).map((v) => v * 0.01);
        for (let t = 100; t < loop.length; t += 500) for (let i = 0; i < 20; i++) loop[t + i] = Math.exp(-i / 5) * (i % 2 ? -1 : 1);
        const x = new Float32Array(7.5 * RATE);
        x.set(loop);
        x.set(loop.subarray(0, 1.5 * RATE), 6 * RATE);
        const out = seamlessLoop(ctx, buffer([x]), 1.5).getChannelData(0);
        expect(out.length).toBe(loop.length);
        let worst = 0;
        for (let i = 0; i < loop.length; i++) worst = Math.max(worst, Math.abs(out[i]! - loop[i]!));
        expect(worst).toBeLessThan(1e-4);
    });

    test("codec silence at either end is left out", () => {
        const x = new Float32Array(10 * RATE);
        x.set(noise(8 * RATE, 9), RATE);
        const out = seamlessLoop(ctx, buffer([x]), 1.5);
        expect(out.length).toBe(8 * RATE - 1.5 * RATE);
    });
});
