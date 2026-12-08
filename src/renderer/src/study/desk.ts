// Her at her desk in a study: sitting on her chair, and what she does there — writing with a pen, reading a book
// she holds up, a cup of tea, chin in her hand, looking out of the window, a stretch, a nap on her arms, tapping a
// rhythm. All of it is code, no motion files: her arms are placed by two-bone IK solved in her rest space, her
// fingers curl about axes taken from the model's own hand (the workshop's hand shapes), and each activity is a
// timeline of poses that she fades through. What she holds (pen, cup, book) is in `props`, for props.ts.
import { Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { IMmdRuntimeBone } from "babylon-mmd/esm/Runtime/IMmdRuntimeBone";

import { curlAngles, type Finger, FINGERS, fingerBones } from "../../../shared/hands";
import type { DeskActivity } from "../../../shared/study";
import type { PoseContext } from "../behavior";
import type { Stage } from "../stage";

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
const qPYR = (v: Vector3): Quaternion => qY(v.y).multiply(qX(v.x)).multiply(qZ(v.z));
const FORWARD = new Vector3(0, 0, -1); // she faces -Z; her left is +X

// ---------- hand shapes (curl of thumb, index, middle, ring, little) ----------
type Curl = [number, number, number, number, number];
const SHAPE: Record<"relaxed" | "flat" | "pen" | "cup" | "book" | "fist" | "chin" | "laced" | "pinch", Curl> = {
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
    /**
     * Instead of `wrist`, as much as `w`: the way the hand points (wrist to middle knuckle) and its palm faces, in
     * her space; the wrist turns to whatever that takes after the arm is placed
     */
    aim?: HandAim;
}

export interface HandAim {
    along: Vector3;
    palm: Vector3;
    w: number;
}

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
    neck: Vector3;
    head: Vector3;
    R: HandPose;
    L: HandPose;
    /** 0..1 eyes closed */
    eyes: number;
    /** Her cup: 0 on the desk, 1 in her hand; where it is (her space, middle of its bottom) and how it is turned from the desk */
    cup: Held;
    /** Her book: 0 on the desk, 1 held up; its middle (her space) and how it is turned from the desk */
    book: Held;
    /** Her pen: 0 on the desk, 1 in her right hand */
    pen: number;
}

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
const mixHand = (a: HandPose, b: HandPose, t: number): HandPose => ({
    at: mixV(a.at, b.at, t),
    pole: mixV(a.pole, b.pole, t),
    wrist: mixV(a.wrist, b.wrist, t),
    curl: mixCurl(a.curl, b.curl, t),
    thumbOpp: lerp(a.thumbOpp ?? 0, b.thumbOpp ?? 0, t),
    aim: mixAim(a.aim, b.aim, t)
});
export function mixPose(a: DeskPose, b: DeskPose, t: number): DeskPose {
    if (t <= 0) return a;
    if (t >= 1) return b;
    return {
        lean: lerp(a.lean, b.lean, t),
        lean2: lerp(a.lean2, b.lean2, t),
        twist: lerp(a.twist, b.twist, t),
        neck: mixV(a.neck, b.neck, t),
        head: mixV(a.head, b.head, t),
        R: mixHand(a.R, b.R, t),
        L: mixHand(a.L, b.L, t),
        eyes: lerp(a.eyes, b.eyes, t),
        cup: mixHeld(a.cup, b.cup, t),
        book: mixHeld(a.book, b.book, t),
        pen: t < 0.5 ? a.pen : b.pen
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
}

// ---------- the model ----------
interface Arm {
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

function frameRotation(from: Vector3, to: Vector3, n0: Vector3, n1: Vector3): Quaternion {
    const q1 = new Quaternion();
    Quaternion.FromUnitVectorsToRef(from, to, q1);
    const turned = n0.rotateByQuaternionToRef(q1, new Vector3());
    const angle = Math.atan2(Vector3.Dot(Vector3.Cross(turned, n1), to), Vector3.Dot(turned, n1));
    return Quaternion.RotationAxis(to, angle).multiply(q1);
}

/** Two-bone IK in her rest space: rotations for the upper arm and the elbow that put the wrist at `target` */
function reach(arm: Arm, target: Vector3, pole: Vector3): { arm: Quaternion; elbow: Quaternion } {
    const d = target.subtract(arm.S);
    const len = d.length() || 1e-6;
    const dist = clamp(len, Math.abs(arm.a - arm.b) * 1.05 + 1e-4, (arm.a + arm.b) * 0.985);
    const t = d.scale(1 / len);
    const cosA = clamp((arm.a * arm.a + dist * dist - arm.b * arm.b) / (2 * arm.a * dist), -1, 1);
    const sinA = Math.sqrt(1 - cosA * cosA);
    let p = pole.subtract(t.scale(Vector3.Dot(pole, t)));
    if (p.lengthSquared() < 1e-8) p = FORWARD.subtract(t.scale(Vector3.Dot(FORWARD, t)));
    p.normalize();
    const elbowPos = arm.S.add(t.scale(arm.a * cosA)).add(p.scale(arm.a * sinA));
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
    /** 0..1: she turns to you (talking); her head leaves its activity, her hands slow down */
    attention: number;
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
    readonly debug: { reachable: Record<"R" | "L", number>; pen?: unknown };
}

/** How far her pen's tip sticks out past her pinching fingertips, in lengths of her palm (about 2.5 cm) */
const PEN_TIP_OUT = 0.32;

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
    const chinRest = eyes.add(V(0, -1.3 * scale, -0.25 * scale));

    // sitting: hips come down onto the seat (a little above it: the hip joint is inside the body) and back
    const hipAboveSeat = 1.25 * scale;
    const drop = clamp(hipRest.y - (fromSeat.seatY + hipAboveSeat), -2 * scale, hipRest.y * 0.7);
    const back = 0.3 * scale;
    const centerMove = V(0, -drop, back);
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
        bookShape: fromSeat.bookShape ?? null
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
    // A finger's joints (and its tip) in her hand's rest space for a curl, the thumb turned across by `opp`: each
    // bone's turn is about its own joint, carried down the finger
    const fingerTurn = (f: FingerRig, j: number, deg: number, opp: number, along: Vector3): Quaternion => {
        const q = Quaternion.RotationAxis(f.axis, (deg * Math.PI) / 180);
        return f.finger === "親指" && j === 0 && opp !== 0 ? Quaternion.RotationAxis(along, opp).multiply(q) : q;
    };
    const fingerPoints = (side: "左" | "右", f: FingerRig, curl: number, opp: number): Vector3[] => {
        const along = hands[side]?.along ?? V(side === "右" ? -1 : 1, 0, 0);
        const rest = f.bones.map((b) => restPos(b)!);
        const tipBone = find(`${side}${f.finger}先`);
        const last = rest[rest.length - 1]!;
        const tipRest = restPos(tipBone) ?? last.add(last.subtract(rest[rest.length - 2] ?? last).scale(0.8));
        const angles = curlAngles(f.finger, curl, f.bones.length);
        const out = [rest[0]!];
        let turn = Quaternion.Identity();
        for (let j = 0; j < rest.length; j++) {
            turn = turn.multiply(fingerTurn(f, j, angles[j]!, opp, along));
            const next = j + 1 < rest.length ? rest[j + 1]! : tipRest;
            out.push(out[j]!.add(next.subtract(rest[j]!).rotateByQuaternionToRef(turn, new Vector3())));
        }
        return out;
    };
    /**
     * Her pen pinched between the pads of her thumb and index finger, lying back through the web between them and out
     * over the back of her hand, her middle finger under it: the curls (and the thumb's turn) that bring her thumb and
     * index tips to either side of it a pen's width apart with the line through them leaning out from her hand, and
     * where the pen then lies (hand rest space)
     */
    const solvePenGrip = (): {
        curl: Curl;
        thumbOpp: number;
        pinch: Vector3;
        dir: Vector3;
        tip: Vector3;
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
        const width = 0.13 * L; // a pen, and the flesh of two finger pads
        const I0 = restPos(index.bones[0]!)!;
        // the web: behind her index knuckle on its thumb side, halfway through her hand
        const web = I0.subtract(info.along.scale(0.15 * L))
            .add(info.across.scale(0.17 * L))
            .subtract(info.palm.scale(Vector3.Dot(I0.subtract(wrist), info.palm)));
        const offLine = (p: Vector3, from: Vector3, dir: Vector3): number => {
            const d = p.subtract(from);
            return d.subtract(dir.scale(Vector3.Dot(d, dir))).length();
        };
        const COS = Math.cos((45 * Math.PI) / 180);
        const indexAt: { ci: number; I: Vector3[] }[] = [];
        for (let ci = 0.05; ci <= 0.8001; ci += 0.05) indexAt.push({ ci, I: fingerPoints("右", index, ci, 0) });
        let best: { score: number; ct: number; opp: number; ci: number } | null = null;
        for (let ct = 0; ct <= 1.0001; ct += 0.05) {
            for (let opp = -0.9; opp <= 0.9001; opp += 0.1) {
                const T = fingerPoints("右", thumb, ct, opp);
                const tt = T[T.length - 1]!;
                for (const { ci, I } of indexAt) {
                    const it = I[I.length - 1]!;
                    const pinch = tt.add(it).scale(0.5);
                    const dir = pinch.subtract(web).normalize();
                    const across = tt.subtract(it);
                    const gap = across.length();
                    // the tips on either side of it (not one behind the other along it), her thumb on its thumb side
                    // (not tucked under her index finger), the pen leaning out ~45° from her hand
                    const side = Vector3.Dot(across.scale(1 / (gap || 1)), dir);
                    const radial = Math.max(0, 0.5 * width - Vector3.Dot(across, info.across));
                    // and the line clear of her other knuckles (the bones run through the middle of each finger)
                    let clear = 0;
                    for (const q of [I[1]!, I[2]!, T[1]!, T[2]!]) clear += Math.max(0, 0.12 * L - offLine(q, web, dir)) ** 2;
                    const score =
                        (gap - width) ** 2 + 0.05 * side ** 2 + radial ** 2 + 0.1 * (Vector3.Dot(dir, info.along) - COS) ** 2 + 2 * clear + 0.01 * (ci - 0.35) ** 2;
                    if (!best || score < best.score) best = { score, ct, opp, ci };
                }
            }
        }
        if (!best) return null;
        const T = fingerPoints("右", thumb, best.ct, best.opp);
        const I = fingerPoints("右", index, best.ci, 0);
        const pinch = T[T.length - 1]!.add(I[I.length - 1]!).scale(0.5);
        const dir = pinch.subtract(web).normalize();
        // her middle finger curls round under it: the curl that brings its last joint against the pen
        let cm = 0.58;
        let M: Vector3[] = [];
        if (middle) {
            let near = Infinity;
            for (let c = 0.3; c <= 1.0001; c += 0.05) {
                const Mc = fingerPoints("右", middle, c, 0);
                const off = offLine(Mc[Mc.length - 2]!, pinch, dir);
                if (Math.abs(off - width) < near) {
                    near = Math.abs(off - width);
                    cm = c;
                    M = Mc;
                }
            }
        }
        // its tip a little past her fingertips (~2.5 cm)
        const tip = pinch.add(dir.scale(PEN_TIP_OUT * L));
        return { curl: [best.ct, best.ci, cm, 0.78, 0.88], thumbOpp: best.opp, pinch, dir, tip, points: { T, I, M, web: [web] } };
    };
    const penGrip = solvePenGrip();

    // ---------- her body, posed: rest space <-> where things are after sitting and leaning ----------
    interface Bend {
        q1: Quaternion;
        q2: Quaternion;
        qn: Quaternion;
        qh: Quaternion;
    }
    const bendOf = (p: DeskPose): Bend => ({
        q1: qY(p.twist).multiply(qX(p.lean)),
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
    /** A target in her space, in the rest space of her arms (undo the leaning and sitting) */
    const unposed = (v: Vector3, b: Bend): Vector3 => {
        let p = v.subtract(centerMove);
        p = turnAbout(p, pivot1, Quaternion.Inverse(b.q1));
        p = turnAbout(p, pivot2, Quaternion.Inverse(b.q2));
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
        lean: -0.13,
        lean2: -0.05,
        twist: 0,
        neck: V(-0.06, 0, 0),
        head: V(-0.14, 0, 0),
        ...restHands(),
        eyes: 0,
        cup: { held: 0, at: cupHome, turn: Quaternion.Identity(), grip: { R: 0, L: 0 } },
        book: { held: 0, at: bookHome, turn: Quaternion.Identity(), grip: { R: 0, L: 0 } },
        pen: 0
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

    // her book, open: on the desk her hand comes down on its edge; held up, her hands are behind its lower corners,
    // her thumbs round its sides on the pages
    const bookW = places.bookShape?.w ?? 3.2 * s;
    const bookH = places.bookShape?.h ?? 2.4 * s;
    const bookT = places.bookShape?.t ?? 0.25 * s;
    const bookAcross = ((): Vector3 => {
        const a = places.bookShape?.across ?? V(1, 0, 0);
        return a.x < 0 ? a.scale(-1) : a.clone();
    })();
    /** How far a held book is turned up toward her face from lying flat */
    const BOOK_UP = (62 * Math.PI) / 180;
    const bookHeld = frameRotation(UP, V(0, Math.cos(BOOK_UP), Math.sin(BOOK_UP)), bookAcross, V(1, 0, 0));
    const bookFrame = (lift: number): { turn: Quaternion; x: Vector3; y: Vector3; n: Vector3 } => {
        const turn = Quaternion.Slerp(Quaternion.Identity(), bookHeld, lift);
        const x = bookAcross.rotateByQuaternionToRef(turn, new Vector3());
        const n = UP.rotateByQuaternionToRef(turn, new Vector3());
        return { turn, x, n, y: Vector3.Cross(n, x) };
    };
    /** Her left hand on the book's left side or her right on its right: `lift` 0 on its edge on the desk, 1 holding it up */
    const bookHand = (hand: "R" | "L", at: Vector3, f: ReturnType<typeof bookFrame>, lift: number): HandPose => {
        const side = hand === "L" ? 1 : -1;
        const L = handLength(hand);
        // palm: down onto the page's edge, then round the side, then behind the book
        const palm = f.x.scale(-side * lerp(0.7, 0.55, lift)).add(f.n.scale(lerp(-0.7, 0.85, lift))).normalize();
        const along = flatten(f.y.add(f.x.scale(-side * 0.3 * lift)), palm);
        const onTop = at.add(f.x.scale(side * (bookW / 2 - 0.5 * L))).add(f.n.scale(bookT / 2));
        const behind = at.add(f.x.scale(side * (bookW / 2 - 0.42 * L))).subtract(f.n.scale(bookT / 2)).subtract(f.y.scale(bookH * 0.22));
        const contact = Vector3.Lerp(onTop, behind, lift).add(f.x.scale(side * Math.sin(Math.PI * clamp(lift, 0, 1)) * 0.6 * L));
        return { at: wristAt(hand, contact, along, palm), pole: V(side, -1.3, 0.2), wrist: V(0, 0, 0), curl: SHAPE.book, aim: { along, palm, w: 1 } };
    };
    const penHome = places.pen ?? D.add(V(-2.4 * s, 0.05 * s, 1.2 * s));

    /** How high her writing wrist is above the paper (her hand rests on its side) */
    const WRITE_WRIST = 0.8;
    /** Her pen's tip on the paper: a notebook's pages above the desk top (~9 mm; the room does not say how thick) */
    const PEN_ON_PAPER = 0.11;
    // writing: lines across the page, left to right as she sees it (her left is +X), moving down the page
    const writeAt = D.add(V(-0.55 * s, 0, 1.25 * s));
    const stroke = (t: number): { at: Vector3; pause: number } => {
        // every ~20 s she stops for a moment and thinks
        const cycle = t % 21;
        const pause = seg(cycle, 15.5, 16.2) * (1 - seg(cycle, 17.8, 18.5));
        const w = t - Math.max(0, Math.min(cycle - 15.5, 3)); // the pen keeps still while she thinks
        const lineLen = 5.2;
        const line = Math.floor(w / lineLen) % 7;
        const u = (w % lineLen) / lineLen;
        const across = u < 0.88 ? lerp(1.1, -1.5, u / 0.88) : lerp(-1.5, 1.1, ease((u - 0.88) / 0.12));
        const lift = (u < 0.88 ? 0.05 * Math.max(0, Math.sin(w * 7.1)) : 0.28 * Math.sin(((u - 0.88) / 0.12) * Math.PI)) + 0.45 * pause;
        const wiggle = 0.035 * Math.sin(w * 23) + 0.02 * Math.sin(w * 31 + 1);
        return { at: writeAt.add(V((across + wiggle) * s, (lift + 0.025 * Math.sin(w * 17)) * s, (line * 0.24 + 0.03 * Math.sin(w * 11)) * s)), pause };
    };

    const head0 = posed(headRest, bendOf(base()));
    /** Head turn (yaw, pitch) toward a point in her space, from her head */
    const lookToward = (p: Vector3): { yaw: number; pitch: number } => {
        const d = p.subtract(head0);
        return { yaw: Math.atan2(-d.x, -d.z), pitch: Math.atan2(d.y, Math.hypot(d.x, d.z)) };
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
        const into = seg(t, 1.2, 2.3) * (1 - seg(t, T - 2.3, T - 1.2));
        const grab = seg(t, 0, 1.2) * (1 - seg(t, T - 1.2, T));
        const penCurl = penGrip?.curl ?? SHAPE.pen;
        const penOpp = penGrip?.thumbOpp ?? 0;
        const takePen: HandPose = { at: penHome.add(V(-0.2 * s, 0.7 * s, 0.9 * s)), pole: poleR, wrist: V(-0.1, 0.35, 0.25), curl: penCurl, thumbOpp: penOpp };
        // her forearm across the page, the hand rolled onto its little finger's side (palm to her left and down, thumb
        // up), the pen leaning back toward her right shoulder with its tip on the paper: the hand is placed from the tip
        const writing: HandPose = {
            ...writeHand(sw.at.add(V(0, PEN_ON_PAPER, 0))),
            pole: V(-1, -0.4, 0.8),
            wrist: V(0, 0, 0),
            curl: penCurl,
            thumbOpp: penOpp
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
        const k = into;
        p.lean = lerp(p.lean, -0.24, k);
        p.lean2 = lerp(p.lean2, -0.08, k);
        p.neck = mixV(p.neck, V(-0.16, 0.02, 0), k);
        p.head = mixV(p.head, V(-0.4 + 0.22 * sw.pause, 0.07 + 0.05 * Math.sin(t * 0.35), 0.06 + 0.1 * sw.pause), k);
        return p;
    };

    const read: Timeline = (t, T) => {
        const p = base();
        const b0 = bendOf(p);
        // held up in front of her, below her eyes, turned up toward her face
        const heldAt = posed(eyes, b0, true).add(V(0, -3.1 * s, -3.3 * s));
        const lift = seg(t, 1.3, 2.9) * (1 - seg(t, T - 3.0, T - 1.4));
        const bookAt = Vector3.Lerp(bookHome, heldAt, lift);
        const f = bookFrame(lift);
        const reachL = seg(t, 0, 1.3) * (1 - seg(t, T - 1.4, T));
        const both = seg(t, 2.6, 3.5) * (1 - seg(t, T - 3.6, T - 2.9));
        // her left hand takes it up by its left side; her right hand comes to its right side
        p.L = mixHand(p.L, bookHand("L", bookAt, f, lift), reachL);
        // now and then her right hand turns a page: round the side to the front of the right page, across, and back
        const tr = Math.max(0, t - 6);
        const page = tr % 16;
        const turn = Math.sin(clamp((page - 13) / 2.2, 0, 1) * Math.PI) * both;
        const L = handLength("R");
        const sweep = clamp((page - 13) / 2.2, 0, 1);
        const turnPalm = f.n.scale(-1);
        const turnAlong = flatten(f.y.scale(0.45).add(f.x.scale(0.9)), turnPalm);
        // her fingers lie on the page, hardly curled (curled, they would go into it)
        const onPage = bookAt.subtract(f.x.scale(bookW * lerp(0.34, 0.08, sweep))).add(f.n.scale(bookT / 2 + 0.45 * L)).add(f.y.scale(bookH * 0.12));
        const turning: HandPose = { at: wristAt("R", onPage, turnAlong, turnPalm), pole: V(-1, -1.3, 0.2), wrist: V(0, 0, 0), curl: [0.3, 0.08, 0.1, 0.16, 0.22], aim: { along: turnAlong, palm: turnPalm, w: 1 } };
        const gripR = bookHand("R", bookAt, f, lift);
        const handR = mixHand(gripR, turning, turn);
        // out round the book's edge on the way, not through it
        handR.at = handR.at.subtract(f.x.scale(Math.sin(Math.PI * turn) * 0.9 * L));
        p.R = mixHand(p.R, handR, both);
        p.book = { held: t > 1.3 && t < T - 1.4 ? 1 : 0, at: bookAt, turn: f.turn, grip: { L: reachL, R: both * (1 - turn) } };
        p.lean = lerp(p.lean, -0.05, lift);
        p.head = mixV(p.head, V(-0.3, 0.04 * Math.sin(t * 0.9), 0.04), lift);
        p.neck = mixV(p.neck, V(-0.1, 0, 0), lift);
        return p;
    };

    const tea: Timeline = (t, T) => {
        const p = base();
        // reach 0-1.4, lift 1.4-3, sip 3-5.6, down to her chest 5.6-7, hold, (second sip), down T-6..T-4.6, back
        const holdEnd = T - 6;
        const second = holdEnd - 7 > 1.5 ? holdEnd - 4.2 : -1;
        const up = seg(t, 1.4, 3.0) * (1 - seg(t, 5.6, 7.0)) + (second > 0 ? seg(t, second, second + 1.1) * (1 - seg(t, second + 2.6, second + 3.6)) : 0);
        const toChest = seg(t, 5.6, 7.0) * (1 - seg(t, holdEnd, T - 4.6));
        const lifted = seg(t, 1.4, 2.4) * (1 - seg(t, T - 5.4, T - 4.6));
        const sip = seg(t, 2.9, 3.6) * (1 - seg(t, 5.0, 5.6)) + (second > 0 ? seg(t, second + 1, second + 1.5) * (1 - seg(t, second + 2.2, second + 2.7)) : 0);
        p.lean = lerp(p.lean, -0.02, Math.max(up, toChest));
        p.head = mixV(p.head, V(-0.08 + 0.12 * sip, 0, 0), Math.max(up, toChest));
        p.eyes = 0.55 * sip;
        const b = bendOf(p);
        const tilt = 0.6 * sip + 0.05 * up;
        // sipping: the near side of its rim at her lower lip; before and after, a little lower and further out
        const U = V(0, Math.cos(tilt), Math.sin(tilt));
        const nearRim = V(0, -Math.sin(tilt), Math.cos(tilt));
        const lip = posed(mouthRest, b, true).add(V(0, -0.12 * s, -0.08 * s));
        const atMouth = lip.subtract(U.scale(cupH)).subtract(nearRim.scale(cupR)).add(V(0, -0.45 * s, -0.55 * s).scale(1 - sip));
        const atChest = posed(pivot2, b).add(V(0, 1.2 * s, -3.6 * s));
        let at = Vector3.Lerp(cupHome, cupHome.add(V(0, 0.9 * s, 0)), lifted);
        at = Vector3.Lerp(at, atChest, toChest);
        at = Vector3.Lerp(at, atMouth, up);
        const reachK = seg(t, 0, 1.4) * (1 - seg(t, T - 4.6, T - 3.4));
        const held = holdCup(at, tilt, b);
        if (cupSide === "R") p.R = mixHand(p.R, held.hand, reachK);
        else p.L = mixHand(p.L, held.hand, reachK);
        // the other hand under the cup while she holds it at her chest: palm up under its bottom, fingers across
        const other: "R" | "L" = cupSide === "R" ? "L" : "R";
        const underAlong = flatten(V(cupSign * 0.55, 0, -0.85), U);
        const underAt = wristAt(other, at.add(V(-cupSign * 0.12 * s, 0, 0)), underAlong, U);
        const under: HandPose = { at: underAt, pole: V(-cupSign, -0.8, 0.5), wrist: V(0, 0, 0), curl: [0.25, 0.3, 0.35, 0.4, 0.45], aim: { along: underAlong, palm: U, w: 1 } };
        const underK = toChest * (1 - up);
        if (other === "L") p.L = mixHand(p.L, under, underK);
        else p.R = mixHand(p.R, under, underK);
        const grip = { R: 0, L: 0 };
        grip[cupSide] = reachK;
        p.cup = { held: t > 1.4 && t < T - 4.6 ? 1 : 0, at, turn: held.turn, grip };
        return p;
    };

    const chinPose = (p: DeskPose, side: "R" | "L", k: number): void => {
        const sign = side === "R" ? -1 : 1;
        // leaning on her elbow: forward enough for the elbow to come down near the desk, the elbow under the hand
        p.lean = lerp(p.lean, -0.36, k);
        p.lean2 = lerp(p.lean2, -0.1, k);
        p.head = mixV(p.head, V(0.08, p.head.y, -sign * 0.15), k);
        const chin = posed(chinRest, bendOf(p), true);
        const hand: HandPose = { at: chin.add(V(sign * 0.25 * s, -1.25 * s, 0.15 * s)), pole: V(sign * 0.25, -1, -0.45), wrist: V(0.9, sign * 0.15, sign * 0.2), curl: SHAPE.chin };
        if (side === "R") p.R = mixHand(p.R, hand, k);
        else p.L = mixHand(p.L, hand, k);
    };
    const chin: Timeline = (t, T) => {
        const p = base();
        const k = seg(t, 0, 1.6) * (1 - seg(t, T - 1.6, T));
        p.head = V(p.head.x, 0.12 * Math.sin(t * 0.21) + 0.05 * Math.sin(t * 0.53), 0);
        chinPose(p, "L", k);
        p.eyes = 0.25 * k;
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
        p.head = mixV(p.head, V(-0.1 - 0.04 * hit, 0.1, 0.06 * Math.sin(t * 0.8)), k);
        return p;
    };

    const TIMELINES: Record<DeskActivity, Timeline> = { write, read, tea, chin, window: outside, stretch, nap, tap };
    /** The shortest each one can be (what she picks up has to be put back) */
    const MIN: Record<DeskActivity, number> = { write: 6, read: 9, tea: 14, chin: 4, window: 6, stretch: 6, nap: 8, tap: 3 };
    /** When an activity can be cut short: from here on it puts things back */
    const ENDING: Record<DeskActivity, number> = { write: 2.4, read: 3.2, tea: 6.2, chin: 1.7, window: 2.5, stretch: 2.5, nap: 3.3, tap: 1.1 };

    let current: DeskActivity = "write";
    let time = 0;
    let length = 60;
    let pose = base();
    // a change of activity fades from where she was
    let from: DeskPose | null = null;
    let fade = 1;
    /** Her breathing's clock (it goes on from one activity to the next) */
    let breath = 0;

    /** The wrist's turn: `wrist` as given, or, as much as `aim.w`, whatever points the hand as `aim` says */
    const wristTurn = (side: "R" | "L", h: HandPose, sol: { arm: Quaternion; elbow: Quaternion }, bend: Bend): Quaternion => {
        const given = qPYR(h.wrist);
        const info = hands[side === "R" ? "右" : "左"];
        if (!h.aim || h.aim.w < 1e-3 || !info) return given;
        // the aim in her upper body's rest space (the arm was solved there)
        const back = Quaternion.Inverse(bend.q1);
        const back2 = Quaternion.Inverse(bend.q2);
        const unturn = (v: Vector3): Vector3 => v.rotateByQuaternionToRef(back, new Vector3()).rotateByQuaternionToRef(back2, new Vector3()).normalize();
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
        for (const side of ["R", "L"] as const) {
            const arm = arms[side];
            const h = p[side];
            if (!arm) continue;
            const target = unposed(h.at, bend);
            const sol = reach(arm, target, h.pole);
            poser.debug.reachable[side] = Vector3.Distance(target, arm.S) / armLen;
            ctx.set(arm.arm, sol.arm);
            ctx.set(arm.elbow, sol.elbow);
            ctx.set(wrists[side], wristTurn(side, h, sol, bend));
            const along = hands[side === "R" ? "右" : "左"]?.along ?? V(1, 0, 0);
            for (const f of fingers[side]) {
                const i = FINGERS.indexOf(f.finger);
                const angles = curlAngles(f.finger, h.curl[i]!, f.bones.length);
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
        debug: { reachable: { R: 0, L: 0 }, pen: penGrip },
        can(a: DeskActivity): boolean {
            if (a === "tea") return !!places.cup;
            if (a === "read") return !!places.book;
            return true;
        },
        start(a: DeskActivity, seconds: number): void {
            from = pose;
            fade = 0;
            current = a;
            time = 0;
            length = Math.max(MIN[a], seconds);
        },
        wrapUp(): void {
            time = Math.max(time, length - ENDING[current]);
        },
        update(dt: number): void {
            time += dt;
            breath += dt;
            fade = Math.min(1, fade + dt / 1.2);
            const next = TIMELINES[current](Math.min(time, length), length);
            pose = from && fade < 1 ? mixPose(from, next, ease(fade)) : next;
            if (fade >= 1) from = null;
            pose = { ...pose, lean2: pose.lean2 + 0.012 * Math.sin(breath * 1.6) };
        },
        apply
    };
    pose = TIMELINES[current](0, length);
    return poser;
}
