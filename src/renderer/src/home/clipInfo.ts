// What a motion file does with her body, read from its keyframes: where the hips are at the start and the end
// (sitting down moves them back onto the seat), how low they go (how high the seat was), and how fast a walk
// walks (the foot on the ground slides back at that speed in an in-place walk), and her pose at one frame.
import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { MmdAnimation } from "babylon-mmd/esm/Loader/Animation/mmdAnimation";

import type { Vec3 } from "../../../shared/home";

const track = (anim: MmdAnimation, ...names: string[]) => anim.movableBoneTracks.find((t) => names.includes(t.name)) ?? null;

/** センター's offset at the first or the last keyframe (zero when the motion does not move it) */
export function centreAt(anim: MmdAnimation, which: "first" | "last"): Vec3 {
    const t = track(anim, "センター", "center");
    if (!t || !t.frameNumbers.length) return [0, 0, 0];
    const i = which === "first" ? 0 : t.frameNumbers.length - 1;
    return [t.positions[i * 3]!, t.positions[i * 3 + 1]!, t.positions[i * 3 + 2]!];
}

/** The lowest the hips go (センター's y offset; 0 when it is not moved) */
export function lowestCentre(anim: MmdAnimation): number {
    const t = track(anim, "センター", "center");
    if (!t || !t.frameNumbers.length) return 0;
    let low = Infinity;
    for (let i = 0; i < t.frameNumbers.length; i++) low = Math.min(low, t.positions[i * 3 + 1]!);
    return low;
}

/** Units per second an in-place walk walks at normal speed (null when it cannot tell) */
export function walkSpeed(anim: MmdAnimation): number | null {
    const speeds: number[] = [];
    for (const name of ["左足ＩＫ", "右足ＩＫ"]) {
        const t = track(anim, name);
        if (!t || t.frameNumbers.length < 4) continue;
        const n = t.frameNumbers.length;
        let lo = Infinity;
        let hi = -Infinity;
        for (let i = 0; i < n; i++) {
            lo = Math.min(lo, t.positions[i * 3 + 1]!);
            hi = Math.max(hi, t.positions[i * 3 + 1]!);
        }
        const ground = lo + (hi - lo) * 0.2;
        for (let i = 1; i < n; i++) {
            if (t.positions[i * 3 + 1]! > ground || t.positions[(i - 1) * 3 + 1]! > ground) continue;
            const df = t.frameNumbers[i]! - t.frameNumbers[i - 1]!;
            if (df <= 0) continue;
            const dz = t.positions[i * 3 + 2]! - t.positions[(i - 1) * 3 + 2]!;
            const dx = t.positions[i * 3]! - t.positions[(i - 1) * 3]!;
            speeds.push((Math.hypot(dx, dz) / df) * 30);
        }
    }
    if (speeds.length < 3) return null;
    speeds.sort((a, b) => a - b);
    const median = speeds[Math.floor(speeds.length / 2)]!;
    return median > 1 ? median : null;
}

/** The motion's last keyframe */
export function lastFrame(anim: MmdAnimation): number {
    let last = 0;
    for (const t of [...anim.boneTracks, ...anim.movableBoneTracks]) if (t.frameNumbers.length) last = Math.max(last, t.frameNumbers[t.frameNumbers.length - 1]!);
    return last;
}

/** A bone of her skeleton in its rest pose: model-space position, parent index (-1 for none) */
export interface RestBone {
    name: string;
    parent: number;
    rest: Vec3;
}

/**
 * Her bones at one frame of a motion, without playing it: world matrices in model space, worked out from the rest
 * pose and the keyframes (linear between keys; no IK, which only the legs use).
 */
export function poseAt(bones: RestBone[], anim: MmdAnimation, frame: number): Map<string, Matrix> {
    const rot = new Map<string, Quaternion>();
    const move = new Map<string, Vector3>();
    const at = (frames: Uint32Array): [number, number, number] => {
        let i = 0;
        while (i + 1 < frames.length && frames[i + 1]! <= frame) i++;
        const j = Math.min(frames.length - 1, i + 1);
        const span = frames[j]! - frames[i]!;
        return [i, j, span > 0 ? Math.max(0, Math.min(1, (frame - frames[i]!) / span)) : 0];
    };
    const quat = (r: Float32Array, k: number): Quaternion => new Quaternion(r[k * 4]!, r[k * 4 + 1]!, r[k * 4 + 2]!, r[k * 4 + 3]!);
    for (const t of [...anim.boneTracks, ...anim.movableBoneTracks]) {
        if (!t.frameNumbers.length) continue;
        const [i, j, f] = at(t.frameNumbers);
        rot.set(t.name, Quaternion.Slerp(quat(t.rotations, i), quat(t.rotations, j), f));
    }
    for (const t of anim.movableBoneTracks) {
        if (!t.frameNumbers.length) continue;
        const [i, j, f] = at(t.frameNumbers);
        const p = (k: number): Vector3 => new Vector3(t.positions[k * 3]!, t.positions[k * 3 + 1]!, t.positions[k * 3 + 2]!);
        move.set(t.name, Vector3.Lerp(p(i), p(j), f));
    }
    const out = new Map<string, Matrix>();
    const done: (Matrix | undefined)[] = [];
    const world = (i: number, depth = 0): Matrix => {
        const cached = done[i];
        if (cached) return cached;
        const b = bones[i]!;
        const parent = b.parent >= 0 && b.parent < bones.length && depth < 512 ? bones[b.parent]! : null;
        const local = new Vector3(b.rest[0], b.rest[1], b.rest[2]);
        if (parent) local.subtractInPlace(new Vector3(parent.rest[0], parent.rest[1], parent.rest[2]));
        const m = move.get(b.name);
        if (m) local.addInPlace(m);
        // row vectors, as Babylon's bones: world = local × parent's world
        const mat = Matrix.Compose(Vector3.One(), rot.get(b.name) ?? Quaternion.Identity(), local);
        const w = parent ? mat.multiply(world(b.parent, depth + 1)) : mat;
        done[i] = w;
        return w;
    };
    for (let i = 0; i < bones.length; i++) out.set(bones[i]!.name, world(i));
    return out;
}
