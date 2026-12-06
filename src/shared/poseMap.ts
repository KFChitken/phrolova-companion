// Putting a pose made on one model onto another: bones and morphs are matched by name.
// Beyond exact names: full-width / half-width spellings are treated alike (ｳｨﾝｸ２右 = ウィンク２右), and a morph that
// one model has as a single both-sides morph and the other as a left / right pair (口角上げ ↔ 口角上げ左 + 口角上げ右)
// is split or merged.

import { type PoseData } from "./pose.ts";

/** Spelling-insensitive key: NFKC folds half-width katakana and full-width digits / letters */
export const nameKey = (name: string): string => name.normalize("NFKC").trim();

const SIDES = ["左", "右"] as const;

export interface NameMatch {
    /** source name → the target names it drives */
    to: Map<string, string[]>;
    /** source names with no counterpart */
    missing: string[];
}

export function matchNames(source: readonly string[], target: readonly string[]): NameMatch {
    const exact = new Set(target);
    const byKey = new Map<string, string>();
    for (const t of target) if (!byKey.has(nameKey(t))) byKey.set(nameKey(t), t);
    const to = new Map<string, string[]>();
    const missing: string[] = [];
    for (const s of source) {
        if (exact.has(s)) {
            to.set(s, [s]);
            continue;
        }
        const key = nameKey(s);
        const same = byKey.get(key);
        if (same) {
            to.set(s, [same]);
            continue;
        }
        // one both-sides morph → the left / right pair
        const pair = SIDES.map((side) => byKey.get(key + side));
        if (pair[0] && pair[1]) {
            to.set(s, [pair[0], pair[1]]);
            continue;
        }
        // one side of a pair → the both-sides morph
        const side = SIDES.find((x) => key.endsWith(x));
        const base = side ? byKey.get(key.slice(0, -1)) : undefined;
        if (base) {
            to.set(s, [base]);
            continue;
        }
        missing.push(s);
    }
    return { to, missing };
}

/**
 * The pose put onto a model with these bones and morphs. Bones are matched exactly or by spelling only (a left / right
 * split makes no sense for bones); morphs that merge take the average of the two sides.
 */
export function retargetPose(
    pose: PoseData,
    bones: readonly string[],
    morphs: readonly string[]
): { pose: PoseData; missingBones: string[]; missingMorphs: string[] } {
    const out: PoseData = { bones: {}, morphs: {} };
    const boneSet = new Set(bones);
    const boneKeys = new Map(bones.map((b) => [nameKey(b), b]));
    const missingBones: string[] = [];
    for (const [name, b] of Object.entries(pose.bones)) {
        const target = boneSet.has(name) ? name : boneKeys.get(nameKey(name));
        if (target) out.bones[target] = { r: [...b.r], ...(b.t ? { t: [...b.t] } : {}) };
        else missingBones.push(name);
    }
    const m = matchNames(Object.keys(pose.morphs), morphs);
    const sums = new Map<string, { sum: number; n: number }>();
    for (const [name, w] of Object.entries(pose.morphs)) {
        for (const t of m.to.get(name) ?? []) {
            const s = sums.get(t) ?? { sum: 0, n: 0 };
            s.sum += w;
            s.n += 1;
            sums.set(t, s);
        }
    }
    for (const [t, s] of sums) if (s.sum !== 0) out.morphs[t] = s.sum / s.n;
    if (pose.ikOff?.length) {
        const off = pose.ikOff.map((n) => (boneSet.has(n) ? n : boneKeys.get(nameKey(n)))).filter((n): n is string => !!n);
        if (off.length) out.ikOff = off;
    }
    return { pose: out, missingBones, missingMorphs: m.missing };
}
