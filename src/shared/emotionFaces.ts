// Her face for each emotion in her replies: which facial morphs, how strongly, and where her eyes go meanwhile.
// Morph names are the standard MMD ones (her official model has them all); other models name them differently, so
// each entry lists alternatives and a morph a model lacks is skipped. Many models (hers too) split the mouth corners
// and brows into a left and a right morph: a name the model lacks whole is used as its 左 + 右 pair.
// (The workshop's 表情 shortcuts are a separate list, in faces.ts.)
// Of the drawn marks her model has (blush, tears, sweat, ？, ……, anger mark, star eyes), Breeze wants only the blush
// and the tears for now (2026-12-11). On her original model a morph moves them into place, so they show only at full
// weight (and 涙 stays under her skin); her fixed models (「_表情修正」) fade them in by weight instead, where 照れ is
// a soft blush and 照れ2 a deeper one with pink lines; on her original 照れ / 照れ2 are red line drawings he doesn't
// want, and FaceRed is the soft blush. On her own model the brows sit under her fringe, so a face has to show in her
// eyes and mouth too.
// .ts extensions: the Node test runner loads these files directly
import type { Emotion } from "./chat.ts";
import type { MoodView } from "./life.ts";

export interface FaceMorph {
    /** Alternative names: the first the model has is used (or its 左 / 右 pair) */
    names: string[];
    weight: number;
    /**
     * A drawn mark that has to show: on a model that slides its marks into place (her original one) it is used at
     * full weight, the only weight at which it shows; a model that fades them in (a material morph) uses `weight`
     */
    mark?: boolean;
}

export interface Face {
    morphs: FaceMorph[];
    /** Where her eyes go meanwhile (radians, on top of following you): yaw + = her right, pitch + = down */
    glance?: { yaw: number; pitch: number };
}

// names used more than once
const SMILE_BROWS = ["にこり", "微笑", "smile"];
const SMILE_EYES = ["笑い目", "笑眼", "eye_smile"];
const LAUGH_EYES = ["笑い", "笑い目", "笑眼"];
const CORNERS_UP = ["口角上げ", "嘴角上扬", "mouth_smile"];
const CORNERS_DOWN = ["口角下げ", "嘴角下垂", "∧"];
const BLUSH = ["照れ", "頬染め", "FaceRed", "脸红", "blush"];
const TROUBLED = ["困る", "为难", "悲しい", "伤心", "sad"];
const ANGRY_BROWS = ["怒り", "生气", "angry"];
const HALF_EYES = ["じと目", "ジト目", "半眼"];
const SAD_EYES = ["悲しい目", "なごみ", "和み"];

/**
 * 微笑 is the smile from her walking up to you (shared/approach.ts HAPPY_FACE in that branch): happy brows, eyes a
 * little narrowed, both mouth corners up and a faint blush. Keep the two the same.
 */
