// Expression shortcuts in the workshop's 表情 tab: each sets a few morphs, by the names models commonly use.
// Models name morphs differently; what a model lacks is skipped and listed.
import { nameKey } from "./poseMap.ts";

/** One morph of a shortcut: the first name the model has is used */
interface FaceMorph {
    names: string[];
    weight: number;
}

export interface FacePreset {
    id: string;
    label: string;
    morphs: FaceMorph[];
}

export const FACE_PRESETS: FacePreset[] = [
    {
        id: "smile",
        label: "微笑",
        morphs: [
            { names: ["にこり", "微笑", "smile"], weight: 0.7 },
            { names: ["笑い", "笑眼"], weight: 0.35 },
            { names: ["口角上げ左", "口角上げ"], weight: 0.45 },
            { names: ["口角上げ右", "口角上げ"], weight: 0.45 }
        ]
    },
    {
        id: "angry",
        label: "生气",
        morphs: [
            { names: ["怒り", "生气", "angry"], weight: 0.8 },
            { names: ["じと目", "ジト目", "半目", "半眼"], weight: 0.3 },
            { names: ["口角下げ", "∧", "嘴角下垂"], weight: 0.5 }
        ]
    },
    {
        id: "shy",
        label: "害羞",
        morphs: [
            { names: ["照れ", "頬染め", "脸红", "blush"], weight: 0.9 },
            { names: ["にこり", "微笑", "smile"], weight: 0.35 },
            { names: ["困る", "为难"], weight: 0.35 }
        ]
    },
    {
        id: "surprised",
        label: "惊讶",
        morphs: [
            { names: ["びっくり", "驚き", "惊讶", "惊", "surprised"], weight: 0.8 },
            { names: ["上", "眉上", "brow_up"], weight: 0.6 },
            { names: ["あ", "a"], weight: 0.35 }
        ]
    },
    { id: "closed", label: "闭眼", morphs: [{ names: ["まばたき", "眨眼", "blink", "闭眼"], weight: 1 }] },
    { id: "half", label: "半眯眼", morphs: [{ names: ["じと目", "ジト目", "半目", "半眼", "まばたき"], weight: 0.45 }] }
];

/**
 * What a shortcut sets on a model with these morphs, and the morphs it wanted but the model lacks (each listed by
 * its first name). Names match ignoring full / half width.
 */
export function resolvePreset(preset: FacePreset, morphNames: readonly string[]): { set: Record<string, number>; missing: string[] } {
    const byKey = new Map<string, string>();
    for (const n of morphNames) if (!byKey.has(nameKey(n))) byKey.set(nameKey(n), n);
    const set: Record<string, number> = {};
    const missing: string[] = [];
    for (const m of preset.morphs) {
        const found = m.names.map((n) => byKey.get(nameKey(n))).find((n): n is string => !!n);
        if (found) set[found] = Math.max(set[found] ?? 0, m.weight);
        else if (!missing.includes(m.names[0]!)) missing.push(m.names[0]!);
    }
    return { set, missing };
}

/** The 表情 tab's groups, by the morph's panel in the PMX file (0 = system, shown with 其他) */
export const FACE_GROUPS: { category: number; label: string }[] = [
    { category: 1, label: "眉" },
    { category: 2, label: "眼" },
    { category: 3, label: "口" },
    { category: 4, label: "其他" }
];
