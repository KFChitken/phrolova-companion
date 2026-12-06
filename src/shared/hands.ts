// Hand shapes (手型) in the workshop: how far each finger curls, and the bones of each finger.
// Fingers are too small to drag, so they are set with these buttons and one slider per finger.
import type { Side } from "./bones.ts";
import { nameKey } from "./poseMap.ts";

export type Finger = "親指" | "人指" | "中指" | "薬指" | "小指";
export const FINGERS: Finger[] = ["親指", "人指", "中指", "薬指", "小指"];
export const FINGER_LABEL: Record<Finger, string> = { 親指: "拇指", 人指: "食指", 中指: "中指", 薬指: "无名指", 小指: "小指" };

/** Degrees each joint turns at full curl (thumb: joints 0, 1, 2; other fingers: 1, 2, 3) */
export const CURL_DEGREES: Record<"thumb" | "finger", [number, number, number]> = {
    thumb: [25, 35, 45],
    finger: [70, 95, 70]
};

export const HAND_SHAPES: { id: string; label: string; curl: Record<Finger, number> }[] = [
    { id: "relaxed", label: "放松", curl: { 親指: 0.2, 人指: 0.22, 中指: 0.28, 薬指: 0.34, 小指: 0.4 } },
    { id: "fist", label: "握拳", curl: { 親指: 0.8, 人指: 1, 中指: 1, 薬指: 1, 小指: 1 } },
    { id: "open", label: "张开", curl: { 親指: 0, 人指: 0, 中指: 0, 薬指: 0, 小指: 0 } },
    { id: "v", label: "比 V", curl: { 親指: 0.85, 人指: 0, 中指: 0, 薬指: 1, 小指: 1 } },
    { id: "point", label: "指向", curl: { 親指: 0.75, 人指: 0, 中指: 1, 薬指: 1, 小指: 1 } }
];

/** The model's bones of one finger, base to tip (two or three; any missing joint is skipped) */
export function fingerBones(names: readonly string[], side: Side, finger: Finger): string[] {
    const keys = new Map(names.map((n) => [nameKey(n), n]));
    const joints = finger === "親指" ? ["0", "1", "2"] : ["1", "2", "3"];
    return joints.map((j) => keys.get(nameKey(side + finger + j))).filter((n): n is string => !!n);
}

/** Degrees for each joint of a finger at this curl (0 = straight, 1 = fully bent) */
export function curlAngles(finger: Finger, curl: number, joints: number): number[] {
    const table = CURL_DEGREES[finger === "親指" ? "thumb" : "finger"];
    // a finger with only two joints uses the last two
    const used = joints >= 3 ? table : table.slice(3 - joints);
    return used.map((d) => d * Math.max(0, Math.min(1, curl)));
}
