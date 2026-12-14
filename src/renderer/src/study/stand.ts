// Her on her feet in one of her rooms (the washroom's basin and shower; the deck's railing): her own legs under her,
// her weight shifting a little from foot to foot, her upper body bent and turned, her head, and her arms placed by
// the desk's two-bone IK (desk.ts), her fingers curled the same way. Like the desk it is code, no motion files.
// This file is only her body and the tools for writing what she does; a room gives the activities, each a timeline
// of poses (see wash.ts): `createStandPoser(stage, (kit) => ({ brush: { timeline, min, ending }, … }))`.
//
// Her space here: her model's own space where she stands, the floor at y = 0 between her feet, she faces -Z, her
// left is +X (MMD units). `turn` and `step` move her whole body on the floor from the spot she was put at.
import { Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { IMmdRuntimeBone } from "babylon-mmd/esm/Runtime/IMmdRuntimeBone";

import { type Finger, FINGERS, fingerBones } from "../../../shared/hands";
import type { PoseContext } from "../behavior";
import type { Stage } from "../stage";
import { type Arm, type Curl, frameRotation, type HandPose, jointAngles, mixHand, qPYR, reach, SHAPE } from "./desk";

export const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));
export const ease = (t: number): number => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));
/** 0 before a, 1 after b, eased between */
export const seg = (t: number, a: number, b: number): number => ease((t - a) / Math.max(1e-6, b - a));
/** 0 → 1 over [a, b], held, then 1 → 0 over [c, d] */
export const span = (t: number, a: number, b: number, c: number, d: number): number => seg(t, a, b) * (1 - seg(t, c, d));
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
export const V = (x: number, y: number, z: number): Vector3 => new Vector3(x, y, z);
const qX = (a: number): Quaternion => Quaternion.RotationAxis(Vector3.Right(), a);
const qY = (a: number): Quaternion => Quaternion.RotationAxis(Vector3.Up(), a);
const qZ = (a: number): Quaternion => Quaternion.RotationAxis(Vector3.Forward(), a);
const FORWARD = new Vector3(0, 0, -1);

export interface StandPose {
    /**
     * Her whole body turned on the spot (radians, as Babylon turns her: + to her right) and stepped from it (her space
     * at the spot, on the floor). Points a timeline gives in the spot's space go through `kit.local` once she has moved.
     */
    turn: number;
    step: Vector3;
    /** Her hips moved from standing (her space): down bends her knees (the leg IK keeps her feet), back sticks them out */
    hips: Vector3;
    /** How much of her slow weight shift from foot to foot she has (0..1) */
    sway: number;
    /** Forward bend of 上半身 / 上半身2 (negative = forward), her upper body turned (+ to her left) and leaning sideways (+ to her right) */
    lean: number;
    lean2: number;
    twist: number;
    side: number;
    neck: Vector3;
    head: Vector3;
    /**
     * Her head lifted against her forward bend (radians, + = back), so her face looks out and not down at what she
     * leans on. It turns her neck and her head about her shoulders' axis, outside whatever else turns them (her own
     * looking about; your way, when you talk): a turn of her head stays a turn. Lifted by pitching her neck and head
     * themselves, the turn would be about her leaning neck, and her head would roll over onto its side.
     */
    lift: number;
    /** Her shoulders drawn up (radians at the shoulder joint): leaning on her forearms pushes them up */
    shoulder: number;
    R: HandPose;
    L: HandPose;
    /** How much each arm is placed by R / L (0 = her own arms hanging as she stands, 1 = placed) */
    arms: { R: number; L: number };
    /** 0..1 eyes closed */
    eyes: number;
    /** What she holds, by name (the room's props): 0 put away, 1 in her right hand, 2 in her left */
    hold: Record<string, 0 | 1 | 2>;
    /** What can be heard of what she does, by name, 0..1 */
    sound: Record<string, number>;
    /** Anything a room wants to know of her pose this frame (where her fingertip is on a misted mirror …), by name */
    marks: Record<string, Vector3 | null>;
}

