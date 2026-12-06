// A pose as the workshop keeps it: each bone's rotation (and, for bones that move, its offset) relative to the
// model's rest pose, plus expression weights. Same meaning as MMD's VPD / VMD files: rotations are local to the
// bone's parent, offsets are added to the bone's rest position. Only bones / morphs that differ from rest are listed.

export type Vec3 = [number, number, number];
export type Quat = [number, number, number, number];

export interface BonePose {
    /** Rotation quaternion x, y, z, w */
    r: Quat;
    /** Offset from the rest position (only bones that move: センター, IK targets...) */
    t?: Vec3;
}

export interface PoseData {
    bones: Record<string, BonePose>;
    morphs: Record<string, number>;
    /** IK bones switched off ("脚钉住" turned off), by name */
    ikOff?: string[];
}

export const emptyPose = (): PoseData => ({ bones: {}, morphs: {} });

const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

export function clonePose(p: PoseData): PoseData {
    const bones: Record<string, BonePose> = {};
    for (const [name, b] of Object.entries(p.bones)) bones[name] = { r: [...b.r], ...(b.t ? { t: [...b.t] } : {}) };
    return { bones, morphs: { ...p.morphs }, ...(p.ikOff?.length ? { ikOff: [...p.ikOff] } : {}) };
}

const EPS = 1e-5;

/** True when a bone pose is the rest pose (no rotation, no offset) */
export function isRest(b: BonePose): boolean {
    const [x, y, z, w] = b.r;
    const noTurn = Math.abs(x) < EPS && Math.abs(y) < EPS && Math.abs(z) < EPS && Math.abs(Math.abs(w) - 1) < EPS;
    const noMove = !b.t || (Math.abs(b.t[0]) < EPS && Math.abs(b.t[1]) < EPS && Math.abs(b.t[2]) < EPS);
    return noTurn && noMove;
}

/** Normalises a quaternion; a broken one becomes "no rotation" */
export function normQuat(q: Quat): Quat {
    const len = Math.hypot(q[0], q[1], q[2], q[3]);
    if (!(len > 1e-9)) return [0, 0, 0, 1];
    return [q[0] / len, q[1] / len, q[2] / len, q[3] / len];
}

/** Keeps only well-formed entries (poses come from files and from the other process) */
export function cleanPose(raw: unknown): PoseData {
    const out = emptyPose();
    const r = (raw && typeof raw === "object" ? raw : {}) as Partial<Record<keyof PoseData, unknown>>;
    if (r.bones && typeof r.bones === "object") {
        for (const [name, v] of Object.entries(r.bones as Record<string, unknown>)) {
            const b = v as Partial<BonePose> | null;
            if (!b || !Array.isArray(b.r) || b.r.length !== 4 || !b.r.every(finite)) continue;
            const pose: BonePose = { r: normQuat(b.r as Quat) };
            if (Array.isArray(b.t) && b.t.length === 3 && b.t.every(finite)) pose.t = [...(b.t as Vec3)];
            if (!isRest(pose)) out.bones[name] = pose;
        }
    }
    if (r.morphs && typeof r.morphs === "object") {
        for (const [name, w] of Object.entries(r.morphs as Record<string, unknown>)) {
            if (finite(w) && w !== 0) out.morphs[name] = Math.max(0, Math.min(1, w));
        }
    }
    if (Array.isArray(r.ikOff)) {
        const off = r.ikOff.filter((n): n is string => typeof n === "string");
        if (off.length) out.ikOff = [...new Set(off)];
    }
    return out;
}

/** 左 ↔ 右 in a bone or morph name */
export function mirrorName(name: string): string {
    return name.replace(/[左右]/g, (c) => (c === "左" ? "右" : "左"));
}

/** Rotation mirrored across the body's middle (the YZ plane): x stays, y and z flip */
export const mirrorQuat = (q: Quat): Quat => [q[0], -q[1], -q[2], q[3]];
export const mirrorVec = (v: Vec3): Vec3 => [-v[0], v[1], v[2]];

/**
 * The whole pose mirrored left ↔ right. Names that only exist on one side swap with their counterpart when the model
 * has it (`exists`), otherwise they mirror in place.
 */
export function mirrorPose(p: PoseData, exists: (name: string) => boolean = () => true): PoseData {
    const out = emptyPose();
    for (const [name, b] of Object.entries(p.bones)) {
        const other = mirrorName(name);
        const target = other !== name && exists(other) ? other : name;
        out.bones[target] = { r: mirrorQuat(b.r), ...(b.t ? { t: mirrorVec(b.t) } : {}) };
    }
    for (const [name, w] of Object.entries(p.morphs)) {
        const other = mirrorName(name);
        out.morphs[other !== name && exists(other) ? other : name] = w;
    }
    if (p.ikOff?.length) out.ikOff = p.ikOff.map((n) => (exists(mirrorName(n)) ? mirrorName(n) : n));
    return out;
}

/** Same pose? (used to skip no-op undo steps) */
export function samePose(a: PoseData, b: PoseData, eps = 1e-5): boolean {
    const ka = Object.keys(a.bones);
    const kb = Object.keys(b.bones);
    if (ka.length !== kb.length) return false;
    for (const k of ka) {
        const x = a.bones[k]!;
        const y = b.bones[k];
        if (!y) return false;
        // q and -q are the same rotation
        const dot = x.r[0] * y.r[0] + x.r[1] * y.r[1] + x.r[2] * y.r[2] + x.r[3] * y.r[3];
        if (Math.abs(Math.abs(dot) - 1) > eps) return false;
        const tx = x.t ?? [0, 0, 0];
        const ty = y.t ?? [0, 0, 0];
        if (tx.some((v, i) => Math.abs(v - ty[i]!) > eps)) return false;
    }
    const ma = Object.entries(a.morphs).filter(([, w]) => w !== 0);
    const mb = Object.entries(b.morphs).filter(([, w]) => w !== 0);
    if (ma.length !== mb.length) return false;
    for (const [k, w] of ma) if (Math.abs((b.morphs[k] ?? 0) - w) > eps) return false;
    const ia = [...(a.ikOff ?? [])].sort().join("\n");
    const ib = [...(b.ikOff ?? [])].sort().join("\n");
    return ia === ib;
}
