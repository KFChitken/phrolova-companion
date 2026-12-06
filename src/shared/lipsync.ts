// Lip sync: which vowel morph to show and how open, from the spoken units' timing and the loudness of the audio.
import type { SpokenUnit, Viseme } from "./voice";

export type MouthShape = "a" | "i" | "u" | "e" | "o";
export type MouthWeights = Record<MouthShape, number>;

export const MOUTH_SHAPES: MouthShape[] = ["a", "i", "u", "e", "o"];
export const closedMouth = (): MouthWeights => ({ a: 0, i: 0, u: 0, e: 0, o: 0 });

/** Full-volume weight of each vowel morph; MMD's あ at 1.0 is a shout, so everything stays below that */
const SHAPE_WEIGHT: MouthWeights = { a: 0.8, i: 0.65, u: 0.6, e: 0.7, o: 0.75 };

/** For models without い/う/え/お: open あ this much instead */
export const FALLBACK_TO_A: MouthWeights = { a: 1, i: 0.45, u: 0.5, e: 0.6, o: 0.7 };

/** How long the lips stay shut at the start of b / p / m */
const CLOSE_SECONDS = 0.06;

/** The unit being spoken at stream time t, and whether its lips are still closed */
export function shapeAt(units: readonly SpokenUnit[], t: number): { viseme: Viseme | null; closed: boolean } {
    for (const u of units) {
        if (t >= u.start && t < u.end) {
            const closed = u.closeFirst && t - u.start < Math.min(CLOSE_SECONDS, (u.end - u.start) * 0.35);
            return { viseme: u.viseme, closed };
        }
    }
    return { viseme: null, closed: false };
}

/** Loudness 0..1 from the RMS of the audio being played */
export function loudness(rms: number): number {
    const x = (rms - 0.008) / 0.1;
    return x <= 0 ? 0 : Math.min(1, Math.sqrt(x));
}

/** Morph weights to aim for: the unit's vowel, opened as wide as the audio is loud */
export function mouthTarget(viseme: Viseme | null, closed: boolean, level: number): MouthWeights {
    const w = closedMouth();
    if (!viseme || viseme === "n" || closed) return w;
    w[viseme] = SHAPE_WEIGHT[viseme] * Math.min(1, Math.max(0, level));
    return w;
}

/** Move towards the target: open quickly (~35 ms), close a little slower (~70 ms) so the mouth doesn't flutter */
export function smoothMouth(current: MouthWeights, target: MouthWeights, dt: number): MouthWeights {
    const out = closedMouth();
    for (const k of MOUTH_SHAPES) {
        const tau = target[k] > current[k] ? 0.035 : 0.07;
        const a = 1 - Math.exp(-Math.max(0, dt) / tau);
        const v = current[k] + (target[k] - current[k]) * a;
        out[k] = v < 1e-3 ? 0 : v;
    }
    return out;
}

/** Fold the shapes a model lacks into あ */
export function foldMissing(w: MouthWeights, has: Record<MouthShape, boolean>): MouthWeights {
    const out = { ...w };
    for (const k of MOUTH_SHAPES) {
        if (k === "a" || has[k]) continue;
        out.a = Math.max(out.a, w[k] * FALLBACK_TO_A[k]);
        out[k] = 0;
    }
    return out;
}
