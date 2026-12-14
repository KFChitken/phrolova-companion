// Her at her desk in a study: sitting on her chair, and what she does there — writing with a pen, reading a book
// she holds up, a cup of tea, chin in her hand, looking out of the window, a stretch, a nap on her arms, tapping a
// rhythm. All of it is code, no motion files: her arms are placed by two-bone IK solved in her rest space, her
// fingers curl about axes taken from the model's own hand (the workshop's hand shapes), and each activity is a
// timeline of poses that she fades through. What she holds (pen, cup, book) is in `props`, for props.ts.
import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { IMmdRuntimeBone } from "babylon-mmd/esm/Runtime/IMmdRuntimeBone";

import { curlAngles, type Finger, FINGERS, fingerBones } from "../../../shared/hands";
import type { DeskActivity } from "../../../shared/study";
import type { PoseContext } from "../behavior";
import type { Stage } from "../stage";
import type { LeafPose } from "./page";

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));
const ease = (t: number): number => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));
/** 0 before a, 1 after b, eased between */
const seg = (t: number, a: number, b: number): number => ease((t - a) / Math.max(1e-6, b - a));
const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
const V = (x: number, y: number, z: number): Vector3 => new Vector3(x, y, z);
const qX = (a: number): Quaternion => Quaternion.RotationAxis(Vector3.Right(), a);
const qY = (a: number): Quaternion => Quaternion.RotationAxis(Vector3.Up(), a);
const qZ = (a: number): Quaternion => Quaternion.RotationAxis(Vector3.Forward(), a);
/** A rotation from (pitch about X, yaw about Y, roll about Z): roll, then pitch, then yaw */
export const qPYR = (v: Vector3): Quaternion => qY(v.y).multiply(qX(v.x)).multiply(qZ(v.z));
const FORWARD = new Vector3(0, 0, -1); // she faces -Z; her left is +X

// ---------- hand shapes (curl of thumb, index, middle, ring, little) ----------
export type Curl = [number, number, number, number, number];
export const SHAPE: Record<"relaxed" | "flat" | "pen" | "cup" | "book" | "fist" | "chin" | "laced" | "pinch", Curl> = {
    relaxed: [0.2, 0.25, 0.3, 0.36, 0.42],
    flat: [0.08, 0.06, 0.08, 0.1, 0.14],
    pen: [0.45, 0.42, 0.58, 0.78, 0.88],
    cup: [0.35, 0.55, 0.6, 0.66, 0.72],
    book: [0.12, 0.28, 0.32, 0.36, 0.42],
    pinch: [0.42, 0.45, 0.5, 0.6, 0.7],
    fist: [0.6, 0.85, 0.9, 0.92, 0.95],
    chin: [0.3, 0.6, 0.68, 0.74, 0.8],
    laced: [0.3, 0.5, 0.55, 0.6, 0.6]
};
/** Holding a book by its side: fingers curled round behind its back cover, the thumb over onto the page */
const BOOK_HOLD: Curl = [0.3, 0.42, 0.46, 0.5, 0.55];

// ---------- poses ----------
export interface HandPose {
    /** Where the wrist goes, in her space (MMD units, she faces -Z), after sitting down and leaning */
    at: Vector3;
    /** Which way the elbow points (her rest space) */
    pole: Vector3;
    /** Wrist turn (pitch, yaw, roll) in the hand's own frame */
    wrist: Vector3;
    curl: Curl;
    /** Her thumb turned across toward her fingers (radians about the hand's length), for a pinch */
    thumbOpp?: number;
    /** How a finger's curl is shared out over its joints (knuckle, middle, last), as factors of the usual share */
    profile?: Partial<Record<Finger, readonly number[]>>;
    /**
     * Instead of `wrist`, as much as `w`: the way the hand points (wrist to middle knuckle) and its palm faces, in
     * her space; the wrist turns to whatever that takes after the arm is placed
     */
    aim?: HandAim;
    /**
     * A point her hand rests against (her chin, in her space), as much as `w`: if her forearm would go into her
     * chest, the hand first turns about it (its wrist forward, away from her), the elbow staying where it hangs
     */
    pivot?: { at: Vector3; w: number };
}

export interface HandAim {
    along: Vector3;
    palm: Vector3;
    w: number;
}

const mixPivot = (a: HandPose["pivot"], b: HandPose["pivot"], t: number): HandPose["pivot"] => {
    if (!a && !b) return undefined;
    if (!a) return { at: b!.at, w: b!.w * t };
    if (!b) return { at: a.at, w: a.w * (1 - t) };
    return { at: mixV(a.at, b.at, t), w: lerp(a.w, b.w, t) };
};
const mixAim = (a: HandAim | undefined, b: HandAim | undefined, t: number): HandAim | undefined => {
    if (!a && !b) return undefined;
    if (!a) return { ...b!, w: b!.w * t };
    if (!b) return { ...a, w: a.w * (1 - t) };
    return { along: mixV(a.along, b.along, t), palm: mixV(a.palm, b.palm, t), w: lerp(a.w, b.w, t) };
};

export interface DeskPose {
    /** Forward bend of 上半身 / 上半身2 (negative = forward) */
    lean: number;
    lean2: number;
    /** Upper body turned (positive = to her right) */
    twist: number;
    /** Upper body tipped to one side (about the way she faces) */
    roll: number;
    /** Her shoulders drawn up (radians at the shoulder joint; breathing is added to it) */
    shoulder: number;
    neck: Vector3;
    head: Vector3;
    R: HandPose;
    L: HandPose;
    /** 0..1 eyes closed */
    eyes: number;
    /** How far her eyes look down from the way her face points (radians): at the page she writes on */
    eyesDown: number;
    /** 0..1 her lips pursed, blowing on her tea */
    blow: number;
    /** 0..1 how free she is to look up from what she is doing for a moment (her hands are not busy at something) */
    free: number;
    /** Her cup: 0 on the desk, 1 in her hand; where it is (her space, middle of its bottom) and how it is turned from the desk */
    cup: Held;
    /** Her book: 0 on the desk, 1 held up; its middle (her space) and how it is turned from the desk */
    book: Held;
    /** The page she is turning over (page.ts draws it), or null */
    leaf: LeafPose | null;
    /** Her pen: 0 on the desk, 1 in her right hand */
    pen: number;
    /** Her comb (a dressing table): 0 on the table, 1 in her right hand */
    comb: number;
    /** What can be heard of what she does */
    sound: DeskSound;
}

/**
 * What can be heard of what she does, 0..1 each: her pen moving on the page; a page turning over (rises from 0 to 1
 * as it goes); how far the cup and the book are off the desk; sipping; a fingertip coming down on the desk (1 as it
 * lands)
 */
export interface DeskSound {
    pen: number;
    page: number;
    cup: number;
    book: number;
    sip: number;
    tap: number;
}
export const QUIET: DeskSound = { pen: 0, page: 0, cup: 0, book: 0, sip: 0, tap: 0 };

/**
 * Something in her hands: 0 on the desk, 1 held; where it is and how it is turned (her space) from how it lies on the
 * desk; and how much each hand holds it (it follows those hands wherever they really get to)
 */
export interface Held {
    held: number;
    at: Vector3;
    turn: Quaternion;
    grip: { R: number; L: number };
}

const mixV = (a: Vector3, b: Vector3, t: number): Vector3 => Vector3.Lerp(a, b, t);
const mixHeld = (a: Held, b: Held, t: number): Held => ({
    held: t < 0.5 ? a.held : b.held,
    at: mixV(a.at, b.at, t),
    turn: Quaternion.Slerp(a.turn, b.turn, t),
    grip: { R: lerp(a.grip.R, b.grip.R, t), L: lerp(a.grip.L, b.grip.L, t) }
});
const mixCurl = (a: Curl, b: Curl, t: number): Curl => a.map((v, i) => lerp(v, b[i]!, t)) as Curl;
const mixProfile = (a: HandPose["profile"], b: HandPose["profile"], t: number): HandPose["profile"] => {
    if (!a && !b) return undefined;
    const out: Partial<Record<Finger, number[]>> = {};
    for (const f of FINGERS) {
        const x = a?.[f];
        const y = b?.[f];
        if (x || y) out[f] = [0, 1, 2].map((j) => lerp(x?.[j] ?? 1, y?.[j] ?? 1, t));
    }
    return out;
};
/** A finger's joint angles for a curl, shared out by a profile (degrees, knuckle first) */
export const jointAngles = (finger: Finger, curl: number, joints: number, profile?: readonly number[]): number[] => {
    const angles = curlAngles(finger, curl, joints);
    return profile ? angles.map((d, j) => d * (profile[j + 3 - angles.length] ?? 1)) : angles;
};
export const mixHand = (a: HandPose, b: HandPose, t: number): HandPose => ({
    at: mixV(a.at, b.at, t),
    pole: mixV(a.pole, b.pole, t),
    wrist: mixV(a.wrist, b.wrist, t),
    curl: mixCurl(a.curl, b.curl, t),
    thumbOpp: lerp(a.thumbOpp ?? 0, b.thumbOpp ?? 0, t),
    profile: mixProfile(a.profile, b.profile, t),
    aim: mixAim(a.aim, b.aim, t),
    pivot: mixPivot(a.pivot, b.pivot, t)
});
export function mixPose(a: DeskPose, b: DeskPose, t: number): DeskPose {
    if (t <= 0) return a;
    if (t >= 1) return b;
    return {
        lean: lerp(a.lean, b.lean, t),
        lean2: lerp(a.lean2, b.lean2, t),
        twist: lerp(a.twist, b.twist, t),
        roll: lerp(a.roll, b.roll, t),
        shoulder: lerp(a.shoulder, b.shoulder, t),
        neck: mixV(a.neck, b.neck, t),
        head: mixV(a.head, b.head, t),
        R: mixHand(a.R, b.R, t),
        L: mixHand(a.L, b.L, t),
        eyes: lerp(a.eyes, b.eyes, t),
        eyesDown: lerp(a.eyesDown, b.eyesDown, t),
        blow: lerp(a.blow, b.blow, t),
        free: Math.min(a.free, b.free),
        cup: mixHeld(a.cup, b.cup, t),
        book: mixHeld(a.book, b.book, t),
        leaf: t < 0.5 ? a.leaf : b.leaf,
        pen: t < 0.5 ? a.pen : b.pen,
        comb: t < 0.5 ? a.comb : b.comb,
        // the one being left goes quiet, but what is still off the desk keeps its place until it is down
        sound: { ...QUIET, cup: lerp(a.sound.cup, b.sound.cup, t), book: lerp(a.sound.book, b.sound.book, t), ...(t < 0.5 ? {} : { pen: b.sound.pen, page: b.sound.page, sip: b.sound.sip, tap: b.sound.tap }) }
    };
}

// ---------- where things are ----------
/** Where things are, seen from her seat: x = her left, y = up from the floor, z = behind her (she faces -Z) */
export interface DeskPlaces {
    /** Where she writes: the middle of her page, on the desk top */
    desk: Vector3;
    /** The middle of the window, or null */
    window: Vector3 | null;
    /** Her cup's bottom centre, her book's centre and her pen's centre on the desk, or null */
    cup: Vector3 | null;
    book: Vector3 | null;
    pen: Vector3 | null;
    /** The seat's top above the floor */
    seatY: number;
    /** The cup's body (radius, height) and the way its handle points; the book's size and the way across its pages (level) */
    cupShape?: { r: number; h: number; handle: Vector3 | null } | null;
    bookShape?: { w: number; h: number; t: number; across: Vector3 } | null;
    /** The pen's radius at its grip and its barrel, and its length */
    penShape?: { r: number; R: number; length: number } | null;
    /** A dressing table's: the middle of its mirror, its comb (middle) and the lip of the vase of flowers on it */
    mirror?: Vector3 | null;
    comb?: Vector3 | null;
    vase?: Vector3 | null;
    /** The middle of the blooms in that vase (none: a little above its lip) */
    blooms?: Vector3 | null;
}

// ---------- the model ----------
export interface Arm {
    arm: IMmdRuntimeBone;
    elbow: IMmdRuntimeBone;
    wrist: IMmdRuntimeBone | null;
    /** Shoulder joint (rest), upper arm and forearm lengths, rest directions and the rest bend plane's normal */
    S: Vector3;
    a: number;
    b: number;
    x0: Vector3;
    f0: Vector3;
    n0: Vector3;
}

export function frameRotation(from: Vector3, to: Vector3, n0: Vector3, n1: Vector3): Quaternion {
    const q1 = new Quaternion();
    Quaternion.FromUnitVectorsToRef(from, to, q1);
    const turned = n0.rotateByQuaternionToRef(q1, new Vector3());
    const angle = Math.atan2(Vector3.Dot(Vector3.Cross(turned, n1), to), Vector3.Dot(turned, n1));
    return Quaternion.RotationAxis(to, angle).multiply(q1);
}

/** Where the elbow goes when the wrist is put at `target` with the elbow toward `pole` (rest space), and the way to the wrist */
function solveElbow(arm: Arm, target: Vector3, pole: Vector3): { elbow: Vector3; t: Vector3; dist: number } {
    const d = target.subtract(arm.S);
    const len = d.length() || 1e-6;
    const dist = clamp(len, Math.abs(arm.a - arm.b) * 1.05 + 1e-4, (arm.a + arm.b) * 0.985);
    const t = d.scale(1 / len);
    const cosA = clamp((arm.a * arm.a + dist * dist - arm.b * arm.b) / (2 * arm.a * dist), -1, 1);
    const sinA = Math.sqrt(1 - cosA * cosA);
    let p = pole.subtract(t.scale(Vector3.Dot(pole, t)));
    if (p.lengthSquared() < 1e-8) p = FORWARD.subtract(t.scale(Vector3.Dot(FORWARD, t)));
    p.normalize();
    return { elbow: arm.S.add(t.scale(arm.a * cosA)).add(p.scale(arm.a * sinA)), t, dist };
}
/** Where the elbow goes for a wrist at `target` (rest space) */
export const elbowAt = (arm: Arm, target: Vector3, pole: Vector3): Vector3 => solveElbow(arm, target, pole).elbow;
/** How far a point is from the segment A–B */
export function segDist(x: number, y: number, z: number, A: Vector3, B: Vector3): number {
    const dx = B.x - A.x;
    const dy = B.y - A.y;
    const dz = B.z - A.z;
    const px = x - A.x;
    const py = y - A.y;
    const pz = z - A.z;
    const dd = dx * dx + dy * dy + dz * dz || 1e-12;
    const t = Math.max(0, Math.min(1, (px * dx + py * dy + pz * dz) / dd));
    return Math.hypot(px - dx * t, py - dy * t, pz - dz * t);
}

/** Two-bone IK in her rest space: rotations for the upper arm and the elbow that put the wrist at `target` */
export function reach(arm: Arm, target: Vector3, pole: Vector3): { arm: Quaternion; elbow: Quaternion } {
    const { elbow: elbowPos, t, dist } = solveElbow(arm, target, pole);
    const u1 = elbowPos.subtract(arm.S).normalize();
    const f1 = arm.S.add(t.scale(dist)).subtract(elbowPos).normalize();
    const n1 = Vector3.Cross(u1, f1);
    if (n1.lengthSquared() < 1e-8) n1.copyFrom(Vector3.Cross(u1, FORWARD));
    n1.normalize();
    const qArm = frameRotation(arm.x0, u1, arm.n0, n1);
    const local = f1.rotateByQuaternionToRef(Quaternion.Inverse(qArm), new Vector3());
    const qElbow = new Quaternion();
    Quaternion.FromUnitVectorsToRef(arm.f0, local.normalize(), qElbow);
    return { arm: qArm, elbow: qElbow };
}

