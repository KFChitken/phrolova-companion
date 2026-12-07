// Turning a Mixamo motion (read from its FBX by fbx.ts) into an MMD motion fitted to one model's skeleton.
//
// Mixamo: centimetres, right-handed, Y up, the character faces +Z, rest pose is a T-pose.
// MMD: 8 cm units, left-handed, Y up, she faces -Z, rest pose is usually an A-pose, and every bone's rest
// rotation is the identity (a bone's rotation is its rotation in the model's axes).
// Mirroring Z turns one into the other: (x, y, z) → (x, y, -z), quaternion (x, y, z, w) → (-x, -y, z, w).
//
// Each MMD bone takes the world rotation of its Mixamo bone, relative to the rest pose: the spine, neck and
// head copy it as it is; arms, legs and fingers first turn the MMD rest direction onto the Mixamo rest
// direction (A-pose → T-pose), so the bone points where the Mixamo bone points. Local rotations follow from the
// MMD parent chain. The hips' movement goes to センター, scaled by leg length; the feet go to the foot IK bones
// (from the ankles' positions and turn), so MMD's IK keeps them where Mixamo put them.

import type { FbxAnimation, Q, V3 } from "./fbx.ts";
import { qConj, qMul } from "./fbx.ts";
import type { PmxBone } from "./pmxBones.ts";
import type { VmdBoneKey, VmdMotion } from "./vmd.ts";

const IDENTITY: Q = [0, 0, 0, 1];

export function rotate(q: Q, v: V3): V3 {
    const p = qMul(qMul(q, [v[0], v[1], v[2], 0]), qConj(q));
    return [p[0], p[1], p[2]];
}

const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const scale = (a: V3, k: number): V3 => [a[0] * k, a[1] * k, a[2] * k];
const len = (a: V3): number => Math.hypot(a[0], a[1], a[2]);
const norm = (a: V3): V3 => {
    const l = len(a) || 1;
    return [a[0] / l, a[1] / l, a[2] / l];
};
const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

function qNormalize(q: Q): Q {
    const l = Math.hypot(q[0], q[1], q[2], q[3]) || 1;
    return [q[0] / l, q[1] / l, q[2] / l, q[3] / l];
}

/** The smallest rotation turning direction a onto direction b */
export function fromTo(a: V3, b: V3): Q {
    const u = norm(a);
    const v = norm(b);
    const d = dot(u, v);
    if (d > 0.999999) return [...IDENTITY];
    if (d < -0.999999) {
        // opposite: turn half way round any axis square to a
        const axis = norm(Math.abs(u[0]) < 0.9 ? cross(u, [1, 0, 0]) : cross(u, [0, 1, 0]));
        return [axis[0], axis[1], axis[2], 0];
    }
    const c = cross(u, v);
    return qNormalize([c[0], c[1], c[2], 1 + d]);
}

export function slerp(a: Q, b: Q, t: number): Q {
    let [bx, by, bz, bw] = b;
    let d = a[0] * bx + a[1] * by + a[2] * bz + a[3] * bw;
    if (d < 0) {
        d = -d;
        bx = -bx;
        by = -by;
        bz = -bz;
        bw = -bw;
    }
    if (d > 0.9995) return qNormalize([a[0] + (bx - a[0]) * t, a[1] + (by - a[1]) * t, a[2] + (bz - a[2]) * t, a[3] + (bw - a[3]) * t]);
    const th = Math.acos(d);
    const s = Math.sin(th);
    const wa = Math.sin((1 - t) * th) / s;
    const wb = Math.sin(t * th) / s;
    return [a[0] * wa + bx * wb, a[1] * wa + by * wb, a[2] * wa + bz * wb, a[3] * wa + bw * wb];
}

/** Angle between two rotations, radians */
export function qAngle(a: Q, b: Q): number {
    const d = Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3]);
    return 2 * Math.acos(Math.min(1, d));
}

