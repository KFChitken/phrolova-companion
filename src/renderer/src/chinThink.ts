// 托腮 on the desktop, made in code: standing, thinking something over, her chin on her left hand the way it rests
// there in the study (study/desk.ts chinPose, the version Breeze approved): her loose fist under her jaw, the backs
// of her curled fingers under it, her elbow hanging in front of her chest, her shoulder come round a little, and her
// hand tipped forward only as far as keeps her forearm's rigid body off her chest (so her chest is not pushed out of
// shape) while her wrist bends little. Standing, nothing props that elbow up: her right upper arm hangs at her side,
// her right forearm comes across under her chest and her right hand holds the elbow from below. Her head rests on her
// hand (only her eyes follow you); now and then her index and middle fingers lift off her cheek and fall back.
// Everything is solved from her own skeleton and skin (where her chin is, how far her chest comes out, how thick her
// arms are), so it fits whatever model she is wearing, and baked into a motion like the conducting (conduct.ts).
import { Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { MmdAnimation } from "babylon-mmd/esm/Loader/Animation/mmdAnimation";
import { MmdBoneAnimationTrack, MmdCameraAnimationTrack, MmdPropertyAnimationTrack } from "babylon-mmd/esm/Loader/Animation/mmdAnimationTrack";
import type { IMmdRuntimeBone } from "babylon-mmd/esm/Runtime/IMmdRuntimeBone";

import type { ArmPose } from "../../shared/config";
import { type Finger, FINGERS, fingerBones } from "../../shared/hands";
import { armRotations } from "./armPose";
import type { Stage } from "./stage";
import { type Arm, type Curl, elbowAt, frameRotation, jointAngles, qPYR, reach, segDist, SHAPE } from "./study/desk";

const FPS = 30;
/** A key every this many frames (straight lines between them) */
const STEP = 2;
const LINEAR = [20, 107, 20, 107];
/** She faces -Z; her left is +X */
const FORWARD = new Vector3(0, 0, -1);
const V = (x: number, y: number, z: number): Vector3 => new Vector3(x, y, z);
const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));
const ease = (t: number): number => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));
/** 0 before a, 1 after b, eased between */
const seg = (t: number, a: number, b: number): number => ease((t - a) / Math.max(1e-6, b - a));
const turnAbout = (v: Vector3, pivot: Vector3, q: Quaternion): Vector3 => v.subtract(pivot).rotateByQuaternionToRef(q, new Vector3()).add(pivot);
const flatten = (v: Vector3, n: Vector3): Vector3 => {
    const out = v.subtract(n.scale(Vector3.Dot(v, n)));
    return out.lengthSquared() < 1e-8 ? Vector3.Cross(n, Vector3.Right()).normalize() : out.normalize();
};

/** How long it lasts, how long her hands take to come up and to go down again (seconds) */
export const CHIN_THINK = { length: 8, up: 1.4, down: 1.5 };
/**
 * How much her head rests on her hand `t` seconds in (0..1): while it does, her head stays where it rests (her hand
 * would be left behind if it turned to follow you) and only her eyes look at you
 */
export const chinHeld = (t: number): number => seg(t, CHIN_THINK.up * 0.5, CHIN_THINK.up) * (1 - seg(t, CHIN_THINK.length - CHIN_THINK.down, CHIN_THINK.length - CHIN_THINK.down * 0.4));
/** How far her left hand has come up to her chin, `t` seconds in (0..1) */
const leftUp = (t: number): number => seg(t, 0.15, CHIN_THINK.up) * (1 - seg(t, CHIN_THINK.length - CHIN_THINK.down, CHIN_THINK.length - 0.15));
/** How far her right hand has come round to her left elbow (0..1): a little ahead of her left hand, and back after it */
const rightUp = (t: number): number => seg(t, 0, CHIN_THINK.up - 0.15) * (1 - seg(t, CHIN_THINK.length - CHIN_THINK.down + 0.15, CHIN_THINK.length));
/**
 * How much both her arms are in this pose `t` seconds in (0..1). It keeps them off her chest's own skin, so the pet's
 * general keeping of her arms out of her body (rough shells round her chest and head, renderer/bodyContact.ts) gives way
 * to it this much: those shells would push her forearm up off her chin and out of her other hand
 */
export const chinArms = (t: number): number => Math.min(leftUp(t), rightUp(t));

// The same rules as her chin on her hand in the study (study/desk.ts): keep these in step with it
/** How much room her arms keep from her chest's skin (shares of her size) */
const CHEST_ROOM = 0.03;
/** Her upper arm may rest against the side of her chest: only further in than this does her elbow swing */
const UPPER_ROOM = -0.05;
/** Her right upper arm is kept off her body only from this far down it (above, it meets her shoulder and armpit) */
const UPPER_FROM = 0.4;
/** How far round an elbow may swing to keep off her chest (radians each way) */
const CHEST_SWING = 1.8;
/** How far her hand may tip forward about its knuckle to keep her forearm off her chest (radians) */
const PIVOT_TURN = 1.1;
/** Which way it turns: from "wrist forward" toward "wrist out to her side" (radians) */
const PIVOT_OUT = 0.3;
/** How far round her shoulder comes while her chin is on that hand (radians, at the shoulder joint) */
const CHIN_SHOULDER = 0.5;

/**
 * Standing, her chest is right under her chin (on her the skin over it reaches up to 1.1 below her chin), so her
 * forearm has to come up in front of it. Her middle knuckle goes just under her chin and a little forward of it
 * (`knuckle`, shares of her size from her chin); her hand stands up from there and tips forward about that knuckle (at
 * least `tipMin`) as little as keeps her forearm off her chest, and is aimed at the knuckle itself: the study's wrist
 * angles, on a standing arm, left the hand pointing at her throat. She lifts her chin a little (her neck and head back,
 * radians, tilted toward her hand): without that no tip clears her chest. Her elbow points forward more than down
 * (`pole`; the study's is [0.25, -1, -0.45]). On her: the hand tips 0.76, her wrist bends about 20° (the study's 35°),
 * her forearm keeps 0.13 off her chest (0.12 asked).
 */
