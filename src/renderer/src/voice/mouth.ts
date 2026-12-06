// Drives her mouth morphs (あいうえお) from the voice player every frame.
import { foldMissing, MOUTH_SHAPES, type MouthShape, type MouthWeights, closedMouth } from "../../../shared/lipsync";
import type { Behavior } from "../behavior";
import type { Stage } from "../stage";
import type { VoicePlayer } from "./player";

const MOUTH_MORPHS: Record<MouthShape, string[]> = {
    a: ["あ", "a", "A"],
    i: ["い", "i", "I"],
    u: ["う", "u", "U"],
    e: ["え", "e", "E"],
    o: ["お", "o", "O"]
};

export interface Mouth {
    /** Which vowel morphs the model has (missing ones are folded into あ) */
    readonly found: Record<MouthShape, string | null>;
    /** Weights written last frame */
    weights: MouthWeights;
}

export function attachMouth(stage: Stage, behavior: Behavior, player: VoicePlayer): Mouth | null {
    const model = stage.model;
    if (!model) return null;
    const found = {} as Record<MouthShape, string | null>;
    for (const k of MOUTH_SHAPES) found[k] = MOUTH_MORPHS[k].find((n) => stage.morphNames.includes(n)) ?? null;
    const has = Object.fromEntries(MOUTH_SHAPES.map((k) => [k, !!found[k]])) as Record<MouthShape, boolean>;
    const state: Mouth = { found, weights: closedMouth() };

    let last = performance.now();
    // Runs before the behavior's own per-frame code (it wrapped morph.update first), which writes あ from setMouthOpen
    const morph = model.morph;
    const inner = morph.update.bind(morph);
    morph.update = (): void => {
        const now = performance.now();
        const dt = Math.min(0.1, (now - last) / 1000);
        last = now;
        player.tick(dt);
        const w = foldMissing(player.mouth(), has);
        behavior.setMouthOpen(w.a);
        for (const k of MOUTH_SHAPES) {
            const name = found[k];
            if (k === "a" || !name) continue;
            // only touch a morph while we use it, so an idle VMD can still animate it otherwise
            if (w[k] !== 0 || state.weights[k] !== 0) morph.setMorphWeight(name, w[k]);
        }
        state.weights = w;
        inner();
    };
    return state;
}