const mirrorV = (v: V3): V3 => [v[0], v[1], -v[2]];
const mirrorQ = (q: Q): Q => [-q[0], -q[1], q[2], q[3]];

// ---------- which bone goes where ----------

type Mode = "delta" | "align";
interface MapEntry {
    mmd: string;
    mixamo: string;
    mode: Mode;
    /** For "align": the child bones that give the direction (MMD, Mixamo) */
    child?: [string, string];
}

const SIDES = [
    ["左", "Left"],
    ["右", "Right"]
] as const;

const FINGERS = [
    ["人指", "Index"],
    ["中指", "Middle"],
    ["薬指", "Ring"],
    ["小指", "Pinky"]
] as const;

/** The bone map for a skeleton: only bones the model has, in parent-first order of the MMD model */
function boneMap(names: Set<string>): MapEntry[] {
    const out: MapEntry[] = [];
    const push = (e: MapEntry): void => {
        if (names.has(e.mmd)) out.push(e);
    };
    push({ mmd: "下半身", mixamo: "Hips", mode: "delta" });
    // spine: Mixamo has three bones; MMD models have 上半身 + 上半身2, sometimes 上半身1 or 上半身3 too
    push({ mmd: "上半身", mixamo: "Spine", mode: "delta" });
    if (names.has("上半身1")) {
        push({ mmd: "上半身1", mixamo: "Spine1", mode: "delta" });
        push({ mmd: "上半身2", mixamo: "Spine2", mode: "delta" });
    } else if (names.has("上半身3")) {
        push({ mmd: "上半身2", mixamo: "Spine1", mode: "delta" });
        push({ mmd: "上半身3", mixamo: "Spine2", mode: "delta" });
    } else push({ mmd: "上半身2", mixamo: "Spine2", mode: "delta" });
    push({ mmd: "首", mixamo: "Neck", mode: "delta" });
    push({ mmd: "頭", mixamo: "Head", mode: "delta" });
    for (const [s, side] of SIDES) {
        push({ mmd: `${s}肩`, mixamo: `${side}Shoulder`, mode: "align", child: [`${s}腕`, `${side}Arm`] });
        push({ mmd: `${s}腕`, mixamo: `${side}Arm`, mode: "align", child: [`${s}ひじ`, `${side}ForeArm`] });
        push({ mmd: `${s}ひじ`, mixamo: `${side}ForeArm`, mode: "align", child: [`${s}手首`, `${side}Hand`] });
        push({ mmd: `${s}手首`, mixamo: `${side}Hand`, mode: "align", child: [`${s}中指１`, `${side}HandMiddle1`] });
        // thumbs: three MMD segments (親指０..２) or two (親指１..２, the first Mixamo one left out)
        const thumb = names.has(`${s}親指０`) ? ["０", "１", "２"] : ["", "１", "２"];
        for (let i = 0; i < 3; i++) {
            const seg = thumb[i];
            if (!seg) continue;
            const next = i < 2 ? `${s}親指${thumb[i + 1]}` : `${s}親指先`;
            push({ mmd: `${s}親指${seg}`, mixamo: `${side}HandThumb${i + 1}`, mode: "align", child: [next, `${side}HandThumb${i + 2}`] });
        }
        for (const [f, finger] of FINGERS) {
            for (let i = 1; i <= 3; i++) {
                const next = i < 3 ? `${s}${f}${"１２３"[i]}` : `${s}${f}先`;
                push({ mmd: `${s}${f}${"１２３"[i - 1]}`, mixamo: `${side}Hand${finger}${i}`, mode: "align", child: [next, `${side}Hand${finger}${i + 1}`] });
            }
        }
        push({ mmd: `${s}足`, mixamo: `${side}UpLeg`, mode: "align", child: [`${s}ひざ`, `${side}Leg`] });
        push({ mmd: `${s}ひざ`, mixamo: `${side}Leg`, mode: "align", child: [`${s}足首`, `${side}Foot`] });
        push({ mmd: `${s}足首`, mixamo: `${side}Foot`, mode: "align", child: [`${s}つま先`, `${side}ToeBase`] });
    }
    return out;
}

