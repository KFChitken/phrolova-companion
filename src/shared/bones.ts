// Standard MMD bone names: Chinese labels for the workshop, which bones get a dot on her body, and which side a
// bone is on. Real models (Phrolova, Fenny) use exactly these names for the body; anything else is shown as is.
import { nameKey } from "./poseMap.ts";

const BASE_LABELS: Record<string, string> = {
    全ての親: "全身",
    センター: "重心",
    グルーブ: "重心 2",
    腰: "腰",
    上半身: "上身",
    上半身2: "上身 2",
    上半身3: "上身 3",
    下半身: "下身",
    首: "脖子",
    頭: "头",
    両目: "双眼",
    目: "眼睛",
    肩: "肩膀",
    腕: "上臂",
    腕捩: "上臂扭转",
    ひじ: "手肘",
    手捩: "前臂扭转",
    手首: "手腕",
    ダミー: "手里的东西",
    親指: "拇指",
    人指: "食指",
    中指: "中指",
    薬指: "无名指",
    小指: "小指",
    足: "大腿",
    ひざ: "膝盖",
    足首: "脚踝",
    つま先: "脚尖",
    足ＩＫ: "脚",
    つま先ＩＫ: "脚尖（IK）",
    胸: "胸"
};
const LABELS = new Map(Object.entries(BASE_LABELS).map(([k, v]) => [nameKey(k), v]));

/** 「左手肘」「上身 2」「食指 2」…; names that are not standard come back unchanged */
export function boneLabel(name: string): string {
    const key = nameKey(name);
    const side = key.startsWith("左") ? "左" : key.startsWith("右") ? "右" : "";
    const rest = side ? key.slice(1) : key;
    const direct = LABELS.get(rest);
    if (direct) return side + direct;
    // fingers and twist bones end in a number: 人指1, 親指0, 腕捩1
    const m = /^(.*?)(\d)$/.exec(rest);
    if (m) {
        const base = LABELS.get(m[1]!);
        if (base) {
            const n = Number(m[2]);
            const index = m[1] === "親指" ? n + 1 : n;
            return `${side}${base} ${index}`;
        }
    }
    return name;
}

/** Bones that get a dot on her body (when the model has them), roughly from the middle outward */
export const MAIN_BONES = [
    "センター",
    "グルーブ",
    "腰",
    "下半身",
    "上半身",
    "上半身2",
    "上半身3",
    "首",
    "頭",
    ...["左", "右"].flatMap((s) => ["肩", "腕", "ひじ", "手首", "足", "ひざ", "足首"].map((b) => s + b))
];
const MAIN_KEYS = new Set(MAIN_BONES.map(nameKey));
export const isMainBone = (name: string): boolean => MAIN_KEYS.has(nameKey(name));

export type Side = "左" | "右";

/** Which side a bone is on ("" for the middle) */
export function sideOf(name: string): Side | "" {
    const k = nameKey(name);
    return k.startsWith("左") ? "左" : k.startsWith("右") ? "右" : "";
}

/** The model's own spelling of a standard name (exact first, then ignoring full / half width), or null */
export function findBoneName(names: readonly string[], wanted: string): string | null {
    if (names.includes(wanted)) return wanted;
    const key = nameKey(wanted);
    return names.find((n) => nameKey(n) === key) ?? null;
}

/** The handles: a hand moves the arm, a foot moves the leg's IK, the centre moves the body */
export interface HandleNames {
    hands: Record<Side, { arm: string; elbow: string; wrist: string; tip: string | null } | null>;
    feet: Record<Side, { ik: string; toeIk: string | null; leg: string | null; knee: string | null; ankle: string | null } | null>;
    center: string | null;
    neck: string | null;
    head: string | null;
    eyes: string | null;
}

export function handleNames(names: readonly string[]): HandleNames {
    const f = (n: string): string | null => findBoneName(names, n);
    const hand = (s: Side): HandleNames["hands"][Side] => {
        const arm = f(s + "腕");
        const elbow = f(s + "ひじ");
        const wrist = f(s + "手首");
        if (!arm || !elbow || !wrist) return null;
        return { arm, elbow, wrist, tip: f(s + "中指１") ?? f(s + "人指１") };
    };
    const foot = (s: Side): HandleNames["feet"][Side] => {
        const ik = f(s + "足ＩＫ");
        if (!ik) return null;
        return { ik, toeIk: f(s + "つま先ＩＫ"), leg: f(s + "足"), knee: f(s + "ひざ"), ankle: f(s + "足首") };
    };
    return {
        hands: { 左: hand("左"), 右: hand("右") },
        feet: { 左: foot("左"), 右: foot("右") },
        center: f("センター"),
        neck: f("首"),
        head: f("頭"),
        eyes: f("両目")
    };
}
