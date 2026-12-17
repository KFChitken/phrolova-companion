// She sits on the top edge of another app's window (the rules and the four ways of sitting: shared/ledge.ts; when
// she sits and stands: main/ledge.ts). Here: the poses worked out for the model she wears, the way down onto the edge
// and back up, and the window itself, which is not in her scene: what of her is behind its face and under its top is
// not drawn (you see the real window there), and her clothes rest on a seat under her and stay behind or in front of
// the window's face instead of hanging through it.
//
// Everything is in her own space as she stands on the window: she faces -Z, +X is her left, the window's top is at
// y = 0 (where her feet stood) and its front edge runs along z = 0. Sitting, her hips come down onto that line and a
// little behind it, and her legs hang over the front.
//
// On top of the window (kneeling, squatting, sitting there) all of her is on the window and nothing of her belongs in
// front of it: her picture is not drawn below the window's line at all, the whole pose is tipped back by the little
// her camera looks down on that line (so every knee and toe on the top is seen on it), her clothes get no seat, and
// the long pieces at her waist are put away while she sits (shared/ledge.ts TOP_TUCK).
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { IMmdRuntimeBone } from "babylon-mmd/esm/Runtime/IMmdRuntimeBone";
import { MotionType } from "babylon-mmd/esm/Runtime/Optimized/Physics/Bind/motionType";
import { PhysicsBoxShape } from "babylon-mmd/esm/Runtime/Optimized/Physics/Bind/physicsShape";
import { RigidBody } from "babylon-mmd/esm/Runtime/Optimized/Physics/Bind/rigidBody";
import { RigidBodyConstructionInfo } from "babylon-mmd/esm/Runtime/Optimized/Physics/Bind/rigidBodyConstructionInfo";

import { wrapDegrees } from "../../shared/config";
import {
    CATCH_SEC,
    caughtSeatLift,
    CHANGE_SEC,
    CROUCH_SHARE,
    DROP_SEC,
    EDGE_POSES,
    isLedgePose,
    LEDGE_GRIP,
    LEDGE_HALF,
    LEDGE_POSE_LABELS,
    LEDGE_SPECS,
    LEDGE_WIDE,
    type LedgeArm,
    type LedgeInfo,
    type LedgePhase,
    type LedgePoint,
    type LedgePose,
    type LedgeReport,
    LedgeRide,
    type LedgeSpan,
    type LedgeSpec,
    type LedgeTurn,
    placeOf,
    RIDE_FELT_SEC,
    RIDE_LEAN_DEG,
    SEAT_DROP,
    SEAT_HALF,
    seatLift,
    type Side,
    SIT_SEC,
    STAND_SEC,
    toBodyFrame,
    TOP_POSES,
    TOP_TUCK,
    type V3,
    WALL_DROP,
    WALL_PAST,
    WALL_STEP,
    WALL_THICK
} from "../../shared/ledge";
import { EMOTION_FACES, faceWeights as faceMorphs } from "../../shared/emotionFaces";
import { REST_PACE } from "../../shared/ledgeCloth";
import {
    CALL_BEAT,
    CALL_READY,
    CALL_SEC,
    CLOSE_BEAT,
    CLOSE_SEC,
    type FlowerSide,
    GROW_SEC,
    HOP_CROUCH,
    HOP_DIP,
    HOP_DOWN_SEC,
    HOP_OVER,
    HOP_SEC,
    hopHeight,
    reachFlowers,
    reachTip,
    ROD_BACK,
    ROD_GRIP,
    rodLine,
    rodSpec,
    shaftRadius,
    SPRING_AT,
    wandRoom
} from "../../shared/wand";
import type { FaceOverride, PoseContext } from "./behavior";
import { type Arm, findArm, reach, restPos } from "./conduct";
import type { IdleDirector } from "./idle";
import { attachLedgeCloth } from "./ledgeCloth";
import type { Motion } from "./motion";
import type { Stage } from "./stage";
import { attachWand, type Wand } from "./wand";

const DEG = Math.PI / 180;
const V = (x: number, y: number, z: number): Vector3 => new Vector3(x, y, z);
const v3 = (a: V3): Vector3 => new Vector3(a[0], a[1], a[2]);
const qX = (a: number): Quaternion => Quaternion.RotationAxis(Vector3.Right(), a);
const qY = (a: number): Quaternion => Quaternion.RotationAxis(Vector3.Up(), a);
const qZ = (a: number): Quaternion => Quaternion.RotationAxis(Vector3.Forward(), a);
const rot = (v: Vector3, q: Quaternion): Vector3 => v.rotateByQuaternionToRef(q, new Vector3());
const clamp = (v: number, a: number, b: number): number => Math.min(b, Math.max(a, v));
const smooth = (t: number): number => {
    const k = clamp(t, 0, 1);
    return k * k * (3 - 2 * k);
};
/** Part of `v` square to unit `axis`, unit length */
const orth = (v: Vector3, axis: Vector3): Vector3 => v.subtract(axis.scale(Vector3.Dot(v, axis))).normalize();
/** The rotation that takes direction `from` to `to` and, around it, the plane normal `n0` to `n1` */
function frameRot(from: Vector3, to: Vector3, n0: Vector3, n1: Vector3): Quaternion {
    const q1 = new Quaternion();
    Quaternion.FromUnitVectorsToRef(from, to, q1);
    const turned = rot(n0, q1);
    const angle = Math.atan2(Vector3.Dot(Vector3.Cross(turned, n1), to), Vector3.Dot(turned, n1));
    return Quaternion.RotationAxis(to, angle).multiply(q1);
}
/** The part of `q` that turns about unit `axis` */
function twistOf(q: Quaternion, axis: Vector3): Quaternion {
    const d = q.x * axis.x + q.y * axis.y + q.z * axis.z;
    const tw = new Quaternion(axis.x * d, axis.y * d, axis.z * d, q.w);
    const len = Math.hypot(tw.x, tw.y, tw.z, tw.w);
    return len < 1e-6 ? Quaternion.Identity() : tw.scaleInPlace(1 / len);
}
const turnOf = (a: LedgeTurn): Quaternion => qY(-(a.twist ?? 0) * DEG).multiply(qX(-(a.lean ?? 0) * DEG)).multiply(qZ(-(a.side ?? 0) * DEG));

/** How far each finger curls beside the middle one (the index a little less, the little finger a little more) */
const FINGER_GAIN: Record<string, number> = { 人指: -1, 中指: 0, 薬指: 0.5, 小指: 1 };
const FINGER_CASCADE = 0.25;
const THUMB_CURL = 0.35;
/** Fingers fanned apart: one this far to the side of the middle finger (her scale units) gets the whole spread */
const FAN_REACH = 0.28;
/** On top of a window the pose is tipped back by as much as her camera looks down on the window's line, at most this (degrees) */
const TILT_MAX = 12;
/** Surprise on her face while she holds on to a window that was flung */
const STARTLED_MORPHS = ["びっくり", "驚き", "惊讶", "惊", "surprised"];
/** How far the seat's box and the window's face reach down (her scale units) */
const BELOW = 40;
/** Her window has to show this much of the room her legs need before she sits down */
const ROOM_SHARE = 0.9;
/** She waits this long (s) for her standing motion to fade and her window to grow before she gives up sitting down */
const WAIT_SEC = 1.6;
/** After she lands on the edge: how far her hips dip (her scale units), how far she bows (degrees), for how long (s) */
const SETTLE_DIP = 0.14;
const SETTLE_BOW = 2.5;
const SETTLE_SEC = 0.38;
/** Going from one way of sitting to another, a knee that changes its height lifts this much on the way (her scale units) */
const KNEE_LIFT = 0.9;
/** Her turn is the pose's (facing you) within this many degrees; a turn back this small goes with getting up */
const TURN_NEAR_DEG = 2;
const TURN_EARLY_DEG = 50;
/** On her feet, she is "off" once she has turned back to where she faced, at the latest after this long (s) */
const TURN_BACK_MAX_SEC = 1.5;
/** Her turn is hers again this long after that (ms): the turn back settles first and is not saved as a new one */
const TURN_GRACE_MS = 700;
/** Turned round on her wand faster than this (radians per second), her clothes swing with it: they are not held at rest */
const TURNING_PACE = 0.05;
/** Picked up from sitting and put down, with her window never fitted again: she stands where she stands after this long (s) */
const HUNG_MAX_SEC = 4;
/** Walking up to you from where she sits, her legs swing this much more */
const VISIT_SWING = 1.6;
/** The input bar's bottom is this far (px) below her feet while she sits */
const BAR_BELOW_PX = 58;
/** The input bar's own gap at the bottom of her window (index.html, #chat-input) */
const BAR_GAP_PX = 10;
/**
 * Sitting at the bottom of the screen, nothing of the screen is under her feet for the input bar (the Dock, or her
 * legs go off the screen): its bottom stays this far (px) over the line she sits on
 */
const BAR_OVER_GROUND_PX = 4;
/** Her legs for the mouse: this far to each side of her middle (her scale units) */
const LEGS_HALF = 2.8;
/**
 * From crouching on the window's top to sitting (0..1 of that part, see CROUCH_SHARE): her feet have left the top
 * forward by FEET_OUT_BY and only start down at FEET_DOWN_FROM (so no heel sinks into the window's top); her legs
 * turn from what that takes into the pose's own from LEGS_POSE_FROM on. A foot the pose keeps up on the edge steps
 * over to its place, lifted this much (her scale units).
 */
const FEET_OUT_BY = 0.6;
const FEET_DOWN_FROM = 0.25;
const LEGS_POSE_FROM = 0.4;
const STEP_LIFT = 0.3;
/**
 * On top of the window, on her way down or up, the sole of each foot (the tip of its toes, the bottom of its heel)
 * stays over the top: clear of it by this much at the middle of the way (her scale units). The bottom of her heel is
 * taken straight under her ankle and this far behind it. Her legs turn into the pose's own only from TOP_POSE_FROM on
 * (they are all but there by then).
 */
const SOLE_STEP = 0.35;
const HEEL_BACK = 0.4;
const TOP_POSE_FROM = 0.8;
/** Between two ways of sitting, keeping her arms out of her body comes back this much at the middle of the change */
const ARMS_GUARD_IN_CHANGE = 0.85;
/** Onto her wand: its shaft is under her for her clothes from this far along her spring (0..1) */
const ROD_SEAT_FROM = 0.85;
/**
 * Her beats on her wand: her hand goes up in this long (s), the beat that calls it takes this long after that, and her
 * hand comes down over this share of her spring (or of her hop down)
 */
const BEAT_UP_SEC = 0.3;
const BEAT_SEC = 0.25;
const BEAT_DOWN_SHARE = 0.55;
const NO_ARMS: Record<Side, number> = { L: 0, R: 0 };

interface LegRig {
    leg: IMmdRuntimeBone;
    knee: IMmdRuntimeBone;
    ankle: IMmdRuntimeBone;
    /** Hip joint at rest, thigh / shin / foot lengths */
    H: Vector3;
    l1: number;
    l2: number;
    foot: number;
    /** Rest directions: thigh, shin, foot; the axis the knee bends around */
    d1: Vector3;
    d2: Vector3;
    f0: Vector3;
    e2: Vector3;
    /** Her sole at rest, from the ankle: the tip of her toes, the bottom of her heel */
    sole: Vector3[];
}

interface SolvedArm {
    arm: Quaternion;
    upTwist: Quaternion;
    elbow: Quaternion;
    foreTwist: Quaternion;
    wrist: Quaternion;
}

/** A way of sitting worked out for this model: every bone's rotation, in the order of `slots` */
interface Solved {
    pose: LedgePose;
    spec: LedgeSpec;
    /** On her wand (shared/wand.ts), not a window's edge */
    rod: boolean;
    /** On top of the window (not on its edge), and how far the pose is tipped back for that (degrees) */
    top: boolean;
    tilt: number;
    /** Her centre moved from where it is when she stands on the line */
    move: Vector3;
    rot: Quaternion[];
    /** Her arms holding on to the edge instead (the arm slots only; null elsewhere) */
    grip: (Quaternion | null)[];
    /** On her wand: her right arm in the beat that sends it away (the arm slots only; null elsewhere, or not on it) */
    close: (Quaternion | null)[];
    neck: Quaternion;
    head: Quaternion;
    /** …and her head when she looks straight at you instead */
    neckFront: Quaternion;
    headFront: Quaternion;
    eyes: Quaternion;
    curl: Record<Side, number>;
    spread: Record<Side, number>;
    /** Knee heights (her body's frame), for the lift on the way to another pose */
    kneeY: Record<Side, number>;
    /** Lowest point of her feet (below the line: negative) */
    low: number;
    /** Where her ankles are, as you see her (the window's own space) */
    ankleAt: Record<Side, Vector3>;
    /** Each foot's turn from how it stands, as you see her (her whole body's turn in it) */
    footTurn: Record<Side, Quaternion>;
    /** Which way each knee is bent out from the line of hip and ankle (her body's frame, before her whole body's turn) */
    kneeTo: Record<Side, Vector3>;
}

