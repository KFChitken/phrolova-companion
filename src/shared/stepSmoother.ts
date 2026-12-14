/**
 * A piece the physics keeps pushing back and forth (a skirt panel pressed into her lap, a pouch against her waist)
 * flips a few millimetres every physics step: a buzz that reads as the piece shaking. What the eye follows is its
 * swing, which is far slower. So a simulated bone is drawn as the average of its last two physics steps, twice over:
 * at 60 fps that is [1, 2, 1] / 4 of its last three frames, which takes out a step-to-step flip entirely and lags a
 * swing by one frame. The window is in time, not frames: at 120 fps (or a frame with no physics step) it still spans
 * two physics steps.
 *
 * A sample is 7 numbers: a position (x, y, z) and a rotation quaternion (x, y, z, w).
 */

/** Samples kept per stage: two physics steps at up to 240 fps */
const KEEP = 8;
export const SAMPLE = 7;

export class StepSmoother {
    private readonly dts = [new Float64Array(KEEP), new Float64Array(KEEP)];
    private readonly values = [new Float64Array(KEEP * SAMPLE), new Float64Array(KEEP * SAMPLE)];
    private readonly middle = new Float64Array(SAMPLE);
    private head = 0;
    private count = 0;
    private readonly window: number;

    /** @param window how long each average spans (ms): two physics steps */
    constructor(window: number) {
        this.window = window;
    }

    /** Forget what came before (the physics was reset, or a long pause) */
    reset(): void {
        this.count = 0;
    }

    /** Add this frame's sample, shown for `dt` ms, and write the smoothed sample to `out` */
    push(dt: number, value: ArrayLike<number>, out: Float64Array): void {
        this.head = (this.head + 1) % KEEP;
        this.count = Math.min(KEEP, this.count + 1);
        this.store(0, dt, value);
        this.average(0, this.middle);
        this.store(1, dt, this.middle);
        this.average(1, out);
    }

    private store(stage: number, dt: number, value: ArrayLike<number>): void {
        this.dts[stage]![this.head] = Math.max(1e-3, dt);
        const v = this.values[stage]!;
        for (let k = 0; k < SAMPLE; k++) v[this.head * SAMPLE + k] = value[k]!;
    }

    private average(stage: number, out: Float64Array): void {
        const dts = this.dts[stage]!,
            v = this.values[stage]!;
        const newest = this.head * SAMPLE;
        out.fill(0);
        let left = this.window,
            total = 0;
        for (let n = 0; n < this.count && left > 0; n++) {
            const i = (this.head - n + KEEP) % KEEP,
                at = i * SAMPLE;
            const w = Math.min(dts[i]!, left);
            left -= w;
            total += w;
            for (let k = 0; k < 3; k++) out[k]! += w * v[at + k]!;
            // the same turn can be written q or -q: add each the way the newest one points
            let dot = 0;
            for (let k = 3; k < SAMPLE; k++) dot += v[at + k]! * v[newest + k]!;
            const s = dot < 0 ? -w : w;
            for (let k = 3; k < SAMPLE; k++) out[k]! += s * v[at + k]!;
        }
        for (let k = 0; k < 3; k++) out[k]! /= total;
        const len = Math.hypot(out[3]!, out[4]!, out[5]!, out[6]!);
        if (len > 1e-9) for (let k = 3; k < SAMPLE; k++) out[k]! /= len;
        else for (let k = 3; k < SAMPLE; k++) out[k] = v[newest + k]!;
    }
}
