// Writing MMD motion files (.vmd). Reading is left to babylon-mmd's VmdLoader.
// Layout (little-endian): 30-byte signature, 20-byte model name, then counted lists of bone keyframes (111 bytes),
// morph keyframes (23 bytes), camera, light and self-shadow keyframes (none here) and property keyframes (IK on/off).
// Names are Shift_JIS in fixed fields (bones and morphs 15 bytes, IK names 20 bytes); a name that does not fit is
// left out of the file and reported, so the caller can keep it elsewhere.

import type { Curve } from "./curves.ts";
import type { Quat, Vec3 } from "./pose.ts";
import { sjisField } from "./sjis.ts";

export interface VmdBoneKey {
    name: string;
    frame: number;
    /** Offset from the rest position */
    t: Vec3;
    r: Quat;
    /** Transition from the previous keyframe into this one (position and rotation alike) */
    curve: Curve;
}

export interface VmdMorphKey {
    name: string;
    frame: number;
    weight: number;
}

export interface VmdIkKey {
    frame: number;
    states: { name: string; on: boolean }[];
}

export interface VmdMotion {
    modelName: string;
    bones: VmdBoneKey[];
    morphs: VmdMorphKey[];
    ik: VmdIkKey[];
}

export const VMD_SIGNATURE = "Vocaloid Motion Data 0002";
export const VMD_NAME_BYTES = 15;
export const VMD_IK_NAME_BYTES = 20;

/**
 * The 64 interpolation bytes of a bone keyframe. MMD keeps four shifted copies of one 16-byte row
 * (X_x1 Y_x1 Z_x1 R_x1  X_y1 Y_y1 Z_y1 R_y1  X_x2 Y_x2 Z_x2 R_x2  X_y2 Y_y2 Z_y2 R_y2); bytes 2 and 3 of the first row
 * hold the physics switch instead (0, 0 = physics on).
 */
export function boneInterpolation(curve: Curve): Uint8Array {
    const [x1, y1, x2, y2] = curve.map((v) => Math.max(0, Math.min(127, Math.round(v))));
    const row = [x1, x1, x1, x1, y1, y1, y1, y1, x2, x2, x2, x2, y2, y2, y2, y2] as number[];
    const out = new Uint8Array(64);
    for (let k = 0; k < 4; k++) {
        for (let j = 0; j + k < 16; j++) out[k * 16 + j] = row[j + k]!;
    }
    out[2] = 0;
    out[3] = 0;
    return out;
}

export function writeVmd(motion: VmdMotion): { data: Uint8Array; skipped: string[] } {
    const skipped = new Set<string>();
    const bones: { name: Uint8Array; key: VmdBoneKey }[] = [];
    for (const key of motion.bones) {
        const field = sjisField(key.name, VMD_NAME_BYTES);
        if (field.ok) bones.push({ name: field.bytes, key });
        else skipped.add(key.name);
    }
    const morphs: { name: Uint8Array; key: VmdMorphKey }[] = [];
    for (const key of motion.morphs) {
        const field = sjisField(key.name, VMD_NAME_BYTES);
        if (field.ok) morphs.push({ name: field.bytes, key });
        else skipped.add(key.name);
    }
    const ik = motion.ik.map((k) => ({
        frame: k.frame,
        states: k.states.flatMap((s) => {
            const field = sjisField(s.name, VMD_IK_NAME_BYTES);
            if (!field.ok) skipped.add(s.name);
            return field.ok ? [{ name: field.bytes, on: s.on }] : [];
        })
    }));

    let size = 30 + 20 + 4 + bones.length * 111 + 4 + morphs.length * 23 + 4 + 4 + 4 + 4;
    for (const k of ik) size += 4 + 1 + 4 + k.states.length * 21;
    const data = new Uint8Array(size);
    const view = new DataView(data.buffer);
    let at = 0;
    const bytes = (b: Uint8Array): void => {
        data.set(b, at);
        at += b.length;
    };
    const u32 = (v: number): void => {
        view.setUint32(at, v >>> 0, true);
        at += 4;
    };
    const f32 = (...vs: number[]): void => {
        for (const v of vs) {
            view.setFloat32(at, v, true);
            at += 4;
        }
    };

    bytes(new TextEncoder().encode(VMD_SIGNATURE));
    at = 30;
    bytes(sjisField(motion.modelName, 20).bytes);

    u32(bones.length);
    for (const { name, key } of bones) {
        bytes(name);
        u32(Math.max(0, Math.round(key.frame)));
        f32(...key.t);
        f32(...key.r);
        bytes(boneInterpolation(key.curve));
    }
    u32(morphs.length);
    for (const { name, key } of morphs) {
        bytes(name);
        u32(Math.max(0, Math.round(key.frame)));
        f32(key.weight);
    }
    u32(0); // camera
    u32(0); // light
    u32(0); // self shadow
    u32(ik.length);
    for (const k of ik) {
        u32(Math.max(0, Math.round(k.frame)));
        data[at++] = 1; // model visible
        u32(k.states.length);
        for (const s of k.states) {
            bytes(s.name);
            data[at++] = s.on ? 1 : 0;
        }
    }
    return { data, skipped: [...skipped] };
}