// ---------- options and result ----------

/**
 * How the motion is placed:
 * - walk: in place (the forward travel is taken out; the home moves her), loops
 * - seat: sitting at the origin — the hips of the seated frame are above (0, 0)
 * - lie: lying with the hips above (0, 0) and her back on y = 0 (the bed's surface)
 * - stand: standing at the origin (the hips of the first frame)
 */
export type Placement = "walk" | "seat" | "lie" | "stand";

export interface RetargetOptions {
    placement: Placement;
    /** Source frames to use, inclusive (default: all) */
    range?: [number, number];
    /** Play the source backwards (getting up from a lie-down) */
    reverse?: boolean;
    /** For seat / lie: which frame has her settled (default: the last) */
    settledFrame?: "first" | "last";
    /** Blend the last frames back into the first, so the clip loops without a jump */
    loop?: boolean;
    /** stand: the source frame whose hips mark the origin (default: the first one used), so pieces cut from one
     * motion share one origin */
    anchorFrame?: number;
    /**
     * Violin: while her left hand is up, lift her whole left arm (turning it at the shoulder) until the line from
     * her chin to her left hand slopes down no more than this many degrees, so the violin lies level instead of
     * drooping toward her waist as in Mixamo's motion
     */
    levelLeftHand?: number;
    /** Largest error (degrees / units) when leaving out keyframes; 0 keeps every frame */
    tolerance?: { angle: number; distance: number };
}

export interface RetargetResult {
    motion: VmdMotion;
    /** Frames in the clip (30 per second) */
    frames: number;
    /** walk: how fast the motion walks at normal speed (units per second) */
    speed?: number;
    /** seat: hips height above the floor when seated (units); lie: hips height above the bed */
    hipsHeight?: number;
    /** seat / walk: how far in front of the settled hips she stands at the other end (units; seat only) */
    travel?: number;
    /** Mixamo bones that had no MMD bone to go to */
    unmatched: string[];
}

const strip = (name: string): string => name.replace(/^mixamorig\d*:/, "");