export interface LedgeOptions {
    motion: Motion;
    /** Her standing motions (null: none loaded, she only stands in her arm pose) */
    idle: IdleDirector | null;
    /** Why she cannot sit down just now (the input bar is open, she is at home, her back is turned), null when she can */
    refuse: () => string | null;
    /** How much she looks at the mouse now (0..1) */
    lookWeight: () => number;
    /** Walking up to you, which she does from where she sits: her head to you, her legs swinging more */
    visiting: () => boolean;
    /** Where her feet are in the window changed (picked up from sitting, her legs hang straight under her) */
    metricsChanged: () => void;
}

export interface Ledge {
    /** Sitting down, sitting, or getting up */
    readonly active: boolean;
    readonly seated: boolean;
    /** Sitting down or getting up: nothing else starts on her just now */
    readonly moving: boolean;
    /** Her turn is the pose's for now: not saved */
    readonly turning: boolean;
    /** How much of the sitting pose is on her (0..1) */
    readonly weight: number;
    readonly pose: LedgePose | null;
    readonly phase: LedgePhase | "waiting" | "dropping";
    /** On her wand (calling it up, on it, or sending it away): carried, she stays on it */
    readonly onWand: boolean;
    /**
     * Sitting on her wand: you may turn her round on it (⌥-drag, two fingers, 转身), and it turns with her, to see her
     * from all round. That turn is her wand's, kept for the next time she sits on it; her own turn standing is not touched
     */
    readonly turnable: boolean;
    poseLayer(ctx: PoseContext): void;
    face(): FaceOverride | null;
    /** How much the pose holds her arms (keeping them out of her body gives way: her hands rest on her own legs) */
    armsPosed(): number;
    /** How far below the line she stood on her feet hang, after she was picked up from sitting (scene units) */
    below(): number;
    /** Under this height in the window (px) clicks go through her: her legs hang over the window's title bar (null: none) */
    clickLine(): number | null;
    /** The cursor (window px) is over her hanging legs */
    overLegs(p: { x: number; y: number }): boolean;
    /** 转身 from the menu while she sits: kept for when she stands again; true when taken */
    turnLater(degrees: number): boolean;
    /** The pointer moved her: she is carried off the edge, her legs let go and hang (on her wand: nothing) */
    lifted(): void;
    /** Off at once, nothing left behind (her window is hidden) */
    reset(): void;
    /** Tests and looking at her in the console */
    debug: {
        info: LedgeInfo;
        state: () => Record<string, unknown>;
        /** Sit / change / stand without the main process */
        sit: (pose: LedgePose, span?: LedgeSpan) => void;
        change: (pose: LedgePose) => void;
        stand: () => void;
        /** Her clothes drawn as the physics has them (false), or at rest and tucked behind the window (true, as always) */
        cloth: (on: boolean) => void;
        /** Where bones are now, in her own space */
        bonesAt: (names: string[]) => Record<string, number[]>;
    };
}