const STAND = { neck: 0.1, head: 0.17, roll: -0.1, knuckle: [0.08, -0.12, -0.45], tipMin: 0.2, pole: [0.25, -1, -1.3] } as const;

/** Her right hand round her left elbow: fingers curled round its outside, thumb over its top */
const HOLD: Curl = [0.38, 0.5, 0.56, 0.62, 0.68];
/**
 * How her right hand takes hold of that elbow: tried at each of these places along the hand (where her elbow sits, from
 * her wrist toward her knuckles: shares of the hand's length) with her fingers curled each of these much of HOLD, and
 * kept the one that comes closest up under the elbow with nothing of the hand (her glove's frill and her fingers
 * included) inside that arm or what is wrapped round it, `room` off it (shares of her size). On her the frill round her
 * glove's cuff flares out past her palm and the bandage and ribbons round her elbow stand off its skin, so the elbow
 * cannot rest on the heel of her hand (the first version: frill and thumb went 0.11 into the ribbons): it sits at the
 * roots of her fingers (1.05), her fingers curled 0.6 of HOLD round it.
 */
const HOLD_FIT = { at: [0.6, 0.45, 0.75, 0.9, 1.05], curl: [1, 0.8, 0.6, 0.45, 0.3], room: 0.01 } as const;

/** One series of taps: her index and middle fingers lifted off her cheek and let fall, three times */
const cheekTaps = (t: number, from: number): { index: number; middle: number } => {
    const c = t - from;
    if (c < 0 || c > 1.2) return { index: 0, middle: 0 };
    const lift = (d: number): number => {
        const x = (c - d) % 0.34;
        return c - d > 0 && c - d < 1.02 && x < 0.26 ? Math.sin((x / 0.26) * Math.PI) : 0;
    };
    return { index: lift(0), middle: lift(0.09) };
};

/** Her left arm as keyed: its upper arm's and forearm's turns, and her shoulder's (about its joint) */
interface LeftPose {
    arm: Quaternion;
    elbow: Quaternion;
    shoulder: Quaternion;
}

interface FingerRig {
    bones: IMmdRuntimeBone[];
    axis: Vector3;
    finger: Finger;
}

/** What the motion found on this model (tests and the debug hooks) */
export interface ChinThinkInfo {
    /** Her chin at rest (model space) */
    chin: [number, number, number];
    /** How far her left hand tipped forward about its knuckle to keep her forearm off her chest (radians) */
    pivotTurn: number;
    /** Each forearm's room from her chest's skin while her chin is on her hand (her right one: from her whole body; less its thickness; Infinity: none found) */
    chestGap: { L: number; R: number };
    /** How much room was asked for (her forearm's rigid body, less its skin) */
    room: number;
    /** How far her left wrist bends from straight (degrees) */
    wristBend: number;
    /** Where her left elbow and her right wrist are meant to be while her chin rests on her hand (model space) */
    elbowL: [number, number, number];
    wristR: [number, number, number];
    /** How many steps her right hand went down her left arm to keep her right forearm off her chest */
    holdLowered: number;
    /**
     * How her right hand holds that elbow: where the elbow sits along the hand (shares of its length from the wrist), how
     * much of HOLD her fingers curl, how far out from the elbow's joint, and how far into her arm the hand goes there
     * (< 0: that far off it; as this motion reckons her arm's skin)
     */
    hold: { at: number; curl: number; out: number; depth: number };
    /** Her chest's skin: its furthest point forward on her left (model space) and its lowest y there */
    chest: { front: [number, number, number]; low: number } | null;
}

