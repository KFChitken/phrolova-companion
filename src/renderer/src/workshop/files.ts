// Poses and motions as files: MMD's .vpd / .vmd (so MMD and Blender can open them too) plus the workshop's own .json
// beside them for what MMD's files cannot hold (names Shift_JIS has no characters for, like 惊; the timeline itself).
import type { Scene } from "@babylonjs/core/scene";
import { VpdReader } from "babylon-mmd/esm/Loader/Parser/vpdReader";
import { VmdLoader } from "babylon-mmd/esm/Loader/vmdLoader";
import { MmdAnimation } from "babylon-mmd/esm/Loader/Animation/mmdAnimation";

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

/**
 * What a .vmd from elsewhere holds: a motion for a character, a single pose (every key on frame 0: poses are often
 * shared like that), or only a camera / light (dances come with a separate camera file), which moves no one.
 */
export function motionContent(a: MmdAnimation): "motion" | "pose" | "camera" | "empty" {
    const forModel = a.boneTracks.length + a.movableBoneTracks.length + a.morphTracks.length > 0;
    if (!forModel) return a.cameraTrack.frameNumbers.length > 0 ? "camera" : "empty";
    return modelEndFrame(a) === 0 ? "pose" : "motion";
}

/** Only expressions (a dance's face or lip-sync file): it goes on top of a body motion */
export function faceOnly(a: MmdAnimation): boolean {
    return a.boneTracks.length + a.movableBoneTracks.length === 0 && a.morphTracks.length > 0;
}

/**
 * A body motion with the expressions of face / lip-sync files on top: theirs replace the body's own for the same
 * expression, the body's others stay.
 */
export function withFaces(name: string, body: MmdAnimation, faces: readonly MmdAnimation[]): MmdAnimation {
    const morphs = new Map(body.morphTracks.map((t) => [t.name, t]));
    for (const f of faces) for (const t of f.morphTracks) morphs.set(t.name, t);
    return new MmdAnimation(name, body.boneTracks, body.movableBoneTracks, [...morphs.values()], body.propertyTrack, body.cameraTrack);
}

/** The last frame of the parts that move a model (a camera track can be longer) */
function modelEndFrame(a: MmdAnimation): number {
    let end = 0;
    for (const t of [...a.boneTracks, ...a.movableBoneTracks, ...a.morphTracks]) {
        const n = t.frameNumbers.length;
        if (n) end = Math.max(end, t.frameNumbers[n - 1]!);
    }
    const p = a.propertyTrack.frameNumbers;
    if (p.length) end = Math.max(end, p[p.length - 1]!);
    return end;
}

/** A one-frame .vmd as a pose: each bone's turn and offset, the expressions, which IK it switches off */
export function animationPose(a: MmdAnimation): PoseData {
    const pose: PoseData = { bones: {}, morphs: {} };
    for (const t of a.boneTracks) {
        if (!t.frameNumbers.length) continue;
        const r = t.rotations;
        pose.bones[t.name] = { r: [r[0]!, r[1]!, r[2]!, r[3]!] };
    }
    for (const t of a.movableBoneTracks) {
        if (!t.frameNumbers.length) continue;
        const r = t.rotations;
        const p = t.positions;
        const offset: [number, number, number] = [p[0]!, p[1]!, p[2]!];
        pose.bones[t.name] = { r: [r[0]!, r[1]!, r[2]!, r[3]!], ...(offset.some((v) => Math.abs(v) > 1e-6) ? { t: offset } : {}) };
    }
    for (const t of a.morphTracks) {
        if (t.frameNumbers.length && t.weights[0]! !== 0) pose.morphs[t.name] = t.weights[0]!;
    }
    const p = a.propertyTrack;
    if (p.frameNumbers.length) {
        const off = p.ikBoneNames.filter((_, i) => p.getIkState(i)[0] === 0);
        if (off.length) pose.ikOff = [...off];
    }
    return cleanPose(pose);
}

/** The timeline being edited, ready to play (built straight from the keyframes: no file, nothing lost) */
export function timelineAnimation(timeline: TimelineData, name = "workshop"): MmdAnimation {
    return motionToAnimation(name, timelineToMotion(timeline, ""));
}