/** Fits a Mixamo animation to a skeleton */
export function retargetMixamo(anim: FbxAnimation, skeleton: PmxBone[], opts: RetargetOptions): RetargetResult {
    const names = new Set(skeleton.map((b) => b.name));
    const index = new Map(skeleton.map((b, i) => [b.name, i]));
    const mixIndex = new Map(anim.bones.map((b, i) => [strip(b.name), i]));
    const map = boneMap(names).filter((e) => mixIndex.has(e.mixamo));
    const unit = anim.unitScale; // cm per file unit

    // ---- Mixamo world transforms: rest, and per frame (mirrored into MMD axes, still cm) ----
    function worldOf(frame: number | null): { p: V3[]; q: Q[] } {
        const p: V3[] = [];
        const q: Q[] = [];
        anim.bones.forEach((b, i) => {
            const t = frame !== null && b.tracks.t ? b.tracks.t[frame]! : b.t;
            const r = frame !== null && b.tracks.r ? b.tracks.r[frame]! : b.r;
            const tl = scale(t, unit);
            if (b.parent < 0) {
                p[i] = tl;
                q[i] = r;
            } else {
                p[i] = add(p[b.parent]!, rotate(q[b.parent]!, tl));
                q[i] = qMul(q[b.parent]!, r);
            }
        });
        return { p: p.map(mirrorV), q: q.map(mirrorQ) };
    }
    const rest = worldOf(null);
    const mix = (name: string): number => mixIndex.get(name) ?? -1;

    // ---- scale: leg length ----
    const restPos = (name: string): V3 | null => {
        const i = index.get(name);
        return i !== undefined ? skeleton[i]!.pos : null;
    };
    const mmdLeg = restPos("左足") && restPos("左足首") ? len(sub(restPos("左足")!, restPos("左足首")!)) : 10;
    const mixLeg = mix("LeftUpLeg") >= 0 && mix("LeftFoot") >= 0 ? len(sub(rest.p[mix("LeftUpLeg")]!, rest.p[mix("LeftFoot")]!)) : 86;
    const s = mmdLeg / mixLeg;

    // ---- per-entry rest alignment ----
    const align = new Map<string, Q>();
    for (const e of map) {
        if (e.mode !== "align" || !e.child) continue;
        const [mmdChild, mixChild] = e.child;
        const from = restPos(e.mmd);
        const to = restPos(mmdChild);
        const mi = mix(e.mixamo);
        const mc = mix(mixChild);
        if (from && to && mi >= 0 && mc >= 0) align.set(e.mmd, fromTo(sub(to, from), sub(rest.p[mc]!, rest.p[mi]!)));
    }
    // a last segment without a tip bone turns like the one before it
    for (const e of map) {
        if (e.mode === "align" && !align.has(e.mmd)) {
            let parent = skeleton[index.get(e.mmd)!]!.parent;
            while (parent >= 0 && !align.has(skeleton[parent]!.name)) parent = skeleton[parent]!.parent;
            align.set(e.mmd, parent >= 0 ? align.get(skeleton[parent]!.name)! : [...IDENTITY]);
        }
    }

    // ---- MMD bones in parent-first order ----
    const order: number[] = [];
    const seen = new Set<number>();
    const visit = (i: number): void => {
        if (seen.has(i)) return;
        seen.add(i);
        const p = skeleton[i]!.parent;
        if (p >= 0 && p < skeleton.length) visit(p);
        order.push(i);
    };
    skeleton.forEach((_, i) => visit(i));
    const entryOf = new Map(map.map((e) => [index.get(e.mmd)!, e]));

    // ---- sample ----
    const first = Math.max(0, opts.range?.[0] ?? 0);
    const last = Math.min(anim.frames - 1, opts.range?.[1] ?? anim.frames - 1);
    const sourceFrames: number[] = [];
    for (let f = first; f <= last; f++) sourceFrames.push(f);
    if (opts.reverse) sourceFrames.reverse();
    const n = sourceFrames.length;

    const hipsI = mix("Hips");
    const restHips = hipsI >= 0 ? rest.p[hipsI]! : ([0, 100, 0] as V3);
    const centerI = index.get("センター");
    const ikBones = SIDES.map(([side]) => ({
        ik: index.get(`${side}足ＩＫ`),
        ankle: index.get(`${side}足首`),
        toe: index.get(`${side}つま先`)
    }));

    interface Sample {
        local: Map<number, Q>;
        center: V3;
        ik: { t: V3; r: Q }[];
        hips: V3;
        /** Lowest point of her back while lying (hips, spine, head) */
        back: number;
    }
    const samples: Sample[] = [];
    const backBones = ["Hips", "Spine", "Spine1", "Spine2", "Neck", "Head"].map(mix).filter((i) => i >= 0);
    const level = opts.levelLeftHand !== undefined ? { neck: index.get("首"), arm: index.get("左腕"), wrist: index.get("左手首") } : null;
    const armLength = level?.arm !== undefined && level.wrist !== undefined ? len(sub(skeleton[level.wrist]!.pos, skeleton[level.arm]!.pos)) : 0;
    for (const f of sourceFrames) {
        const w = worldOf(f);
        const hips = hipsI >= 0 ? scale(w.p[hipsI]!, s) : ([0, 0, 0] as V3);
        const center = sub(hips, scale(restHips, s));
        // world rotations of the MMD bones (rest = identity), then locals and positions
        const W: Q[] = [];
        const P: V3[] = [];
        const local = new Map<number, Q>();
        for (const i of order) {
            const b = skeleton[i]!;
            const parentW = b.parent >= 0 ? W[b.parent]! : IDENTITY;
            const e = entryOf.get(i);
            let L: Q = IDENTITY;
            if (e) {
                const mi = mix(e.mixamo);
                const delta = qMul(w.q[mi]!, qConj(rest.q[mi]!));
                const target = e.mode === "align" ? qMul(delta, align.get(e.mmd) ?? IDENTITY) : delta;
                L = qNormalize(qMul(qConj(parentW), target));
                local.set(i, L);
            }
            W[i] = b.parent >= 0 ? qMul(parentW, L) : L;
            const offset = i === centerI ? center : ([0, 0, 0] as V3);
            P[i] = b.parent >= 0 ? add(add(P[b.parent]!, rotate(parentW, sub(b.pos, skeleton[b.parent]!.pos))), offset) : add(b.pos, offset);
        }
        if (level && level.neck !== undefined && level.arm !== undefined && level.wrist !== undefined && armLength > 0) {
            const shoulder = P[level.arm]!;
            const hand = P[level.wrist]!;
            // only once the hand is up in front of her (not while it still hangs at her side)
            const raised = 1 - (shoulder[1] - hand[1]) / armLength;
            const t = Math.max(0, Math.min(1, (raised - 0.12) / 0.28));
            const weight = t * t * (3 - 2 * t);
            const chin = add(scale(P[level.neck]!, 0.55), scale(shoulder, 0.45));
            const flat = Math.hypot(hand[0] - chin[0], hand[2] - chin[2]);
            const want = chin[1] - Math.tan(((opts.levelLeftHand ?? 0) * Math.PI) / 180) * flat;
            const lift = Math.min(armLength * 0.5, Math.max(0, want - hand[1])) * weight;
            if (lift > 1e-4) {
                const turn = fromTo(sub(hand, shoulder), sub(add(hand, [0, lift, 0]), shoulder));
                const armBone = skeleton[level.arm]!;
                const parentW = armBone.parent >= 0 ? W[armBone.parent]! : IDENTITY;
                local.set(level.arm, qNormalize(qMul(qConj(parentW), qMul(turn, W[level.arm]!))));
            }
        }
        const ik = ikBones.map(({ ik, ankle }) =>
            ik !== undefined && ankle !== undefined ? { t: sub(P[ankle]!, skeleton[ik]!.pos), r: W[ankle]! } : { t: [0, 0, 0] as V3, r: IDENTITY }
        );
        const back = Math.min(...backBones.map((bi) => w.p[bi]![1])) * s;
        samples.push({ local, center, ik, hips, back });
    }

    // ---- placement: shift the whole body (centre and feet together) ----
    const shift: V3[] = samples.map(() => [0, 0, 0]);
    let speed: number | undefined;
    let hipsHeight: number | undefined;
    let travel: number | undefined;
    const settled = opts.settledFrame === "first" ? samples[0]! : samples[n - 1]!;
    if (opts.placement === "walk") {
        // least-squares line through the hips' x and z over time: that is the travel; take it out
        const meanF = (n - 1) / 2;
        let sx = 0;
        let sz = 0;
        let sff = 0;
        const mx = samples.reduce((a, x) => a + x.hips[0], 0) / n;
        const mz = samples.reduce((a, x) => a + x.hips[2], 0) / n;
        samples.forEach((x, f) => {
            sx += (f - meanF) * (x.hips[0] - mx);
            sz += (f - meanF) * (x.hips[2] - mz);
            sff += (f - meanF) * (f - meanF);
        });
        const vx = sff ? sx / sff : 0;
        const vz = sff ? sz / sff : 0;
        speed = Math.hypot(vx, vz) * 30;
        samples.forEach((_, f) => (shift[f] = [-(mx + vx * (f - meanF)), 0, -(mz + vz * (f - meanF))]));
    } else if (opts.placement === "seat") {
        samples.forEach((_, f) => (shift[f] = [-settled.hips[0], 0, -settled.hips[2]]));
        hipsHeight = settled.hips[1];
        const other = opts.settledFrame === "first" ? samples[n - 1]! : samples[0]!;
        // she faces -Z: in front of the seat is -Z
        travel = settled.hips[2] - other.hips[2];
    } else if (opts.placement === "lie") {
        // her back rests on y = 0: the joints of the back are inside the body, about a joint-radius above it
        const thickness = 9 * s;
        const dy = -(settled.back - thickness);
        samples.forEach((_, f) => (shift[f] = [-settled.hips[0], dy, -settled.hips[2]]));
        hipsHeight = settled.hips[1] + dy;
    } else {
        let start = samples[0]!.hips;
        if (opts.anchorFrame !== undefined && hipsI >= 0) {
            const w = worldOf(Math.max(0, Math.min(anim.frames - 1, opts.anchorFrame)));
            start = scale(w.p[hipsI]!, s);
        }
        samples.forEach((_, f) => (shift[f] = [-start[0], 0, -start[2]]));
    }

    // ---- loop: ease the last frames into the first ----
    if (opts.loop && n > 8) {
        const blend = Math.min(20, Math.floor(n / 4));
        const a = samples[0]!;
        for (let k = 0; k < blend; k++) {
            const f = n - blend + k;
            const t = (k + 1) / blend;
            const wgt = t * t * (3 - 2 * t);
            const x = samples[f]!;
            for (const [bi, q] of x.local) x.local.set(bi, slerp(q, a.local.get(bi) ?? q, wgt));
            const lerp = (u: V3, v: V3): V3 => [u[0] + (v[0] - u[0]) * wgt, u[1] + (v[1] - u[1]) * wgt, u[2] + (v[2] - u[2]) * wgt];
            const target = add(a.center, shift[0]!);
            const here = add(x.center, shift[f]!);
            x.center = sub(lerp(here, target), shift[f]!);
            x.ik = x.ik.map((k2, side) => ({ t: sub(lerp(add(k2.t, shift[f]!), add(a.ik[side]!.t, shift[0]!)), shift[f]!), r: slerp(k2.r, a.ik[side]!.r, wgt) }));
        }
    }

    // ---- keyframes ----
    const curve: [number, number, number, number] = [20, 20, 107, 107];
    const tracks = new Map<string, { t: V3[]; r: Q[] }>();
    const track = (name: string): { t: V3[]; r: Q[] } => {
        let tr = tracks.get(name);
        if (!tr) tracks.set(name, (tr = { t: [], r: [] }));
        return tr;
    };
    samples.forEach((x, f) => {
        for (const [bi, q] of x.local) {
            const tr = track(skeleton[bi]!.name);
            tr.t[f] = [0, 0, 0];
            tr.r[f] = q;
        }
        if (centerI !== undefined) {
            const tr = track("センター");
            tr.t[f] = add(x.center, shift[f]!);
            tr.r[f] = IDENTITY;
        }
        ikBones.forEach(({ ik }, side) => {
            if (ik === undefined) return;
            const tr = track(skeleton[ik]!.name);
            tr.t[f] = add(x.ik[side]!.t, shift[f]!);
            tr.r[f] = x.ik[side]!.r;
        });
    });
    const tol = opts.tolerance ?? { angle: 0.4, distance: 0.01 };
    const bones: VmdBoneKey[] = [];
    for (const [name, tr] of tracks) {
        for (const f of keepFrames(tr, tol)) bones.push({ name, frame: f, t: tr.t[f]!, r: tr.r[f]!, curve });
    }

    const used = new Set(map.map((e) => e.mixamo));
    const unmatched = anim.bones.map((b) => strip(b.name)).filter((m) => !used.has(m) && !/_End$|4$|^Hips$/.test(m));
    return { motion: { modelName: "", bones, morphs: [], ik: [] }, frames: n, speed, hipsHeight, travel, unmatched };
}