const mixV = (a: Vector3, b: Vector3, t: number): Vector3 => Vector3.Lerp(a, b, t);
export function mixStand(a: StandPose, b: StandPose, t: number): StandPose {
    if (t <= 0) return a;
    if (t >= 1) return b;
    const sound: Record<string, number> = {};
    for (const k of new Set([...Object.keys(a.sound), ...Object.keys(b.sound)])) sound[k] = lerp(a.sound[k] ?? 0, b.sound[k] ?? 0, t);
    return {
        turn: lerp(a.turn, b.turn, t),
        step: mixV(a.step, b.step, t),
        hips: mixV(a.hips, b.hips, t),
        sway: lerp(a.sway, b.sway, t),
        lean: lerp(a.lean, b.lean, t),
        lean2: lerp(a.lean2, b.lean2, t),
        twist: lerp(a.twist, b.twist, t),
        side: lerp(a.side, b.side, t),
        neck: mixV(a.neck, b.neck, t),
        head: mixV(a.head, b.head, t),
        lift: lerp(a.lift, b.lift, t),
        shoulder: lerp(a.shoulder, b.shoulder, t),
        R: mixHand(a.R, b.R, t),
        L: mixHand(a.L, b.L, t),
        arms: { R: lerp(a.arms.R, b.arms.R, t), L: lerp(a.arms.L, b.arms.L, t) },
        eyes: lerp(a.eyes, b.eyes, t),
        hold: t < 0.5 ? a.hold : b.hold,
        sound,
        marks: t < 0.5 ? a.marks : b.marks
    };
}

/** Her upper body's bend for a pose (what `posed` / `unposed` turn by) */
export interface StandBend {
    q1: Quaternion;
    q2: Quaternion;
    qn: Quaternion;
    qh: Quaternion;
    hips: Vector3;
    /** Her shoulders' own turn (drawn up), or null */
    qs: Record<"R" | "L", Quaternion | null>;
}

/** How much of her head's lift against her bend her neck takes (her head the rest) */
export const NECK_LIFT = 0.5;

export interface HandInfo {
    /** Wrist to middle knuckle, the way the palm faces, index to little knuckle (her rest space), the hand's length */
    along: Vector3;
    palm: Vector3;
    across: Vector3;
    length: number;
}

/** What a room's timelines are written with */
export interface StandKit {
    /** Her size: MMD units per eighteenth of her head's height above the floor (1 for a model of usual size) */
    s: number;
    UP: Vector3;
    /** Standing quietly, her arms her own */
    base(): StandPose;
    bendOf(p: StandPose): StandBend;
    /** A point of her upper body (rest space) where it is in a pose; with `head`, a point of her head */
    posed(v: Vector3, b: StandBend, head?: boolean): Vector3;
    /**
     * The other way: a point of her space back in her upper body's rest space (an elbow's pole is given there); with
     * `side`, in the rest space of that arm (under its shoulder's turn: where the arm is solved)
     */
    unposed(v: Vector3, b: StandBend, side?: "R" | "L"): Vector3;
    /** Where the top of an arm is in a pose (her space): her shoulder drawn up takes it along */
    shoulderAt(p: StandPose, side: "R" | "L"): Vector3 | null;
    /** Her upper arm's and forearm's lengths (shoulder to elbow, elbow to wrist) */
    arm: Record<"R" | "L", { a: number; b: number } | null>;
    /** Rest-space points of her: her head bone, between her eyes, her mouth, her chin, her shoulders (arm roots), her chest */
    rest: { head: Vector3; eyes: Vector3; mouth: Vector3; chin: Vector3; chest: Vector3; shoulder: Record<"R" | "L", Vector3 | null> };
    hand: Record<"R" | "L", HandInfo | null>;
    handLength(side: "R" | "L"): number;
    /** The wrist of a hand whose palm, in its middle, touches `contact` (her space), pointing `along`, its palm facing `palm` */
    wristAt(side: "R" | "L", contact: Vector3, along: Vector3, palm: Vector3): Vector3;
    /** How far a wrist at `at` (her space) is from that shoulder in pose `p`, as a share of her arm (above 1: out of reach) */
    reachOf(side: "R" | "L", at: Vector3, p: StandPose): number;
    /** The wrist of a hand whose middle fingertip is at `tip` */
    wristForTip(side: "R" | "L", tip: Vector3, along: Vector3): Vector3;
    /** The palm of a hand pointing `along` whose thumb side is `thumb` */
    palmFor(side: "R" | "L", along: Vector3, thumb: Vector3): Vector3;
    /** v made square to n (unit) */
    flatten(v: Vector3, n: Vector3): Vector3;
    /** Head turn (yaw + to her left, pitch + up) from her head toward a point in her space */
    lookToward(p: Vector3): { yaw: number; pitch: number };
    /** A point given in the spot's space (where she was put, before `turn` and `step`), in her body's space now */
    local(p: StandPose, v: Vector3): Vector3;
    /** Her neck and head turned toward a point by `k`, as far as a person turns their head (the rest is their eyes) */
    lookAt(p: StandPose, at: Vector3, k: number, extra?: Vector3): void;
    /** A hand placed (IK) by `k`: from her own arm to `hand` */
    place(p: StandPose, side: "R" | "L", hand: HandPose, k: number): void;
    /** You and she are talking now (StandPoser.talking): what she is doing may give way to it */
    talking(): boolean;
    /** Her hand pointing `along` with its palm to `palm`, the wrist at `at`, fingers curled `curl` */
    hand_(side: "R" | "L", at: Vector3, along: Vector3, palm: Vector3, curl: Curl, pole?: Vector3): HandPose;
}