export const EMOTION_FACES: Record<Emotion, Face> = {
    平静: { morphs: [] },
    微笑: {
        morphs: [
            { names: SMILE_BROWS, weight: 0.65 },
            { names: SMILE_EYES, weight: 0.35 },
            { names: CORNERS_UP, weight: 0.3 },
            { names: BLUSH, weight: 0.25 }
        ]
    },
    轻笑: {
        morphs: [
            { names: SMILE_BROWS, weight: 0.85 },
            { names: LAUGH_EYES, weight: 0.55 },
            { names: CORNERS_UP, weight: 0.5 },
            { names: ["あ２", "ワ"], weight: 0.12 },
            { names: BLUSH, weight: 0.2 }
        ]
    },
    // the smile's fullest from her walking up to you (approach.ts SCENES.smile, Breeze 2026-12-11): eyes shut into
    // an upward curve, no eye showing. 笑い alone (with 笑い目 too, her lids cross); blinking stops meanwhile
    眯眼笑: {
        morphs: [
            { names: SMILE_BROWS, weight: 0.65 },
            { names: ["笑い", "笑眼"], weight: 1 },
            { names: CORNERS_UP, weight: 0.55 },
            { names: BLUSH, weight: 0.25 }
        ]
    },
    // eyes narrowed, blushing, mouth corners up
    羞笑: {
        morphs: [
            { names: SMILE_EYES, weight: 0.9 },
            { names: BLUSH, weight: 0.7, mark: true },
            { names: CORNERS_UP, weight: 0.55 },
            { names: SMILE_BROWS, weight: 0.45 },
            { names: TROUBLED, weight: 0.15 }
        ],
        glance: { yaw: 0, pitch: 0.06 }
    },
    害羞: {
        morphs: [
            { names: BLUSH, weight: 0.55, mark: true },
            { names: SMILE_BROWS, weight: 0.3 },
            { names: TROUBLED, weight: 0.25 },
            { names: CORNERS_UP, weight: 0.12 }
        ],
        glance: { yaw: 0, pitch: 0.08 }
    },
    // redder than shy, and she looks away
    脸红: {
        morphs: [
            { names: BLUSH, weight: 0.8, mark: true },
            { names: ["照れ2", "FaceRed"], weight: 1 },
            { names: TROUBLED, weight: 0.45 },
            { names: ["ん", "∧"], weight: 0.3 }
        ],
        glance: { yaw: -0.32, pitch: 0.1 }
    },
    // looking forward to something: brows up, eyes open, a small smile, a sparkle in her eyes
    期待: {
        morphs: [
            { names: ["上", "眉上", "brow_up"], weight: 0.45 },
            { names: ["びっくり", "驚き"], weight: 0.25 },
            { names: CORNERS_UP, weight: 0.45 },
            { names: SMILE_BROWS, weight: 0.25 }
        ]
    },
    // a little smug: one mouth corner up, eyes half closed
    得意: {
        morphs: [
            { names: ["口角上げ左", "にやり", "口角上げ"], weight: 0.6 },
            { names: HALF_EYES, weight: 0.3 },
            { names: SMILE_BROWS, weight: 0.35 },
            { names: ["上左"], weight: 0.25 }
        ]
    },
    // eyes wide, brows up, the mouth a little open
    惊讶: {
        morphs: [
            { names: ["びっくり", "驚き", "惊讶", "瞳小"], weight: 0.6 },
            { names: ["上", "眉上", "brow_up"], weight: 0.55 },
            { names: ["あ２", "お２", "ワ"], weight: 0.25 }
        ]
    },
    疑惑: {
        morphs: [
            { names: ["上右"], weight: 0.5 },
            { names: ["困る左"], weight: 0.35 },
            { names: ["ん", "∧"], weight: 0.2 }
        ],
        glance: { yaw: 0.08, pitch: -0.04 }
    },
    // eyes up and aside, lips pressed
    思考: {
        morphs: [
            { names: ["真面目", "认真", "serious", "平行"], weight: 0.35 },
            { names: TROUBLED, weight: 0.15 },
            { names: ["ん", "∧"], weight: 0.25 }
        ],
        glance: { yaw: 0.22, pitch: -0.14 }
    },
    // troubled, a forced little smile, eyes aside
    尴尬: {
        morphs: [
            { names: TROUBLED, weight: 0.55 },
            { names: CORNERS_UP, weight: 0.2 }
        ],
        glance: { yaw: -0.18, pitch: 0.04 }
    },
    // flat, half-closed eyes rolled aside
    无语: {
        morphs: [
            { names: HALF_EYES, weight: 0.75 },
            { names: ["平行", "真面目"], weight: 0.4 },
            { names: ["ん", "∧"], weight: 0.25 }
        ],
        // her brows hide under her fringe: the eyes rolling aside say it
        glance: { yaw: 0.2, pitch: -0.05 }
    },
    皱眉: {
        morphs: [
            { names: ANGRY_BROWS, weight: 0.6 },
            { names: ["キリッ", "真面目"], weight: 0.5 },
            { names: HALF_EYES, weight: 0.35 },
            { names: ["下", "眉下"], weight: 0.3 },
            { names: TROUBLED, weight: 0.2 },
            { names: ["∧", "ん"], weight: 0.35 }
        ]
    },
    不悦: {
        morphs: [
            { names: HALF_EYES, weight: 0.6 },
            { names: ANGRY_BROWS, weight: 0.35 },
            { names: CORNERS_DOWN, weight: 0.5 }
        ],
        glance: { yaw: 0.12, pitch: 0 }
    },
    // really cross
    生气: {
        morphs: [
            { names: ANGRY_BROWS, weight: 0.85 },
            { names: ["キリッ"], weight: 0.4 },
            { names: ["瞳小"], weight: 0.25 },
            { names: CORNERS_DOWN, weight: 0.45 }
        ]
    },
    哀伤: {
        morphs: [
            { names: TROUBLED, weight: 0.7 },
            { names: CORNERS_DOWN, weight: 0.4 },
            { names: SAD_EYES, weight: 0.7 }
        ],
        glance: { yaw: 0, pitch: 0.12 }
    },
    落泪: {
        morphs: [
            { names: ["涙", "泪", "眼泪", "tears"], weight: 1, mark: true },
            { names: TROUBLED, weight: 0.75 },
            { names: SAD_EYES, weight: 0.45 },
            { names: CORNERS_DOWN, weight: 0.4 }
        ],
        glance: { yaw: 0, pitch: 0.1 }
    }
};