/** Frames to keep so that linear interpolation between them stays within the tolerance (first and last always) */
function keepFrames(tr: { t: V3[]; r: Q[] }, tol: { angle: number; distance: number }): number[] {
    const n = tr.r.length;
    if (n <= 2 || (tol.angle <= 0 && tol.distance <= 0)) return Array.from({ length: n }, (_, i) => i);
    const maxAngle = (tol.angle * Math.PI) / 180;
    const keep = [0];
    let a = 0;
    while (a < n - 1) {
        let b = a + 1;
        // extend while every frame between a and b+1 is close to the straight blend
        while (b + 1 < n) {
            const c = b + 1;
            let ok = true;
            for (let k = a + 1; k < c && ok; k++) {
                const t = (k - a) / (c - a);
                const q = slerp(tr.r[a]!, tr.r[c]!, t);
                if (qAngle(q, tr.r[k]!) > maxAngle) ok = false;
                const p: V3 = [
                    tr.t[a]![0] + (tr.t[c]![0] - tr.t[a]![0]) * t,
                    tr.t[a]![1] + (tr.t[c]![1] - tr.t[a]![1]) * t,
                    tr.t[a]![2] + (tr.t[c]![2] - tr.t[a]![2]) * t
                ];
                if (len(sub(p, tr.t[k]!)) > tol.distance) ok = false;
            }
            if (!ok) break;
            b = c;
        }
        keep.push(b);
        a = b;
    }
    return keep;
}