export interface StandActivity {
    timeline: (t: number, T: number) => StandPose;
    /** The shortest it can be (what she takes up has to be put back), and the time it needs to finish once cut short */
    min: number;
    ending: number;
}

export interface StandPoser {
    readonly activity: string;
    readonly time: number;
    readonly length: number;
    readonly done: boolean;
    readonly kit: StandKit;
    /** 0..1: she turns to you (talking, or a look your way); her head leaves what it was doing, her hands slow */
    attention: number;
    /** You and she are talking (a line of hers is up, her answer on its way): more than a look your way */
    talking: boolean;
    readonly pose: StandPose;
    has(a: string): boolean;
    start(a: string, seconds: number): void;
    /** Ends the current one soon (puts things back first) */
    wrapUp(): void;
    update(dt: number): void;
    /** The pose layer: call from the behavior's poseLayer */
    apply(ctx: PoseContext): void;
    readonly debug: { reachable: Record<"R" | "L", number> };
}

export function createStandPoser(stage: Stage, activities: (kit: StandKit) => Record<string, StandActivity>): StandPoser {
    const bones = stage.model!.runtimeBones;
    const names = bones.map((b) => b.name);
    const find = (...ns: string[]): IMmdRuntimeBone | null => {
        for (const n of ns) {
            const b = bones.find((x) => x.name === n);
            if (b) return b;
        }
        return null;
    };
    const restPos = (b: IMmdRuntimeBone | null): Vector3 | null => (b ? b.linkedBone.getAbsoluteInverseBindMatrix().clone().invert().getTranslation() : null);
    const B = {
        center: find("センター", "center"),
        upper: find("上半身", "upper body"),
        upper2: find("上半身2", "上半身２"),
        neck: find("首", "颈", "neck"),
        head: find("頭", "头", "head"),
        legL: find("左足"),
        eyeL: find("左目"),
        eyeR: find("右目"),
        eyes: find("両目")
    };
    const s = (restPos(B.head)?.y ?? 18) / 18;
    const hipRest = restPos(B.legL) ?? V(0, 10.5 * s, 0);
    const headRest = restPos(B.head) ?? V(0, 18 * s, 0);
    const neckRest = restPos(B.neck) ?? headRest.subtract(V(0, 1.2 * s, 0));
    const pivot1 = restPos(B.upper) ?? V(0, hipRest.y + 0.8 * s, 0);
    const pivot2 = restPos(B.upper2) ?? pivot1;
    const eyeL = restPos(B.eyeL);
    const eyeR = restPos(B.eyeR);
    const eyes = eyeL && eyeR ? eyeL.add(eyeR).scale(0.5) : (restPos(B.eyes) ?? headRest.add(V(0, 1.2 * s, -0.5 * s)));
    const mouth = eyes.add(V(0, -0.75 * s, -0.45 * s));
    const chin = eyes.add(V(0, -1.3 * s, -0.25 * s));
    const chest = pivot2.add(V(0, 1.6 * s, -0.7 * s));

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
    const armLen = arms.R ? arms.R.a + arms.R.b : 7 * s;
    const handInfo = (side: "左" | "右"): HandInfo | null => {
        const wrist = restPos(find(side + "手首", side + "手腕"));
        const index = restPos(find(fingerBones(names, side, "人指")[0] ?? ""));
        const little = restPos(find(fingerBones(names, side, "小指")[0] ?? ""));
        // the first joint of the middle finger clear of the wrist (a model may start its fingers at the wrist)
        const middle = wrist ? (fingerBones(names, side, "中指").map((n) => restPos(find(n))).find((p) => !!p && Vector3.Distance(p, wrist) > 0.05 * s) ?? null) : null;
        if (!wrist || !index || !little || !middle) return null;
        const alongRaw = middle.subtract(wrist);
        const across = index.subtract(little).normalize();
        const palm = Vector3.Cross(alongRaw, little.subtract(index))
            .normalize()
            .scale(side === "左" ? 1 : -1);
        return { along: alongRaw.normalize(), palm, across, length: alongRaw.length() };
    };
    const hands = { R: handInfo("右"), L: handInfo("左") };
    interface FingerRig {
        bones: IMmdRuntimeBone[];
        axis: Vector3;
        finger: Finger;
    }
    const fingerRig = (side: "左" | "右"): FingerRig[] => {
        const info = hands[side === "右" ? "R" : "L"];
        const out: FingerRig[] = [];
        for (const f of FINGERS) {
            const bs = fingerBones(names, side, f)
                .map((n) => find(n))
                .filter((b): b is IMmdRuntimeBone => !!b);
            if (bs.length < 2) continue;
            const dir = restPos(bs[bs.length - 1]!)!.subtract(restPos(bs[0]!)!).normalize();
            const axis = Vector3.Cross(dir, info?.palm ?? V(0, -1, 0));
            if (axis.lengthSquared() < 1e-6) continue;
            out.push({ bones: bs, axis: axis.normalize(), finger: f });
        }
        return out;
    };
    const fingers = { R: fingerRig("右"), L: fingerRig("左") };
    const wrists = { R: find("右手首", "右手腕"), L: find("左手首", "左手腕") };
    const fingerTurn = (f: FingerRig, j: number, deg: number, opp: number, along: Vector3): Quaternion => {
        const q = Quaternion.RotationAxis(f.axis, (deg * Math.PI) / 180);
        return f.finger === "親指" && j === 0 && opp !== 0 ? Quaternion.RotationAxis(along, opp).multiply(q) : q;
    };

    // ---------- her body, posed ----------
    // her shoulders: drawn up as she leans on her forearms; her arms are solved below them (as at her desk)
    const shoulderBones = { R: find("右肩"), L: find("左肩") };
    const shoulderJoint = { R: restPos(shoulderBones.R), L: restPos(shoulderBones.L) };
    /** The shoulder's turn that lifts the top of its arm by about `lift` radians, or null */
    const shoulderTurn = (side: "R" | "L", lift: number): Quaternion | null => {
        const arm = arms[side];
        const P = shoulderJoint[side];
        if (!arm || !P || !shoulderBones[side] || Math.abs(lift) < 1e-5) return null;
        const d = arm.S.subtract(P);
        const len = d.length();
        if (len < 1e-4) return null;
        const q = new Quaternion();
        Quaternion.FromUnitVectorsToRef(d.scale(1 / len), d.add(V(0, Math.tan(lift) * len, 0)).normalize(), q);
        return q;
    };
    const bendOf = (p: StandPose): StandBend => ({
        q1: qY(p.twist).multiply(qX(p.lean)).multiply(qZ(-p.side)),
        q2: qX(p.lean2),
        qn: qX(p.lift * NECK_LIFT).multiply(qPYR(p.neck)),
        qh: qX(p.lift * (1 - NECK_LIFT)).multiply(qPYR(p.head)),
        hips: p.hips,
        qs: { R: shoulderTurn("R", p.shoulder), L: shoulderTurn("L", p.shoulder) }
    });
    const turnAbout = (v: Vector3, pivot: Vector3, q: Quaternion): Vector3 => v.subtract(pivot).rotateByQuaternionToRef(q, new Vector3()).add(pivot);
    const posed = (v: Vector3, b: StandBend, head = false): Vector3 => {
        let p = v;
        if (head) {
            p = turnAbout(p, headRest, b.qh);
            p = turnAbout(p, neckRest, b.qn);
        }
        p = turnAbout(p, pivot2, b.q2);
        p = turnAbout(p, pivot1, b.q1);
        return p.add(b.hips);
    };
    const unposed = (v: Vector3, b: StandBend, side?: "R" | "L"): Vector3 => {
        let p = v.subtract(b.hips);
        p = turnAbout(p, pivot1, Quaternion.Inverse(b.q1));
        p = turnAbout(p, pivot2, Quaternion.Inverse(b.q2));
        const qs = side ? b.qs[side] : null;
        if (side && qs) p = turnAbout(p, shoulderJoint[side]!, Quaternion.Inverse(qs));
        return p;
    };
    const shoulderAt = (p: StandPose, side: "R" | "L"): Vector3 | null => {
        const S = arms[side]?.S;
        if (!S) return null;
        const b = bendOf(p);
        const qs = b.qs[side];
        return posed(qs ? turnAbout(S, shoulderJoint[side]!, qs) : S, b);
    };

    const UP = V(0, 1, 0);
    const handLength = (side: "R" | "L"): number => hands[side]?.length ?? 1.1 * s;
    const flatten = (v: Vector3, n: Vector3): Vector3 => {
        const out = v.subtract(n.scale(Vector3.Dot(v, n)));
        return out.lengthSquared() < 1e-8 ? Vector3.Cross(n, Vector3.Right()).normalize() : out.normalize();
    };
    // her arms hanging: where her own standing arms put her wrists (a little out from her thighs)
    const hang = (side: "R" | "L"): HandPose => {
        const S = arms[side]?.S ?? V(side === "R" ? -1.8 * s : 1.8 * s, 14 * s, 0);
        const sign = side === "R" ? -1 : 1;
        return { at: S.add(V(sign * 0.7 * s, -armLen * 0.95, -0.35 * s)), pole: V(sign, 0, 1), wrist: V(0, 0, 0), curl: SHAPE.relaxed };
    };
    const base = (): StandPose => ({
        turn: 0,
        step: V(0, 0, 0),
        hips: V(0, 0, 0),
        sway: 1,
        lean: -0.02,
        lean2: 0,
        twist: 0,
        side: 0,
        neck: V(0, 0, 0),
        head: V(0, 0, 0),
        lift: 0,
        shoulder: 0,
        R: hang("R"),
        L: hang("L"),
        arms: { R: 0, L: 0 },
        eyes: 0,
        hold: {},
        sound: {},
        marks: {}
    });
    const head0 = posed(headRest, bendOf(base()));
    const kit: StandKit = {
        s,
        UP,
        base,
        bendOf,
        posed,
        unposed,
        shoulderAt,
        arm: { R: arms.R ? { a: arms.R.a, b: arms.R.b } : null, L: arms.L ? { a: arms.L.a, b: arms.L.b } : null },
        rest: { head: headRest, eyes, mouth, chin, chest, shoulder: { R: arms.R?.S ?? null, L: arms.L?.S ?? null } },
        hand: hands,
        handLength,
        wristAt: (side, contact, along, palm) => {
            const L = handLength(side);
            return contact.subtract(along.scale(0.45 * L)).subtract(palm.scale(0.16 * L));
        },
        wristForTip: (side, tip, along) => tip.subtract(along.scale(1.85 * handLength(side))),
        reachOf: (side, at, p) => {
            const arm = arms[side];
            return arm ? Vector3.Distance(unposed(at, bendOf(p), side), arm.S) / (arm.a + arm.b) : 0;
        },
        palmFor: (side, along, thumb) => (side === "R" ? Vector3.Cross(along, thumb) : Vector3.Cross(thumb, along)).normalize(),
        flatten,
        lookToward: (p) => {
            const d = p.subtract(head0);
            return { yaw: Math.atan2(-d.x, -d.z), pitch: Math.atan2(d.y, Math.hypot(d.x, d.z)) };
        },
        local: (p, v) => {
            const d = v.subtract(p.step);
            const c = Math.cos(p.turn);
            const sn = Math.sin(p.turn);
            return V(d.x * c - d.z * sn, d.y, d.x * sn + d.z * c);
        },
        lookAt: (p, at, k, extra = V(0, 0, 0)) => {
            const d = at.subtract(head0);
            const yaw = clamp(Math.atan2(-d.x, -d.z) - p.twist, -1.1, 1.1);
            const pitch = clamp(Math.atan2(d.y, Math.hypot(d.x, d.z)), -0.7, 0.5);
            p.neck = mixV(p.neck, V(pitch * 0.4 + extra.x * 0.4, yaw * 0.4 + extra.y * 0.4, extra.z * 0.4), k);
            p.head = mixV(p.head, V(pitch * 0.55 + extra.x * 0.6, yaw * 0.5 + extra.y * 0.6, extra.z * 0.6), k);
        },
        place: (p, side, hand, k) => {
            p[side] = mixHand(p[side], hand, k);
            p.arms = { ...p.arms, [side]: Math.max(p.arms[side], k) };
        },
        hand_: (side, at, along, palm, curl, pole) => ({ at, pole: pole ?? V(side === "R" ? -1 : 1, -0.6, 0.5), wrist: V(0, 0, 0), curl, aim: { along, palm, w: 1 } }),
        talking: () => poser.talking
    };

    const table = activities(kit);
    const first = Object.keys(table)[0] ?? "stand";
    if (!table[first]) table[first] = { timeline: () => base(), min: 1, ending: 0.5 };

    let current = first;
    let time = 0;
    let length = 30;
    let pose = base();
    let from: StandPose | null = null;
    let fade = 1;
    let clock = 0;

    const wristTurn = (side: "R" | "L", h: HandPose, sol: { arm: Quaternion; elbow: Quaternion }, bend: StandBend): Quaternion => {
        const given = qPYR(h.wrist);
        const info = hands[side];
        if (!h.aim || h.aim.w < 1e-3 || !info) return given;
        // the aim in her shoulder's rest space (the arm was solved there)
        const back = Quaternion.Inverse(bend.q1);
        const back2 = Quaternion.Inverse(bend.q2);
        const qs = bend.qs[side];
        const back3 = qs ? Quaternion.Inverse(qs) : Quaternion.Identity();
        const unturn = (v: Vector3): Vector3 =>
            v.rotateByQuaternionToRef(back, new Vector3()).rotateByQuaternionToRef(back2, new Vector3()).rotateByQuaternionToRef(back3, new Vector3()).normalize();
        const along = unturn(h.aim.along);
        const palm = unturn(h.aim.palm);
        palm.subtractInPlace(along.scale(Vector3.Dot(palm, along))).normalize();
        const restPalm = info.palm.subtract(info.along.scale(Vector3.Dot(info.palm, info.along))).normalize();
        const whole = frameRotation(info.along, along, restPalm, palm);
        const wrist = Quaternion.Inverse(sol.arm.multiply(sol.elbow)).multiply(whole);
        return Quaternion.Slerp(given, wrist, Math.min(1, h.aim.w));
    };

    const apply = (ctx: PoseContext): void => {
        const p = pose;
        const look = 1 - poser.attention * 0.85;
        ctx.move(B.center, p.hips);
        const bend = bendOf(p);
        ctx.set(B.upper, bend.q1);
        ctx.set(B.upper2, bend.q2);
        // turned to you, her own head movements give way, but not the lift that keeps her face up while she bends
        // (leaning on a balustrade she would otherwise look at you from under her brows): all of her bend then
        const lift = p.lift * look - Math.min(0, p.lean + p.lean2) * (1 - look);
        ctx.rotate(B.neck, qPYR(p.neck.scale(look)));
        ctx.rotate(B.head, qPYR(p.head.scale(look)));
        // (after them, and after her look your way: about her shoulders' axis, see StandPose.lift)
        ctx.rotateAfter(B.neck, qX(lift * NECK_LIFT));
        ctx.rotateAfter(B.head, qX(lift * (1 - NECK_LIFT)));
        for (const side of ["R", "L"] as const) {
            const arm = arms[side];
            const w = clamp(p.arms[side], 0, 1);
            if (!arm || w < 1e-3) continue;
            const h = p[side];
            // her shoulder drawn up: the arm is solved below it
            if (bend.qs[side]) ctx.set(shoulderBones[side], bend.qs[side]!, w);
            const target = unposed(h.at, bend, side);
            const sol = reach(arm, target, h.pole);
            poser.debug.reachable[side] = Vector3.Distance(target, arm.S) / armLen;
            ctx.set(arm.arm, sol.arm, w);
            ctx.set(arm.elbow, sol.elbow, w);
            ctx.set(wrists[side], wristTurn(side, h, sol, bend), w);
            const along = hands[side]?.along ?? V(1, 0, 0);
            for (const f of fingers[side]) {
                const i = FINGERS.indexOf(f.finger);
                const angles = jointAngles(f.finger, h.curl[i]!, f.bones.length, h.profile?.[f.finger]);
                f.bones.forEach((b, j) => ctx.set(b, fingerTurn(f, j, angles[j]!, h.thumbOpp ?? 0, along), w));
            }
        }
    };

    const poser: StandPoser = {
        get activity(): string {
            return current;
        },
        get time(): number {
            return time;
        },
        get length(): number {
            return length;
        },
        get done(): boolean {
            return time >= length;
        },
        kit,
        attention: 0,
        talking: false,
        get pose(): StandPose {
            return pose;
        },
        debug: { reachable: { R: 0, L: 0 } },
        has: (a) => Object.hasOwn(table, a),
        start(a: string, seconds: number): void {
            if (!table[a]) return;
            from = pose;
            fade = 0;
            current = a;
            time = 0;
            length = Math.max(table[a]!.min, seconds);
        },
        wrapUp(): void {
            time = Math.max(time, length - table[current]!.ending);
        },
        update(dt: number): void {
            time += dt;
            clock += dt;
            fade = Math.min(1, fade + dt / 1.2);
            const next = table[current]!.timeline(Math.min(time, length), length);
            pose = from && fade < 1 ? mixStand(from, next, ease(fade)) : next;
            if (fade >= 1) from = null;
            // breathing, and her weight going slowly from one foot to the other
            const w = pose.sway;
            const shift = Math.sin(clock * 0.31) * 0.6 + Math.sin(clock * 0.13 + 1) * 0.4;
            pose = {
                ...pose,
                lean2: pose.lean2 + 0.012 * Math.sin(clock * 1.6),
                hips: pose.hips.add(V(0.16 * s * shift * w, -0.04 * s * Math.abs(shift) * w, 0)),
                side: pose.side - 0.025 * shift * w
            };
        },
        apply
    };
    pose = table[current]!.timeline(0, length);
    return poser;
}
