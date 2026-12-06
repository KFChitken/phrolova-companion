// Poses and motions as files: MMD's .vpd / .vmd (so MMD and Blender can open them too) plus the workshop's own .json
// beside them for what MMD's files cannot hold (names Shift_JIS has no characters for, like 惊; the timeline itself).
import type { Scene } from "@babylonjs/core/scene";
import { VpdReader } from "babylon-mmd/esm/Loader/Parser/vpdReader";
import { VmdLoader } from "babylon-mmd/esm/Loader/vmdLoader";
import type { MmdAnimation } from "babylon-mmd/esm/Loader/Animation/mmdAnimation";

import { cleanPose, type PoseData } from "../../../shared/pose";
import { decodeSjis } from "../../../shared/sjis";
import { normalizeTimeline, type TimelineData, timelineToMotion } from "../../../shared/timeline";
import { writeVmd } from "../../../shared/vmd";
import { writeVpd } from "../../../shared/vpd";
import type { MotionSidecar, PoseSidecar } from "../../../shared/workshop";
import { motionToAnimation } from "./animation";

const silent = { log: (): void => {}, warn: (): void => {}, error: (): void => {} };

export function poseFile(pose: PoseData, modelName: string): { data: Uint8Array; sidecar: PoseSidecar; skipped: string[] } {
    const { data, skipped } = writeVpd(pose, modelName);
    return { data, skipped, sidecar: { app: "phrolova-workshop", version: 1, kind: "pose", model: modelName, pose } };
}

export function motionFile(timeline: TimelineData, modelName: string): { data: Uint8Array; sidecar: MotionSidecar; skipped: string[] } {
    const { data, skipped } = writeVmd(timelineToMotion(timeline, modelName));
    return { data, skipped, sidecar: { app: "phrolova-workshop", version: 1, kind: "motion", model: modelName, timeline } };
}

/**
 * A .vpd as a pose. With the workshop's .json beside it, entries the .vpd lacks (names MMD cannot store) come from
 * there; if the .vpd was edited elsewhere afterwards, only its own entries count.
 */
export function readPose(data: Uint8Array, sidecar: Record<string, unknown> | null): PoseData {
    let text = decodeSjis(data);
    if (!text.includes("Vocaloid Pose Data")) text = new TextDecoder().decode(data);
    const vpd = VpdReader.Parse(text, silent);
    const pose: PoseData = { bones: {}, morphs: {} };
    for (const [name, b] of Object.entries(vpd.bones)) {
        pose.bones[name] = { r: [b.rotation[0], b.rotation[1], b.rotation[2], b.rotation[3]], ...(b.position ? { t: [b.position[0], b.position[1], b.position[2]] } : {}) };
    }
    for (const [name, w] of Object.entries(vpd.morphs)) pose.morphs[name] = w;
    if (sidecar && !sidecar["stale"] && sidecar["pose"]) {
        const extra = cleanPose(sidecar["pose"]);
        for (const [name, b] of Object.entries(extra.bones)) if (!(name in pose.bones)) pose.bones[name] = b;
        for (const [name, w] of Object.entries(extra.morphs)) if (!(name in pose.morphs)) pose.morphs[name] = w;
        if (extra.ikOff) pose.ikOff = extra.ikOff;
    }
    return cleanPose(pose);
}

/** The workshop's own timeline from a motion's .json, or null for motions made elsewhere (or edited since) */
export function sidecarTimeline(sidecar: Record<string, unknown> | null): TimelineData | null {
    if (!sidecar || sidecar["stale"] || !sidecar["timeline"]) return null;
    const t = normalizeTimeline(sidecar["timeline"]);
    return t.keys.length ? t : null;
}

/** A .vmd from anywhere, ready to play */
export async function readMotion(scene: Scene, name: string, data: Uint8Array): Promise<MmdAnimation> {
    const loader = new VmdLoader(scene);
    loader.loggingEnabled = false;
    const copy = data.slice().buffer;
    return loader.loadFromBufferAsync(name, copy);
}

/** The timeline being edited, ready to play (built straight from the keyframes: no file, nothing lost) */
export function timelineAnimation(timeline: TimelineData, name = "workshop"): MmdAnimation {
    return motionToAnimation(name, timelineToMotion(timeline, ""));
}