// ---------- which clip a Mixamo file is ----------

/** Mixamo animation names (the file name) → what the home uses them for */
export const MIXAMO_NAMES: { test: RegExp; use: string }[] = [
    { test: /^(walking|walk|female walk|happy walk|standard walk)\b/i, use: "walk" },
    { test: /^stand(ing)? to sit/i, use: "sitDown" },
    { test: /^sit(ting)? to stand/i, use: "standUp" },
    { test: /^sitting( idle)?$|^sitting idle/i, use: "sitIdle" },
    { test: /^lying down|^laying down/i, use: "lieDown" },
    { test: /^(laying|lying) (sleeping|idle)|^sleeping( idle)?$/i, use: "lieIdle" },
    { test: /^getting up|^get up|^stand up from bed/i, use: "getUp" },
    { test: /piano/i, use: "piano" },
    { test: /violin/i, use: "violin" },
    { test: /^(breathing |standing |happy )?idle$/i, use: "idle" }
];

export function mixamoUse(fileName: string): string | null {
    const stem = fileName.replace(/\.[^.]+$/, "").trim();
    return MIXAMO_NAMES.find((m) => m.test.test(stem))?.use ?? null;
}

/**
 * Where the instrument is up in a playing motion that starts and ends with the arms down (Mixamo's violin):
 * the first and last frames with the left hand raised most of the way. null = it never comes up.
 */
