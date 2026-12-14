/**
 * Seated, with her legs up against her skirt flaps and her pouch, the physics never finds a place for them to rest:
 * squeezed between her thighs, the ring of her skirt's waist and their own joint limits, they wander a few centimetres
 * for ever, though nothing about her moves (their damping is already as high as it goes: the solver itself keeps
 * pushing them). So while she and whatever of her is near a piece keep still, and no wind blows, the piece is drawn
 * settling to where the physics has it on average; as soon as something moves, it is drawn where the physics has it.
 *
 * Pure functions only (no Electron / Babylon), so the Node test runner can load this file directly.
 */

import { SAMPLE } from "./stepSmoother.ts";

/**
 * Speeds (model units a second: 1 unit is about 8 cm) below which something counts as still, and above which as
 * moving. Low: a settled piece is drawn as if fixed to her, so a slow lean of her back would carry the end of a long
 * ribbon along stiffly instead of leaving it to hang. At her desk she is still to the last digit between her moves.
 */
export const STILL_SPEED = 0.03;
export const MOVING_SPEED = 0.12;
/** How long a piece takes to count as calm once all is still, and to be let go once something moves (seconds) */
export const CALM_RISE = 1;
export const CALM_FALL = 0.3;
/** How slowly a fully calm piece follows the physics (seconds, twice over) */
export const CALM_TAU = 2.5;

/** 1 while slower than `still`, 0 from `moving` up, a straight line between */
export function stillness(speed: number, still: number, moving: number): number {
    if (!(speed > still)) return 1;
    if (speed >= moving) return 0;
    return 1 - (speed - still) / (moving - still);
}

/** How calm a piece is now (0..1): it rises to `target` over CALM_RISE and falls to it over CALM_FALL */
export function followCalm(calm: number, target: number, dt: number): number {
    const step = target > calm ? Math.min(target - calm, dt / CALM_RISE) : Math.max(target - calm, -dt / CALM_FALL);
    return Math.min(1, Math.max(0, calm + step));
}

/** How far the point p is from the stick a..b (from the nearest point of its axis; a and b may be the same point) */
export function segmentDistance(px: number, py: number, pz: number, ax: number, ay: number, az: number, bx: number, by: number, bz: number): number {
    const dx = bx - ax,
        dy = by - ay,
        dz = bz - az;
    const length = dx * dx + dy * dy + dz * dz;
    const along = length > 0 ? Math.min(1, Math.max(0, ((px - ax) * dx + (py - ay) * dy + (pz - az) * dz) / length)) : 0;
    return Math.hypot(px - ax - along * dx, py - ay - along * dy, pz - az - along * dz);
}

/** The time a piece this calm takes to follow the physics (seconds): none until it is calm, CALM_TAU when fully so */
export const calmTau = (calm: number): number => CALM_TAU * calm * calm;

/**
 * Follows a sample (a position and a rotation quaternion, 7 numbers) slowly: two one-pole low passes in a row, so a
 * wander of a second or so is taken out and only where it is on average is left. What is drawn is `calm` of the way
 * from the sample to that: not calm, the sample comes through as it is (and the filter is where the sample is), and
 * letting go brings the drawn piece back to the physics evenly over CALM_FALL, without a jump.
 */
export class CalmFilter {
    private readonly first = new Float64Array(SAMPLE);
    private readonly second = new Float64Array(SAMPLE);
    private started = false;

    reset(): void {
        this.started = false;
    }

    /** @param calm how calm the piece is now, 0..1 (see followCalm) */
    push(dt: number, calm: number, sample: ArrayLike<number>, out: Float64Array): void {
        const tau = calmTau(calm);
        const a = this.started && tau > 1e-4 ? 1 - Math.exp(-dt / tau) : 1;
        this.started = true;
        CalmFilter.toward(this.first, sample, a);
        CalmFilter.toward(this.second, this.first, a);
        if (calm <= 0) {
            if (out !== sample) for (let k = 0; k < SAMPLE; k++) out[k] = sample[k]!;
            return;
        }
        if (out !== sample) for (let k = 0; k < SAMPLE; k++) out[k] = sample[k]!;
        CalmFilter.toward(out, this.second, Math.min(1, calm));
    }

    /** Moves `state` the share `a` of the way to `target` (the turn the short way round, kept a unit turn) */
    private static toward(state: Float64Array, target: ArrayLike<number>, a: number): void {
        if (a >= 1) {
            for (let k = 0; k < SAMPLE; k++) state[k] = target[k]!;
            return;
        }
        for (let k = 0; k < 3; k++) state[k] = state[k]! + a * (target[k]! - state[k]!);
        // the same turn can be written q or -q: go the short way
        let dot = 0;
        for (let k = 3; k < SAMPLE; k++) dot += state[k]! * target[k]!;
        const sign = dot < 0 ? -1 : 1;
        let len = 0;
        for (let k = 3; k < SAMPLE; k++) {
            state[k] = state[k]! + a * (sign * target[k]! - state[k]!);
            len += state[k]! * state[k]!;
        }
        len = Math.sqrt(len);
        if (len > 1e-9) for (let k = 3; k < SAMPLE; k++) state[k] = state[k]! / len;
        else for (let k = 3; k < SAMPLE; k++) state[k] = target[k]!;
    }
}