export interface DeskPoser {
    readonly activity: DeskActivity;
    /** Seconds into it, and how long it lasts */
    readonly time: number;
    readonly length: number;
    /** Done: time to pick the next thing */
    readonly done: boolean;
    /** Her hips while seated (model space) */
    readonly hip: Vector3;
    /**
     * From her model's origin to the seat spot the places are measured from (her space): put her body at
     * seat - turned(shift), so her hips are over the seat, a little forward of its middle
     */
    readonly shift: Vector3;
    /** Starts an activity; what she holds is put down first (the current one runs its ending) */
    start(a: DeskActivity, seconds: number): void;
    /** Ends the current one soon (puts things down first) */
    wrapUp(): void;
    /** Activities she can do here (a cup, a book, a window) */
    can(a: DeskActivity): boolean;
    /** The flowers on her table are another bunch (another vase): its lip and its blooms (her space, as the places given) */
    setFlowers(lip: Vector3 | null, blooms: Vector3 | null): void;
    /** 0..1: she turns to you (talking); her head leaves its activity, her hands slow down */
    attention: number;
    /** A look up at you she has just started (how long, ms; 0 if none since last asked): look at the camera that long */
    takeGlance(): number;
    /** The look up she is giving now, if any (tests) */
    readonly glance: string | null;
    /** This frame's pose */
    readonly pose: DeskPose;
    readonly places: DeskPlaces;
    update(dt: number): void;
    /** The pose layer: call from the behavior's poseLayer */
    apply(ctx: PoseContext): void;
    /** Model-space (rest) positions of a few points of her body, for props.ts */
    readonly rest: {
        wrist: Record<"左" | "右", Vector3 | null>;
        hand: Record<"左" | "右", { along: Vector3; palm: Vector3; across: Vector3; length: number } | null>;
        /** Her pen in her right hand (rest space): where her thumb and index tips pinch it, the way to its tip, its tip */
        pen: { pinch: Vector3; dir: Vector3; tip: Vector3 } | null;
    };
    /** Tests: the solved hand targets, and her solved pen grip (with the finger joints it was solved for) */
    readonly debug: {
        reachable: Record<"R" | "L", number>;
        pen?: unknown;
        stroke?: { kind: string; pause: number; chin: number; writing: boolean; tip?: Vector3 };
        corner?: Vector3;
        chin?: Vector3;
        /** Writing: the way from her eyes to the page (pitch, yaw) and the way her face points (pitch), radians */
        gaze?: { pitch: number; yaw: number; face: number };
        /** How far each arm is from her chest (its skin to her chest's, rest space; Infinity: no chest found) */
        chestGap: Record<"R" | "L", number>;
        /** How far each hand is turned about the point it rests on (her chin) to keep off her chest, radians */
        pivotTurn: Record<"R" | "L", number>;
    };
}

/** How far her pen's tip sticks out past her pinching fingertips, in lengths of her palm (about 2.5 cm) */
const PEN_TIP_OUT = 0.32;
/** Her index finger round a pen: bent mostly at the knuckle and the middle joint, its last joint nearly straight */
const PEN_INDEX = [1.15, 0.9, 0.3] as const;
/** How much the pen leaning ~45° out from her hand counts (against fitting her fingers) */
const PEN_LEAN_WEIGHT = 1;

