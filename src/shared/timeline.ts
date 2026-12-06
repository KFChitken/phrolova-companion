// The workshop's motions: a few poses on a timeline (keyframes), with a named transition curve into each one.
// Saved as an MMD .vmd file plus a .json sidecar that keeps the timeline itself (and names MMD cannot store).

import { curveOf, DEFAULT_EASE, type Ease, easeAt, isEase } from "./curves.ts";
import { cleanPose, type PoseData, type Quat, type Vec3 } from "./pose.ts";
import type { VmdBoneKey, VmdIkKey, VmdMorphKey, VmdMotion } from "./vmd.ts";

/** MMD runs at 30 frames per second */
export const FPS = 30;

export interface PoseKey {
    frame: number;
    pose: PoseData;
    /** How the transition from the previous keyframe into this one moves */
    ease: Ease;
}

export interface TimelineData {
    keys: PoseKey[];
    /** Plays round and round; the end goes back to the first keyframe smoothly */
    loop: boolean;
    /** Playback speed, 0.25..2 */
    speed: number;
}

export const SPEEDS = [0.25, 0.5, 1, 1.5, 2];

export const emptyTimeline = (): TimelineData => ({ keys: [], loop: true, speed: 1 });

export function sortKeys(keys: PoseKey[]): PoseKey[] {
    return [...keys].sort((a, b) => a.frame - b.frame);
}

/**
 * Where a looping motion returns to its first pose: one more transition after the last keyframe, as long as the
 * first one (or one second when there is no first transition). Without loop, the motion ends at the last keyframe.
 */
export function endFrame(t: TimelineData): number {
    const keys = sortKeys(t.keys);
    if (keys.length === 0) return 0;
    const last = keys[keys.length - 1]!.frame;
    if (!t.loop || keys.length < 2) return last;
    const firstGap = keys[1]!.frame - keys[0]!.frame;
    return last + Math.max(1, firstGap || FPS);
}

export function normalizeTimeline(raw: unknown): TimelineData {
    const r = (raw && typeof raw === "object" ? raw : {}) as Partial<Record<keyof TimelineData, unknown>>;
    const keys: PoseKey[] = [];
    const seen = new Set<number>();
    if (Array.isArray(r.keys)) {
        for (const k of r.keys as Partial<Record<keyof PoseKey, unknown>>[]) {
            const frame = Math.round(Number(k?.frame));
            if (!Number.isFinite(frame) || frame < 0 || frame > 30 * 60 * 30 || seen.has(frame)) continue;
            seen.add(frame);
            keys.push({ frame, pose: cleanPose(k.pose), ease: isEase(k.ease) ? k.ease : DEFAULT_EASE });
        }
    }
    const speed = Number(r.speed);
    return {
        keys: sortKeys(keys),
        loop: r.loop !== false,
        speed: Number.isFinite(speed) ? Math.min(2, Math.max(0.25, speed)) : 1
    };
}

const REST: Quat = [0, 0, 0, 1];
const ZERO: Vec3 = [0, 0, 0];

/**
 * The timeline as MMD keyframes. Every bone and morph that any keyframe moves gets a value at every keyframe (at rest
 * where that keyframe leaves it alone), so each pose is exactly what was saved. A looping timeline gets the first pose
 * again at `endFrame`.
 */
export function timelineToMotion(t: TimelineData, modelName: string): VmdMotion {
    const keys = sortKeys(t.keys);
    const frames = keys.map((k) => ({ frame: k.frame, pose: k.pose, ease: k.ease }));
    if (t.loop && keys.length >= 2) {
        frames.push({ frame: endFrame(t), pose: keys[0]!.pose, ease: DEFAULT_EASE });
    }
    const boneNames = new Set<string>();
    const morphNames = new Set<string>();
    const ikNames = new Set<string>();
    for (const f of frames) {
        for (const n of Object.keys(f.pose.bones)) boneNames.add(n);
        for (const n of Object.keys(f.pose.morphs)) morphNames.add(n);
        for (const n of f.pose.ikOff ?? []) ikNames.add(n);
    }
    const bones: VmdBoneKey[] = [];
    const morphs: VmdMorphKey[] = [];
    const ik: VmdIkKey[] = [];
    for (const f of frames) {
        const curve = curveOf(f.ease);
        for (const name of boneNames) {
            const b = f.pose.bones[name];
            bones.push({ name, frame: f.frame, t: b?.t ? [...b.t] : [...ZERO], r: b ? [...b.r] : [...REST], curve });
        }
        for (const name of morphNames) morphs.push({ name, frame: f.frame, weight: f.pose.morphs[name] ?? 0 });
        if (ikNames.size) {
            const off = new Set(f.pose.ikOff ?? []);
            ik.push({ frame: f.frame, states: [...ikNames].map((name) => ({ name, on: !off.has(name) })) });
        }
    }
    return { modelName, bones, morphs, ik };
}