export function attachLedge(stage: Stage, opts: LedgeOptions): Ledge {
    const api = window.companion;
    const model = stage.model!;
    const mesh = stage.mesh!;
    const scene = stage.scene;
    const bones = model.runtimeBones;
    const find = (...ns: string[]): IMmdRuntimeBone | null => {
        for (const n of ns) {
            const b = bones.find((x) => x.name === n);
            if (b) return b;
        }
        return null;
    };
    const B = {
        center: find("センター", "center"),
        lower: find("下半身", "lower body"),
        upper: find("上半身", "upper body"),
        upper1: find("上半身1", "上半身１"),
        upper2: find("上半身2", "上半身２"),
        neck: find("首"),
        head: find("頭", "头"),
        eyes: find("両目"),
        shoulderL: find("左肩"),
        shoulderR: find("右肩")
    };
    const rp = (b: IMmdRuntimeBone | null, fallback: Vector3): Vector3 => (b ? restPos(b) : fallback);
    const s = rp(B.head, V(0, 18, 0)).y / 18 || 1;

    // ---- her skeleton at rest ----
    const legRest = (side: "左" | "右"): LegRig | null => {
        const leg = find(side + "足");
        const knee = find(side + "ひざ", side + "膝");
        const ankle = find(side + "足首");
        const toe = find(side + "つま先");
        if (!leg || !knee || !ankle) return null;
        const H = restPos(leg);
        const K = restPos(knee);
        const A = restPos(ankle);
        const T = toe ? restPos(toe) : A.add(V(0, -1.6 * s, -1.8 * s));
        const d1 = K.subtract(H).normalize();
        return { leg, knee, ankle, H, l1: Vector3.Distance(H, K), l2: Vector3.Distance(K, A), foot: Vector3.Distance(A, T), d1, d2: A.subtract(K).normalize(), f0: T.subtract(A).normalize(), e2: orth(V(-1, 0, 0), d1), sole: [T.subtract(A), V(0, -A.y, HEEL_BACK * s)] };
    };
    const legs: Record<Side, LegRig | null> = { L: legRest("左"), R: legRest("右") };
    const arms: Record<Side, Arm | null> = { L: findArm(bones, "左"), R: findArm(bones, "右") };
    const upperTwist: Record<Side, IMmdRuntimeBone | null> = { L: find("左腕捩"), R: find("右腕捩") };
    const shoulders: Record<Side, IMmdRuntimeBone | null> = { L: B.shoulderL, R: B.shoulderR };
    const handRest = (side: "左" | "右"): { along: Vector3; palm: Vector3 } | null => {
        const w = find(side + "手首");
        const i = find(side + "人指１", side + "人指1");
        const l = find(side + "小指１", side + "小指1");
        const m = find(side + "中指１", side + "中指1");
        if (!w || !i || !l) return null;
        const W = restPos(w);
        const along = (m ? restPos(m) : restPos(i)).subtract(W).normalize();
        const across = restPos(l).subtract(restPos(i));
        // palm side: for the left hand (on +X) the palm faces down at rest when the arm hangs out in a T
        const palm = Vector3.Cross(along, across).normalize().scale(side === "左" ? 1 : -1);
        return { along, palm };
    };
    const hands: Record<Side, { along: Vector3; palm: Vector3 } | null> = { L: handRest("左"), R: handRest("右") };
    interface Finger {
        bone: IMmdRuntimeBone;
        thumb: boolean;
        gain: number;
        /** Fanned apart from the middle finger: which way and how much of the hand's spread its knuckle takes (-1..1; 0: none) */
        fan: number;
    }
    const fingerBones = (side: "左" | "右", hand: { along: Vector3; palm: Vector3 } | null): Finger[] => {
        const all = bones.filter((b) => b.name.startsWith(side) && /(親指|人指|中指|薬指|小指)[０-９0-9]/.test(b.name));
        // where each finger starts along the knuckles, from the middle one
        const across = hand ? Vector3.Cross(hand.along, hand.palm).normalize() : null;
        const middle = all.find((b) => b.name.includes("中指") && /[１1]$/.test(b.name));
        const middleAt = middle && across ? Vector3.Dot(restPos(middle), across) : 0;
        return all.map((bone) => {
            const last = bone.name.charCodeAt(bone.name.length - 1);
            const joint = last >= 0xff10 ? last - 0xff10 : last - 0x30;
            const thumb = bone.name.includes("親指");
            const fan = !thumb && joint === 1 && across ? clamp((Vector3.Dot(restPos(bone), across) - middleAt) / (FAN_REACH * s), -1, 1) : 0;
            return { bone, thumb, gain: (1 + FINGER_CASCADE * (FINGER_GAIN[bone.name.slice(1, 3)] ?? 0)) * (joint === 1 ? 0.85 : joint === 2 ? 1.1 : 0.9), fan };
        });
    };
    const fingers: Record<Side, Finger[]> = { L: fingerBones("左", hands.L), R: fingerBones("右", hands.R) };

    const hipRest = legs.L?.H ?? V(1, 10.5 * s, 0);
    // ---- her wand: its top is this high over her feet (she hops up onto it), and she sits on it now ----
    const rodAt = rodLine(hipRest.y, s);
    let onRod = false;
    let flowers: FlowerSide = 1;
    /** The top of her head as her window is framed for her standing (stage.ts frameCamera) */
    const headTop = rp(B.head, V(0, 18 * s, 0)).y * 1.13;
    const centerRest = rp(B.center, V(0, 8 * s, 0));
    const pivot1 = rp(B.upper, V(0, hipRest.y + 0.8 * s, 0));
    // her spine: the three turns of a pose go to the bones she has (one that is missing gives its turn to the next)
    const spineAll = [
        { bone: B.upper, pivot: rp(B.upper, pivot1) },
        { bone: B.upper1, pivot: rp(B.upper1, pivot1.add(V(0, 1.4 * s, 0))) },
        { bone: B.upper2, pivot: rp(B.upper2, pivot1.add(V(0, 2.6 * s, 0))) }
    ];
    const spineHas = spineAll.map((x) => !!x.bone);
    /** Which of her spine bones takes each of the three turns (-1: none) */
    const spineOf = [0, 1, 2].map((i) => {
        for (let j = i; j < 3; j++) if (spineHas[j]) return j;
        for (let j = i - 1; j >= 0; j--) if (spineHas[j]) return j;
        return -1;
    });
    const spine = spineAll.filter((x) => x.bone) as { bone: IMmdRuntimeBone; pivot: Vector3 }[];
    const spineIndex = [0, 1, 2].map((j) => (spineHas[j] ? spineAll.slice(0, j).filter((x) => x.bone).length : -1));
    const shoulderPivot: Record<Side, Vector3> = { L: rp(B.shoulderL, V(0.17 * s, 17.1 * s, 0.8 * s)), R: rp(B.shoulderR, V(-0.17 * s, 17.1 * s, 0.8 * s)) };

    const ok = !!(B.center && legs.L && legs.R);

    // ---- every bone a pose sets, in one order (so two poses blend bone by bone) ----
    type Part = "body" | "spine" | "arm" | "leg";
    const slots: { bone: IMmdRuntimeBone | null; part: Part; side?: Side }[] = [];
    const slot = (bone: IMmdRuntimeBone | null, part: Part, side?: Side): number => slots.push({ bone, part, ...(side ? { side } : {}) }) - 1;
    const S = {
        center: slot(B.center, "body"),
        lower: slot(B.lower, "body"),
        spine: spine.map((x) => slot(x.bone, "spine")),
        leg: { L: [slot(legs.L?.leg ?? null, "leg"), slot(legs.L?.knee ?? null, "leg"), slot(legs.L?.ankle ?? null, "leg")], R: [slot(legs.R?.leg ?? null, "leg"), slot(legs.R?.knee ?? null, "leg"), slot(legs.R?.ankle ?? null, "leg")] },
        shoulder: { L: slot(B.shoulderL, "arm", "L"), R: slot(B.shoulderR, "arm", "R") },
        arm: {
            L: (["arm", "upTwist", "elbow", "twist", "wrist"] as const).map((k) => slot(k === "upTwist" ? upperTwist.L : (arms.L?.[k] ?? null), "arm", "L")),
            R: (["arm", "upTwist", "elbow", "twist", "wrist"] as const).map((k) => slot(k === "upTwist" ? upperTwist.R : (arms.R?.[k] ?? null), "arm", "R"))
        }
    };

    // ---- a leg: reaching for a point, and the turns of its three bones ----
    /** Thigh and shin directions that bring the ankle to `to` from a hip joint at H, the knee toward `pole` */
    const bendTo = (r: LegRig, H: Vector3, to: Vector3, pole: Vector3): [Vector3, Vector3] => {
        const d = to.subtract(H);
        const len = clamp(d.length(), Math.abs(r.l1 - r.l2) + 0.05, (r.l1 + r.l2) * 0.995);
        const tt = d.normalize();
        const cosA = clamp((r.l1 * r.l1 + len * len - r.l2 * r.l2) / (2 * r.l1 * len), -1, 1);
        const pp = orth(pole, tt);
        const K = H.add(tt.scale(r.l1 * cosA)).add(pp.scale(r.l1 * Math.sqrt(1 - cosA * cosA)));
        return [K.subtract(H).normalize(), H.add(tt.scale(len)).subtract(K).normalize()];
    };
    /** The turns of thigh, knee and ankle for a thigh along u1, a shin along u2 and the foot pointing along F (null: as at rest) */
    const legTurns = (r: LegRig, u1: Vector3, u2: Vector3, F: Vector3 | null): [Quaternion, Quaternion, Quaternion] => {
        // thigh: its direction, and the knee's hinge square to thigh and shin; then the knee about its hinge
        let n = Vector3.Cross(u1, u2);
        n = n.lengthSquared() < 1e-6 ? orth(V(-1, 0, 0), u1) : orth(n.normalize(), u1);
        const q1 = frameRot(r.d1, u1, r.e2, n);
        const t2 = rot(u2, Quaternion.Inverse(q1));
        const a = orth(r.d2, r.e2);
        const b = orth(t2, r.e2);
        const th = Math.atan2(Vector3.Dot(Vector3.Cross(a, b), r.e2), Vector3.Dot(a, b));
        const qk = Quaternion.RotationAxis(r.e2, th);
        const qf = Quaternion.Identity();
        if (F) Quaternion.FromUnitVectorsToRef(r.f0, F, qf);
        return [q1, qk, Quaternion.Inverse(q1.multiply(qk)).multiply(qf)];
    };

    /**
     * An arm reaching for where `as` puts its wrist, the hand turned the way it lies there, in a body posed as `f` has
     * it (the turns of her spine, all of them together, her centre moved, her whole turn undone, her joints by name)
     */
    interface ArmFrame {
        spineQ: Quaternion[];
        chest: Quaternion;
        move: Vector3;
        qYawInv: Quaternion;
        point: (q: LedgePoint) => Vector3;
    }
    const armIn = (f: ArmFrame, side: Side, as: LedgeArm): { sh: Quaternion; arm: SolvedArm | null; wristAt: Vector3 } => {
        const { spineQ, chest, move, qYawInv, point } = f;
        const arm = arms[side];
        const info = hands[side];
        const sx = side === "L" ? 1 : -1;
        const qs = shoulders[side] ? qY(sx * (as.fwd ?? 0) * DEG).multiply(qZ(sx * (as.raise ?? 0) * DEG)) : Quaternion.Identity();
        const target = point(as.wrist);
        if (!arm) return { sh: qs, arm: null, wristAt: target };
        const chain: [Vector3, Quaternion][] = spine.map((x, i) => [x.pivot, spineQ[i]!] as [Vector3, Quaternion]);
        if (shoulders[side]) chain.push([shoulderPivot[side], qs]);
        const Ri = Quaternion.Inverse(chest.multiply(qs));
        let pl = target.subtract(move);
        for (const [P, q] of chain) pl = P.add(rot(pl.subtract(P), Quaternion.Inverse(q)));
        const dir = (a: V3): Vector3 => {
            const d = v3(a).normalize();
            return rot(as.frame === "model" ? rot(d, qYawInv) : d, Ri);
        };
        const sol = reach(arm, pl, dir(as.pole));
        // the upper arm's turn about its own length goes to its twist bone (her shoulder keeps its shape)
        const upTwist = upperTwist[side] ? twistOf(sol.arm, arm.x0) : Quaternion.Identity();
        const armQ = sol.arm.multiply(Quaternion.Inverse(upTwist));
        let foreTwist = Quaternion.Identity();
        let wrist = Quaternion.Identity();
        if (info && arm.wrist) {
            const along = dir(as.along).normalize();
            const palm = dir(as.palm);
            palm.subtractInPlace(along.scale(Vector3.Dot(palm, along))).normalize();
            const restPalm = info.palm.subtract(info.along.scale(Vector3.Dot(info.palm, info.along))).normalize();
            const q1 = new Quaternion();
            Quaternion.FromUnitVectorsToRef(info.along, along, q1);
            const turned = rot(restPalm, q1);
            const ang = Math.atan2(Vector3.Dot(Vector3.Cross(turned, palm), along), Vector3.Dot(turned, palm));
            const whole = Quaternion.RotationAxis(along, ang).multiply(q1);
            const full = Quaternion.Inverse(sol.arm.multiply(sol.elbow)).multiply(whole);
            // the turn about the forearm goes to the forearm's twist bone, the bend stays in the wrist
            foreTwist = arm.twist ? twistOf(full, arm.f0) : Quaternion.Identity();
            wrist = Quaternion.Inverse(foreTwist).multiply(full);
        }
        return { sh: qs, arm: { arm: armQ, upTwist, elbow: sol.elbow, foreTwist, wrist }, wristAt: target };
    };
    const putArm = (out: (Quaternion | null)[], side: Side, r: { sh: Quaternion; arm: SolvedArm | null }): void => {
        out[S.shoulder[side]] = r.sh;
        if (!r.arm) return;
        const [iArm, iUp, iElbow, iFore, iWrist] = S.arm[side] as [number, number, number, number, number];
        out[iArm] = r.arm.arm;
        out[iUp] = r.arm.upTwist;
        out[iElbow] = r.arm.elbow;
        out[iFore] = r.arm.foreTwist;
        out[iWrist] = r.arm.wrist;
    };

    // ---- a pose worked out for her ----
    /**
     * How far her camera looks down on the window's line (degrees). She is looked at level, from a little above that
     * line, so what rests on the window's top behind its front edge would be seen above the line, as if it floated:
     * on top of the window the whole pose is tipped back about the front edge by this much, and every knee, toe and
     * heel on the top is seen on the line. (About 4 degrees in the pet's window while she sits.)
     */
    const tiltNow = (): number => {
        const view = stage.view;
        if (!view || !(view.position.z < 0)) return 0;
        return clamp(Math.atan2(view.centerY, -view.position.z) / DEG, -TILT_MAX, TILT_MAX);
    };
    const solvedPoses = new Map<string, Solved>();
    function solve(pose: LedgePose, rod = onRod): Solved {
        const top = !rod && placeOf(pose) === "top";
        const tilt = top ? Math.round(tiltNow() * 20) / 20 : 0;
        const key = `${pose}@${tilt}${rod ? "@rod" : ""}`;
        const had = solvedPoses.get(key);
        if (had) return had;
        // (on her wand: its top is the line, up where she hops to; her hands round its shaft)
        const sp = rod ? rodSpec(pose) : LEDGE_SPECS[pose];
        const lineY = rod ? rodAt : 0;
        const move = V((sp.hip.x ?? 0) * s, sp.hip.up * s - hipRest.y + lineY, sp.hip.back * s - hipRest.z);
        const qYaw = qY(-sp.yaw * DEG);
        const qYawInv = Quaternion.Inverse(qYaw);
        // (the pose is worked out upright; tipped back as a whole at the end)
        const tip = qX(tilt * DEG);
        const c = centerRest.add(move);
        /** A point given as you see it (the window's own space), in her body's frame before her whole body's turn */
        const fromM = (p: Vector3): Vector3 => rot(p.subtract(c), qYawInv).add(c);
        const anchors: Record<string, Vector3> = {};
        const point = (q: LedgePoint): Vector3 => {
            const add = v3(q.add).scale(s);
            if (q.of === "edge") return fromM(V(c.x + add.x, lineY + add.y, add.z));
            const a = anchors[q.of];
            if (!a) throw new Error(`ledge pose ${pose}: no point ${q.of}`);
            return a.add(add);
        };
        const rotOut: Quaternion[] = slots.map(() => Quaternion.Identity());
        rotOut[S.center] = qYaw;
        // her spine
        const turns = sp.spine.map(turnOf);
        const spineQ = spine.map(() => Quaternion.Identity());
        turns.forEach((q, i) => {
            const at = spineOf[i]!;
            if (at >= 0) spineQ[spineIndex[at]!] = spineQ[spineIndex[at]!]!.multiply(q);
        });
        spineQ.forEach((q, i) => (rotOut[S.spine[i]!] = q));
        const chest = spineQ.reduce((a, q) => a.multiply(q), Quaternion.Identity());

        // her legs: thigh and shin directions, or by reaching for where the ankle goes
        const kneeY: Record<Side, number> = { L: 0, R: 0 };
        const ankleAt: Record<Side, Vector3> = { L: Vector3.Zero(), R: Vector3.Zero() };
        const toeAt: Record<Side, Vector3> = { L: Vector3.Zero(), R: Vector3.Zero() };
        const kneeTo: Record<Side, Vector3> = { L: V(0, 0, -1), R: V(0, 0, -1) };
        const footOwn: Record<Side, Quaternion> = { L: Quaternion.Identity(), R: Quaternion.Identity() };
        let low = 0;
        for (const side of sp.order) {
            const r = legs[side];
            const ls = sp.legs[side];
            if (!r) continue;
            const H = r.H.add(move);
            anchors["hip" + side] = H;
            const shinDir = ls.model?.shin ? toBodyFrame(ls.model.shin, sp.yaw) : ls.shin;
            const footDir = ls.model?.foot ? toBodyFrame(ls.model.foot, sp.yaw) : ls.foot;
            let u1: Vector3;
            let u2: Vector3;
            if (!ls.thigh && !ls.knee && ls.ankle) {
                [u1, u2] = bendTo(r, H, point(ls.ankle), v3(ls.pole ?? [0, 0, -1]));
            } else {
                u1 = ls.thigh ? v3(ls.thigh).normalize() : ls.knee ? point(ls.knee).subtract(H).normalize() : V(0, -1, 0);
                const K = H.add(u1.scale(r.l1));
                u2 = shinDir ? v3(shinDir).normalize() : ls.ankle ? point(ls.ankle).subtract(K).normalize() : V(0, -1, 0);
            }
            const K = H.add(u1.scale(r.l1));
            const A = K.add(u2.scale(r.l2));
            const F = footDir ? v3(footDir).normalize() : null;
            const T = A.add((F ?? r.f0).scale(r.foot));
            anchors["knee" + side] = K;
            anchors["ankle" + side] = A;
            anchors["toe" + side] = T;
            kneeY[side] = K.y;
            ankleAt[side] = rot(A.subtract(c), qYaw).add(c);
            toeAt[side] = rot(T.subtract(c), qYaw).add(c);
            const along = A.subtract(H).normalize();
            const bent = K.subtract(H);
            bent.subtractInPlace(along.scale(Vector3.Dot(bent, along)));
            if (bent.lengthSquared() > 1e-4) kneeTo[side] = bent.normalize();
            if (F) Quaternion.FromUnitVectorsToRef(r.f0, F, footOwn[side]);
            low = Math.min(low, A.y, T.y);
            const [iLeg, iKnee, iAnkle] = S.leg[side] as [number, number, number];
            [rotOut[iLeg], rotOut[iKnee], rotOut[iAnkle]] = legTurns(r, u1, u2, F);
        }

        // her arms: the wrist where the pose puts it, the hand turned the way it lies there
        const frame: ArmFrame = { spineQ, chest, move, qYawInv, point };
        const solveArm = (side: Side, as: LedgeArm): { sh: Quaternion; arm: SolvedArm | null; wristAt: Vector3 } => armIn(frame, side, as);
        for (const side of sp.armOrder) {
            const r = solveArm(side, sp.arms[side]);
            anchors["wrist" + side] = r.wristAt;
            putArm(rotOut, side, r);
        }
        // (on top of the window the edge is too far in front of her to hold on to: her arms stay where they are)
        const grip: (Quaternion | null)[] = slots.map(() => null);
        if (!top) for (const side of ["L", "R"] as const) putArm(grip, side, solveArm(side, (rod ? ROD_GRIP : LEDGE_GRIP)[side]));
        const close: (Quaternion | null)[] = slots.map(() => null);
        if (rod) putArm(close, "R", solveArm("R", CLOSE_BEAT));

        // her head as you see it, whatever her body and chest are turned to; and looking straight at you
        const qBodyInv = Quaternion.Inverse(tip.multiply(qYaw));
        const headFor = (want: Quaternion): { neck: Quaternion; head: Quaternion } => {
            const Q = Quaternion.Inverse(chest).multiply(qBodyInv.multiply(want));
            if (!B.neck) return { neck: Quaternion.Identity(), head: Q };
            const neck = Quaternion.Slerp(Quaternion.Identity(), Q, sp.head.share ?? 0.45).multiply(qX(-sp.head.jut * DEG));
            return { neck, head: Quaternion.Inverse(neck).multiply(Q) };
        };
        const posed = headFor(turnOf({ twist: sp.head.yaw, lean: sp.head.pitch, side: sp.head.roll }));
        const front = headFor(turnOf({ lean: sp.head.pitch * 0.5 }));
        if (tilt) {
            // the whole of her about the window's front edge: her centre goes round it, and turns with it
            const E = V(c.x, 0, 0);
            const tipped = (p: Vector3): Vector3 => E.add(rot(p.subtract(E), tip));
            move.addInPlace(tipped(c).subtract(c));
            rotOut[S.center] = tip.multiply(qYaw);
            low = 0;
            for (const side of ["L", "R"] as const) {
                ankleAt[side] = tipped(ankleAt[side]);
                toeAt[side] = tipped(toeAt[side]);
                low = Math.min(low, ankleAt[side].y, toeAt[side].y);
            }
        }
        const out: Solved = {
            pose,
            spec: sp,
            rod,
            top,
            tilt,
            move,
            rot: rotOut,
            grip,
            close,
            neck: posed.neck,
            head: posed.head,
            neckFront: front.neck,
            headFront: front.head,
            eyes: qY(-(sp.eyes?.yaw ?? 0) * DEG).multiply(qX(-(sp.eyes?.pitch ?? 0) * DEG)),
            curl: { L: sp.arms.L.curl, R: sp.arms.R.curl },
            spread: { L: sp.arms.L.spread ?? 0, R: sp.arms.R.spread ?? 0 },
            kneeY,
            low,
            ankleAt,
            footTurn: { L: rotOut[S.center]!.multiply(footOwn.L), R: rotOut[S.center]!.multiply(footOwn.R) },
            kneeTo
        };
        // (one for each way of sitting, and for each tilt her window has had: a handful)
        if (solvedPoses.size >= 32) solvedPoses.clear();
        solvedPoses.set(key, out);
        return out;
    }

    // ---- what the main process is told about her ----
    const info: LedgeInfo = { ok: false, top: false, hang: 0, legs: 0, half: LEDGE_HALF * s, wide: LEDGE_WIDE * s };
    if (ok) {
        try {
            // (her window is the same on the edge and on top: the room is what the edge takes, where her legs hang)
            let low = 0;
            let up = Infinity;
            for (const p of EDGE_POSES) {
                low = Math.min(low, solve(p).low);
                up = Math.min(up, LEDGE_SPECS[p].hip.up);
            }
            info.ok = true;
            // her shoes reach a little below her toe bones; picked up, her legs hang straight from where her hips were
            info.legs = -low + 0.8 * s;
            info.hang = Math.max(info.legs, hipRest.y - up * s) + 0.6 * s;
        } catch (err) {
            console.warn("[坐窗沿] 这个模型摆不出坐姿，她在窗口上照旧站着", err);
        }
        if (info.ok) {
            try {
                for (const p of TOP_POSES) solve(p);
                info.top = true;
            } catch (err) {
                console.warn("[坐窗沿] 这个模型摆不出窗口顶上的姿势，她只坐窗沿", err);
            }
            try {
                // on her wand: the four ways her legs hang, and her happy one
                for (const p of [...EDGE_POSES, "charm"] as const) solve(p, true);
                // (sitting on it her head is HOP_UP higher than standing, and on the way a hop higher still)
                const room = wandRoom();
                info.rod = { line: rodAt, up: room.up * s, half: room.half * s, reach: reachFlowers() * s };
            } catch (err) {
                console.warn("[法杖] 这个模型在法杖上摆不出坐姿", err);
            }
        }
    } else console.info("[坐窗沿] 模型缺腿或センター骨骼，她在窗口上照旧站着");
    api.ledge.info(info);

    // ---- her legs' IK: off while a pose places them outright ----
    const ikIndexes = bones.filter((b) => /足ＩＫ|足IK|つま先ＩＫ|つま先IK/.test(b.name) && b.ikSolverIndex >= 0).map((b) => b.ikSolverIndex);
    let ikWas: number[] | null = null;
    const legIk = (on: boolean): void => {
        const st = model.ikSolverStates;
        if (!on) {
            ikWas ??= ikIndexes.map((i) => st[i] ?? 1);
            for (const i of ikIndexes) st[i] = 0;
        } else if (ikWas) {
            ikIndexes.forEach((i, n) => (st[i] = ikWas![n] ?? 1));
            ikWas = null;
        }
    };

    // ---- between the window's movement and her model: picked up from sitting, her legs hang from where her hips were ----
    const seatRoot = mesh.parent as TransformNode | null;
    const dropNode = new TransformNode("ledge-drop", scene);
    dropNode.parent = seatRoot;
    mesh.parent = dropNode;

    // ---- her wand under her seat (renderer/wand.ts): read from her kit once the main process says where it is. It turns
    // with her (turnNode): on it you can turn her round like a figure on a turntable, and her wand comes round with her ----
    const turnNode = new TransformNode("ledge-turn", scene);
    turnNode.parent = seatRoot;
    const wand: Wand = attachWand(scene, turnNode, s);
    /** How far round she sits on her wand (degrees, as her own turn: positive = her face toward the right of the screen) */
    let wandTurn = 0;
    /** Her turn in the last frame (radians), to tell when she is being turned round on her wand */
    let lastYaw = 0;
    let turnPace = 0;
    api.wand.onKit((dir) => {
        if (dir) void wand.load(dir).then((ok) => api.wand.loaded(ok));
    });
    /** Calling it up (s since she began; null: not now), and sending it away (s since she was asked to get up) */
    let callFor: number | null = null;
    let closeFor: number | null = null;
    /** Her right arm calling it up, standing: in front of her, and in the beat (the arm slots only), worked out once */
    let callArms: { ready: (Quaternion | null)[]; beat: (Quaternion | null)[] } | null = null;
    const callArm = (): { ready: (Quaternion | null)[]; beat: (Quaternion | null)[] } => {
        if (callArms) return callArms;
        const joints: Record<string, Vector3> = { hipL: legs.L?.H ?? V(1 * s, 10.5 * s, 0), hipR: legs.R?.H ?? V(-1 * s, 10.5 * s, 0) };
        const standing: ArmFrame = {
            spineQ: spine.map(() => Quaternion.Identity()),
            chest: Quaternion.Identity(),
            move: Vector3.Zero(),
            qYawInv: Quaternion.Identity(),
            point: (q) => (joints[q.of] ?? V(0, rodAt, 0)).add(v3(q.add).scale(s))
        };
        const ready: (Quaternion | null)[] = slots.map(() => null);
        const beat: (Quaternion | null)[] = slots.map(() => null);
        putArm(ready, "R", armIn(standing, "R", CALL_READY));
        putArm(beat, "R", armIn(standing, "R", CALL_BEAT));
        callArms = { ready, beat };
        return callArms;
    };
    /**
     * Picked up from sitting (or the window gone from under her): how far below where she stands her model ends up
     * (scene units; 0: not). Her hips stay where they were on the edge and her legs straighten under them; the main
     * process hears where her feet are now (metricsChanged) and, once she has landed, fits her window again: then she
     * stands where she stands, as always. `hungFor`: how long she has been down and still like this (s).
     */
    let hung = 0;
    let hungFor = 0;
    const setHung = (h: number): void => {
        if (h === hung) return;
        hung = h;
        hungFor = 0;
        if (h === 0) dropNode.position.y = 0;
        opts.metricsChanged();
    };

    // ---- her clothes as they are drawn while the window's face is in her scene: at rest once she sits still, and
    // gone behind the face from the first link that is behind it (ledgeCloth.ts) ----
    const cloth = stage.physicsRuntime && stage.bodyModes ? attachLedgeCloth(model, scene, stage.bodyModes, s) : null;

    // ---- the window: what is behind its face and under its top is not drawn ----
    let span: LedgeSpan = { left: -1e4, right: 1e4, height: 1e4 };
    let holdOut: Mesh | null = null;
    let holdOutOn = false;
    const worldPerPx = (): number => Math.max(1e-4, opts.motion.metrics().worldPerPx);
    /**
     * The window's left and right ends from her middle and how far down it goes (scene units). She faces you, so the
     * scene's +X (her left) is the right of the screen: the window's left end is at a negative x.
     */
    const spanUnits = (): { xl: number; xr: number; down: number } => {
        const k = worldPerPx();
        return { xl: clamp(span.left * k, -400 * s, 0), xr: clamp(span.right * k, 0, 400 * s), down: clamp(span.height * k, 1 * s, 2 * BELOW * s) };
    };
    const herMeshes = (): Mesh[] => [mesh, ...mesh.getChildMeshes(false)] as Mesh[];
    function showHoldOut(on: boolean): void {
        if (!on) {
            cloth?.off();
            if (!holdOutOn) return;
            holdOutOn = false;
            holdOut?.setEnabled(false);
            for (const m of herMeshes()) m.renderingGroupId = 0;
            return;
        }
        if (!holdOut) {
            const mat = new StandardMaterial("ledge-holdout", scene);
            mat.disableLighting = true;
            mat.disableColorWrite = true;
            mat.backFaceCulling = false;
            holdOut = CreateBox("ledge-holdout", { size: 1 }, scene);
            holdOut.material = mat;
            holdOut.isPickable = false;
            // drawn before her, into the depth buffer only: nothing of her shows through it, and the page stays clear
            // there (you see the real window)
            holdOut.renderingGroupId = 0;
            holdOut.parent = seatRoot;
        }
        const { xl, xr, down } = spanUnits();
        holdOut.scaling.set(Math.max(0.01, xr - xl), down, 0.1 * s);
        holdOut.position.set((xl + xr) / 2, -down / 2, 0.05 * s);
        holdOut.setEnabled(true);
        // every time: parts of her shown since (隐藏部件) are drawn after it too
        for (const hers of herMeshes()) hers.renderingGroupId = 1;
        if (!holdOutOn) scene.setRenderingAutoClearDepthStencil(1, false, false, false);
        holdOutOn = true;
    }
    const setSpan = (sp: LedgeSpan): void => {
        if (![sp.left, sp.right, sp.height].every(Number.isFinite)) return;
        span = sp;
        if (sp.wand) {
            flowers = sp.wand;
            wand.place(rodAt, flowers);
        }
        if (holdOutOn) showHoldOut(true);
    };

    // ---- on top of the window: nothing of her is drawn below its line ----
    /** The window's top in her window (px from its top): where her feet stood */
    const linePx = (): number => opts.motion.metrics().footRatio * window.innerHeight;
    /**
     * She kneels or sits ON the window there, and what hangs from her (a skirt panel, a ribbon) would show in front
     * of the real window's title bar. While this is on, her picture stops at the line: everything of the scene is
     * drawn only above it (the frame is cleared whole before, so the part below stays empty, for the mouse too).
     */
    let cut = false;
    const engine = stage.engine;
    scene.onBeforeDrawPhaseObservable.add(() => {
        if (!cut) return;
        const height = engine.getRenderHeight();
        const line = clamp(Math.round((linePx() * height) / Math.max(1, window.innerHeight)), 0, height);
        engine.enableScissor(0, height - line, engine.getRenderWidth(), line);
    });
    scene.onAfterDrawPhaseObservable.add(() => {
        if (cut) engine.disableScissor();
    });

    // ---- on top of the window: what hangs from her waist is put away (shared/ledge.ts TOP_TUCK) ----
    interface Tucked {
        /** The chain's bones from its root on, and the rigid bodies that move them */
        links: IMmdRuntimeBone[];
        bodies: number[];
        /** Which way the chain points at rest (root to its far end), and where it is put (as you see her) */
        rest: Vector3;
        dir: Vector3;
        /** How each link was turned (by the cloth simulation) when it was taken from it; null: it is the simulation's */
        from: Quaternion[] | null;
    }
    const tucks: Tucked[] = [];
    for (const t of TOP_TUCK) {
        const named = new RegExp(t.bones);
        const hit = new Set(bones.filter((b) => named.test(b.name)));
        for (const root of hit) {
            if (root.parentBone && hit.has(root.parentBone)) continue;
            const links = [root];
            const walk = (b: IMmdRuntimeBone): void => {
                for (const child of b.childBones) {
                    if (!hit.has(child)) continue;
                    links.push(child);
                    walk(child);
                }
            };
            walk(root);
            if (links.length < 2) continue;
            const at = restPos(root);
            let far = at;
            for (const b of links) {
                const p = restPos(b);
                if (Vector3.DistanceSquared(p, at) > Vector3.DistanceSquared(far, at)) far = p;
            }
            tucks.push({ links, bodies: links.flatMap((b) => [...b.rigidBodyIndices]), rest: far.subtract(at).normalize(), dir: v3(t.dir).normalize(), from: null });
        }
    }
    const boneWorld = new Matrix();
    /** A bone's turn in her model's space, as it was last worked out (identity for none) */
    const turnOfBone = (b: IMmdRuntimeBone | null): Quaternion => {
        const q = Quaternion.Identity();
        if (b) Matrix.FromArrayToRef(b.worldMatrix, 0, boneWorld).decompose(undefined, q);
        return q;
    };
    /**
     * Put away by `k` (0: as the simulation left them .. 1: where they are kept). Their rigid bodies follow the bones
     * meanwhile instead of moving them (said every frame: the model's own switches must not bring them back).
     */
    function tuck(ctx: PoseContext, k: number): void {
        const states = model.rigidBodyStates;
        for (const tk of tucks) {
            for (const i of tk.bodies) states[i] = 0;
            const root = tk.links[0]!;
            const parent = turnOfBone(root.parentBone);
            tk.from ??= tk.links.map((b) => Quaternion.Inverse(turnOfBone(b.parentBone)).multiply(turnOfBone(b)));
            const to = new Quaternion();
            Quaternion.FromUnitVectorsToRef(tk.rest, rot(tk.dir, Quaternion.Inverse(parent)).normalize(), to);
            ctx.set(root, Quaternion.Slerp(tk.from[0]!, to, k));
            // straight from its root on
            for (let i = 1; i < tk.links.length; i++) ctx.set(tk.links[i]!, Quaternion.Slerp(tk.from[i]!, Quaternion.Identity(), k));
        }
    }
    /** Back to the cloth simulation, from where they are */
    function untuck(): void {
        const states = model.rigidBodyStates;
        for (const tk of tucks) {
            if (!tk.from) continue;
            for (const i of tk.bodies) states[i] = 1;
            tk.from = null;
        }
    }

    // ---- the window for her clothes: a seat under her hips and the window's face, moved with her every frame ----
    interface Box {
        body: RigidBody;
        shape: PhysicsBoxShape;
        key: string;
    }
    let seatBox: Box | null = null;
    let wallBox: Box | null = null;
    /** Where they are now: the face and the seat this far above their place (her scale units; null: away) */
    let bodiesLift: number | null = null;
    let seatUp: number | null = null;
    const rootWorld = new Matrix();
    const boxWorld = new Matrix();
    function makeBox(half: Vector3, friction: number, key: string, centre: Vector3): Box | null {
        const runtime = stage.physicsRuntime;
        if (!runtime || stage.looseGroup < 0) return null;
        let ci: RigidBodyConstructionInfo | null = null;
        try {
            const shape = new PhysicsBoxShape(runtime, half);
            ci = new RigidBodyConstructionInfo(runtime.wasmInstance);
            ci.shape = shape;
            Matrix.TranslationToRef(centre.x, centre.y, centre.z, boxWorld);
            ci.setInitialTransform(boxWorld.multiply(rootWorld));
            ci.motionType = MotionType.Kinematic;
            ci.mass = 0;
            ci.friction = friction;
            ci.restitution = 0;
            ci.disableDeactivation = true;
            ci.collisionGroup = 1 << stage.looseGroup;
            ci.collisionMask = 0xffff;
            const body = new RigidBody(runtime, ci);
            runtime.addRigidBodyToGlobal(body);
            return { body, shape, key };
        } catch (err) {
            console.warn("[坐窗沿] 给衣服垫的座位加不进物理", err);
            return null;
        } finally {
            // (it holds on to the shape until it is disposed of. Left to the garbage collector, a box that is dropped
            // again soon after it was made could not give its shape back: "Cannot dispose shape while it still has
            // references", seen on the Mac while a window was being resized under her)
            ci?.dispose();
        }
    }
    function dropBox(b: Box | null): null {
        const runtime = stage.physicsRuntime;
        if (b && runtime) {
            try {
                runtime.removeRigidBodyFromGlobal(b.body);
                b.body.dispose();
                b.shape.dispose();
            } catch (err) {
                console.warn("[坐窗沿] 座位的物理拿不掉", err);
            }
        }
        return null;
    }
    function removeBodies(): void {
        seatBox = dropBox(seatBox);
        wallBox = dropBox(wallBox);
        bodiesLift = null;
        seatUp = null;
    }
    /**
     * The window's face `lift` above where it belongs and the seat `seat` above its place (her scale units); a face
     * that is null = both away, a seat that is null = the face alone.
     */
    function placeBodies(spec: LedgeSpec, lift: number | null, seat: number | null = lift): void {
        if (lift === null || !spec.seat || !stage.physicsRuntime || stage.looseGroup < 0 || !seatRoot) {
            if (seatBox || wallBox) removeBodies();
            return;
        }
        bodiesLift = lift;
        seatUp = seat;
        rootWorld.copyFrom(seatRoot.computeWorldMatrix(true));
        const below = BELOW * s;
        const up = lift * s;
        const { xl, xr } = spanUnits();
        // The seat is only as wide as her hips (on a ledge as wide as the window her long straps lie flat along it
        // like sticks), and its top is a little UNDER the line she sits on: seen slightly from above, cloth lying at
        // the line itself shows as a pale band along it.
        const depth = spec.seat.depth * s;
        const seatHalf = V(SEAT_HALF * s, below / 2, depth / 2);
        const seatAt = V(0, -SEAT_DROP * s + (seat ?? 0) * s - below / 2, depth / 2);
        const seatKey = `seat:${depth.toFixed(2)}`;
        if (seatBox && (seat === null || seatBox.key !== seatKey)) seatBox = dropBox(seatBox);
        if (seat !== null) seatBox ??= makeBox(seatHalf, 0.8, seatKey, seatAt);
        // The window's face, its whole width, up to just under the line: cloth beside the seat falls behind it and
        // stays out of sight, and cloth that comes over the front leaves the window at its top edge, not under it.
        const thick = (WALL_THICK * s) / 2;
        // (as wide as the window and WALL_PAST more to each side, to the next WALL_STEP: resized under her, the window
        // would otherwise have its face rebuilt every frame, and cloth resting against a body that is new each frame
        // never comes to rest. Where the wall reaches past the window's end nothing shows: it only keeps cloth on the
        // side of the face it hangs on)
        const wallStep = WALL_STEP * s;
        const wallHalf = V(Math.ceil(((xr - xl) / 2 + WALL_PAST * s) / wallStep) * wallStep, below / 2, thick);
        const wallAt = V((xl + xr) / 2, -WALL_DROP * s + up - below / 2, thick);
        const wallKey = `wall:${wallHalf.x.toFixed(1)}:${thick.toFixed(2)}`;
        if (wallBox && wallBox.key !== wallKey) wallBox = dropBox(wallBox);
        wallBox ??= makeBox(wallHalf, 0.3, wallKey, wallAt);
        for (const [b, at] of [[seatBox, seatAt], [wallBox, wallAt]] as const) {
            if (!b) continue;
            Matrix.TranslationToRef(at.x, at.y, at.z, boxWorld);
            b.body.setTransformMatrix(boxWorld.multiply(rootWorld));
        }
    }

    /** On her wand: its shaft for her clothes to rest on, from its tip to its flowers (null: away) */
    function placeRod(on: boolean): void {
        if (!on || !stage.physicsRuntime || stage.looseGroup < 0 || !seatRoot) {
            if (seatBox || wallBox) removeBodies();
            return;
        }
        if (wallBox) wallBox = dropBox(wallBox);
        // (turned round with her on it: where it is drawn)
        rootWorld.copyFrom(turnNode.computeWorldMatrix(true));
        const r = shaftRadius() * s;
        const tip = -reachTip() * s;
        const toFlowers = (reachFlowers() - 5.6) * s;
        const lo = flowers === 1 ? tip : -toFlowers;
        const hi = flowers === 1 ? toFlowers : -tip;
        const half = V((hi - lo) / 2, r, r);
        const at = V((lo + hi) / 2, rodAt - r, ROD_BACK * s);
        const key = `rod:${half.x.toFixed(2)}:${flowers}`;
        if (seatBox && seatBox.key !== key) seatBox = dropBox(seatBox);
        seatBox ??= makeBox(half, 0.8, key, at);
        if (!seatBox) return;
        Matrix.TranslationToRef(at.x, at.y, at.z, boxWorld);
        seatBox.body.setTransformMatrix(boxWorld.multiply(rootWorld));
        bodiesLift = seatUp = 0;
    }

    // ---- where she is in sitting down and getting up ----
    type Phase = LedgePhase | "waiting" | "dropping";
    let phase: Phase = "off";
    /** The request being answered */
    let reqId = 0;
    /** How far down she is: 0 standing .. 1 seated (linear in time), and that eased */
    let u = 0;
    let w = 0;
    let waited = 0;
    let seatedFor = 0;
    /** The pose she is in or going to, the one she comes from, and how far along that change is */
    let cur: Solved | null = null;
    let fromRot: Quaternion[] | null = null;
    let fromMove = new Vector3();
    let fromHead: { neck: Quaternion; head: Quaternion; eyes: Quaternion } | null = null;
    let fromCurl: Record<Side, number> = { L: 0.3, R: 0.3 };
    let fromKnee: Record<Side, number> = { L: 0, R: 0 };
    let change = 1;
    /** Her clothes' seat belongs to the pose once the change to it is done (s since) */
    let poseFor = 0;
    /**
     * Dropping: the weight she had when she was picked up, and what keeps her hips where they were while the pose
     * lets go: her model's height (dropNode) plus the pose's own way down at that weight
     */
    let dropFrom = 0;
    let dropHold = 0;
    let dropMoveY = 0;
    /**
     * Caught: let go with her legs still hanging in front of a window, she came down with her seat on its edge and
     * the pose comes back where she is (from this weight, her model from this height). `caughtSeat`: her clothes'
     * seat is still coming up under her from below (she did not come down onto it from standing), `caughtFor`
     * seconds after she was let go.
     */
    let catching = false;
    /** Asked to get up while she was still coming back onto the edge: she does once she is on it (the request's id) */
    let standAfterCatch: number | null = null;
    let catchW0 = 0;
    let catchY0 = 0;
    let caughtSeat = false;
    let caughtFor = 0;
    /** Her own turn (degrees), given back when she stands; meanwhile her turn is the pose's and is not saved */
    let faced = 0;
    let turning = false;
    let turnTimer: number | undefined;
    /** On her feet again and turning back to where she faced: "off" is told once she is there (a walk starts from her own turn) */
    let offPending: { refused?: string } | null = null;
    let offWaited = 0;
    const degreesNow = (): number => (-opts.motion.yaw * 180) / Math.PI;
    /** Looking at the mouse and walking up to you (smoothed), the window's ride, her hold on the edge */
    let lookK = 0;
    let visitK = 0;
    const ride = new LedgeRide();
    let lean = 0;
    let grip = 0;
    let startled = 0;
    let pace = 0;
    /**
     * How far her window was moved since the last frame (screen px), and when that frame was. Read from the moves
     * the main process reports, not from the scene's follow of them: that smooths them and leaves a long step out as
     * a jump, which is exactly the window being flung.
     */
    const rode = { x: 0, y: 0 };
    let winAt: { x: number; y: number } | null = null;
    let rodeAt = 0;
    api.onPos((p) => {
        // (back to the corner or onto another screen is not a ride)
        if (winAt && !p.jump) {
            rode.x += p.x - winAt.x;
            rode.y += p.y - winAt.y;
        }
        winAt = { x: p.x, y: p.y };
    });
    let clock = 0;
    const startledMorph = STARTLED_MORPHS.find((n) => stage.morphNames.includes(n)) ?? null;
    const faceWeights = new Map<string, number>();
    const faceOver: FaceOverride = { weights: faceWeights, holdBlink: false };
    /** A way of sitting's own face (LedgeSpec.face) on this model, worked out once: morph → weight */
    const poseFaces = new Map<string, Map<string, number>>();
    const poseFace = (name: NonNullable<LedgeSpec["face"]>): Map<string, number> => {
        let f = poseFaces.get(name);
        if (!f) poseFaces.set(name, (f = faceMorphs(EMOTION_FACES[name], (n) => stage.morphNames.includes(n))));
        return f;
    };
    /** The face of the way she sat before a change of pose (it fades out as the change goes) */
    let fromFace: LedgeSpec["face"] = undefined;

    const report = (p: LedgePhase, refused?: string): void => {
        const r: LedgeReport = { phase: p, pose: p === "off" ? null : (cur?.pose ?? null), id: reqId, ...(refused ? { refused } : {}) };
        api.ledge.report(r);
        if (refused && api.debug) console.info(`[坐窗沿] 现在坐不了：${refused}`);
    };

    const giveTurnBack = (animate = true): void => {
        if (turning) opts.motion.rotateTo(faced, animate);
    };
    /** Her turn is her own again (a moment later: the turn back settles first, and is not saved as a new one) */
    const endTurn = (): void => {
        window.clearTimeout(turnTimer);
        turnTimer = window.setTimeout(() => (turning = false), TURN_GRACE_MS);
    };

    /** The input bar sits just under her feet instead of at the bottom of the tall window */
    let barLift: number | null = null;
    const setBarLift = (px: number | null): void => {
        if (px === barLift) return;
        barLift = px;
        if (px === null) document.documentElement.style.removeProperty("--ledge-lift");
        else document.documentElement.style.setProperty("--ledge-lift", `${px}px`);
    };

    /** The blended pose right now, bone by bone */
    const nowRot: Quaternion[] = slots.map(() => Quaternion.Identity());
    const nowMove = new Vector3();
    function blendNow(): void {
        const c = cur!;
        const e = smooth(change);
        for (let i = 0; i < slots.length; i++) nowRot[i] = fromRot && e < 1 ? Quaternion.Slerp(fromRot[i]!, c.rot[i]!, e) : c.rot[i]!;
        if (fromRot && e < 1) Vector3.LerpToRef(fromMove, c.move, e, nowMove);
        else nowMove.copyFrom(c.move);
    }
    /**
     * Her legs between crouching on the window's top (t = 0) and sitting (t = 1), into `wayRot` (the leg slots). Her
     * feet first leave the top forward, over the edge, and only then go down to where they hang, so no heel sinks
     * into the window; a foot the pose keeps up on the edge steps over to its place. Her legs bend as that takes,
     * and turn into the pose's own over the last part. `hips`: how far her hips are moved by now (from where they are
     * standing), `turn`: her whole body's turn by now.
     *
     * On top of the window nothing of her is drawn under its line, and a foot that turns over on its way (kneeling
     * down: from its sole onto its instep) would dip its toes under the top while her ankle comes down. So there her
     * ankle stays as high as her sole needs to stay over the top, however the foot is turned by then: her heels come
     * up first and her feet lie down flat last (or, where she ends with her knees drawn up, she rolls back onto her
     * heels). Her knees go from forward (crouching) to where the pose bends them.
     *
     * Onto her wand her feet leave the ground as she springs and come up to where they hang under it (a leg too short
     * for the way just goes straight under her hips).
     */
    const restAnkle = (r: LegRig): Vector3 => r.H.add(r.d1.scale(r.l1)).add(r.d2.scale(r.l2));
    const wayRot: Quaternion[] = slots.map(() => Quaternion.Identity());
    const FORWARD = V(0, 0, -1);
    function legsOnTheWay(t: number, hips: Vector3, turn: Quaternion): void {
        const c = cur!;
        const centre = centerRest.add(hips);
        const back = Quaternion.Inverse(turn);
        for (const side of ["L", "R"] as const) {
            const r = legs[side];
            if (!r) continue;
            const from = restAnkle(r);
            const to = c.ankleAt[side];
            let at: Vector3;
            // (the foot's turn as you see it; null: as she stands)
            let foot: Quaternion | null = null;
            let pole = FORWARD;
            if (c.top) {
                const e = smooth(t);
                pole = Vector3.Lerp(FORWARD, c.kneeTo[side], e);
                if (pole.lengthSquared() < 1e-3) pole = FORWARD;
                foot = Quaternion.Slerp(Quaternion.Identity(), c.footTurn[side], e);
                at = Vector3.Lerp(from, to, e);
                // (the window's top as you see it: the plane through your eye and its front edge)
                const slope = Math.tan(c.tilt * DEG);
                const clear = SOLE_STEP * s * Math.sin(Math.PI * t);
                for (const o of r.sole) {
                    const p = rot(o, foot);
                    at.y = Math.max(at.y, clear - slope * (at.z + p.z) - p.y);
                }
            } else {
                const hangs = to.y < from.y - 1 * s;
                const out = hangs ? smooth(clamp(t / FEET_OUT_BY, 0, 1)) : smooth(t);
                const low = hangs ? smooth(clamp((t - FEET_DOWN_FROM) / (1 - FEET_DOWN_FROM), 0, 1)) : smooth(t);
                at = V(from.x + (to.x - from.x) * out, from.y + (to.y - from.y) * low + (hangs ? 0 : STEP_LIFT * s * Math.sin(Math.PI * t)), from.z + (to.z - from.z) * out);
            }
            // as you see it → her body's frame before its turn (her hips and legs turn with her)
            const inBody = rot(at.subtract(centre), back).add(centre);
            const [u1, u2] = bendTo(r, r.H.add(hips), inBody, pole);
            const turns = legTurns(r, u1, u2, null);
            if (foot) turns[2] = Quaternion.Inverse(turns[0].multiply(turns[1])).multiply(back.multiply(foot));
            const ownFrom = c.top ? TOP_POSE_FROM : LEGS_POSE_FROM;
            const own = smooth(clamp((t - ownFrom) / (1 - ownFrom), 0, 1));
            (S.leg[side] as [number, number, number]).forEach((i, n) => (wayRot[i] = own > 0 ? Quaternion.Slerp(turns[n]!, nowRot[i]!, own) : turns[n]!));
        }
    }
    const headNow = (): { neck: Quaternion; head: Quaternion; eyes: Quaternion } => {
        const c = cur!;
        const e = smooth(change);
        // looking at the mouse (or at you, walking up to you), her head leaves the pose's turn and faces you; her look
        // goes on top of that
        const k = lookK * 0.9;
        const neck = Quaternion.Slerp(c.neck, c.neckFront, k);
        const head = Quaternion.Slerp(c.head, c.headFront, k);
        const eyes = Quaternion.Slerp(c.eyes, Quaternion.Identity(), lookK);
        if (!fromHead || e >= 1) return { neck, head, eyes };
        return { neck: Quaternion.Slerp(fromHead.neck, neck, e), head: Quaternion.Slerp(fromHead.head, head, e), eyes: Quaternion.Slerp(fromHead.eyes, eyes, e) };
    };
    const curlNow = (side: Side): number => {
        if (!cur) return 0.3;
        const e = smooth(change);
        return e < 1 ? fromCurl[side] + (cur.curl[side] - fromCurl[side]) * e : cur.curl[side];
    };

    /** Her window shows the room her legs need (on her wand: the room over her head and to her sides) */
    const hasRoom = (): boolean => {
        const view = stage.view;
        if (!view) return false;
        if (onRod) {
            const rod = info.rod;
            const half = (view.height / 2) * (window.innerWidth / Math.max(1, window.innerHeight));
            return !!rod && half >= rod.half * ROOM_SHARE && view.centerY + view.height / 2 >= headTop + rod.up * ROOM_SHARE;
        }
        return view.centerY - view.height / 2 <= -info.hang * ROOM_SHARE;
    };
    /** Why she can't sit on her wand just now (null: she can) */
    const rodRefusal = (): string | null => (!info.rod ? "模型在法杖上摆不出坐姿" : !wand.loaded ? "法杖还没读出来" : null);
    const refuseNow = (): string | null => {
        if (!info.ok) return "模型摆不了坐姿";
        if (opts.motion.held > 0.01 || opts.motion.air > 0.01) return "被拎着或在落下";
        if (hung > 0) return "刚被拎起来，窗口还没收回去";
        return opts.refuse();
    };

    function begin(): void {
        // (her legs' IK stays on for now: she crouches first, her feet where they stand)
        if (cur?.rod) {
            // her wand: she calls it up first (her beat, petals coming together), and springs up once it is half out
            callFor = 0;
            closeFor = null;
            wand.place(rodAt, flowers);
            wand.gather();
        } else if (cur?.top) {
            // her window has its room now: the tilt is that of the picture she sits in
            cur = solve(cur.pose);
            cut = true;
        } else showHoldOut(true);
        phase = "sitting";
        u = 0;
        w = 0;
        seatedFor = 0;
        poseFor = 0;
        change = 1;
        fromRot = null;
        fromHead = null;
        ride.reset();
        lean = grip = startled = 0;
        report("sitting");
        console.info(`[坐窗沿] 坐下：${cur ? LEDGE_POSE_LABELS[cur.pose] : ""}${cur?.rod ? "（召唤法杖，跳上去）" : ""}`);
    }

    /** Everything of the pose taken off her at once (she stands as she was) */
    function finish(): void {
        phase = "off";
        u = w = 0;
        callFor = closeFor = null;
        if (onRod) {
            // (sent away already when she hopped down; otherwise it goes now)
            wand.show(false);
            onRod = false;
        }
        catching = false;
        standAfterCatch = null;
        caughtSeat = false;
        cur = null;
        fromRot = null;
        fromHead = null;
        removeBodies();
        showHoldOut(false);
        cut = false;
        untuck();
        legIk(true);
        opts.idle?.sit(false);
        setBarLift(null);
    }

    /** On her feet (or never got down): her turn back, then "off" */
    function leave(refused?: string): void {
        finish();
        giveTurnBack();
        offPending = refused ? { refused } : {};
        offWaited = 0;
    }

    function startSit(id: number, pose: LedgePose, sp: LedgeSpan | null, turn?: number): void {
        reqId = id;
        const rod = !!sp?.wand;
        // (onto her wand: the way you turned her on it last time)
        if (rod && typeof turn === "number" && Number.isFinite(turn)) wandTurn = wrapDegrees(turn);
        // (on her wand only the ways her legs hang; her happy way only there)
        if (rod ? placeOf(pose) === "top" : pose === "charm") pose = "side";
        if (phase === "sitting" || phase === "seated") {
            // already there (asked twice): only the way she sits may differ (from a window onto her wand, or back,
            // she gets up first: the main process sees to that)
            if (sp && rod === onRod) setSpan(sp);
            if (cur?.pose !== pose) startChange(pose);
            return report(phase);
        }
        if (phase === "waiting") {
            if (sp) {
                onRod = rod;
                setSpan(sp);
            }
            if (info.ok) cur = solve(pose);
            return;
        }
        const why = phase === "rising" || offPending ? "正在站起来" : phase === "dropping" ? "刚被拎起来" : (refuseNow() ?? (rod ? rodRefusal() : null));
        if (why) return report("off", why);
        onRod = rod;
        if (sp) setSpan(sp);
        cur = solve(pose);
        if (!turning) faced = degreesNow();
        turning = true;
        window.clearTimeout(turnTimer);
        // she faces you to sit on a window; onto her wand she turns the way you left her on it, and calls it up there
        opts.motion.rotateTo(rod ? wandTurn : 0);
        opts.idle?.sit(true);
        phase = "waiting";
        waited = 0;
    }

    /**
     * Let go with her legs still hanging from where she sat, she came down with her seat on a window's edge (the main
     * process put her there): no standing first, the pose comes back where she is.
     */
    function startCatch(id: number, pose: LedgePose, sp: LedgeSpan | null): void {
        // (only from hanging, and only onto the edge; anything else is an ordinary sit-down)
        if (!(hung > 0 && (phase === "off" || phase === "dropping")) || placeOf(pose) === "top") return startSit(id, pose, sp);
        reqId = id;
        const why = !info.ok ? "模型摆不了坐姿" : opts.refuse();
        if (why) return report("off", why);
        if (sp) setSpan(sp);
        catchW0 = phase === "dropping" ? w : 0;
        catchY0 = dropNode.position.y;
        cur = solve(pose);
        offPending = null;
        if (!turning) faced = degreesNow();
        turning = true;
        window.clearTimeout(turnTimer);
        opts.motion.rotateTo(0);
        opts.idle?.sit(true);
        legIk(false);
        phase = "sitting";
        catching = true;
        standAfterCatch = null;
        // the window's face is there from now on, for you and for her clothes: they hang in front of it, as she does
        caughtSeat = true;
        caughtFor = 0;
        showHoldOut(true);
        u = 0;
        w = catchW0;
        seatedFor = 0;
        poseFor = 0;
        change = 1;
        fromRot = null;
        fromHead = null;
        ride.reset();
        lean = grip = startled = 0;
        report("sitting");
        console.info(`[坐窗沿] 松手时腿还搭在窗口前面：坐回窗沿（${LEDGE_POSE_LABELS[pose]}）`);
    }

    function startChange(pose: LedgePose): void {
        if (!cur || (phase !== "seated" && phase !== "sitting")) return;
        if (cur.pose === pose) return;
        // (only between two ways of sitting on the edge: to and from the window's top, and between two ways of
        // sitting there, she gets up first, which the main process sees to)
        if (cur.top || placeOf(pose) === "top") return;
        blendNow();
        fromRot = nowRot.map((q) => q.clone());
        fromMove = nowMove.clone();
        fromHead = headNow();
        fromCurl = { L: curlNow("L"), R: curlNow("R") };
        fromKnee = { ...cur.kneeY };
        fromFace = cur.spec.face;
        cur = solve(pose);
        change = 0;
        poseFor = 0;
        console.info(`[坐窗沿] 换个坐法：${LEDGE_POSE_LABELS[pose]}`);
    }

    function startStand(id: number): void {
        reqId = id;
        if (phase === "off" || phase === "dropping") {
            // already up (or on her way): the answer comes with her turn back, when that is still going
            if (!offPending) report("off");
            return;
        }
        if (phase === "waiting") return leave();
        if (phase === "rising") return report("rising");
        if (phase === "sitting" && catching) {
            // still coming back onto the edge (a fraction of a second): she gets up from it once she is there
            standAfterCatch = id;
            return;
        }
        const was = phase;
        phase = "rising";
        if (onRod) {
            // her wand: the closing beat first, then it falls apart and she hops down. Still calling it up or on her
            // way up: it goes at once, no beat, and she comes back down from where she is. Her turn back waits until
            // she is down: the wand does not turn with her
            if (was === "sitting") {
                callFor = null;
                wand.show(false);
            } else closeFor = 0;
        } else if (Math.abs(wrapDegrees(faced)) <= TURN_EARLY_DEG) giveTurnBack();
        // (a small turn back goes with getting up; a big one, her back to you, waits until her legs are off the window)
        report("rising");
        console.info(onRod ? "[坐窗沿] 收起法杖，跳下来" : "[坐窗沿] 站起来");
    }

    /** Picked up, or the window gone from under her: the pose lets go, her legs hang from where her hips were */
    function startDrop(): void {
        if (phase === "off" || phase === "dropping") return;
        // (on her wand nothing is taken from under her: what she sits on goes where she goes. Falling after all, she
        // sends it away and comes down on her feet)
        if (onRod) return startStand(reqId);
        reqId = 0;
        if (phase === "waiting" || w <= 0.001 || !cur) {
            finish();
            giveTurnBack();
            endTurn();
            return report("off");
        }
        // her hips stay where they are while the pose lets go: what the pose took her down by goes to her whole model
        blendNow();
        dropFrom = w;
        dropMoveY = nowMove.y;
        dropHold = dropNode.position.y + dropMoveY * w;
        catching = false;
        u = 1;
        phase = "dropping";
        removeBodies();
        showHoldOut(false);
        // (carried, all of her shows again, and what was put away is the cloth simulation's again)
        cut = false;
        untuck();
        setBarLift(null);
        giveTurnBack();
        endTurn();
        setHung(Math.max(0, -dropHold));
        report("off");
        console.info("[坐窗沿] 被拎起来或窗口没了：松开坐姿，腿垂下来");
    }

    /** Hidden, or another model: off at once, nothing left behind */
    function reset(): void {
        const was = phase !== "off" || offPending !== null;
        finish();
        wand.reset();
        setHung(0);
        offPending = null;
        if (was) {
            giveTurnBack(false);
            endTurn();
            reqId = 0;
            report("off");
        }
    }

    api.ledge.onSit((m) => {
        if (!isLedgePose(m.pose)) return;
        if (m.caught) startCatch(m.id, m.pose, m.span ?? null);
        else startSit(m.id, m.pose, m.span ?? null, m.turn);
    });
    api.ledge.onPose((m) => {
        if (isLedgePose(m.pose)) startChange(m.pose);
    });
    api.ledge.onStand((m) => startStand(m.id));
    api.ledge.onReset(() => reset());
    api.ledge.onSpan((sp) => setSpan(sp));
    // she really left what she sat on (the window closed or moved away under her): her legs let go
    api.onAir((on) => {
        if (on) startDrop();
    });
    // her window was fitted again after she was picked up from sitting: she stands where the main process has her feet
    api.onPetFrame(() => {
        if (hung <= 0) return;
        setHung(0);
        // (still letting go of the pose, or coming back onto an edge: from here her model is where she stands)
        dropHold = 0;
        catchY0 = 0;
    });
    // shown again while the pose is still on her (she was put away before she could let go of it). On her wand she is
    // still sitting on it: it went away with her, and comes back with her
    api.onShow(() => {
        if (!onRod) reset();
    });

    function step(dt: number): void {
        clock += dt;
        if (hung > 0 && phase === "off") {
            // no word from the main process (her window was not fitted again): once she has been down and still for a
            // while she stands where she stands anyway
            hungFor = opts.motion.held > 0.01 || opts.motion.air > 0.01 ? 0 : hungFor + dt;
            if (hungFor > HUNG_MAX_SEC) setHung(0);
        }
        if (offPending) {
            offWaited += dt;
            if (!turning || Math.abs(wrapDegrees(degreesNow() - faced)) < TURN_NEAR_DEG || offWaited > TURN_BACK_MAX_SEC) {
                const { refused } = offPending;
                offPending = null;
                endTurn();
                report("off", refused);
            }
        }
        if (phase === "off") return;
        if (phase === "waiting") {
            waited += dt;
            const why = refuseNow();
            if (why) return leave(why);
            const room = hasRoom();
            const facing = onRod ? wandTurn : 0;
            if (room && (opts.idle?.resting ?? true) && opts.motion.squat < 0.01 && Math.abs(wrapDegrees(degreesNow() - facing)) < TURN_NEAR_DEG) begin();
            else if (waited > WAIT_SEC) leave(room ? "站姿还没放下来，或还没转到正面" : "窗口没腾出放腿的地方");
            return;
        }
        if (phase === "sitting") {
            if (callFor !== null) {
                // calling her wand up: her beat, then it grows out; she springs once it is far enough out
                callFor += dt;
                if (callFor >= CALL_SEC) wand.show(true);
                if (callFor >= CALL_SEC + GROW_SEC * SPRING_AT) callFor = null;
            } else u = Math.min(1, u + dt / (catching ? CATCH_SEC : onRod ? HOP_SEC : SIT_SEC));
            if (catching) {
                // back onto the edge she hung in front of: the pose comes back as her model comes up under it, her
                // hips staying where they landed
                const cw = smooth(u);
                w = catchW0 + (1 - catchW0) * cw;
                dropNode.position.y = catchY0 * (1 - cw);
            } else w = smooth(u);
            if (u >= 1) {
                if (catching) {
                    catching = false;
                    setHung(0);
                }
                phase = "seated";
                seatedFor = 0;
                report("seated");
                if (standAfterCatch !== null) {
                    const id = standAfterCatch;
                    standAfterCatch = null;
                    startStand(id);
                }
            }
        } else if (phase === "seated") {
            seatedFor += dt;
        } else if (phase === "rising") {
            if (closeFor !== null) {
                // her closing beat; then her wand falls apart and she hops down
                closeFor += dt;
                if (closeFor >= CLOSE_SEC) {
                    closeFor = null;
                    wand.show(false);
                }
            } else u = Math.max(0, u - dt / (onRod ? HOP_DOWN_SEC : STAND_SEC));
            w = smooth(u);
            if (u <= 0) return leave();
        } else if (phase === "dropping") {
            u = Math.max(0, u - dt / DROP_SEC);
            w = dropFrom * smooth(u);
            dropNode.position.y = Math.min(0, dropHold - dropMoveY * w);
            if (u <= 0) {
                // her legs hang straight now; her model stays this far down until her window is fitted again
                finish();
                return;
            }
        }
        if (change < 1) {
            change = Math.min(1, change + dt / CHANGE_SEC);
            if (change >= 1) {
                fromRot = null;
                fromHead = null;
            }
        } else if (phase === "seated") poseFor += dt;
        const visiting = opts.visiting();
        lookK += ((visiting ? 1 : clamp(opts.lookWeight(), 0, 1)) - lookK) * Math.min(1, dt * 5);
        visitK += ((visiting ? 1 : 0) - visitK) * Math.min(1, dt * 3);

        // the window moves under her: she leans against it, and holds on when it is flung
        const now = performance.now();
        const real = clamp((now - rodeAt) / 1000, 1 / 240, 0.25);
        if (phase === "seated" && rodeAt > 0) {
            // her own height in screen px
            const body = Math.max(1, 20 * s) / worldPerPx();
            const r = ride.feed(real, rode.x / real / body, -rode.y / real / body);
            lean = r.lean;
            pace = r.pace;
            grip += ((r.grip ? 1 : 0) - grip) * Math.min(1, dt * (r.grip ? 14 : 4));
            startled += ((r.startled ? 1 : 0) - startled) * Math.min(1, dt * (r.startled ? 16 : 5));
            if (r.flung) {
                console.info(`[坐窗沿] 窗口被猛地甩了一下（每秒 ${r.pace.toFixed(1)} 个身高），${cur?.top ? "她在顶上晃了一下" : "她抓住窗沿"}`);
                api.ledge.ride("fling");
            }
            // (walking up to you her own window grows about her: that is not the other app's window being carried)
            else if (r.carried && !visiting) api.ledge.ride("carried");
        } else {
            lean *= Math.exp(-dt * 6);
            grip *= Math.exp(-dt * 6);
            startled *= Math.exp(-dt * 6);
        }
        rode.x = rode.y = 0;
        rodeAt = now;
    }

    function poseLayer(ctx: PoseContext): void {
        // seated, her clothes feel the window that carries her move gently (see RIDE_FELT_SEC)
        opts.motion.soften(phase === "seated" ? RIDE_FELT_SEC : null);
        // her wand turns as she does (turned round on it, or turning to you to walk up to you from it). Sent away, it
        // stays where it was while it falls apart and she hops down; then she turns back to her own turn
        const yaw = opts.motion.yaw;
        if (onRod && closeFor === null && (phase === "waiting" || phase === "sitting" || phase === "seated")) turnNode.rotation.y = yaw;
        const dYaw = Math.atan2(Math.sin(yaw - lastYaw), Math.cos(yaw - lastYaw));
        turnPace = ctx.dt > 0 ? Math.abs(dYaw) / ctx.dt : 0;
        lastYaw = yaw;
        if (phase === "off" && !offPending && hung === 0) return;
        step(ctx.dt);
        const c = cur;
        if (!c || phase === "off" || phase === "waiting") return;
        if (w <= 0) {
            // (on her wand, her beat that calls it comes while she still stands)
            if (c.rod) beatLayer(ctx);
            return;
        }
        // Sitting down from her feet, and getting up, go through a crouch: while her feet are on the window's top
        // their IK holds them where they stand; from there on the pose places her legs outright (set every frame: a
        // standing motion's own IK switches must not bring the IK back while she sits). Onto her wand the crouch is
        // the start of her spring.
        const viaCrouch = (phase === "sitting" && !catching) || phase === "rising";
        const crouch = c.rod ? HOP_CROUCH : CROUCH_SHARE;
        const onFeet = viaCrouch && u <= crouch;
        const t = viaCrouch && !onFeet ? (u - crouch) / (1 - crouch) : 0;
        // her whole body's turn on the edge comes with her legs, not while her feet still stand
        const turnW = viaCrouch ? smooth(t) : w;
        legIk(onFeet);
        blendNow();
        // her hips: down onto the edge (onto her wand: down into a crouch, up past it, down onto it; and back)
        const hips = V(nowMove.x * w, c.rod && viaCrouch ? hopHeight(u, nowMove.y, HOP_DIP * s, HOP_OVER * s) : nowMove.y * w, nowMove.z * w);
        if (viaCrouch && !onFeet) legsOnTheWay(t, hips, Quaternion.Slerp(Quaternion.Identity(), nowRot[S.center]!, turnW));
        const e = smooth(change);

        // her clothes' seat and the window's face; on top of the window neither, and what hangs from her waist is
        // put away as she goes down and comes back as she gets up. On her wand: its shaft, once she is on it, until
        // it goes
        const seat = c.spec.seat;
        if (c.rod) placeRod(phase === "seated" || (phase === "sitting" && u > ROD_SEAT_FROM) || (phase === "rising" && closeFor !== null));
        else if (!seat) {
            if (seatBox || wallBox) removeBodies();
            if (phase !== "dropping") tuck(ctx, w);
        } else if (phase === "sitting" || phase === "seated") {
            if (caughtSeat) {
                // let go onto the edge, she did not come down onto a seat: the face is where it belongs at once, the
                // seat comes up under her from below (through a change of pose too)
                caughtFor += ctx.dt;
                const up = caughtSeatLift(caughtFor);
                placeBodies(c.spec, 0, up);
                if (up >= 0) caughtSeat = false;
            } else placeBodies(c.spec, change < 1 ? 0 : seatLift(seat, phase === "seated" ? 1 : w));
        } else if (phase === "rising") {
            // getting up, they stay where they were: her straps and ribbon come up over the window's edge with her
            // instead of swinging through its face (where they would not be drawn)
            placeBodies(c.spec, bodiesLift, seatUp);
        }
        // …and as they are drawn: still once she has sat still for a moment (nothing moving her: the window, a
        // change of pose, a seat still coming up under her, her walk up to you). On top of the window too: her skirt
        // lies over her folded legs there, her bag and her other ribbon against her, and none of them comes to rest
        // by itself (measured on her model: the skirt's hem a fifth of a unit to and fro, every frame)
        const quiet = phase === "seated" && change >= 1 && !caughtSeat && pace < REST_PACE && Math.abs(lean) < 0.02 && grip < 0.02 && visitK < 0.02 && turnPace < TURNING_PACE;
        if (holdOutOn) cloth?.sitting(quiet, -dropNode.position.y);
        else if (c.rod || (c.top && cut)) cloth?.sitting(quiet, null);

        // a small dip and bow as she lands on it
        const landed = phase === "seated" && seatedFor < SETTLE_SEC ? Math.sin((seatedFor / SETTLE_SEC) * Math.PI) * (1 - seatedFor / SETTLE_SEC) : 0;
        ctx.move(B.center, V(hips.x, hips.y - landed * SETTLE_DIP * s, hips.z));

        // an arm a conducting motion has raised is the motion's; the other stays where the way she sits has it
        const cond = opts.idle?.conducting() ?? NO_ARMS;
        const armW: Record<Side, number> = { L: w * (1 - clamp(cond.L, 0, 1)), R: w * (1 - clamp(cond.R, 0, 1)) };
        // (holding on to the edge: only where she sits on it)
        const g = c.top ? 0 : smooth(grip);
        for (let i = 0; i < slots.length; i++) {
            const { bone, part, side } = slots[i]!;
            if (!bone) continue;
            if (part === "arm") {
                const held = c.grip[i];
                ctx.set(bone, g > 0.001 && held ? Quaternion.Slerp(nowRot[i]!, held, g) : nowRot[i]!, armW[side ?? "L"]);
            } else if (part === "spine") ctx.under(bone, nowRot[i]!, w);
            else if (part === "leg") {
                if (onFeet) continue;
                if (viaCrouch) ctx.set(bone, wayRot[i]!, 1);
                else ctx.set(bone, nowRot[i]!, w);
            } else ctx.set(bone, nowRot[i]!, i === S.center ? turnW : w);
        }
        // the bow as she lands
        if (landed > 0.001 && spine[0]) ctx.rotate(spine[0].bone, qX(-landed * SETTLE_BOW * DEG * w));
        // her lean against a window that moves under her: about the axis you look along, whichever way her body is
        // turned on the edge (+ = toward the right of the screen, her left)
        if (Math.abs(lean) > 0.002 && spine[0]) {
            const a = lean * RIDE_LEAN_DEG * DEG * w;
            const bodyTurn = Quaternion.Slerp(Quaternion.Identity(), nowRot[S.center]!, w);
            ctx.rotateAfter(spine[0].bone, Quaternion.RotationAxis(rot(Vector3.Forward(), Quaternion.Inverse(bodyTurn)), -a));
            ctx.rotate(B.head, qZ(a * 0.5));
        }
        // a knee on its way up or down between two ways of sitting takes the high road (over her other leg)
        if (e < 1 && e > 0) {
            for (const side of ["L", "R"] as const) {
                const r = legs[side];
                if (!r || Math.abs(c.kneeY[side] - fromKnee[side]) < 0.5 * s) continue;
                const [iLeg] = S.leg[side] as [number, number, number];
                const d = rot(r.d1, nowRot[iLeg]!);
                const lifted = d.add(V(0, (KNEE_LIFT * s * Math.sin(Math.PI * e)) / r.l1, 0)).normalize();
                const q = new Quaternion();
                Quaternion.FromUnitVectorsToRef(d, lifted, q);
                ctx.rotateAfter(r.leg, Quaternion.Slerp(Quaternion.Identity(), q, w));
            }
        }
        // legs that hang swing a little, slowly, each in its own time; more when she is glad to see you
        for (const side of ["L", "R"] as const) {
            const r = legs[side];
            const amp = c.spec.legs[side].swing ?? 0;
            if (!r || !amp || phase !== "seated") continue;
            const ph = side === "L" ? 0 : 2.1;
            const a = amp * (1 + VISIT_SWING * visitK) * DEG * Math.sin(clock * 1.55 + ph) * (0.65 + 0.35 * Math.sin(clock * 0.21 + ph * 2)) * e * w * (1 - g);
            ctx.rotate(r.knee, Quaternion.RotationAxis(r.e2, a));
        }
        // her fingers (holding on: round the edge, or round her wand's shaft)
        for (const side of ["L", "R"] as const) {
            if (armW[side] <= 0.001) continue;
            const held = (c.rod ? ROD_GRIP : LEDGE_GRIP)[side].curl;
            setFingers(ctx, side, curlNow(side) + (held - curlNow(side)) * g, c.spread[side] * e, armW[side]);
        }
        // her head: the pose's, under her own look and breathing
        const h = headNow();
        ctx.under(B.neck, h.neck, w);
        ctx.under(B.head, h.head, w);
        ctx.under(B.eyes, h.eyes, w);

        // the input bar just under her feet instead of at the bottom of the tall window
        // (on top of the window: just under the window's line, nothing of her is below it; at the bottom of the screen:
        // just over that line, under it is no more screen)
        if (!c.rod && (phase === "sitting" || phase === "seated")) {
            if (span.ground) setBarLift(Math.max(0, Math.round(window.innerHeight - BAR_GAP_PX - (linePx() - BAR_OVER_GROUND_PX))));
            else setBarLift(Math.max(0, Math.round(window.innerHeight - (linePx() + (c.top ? 0 : info.legs) / worldPerPx()) - BAR_BELOW_PX)));
        } else setBarLift(null);
        // (on her wand the input bar stays at the bottom of her window: her feet are over it)

        if (c.rod) beatLayer(ctx);
    }

    /** Her fingers on one hand curled this much and fanned apart this much, with weight `k` */
    function setFingers(ctx: PoseContext, side: Side, curl: number, spread: number, k: number): void {
        const hand = hands[side];
        if (!hand) return;
        const axis = Vector3.Cross(hand.along, hand.palm).normalize();
        const sign = side === "L" ? 1 : -1;
        for (const fb of fingers[side]) {
            // cross(along, palm) turns the fingers toward the palm on either hand (the two axes mirror each other)
            let q = fb.thumb ? Quaternion.RotationAxis(hand.along, 0.3 * THUMB_CURL * curl * sign) : Quaternion.RotationAxis(axis, curl * fb.gain);
            // fanned apart at the knuckles, about the palm's own direction
            if (spread && fb.fan) q = Quaternion.RotationAxis(hand.palm, -spread * fb.fan).multiply(q);
            ctx.set(fb.bone, q, k);
        }
    }

    /**
     * Her beats with her right hand, over everything else, on her wand: the one that calls it up (her hand up in front
     * of her, then out and up, opening, while she still stands; down again as she springs), and the cut-off that sends
     * it away (up beside her face, the fingers closing, as she sits; down again as she hops down)
     */
    function beatLayer(ctx: PoseContext): void {
        const c = cur;
        if (!c) return;
        let k: number;
        let to: (Quaternion | null)[];
        let from: (Quaternion | null)[] | null = null;
        let mix = 1;
        let curl: number;
        let spread = 0;
        if (phase === "sitting") {
            const call = callArm();
            const tc = callFor ?? Infinity;
            k = smooth(tc / BEAT_UP_SEC) * (callFor === null ? 1 - smooth(u / BEAT_DOWN_SHARE) : 1);
            mix = smooth((tc - BEAT_UP_SEC) / BEAT_SEC);
            from = call.ready;
            to = call.beat;
            curl = CALL_READY.curl + (CALL_BEAT.curl - CALL_READY.curl) * mix;
            spread = (CALL_BEAT.spread ?? 0) * mix;
        } else if (phase === "rising") {
            k = (closeFor !== null ? smooth(closeFor / BEAT_UP_SEC) : 1) * (1 - smooth((1 - u) / BEAT_DOWN_SHARE));
            to = c.close;
            curl = CLOSE_BEAT.curl;
        } else return;
        if (k <= 0.001) return;
        for (const i of [S.shoulder.R, ...S.arm.R]) {
            const bone = slots[i]?.bone;
            const q = to[i];
            if (!bone || !q) continue;
            const f = from?.[i];
            ctx.set(bone, f && mix < 1 ? Quaternion.Slerp(f, q, mix) : q, k);
        }
        setFingers(ctx, "R", curl, spread, k);
    }

    function clickLine(): number | null {
        if ((phase !== "sitting" && phase !== "seated" && phase !== "rising") || w < 0.5) return null;
        // (on her wand: its top, over where her feet stood)
        return cur?.rod ? linePx() - rodAt / worldPerPx() : linePx();
    }

    const ledge: Ledge = {
        get active(): boolean {
            return phase !== "off" && phase !== "dropping";
        },
        get seated(): boolean {
            return phase === "seated";
        },
        get moving(): boolean {
            return phase === "waiting" || phase === "sitting" || phase === "rising" || phase === "dropping" || offPending !== null;
        },
        get turning(): boolean {
            return turning;
        },
        get weight(): number {
            return w;
        },
        get pose(): LedgePose | null {
            return cur?.pose ?? null;
        },
        get phase(): Phase {
            return phase;
        },
        get onWand(): boolean {
            return onRod;
        },
        get turnable(): boolean {
            return onRod && phase === "seated" && closeFor === null;
        },
        poseLayer,
        face(): FaceOverride | null {
            if (phase === "off" || !cur) return null;
            faceWeights.clear();
            // a way of sitting with a face of its own (her happy one on her wand): it comes with the pose, and goes
            // with it; startled on top of that
            const own = cur.spec.face && w > 0.01 ? smooth(change) * w : 0;
            const was = fromFace && change < 1 ? (1 - smooth(change)) * w : 0;
            for (const [name, k] of [[cur.spec.face, own], [fromFace, was]] as const) {
                if (!name || k <= 0.01) continue;
                for (const [m, v] of poseFace(name)) faceWeights.set(m, Math.max(faceWeights.get(m) ?? 0, v * k));
            }
            if (startledMorph && startled >= 0.02) faceWeights.set(startledMorph, clamp(startled * 0.75, 0, 1));
            if (!faceWeights.size) return null;
            // (eyes shut in a smile: no blink on top of them)
            faceOver.holdBlink = own > 0.05;
            return faceOver;
        },
        // going from one way of sitting to another, her hands cross her own body: keeping her arms out of it helps
        // on the way, and lets go again where they come to rest
        armsPosed: () => w * (1 - ARMS_GUARD_IN_CHANGE * Math.sin(Math.PI * smooth(change))),
        below: () => hung,
        clickLine,
        overLegs(p): boolean {
            const line = clickLine();
            // (on top of the window no legs hang there)
            if (line === null || cur?.top) return false;
            const k = worldPerPx();
            return p.y > line && p.y < line + info.legs / k && Math.abs(p.x - window.innerWidth / 2) < (LEGS_HALF * s) / k;
        },
        turnLater(degrees: number): boolean {
            if (phase === "off" || phase === "dropping") return false;
            faced = degrees;
            return true;
        },
        // (on her wand you carry her on it: nothing is taken from under her)
        lifted: () => {
            if (!onRod) startDrop();
        },
        reset,
        debug: {
            info,
            state: () => ({
                phase,
                pose: cur?.pose ?? null,
                weight: w,
                change,
                seatedFor,
                poseFor,
                hung,
                drop: dropNode.position.y,
                lean,
                grip,
                startled,
                pace,
                bodies: { seat: seatBox?.key ?? null, wall: wallBox?.key ?? null, lift: bodiesLift, seatUp },
                cloth: cloth ? { bones: cloth.bones, enabled: cloth.enabled, rest: cloth.rest, tucked: cloth.tucked } : null,
                holdOut: holdOutOn && holdOut ? { x: holdOut.position.x, width: holdOut.scaling.x, down: holdOut.scaling.y } : null,
                top: cur?.top ?? false,
                tilt: cur?.tilt ?? 0,
                cut: cut ? Math.round(linePx()) : null,
                tucked: tucks.filter((tk) => tk.from).map((tk) => `${tk.links[0]!.name}+${tk.links.length - 1}`),
                ik: ikWas === null,
                faced,
                turning,
                offPending: offPending !== null,
                span,
                room: hasRoom(),
                barLift,
                rod: onRod,
                calling: callFor,
                closing: closeFor,
                wandTurn,
                turned: Math.round(wrapDegrees((-turnNode.rotation.y * 180) / Math.PI)),
                wand: wand.debug.state()
            }),
            sit: (pose, sp) => startSit(0, pose, sp ?? null),
            change: (pose) => startChange(pose),
            stand: () => startStand(0),
            cloth: (on) => {
                if (cloth) cloth.enabled = on;
            },
            bonesAt(names: string[]): Record<string, number[]> {
                const out: Record<string, number[]> = {};
                const p = new Vector3();
                for (const n of names) {
                    const b = find(n);
                    if (!b) continue;
                    // runtime bones are in the model's own space already
                    b.getWorldTranslationToRef(p);
                    out[n] = [p.x, p.y, p.z].map((x) => Math.round(x * 1000) / 1000);
                }
                return out;
            }
        }
    };
    return ledge;
}