/** The standing 托腮 for this model, or null when it lacks the arm bones; `info` gets what was found */
export function makeChinThink(stage: Stage, armPose: ArmPose, name: string, info?: { last?: ChinThinkInfo }): MmdAnimation | null {
    const started = performance.now();
    const bones = stage.model?.runtimeBones ?? [];
    const names = bones.map((b) => b.name);
    const find = (...ns: string[]): IMmdRuntimeBone | null => {
        for (const n of ns) {
            const b = bones.find((x) => x.name === n);
            if (b) return b;
        }
        return null;
    };
    const restPos = (b: IMmdRuntimeBone | null): Vector3 | null => (b ? b.linkedBone.getAbsoluteInverseBindMatrix().clone().invert().getTranslation() : null);

    const B = { neck: find("首", "颈", "neck"), head: find("頭", "头", "head"), eyeL: find("左目"), eyeR: find("右目"), eyes: find("両目") };
    const scale = (restPos(B.head)?.y ?? 18) / 18;
    const s = scale;
    const headRest = restPos(B.head) ?? V(0, 18 * s, 0);
    const neckRest = restPos(B.neck) ?? headRest.subtract(V(0, 1.2 * s, 0));

    const findArm = (side: "左" | "右"): Arm | null => {
        const arm = find(side + "腕");
        const elbow = find(side + "ひじ", side + "肘");
        const wrist = find(side + "手首", side + "手腕");
        const S = restPos(arm);
        const E = restPos(elbow);
        const W = restPos(wrist);
        if (!arm || !elbow || !S || !E || !W) return null;
        const x0 = E.subtract(S).normalize();
        const f0 = W.subtract(E).normalize();
        return { arm, elbow, wrist, S, a: Vector3.Distance(S, E), b: Vector3.Distance(E, W), x0, f0, n0: Vector3.Cross(x0, FORWARD).normalize() };
    };
    const arms = { R: findArm("右"), L: findArm("左") };
    if (!arms.R || !arms.L) return null;
    const armL = arms.L;
    const armR = arms.R;

    // ---------- her chin: the lowest point of her face's skin under her eyes (as the study finds it) ----------
    const eyeL = restPos(B.eyeL);
    const eyeR = restPos(B.eyeR);
    const eyes = eyeL && eyeR ? eyeL.add(eyeR).scale(0.5) : (restPos(B.eyes) ?? headRest.add(V(0, 1.2 * s, -0.5 * s)));
    const meshes = stage.mesh?.getChildMeshes() ?? [];
    const byLinked = new Map<unknown, IMmdRuntimeBone>(bones.map((b) => [b.linkedBone, b]));
    /** Each vertex of her skin (rest space) with the bone that moves it most and how much her chest bones move it */
    const eachVertex = (fn: (x: number, y: number, z: number, best: IMmdRuntimeBone | null, chest: number, by: (IMmdRuntimeBone | null)[], weight: number[]) => void): void => {
        const by: (IMmdRuntimeBone | null)[] = [null, null, null, null];
        const weight = [0, 0, 0, 0];
        const isChest = (b: IMmdRuntimeBone | null | undefined): boolean => !!b && /胸/.test(b.name) && !/上半身/.test(b.name);
        for (const mesh of meshes) {
            const sk = mesh.skeleton;
            const pos = mesh.getVerticesData("position");
            const idx = mesh.getVerticesData("matricesIndices");
            const wt = mesh.getVerticesData("matricesWeights");
            if (!sk || !pos || !idx || !wt) continue;
            const map = sk.bones.map((b) => byLinked.get(b) ?? null);
            for (let v = 0; v < pos.length / 3; v++) {
                let best: IMmdRuntimeBone | null = null;
                let bw = 0;
                let chest = 0;
                for (let k = 0; k < 4; k++) {
                    const b = map[idx[v * 4 + k]!];
                    const x = wt[v * 4 + k]!;
                    by[k] = b ?? null;
                    weight[k] = x;
                    if (isChest(b)) chest += x;
                    if (x > bw) {
                        bw = x;
                        best = b ?? null;
                    }
                }
                fn(pos[v * 3]!, pos[v * 3 + 1]!, pos[v * 3 + 2]!, best, chest, by, weight);
            }
        }
    };
    let chinRest: Vector3 | null = null;
    const UPPER_ARM = /^(右|左)腕(捩\d?)?$/;
    const FOREARM = /^(右|左)(ひじ|肘|手捩\d?)$/;
    const chest: number[] = [];
    /** Her body's skin and the clothes on it (chest, waist, belly, hips), which her right arm keeps off */
    const trunk: number[] = [];
    const TRUNK = /^(上半身|下半身|腰)/;
    const armPts: Record<string, number[]> = { Ra: [], Rb: [], La: [], Lb: [] };
    /** How each bone moves her left arm's skin when it is posed (see poseLeft): 0 not at all, 1 shoulder, 2 upper arm, 3 forearm (her hand too: it is far up at her chin) */
    const leftPart = (b: IMmdRuntimeBone | null): number => (!b ? 0 : /^左肩/.test(b.name) ? 1 : UPPER_ARM.test(b.name) ? 2 : /^左/.test(b.name) && (FOREARM.test(b.name) || /^左(手首|手腕|親指|人指|中指|薬指|小指)/.test(b.name)) ? 3 : 0);
    /** Her left arm's skin (and what is wrapped round it), rest space, with how much each part of the arm moves each point */
    const leftRaw: { p: Vector3; w: number[]; part: "a" | "b" }[] = [];
    /** Her right hand's skin (palm, glove, fingers), rest space, with the bone that moves each point most */
    const rightHandBones = new Set<IMmdRuntimeBone>([armR.wrist, ...FINGERS.flatMap((f) => fingerBones(names, "右", f).map((n) => find(n)))].filter((b): b is IMmdRuntimeBone => !!b));
    const handRaw: { p: Vector3; bone: IMmdRuntimeBone }[] = [];
    eachVertex((x, y, z, best, chestW, by, weight) => {
        if (best && rightHandBones.has(best)) handRaw.push({ p: V(x, y, z), bone: best });
        if (chestW < 0.35 && best && best.name[0] === "左" && (UPPER_ARM.test(best.name) || FOREARM.test(best.name))) {
            const w = [0, 0, 0, 0];
            for (let k = 0; k < 4; k++) w[leftPart(by[k]!)]! += weight[k]!;
            leftRaw.push({ p: V(x, y, z), w, part: UPPER_ARM.test(best.name) ? "a" : "b" });
        }
        // in front, under her eyes, no lower than a face could be (not hair hanging off her head bone)
        if (best && best === B.head && Math.abs(x - eyes.x) <= 0.35 * s && y <= eyes.y - 0.6 * s && y >= eyes.y - 1.8 * s && z <= eyes.z + 0.2 * s) {
            if (!chinRest || y < chinRest.y) chinRest = V(eyes.x, y, z);
        }
        if (chestW >= 0.35 || (best && TRUNK.test(best.name))) trunk.push(x, y, z);
        if (chestW >= 0.35) chest.push(x, y, z);
        else if (best && (UPPER_ARM.test(best.name) || FOREARM.test(best.name))) armPts[(best.name[0] === "右" ? "R" : "L") + (UPPER_ARM.test(best.name) ? "a" : "b")]!.push(x, y, z);
    });
    const chin0: Vector3 = chinRest ?? eyes.add(V(0, -1.3 * s, -0.25 * s));

    // ---------- her chest, which her arms keep off ----------
    const chestPts = ((): Float32Array | null => {
        if (chest.length < 30) return null;
        const n = chest.length / 3;
        const every = Math.max(1, Math.floor(n / 700));
        const pts: number[] = [];
        for (let i = 0; i < n; i += every) pts.push(chest[i * 3]!, chest[i * 3 + 1]!, chest[i * 3 + 2]!);
        return new Float32Array(pts);
    })();
    const trunkPts = ((): Float32Array | null => {
        if (trunk.length < 30) return null;
        const n = trunk.length / 3;
        const every = Math.max(1, Math.floor(n / 2500));
        const pts: number[] = [];
        for (let i = 0; i < n; i += every) pts.push(trunk[i * 3]!, trunk[i * 3 + 1]!, trunk[i * 3 + 2]!);
        return new Float32Array(pts);
    })();
    /** An arm's thickness: the middle of its skin's distances from its bone */
    const thick = (list: number[], A: Vector3, Bp: Vector3, guess: number): number => {
        if (list.length < 30) return guess;
        const ds: number[] = [];
        for (let i = 0; i < list.length; i += 3) ds.push(segDist(list[i]!, list[i + 1]!, list[i + 2]!, A, Bp));
        ds.sort((x, y) => x - y);
        return ds[Math.floor(ds.length / 2)]!;
    };
    const flesh = (side: "R" | "L"): { a: number; b: number } => {
        const arm = arms[side]!;
        const E = arm.S.add(arm.x0.scale(arm.a));
        const W = E.add(arm.f0.scale(arm.b));
        return { a: thick(armPts[side + "a"]!, arm.S, E, 0.45 * s), b: thick(armPts[side + "b"]!, E, W, 0.35 * s) };
    };
    const fleshOf = { R: flesh("R"), L: flesh("L") };
    /** Every n-th of a list, to at most `most` */
    const thin = <X>(list: X[], most: number): X[] => {
        const every = Math.max(1, Math.ceil(list.length / most));
        return list.filter((_x, i) => i % every === 0);
    };
    const leftSkin = thin(leftRaw, 6000);
    const handSkin = thin(handRaw, 2000);
    /** How far from her body (chest, waist, belly, hips) a segment is, less its thickness (Infinity without one) */
    const trunkGap = (A: Vector3, Bp: Vector3, r: number): number => {
        if (!trunkPts) return Infinity;
        let min = Infinity;
        for (let i = 0; i < trunkPts.length; i += 3) min = Math.min(min, segDist(trunkPts[i]!, trunkPts[i + 1]!, trunkPts[i + 2]!, A, Bp));
        return min - r;
    };
    /** How far from her chest a segment is, less its thickness (rest space; Infinity without a chest) */
    const chestGap = (A: Vector3, Bp: Vector3, r: number): number => {
        if (!chestPts) return Infinity;
        let min = Infinity;
        for (let i = 0; i < chestPts.length; i += 3) min = Math.min(min, segDist(chestPts[i]!, chestPts[i + 1]!, chestPts[i + 2]!, A, Bp));
        return min - r;
    };

    // ---------- her hands and fingers (the study's way: curl axes from the hand's rest shape) ----------
    const handInfo = (side: "左" | "右"): { along: Vector3; palm: Vector3; length: number } | null => {
        const wrist = restPos(find(side + "手首", side + "手腕"));
        const index = restPos(find(fingerBones(names, side, "人指")[0] ?? ""));
        const little = restPos(find(fingerBones(names, side, "小指")[0] ?? ""));
        const middle = restPos(find(fingerBones(names, side, "中指")[0] ?? ""));
        if (!wrist || !index || !little || !middle) return null;
        const alongRaw = middle.subtract(wrist);
        const palm = Vector3.Cross(alongRaw, little.subtract(index))
            .normalize()
            .scale(side === "左" ? 1 : -1);
        // (its length first: normalize() changes the vector itself); a hand with its knuckles at its wrist has no shape
        const length = alongRaw.length();
        if (length < 1e-4 * s || !(palm.lengthSquared() > 0.5)) return null;
        return { along: alongRaw.normalize(), palm, length };
    };
    const hands = { L: handInfo("左"), R: handInfo("右") };
    const fingerRig = (side: "左" | "右", hand: ReturnType<typeof handInfo>): FingerRig[] => {
        const out: FingerRig[] = [];
        for (const f of FINGERS) {
            const bs = fingerBones(names, side, f)
                .map((n) => find(n))
                .filter((b): b is IMmdRuntimeBone => !!b);
            if (bs.length < 2) continue;
            const dir = restPos(bs[bs.length - 1]!)!.subtract(restPos(bs[0]!)!).normalize();
            const axis = Vector3.Cross(dir, hand?.palm ?? V(0, -1, 0));
            if (axis.lengthSquared() < 1e-6) continue;
            out.push({ bones: bs, axis: axis.normalize(), finger: f });
        }
        return out;
    };
    const fingers = { L: fingerRig("左", hands.L), R: fingerRig("右", hands.R) };
    const handLength = (side: "R" | "L"): number => hands[side]?.length ?? 1.1 * s;

    // ---------- her shoulders: her arms are solved below them ----------
    const shoulderBones = { R: find("右肩"), L: find("左肩") };
    const shoulderJoint = { R: restPos(shoulderBones.R), L: restPos(shoulderBones.L) };
    /** The shoulder's turn that brings the top of its arm `forward` radians round, or null */
    const shoulderTurn = (side: "R" | "L", forward: number): Quaternion | null => {
        const arm = arms[side]!;
        const P = shoulderJoint[side];
        if (!P || !shoulderBones[side] || Math.abs(forward) < 1e-5) return null;
        const d = arm.S.subtract(P);
        const len = d.length();
        if (len < 1e-4) return null;
        const q = new Quaternion();
        Quaternion.FromUnitVectorsToRef(d.scale(1 / len), d.add(V(0, 0, -Math.tan(forward) * len)).normalize(), q);
        return q;
    };

    /**
     * The pole to solve an arm with: `pole`, or, when that puts the arm into her chest, the same turned round the line
     * from shoulder to hand as little as clears it (never further back toward her: that tucks it under her chest)
     */
    const offChest = (side: "R" | "L", arm: Arm, target: Vector3, pole: Vector3, body: (v: Vector3) => Vector3): { pole: Vector3; gap: number } => {
        const f = fleshOf[side];
        const room = CHEST_ROOM * s;
        const axis = target.subtract(arm.S);
        if (axis.lengthSquared() < 1e-8) return { pole, gap: Infinity };
        axis.normalize();
        const turned = (psi: number): Vector3 => (psi === 0 ? pole : pole.rotateByQuaternionToRef(Quaternion.RotationAxis(axis, psi), new Vector3()));
        const gap = (psi: number): { chest: number; back: number } => {
            const E = elbowAt(arm, target, turned(psi));
            return {
                chest: Math.min(chestGap(body(arm.S), body(E), f.a) - (UPPER_ROOM - CHEST_ROOM) * s, chestGap(body(E), body(target), f.b)),
                back: body(E).z
            };
        };
        const here = gap(0);
        if (here.chest >= room) return { pole, gap: here.chest };
        let best = { psi: 0, chest: here.chest };
        for (let k = 1; k <= 36; k++) {
            for (const sgn of [1, -1]) {
                const psi = sgn * (k / 36) * CHEST_SWING;
                const g = gap(psi);
                if (g.back > here.back) continue;
                if (g.chest >= room) return { pole: turned(psi), gap: g.chest };
                if (g.chest > best.chest) best = { psi, chest: g.chest };
            }
        }
        return { pole: turned(best.psi), gap: best.chest };
    };

    // ---------- her left hand under her chin (study/desk.ts chinPose and its arm, standing) ----------
    const PL = shoulderJoint.L;
    const lift = shoulderTurn("L", CHIN_SHOULDER);
    /** From the arm's rest space without her shoulder come round to the one with it, and from that to her body's */
    const shift = lift ? Quaternion.Inverse(lift) : null;
    const toArm = (v: Vector3): Vector3 => (shift && PL ? turnAbout(v, PL, shift) : v);
    const bodyL = (v: Vector3): Vector3 => (lift && PL ? turnAbout(v, PL, lift) : v);
    const poleChin = V(STAND.pole[0], STAND.pole[1], STAND.pole[2]);
    /** Her forearm's rigid body off her chest's skin: on her it is fatter than the skin (0.42 against 0.30) */
    const roomL = Math.max(CHEST_ROOM * s, (stage.forearmBodies?.L ?? 0) - fleshOf.L.b);
    const handL = handLength("L");
    const solveChin = (chin: Vector3): { arm: Quaternion; elbow: Quaternion; wrist: Quaternion; turn: number; gap: number } => {
        // her middle knuckle just under her chin: the backs of her curled fingers are what her chin rests on
        const knuckle = chin.add(V(STAND.knuckle[0] * s, STAND.knuckle[1] * s, STAND.knuckle[2] * s));
        const armAt = (W: Vector3): { E: Vector3; W: Vector3 } => {
            const w = toArm(W);
            return { E: bodyL(elbowAt(armL, w, poleChin)), W: bodyL(w) };
        };
        // her hand stands up under it; tipped about her knuckle (its wrist forward and a little out to her side) as
        // little as keeps her forearm off her chest
        const up = V(0, -1, 0);
        const axis = V(Math.cos(PIVOT_OUT), 0, Math.sin(PIVOT_OUT));
        const wristAt = (th: number): Vector3 => knuckle.add(up.rotateByQuaternionToRef(Quaternion.RotationAxis(axis, th), new Vector3()).scale(handL));
        const fore = (th: number): number => {
            const p = armAt(wristAt(th));
            return chestGap(p.E, p.W, fleshOf.L.b);
        };
        let th: number = STAND.tipMin;
        const most = PIVOT_TURN;
        if (fore(th) < roomL) {
            const from = th;
            th = most;
            for (let k = 1; k <= 24; k++) {
                const t = from + ((most - from) * k) / 24;
                if (fore(t) >= roomL) {
                    th = t;
                    break;
                }
            }
        }
        const W = wristAt(th);
        const reachTo = toArm(W);
        const swung = offChest("L", armL, reachTo, poleChin, bodyL);
        const sol = reach(armL, reachTo, swung.pole);
        // her hand from her wrist to her knuckle, its palm toward her (and a little toward her other side)
        const along = knuckle.subtract(W).normalize();
        const palm = flatten(V(-0.35, 0, 1), along);
        let whole = Quaternion.Identity();
        const info = hands.L;
        if (info) {
            const restPalm = info.palm.subtract(info.along.scale(Vector3.Dot(info.palm, info.along))).normalize();
            whole = frameRotation(info.along, along, restPalm, palm);
        }
        if (shift) whole = shift.multiply(whole);
        const wrist = Quaternion.Inverse(sol.arm.multiply(sol.elbow)).multiply(whole);
        const p = armAt(W);
        return { arm: sol.arm, elbow: sol.elbow, wrist, turn: th, gap: chestGap(p.E, p.W, fleshOf.L.b) };
    };

    // ---------- her right hand holding that elbow from below ----------
    const poleHold = V(-1, -0.45, 0.25);
    const roomR = Math.max(CHEST_ROOM * s, (stage.forearmBodies?.R ?? 0) - fleshOf.R.b);
    /**
     * Her right arm's pole for its wrist at `target`: of the ways round that keep it off her body, the one that leaves
     * its elbow lowest (her upper arm hanging at her side, her forearm across under her chest), not one that lifts her
     * elbow up across her chest. Her body is all of it, not only her chest: the first version kept the arm off her
     * chest alone, and the lowest elbow was buried 0.65 deep in her waist. Her upper arm is only tried from
     * `UPPER_FROM` of the way down (above that it meets her shoulder and armpit), and may lie against her side.
     */
    const hangingPole = (target: Vector3): { pole: Vector3; gap: number } => {
        const f = fleshOf.R;
        const room = CHEST_ROOM * s;
        const axis = target.subtract(armR.S);
        if (axis.lengthSquared() < 1e-8) return { pole: poleHold, gap: Infinity };
        axis.normalize();
        let best: { pole: Vector3; gap: number; y: number } | null = null;
        let widest: { pole: Vector3; gap: number } = { pole: poleHold, gap: -Infinity };
        for (let k = -36; k <= 36; k++) {
            const pole = poleHold.rotateByQuaternionToRef(Quaternion.RotationAxis(axis, (k / 36) * CHEST_SWING), new Vector3());
            const E = elbowAt(armR, target, pole);
            const gap = Math.min(trunkGap(Vector3.Lerp(armR.S, E, UPPER_FROM), E, f.a) - (UPPER_ROOM - CHEST_ROOM) * s, trunkGap(E, target, f.b));
            if (gap > widest.gap) widest = { pole, gap };
            if (gap >= room && (!best || E.y < best.y - 1e-4)) best = { pole, gap, y: E.y };
        }
        return best ?? widest;
    };
    // ---------- keeping her right hand out of her left arm ----------
    /** Her left arm's skin posed as in `pose` (each point moved by its bones as the skinning moves it), body space */
    const poseLeft = (pose: LeftPose): { p: Vector3; part: "a" | "b" }[] => {
        const S0 = armL.S;
        const E0 = S0.add(armL.x0.scale(armL.a));
        const Ea = S0.add(armL.x0.scale(armL.a).rotateByQuaternionToRef(pose.arm, new Vector3()));
        const fore = pose.arm.multiply(pose.elbow);
        const shoulder = (v: Vector3): Vector3 => (PL ? turnAbout(v, PL, pose.shoulder) : v);
        return leftSkin.map(({ p, w, part }) => {
            const up = shoulder(S0.add(p.subtract(S0).rotateByQuaternionToRef(pose.arm, new Vector3())));
            const lo = shoulder(Ea.add(p.subtract(E0).rotateByQuaternionToRef(fore, new Vector3())));
            const sh = shoulder(p);
            return { p: p.scale(w[0]!).addInPlace(sh.scaleInPlace(w[1]!)).addInPlace(up.scaleInPlace(w[2]!)).addInPlace(lo.scaleInPlace(w[3]!)), part };
        });
    };
    /**
     * The outside of a part of her arm round its bone from A to B: for each stretch along the bone (a little past
     * both ends) and each way round it, how far out its skin comes. `depth` says how far a point is inside it (< 0: out)
     */
    const envelope = (A: Vector3, B: Vector3, pts: Vector3[]): { depth: (p: Vector3) => number } => {
        const NT = 40;
        const NA = 24;
        const T0 = -0.35;
        const T1 = 1.35;
        const len = Math.max(1e-6, Vector3.Distance(A, B));
        const dir = B.subtract(A).scaleInPlace(1 / len);
        const e1 = flatten(Math.abs(dir.y) < 0.9 ? V(0, 1, 0) : V(1, 0, 0), dir);
        const e2 = Vector3.Cross(dir, e1);
        const R = new Float32Array(NT * NA);
        const q = new Vector3();
        const where = (p: Vector3): { i: number; a: number; r: number } | null => {
            p.subtractToRef(A, q);
            const t = Vector3.Dot(q, dir) / len;
            if (t < T0 || t >= T1) return null;
            const x = Vector3.Dot(q, e1);
            const y = Vector3.Dot(q, e2);
            const a = Math.floor(((Math.atan2(y, x) + Math.PI) / (2 * Math.PI)) * NA) % NA;
            return { i: Math.floor(((t - T0) / (T1 - T0)) * NT), a, r: Math.hypot(x, y) };
        };
        for (const p of pts) {
            const w = where(p);
            if (w) R[w.i * NA + w.a] = Math.max(R[w.i * NA + w.a]!, w.r);
        }
        return {
            depth: (p: Vector3): number => {
                const w = where(p);
                if (!w) return -Infinity;
                // the skin there: this way round and the ways either side (its points are only so many)
                const out = Math.max(R[w.i * NA + w.a]!, R[w.i * NA + ((w.a + 1) % NA)]!, R[w.i * NA + ((w.a + NA - 1) % NA)]!);
                return out > 0 ? out - w.r : -Infinity;
            }
        };
    };
    /** Her right hand's rest points (and its fingers' joints) relative to how it is held: see handPoints */
    const handRest = ((): { bone: IMmdRuntimeBone; wrist: Vector3; rigs: { rig: FingerRig; joints: Vector3[] }[] } | null => {
        const bone = armR.wrist;
        const wrist = restPos(bone);
        if (!bone || !wrist || !handSkin.length) return null;
        return { bone, wrist, rigs: fingers.R.map((rig) => ({ rig, joints: rig.bones.map((b) => restPos(b)!) })) };
    })();
    /**
     * Her right hand's skin with the hand turned by `hand` (from rest), its wrist at the origin, her fingers curled `curl`
     * times HOLD: each finger's points carried down its joints as the motion turns them
     */
    const handPoints = (hand: Quaternion, curl: number): Vector3[] => {
        if (!handRest) return [];
        const place = new Map<IMmdRuntimeBone, { at: Vector3; turn: Quaternion; joint: Vector3 }>();
        const palmPlace = { at: Vector3.Zero(), turn: hand, joint: handRest.wrist };
        place.set(handRest.bone, palmPlace);
        for (const { rig, joints } of handRest.rigs) {
            const turns = fingerTurn(rig, HOLD[FINGERS.indexOf(rig.finger)]! * curl);
            let at = joints[0]!.subtract(handRest.wrist).rotateByQuaternionToRef(hand, new Vector3());
            let turn = hand;
            rig.bones.forEach((b, k) => {
                if (k > 0) at = at.add(joints[k]!.subtract(joints[k - 1]!).rotateByQuaternionToRef(turn, new Vector3()));
                turn = turn.multiply(turns[k]!);
                place.set(b, { at, turn, joint: joints[k]! });
            });
        }
        return handSkin.map(({ p, bone }) => {
            const pl = place.get(bone) ?? palmPlace;
            return pl.at.add(p.subtract(pl.joint).rotateByQuaternionToRef(pl.turn, new Vector3()));
        });
    };
    /** Her right hand's frame under her left elbow at E, her left arm from S to W: palm up into the elbow, fingers toward her left side and a little forward */
    const holdFrame = (S: Vector3, E: Vector3, W: Vector3): { out: Vector3; palm: Vector3; along: Vector3; hand: Quaternion } => {
        // the point of her elbow: away from the line from her shoulder to her wrist
        const line = W.subtract(S);
        const tt = clamp(Vector3.Dot(E.subtract(S), line) / Math.max(1e-8, line.lengthSquared()), 0, 1);
        let out = E.subtract(S.add(line.scale(tt)));
        if (out.lengthSquared() < 1e-8) out = V(0, -1, 0);
        out.normalize();
        const palm = out.scale(-1);
        const along = flatten(V(1, 0, -0.35), palm);
        const info = hands.R;
        let hand = Quaternion.Identity();
        if (info) {
            const restPalm = info.palm.subtract(info.along.scale(Vector3.Dot(info.palm, info.along))).normalize();
            hand = frameRotation(info.along, along, restPalm, palm);
        }
        return { out, palm, along, hand };
    };
    /** Where her wrist goes for her elbow at E to sit `at` along her hand, `d` out from the elbow's joint */
    const wristFor = (E: Vector3, f: { out: Vector3; palm: Vector3; along: Vector3 }, at: number, d: number): Vector3 => {
        const L = handLength("R");
        return E.add(f.out.scale(d)).subtract(f.along.scale(at * L)).subtract(f.palm.scale(0.16 * L));
    };
    /** Where her right hand holds her left elbow (see HOLD_FIT) */
    interface HoldPlace {
        at: number;
        curl: number;
        /** How far out from her elbow's joint, along the way its point faces */
        d: number;
        /** How far into her arm the hand still goes there (< 0: that far off it) */
        depth: number;
    }
    /** How her right arm holds her left elbow, found once with both arms all the way up: where, and the arm's pole */
    interface HoldFit extends HoldPlace {
        pole: Vector3;
        /** Her forearm's room from her body there (less its thickness) */
        body: number;
        /** How far her hand went down to keep her forearm off her chest, and in how many steps */
        lower: Vector3;
        lowered: number;
    }
    const fitHold = (S: Vector3, E: Vector3, W: Vector3, pose: LeftPose): HoldPlace => {
        const plain = { at: 0.45, curl: 1, d: fleshOf.L.b + 0.02 * s, depth: NaN };
        if (!handRest || leftSkin.length < 30) return plain;
        const skin = poseLeft(pose);
        const up = envelope(S, E, skin.filter((x) => x.part === "a").map((x) => x.p));
        const lo = envelope(E, W, skin.filter((x) => x.part === "b").map((x) => x.p));
        const f = holdFrame(S, E, W);
        const room = HOLD_FIT.room * s;
        const step = 0.01 * s;
        const q = new Vector3();
        /** How far the hand's points, moved by w, go into her arm at most (or the first that goes past `enough`) */
        const deepest = (pts: Vector3[], w: Vector3, enough: number): number => {
            let m = -Infinity;
            for (const p of pts) {
                p.addToRef(w, q);
                m = Math.max(m, up.depth(q), lo.depth(q));
                if (m > enough) return m;
            }
            return m;
        };
        let best: HoldPlace | null = null;
        for (const curl of HOLD_FIT.curl) {
            const pts = handPoints(f.hand, curl);
            for (const at of HOLD_FIT.at) {
                // from inside her elbow outward, the first place where none of the hand is inside her arm
                for (let d = 0.5 * fleshOf.L.b; d <= 1.5 * s && (!best || d < best.d - step * 0.5); d += step) {
                    if (deepest(pts, wristFor(E, f, at, d), -room) > -room) continue;
                    best = { at, curl, d, depth: 0 };
                    break;
                }
            }
        }
        if (!best) return plain;
        best.depth = deepest(handPoints(f.hand, best.curl), wristFor(E, f, best.at, best.d), Infinity);
        return best;
    };
    /** Her right arm for her left elbow at E (body space), its upper arm from S, its wrist at W, held as `fit` says */
    const solveHold = (S: Vector3, E: Vector3, W: Vector3, fit: HoldFit): { arm: Quaternion; elbow: Quaternion; wrist: Quaternion; at: Vector3 } => {
        const f = holdFrame(S, E, W);
        const wristAt = wristFor(E, f, fit.at, fit.d).add(fit.lower);
        const sol = reach(armR, wristAt, fit.pole);
        return { ...sol, wrist: Quaternion.Inverse(sol.arm.multiply(sol.elbow)).multiply(f.hand), at: wristAt };
    };

    // ---------- bake ----------
    const rest = new Map(armRotations(stage, armPose).map((r) => [r.name, r.rotation]));
    const restOf = (b: IMmdRuntimeBone | null): Quaternion => (b && rest.get(b.name)?.clone()) || Quaternion.Identity();
    /** Each of a finger's bones turned for a curl (about the axis it curls round toward her palm) */
    const fingerTurn = (f: FingerRig, curl: number): Quaternion[] => jointAngles(f.finger, curl, f.bones.length).map((deg) => Quaternion.RotationAxis(f.axis, (deg * Math.PI) / 180));

    const T = CHIN_THINK.length;
    const frames = Math.ceil(T * FPS);
    const times: number[] = [];
    for (let f = 0; f <= frames; f += STEP) times.push(f);
    const tracks = new Map<string, Quaternion[]>();
    const put = (b: IMmdRuntimeBone | null, q: Quaternion): void => {
        if (!b) return;
        let list = tracks.get(b.name);
        if (!list) tracks.set(b.name, (list = []));
        list.push(q);
    };
    const slerp = (b: IMmdRuntimeBone | null, q: Quaternion, k: number): Quaternion => Quaternion.Slerp(restOf(b), q, k);
    let last: ChinThinkInfo | undefined;
    /** Her head at `t` (her chin goes with it): leaning on her hand a little to its side, turning slowly a little */
    const headAt = (t: number, kL: number, kH: number): { neck: Quaternion; head: Quaternion; chin: Vector3 } => {
        const sway = 0.07 * Math.sin(t * 0.55 - 0.6) + 0.025 * Math.sin(t * 1.3);
        const qn = qPYR(V(STAND.neck * kL, 0.3 * sway * kH, 0));
        const qh = qPYR(V(STAND.head * kL, 0.7 * sway * kH, STAND.roll * kL));
        return { neck: qn, head: qh, chin: turnAbout(turnAbout(chin0, headRest, qh), neckRest, qn) };
    };
    /** Her left shoulder, elbow and wrist (body space) with her left arm keyed as in `pose` */
    const leftJoints = (pose: LeftPose): { S: Vector3; E: Vector3; W: Vector3 } => {
        const Ea = armL.S.add(armL.x0.scale(armL.a).rotateByQuaternionToRef(pose.arm, new Vector3()));
        const Wa = Ea.add(armL.f0.scale(armL.b).rotateByQuaternionToRef(pose.arm.multiply(pose.elbow), new Vector3()));
        const at = (v: Vector3): Vector3 => (PL ? turnAbout(v, PL, pose.shoulder) : v);
        return { S: at(armL.S), E: at(Ea), W: at(Wa) };
    };
    // how her right hand holds her left elbow: found halfway through, both arms all the way up
    const fit = ((): HoldFit => {
        const mid = headAt(T / 2, 1, 1);
        const L = solveChin(mid.chin);
        const pose = { arm: L.arm, elbow: L.elbow, shoulder: lift ?? Quaternion.Identity() };
        const j = leftJoints(pose);
        const place = fitHold(j.S, j.E, j.W, pose);
        // her right arm's way round, and (her forearm across under her chest) her hand a little lower if it would touch
        let wristAt = wristFor(j.E, holdFrame(j.S, j.E, j.W), place.at, place.d);
        let swung = hangingPole(wristAt);
        const lower = Vector3.Zero();
        let lowered = 0;
        for (; lowered < 8 && chestPts && chestGap(elbowAt(armR, wristAt, swung.pole), wristAt, fleshOf.R.b) < roomR; lowered++) {
            const step = V(0, -0.12 * s, -0.04 * s);
            lower.addInPlace(step);
            wristAt = wristAt.add(step);
            swung = hangingPole(wristAt);
        }
        return { ...place, pole: swung.pole, body: trunkGap(elbowAt(armR, wristAt, swung.pole), wristAt, fleshOf.R.b), lower, lowered };
    })();

    for (const frame of times) {
        const t = frame / FPS;
        const kL = leftUp(t);
        const kR = rightUp(t);
        const kH = chinHeld(t);
        // her head on her hand, a little to its side; turning slowly a little as she thinks (her hand goes with it)
        const { neck: qn, head: qh, chin } = headAt(t, kL, kH);
        put(B.neck, qn);
        put(B.head, qh);

        // left: under her chin, from her arm hanging at her side
        const L = solveChin(chin);
        const qArmL = slerp(armL.arm, L.arm, kL);
        const qElbowL = slerp(armL.elbow, L.elbow, kL);
        const qShoulderL = lift ? Quaternion.Slerp(Quaternion.Identity(), lift, kL) : null;
        if (qShoulderL) put(shoulderBones.L, qShoulderL);
        put(armL.arm, qArmL);
        put(armL.elbow, qElbowL);
        put(armL.wrist, slerp(armL.wrist, L.wrist, kL));
        const tap = { index: 0, middle: 0 };
        for (const from of [3.2, 5.4]) {
            const one = cheekTaps(t, from);
            tap.index = Math.max(tap.index, one.index);
            tap.middle = Math.max(tap.middle, one.middle);
        }
        const curlL = [...SHAPE.chin] as Curl;
        curlL[1] = Math.max(0.05, curlL[1] - 0.4 * tap.index);
        curlL[2] = Math.max(0.05, curlL[2] - 0.32 * tap.middle);
        for (const f of fingers.L) {
            const turns = fingerTurn(f, curlL[FINGERS.indexOf(f.finger)]!);
            f.bones.forEach((b, j) => put(b, slerp(b, turns[j]!, kL)));
        }

        // right: her left elbow where it really is now (her shoulder, upper arm and forearm as keyed), held from below
        const { S, E, W } = leftJoints({ arm: qArmL, elbow: qElbowL, shoulder: qShoulderL ?? Quaternion.Identity() });
        const R = solveHold(S, E, W, fit);
        put(armR.arm, slerp(armR.arm, R.arm, kR));
        put(armR.elbow, slerp(armR.elbow, R.elbow, kR));
        put(armR.wrist, slerp(armR.wrist, R.wrist, kR));
        for (const f of fingers.R) {
            const turns = fingerTurn(f, HOLD[FINGERS.indexOf(f.finger)]! * fit.curl);
            f.bones.forEach((b, j) => put(b, slerp(b, turns[j]!, kR)));
        }

        if (kL >= 0.999 && !last) {
            // how far her wrist bends: the hand's way (wrist to middle knuckle) against her forearm's
            const fore = armL.f0.rotateByQuaternionToRef(L.arm.multiply(L.elbow), new Vector3());
            const hand = (hands.L?.along ?? armL.f0).rotateByQuaternionToRef(L.arm.multiply(L.elbow).multiply(L.wrist), new Vector3());
            const restBend = Math.acos(clamp(Vector3.Dot(armL.f0, hands.L?.along ?? armL.f0), -1, 1));
            last = {
                chin: [chin0.x, chin0.y, chin0.z],
                pivotTurn: L.turn,
                chestGap: { L: L.gap, R: fit.body },
                room: roomL,
                wristBend: ((Math.acos(clamp(Vector3.Dot(fore, hand), -1, 1)) - restBend) * 180) / Math.PI,
                chest: ((): ChinThinkInfo["chest"] => {
                    if (!chestPts) return null;
                    let f = [0, 0, Infinity];
                    let low = Infinity;
                    for (let i = 0; i < chestPts.length; i += 3) {
                        if (chestPts[i]! < 0) continue;
                        if (chestPts[i + 2]! < f[2]!) f = [chestPts[i]!, chestPts[i + 1]!, chestPts[i + 2]!];
                        low = Math.min(low, chestPts[i + 1]!);
                    }
                    return { front: f as [number, number, number], low };
                })(),
                elbowL: [E.x, E.y, E.z],
                wristR: [R.at.x, R.at.y, R.at.z],
                holdLowered: fit.lowered,
                hold: { at: fit.at, curl: fit.curl, out: fit.d, depth: fit.depth }
            };
        }
    }
    if (info) info.last = last;
    console.info(
        last
            ? `[待机] 托腮：下巴 y ${last.chin[1].toFixed(2)}，手往前倾 ${last.pivotTurn.toFixed(2)}，前臂离胸 左 ${last.chestGap.L.toFixed(2)} 右 ${last.chestGap.R.toFixed(2)}（要 ${last.room.toFixed(2)}），手腕弯 ${last.wristBend.toFixed(0)}°；右手托肘：手上 ${last.hold.at.toFixed(2)} 处，手指弯 ${last.hold.curl.toFixed(2)}，离臂 ${Number.isFinite(last.hold.depth) ? (-last.hold.depth).toFixed(3) : "没量（没找到手或左臂的皮肤）"}（${Math.round(performance.now() - started)} 毫秒）`
            : "[待机] 托腮：做好了"
    );

    const boneTracks: MmdBoneAnimationTrack[] = [];
    for (const [boneName, keys] of tracks) {
        const track = new MmdBoneAnimationTrack(boneName, keys.length);
        keys.forEach((q, i) => {
            track.frameNumbers[i] = times[i]!;
            track.rotations.set([q.x, q.y, q.z, q.w], i * 4);
            track.rotationInterpolations.set(LINEAR, i * 4);
            track.physicsToggles[i] = 1;
        });
        boneTracks.push(track);
    }
    return new MmdAnimation(name, boneTracks, [], [], new MmdPropertyAnimationTrack(0, []), new MmdCameraAnimationTrack(0));
}