/** One line for each emotion (the prompt and the settings explain them with it) */
export const EMOTION_NOTES: Partial<Record<Emotion, string>> = {
    眯眼笑: "笑得眼睛眯成一条弯线，真的很开心的时候",
    羞笑: "眯着眼、脸红地笑",
    脸红: "脸很红，眼睛看向别处",
    期待: "盼着什么",
    得意: "小得意，一边嘴角翘起",
    疑惑: "没明白、有点疑问",
    尴尬: "有点窘、勉强笑一下",
    无语: "半眯着眼，懒得说",
    皱眉: "皱着眉",
    生气: "真被惹恼了",
    落泪: "掉眼泪，真的难过或感动时才用"
};

/** Her eyes shut in a smile (笑い): blinking on top of it pushes her lids through each other, so it waits */
export const SMILE_SHUT = ["笑い", "笑眼"];

/**
 * The morphs a model has for one entry: the first name it has, whole or as a 左 + 右 pair (口角上げ → 口角上げ左 +
 * 口角上げ右). Empty when it has none.
 */
export function resolveMorph(names: readonly string[], has: (name: string) => boolean): string[] {
    for (const n of names) {
        if (has(n)) return [n];
        if (has(n + "左") && has(n + "右")) return [n + "左", n + "右"];
        if (has("左" + n) && has("右" + n)) return ["左" + n, "右" + n];
    }
    return [];
}

/**
 * A face as morph name → weight on a model (the first entry for a morph wins). `fades`: the model fades its drawn
 * marks in by weight (her fixed models, where 照れ is a material morph); her original slides them in from inside her
 * head, so a mark there is used at full weight.
 */
export function faceWeights(
    face: Face,
    has: (name: string) => boolean,
    skip: (name: string) => boolean = () => false,
    fades = false
): Map<string, number> {
    const out = new Map<string, number>();
    // her original model: 照れ / 照れ2 are red line drawings, FaceRed is the soft blush (the only one Breeze wants)
    const lines = !fades && has("FaceRed");
    const usable = lines ? (n: string) => n !== "照れ" && n !== "照れ2" && has(n) : has;
    for (const m of face.morphs) {
        const weight = m.mark && !fades ? 1 : m.weight;
        for (const name of resolveMorph(m.names, usable)) if (!skip(name) && !out.has(name)) out.set(name, weight);
    }
    return out;
}

/** cold = put out / angry, low = down, warm = pleased (MoodView["tone"]) */
const COLD: Emotion[] = ["不悦", "生气", "皱眉", "无语"];
const LOW: Emotion[] = ["哀伤", "落泪"];
const WARM: Emotion[] = ["微笑", "轻笑", "眯眼笑", "羞笑", "害羞", "脸红", "期待", "得意"];

/** How a mood feels from the face she set it with */
export function toneOfFace(face: Emotion | null): MoodView["tone"] {
    if (face && COLD.includes(face)) return "cold";
    if (face && LOW.includes(face)) return "low";
    if (face && WARM.includes(face)) return "warm";
    return "calm";
}

/** Faces she can keep while resting in a mood (a tear or a laugh is not held for minutes) */
const RESTING_FACES: Record<MoodView["tone"], { faces: Emotion[]; otherwise: Emotion }> = {
    cold: { faces: ["不悦", "皱眉", "无语", "生气"], otherwise: "不悦" },
    low: { faces: ["哀伤"], otherwise: "哀伤" },
    warm: { faces: ["微笑", "羞笑", "得意", "期待"], otherwise: "微笑" },
    calm: { faces: [], otherwise: "平静" }
};

/**
 * Her face while she rests (not talking): the mood she clearly shows (strength 2 or more), with the face she set it
 * with when that one can be held, else the plain face of its kind; 平静 without a mood
 */
export function restingFace(mood: Pick<MoodView, "strength" | "tone" | "face"> | null): Emotion {
    if (!mood || mood.strength < 2 || mood.tone === "calm") return "平静";
    const r = RESTING_FACES[mood.tone];
    return mood.face && r.faces.includes(mood.face) ? mood.face : r.otherwise;
}