/** Shortest-path spherical blend between two rotations (what MMD and babylon-mmd do between keyframes) */
export function slerp(a: Quat, b: Quat, t: number): Quat {
    let [bx, by, bz, bw] = b;
    let dot = a[0] * bx + a[1] * by + a[2] * bz + a[3] * bw;
    if (dot < 0) {
        dot = -dot;
        bx = -bx;
        by = -by;
        bz = -bz;
        bw = -bw;
    }
    let s0: number;
    let s1: number;
    if (dot > 0.9999) {
        s0 = 1 - t;
        s1 = t;
    } else {
        const angle = Math.acos(dot);
        const sin = Math.sin(angle);
        s0 = Math.sin((1 - t) * angle) / sin;
        s1 = Math.sin(t * angle) / sin;
    }
    const q: Quat = [s0 * a[0] + s1 * bx, s0 * a[1] + s1 * by, s0 * a[2] + s1 * bz, s0 * a[3] + s1 * bw];
    const len = Math.hypot(...q);
    return [q[0] / len, q[1] / len, q[2] / len, q[3] / len];
}

/**
 * The pose at a frame, the way playback shows it: bones follow each transition's curve (rotations blend along the
 * shortest path), expressions blend evenly, "脚钉住" switches at the keyframe. A looping timeline wraps around.
 */
export function poseAt(t: TimelineData, frame: number): PoseData {
    const keys = sortKeys(t.keys);
    if (keys.length === 0) return { bones: {}, morphs: {} };
    const frames = keys.map((k) => ({ frame: k.frame, pose: k.pose, ease: k.ease }));
    const end = endFrame(t);
    if (t.loop && keys.length >= 2) {
        frames.push({ frame: end, pose: keys[0]!.pose, ease: DEFAULT_EASE });
        const start = keys[0]!.frame;
        if (frame > end) frame = start + ((frame - start) % (end - start));
    }
    if (frame <= frames[0]!.frame) return cleanPose(frames[0]!.pose);
    const lastFrame = frames[frames.length - 1]!;
    if (frame >= lastFrame.frame) return cleanPose(lastFrame.pose);
    let i = 0;
    while (frames[i + 1]!.frame <= frame) i++;
    const a = frames[i]!;
    const b = frames[i + 1]!;
    const linear = (frame - a.frame) / (b.frame - a.frame);
    const eased = easeAt(curveOf(b.ease), linear);
    const out: PoseData = { bones: {}, morphs: {} };
    for (const name of new Set([...Object.keys(a.pose.bones), ...Object.keys(b.pose.bones)])) {
        const pa = a.pose.bones[name];
        const pb = b.pose.bones[name];
        const ta = pa?.t ?? ZERO;
        const tb = pb?.t ?? ZERO;
        const r = slerp(pa?.r ?? REST, pb?.r ?? REST, eased);
        const tt: Vec3 = [ta[0] + (tb[0] - ta[0]) * eased, ta[1] + (tb[1] - ta[1]) * eased, ta[2] + (tb[2] - ta[2]) * eased];
        out.bones[name] = pa?.t || pb?.t ? { r, t: tt } : { r };
    }
    for (const name of new Set([...Object.keys(a.pose.morphs), ...Object.keys(b.pose.morphs)])) {
        const wa = a.pose.morphs[name] ?? 0;
        const wb = b.pose.morphs[name] ?? 0;
        out.morphs[name] = wa + (wb - wa) * linear;
    }
    if (a.pose.ikOff?.length) out.ikOff = [...a.pose.ikOff];
    return cleanPose(out);
}