export function raisedSpan(anim: FbxAnimation, bone = "LeftHand"): [number, number] | null {
    const i = anim.bones.findIndex((b) => strip(b.name) === bone);
    if (i < 0 || anim.frames < 10) return null;
    const heights: number[] = [];
    for (let f = 0; f < anim.frames; f++) {
        let p: V3 = [0, 0, 0];
        let q: Q = IDENTITY;
        // walk up the chain for this one bone
        const chain: number[] = [];
        for (let k = i; k >= 0; k = anim.bones[k]!.parent) chain.unshift(k);
        for (const k of chain) {
            const b = anim.bones[k]!;
            const t = b.tracks.t ? b.tracks.t[f]! : b.t;
            const r = b.tracks.r ? b.tracks.r[f]! : b.r;
            p = add(p, rotate(q, t));
            q = qMul(q, r);
        }
        heights.push(p[1]);
    }
    const base = heights[0]!;
    const sorted = [...heights].sort((a, b) => a - b);
    const top = sorted[Math.floor(sorted.length * 0.9)]!;
    if (top - base < 5) return null;
    const threshold = base + (top - base) * 0.8;
    const first = heights.findIndex((h) => h >= threshold);
    let last = heights.length - 1;
    while (last > first && heights[last]! < threshold) last--;
    return first >= 0 && last - first > 30 ? [first, last] : null;
}