export function createDeskPoser(stage: Stage, fromSeat: DeskPlaces): DeskPoser {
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
        ikL: find("左足ＩＫ", "左足IK"),
        ikR: find("右足ＩＫ", "右足IK"),
        legL: find("左足"),
        kneeL: find("左ひざ", "左膝"),
        ankleL: find("左足首"),
        eyeL: find("左目"),
        eyeR: find("右目"),
        eyes: find("両目")
    };
    const scale = (restPos(B.head)?.y ?? 18) / 18;
    const hipRest = restPos(B.legL) ?? V(0, 10.5 * scale, 0);
    const kneeRest = restPos(B.kneeL);
    const thigh = kneeRest ? Math.max(1, hipRest.y - kneeRest.y) : 4.6 * scale;
    const headRest = restPos(B.head) ?? V(0, 18 * scale, 0);
    const neckRest = restPos(B.neck) ?? headRest.subtract(V(0, 1.2 * scale, 0));
    const pivot1 = restPos(B.upper) ?? V(0, hipRest.y + 0.8 * scale, 0);
    const pivot2 = restPos(B.upper2) ?? pivot1;
    const eyeL = restPos(B.eyeL);
    const eyeR = restPos(B.eyeR);
    const eyes = eyeL && eyeR ? eyeL.add(eyeR).scale(0.5) : (restPos(B.eyes) ?? headRest.add(V(0, 1.2 * scale, -0.5 * scale)));
    // a face is a little in front of its eye bones; the mouth and chin below them
    const mouthRest = eyes.add(V(0, -0.75 * scale, -0.45 * scale));
    // her chin: the lowest point of her face's skin under her eyes (the skin her head bone moves), else a guess
    const chinRest = ((): Vector3 => {
        const guess = eyes.add(V(0, -1.3 * scale, -0.25 * scale));
        const head = B.head;
        if (!head || !stage.mesh) return guess;
        let best: Vector3 | null = null;
        for (const mesh of stage.mesh.getChildMeshes()) {
            const sk = mesh.skeleton;
            const pos = mesh.getVerticesData("position");
            const idx = mesh.getVerticesData("matricesIndices");
            const wt = mesh.getVerticesData("matricesWeights");
            if (!sk || !pos || !idx || !wt) continue;
            const hi = sk.bones.indexOf(head.linkedBone as never);
            if (hi < 0) continue;
            for (let v = 0; v < pos.length / 3; v++) {
                let bi = -1;
                let bw = 0;
                for (let k = 0; k < 4; k++) {
                    if (wt[v * 4 + k]! > bw) {
                        bw = wt[v * 4 + k]!;
                        bi = idx[v * 4 + k]!;
                    }
                }
                if (bi !== hi) continue;
                const x = pos[v * 3]!;
                const y = pos[v * 3 + 1]!;
                const z = pos[v * 3 + 2]!;
                // in front, under her eyes, no lower than a face could be (not hair hanging off her head bone)
                if (Math.abs(x - eyes.x) > 0.35 * scale || y > eyes.y - 0.6 * scale || y < eyes.y - 1.8 * scale || z > eyes.z + 0.2 * scale) continue;
                if (!best || y < best.y) best = V(eyes.x, y, z);
            }
        }
        return best ?? guess;
    })();

    // sitting: hips come down onto the seat (a little above it: the hip joint is inside the body) and back
    const hipAboveSeat = 1.25 * scale;
    const drop = clamp(hipRest.y - (fromSeat.seatY + hipAboveSeat), -2 * scale, hipRest.y * 0.7);
    const back = 0.3 * scale;
    /** Her hips moved down onto the seat; and now, with however she has shifted on it (`settle`, each frame) */
    const centerSeat = V(0, -drop, back);
    const centerMove = centerSeat.clone();
    /**
     * Every so often she shifts on her seat: her hips a little to one side (her upper body leaning back over them),
     * a little turned, sitting up or down a little. Her hands stay where they are; it goes into every pose (base)
     */
    const settle = { x: 0, lean: 0, twist: 0, roll: 0 };
    const hip = V(hipRest.x, hipRest.y - drop, hipRest.z + back);
    // her hips a little forward of the seat's middle; everything measured from her model's origin from here on
    const shift = V(hip.x, 0, hip.z + 0.6 * scale);
    const moved = (v: Vector3 | null): Vector3 | null => (v ? v.add(shift) : null);
    const places: DeskPlaces = {
        desk: fromSeat.desk.add(shift),
        window: moved(fromSeat.window),
        cup: moved(fromSeat.cup),
        book: moved(fromSeat.book),
        pen: moved(fromSeat.pen),
        seatY: fromSeat.seatY,
        cupShape: fromSeat.cupShape ?? null,
        bookShape: fromSeat.bookShape ?? null,
        penShape: fromSeat.penShape ?? null,
        // a dressing table's (without these she can't comb her hair, tidy it at the mirror or see to the flowers)
        mirror: moved(fromSeat.mirror ?? null),
        comb: moved(fromSeat.comb ?? null),
        vase: moved(fromSeat.vase ?? null)
    };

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
    const armLen = arms.R ? arms.R.a + arms.R.b : 7 * scale;

    // ---------- her chest, which her arms keep off ----------
    // Her skin (and clothes) that her chest bones move, in rest space, and how thick her upper arm and forearm are.
    // An arm placed by IK only knows where its hand goes: with her hand at her chin the elbow hung down and her
    // forearm went into her chest, which her chest's physics then pushed aside (squashed out of shape). So each
    // frame, if an arm would go into it, its elbow swings round (the hand stays) to the nearest way it clears it.
    const chestSkin = ((): { pts: Float32Array; flesh: Record<"R" | "L", { a: number; b: number }> } | null => {
        if (!stage.mesh) return null;
        const byLinked = new Map<unknown, IMmdRuntimeBone>(bones.map((b) => [b.linkedBone, b]));
        const isChest = (b: IMmdRuntimeBone | null | undefined): boolean => !!b && /胸/.test(b.name) && !/上半身/.test(b.name);
        const UPPER_ARM = /^(右|左)腕(捩\d?)?$/;
        const FOREARM = /^(右|左)(ひじ|肘|手捩\d?)$/;
        const chest: number[] = [];
        const armPts: Record<string, number[]> = { Ra: [], Rb: [], La: [], Lb: [] };
        for (const mesh of stage.mesh.getChildMeshes()) {
            const sk = mesh.skeleton;
            const pos = mesh.getVerticesData("position");
            const idx = mesh.getVerticesData("matricesIndices");
            const wt = mesh.getVerticesData("matricesWeights");
            if (!sk || !pos || !idx || !wt) continue;
            const map = sk.bones.map((b) => byLinked.get(b) ?? null);
            for (let v = 0; v < pos.length / 3; v++) {
                let w = 0;
                let best: IMmdRuntimeBone | null = null;
                let bw = 0;
                for (let k = 0; k < 4; k++) {
                    const b = map[idx[v * 4 + k]!];
                    const x = wt[v * 4 + k]!;
                    if (isChest(b)) w += x;
                    if (x > bw) {
                        bw = x;
                        best = b ?? null;
                    }
                }
                if (w >= 0.35) chest.push(pos[v * 3]!, pos[v * 3 + 1]!, pos[v * 3 + 2]!);
                else if (best && (UPPER_ARM.test(best.name) || FOREARM.test(best.name))) {
                    armPts[(best.name[0] === "右" ? "R" : "L") + (UPPER_ARM.test(best.name) ? "a" : "b")]!.push(pos[v * 3]!, pos[v * 3 + 1]!, pos[v * 3 + 2]!);
                }
            }
        }
        if (chest.length < 30) return null;
        // a few hundred points are plenty to keep an arm off it
        const n = chest.length / 3;
        const every = Math.max(1, Math.floor(n / 700));
        const pts: number[] = [];
        for (let i = 0; i < n; i += every) pts.push(chest[i * 3]!, chest[i * 3 + 1]!, chest[i * 3 + 2]!);
        // an arm's thickness: the middle of its skin's distances from its bone (upper arm: shoulder to elbow; forearm:
        // elbow to wrist)
        const thick = (list: number[], A: Vector3 | undefined, B: Vector3 | undefined, guess: number): number => {
            if (!A || !B || list.length < 30) return guess;
            const ds: number[] = [];
            for (let i = 0; i < list.length; i += 3) ds.push(segDist(list[i]!, list[i + 1]!, list[i + 2]!, A, B));
            ds.sort((x, y) => x - y);
            return ds[Math.floor(ds.length / 2)]!;
        };
        const flesh = (side: "R" | "L"): { a: number; b: number } => {
            const arm = arms[side];
            const E = arm ? arm.S.add(arm.x0.scale(arm.a)) : undefined;
            const W = arm && E ? E.add(arm.f0.scale(arm.b)) : undefined;
            return { a: thick(armPts[side + "a"]!, arm?.S, E, 0.45 * scale), b: thick(armPts[side + "b"]!, E, W, 0.35 * scale) };
        };
        return { pts: new Float32Array(pts), flesh: { R: flesh("R"), L: flesh("L") } };
    })();
    /** How far from her chest a segment is, less its thickness (rest space; Infinity without a chest) */
    const chestGap = (A: Vector3, B: Vector3, r: number): number => {
        if (!chestSkin) return Infinity;
        const p = chestSkin.pts;
        let min = Infinity;
        for (let i = 0; i < p.length; i += 3) min = Math.min(min, segDist(p[i]!, p[i + 1]!, p[i + 2]!, A, B));
        return min - r;
    };
    /**
     * How much room an arm wants between itself and her chest's skin: just off it, so with her chin in her hand the
     * elbow stays in front of her chest (her forearm resting by it) and only leaves it as far as stops it squashing
     */
    const CHEST_ROOM = 0.03;
    /**
     * A point of an arm (its rest space: the arm is solved below its shoulder's turn) in her body's rest space, where
     * her chest's skin is measured
     */
    const inBody = (side: "R" | "L", shoulder: Quaternion | null) => (v: Vector3): Vector3 => (shoulder && shoulderJoint[side] ? turnAbout(v, shoulderJoint[side]!, shoulder) : v);
    /** Her upper arm may rest against the side of her chest: only further in than this does her elbow swing */
    const UPPER_ROOM = -0.05;
    /** How far round an elbow may swing to keep off her chest (radians each way) */
    const CHEST_SWING = 1.8;
    const swing = { R: 0, L: 0 };
    /**
     * The pole to solve an arm with: `pole`, or, when that puts the arm into her chest, the same turned round the
     * line from shoulder to hand as little as clears it (its elbow above the desk, and never further back toward her:
     * the other way round tucks it under her chest); eased from frame to frame
     */
    const offChest = (side: "R" | "L", arm: Arm, target: Vector3, pole: Vector3, bend: Bend, dt: number, shoulder: Quaternion | null): Vector3 => {
        if (!chestSkin) return pole;
        const body = inBody(side, shoulder);
        const flesh = chestSkin.flesh[side];
        const room = CHEST_ROOM * scale;
        const axis = target.subtract(arm.S);
        if (axis.lengthSquared() < 1e-8) return pole;
        axis.normalize();
        const turned = (psi: number): Vector3 => (psi === 0 ? pole : pole.rotateByQuaternionToRef(Quaternion.RotationAxis(axis, psi), new Vector3()));
        const deskY = places.desk.y + flesh.b;
        const gap = (psi: number): { chest: number; desk: number; back: number } => {
            const E = elbowAt(arm, target, turned(psi));
            const W = target;
            const chest = Math.min(chestGap(body(arm.S), body(E), flesh.a) - (UPPER_ROOM - CHEST_ROOM) * scale, chestGap(body(E), body(W), flesh.b));
            const at = posed(body(E), bend);
            // she faces -z: how far back toward her body the elbow is
            return { chest, desk: at.y - deskY, back: at.z };
        };
        let want = 0;
        const here = gap(0);
        if (here.chest < room) {
            // the nearest swing either way that clears it (and keeps the elbow above the desk); else the clearest
            let best: { psi: number; chest: number } = { psi: 0, chest: here.chest };
            let found = false;
            for (let k = 1; k <= 36 && !found; k++) {
                for (const sgn of [1, -1]) {
                    const psi = sgn * (k / 36) * CHEST_SWING;
                    const g = gap(psi);
                    if (g.desk < 0 || g.back > here.back) continue;
                    if (g.chest >= room) {
                        best = { psi, chest: g.chest };
                        found = true;
                        break;
                    }
                    if (g.chest > best.chest) best = { psi, chest: g.chest };
                }
            }
            want = best.psi;
        }
        swing[side] += (want - swing[side]) * Math.min(1, dt / 0.25);
        poser.debug.chestGap[side] = gap(swing[side]).chest;
        return turned(swing[side]);
    };

    /** How far round the point it rests on (her chin) a hand may turn, to keep her forearm off her chest (radians) */
    const PIVOT_TURN = 1.1;
    /**
     * Which way it turns, from "wrist forward" (away from her) toward "wrist out to her side" (radians). Straight
     * forward, her wrist moves on while her elbow below barely follows, so the wrist bends back by about the whole
     * turn; a little out to her side, her forearm leans in toward her chin with it. Much more puts her forearm across
     * the middle of her chest, which then pushes it aside.
     */
    const PIVOT_OUT = 0.3;
    /**
     * How far round her shoulder comes while her chin is on that hand (radians, at the shoulder joint): leaning on an
     * elbow brings it forward, and with it her elbow, so her forearm leans back toward her chin and her wrist bends
     * less (on her: some 35° instead of 57°, about as much as with no turn at all)
     */
    const CHIN_SHOULDER = 0.5;
    const pivotTurn = { R: 0, L: 0 };
    /**
     * For a hand resting on `pivot` (rest space, as much as `w`) with its wrist at `target`: if her forearm would go
     * into her chest with the elbow where it hangs (`pole`), the hand turned about the pivot (its wrist forward and out
     * to her side, PIVOT_OUT) as little as clears it (at most PIVOT_TURN × w); eased from frame to frame. The turn
     * (rest space, about the pivot), or null. Her elbow only swings (offChest) if this is not enough.
     */
    const turnOffChest = (side: "R" | "L", target: Vector3, pivot: Vector3, w: number, dt: number, armAt: (W: Vector3) => { E: Vector3; W: Vector3 }): Quaternion | null => {
        let want = 0;
        const u = target.subtract(pivot);
        const forward = Vector3.Cross(u, FORWARD);
        let axis: Vector3 | null = null;
        if (forward.lengthSquared() > 1e-8) {
            forward.normalize();
            // turning about `forward` moves the wrist forward; about `across`, to her right (-x): out for her right hand
            const across = Vector3.Cross(forward, u).normalize();
            axis = forward.scale(Math.cos(PIVOT_OUT)).add(across.scale((side === "L" ? -1 : 1) * Math.sin(PIVOT_OUT))).normalize();
        }
        if (chestSkin && axis && w > 1e-3) {
            const flesh = chestSkin.flesh[side];
            // her forearm's rigid body off her chest's skin: on some models it is fatter than the skin (hers: 0.42
            // against 0.30), and it is the body that pushes her chest's physics aside
            const room = Math.max(CHEST_ROOM * scale, (stage.forearmBodies?.[side] ?? 0) - flesh.b);
            const fore = (th: number): number => {
                const at = armAt(th === 0 ? target : pivot.add(u.rotateByQuaternionToRef(Quaternion.RotationAxis(axis!, th), new Vector3())));
                return chestGap(at.E, at.W, flesh.b);
            };
            if (fore(0) < room) {
                const most = PIVOT_TURN * Math.min(1, w);
                want = most;
                for (let k = 1; k <= 18; k++) {
                    if (fore((k / 18) * most) >= room) {
                        want = (k / 18) * most;
                        break;
                    }
                }
            }
        }
        pivotTurn[side] += (want - pivotTurn[side]) * Math.min(1, dt / 0.25);
        if (pivotTurn[side] < 1e-4 || !axis) return null;
        return Quaternion.RotationAxis(axis, pivotTurn[side]);
    };

    // her shoulders: they come up a little as she breathes in (and in a stretch); her arms are solved below them
    const shoulderBones = { R: find("右肩"), L: find("左肩") };
    const shoulderJoint = { R: restPos(shoulderBones.R), L: restPos(shoulderBones.L) };
    /** The shoulder's turn that lifts the top of its arm by about `lift` radians (and brings it `forward` radians round), or null */
    const shoulderTurn = (side: "R" | "L", lift: number, forward = 0): Quaternion | null => {
        const arm = arms[side];
        const P = shoulderJoint[side];
        if (!arm || !P || !shoulderBones[side] || (Math.abs(lift) < 1e-5 && Math.abs(forward) < 1e-5)) return null;
        const d = arm.S.subtract(P);
        const len = d.length();
        if (len < 1e-4) return null;
        const q = new Quaternion();
        Quaternion.FromUnitVectorsToRef(d.scale(1 / len), d.add(V(0, Math.tan(lift) * len, -Math.tan(forward) * len)).normalize(), q);
        return q;
    };

    // fingers: bones and the axis each curls about (toward the palm), from the hand's rest shape
    interface FingerRig {
        bones: IMmdRuntimeBone[];
        axis: Vector3;
        finger: Finger;
    }
    const handInfo = (side: "左" | "右"): { along: Vector3; palm: Vector3; across: Vector3; length: number } | null => {
        const wrist = restPos(find(side + "手首", side + "手腕"));
        const index = restPos(find(fingerBones(names, side, "人指")[0] ?? ""));
        const little = restPos(find(fingerBones(names, side, "小指")[0] ?? ""));
        const middle = restPos(find(fingerBones(names, side, "中指")[0] ?? ""));
        if (!wrist || !index || !little || !middle) return null;
        const alongRaw = middle.subtract(wrist);
        const across = index.subtract(little).normalize();
        const palm = Vector3.Cross(alongRaw, little.subtract(index))
            .normalize()
            .scale(side === "左" ? 1 : -1);
        return { along: alongRaw.normalize(), palm, across, length: alongRaw.length() };
    };
    const hands = { 左: handInfo("左"), 右: handInfo("右") };
    const fingerRig = (side: "左" | "右"): FingerRig[] => {
        const info = hands[side];
        const out: FingerRig[] = [];
        for (const f of FINGERS) {
            const bs = fingerBones(names, side, f)
                .map((n) => find(n))
                .filter((b): b is IMmdRuntimeBone => !!b);
            if (bs.length < 2) continue;
            const first = restPos(bs[0]!)!;
            const last = restPos(bs[bs.length - 1]!)!;
            const dir = last.subtract(first).normalize();
            const palm = info?.palm ?? V(0, -1, 0);
            const axis = Vector3.Cross(dir, palm);
            if (axis.lengthSquared() < 1e-6) continue;
            out.push({ bones: bs, axis: axis.normalize(), finger: f });
        }
        return out;
    };
    const fingers = { R: fingerRig("右"), L: fingerRig("左") };
    const wrists = { R: find("右手首", "右手腕"), L: find("左手首", "左手腕") };

    // ---------- her pen grip, solved once for this model's hand ----------
    // A finger posed for a curl, the thumb turned across by `opp` (hand rest space): each bone's turn is about its own
    // joint, carried down the finger; its joints (and tip) and each bone's turn from rest
    const fingerTurn = (f: FingerRig, j: number, deg: number, opp: number, along: Vector3): Quaternion => {
        const q = Quaternion.RotationAxis(f.axis, (deg * Math.PI) / 180);
        return f.finger === "親指" && j === 0 && opp !== 0 ? Quaternion.RotationAxis(along, opp).multiply(q) : q;
    };
    const fingerRest = (side: "左" | "右", f: FingerRig): Vector3[] => {
        const rest = f.bones.map((b) => restPos(b)!);
        const last = rest[rest.length - 1]!;
        rest.push(restPos(find(`${side}${f.finger}先`)) ?? last.add(last.subtract(rest[rest.length - 2] ?? last).scale(0.8)));
        return rest;
    };
    const fingerPose = (side: "左" | "右", f: FingerRig, curl: number, opp: number, profile?: readonly number[]): { joints: Vector3[]; turns: Quaternion[] } => {
        const along = hands[side]?.along ?? V(side === "右" ? -1 : 1, 0, 0);
        const rest = fingerRest(side, f);
        const angles = jointAngles(f.finger, curl, f.bones.length, profile);
        const joints = [rest[0]!];
        const turns: Quaternion[] = [];
        let turn = Quaternion.Identity();
        for (let j = 0; j < f.bones.length; j++) {
            turn = turn.multiply(fingerTurn(f, j, angles[j]!, opp, along));
            turns.push(turn);
            joints.push(joints[j]!.add(rest[j + 1]!.subtract(rest[j]!).rotateByQuaternionToRef(turn, new Vector3())));
        }
        return { joints, turns };
    };

    // Her right hand's skin in rest space, each vertex with the bone that moves it most (the palm with the wrist bone)
    const handSkin = ((): { palm: Float32Array; bone: Map<IMmdRuntimeBone, Float32Array> } | null => {
        const wrist = wrists.R;
        if (!wrist || !stage.mesh) return null;
        const ours = new Set<IMmdRuntimeBone>([wrist, ...fingers.R.flatMap((f) => f.bones)]);
        const byLinked = new Map<unknown, IMmdRuntimeBone>(bones.map((b) => [b.linkedBone, b]));
        const lists = new Map<IMmdRuntimeBone, number[]>();
        for (const mesh of stage.mesh.getChildMeshes()) {
            const sk = mesh.skeleton;
            const pos = mesh.getVerticesData("position");
            const idx = mesh.getVerticesData("matricesIndices");
            const wt = mesh.getVerticesData("matricesWeights");
            if (!sk || !pos || !idx || !wt) continue;
            const map = sk.bones.map((b) => byLinked.get(b) ?? null);
            for (let v = 0; v < pos.length / 3; v++) {
                let best = -1;
                let bw = 0;
                for (let k = 0; k < 4; k++) {
                    if (wt[v * 4 + k]! > bw) {
                        bw = wt[v * 4 + k]!;
                        best = idx[v * 4 + k]!;
                    }
                }
                const b = map[best];
                if (!b || !ours.has(b)) continue;
                let list = lists.get(b);
                if (!list) lists.set(b, (list = []));
                list.push(pos[v * 3]!, pos[v * 3 + 1]!, pos[v * 3 + 2]!);
            }
        }
        if (!lists.size) return null;
        const bone = new Map<IMmdRuntimeBone, Float32Array>();
        for (const [b, l] of lists) if (b !== wrist) bone.set(b, new Float32Array(l));
        return { palm: new Float32Array(lists.get(wrist) ?? []), bone };
    })();

    /**
     * Her pen pinched between the pads of her thumb and index finger, lying back through the web between her thumb
     * and her index knuckle and out over her hand, her middle finger under it. First, from her finger bones alone:
     * the curls (and the thumb's turn) that put her thumb and index pads a pen's width apart (with their flesh) on
     * either side of a line through that web, her thumb on its thumb side, leaning out ~45° from her hand. Then the
     * best few are tried against her hand's real skin: the pen moved square to itself to sit evenly between the
     * pads, scored by how deep any of her skin goes into it and how far the pads are from touching it.
     */
    const solvePenGrip = (): {
        curl: Curl;
        thumbOpp: number;
        pinch: Vector3;
        dir: Vector3;
        tip: Vector3;
        fit: { into: number; palmInto: number; inside: number; thumb: number; index: number; middle: number };
        points: Record<string, Vector3[]>;
    } | null => {
        const info = hands.右;
        const wrist = restPos(wrists.R);
        const rig = fingers.R;
        const thumb = rig.find((f) => f.finger === "親指");
        const index = rig.find((f) => f.finger === "人指");
        const middle = rig.find((f) => f.finger === "中指");
        if (!info || !wrist || !thumb || !index) return null;
        const L = info.length;
        const rGrip = places.penShape?.r ?? 0.047;
        const rBarrel = places.penShape?.R ?? 0.056;
        const penLen = places.penShape?.length ?? 1.75;
        const tipOut = PEN_TIP_OUT * L;
        // how thick each finger bone's flesh is round it (the middle of its skin's distances from the bone)
        const fleshOf = new Map<IMmdRuntimeBone, number>();
        const flesh = (f: FingerRig, j: number): number => {
            const known = fleshOf.get(f.bones[j]!);
            if (known !== undefined) return known;
            const r = measureFlesh(f, j);
            fleshOf.set(f.bones[j]!, r);
            return r;
        };
        const measureFlesh = (f: FingerRig, j: number): number => {
            const pts = handSkin?.bone.get(f.bones[j]!);
            const rest = fingerRest("右", f);
            if (!pts || pts.length < 9) return 0.09 * L;
            const a = rest[j]!;
            const d = rest[j + 1]!.subtract(a);
            const dd = d.lengthSquared() || 1e-9;
            const ds: number[] = [];
            for (let i = 0; i < pts.length; i += 3) {
                const px = pts[i]! - a.x;
                const py = pts[i + 1]! - a.y;
                const pz = pts[i + 2]! - a.z;
                const t = Math.max(0, Math.min(1, (px * d.x + py * d.y + pz * d.z) / dd));
                ds.push(Math.hypot(px - d.x * t, py - d.y * t, pz - d.z * t));
            }
            ds.sort((x, y) => x - y);
            return ds[Math.floor(ds.length / 2)]!;
        };
        const nT = thumb.bones.length;
        const nI = index.bones.length;
        const padGap = 2 * rGrip + flesh(thumb, nT - 1) + flesh(index, nI - 1);
        const knuckleR = (f: FingerRig, j: number): number => rBarrel + flesh(f, j);
        const offLine = (p: Vector3, from: Vector3, dir: Vector3): number => {
            const d = p.subtract(from);
            return d.subtract(dir.scale(Vector3.Dot(d, dir))).length();
        };
        const pad = (P: Vector3[]): Vector3 => Vector3.Lerp(P[P.length - 2]!, P[P.length - 1]!, 0.6);
        const COS = Math.cos((45 * Math.PI) / 180);

        // ---- first: her bones ----
        interface Try {
            ct: number;
            opp: number;
            ci: number;
            u: number;
        }
        const thumbAt = new Map<string, Vector3[]>();
        const indexAt = new Map<string, Vector3[]>();
        const posedThumb = (ct: number, opp: number): Vector3[] => {
            const key = `${ct.toFixed(3)} ${opp.toFixed(3)}`;
            let P = thumbAt.get(key);
            if (!P) thumbAt.set(key, (P = fingerPose("右", thumb, ct, opp).joints));
            return P;
        };
        const posedIndex = (ci: number): Vector3[] => {
            const key = ci.toFixed(3);
            let P = indexAt.get(key);
            if (!P) indexAt.set(key, (P = fingerPose("右", index, ci, 0, PEN_INDEX).joints));
            return P;
        };
        const line = (c: Try): { score: number; pinch: Vector3; web: Vector3; dir: Vector3 } => {
            const T = posedThumb(c.ct, c.opp);
            const I = posedIndex(c.ci);
            const pt = pad(T);
            const pi = pad(I);
            const pinch = pt.add(pi).scale(0.5);
            const across = pt.subtract(pi);
            const gap = across.length();
            const radial = Math.max(0, 0.3 * gap - Vector3.Dot(across, info.across));
            // the web: between her index knuckle and the root of her thumb's first bone
            const web = Vector3.Lerp(I[0]!, T[1]!, c.u);
            const dir = pinch.subtract(web).normalize();
            const side = Vector3.Dot(across.scale(1 / (gap || 1)), dir);
            let clear = 0;
            for (const [f, P, js] of [
                [index, I, [0, 1]],
                [thumb, T, [1, nT - 2]]
            ] as const) {
                for (const j of js) {
                    if (j < 0 || j >= P.length - 1) continue;
                    clear += Math.max(0, knuckleR(f, j) - offLine(Vector3.Lerp(P[j]!, P[j + 1]!, 0.5), web, dir)) ** 2;
                }
            }
            const score =
                (gap - padGap) ** 2 + 0.05 * side ** 2 + radial ** 2 + PEN_LEAN_WEIGHT * (Vector3.Dot(dir, info.along) - COS) ** 2 + 2 * clear + 0.01 * (c.ci - 0.35) ** 2;
            return { score, pinch, web, dir };
        };
        const tries: { score: number; c: Try }[] = [];
        for (let ct = 0; ct <= 1.0001; ct += 0.05) {
            for (let opp = -0.9; opp <= 0.9001; opp += 0.1) {
                for (let ci = 0.05; ci <= 0.8001; ci += 0.05) {
                    for (const u of [0.3, 0.5, 0.7]) {
                        const c = { ct, opp, ci, u };
                        tries.push({ score: line(c).score, c });
                    }
                }
            }
        }
        tries.sort((x, y) => x.score - y.score);

        // ---- then: her skin ----
        // the pen's radius at a distance from its tip (a short cone, its grip, its barrel)
        const radiusAt = (t: number): number => (t < 0 || t > penLen ? -1 : t < 0.07 * penLen ? (rGrip * t) / (0.07 * penLen) : t < 0.26 * penLen ? rGrip : rBarrel);
        const posed = (pts: Float32Array, a: Vector3, b: Vector3, q: Quaternion, each: (x: number, y: number, z: number) => void): void => {
            const x = q.x;
            const y = q.y;
            const z = q.z;
            const w = q.w;
            const m = [1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w), 2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w), 2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)];
            for (let i = 0; i < pts.length; i += 3) {
                const px = pts[i]! - a.x;
                const py = pts[i + 1]! - a.y;
                const pz = pts[i + 2]! - a.z;
                each(b.x + m[0]! * px + m[1]! * py + m[2]! * pz, b.y + m[3]! * px + m[4]! * py + m[5]! * pz, b.z + m[6]! * px + m[7]! * py + m[8]! * pz);
            }
        };
        // a hand pose's skin against the pen (tip at `tip`, pointing `dir`): the deepest her fingers and her palm go
        // in, how much of them does, and how far her thumb's, index and middle fingers' last bones are from it (with
        // the nearest point of the thumb's and the index finger's)
        interface Fit {
            into: number;
            palmInto: number;
            inside: number;
            thumb: number;
            index: number;
            middle: number;
            nearT: Vector3;
            nearI: Vector3;
        }
        const skinFit = (c: Try, cm: number, tip: Vector3, dir: Vector3): Fit => {
            const fit: Fit = { into: 0, palmInto: 0, inside: 0, thumb: Infinity, index: Infinity, middle: Infinity, nearT: tip, nearI: tip };
            let which: "thumb" | "index" | "middle" | "palm" | null = null;
            const at = (x: number, y: number, z: number): void => {
                const px = x - tip.x;
                const py = y - tip.y;
                const pz = z - tip.z;
                const t = -(px * dir.x + py * dir.y + pz * dir.z); // up the pen from its tip
                const r = radiusAt(t);
                if (r < 0) return;
                const d = Math.hypot(px + dir.x * t, py + dir.y * t, pz + dir.z * t) - r;
                if (d < 0) {
                    fit.inside++;
                    if (which === "palm") fit.palmInto = Math.max(fit.palmInto, -d);
                    else fit.into = Math.max(fit.into, -d);
                }
                if (which && which !== "palm" && d < fit[which]) {
                    fit[which] = d;
                    if (which === "thumb") fit.nearT = new Vector3(x, y, z);
                    else if (which === "index") fit.nearI = new Vector3(x, y, z);
                }
            };
            if (handSkin) {
                which = "palm";
                posed(handSkin.palm, Vector3.Zero(), Vector3.Zero(), Quaternion.Identity(), at);
            }
            for (const f of rig) {
                const [curl, opp] =
                    f === thumb ? [c.ct, c.opp] : f === index ? [c.ci, 0] : f === middle ? [cm, 0] : [f.finger === "薬指" ? 0.78 : 0.88, 0];
                const { joints, turns } = fingerPose("右", f, curl, opp, f === index ? PEN_INDEX : undefined);
                const rest = fingerRest("右", f);
                f.bones.forEach((b, j) => {
                    const pts = handSkin?.bone.get(b);
                    if (!pts) return;
                    which = j === f.bones.length - 1 ? (f === thumb ? "thumb" : f === index ? "index" : f === middle ? "middle" : null) : null;
                    posed(pts, rest[j]!, joints[j]!, turns[j]!, at);
                });
            }
            return fit;
        };
        // a try, the pen sat evenly between her pads (moved square to itself toward the one further off), scored
        const CM = 0.6;
        const judge = (c: Try): { score: number; pinch: Vector3; dir: Vector3; fit: Fit } => {
            const l = line(c);
            let pinch = l.pinch;
            let dir = l.dir;
            let fit = skinFit(c, CM, pinch.add(dir.scale(tipOut)), dir);
            for (let k = 0; k < 2; k++) {
                const toT = fit.nearT.subtract(pinch);
                toT.subtractInPlace(dir.scale(Vector3.Dot(toT, dir)));
                if (toT.lengthSquared() < 1e-9 || !isFinite(fit.thumb) || !isFinite(fit.index)) break;
                pinch = pinch.add(toT.normalize().scale((fit.thumb - fit.index) / 2));
                dir = pinch.subtract(l.web).normalize();
                fit = skinFit(c, CM, pinch.add(dir.scale(tipOut)), dir);
            }
            const touch = 0.004; // just touching: a little give in her finger pads
            const score =
                3000 * fit.into ** 2 +
                300 * Math.max(0, fit.palmInto - 0.01) ** 2 +
                0.001 * fit.inside +
                30 * ((fit.thumb + touch) ** 2 + (fit.index + touch) ** 2) +
                l.score;
            return { score, pinch, dir, fit };
        };
        type Judged = { c: Try } & ReturnType<typeof judge>;
        let best: Judged | null = null;
        if (!handSkin) {
            const c = tries[0]!.c;
            const l = line(c);
            best = { c, score: 0, pinch: l.pinch, dir: l.dir, fit: { into: 0, palmInto: 0, inside: 0, thumb: 0, index: 0, middle: 0, nearT: l.pinch, nearI: l.pinch } };
        } else {
            // from a few of the best by her bones (not all neighbours), climb on her skin
            const starts: Try[] = [];
            for (const t of tries) {
                if (starts.length >= 6) break;
                if (starts.some((s) => Math.abs(s.ct - t.c.ct) < 0.12 && Math.abs(s.opp - t.c.opp) < 0.25 && Math.abs(s.ci - t.c.ci) < 0.12)) continue;
                starts.push(t.c);
            }
            for (const start of starts) {
                let cur: Judged = { c: start, ...judge(start) };
                for (const step of [1, 0.5]) {
                    for (let it = 0; it < 30; it++) {
                        let moved = false;
                        for (const [k, d, lo, hi] of [
                            ["ct", 0.05, 0, 1],
                            ["opp", 0.1, -1, 1],
                            ["ci", 0.05, 0, 0.9],
                            ["u", 0.1, 0.1, 0.9]
                        ] as const) {
                            for (const sgn of [-1, 1]) {
                                const v = cur.c[k] + sgn * d * step;
                                if (v < lo - 1e-6 || v > hi + 1e-6) continue;
                                const c = { ...cur.c, [k]: v };
                                const j = judge(c);
                                if (j.score < cur.score - 1e-7) {
                                    cur = { c, ...j };
                                    moved = true;
                                }
                            }
                        }
                        if (!moved) break;
                    }
                }
                if (!best || cur.score < best.score) best = cur;
            }
        }
        if (!best) return null;
        // her middle finger: curled until it nearly touches it from below, never into it
        let cm = CM;
        if (middle && handSkin) {
            const tipAt = best.pinch.add(best.dir.scale(tipOut));
            let bestM = Infinity;
            for (let m = 0.2; m <= 1.0001; m += 0.05) {
                const f = skinFit(best.c, m, tipAt, best.dir);
                const sc = 3000 * Math.max(0, f.into - best.fit.into) ** 2 + (Math.max(0, f.middle) - 0.003) ** 2;
                if (sc < bestM) {
                    bestM = sc;
                    cm = m;
                }
            }
            best.fit = skinFit(best.c, cm, tipAt, best.dir);
        }
        const T = posedThumb(best.c.ct, best.c.opp);
        const I = posedIndex(best.c.ci);
        const M = middle ? fingerPose("右", middle, cm, 0).joints : [];
        const tip = best.pinch.add(best.dir.scale(tipOut));
        const { into, palmInto, inside, thumb: gapT, index: gapI, middle: gapM } = best.fit;
        return {
            curl: [best.c.ct, best.c.ci, cm, 0.78, 0.88],
            thumbOpp: best.c.opp,
            pinch: best.pinch,
            dir: best.dir,
            tip,
            fit: { into, palmInto, inside, thumb: gapT, index: gapI, middle: gapM },
            points: { T, I, M }
        };
    };
    const solveStart = performance.now();
    const penGrip = solvePenGrip();
    const penSolveMs = performance.now() - solveStart;

    // ---------- her body, posed: rest space <-> where things are after sitting and leaning ----------
    interface Bend {
        q1: Quaternion;
        q2: Quaternion;
        qn: Quaternion;
        qh: Quaternion;
    }
    const bendOf = (p: DeskPose): Bend => ({
        q1: qY(p.twist).multiply(qX(p.lean)).multiply(qZ(p.roll)),
        q2: qX(p.lean2),
        qn: qPYR(p.neck),
        qh: qPYR(p.head)
    });
    const turnAbout = (v: Vector3, pivot: Vector3, q: Quaternion): Vector3 => v.subtract(pivot).rotateByQuaternionToRef(q, new Vector3()).add(pivot);
    /** A point of her upper body (rest space) where it is now; with `head`, a point of her head */
    const posed = (v: Vector3, b: Bend, head = false): Vector3 => {
        let p = v;
        if (head) {
            p = turnAbout(p, headRest, b.qh);
            p = turnAbout(p, neckRest, b.qn);
        }
        p = turnAbout(p, pivot2, b.q2);
        p = turnAbout(p, pivot1, b.q1);
        return p.add(centerMove);
    };
    /** A target in her space, in the rest space of her arms (undo the leaning and sitting, and the shoulder's lift) */
    const unposed = (v: Vector3, b: Bend, side?: "R" | "L", shoulder?: Quaternion | null): Vector3 => {
        let p = v.subtract(centerMove);
        p = turnAbout(p, pivot1, Quaternion.Inverse(b.q1));
        p = turnAbout(p, pivot2, Quaternion.Inverse(b.q2));
        if (side && shoulder) p = turnAbout(p, shoulderJoint[side]!, Quaternion.Inverse(shoulder));
        return p;
    };

    // ---------- the activities ----------
    const D = places.desk;
    const s = scale;
    const poleR = V(-1, -0.7, 0.6);
    const poleL = V(1, -0.7, 0.6);
    const restHands = (): { R: HandPose; L: HandPose } => ({
        R: { at: D.add(V(-1.9 * s, 0.42 * s, 2.5 * s)), pole: poleR, wrist: V(0.05, 0.25, 0), curl: SHAPE.relaxed },
        L: { at: D.add(V(1.9 * s, 0.42 * s, 2.5 * s)), pole: poleL, wrist: V(0.05, -0.25, 0), curl: SHAPE.relaxed }
    });
    const cupHome = places.cup ?? D.add(V(-3 * s, 0, 0));
    const bookHome = places.book ?? D.add(V(3 * s, 0, 0));
    const base = (): DeskPose => ({
        lean: -0.13 + settle.lean,
        lean2: -0.05,
        twist: settle.twist,
        roll: settle.roll,
        shoulder: 0,
        neck: V(-0.06, 0, 0),
        head: V(-0.14, 0, 0),
        ...restHands(),
        eyes: 0,
        eyesDown: 0,
        blow: 0,
        free: 0,
        cup: { held: 0, at: cupHome, turn: Quaternion.Identity(), grip: { R: 0, L: 0 } },
        book: { held: 0, at: bookHome, turn: Quaternion.Identity(), grip: { R: 0, L: 0 } },
        leaf: null,
        pen: 0,
        comb: 0,
        sound: { ...QUIET }
    });
    /** The cup hand is the one on its side; it holds the cup from the outside */
    const cupSide: "R" | "L" = cupHome.x <= 0 ? "R" : "L";
    const cupSign = cupSide === "R" ? -1 : 1;

    // ---------- holding things: a hand placed by where its palm touches, the way it points and its palm faces ----------
    const UP = V(0, 1, 0);
    const handLength = (side: "R" | "L"): number => hands[side === "R" ? "右" : "左"]?.length ?? 1.1 * s;
    /** The wrist of a hand whose palm, in its middle, touches `contact` (her space) */
    const wristAt = (side: "R" | "L", contact: Vector3, along: Vector3, palm: Vector3): Vector3 => {
        const L = handLength(side);
        return contact.subtract(along.scale(0.45 * L)).subtract(palm.scale(0.16 * L));
    };
    /**
     * The wrist of a hand pointing `along`, palm `palm`, whose thumb and index tips meet at `point` (her space): where
     * they meet for that curl is worked out from her own finger bones (in her hand's rest frame), not guessed
     */
    const pinchMemo = new Map<string, Vector3 | null>();
    const pinchWrist = (side: "R" | "L", point: Vector3, along: Vector3, palm: Vector3, curl: Curl, opp: number): Vector3 => {
        const key = `${side}${curl.join()}${opp}`;
        let off = pinchMemo.get(key);
        if (off === undefined) {
            const sd = side === "R" ? "右" : "左";
            const info = hands[sd];
            const wrist = restPos(wrists[side]);
            const thumb = fingers[side].find((f) => f.finger === "親指");
            const index = fingers[side].find((f) => f.finger === "人指");
            off = null;
            if (info && wrist && thumb && index) {
                const tip = (f: FingerRig, c: number): Vector3 => fingerPose(sd, f, c, opp).joints.at(-1)!;
                const mid = tip(thumb, curl[0]).add(tip(index, curl[1])).scale(0.5).subtract(wrist);
                const a = info.along;
                const pa = info.palm.subtract(a.scale(Vector3.Dot(info.palm, a))).normalize();
                off = V(Vector3.Dot(mid, a), Vector3.Dot(mid, pa), Vector3.Dot(mid, Vector3.Cross(a, pa)));
            }
            pinchMemo.set(key, off);
        }
        if (!off) return point.subtract(along.scale(0.95 * handLength(side)));
        const pa = palm.subtract(along.scale(Vector3.Dot(palm, along))).normalize();
        return point.subtract(along.scale(off.x)).subtract(pa.scale(off.y)).subtract(Vector3.Cross(along, pa).scale(off.z));
    };
    /** The palm of a hand pointing `along` whose thumb side is `thumb` (it wraps round something standing that way) */
    const palmFor = (side: "R" | "L", along: Vector3, thumb: Vector3): Vector3 => (side === "R" ? Vector3.Cross(along, thumb) : Vector3.Cross(thumb, along)).normalize();
    const flatten = (v: Vector3, n: Vector3): Vector3 => {
        const out = v.subtract(n.scale(Vector3.Dot(v, n)));
        return out.lengthSquared() < 1e-8 ? Vector3.Cross(n, Vector3.Right()).normalize() : out.normalize();
    };

    // her cup, held round its body: her palm against its side, her fingers round its front, thumb side up
    const cupR = places.cupShape?.r ?? 0.5 * s;
    const cupH = places.cupShape?.h ?? 1.1 * s;
    /** The way her cup hand points: from her shoulder toward the cup, half way back to straight ahead, square to the cup */
    const cupAlong = (at: Vector3, U: Vector3, b: Bend): Vector3 => {
        const S = arms[cupSide]?.S;
        const d = S ? at.subtract(posed(S, b)) : FORWARD;
        return flatten(V(d.x * 0.5, 0, Math.min(d.z, -0.3 * Math.abs(d.x))), U);
    };
    // the handle keeps where it was in her hand when she took the cup up, unless that would put it into her palm
    const cupHandle = ((): { along: number; palm: number } => {
        const b0 = bendOf(base());
        const along0 = cupAlong(cupHome, UP, b0);
        const palm0 = palmFor(cupSide, along0, UP);
        const h = places.cupShape?.handle ?? along0;
        return { along: Vector3.Dot(h, along0), palm: Math.abs(Vector3.Dot(h, palm0)) };
    })();
    const handleDirOnDesk = places.cupShape?.handle ?? null;
    /** Her cup at `at` (middle of its bottom) with its top tipped toward her by `tilt`: how it is turned, and her hand on it */
    const holdCup = (at: Vector3, tilt: number, b: Bend): { turn: Quaternion; hand: HandPose } => {
        const U = V(0, Math.cos(tilt), Math.sin(tilt));
        const along = cupAlong(at, U, b);
        const palm = palmFor(cupSide, along, U);
        const ref0 = handleDirOnDesk ?? cupAlong(cupHome, UP, bendOf(base()));
        const ref = along.scale(cupHandle.along).add(palm.scale(cupHandle.palm));
        const turn = frameRotation(UP, U, ref0, flatten(ref, U));
        const contact = at.add(U.scale(cupH * 0.5)).subtract(palm.scale(cupR));
        return {
            turn,
            hand: { at: wristAt(cupSide, contact, along, palm), pole: V(cupSign, -0.8, 0.5), wrist: V(0, 0, 0), curl: SHAPE.cup, aim: { along, palm, w: 1 } }
        };
    };

    // her book, open: on the desk her hand comes down on its edge; held up in front of her chest, her hands grip its
    // two sides, her thumbs round onto the pages
    const bookW = places.bookShape?.w ?? 3.2 * s;
    const bookH = places.bookShape?.h ?? 2.4 * s;
    const bookT = places.bookShape?.t ?? 0.25 * s;
    const bookAcross = ((): Vector3 => {
        const a = places.bookShape?.across ?? V(1, 0, 0);
        return a.x < 0 ? a.scale(-1) : a.clone();
    })();
    /** How far a held book is turned up toward her face from lying flat */
    const BOOK_UP = (50 * Math.PI) / 180;
    const bookHeld = frameRotation(UP, V(0, Math.cos(BOOK_UP), Math.sin(BOOK_UP)), bookAcross, V(1, 0, 0));
    const bookFrame = (lift: number): { turn: Quaternion; x: Vector3; y: Vector3; n: Vector3 } => {
        const turn = Quaternion.Slerp(Quaternion.Identity(), bookHeld, lift);
        const x = bookAcross.rotateByQuaternionToRef(turn, new Vector3());
        const n = UP.rotateByQuaternionToRef(turn, new Vector3());
        return { turn, x, n, y: Vector3.Cross(n, x) };
    };
    /**
     * Her left hand on the book's left side or her right on its right: `lift` 0 on its edge on the desk, 1 holding it
     * up. Held up, each hand grips its side a little below the middle, as one holds a book open in front of oneself:
     * the edge in the crook between thumb and fingers, the palm beside it turned in toward the spine, the fingers
     * curled round behind the back cover, the thumb over onto the page's margin; the wrist below and outside the
     * book, the forearm coming up from a lowered elbow (not the palm flat behind the book, propping it up)
     */
    const bookHand = (hand: "R" | "L", at: Vector3, f: ReturnType<typeof bookFrame>, lift: number): HandPose => {
        const side = hand === "L" ? 1 : -1;
        const L = handLength(hand);
        // palm: down onto the page's edge on the desk; held up, beside the side turned in to the spine and a little to
        // the back cover
        const palm = f.x.scale(-side * lerp(0.7, 0.8, lift)).add(f.n.scale(lerp(-0.7, 0.55, lift))).normalize();
        // fingers: along the edge on the desk; held up, up its side and a little in and back
        const along = flatten(f.y.add(f.x.scale(-side * 0.25 * lift)).add(f.n.scale(-0.2 * lift)), palm);
        const onTop = at.add(f.x.scale(side * (bookW / 2 - 0.5 * L))).add(f.n.scale(bookT / 2));
        // where the palm meets the book: its outer edge, a little below the middle, just behind the pages
        const grip = at
            .add(f.x.scale(side * (bookW / 2 + 0.02 * L)))
            .subtract(f.n.scale(bookT / 2 + 0.06 * L))
            .subtract(f.y.scale(bookH * 0.18));
        const contact = Vector3.Lerp(onTop, grip, lift).add(f.x.scale(side * Math.sin(Math.PI * clamp(lift, 0, 1)) * 0.6 * L));
        return {
            at: wristAt(hand, contact, along, palm),
            pole: V(side, -1.6, 0.3),
            wrist: V(0, 0, 0),
            curl: mixCurl(SHAPE.book, BOOK_HOLD, lift),
            thumbOpp: 0.5 * lift,
            aim: { along, palm, w: 1 }
        };
    };
    const penHome = places.pen ?? D.add(V(-2.4 * s, 0.05 * s, 1.2 * s));

    /** How high her writing wrist is above the paper (her hand rests on its side) */
    const WRITE_WRIST = 0.8;
    /** Her pen's tip on the paper: a notebook's pages above the desk top (~9 mm; the room does not say how thick) */
    const PEN_ON_PAPER = 0.11;
    // writing: lines across the page, left to right as she sees it (her left is +X), moving down the page. The desk's
    // mark is the middle of her open notebook (its spine): she writes on the right-hand page, from a little below its
    // top to a little above its foot (seven lines, ~12 cm), not along its near edge
    const writeAt = D.add(V(-1.4 * s, 0, -0.7 * s));
    // She writes in bursts, a line or two at a time (7-16 s), then stops. Each stop is one of three kinds: she looks up
    // and thinks, her pen tapping the page now and then; she reads back over what she has written; or she rests her
    // chin on her left hand a while, thinking. Each time she writes it goes differently (`seed`).
    type Stop = "think" | "reread" | "chin";
    interface Burst {
        /** When it starts (seconds of writing time), how much she had written by then, how long she writes and stops */
        from: number;
        w0: number;
        write: number;
        stop: number;
        kind: Stop;
        taps: number;
    }
    let seed = 0;
    let bursts: Burst[] = [];
    const rnd = (i: number, k: number): number => {
        const x = Math.sin((i + 1) * 12.9898 + k * 78.233 + seed) * 43758.5453;
        return x - Math.floor(x);
    };
    const burstAt = (t: number): Burst => {
        for (;;) {
            const last = bursts[bursts.length - 1];
            if (last && t < last.from + last.write + last.stop) break;
            const i = bursts.length;
            const r = rnd(i, 2);
            const kind: Stop = r < 0.5 ? "think" : r < 0.78 ? "reread" : "chin";
            bursts.push({
                from: last ? last.from + last.write + last.stop : 0,
                w0: last ? last.w0 + last.write : 0,
                write: 7 + 9 * rnd(i, 1),
                stop: kind === "think" ? 2.8 + 1.6 * rnd(i, 3) : kind === "reread" ? 2.4 + rnd(i, 3) : 6 + 3 * rnd(i, 3),
                kind,
                taps: kind === "reread" ? 0 : kind === "think" ? 2 + Math.floor(2 * rnd(i, 4)) : Math.floor(3 * rnd(i, 4))
            });
        }
        for (let i = bursts.length - 1; i > 0; i--) if (t >= bursts[i]!.from) return bursts[i]!;
        return bursts[0]!;
    };
    interface Stroke {
        /** Her pen's tip */
        at: Vector3;
        /** 0..1 how far into a stop she is (her pen up, her head up) */
        pause: number;
        /** 0..1 her pen on the page */
        down: number;
        kind: Stop;
        /** Reading back: how far along the line her eyes are (0..1); her chin on her hand (0..1) */
        sweep: number;
        chin: number;
        /** 1 while she could look up a moment (her pen still, not reading back) */
        free: number;
        /** Which way her head is tipped while she thinks (-1 or 1) */
        tip: number;
        /** Where on the page she is: along the line her pen is on (not its every letter, nor off the page between words) */
        look: Vector3;
        /** Reading back: where along the line she has just written her eyes are */
        reading: Vector3;
    }
    const LINE = 5.2;
    const stroke = (t: number): Stroke => {
        const b = burstAt(t);
        const into = t - b.from;
        const u = into - b.write; // into the stop (negative while she writes)
        const w = b.w0 + Math.min(into, b.write); // the pen keeps still while she stops
        const line = Math.floor(w / LINE) % 7;
        const v = (w % LINE) / LINE;
        const across = v < 0.88 ? lerp(1.0, -1.3, v / 0.88) : lerp(-1.3, 1.0, ease((v - 0.88) / 0.12));
        const P = b.stop;
        const pause = u < 0 ? 0 : seg(u, 0, 0.6) * (1 - seg(u, P - 0.7, P - 0.05));
        // her pen tapping the page while she thinks: down onto it and up, a third of a second apart
        let tap = 0;
        for (let k = 0; k < b.taps; k++) {
            const c = u - (b.kind === "chin" ? 2.2 : 1.1) - k * 0.34;
            if (c > 0 && c < 0.22) tap = Math.max(tap, Math.sin((c / 0.22) * Math.PI));
        }
        const writing = (v < 0.88 ? 0.05 * Math.max(0, Math.sin(w * 7.1)) : 0.28 * Math.sin(((v - 0.88) / 0.12) * Math.PI)) * (1 - pause);
        // a long stop with her chin on her other hand: the pen hand rests low over the page, not held up
        const lift = writing + (b.kind === "chin" ? 0.18 : 0.45) * pause * (1 - tap);
        const wiggle = 0.035 * Math.sin(w * 23) + 0.02 * Math.sin(w * 31 + 1);
        // the pen is on the page (and moving) while it writes along a line, off it between words and lines; a tap is a tick
        const down = u < 0 ? (v < 0.88 ? clamp(1 - lift / 0.025, 0, 1) : 0) : tap > 0.9 ? 0.5 : 0;
        const sweep = b.kind === "reread" && u >= 0 ? clamp((u - 0.5) / Math.max(0.5, P - 1.3), 0, 1) : 0;
        const chin = b.kind === "chin" && u >= 0 ? seg(u, 0.3, 1.6) * (1 - seg(u, P - 1.7, P - 0.4)) : 0;
        const onLine = (x: number): Vector3 => writeAt.add(V(x * s, 0, line * 0.24 * s));
        return {
            at: writeAt.add(V((across + wiggle) * s, (lift + 0.025 * Math.sin(w * 17) * (1 - pause)) * s, (line * 0.24 + 0.03 * Math.sin(w * 11)) * s)),
            pause,
            down,
            kind: b.kind,
            sweep,
            chin,
            free: b.kind !== "reread" && u > 0.8 && u < P - 1.8 ? 1 : 0,
            tip: rnd(bursts.indexOf(b), 5) < 0.5 ? -1 : 1,
            look: onLine(across),
            reading: onLine(lerp(1.0, -1.3, sweep))
        };
    };
    /** Where her eyes are on the page: her pen's place on its line, a moment behind it (her head does not jump back with her hand to the next line's start) */
    const eyesOnPage = (t: number): Vector3 => stroke(t).look.add(stroke(Math.max(0, t - 0.25)).look).add(stroke(Math.max(0, t - 0.5)).look).scale(1 / 3);

    const head0 = posed(headRest, bendOf(base()));
    /** Head turn (yaw, pitch) toward a point in her space, from her head */
    const lookToward = (p: Vector3): { yaw: number; pitch: number } => {
        const d = p.subtract(head0);
        return { yaw: Math.atan2(-d.x, -d.z), pitch: Math.atan2(d.y, Math.hypot(d.x, d.z)) };
    };
    /** How far her eyes look down from her face at the page under her hand (her head bends the rest of the way) */
    const EYES_DOWN = 0.3;
    /**
     * Her face turned to a point (her space), as much as `k`: from where her eyes are with her upper body as it leans
     * and turns, her neck (40%) and head (60%) turn so her face points `eyesDown` above it and her eyes look down the
     * rest of the way. Bent over a page she does not bury her face in it: she looks at where her pen is.
     */
    const faceToward = (p: DeskPose, target: Vector3, k: number, eyesDown = EYES_DOWN): void => {
        if (k <= 0) return;
        const b = bendOf(p);
        const from = posed(eyes, { ...b, qn: Quaternion.Identity(), qh: Quaternion.Identity() }, true);
        const d = target.subtract(from);
        const pitch = Math.atan2(d.y, Math.hypot(d.x, d.z));
        const yaw = Math.atan2(-d.x, -d.z);
        const bend = clamp(pitch + eyesDown - (p.lean + p.lean2), -1.0, 0.5);
        const turn = clamp(yaw - p.twist, -1.0, 1.0);
        p.neck = mixV(p.neck, V(0.4 * bend, 0.4 * turn, p.neck.z), k);
        p.head = mixV(p.head, V(0.6 * bend, 0.6 * turn, p.head.z), k);
        p.eyesDown = lerp(p.eyesDown, eyesDown, k);
        poser.debug.gaze = { pitch, yaw, face: p.lean + p.lean2 + p.neck.x + p.head.x };
    };

    // Her writing hand, from where her pen's tip is: the pen leaning back toward her right shoulder (~50° up from the
    // page), her knuckles pointing ahead of her and a little to her left as near as that allows; the hand goes where
    // it puts the solved tip there
    const PEN_LEAN = V(0.48, -0.75, -0.45).normalize(); // toward the tip, her space
    const PEN_KNUCKLES = V(0.3, -0.25, -0.92);
    const writeFrame = ((): { along: Vector3; palm: Vector3; tipOff: Vector3 } | null => {
        const info = hands.右;
        const wrist = restPos(wrists.R);
        if (!penGrip || !info || !wrist) return null;
        const q = frameRotation(penGrip.dir, PEN_LEAN, info.along, flatten(PEN_KNUCKLES, PEN_LEAN));
        const turn = (v: Vector3): Vector3 => v.rotateByQuaternionToRef(q, new Vector3());
        return { along: turn(info.along), palm: turn(info.palm), tipOff: turn(penGrip.tip.subtract(wrist)) };
    })();
    const writeHand = (tip: Vector3): Pick<HandPose, "at" | "aim"> =>
        writeFrame
            ? { at: tip.subtract(writeFrame.tipOff), aim: { along: writeFrame.along, palm: writeFrame.palm, w: 1 } }
            : { at: tip.add(V(-0.35 * s, WRITE_WRIST * s, 0.6 * s)), aim: { along: V(0.3, -0.2, -0.93), palm: V(0.72, -0.68, 0.1), w: 1 } };

    type Timeline = (t: number, T: number) => DeskPose;
    const write: Timeline = (t, T) => {
        const p = base();
        const sw = stroke(Math.max(0, t - 2.3));
        poser.debug.stroke = { kind: sw.kind, pause: sw.pause, chin: sw.chin, writing: t > 2.3 && sw.pause === 0, tip: sw.at };
        const into = seg(t, 1.2, 2.3) * (1 - seg(t, T - 2.3, T - 1.2));
        const grab = seg(t, 0, 1.2) * (1 - seg(t, T - 1.2, T));
        const penCurl = penGrip?.curl ?? SHAPE.pen;
        const penOpp = penGrip?.thumbOpp ?? 0;
        const penProfile = penGrip ? { 人指: PEN_INDEX } : undefined;
        // her fingers open on the way to it, close round it as she takes it (and open again as she puts it down)
        const close = seg(t, 0.75, 1.15) * (1 - seg(t, T - 1.15, T - 0.75));
        const takePen: HandPose = {
            at: penHome.add(V(-0.2 * s, 0.7 * s, 0.9 * s)),
            pole: poleR,
            wrist: V(-0.1, 0.35, 0.25),
            curl: mixCurl(SHAPE.relaxed, penCurl, close),
            thumbOpp: penOpp * close,
            profile: mixProfile(undefined, penProfile, close)
        };
        // her forearm across the page, the hand rolled onto its little finger's side (palm to her left and down, thumb
        // up), the pen leaning back toward her right shoulder with its tip on the paper: the hand is placed from the tip
        const writing: HandPose = {
            ...writeHand(sw.at.add(V(0, PEN_ON_PAPER, 0))),
            pole: V(-1, -0.4, 0.8),
            wrist: V(0, 0, 0),
            curl: penCurl,
            thumbOpp: penOpp,
            profile: penProfile
        };
        p.R = mixHand(mixHand(p.R, takePen, grab), writing, into);
        // her left hand flat on the left page, holding it down
        const leftAlong = V(-0.3, 0, -0.95).normalize();
        const leftPalm = V(-0.3, -0.95, 0).normalize(); // its thumb side a little up: her thumb hangs below her palm
        const leftHand: HandPose = {
            at: wristAt("L", D.add(V(2.0 * s, 0.24 * s, 0.7 * s)), leftAlong, leftPalm),
            pole: V(1, -0.9, 0.5),
            wrist: V(0, 0, 0),
            curl: [0.1, 0.03, 0.04, 0.05, 0.06],
            aim: { along: leftAlong, palm: leftPalm, w: 1 }
        };
        p.L = mixHand(p.L, leftHand, seg(t, 0.6, 2.0) * (1 - seg(t, T - 2, T - 0.6)));
        p.pen = t > 1.1 && t < T - 1.1 ? 1 : 0;
        p.sound.pen = t > 2.3 ? sw.down * into * into : 0;
        const k = into;
        // bent over the page (the middle of the right-hand page is a good reach from her chair: not with her arm out)
        p.lean = lerp(p.lean, -0.3, k);
        p.lean2 = lerp(p.lean2, -0.1, k);
        // her eyes on the page where her pen is: her head follows it along the line and down the page, a little
        // behind it; stopped, reading back, her eyes go along the line she wrote
        const think = sw.kind === "think" ? sw.pause : 0;
        const reread = sw.kind === "reread" ? sw.pause : 0;
        const onPage = Vector3.Lerp(eyesOnPage(Math.max(0, t - 2.3)), sw.reading, reread);
        p.head = mixV(p.head, V(p.head.x, p.head.y, 0.06), k);
        faceToward(p, onPage, k * (1 - think));
        // thinking, her head comes up off the page, a little turned and tipped
        const ahead = posed(eyes, bendOf(p), true).add(V(-0.1 * sw.tip * s, 0.6 * s, -12 * s));
        faceToward(p, ahead, k * think, 0.05);
        p.head = p.head.add(V(0, 0.1 * sw.tip, 0.1 + 0.06 * sw.tip).scale(k * think)).add(V(0, 0.04 * Math.sin(t * 0.35) * k, 0));
        // or her chin on her left hand a while, her pen still in her right
        if (sw.chin > 0) {
            // her neck straightens again so her chin comes down onto her hand, not her throat
            p.neck = mixV(p.neck, V(-0.06, 0, 0), sw.chin * k);
            chinPose(p, "L", sw.chin * k);
        }
        p.free = sw.free * k;
        return p;
    };

    const read: Timeline = (t, T) => {
        const p = base();
        const lift = seg(t, 1.3, 2.9) * (1 - seg(t, T - 3.0, T - 1.4));
        // after a while she sits back with it for a time, then comes forward over it again
        const ph = t - 16;
        const back = ph > 0 ? seg(ph % 44, 0, 3) * (1 - seg(ph % 44, 22, 25)) * (1 - seg(t, T - 5.5, T - 3.4)) : 0;
        p.lean = lerp(p.lean, lerp(-0.05, 0.07, back), lift);
        p.lean2 = lerp(p.lean2, lerp(-0.05, 0.02, back), lift);
        p.head = mixV(p.head, V(lerp(-0.3, -0.24, back), 0.04 * Math.sin(t * 0.9), 0.04), lift);
        p.neck = mixV(p.neck, V(-0.1, 0, 0), lift);
        // held in front of her chest, turned up toward her face; sitting back, a little lower and nearer
        const heldAt = posed(eyes, bendOf(p), true).add(V(0, lerp(-4.2, -4.5, back) * s, lerp(-3.1, -2.8, back) * s));
        const bookAt = Vector3.Lerp(bookHome, heldAt, lift);
        const f = bookFrame(lift);
        const reachL = seg(t, 0, 1.3) * (1 - seg(t, T - 1.4, T));
        const both = seg(t, 2.6, 3.5) * (1 - seg(t, T - 3.6, T - 2.9));
        // her left hand takes it up by its left side; her right hand comes to its right side
        p.L = mixHand(p.L, bookHand("L", bookAt, f, lift), reachL);
        // Now and then her right hand turns a page: round to the front of the right page's lower corner, her thumb and
        // finger pinch the corner and lift it, carry it over toward the spine and let it go, and back to holding the book
        const page = Math.max(0, t - 4) % 16;
        const L = handLength("R");
        const to = seg(page, 12.2, 13.0) * (1 - seg(page, 15.2, 15.9));
        const pinch = seg(page, 12.9, 13.3) * (1 - seg(page, 14.7, 15.0));
        const over = seg(page, 13.3, 14.8);
        const turn = to * both;
        // the corner goes round the spine: flat on the right page, up toward her, over
        const theta = over * 0.55 * Math.PI;
        const r = bookW / 2 - 0.12 * L;
        const corner = bookAt
            .subtract(f.y.scale(bookH / 2 - 0.2 * L))
            .add(f.x.scale(-r * Math.cos(theta)))
            .add(f.n.scale(bookT / 2 + r * Math.sin(theta) + 0.1 * L * pinch));
        // her hand: fingers in over the page, palm to it; turning over toward the spine as it goes
        const palm = f.n.scale(-Math.cos(theta)).add(f.x.scale(Math.sin(theta))).normalize();
        const along = flatten(f.x.scale(0.8).add(f.y.scale(0.55)), palm);
        // where her thumb and index tips meet, on the corner (a hair off the page, on its near side)
        const openCurl: Curl = [0.3, 0.08, 0.12, 0.2, 0.26];
        const atCorner = Vector3.Lerp(
            pinchWrist("R", corner.subtract(palm.scale(0.04 * L)), along, palm, openCurl, 0),
            pinchWrist("R", corner, along, palm, SHAPE.pinch, 0.5),
            pinch
        );
        const turning: HandPose = {
            at: atCorner,
            pole: V(-1, -1.3, 0.2),
            wrist: V(0, 0, 0),
            curl: mixCurl(openCurl, SHAPE.pinch, pinch),
            thumbOpp: 0.5 * pinch,
            aim: { along, palm, w: 1 }
        };
        poser.debug.corner = corner;
        const gripR = bookHand("R", bookAt, f, lift);
        const handR = mixHand(gripR, turning, turn);
        // out round the book's edge on the way there and back, not through it
        handR.at = handR.at.subtract(f.x.scale(Math.sin(Math.PI * turn) * 0.7 * L));
        p.R = mixHand(p.R, handR, both);
        p.book = { held: t > 1.3 && t < T - 1.4 ? 1 : 0, at: bookAt, turn: f.turn, grip: { L: reachL, R: both * (1 - turn) } };
        // the page itself: lifted by the corner she pinches (curling up from the spine at first, straighter as it
        // goes up), carried over, and let go: it falls onto the left-hand pages, its spine side first
        const fall = seg(page, 14.75, 15.45);
        if (both > 0.5 && pinch > 0.3 && page < 15.5) {
            const chord = Math.atan2(r * Math.sin(theta) + 0.1 * L * pinch, r * Math.cos(theta));
            p.leaf =
                page < 14.75
                    ? { chord, bend: 0.9 * (1 - over) * pinch, lag: 0.45 * (1 - over) }
                    : { chord: lerp(chord, Math.PI, ease(fall)), bend: -0.8 * Math.sin(Math.PI * fall), lag: 0 };
        } else if (both > 0.5 && page >= 14.75 && page < 15.5) {
            p.leaf = { chord: lerp(0.55 * Math.PI, Math.PI, ease(fall)), bend: -0.8 * Math.sin(Math.PI * fall), lag: 0 };
        }
        p.sound.book = lift;
        p.sound.page = both > 0.5 && page >= 13.3 ? over : 0;
        p.free = lift * both * (1 - to);
        return p;
    };

    const tea: Timeline = (t, T) => {
        const p = base();
        // reach 0-1.4; up in front of her mouth 1.6-3, blows on it twice; two small sips 5.2-7.8; down to her chest
        // 7.8-9; holds it there, a sip now and then; a look at it, down T-6..T-4.6, back
        const holdEnd = T - 6;
        const puff = (c: number): number => (c > 0 && c < 0.5 ? Math.sin((c / 0.5) * Math.PI) : 0);
        const blowAt = seg(t, 1.6, 3.0) * (1 - seg(t, 4.6, 5.2));
        let up = seg(t, 4.6, 5.2) * (1 - seg(t, 7.8, 8.8));
        let sip = seg(t, 5.2, 5.6) * (1 - seg(t, 6.0, 6.3)) + seg(t, 6.6, 7.0) * (1 - seg(t, 7.4, 7.8));
        for (let ts = 13; ts + 3.4 < holdEnd; ts += 7.5) {
            up += seg(t, ts, ts + 1.0) * (1 - seg(t, ts + 2.4, ts + 3.2));
            sip += seg(t, ts + 0.9, ts + 1.3) * (1 - seg(t, ts + 1.9, ts + 2.3));
        }
        const blow = Math.max(puff(t - 3.2), puff(t - 3.95)) * blowAt;
        const toChest = seg(t, 7.8, 9.0) * (1 - seg(t, holdEnd, T - 4.6));
        const lifted = seg(t, 1.4, 2.4) * (1 - seg(t, T - 5.4, T - 4.6));
        // a look down at it before she puts it down
        const look = seg(t, holdEnd - 0.7, holdEnd + 0.3) * (1 - seg(t, T - 4.4, T - 3.6));
        const near = Math.max(up, toChest, blowAt);
        p.lean = lerp(p.lean, -0.02, near);
        p.head = mixV(p.head, V(-0.08 + 0.12 * sip - 0.1 * blowAt * (1 - up), 0, 0), near);
        const atCup = lookToward(cupHome);
        p.head = mixV(p.head, V(clamp(atCup.pitch * 0.6, -0.55, 0), clamp(atCup.yaw * 0.35, -0.3, 0.3), 0), look);
        p.neck = mixV(p.neck, V(-0.16, clamp(atCup.yaw * 0.2, -0.2, 0.2), 0), look);
        p.eyes = 0.55 * sip + 0.25 * blowAt * (1 - up);
        p.blow = blow;
        const b = bendOf(p);
        const tilt = 0.45 * sip + 0.05 * up;
        // sipping: the near side of its rim at her lower lip; blowing, a little lower and further out, level
        const U = V(0, Math.cos(tilt), Math.sin(tilt));
        const nearRim = V(0, -Math.sin(tilt), Math.cos(tilt));
        const lip = posed(mouthRest, b, true).add(V(0, -0.12 * s, -0.08 * s));
        const atMouth = lip.subtract(U.scale(cupH)).subtract(nearRim.scale(cupR)).add(V(0, -0.4 * s, -0.5 * s).scale(1 - sip));
        const atBlow = lip.subtract(V(0, cupH, 0)).add(V(0, -0.55 * s, -0.95 * s - cupR));
        const atChest = posed(pivot2, b).add(V(0, 1.2 * s, -3.6 * s));
        let at = Vector3.Lerp(cupHome, cupHome.add(V(0, 0.9 * s, 0)), lifted);
        at = Vector3.Lerp(at, atChest, toChest);
        at = Vector3.Lerp(at, atBlow, blowAt);
        at = Vector3.Lerp(at, atMouth, Math.min(1, up));
        const reachK = seg(t, 0, 1.4) * (1 - seg(t, T - 4.6, T - 3.4));
        const held = holdCup(at, tilt, b);
        if (cupSide === "R") p.R = mixHand(p.R, held.hand, reachK);
        else p.L = mixHand(p.L, held.hand, reachK);
        // the other hand under the cup while she holds it at her chest: palm up under its bottom, fingers across
        const other: "R" | "L" = cupSide === "R" ? "L" : "R";
        const underAlong = flatten(V(cupSign * 0.55, 0, -0.85), U);
        const underAt = wristAt(other, at.add(V(-cupSign * 0.12 * s, 0, 0)), underAlong, U);
        const under: HandPose = { at: underAt, pole: V(-cupSign, -0.8, 0.5), wrist: V(0, 0, 0), curl: [0.25, 0.3, 0.35, 0.4, 0.45], aim: { along: underAlong, palm: U, w: 1 } };
        const underK = toChest * (1 - Math.min(1, up));
        if (other === "L") p.L = mixHand(p.L, under, underK);
        else p.R = mixHand(p.R, under, underK);
        const grip = { R: 0, L: 0 };
        grip[cupSide] = reachK;
        p.cup = { held: t > 1.4 && t < T - 4.6 ? 1 : 0, at, turn: held.turn, grip };
        p.sound.cup = lifted;
        p.sound.sip = sip;
        p.free = toChest * (1 - Math.min(1, up)) * (1 - look);
        return p;
    };

    const headM = new Matrix();
    /** Her bones have been posed at least once (their world matrices are hers, not the rest pose's) */
    let drawn = false;
    const chinNow = (): Vector3 | null => {
        const head = B.head;
        const rest = restPos(head);
        if (!head || !rest || !drawn) return null;
        head.getWorldMatrixToRef(headM);
        return Vector3.TransformCoordinates(chinRest.subtract(rest), headM);
    };
    const chinPose = (p: DeskPose, side: "R" | "L", k: number): void => {
        const sign = side === "R" ? -1 : 1;
        // leaning on her elbow: forward enough for the elbow to come down near the desk, the elbow under the hand
        p.lean = lerp(p.lean, -0.36, k);
        p.lean2 = lerp(p.lean2, -0.1, k);
        p.head = mixV(p.head, V(0.08, p.head.y, -sign * 0.15), k);
        // where her chin really is (her head as it was drawn last: looking up at you or out of the window, it goes along)
        const chin = chinNow() ?? posed(chinRest, bendOf(p), true);
        poser.debug.chin = chin;
        // her loose fist under her jaw, a little to its side: the backs of her curled fingers under it
        const hand: HandPose = {
            at: chin.add(V(sign * 0.1 * s, -1.08 * s, 0.02 * s)),
            pole: V(sign * 0.25, -1, -0.45),
            wrist: V(0.9, sign * 0.15, sign * 0.2),
            curl: SHAPE.chin,
            pivot: { at: chin.clone(), w: 1 }
        };
        if (side === "R") p.R = mixHand(p.R, hand, k);
        else p.L = mixHand(p.L, hand, k);
    };
    /** Her index and middle fingers lifted off her cheek and let fall, three times, a few seconds apart */
    const cheekTaps = (t: number): { index: number; middle: number } => {
        const c = (t - 4) % 6.5;
        if (t < 4 || c > 1.2) return { index: 0, middle: 0 };
        const lift = (d: number): number => {
            const x = (c - d) % 0.34;
            return c - d > 0 && c - d < 1.02 && x < 0.26 ? Math.sin((x / 0.26) * Math.PI) : 0;
        };
        return { index: lift(0), middle: lift(0.09) };
    };
    const chin: Timeline = (t, T) => {
        const p = base();
        const k = seg(t, 0, 1.6) * (1 - seg(t, T - 1.6, T));
        p.head = V(p.head.x, 0.12 * Math.sin(t * 0.21) + 0.05 * Math.sin(t * 0.53), 0);
        // a long while: half way through she changes hands, the right one up before the left comes down
        // (a short while she keeps her left hand: no change at all, not seg() of Infinity, which is NaN)
        const ts = T > 16 ? T * 0.5 : Infinity;
        const right = ts < Infinity ? seg(t, ts, ts + 1.6) : 0;
        const leftDown = ts < Infinity ? seg(t, ts + 0.9, ts + 2.5) : 0;
        chinPose(p, "L", k * (1 - leftDown));
        if (right > 0) chinPose(p, "R", k * right);
        // and her fingers tapping her cheek now and then (not while she changes hands)
        const switching = right > 0 && leftDown < 1;
        const tap = switching ? { index: 0, middle: 0 } : cheekTaps(t > ts ? t - ts - 2.5 + 4 : t);
        const hand = right >= 1 ? p.R : p.L;
        const curl = [...hand.curl] as Curl;
        curl[1] = Math.max(0.05, curl[1] - 0.4 * tap.index * k);
        curl[2] = Math.max(0.05, curl[2] - 0.32 * tap.middle * k);
        hand.curl = curl;
        p.eyes = 0.25 * k;
        p.free = switching ? 0 : k;
        return p;
    };

    const outside: Timeline = (t, T) => {
        const p = base();
        const k = seg(t, 0, 2.2) * (1 - seg(t, T - 2, T));
        const w = places.window ? lookToward(places.window) : { yaw: 0.9, pitch: 0.1 };
        const yaw = clamp(w.yaw, -1.5, 1.5);
        const side: "R" | "L" = yaw > 0 ? "R" : "L";
        p.twist = yaw * 0.25 * k;
        p.neck = mixV(p.neck, V(clamp(w.pitch, -0.3, 0.35) * 0.4, yaw * 0.32, 0), k);
        p.head = mixV(p.head, V(clamp(w.pitch, -0.3, 0.35) * 0.5 + 0.02 * Math.sin(t * 0.4), yaw * 0.38 + 0.04 * Math.sin(t * 0.27), 0), k);
        chinPose(p, side, seg(t, 0.8, 2.6) * (1 - seg(t, T - 2.4, T - 0.6)));
        return p;
    };

    const stretch: Timeline = (t, T) => {
        const p = base();
        const up = seg(t, 0.2, 1.8) * (1 - seg(t, T - 2.4, T - 0.6));
        const b = bendOf({ ...p, lean: 0.12, lean2: 0.05 });
        const top = posed(headRest, b, true).add(V(0, 4.2 * s, 0.4 * s));
        const sway = 0.5 * Math.sin(Math.max(0, t - 1.8) * 1.3) * s;
        p.R = mixHand(p.R, { at: top.add(V(-0.45 * s + sway, 0, 0)), pole: V(-1, 0, 0.6), wrist: V(0, 0, 1.2), curl: SHAPE.laced }, up);
        p.L = mixHand(p.L, { at: top.add(V(0.45 * s + sway, 0, 0)), pole: V(1, 0, 0.6), wrist: V(0, 0, -1.2), curl: SHAPE.laced }, up);
        p.lean = lerp(p.lean, 0.12, up);
        p.lean2 = lerp(p.lean2, 0.05, up);
        p.twist = 0.08 * Math.sin(Math.max(0, t - 1.8) * 1.3) * up;
        p.head = mixV(p.head, V(0.22, 0, 0.05), up);
        p.shoulder = 0.12 * up;
        p.eyes = 0.85 * up;
        return p;
    };

    const nap: Timeline = (t, T) => {
        const p = base();
        const k = seg(t, 0, 3.2) * (1 - seg(t, T - 3.2, T));
        const fold = seg(t, 0, 1.8) * (1 - seg(t, T - 1.4, T));
        // arms folded on the desk, her head on them, turned toward the camera side (her left)
        p.R = mixHand(p.R, { at: D.add(V(1.2 * s, 0.6 * s, 2.0 * s)), pole: V(-1, -0.3, 0.3), wrist: V(0, 0.6, 0), curl: SHAPE.relaxed }, fold);
        p.L = mixHand(p.L, { at: D.add(V(-1.2 * s, 0.95 * s, 2.3 * s)), pole: V(1, -0.3, 0.3), wrist: V(0, -0.6, 0), curl: SHAPE.relaxed }, fold);
        const breathe = 0.02 * Math.sin(t * 1.1);
        p.lean = lerp(p.lean, -0.72 + breathe, k);
        p.lean2 = lerp(p.lean2, -0.28, k);
        p.neck = mixV(p.neck, V(-0.15, -0.25, 0), k);
        p.head = mixV(p.head, V(-0.1, -0.55, -0.35), k);
        p.eyes = seg(t, 1.5, 3.5) * (1 - seg(t, T - 3.2, T - 2.4));
        return p;
    };

    const tap: Timeline = (t, T) => {
        const p = base();
        const k = seg(t, 0, 1) * (1 - seg(t, T - 1, T));
        const beat = (t * 1.6) % 1;
        const hit = Math.exp(-beat * 9);
        const which = Math.floor(t * 1.6) % 4;
        const curl: Curl = [...SHAPE.relaxed];
        // index, middle, ring in turn, lifted and dropped
        const finger = which === 3 ? 2 : which === 2 ? 3 : which + 1;
        curl[finger] = lerp(SHAPE.relaxed[finger]!, 0.05, (1 - hit) * 0.8);
        p.R = { ...p.R, at: p.R.at.add(V(0, 0.12 * s * (1 - hit) * k, 0)), curl: mixCurl(SHAPE.relaxed, curl, k) };
        p.sound.tap = hit * (k > 0.9 ? 1 : 0);
        p.head = mixV(p.head, V(-0.1 - 0.04 * hit, 0.1, 0.06 * Math.sin(t * 0.8)), k);
        p.free = k;
        return p;
    };

    // ---------- at a dressing table ----------
    /** Her head turned to the mirror in front of her (a little up), or ahead */
    const toMirror = (p: DeskPose, k: number, extra: Vector3): void => {
        const m = places.mirror ? lookToward(places.mirror) : { yaw: 0, pitch: 0.12 };
        const pitch = clamp(m.pitch, -0.2, 0.3);
        const yaw = clamp(m.yaw, -0.5, 0.5);
        p.lean = lerp(p.lean, -0.04, k);
        p.lean2 = lerp(p.lean2, -0.02, k);
        p.neck = mixV(p.neck, V(pitch * 0.4, yaw * 0.3 + extra.y * 0.4, extra.z * 0.4), k);
        p.head = mixV(p.head, V(pitch * 0.5 + extra.x, yaw * 0.35 + extra.y * 0.6, extra.z * 0.6), k);
    };

    // her fringe over her right eye, put right at the mirror: her fingertips stroke it from her parting out and down
    // along its edge three times, tuck a strand back toward her ear and rest there a moment; her head a little to her
    // left to see her right side
    const hair: Timeline = (t, T) => {
        const p = base();
        const k = seg(t, 0, 1.5) * (1 - seg(t, T - 1.5, T));
        toMirror(p, k, V(0.02, 0.14, -0.08));
        const b = bendOf(p);
        const brow = posed(eyes, b, true);
        const ph = Math.max(0, t - 1.5);
        // two and a half strokes, ending out at her temple: from there to her ear and back, never across her face
        const stroke = ph < 6.25 ? (1 - Math.cos((ph / 2.5) * 2 * Math.PI)) / 2 : 1;
        const tuck = seg(ph, 6.25, 7.75) * (1 - seg(t, T - 3, T - 1.5));
        const L = handLength("R");
        // from high on her forehead out to her temple; the tuck behind it toward her ear
        const sweep = Vector3.Lerp(V(-0.2 * s, 1.3 * s, -0.6 * s), V(-1.0 * s, 0.55 * s, -0.4 * s), stroke);
        const tips = brow.add(Vector3.Lerp(sweep, V(-1.25 * s, 0.45 * s, 0.1 * s), tuck));
        // fingers up and in over her brow, her palm to her face; her fingertips (not her palm) on her hair
        const along = V(0.35, 0.85, 0.2).normalize();
        const palm = flatten(V(0.75, -0.1, 0.65), along);
        const hand: HandPose = { at: wristAt("R", tips.subtract(along.scale(1.2 * L)), along, palm), pole: V(-1, -0.6, 0.3), wrist: V(0, 0, 0), curl: [0.3, 0.22, 0.28, 0.4, 0.5], aim: { along, palm, w: 1 } };
        p.R = mixHand(p.R, hand, k);
        return p;
    };

    // combing her hair before bed: her comb from the table, then slow strokes down her right side, from above her ear
    // down the long lock to in front of her shoulder, her head tipped a little that way; the comb back on the table
    const combHome = places.comb ?? D.add(V(-3.2 * s, 0, -0.5 * s));
    const comb: Timeline = (t, T) => {
        const p = base();
        const reach = seg(t, 0, 1.2) * (1 - seg(t, T - 1.2, T));
        const up = seg(t, 1.3, 2.5) * (1 - seg(t, T - 2.6, T - 1.4));
        p.comb = t > 1.1 && t < T - 1.3 ? 1 : 0;
        toMirror(p, up, V(0.04, 0.1, 0.16));
        const b = bendOf(p);
        const head = posed(headRest, b, true);
        const L = handLength("R");
        // taking it: her hand over it, palm down
        const pickAlong = V(0.15, -0.35, -1).normalize();
        const pickPalm = flatten(V(0, -1, 0), pickAlong);
        const pick: HandPose = { at: wristAt("R", combHome.add(V(0, 0.35 * s, 0)), pickAlong, pickPalm), pole: V(-1, -0.8, 0.4), wrist: V(0, 0, 0), curl: SHAPE.pinch, aim: { along: pickAlong, palm: pickPalm, w: 1 } };
        // a stroke: 2.4 s down along her hair, 0.9 s out and back up to the top
        const c = Math.max(0, t - 2.5) % 3.3;
        const down = c < 2.4 ? ease(c / 2.4) : 1 - ease((c - 2.4) / 0.9);
        const out = c < 2.4 ? 0 : Math.sin(((c - 2.4) / 0.9) * Math.PI);
        const top = head.add(V(-1.0 * s, 0.9 * s, 0.1 * s));
        const bottom = head.add(V(-1.05 * s, -2.2 * s, -0.35 * s));
        const onHair = Vector3.Lerp(top, bottom, down).add(V(-0.45 * s * out, 0, -0.2 * s * out));
        // held at its back between her thumb and fingers, its length along her fingers (ahead at the top, turning in
        // toward her front lower down), its teeth out of her palm into her hair
        const along = Vector3.Lerp(V(0.12, -0.12, -1), V(0.6, -0.3, -0.75), down).normalize();
        const palm = flatten(V(1, 0, 0.25), along);
        const stroke: HandPose = { at: wristAt("R", onHair.subtract(palm.scale(0.5 * L)), along, palm), pole: V(-1, -0.9, 0.2), wrist: V(0, 0, 0), curl: SHAPE.pinch, aim: { along, palm, w: 1 } };
        p.R = mixHand(mixHand(p.R, pick, reach), stroke, up);
        return p;
    };

    // her flowers: leaning to them, her left hand at a bloom on the near side, nudging it into place, twice, her
    // eyes on them
    const flowers: Timeline = (t, T) => {
        const p = base();
        const vase = places.vase ?? D.add(V(3.5 * s, 1.6 * s, -2.5 * s));
        const k = seg(t, 0, 1.6) * (1 - seg(t, T - 1.6, T));
        const bloomsAt = places.blooms ?? vase.add(V(0, 1.6 * s, 0));
        const look = lookToward(bloomsAt);
        p.lean = lerp(p.lean, -0.32, k);
        p.lean2 = lerp(p.lean2, -0.1, k);
        p.twist = lerp(p.twist, -clamp(look.yaw, -0.6, 0.6) * 0.25, k);
        p.neck = mixV(p.neck, V(clamp(look.pitch, -0.4, 0.2) * 0.4, look.yaw * 0.25, 0), k);
        p.head = mixV(p.head, V(clamp(look.pitch, -0.4, 0.2) * 0.5, look.yaw * 0.3, -0.08), k);
        const ph = Math.max(0, t - 1.6);
        const nudge = ph < 7 ? 0.5 - 0.5 * Math.cos((ph / 3.5) * 2 * Math.PI) : 0;
        const toHer = flatten(V(-vase.x, 0, -vase.z), UP);
        const across = Vector3.Cross(UP, toHer).normalize();
        const L = handLength("L");
        const bloom = bloomsAt.add(toHer.scale(0.8 * s)).add(across.scale(0.25 * s * nudge)).add(V(0, 0.2 * s * nudge, 0));
        // fingers out toward the flowers, a little up; her palm to the side, pinching
        const along = toHer.scale(-1).add(V(0, 0.35, 0)).normalize();
        const palm = flatten(across.scale(-1).add(V(0, -0.4, 0)), along);
        const hand: HandPose = { at: wristAt("L", bloom.subtract(along.scale(0.5 * L)), along, palm), pole: V(1, -0.7, 0.3), wrist: V(0, 0, 0), curl: SHAPE.pinch, aim: { along, palm, w: 1 } };
        p.L = mixHand(p.L, hand, k);
        p.eyes = 0.2 * k;
        return p;
    };

    const TIMELINES: Record<DeskActivity, Timeline> = { write, read, tea, chin, window: outside, stretch, nap, tap, hair, comb, flowers };
    /** The shortest each one can be (what she picks up has to be put back) */
    const MIN: Record<DeskActivity, number> = { write: 6, read: 9, tea: 16, chin: 4, window: 6, stretch: 6, nap: 8, tap: 3, hair: 12, comb: 10, flowers: 8 };
    /** When an activity can be cut short: from here on it puts things back */
    const ENDING: Record<DeskActivity, number> = { write: 2.4, read: 3.2, tea: 6.2, chin: 1.7, window: 2.5, stretch: 2.5, nap: 3.3, tap: 1.1, hair: 1.6, comb: 2.7, flowers: 1.7 };

    let current: DeskActivity = "write";
    let time = 0;
    let length = 60;
    let pose = base();
    // a change of activity fades from where she was
    let from: DeskPose | null = null;
    let fade = 1;
    /** Her breathing's clock (it goes on from one activity to the next) */
    let breath = 0;

    // ---------- shifting on her seat ----------
    // how far her head goes sideways for a turn of her upper body about the way she faces (to lean back over her hips)
    const headSideways = ((): number => {
        const h = headRest.subtract(pivot1);
        return (h.rotateByQuaternionToRef(qZ(0.05), new Vector3()).x - h.x) / 0.05 || 1;
    })();
    let settleFrom = { ...settle };
    let settleTo = { ...settle };
    let settleT = 1;
    let nextSettle = 25 + Math.random() * 30;
    const settleStep = (dt: number): void => {
        if (settleT >= 1 && breath >= nextSettle) {
            if (fade >= 1 && (pose.free > 0.5 || current === "window")) {
                // to the other side more often than not
                const x = (settle.x > 0 ? -1 : 1) * (0.3 + 0.7 * Math.random()) * 0.16 * s * (Math.random() < 0.8 ? 1 : -1);
                settleFrom = { ...settle };
                settleTo = { x, roll: (-x * 0.7) / headSideways, twist: (Math.random() * 2 - 1) * 0.035, lean: (Math.random() * 2 - 1) * 0.025 };
                settleT = 0;
                nextSettle = breath + 35 + Math.random() * 50;
            } else nextSettle = breath + 2;
        }
        let up = 0;
        if (settleT < 1) {
            settleT = Math.min(1, settleT + dt / 1.5);
            const e = ease(settleT);
            settle.x = lerp(settleFrom.x, settleTo.x, e);
            settle.lean = lerp(settleFrom.lean, settleTo.lean, e);
            settle.twist = lerp(settleFrom.twist, settleTo.twist, e);
            settle.roll = lerp(settleFrom.roll, settleTo.roll, e);
            // a little up off the seat while she moves
            up = 0.06 * s * Math.sin(Math.PI * settleT);
        }
        centerMove.set(centerSeat.x + settle.x, centerSeat.y + up, centerSeat.z);
    };

    // ---------- looking up a moment ----------
    // When her hands are free for a moment (between lines, holding her tea, over her book), now and then she looks up:
    // at you (the page turns her head to the camera), or out of the window
    let glance: { kind: "you" | "window"; t: number; len: number } | null = null;
    let nextGlance = 15 + Math.random() * 25;
    let glanceAsk = 0;
    const glanceStep = (dt: number): void => {
        if (glance) {
            glance.t += dt;
            if (glance.t >= glance.len) glance = null;
        } else if (breath >= nextGlance) {
            if (pose.free > 0.9 && fade >= 1 && poser.attention < 0.1) {
                const kind = places.window && Math.random() < 0.4 ? "window" : "you";
                const len = kind === "you" ? 1.4 + Math.random() * 1.4 : 2 + Math.random() * 2;
                glance = { kind, t: 0, len };
                if (kind === "you") glanceAsk = len * 1000;
                nextGlance = breath + len + 18 + Math.random() * 30;
            } else nextGlance = breath + 0.5;
        }
        if (glance?.kind === "window" && places.window) {
            // her chin on her hand: only a little, or it leaves her hand
            const chinOn = current === "chin" || (current === "write" && pose.L.curl[1] > 0.4);
            const g = seg(glance.t, 0, 0.7) * (1 - seg(glance.t, glance.len - 0.7, glance.len)) * pose.free * (chinOn ? 0.35 : 1);
            const w = lookToward(places.window);
            const yaw = clamp(w.yaw, -1.3, 1.3);
            const pitch = clamp(w.pitch, -0.3, 0.35);
            pose = { ...pose, neck: mixV(pose.neck, V(pitch * 0.4, yaw * 0.3, 0), g), head: mixV(pose.head, V(pitch * 0.5, yaw * 0.42, 0), g) };
        }
    };
    const blowMorph = ["う", "u"].find((n) => stage.morphNames.includes(n)) ?? null;
    let blowShown = 0;

    /** The wrist's turn: `wrist` as given, or, as much as `aim.w`, whatever points the hand as `aim` says */
    const wristTurn = (side: "R" | "L", h: HandPose, sol: { arm: Quaternion; elbow: Quaternion }, bend: Bend, shoulder: Quaternion | null): Quaternion => {
        const given = qPYR(h.wrist);
        const info = hands[side === "R" ? "右" : "左"];
        if (!h.aim || h.aim.w < 1e-3 || !info) return given;
        // the aim in her shoulder's rest space (the arm was solved there)
        const back = Quaternion.Inverse(bend.q1);
        const back2 = Quaternion.Inverse(bend.q2);
        const back3 = shoulder ? Quaternion.Inverse(shoulder) : Quaternion.Identity();
        const unturn = (v: Vector3): Vector3 =>
            v.rotateByQuaternionToRef(back, new Vector3()).rotateByQuaternionToRef(back2, new Vector3()).rotateByQuaternionToRef(back3, new Vector3()).normalize();
        const along = unturn(h.aim.along);
        const palm = unturn(h.aim.palm);
        // the palm square to the hand's direction
        palm.subtractInPlace(along.scale(Vector3.Dot(palm, along))).normalize();
        const restPalm = info.palm.subtract(info.along.scale(Vector3.Dot(info.palm, info.along))).normalize();
        const whole = frameRotation(info.along, along, restPalm, palm);
        const wrist = Quaternion.Inverse(sol.arm.multiply(sol.elbow)).multiply(whole);
        return Quaternion.Slerp(given, wrist, Math.min(1, h.aim.w));
    };

    const apply = (ctx: PoseContext): void => {
        const p = pose;
        drawn = true;
        const look = 1 - poser.attention * 0.85;
        // sitting: hips down onto the seat and a little back; feet forward under the knees
        ctx.move(B.center, centerMove);
        ctx.move(B.ikL, V(0.3 * s, 0, -thigh * 0.92));
        ctx.move(B.ikR, V(-0.3 * s, 0, -thigh * 0.85));
        const bend = bendOf(p);
        // set, not added to: her breathing is in the pose (lean2), so her arms are solved for it and her hands stay put
        ctx.set(B.upper, bend.q1);
        ctx.set(B.upper2, bend.q2);
        ctx.rotate(B.neck, qPYR(p.neck.scale(look)));
        ctx.rotate(B.head, qPYR(p.head.scale(look)));
        if (p.eyesDown) ctx.rotate(B.eyes, qX(-p.eyesDown * look * 0.5));
        if (blowMorph && (p.blow > 0 || blowShown > 0)) {
            stage.model!.morph.setMorphWeight(blowMorph, 0.75 * p.blow);
            blowShown = p.blow;
        }
        for (const side of ["R", "L"] as const) {
            const arm = arms[side];
            const h = p[side];
            if (!arm) continue;
            // her chin on this hand: its shoulder comes round a little, as leaning on that elbow does (her hand stays
            // as it rests on her chin: everything about the hand is worked out without it, in `rest`)
            const round = h.pivot ? CHIN_SHOULDER * h.pivot.w : 0;
            const rest = shoulderTurn(side, p.shoulder);
            const lift = round ? shoulderTurn(side, p.shoulder, round) : rest;
            if (lift) ctx.set(shoulderBones[side], lift);
            // from the arm's rest space without the shoulder come round to the one with it (the arm is solved there)
            const shift = round && lift ? Quaternion.Inverse(lift).multiply(rest ?? Quaternion.Identity()) : null;
            const toArm = (v: Vector3): Vector3 => (shift ? turnAbout(v, shoulderJoint[side]!, shift) : v);
            const asked = unposed(h.at, bend, side, rest);
            // a hand on her chin turns about it before her elbow would have to swing off her chest
            let target = asked;
            let turn: Quaternion | null = null;
            if (h.pivot) {
                const pivot = unposed(h.pivot.at, bend, side, rest);
                const body = inBody(side, lift);
                // her elbow and wrist in her body's rest space for a wrist put at `W`
                const armAt = (W: Vector3): { E: Vector3; W: Vector3 } => {
                    const w = toArm(W);
                    return { E: body(elbowAt(arm, w, h.pole)), W: body(w) };
                };
                turn = turnOffChest(side, asked, pivot, h.pivot.w, ctx.dt, armAt);
                if (turn) target = pivot.add(asked.subtract(pivot).rotateByQuaternionToRef(turn, new Vector3()));
            } else pivotTurn[side] = 0;
            const reachTo = toArm(target);
            const sol = reach(arm, reachTo, offChest(side, arm, reachTo, h.pole, bend, ctx.dt, lift));
            poser.debug.reachable[side] = Vector3.Distance(reachTo, arm.S) / armLen;
            poser.debug.pivotTurn[side] = pivotTurn[side];
            ctx.set(arm.arm, sol.arm);
            ctx.set(arm.elbow, sol.elbow);
            let wrist = wristTurn(side, h, sol, bend, lift);
            if ((turn || shift || Math.abs(swing[side]) > 1e-3) && (!h.aim || h.aim.w < 1)) {
                // her hand turned about her chin, her shoulder came round, or her elbow swung round off her chest:
                // her hand keeps the turn it had (and takes the turn about her chin), so the backs of her fingers stay
                // under her chin; its wrist bends for the forearm's new way
                const sol0 = reach(arm, asked, h.pole);
                let whole = sol0.arm.multiply(sol0.elbow).multiply(wristTurn(side, h, sol0, bend, rest));
                if (turn) whole = turn.multiply(whole);
                if (shift) whole = shift.multiply(whole);
                wrist = Quaternion.Inverse(sol.arm.multiply(sol.elbow)).multiply(whole);
            }
            ctx.set(wrists[side], wrist);
            const along = hands[side === "R" ? "右" : "左"]?.along ?? V(1, 0, 0);
            for (const f of fingers[side]) {
                const i = FINGERS.indexOf(f.finger);
                const angles = jointAngles(f.finger, h.curl[i]!, f.bones.length, h.profile?.[f.finger]);
                f.bones.forEach((b, j) => ctx.set(b, fingerTurn(f, j, angles[j]!, h.thumbOpp ?? 0, along)));
            }
        }
    };

    const poser = {
        get activity(): DeskActivity {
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
        hip,
        shift,
        attention: 0,
        get pose(): DeskPose {
            return pose;
        },
        places,
        rest: {
            wrist: { 左: restPos(wrists.L), 右: restPos(wrists.R) },
            hand: hands,
            pen: penGrip ? { pinch: penGrip.pinch, dir: penGrip.dir, tip: penGrip.tip } : null
        },
        debug: {
            reachable: { R: 0, L: 0 },
            pen: penGrip ? { ...penGrip, ms: penSolveMs } : null,
            stroke: undefined as { kind: string; pause: number; chin: number; writing: boolean; tip?: Vector3 } | undefined,
            corner: undefined as Vector3 | undefined,
            chin: undefined as Vector3 | undefined,
            gaze: undefined as { pitch: number; yaw: number; face: number } | undefined,
            chestGap: { R: Infinity, L: Infinity },
            pivotTurn: { R: 0, L: 0 }
        },
        can(a: DeskActivity): boolean {
            if (a === "tea") return !!places.cup;
            if (a === "read") return !!places.book;
            if (a === "hair") return !!places.mirror;
            if (a === "comb") return !!places.mirror && !!places.comb;
            if (a === "flowers") return !!places.vase;
            return true;
        },
        start(a: DeskActivity, seconds: number): void {
            from = pose;
            fade = 0;
            seed = Math.random() * 1000;
            bursts = [];
            current = a;
            time = 0;
            length = Math.max(MIN[a], seconds);
        },
        wrapUp(): void {
            time = Math.max(time, length - ENDING[current]);
        },
        setFlowers(lip: Vector3 | null, blooms: Vector3 | null): void {
            places.vase = moved(lip);
            places.blooms = moved(blooms);
        },
        update(dt: number): void {
            time += dt;
            breath += dt;
            fade = Math.min(1, fade + dt / 1.2);
            settleStep(dt);
            const next = TIMELINES[current](Math.min(time, length), length);
            pose = from && fade < 1 ? mixPose(from, next, ease(fade)) : next;
            if (fade >= 1) from = null;
            // breathing: her chest and her shoulders rise a little as she breathes in
            const inhale = Math.sin(breath * 1.6);
            pose = { ...pose, lean2: pose.lean2 + 0.012 * inhale, shoulder: pose.shoulder + 0.025 * (0.5 + 0.5 * inhale) };
            glanceStep(dt);
        },
        takeGlance(): number {
            const ms = glanceAsk;
            glanceAsk = 0;
            return ms;
        },
        get glance(): string | null {
            return glance ? glance.kind : null;
        },
        apply
    };
    pose = TIMELINES[current](0, length);
    return poser;
}
