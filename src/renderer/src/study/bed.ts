// Her in bed, in her bedroom: lying on her back, her hands folded on her middle, asleep (eyes closed, slow breath,
// her head turned a little your way) or awake and looking up at the ceiling, at the window, at you when you talk.
// Asleep she also lies on one side or the other, curled a little, and every few minutes turns over, slowly.
// Like the desk it is code, no motion files: the room turns her whole body onto her back (main.ts, round her hips),
// and onto her side by `roll` (round the length of her body); here, in her own rest space before those turns, her
// neck bends onto the pillow, her knees draw up through the leg IK and her arms are placed by the desk's two-bone
// IK. She does not lie down on screen: the view cuts to the bed in the dark (main.ts).
import { Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { IMmdRuntimeBone } from "babylon-mmd/esm/Runtime/IMmdRuntimeBone";

import { type Finger, FINGERS, fingerBones } from "../../../shared/hands";
import { type Posture, ROLL, sleepTurns, type Turn, turning } from "../../../shared/sleep";
import type { BedActivity } from "../../../shared/study";
import type { PoseContext } from "../behavior";
import type { Stage } from "../stage";
import { type Arm, type Curl, frameRotation, type HandPose, jointAngles, mixHand, qPYR, reach } from "./desk";

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));
const ease = (t: number): number => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));
const seg = (t: number, a: number, b: number): number => ease((t - a) / Math.max(1e-6, b - a));
const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
const V = (x: number, y: number, z: number): Vector3 => new Vector3(x, y, z);
const qX = (a: number): Quaternion => Quaternion.RotationAxis(Vector3.Right(), a);
const FORWARD = new Vector3(0, 0, -1); // she faces -Z (up, once she lies on her back); her left is +X

export interface BedPose {
    /** Bend of 上半身 / 上半身2 (negative = forward: her chest up off the bed, toward her knees) */
    upper: number;
    upper2: number;
    neck: Vector3;
    head: Vector3;
    R: HandPose;
    L: HandPose;
    /** 0..1 eyes closed */
    eyes: number;
    /** Where her feet go (the leg IK), from where they are standing, in her rest space: her knees bend */
    footL: Vector3;
    footR: Vector3;
    /** Her turn onto her side, round the length of her body (radians): + onto her right side, - her left, 0 her back */
    roll: number;
}

const mixPose = (a: BedPose, b: BedPose, t: number): BedPose =>
    t <= 0
        ? a
        : t >= 1
          ? b
          : {
                upper: lerp(a.upper, b.upper, t),
                upper2: lerp(a.upper2, b.upper2, t),
                neck: Vector3.Lerp(a.neck, b.neck, t),
                head: Vector3.Lerp(a.head, b.head, t),
                R: mixHand(a.R, b.R, t),
                L: mixHand(a.L, b.L, t),
                eyes: lerp(a.eyes, b.eyes, t),
                footL: Vector3.Lerp(a.footL, b.footL, t),
                footR: Vector3.Lerp(a.footR, b.footR, t),
                roll: lerp(a.roll, b.roll, t)
            };


export interface BedPoser {
    readonly activity: BedActivity;
    readonly time: number;
    readonly length: number;
    readonly done: boolean;
    /** 0..1: she turns to you (talking); asleep she does not */
    attention: number;
    /** Where you are (the camera) in her model space, or null: her head turns your way */
    viewer: Vector3 | null;
    readonly pose: BedPose;
    /**
     * Lying her down: the height of her hip joints in her rest pose (the turn is round them), how high above the
     * mattress they end up, and how far her head's middle is from them along her body (all model units)
     */
    readonly hipY: number;
    readonly hipAbove: number;
    readonly headFromHip: number;
    /** How high her hip joints are above the mattress turned `roll` onto her side (her side is wider than her back) */
    above(roll: number): number;
    /** The pillow under her head is this much above the mattress (units); her neck bends to put her head on it */
    pillow: number;
    /** Asleep: when she turns over and onto what (seconds into her sleep); set by tests to see her turn */
    turns: Turn[];
    /** Starts lying there doing this; asleep → awake opens her eyes slowly */
    start(a: BedActivity, seconds: number): void;
    wrapUp(): void;
    update(dt: number): void;
    apply(ctx: PoseContext): void;
}

export function createBedPoser(stage: Stage): BedPoser {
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
        upper: find("上半身", "upper body"),
        upper2: find("上半身2", "上半身２"),
        neck: find("首", "颈", "neck"),
        head: find("頭", "头", "head"),
        ikL: find("左足ＩＫ", "左足IK"),
        ikR: find("右足ＩＫ", "右足IK"),
        legL: find("左足"),
        kneeL: find("左ひざ", "左膝"),
        eyeL: find("左目"),
        eyeR: find("右目")
    };
    const headRest = restPos(B.head) ?? V(0, 18, 0);
    const s = headRest.y / 18;
    const hipRest = restPos(B.legL) ?? V(0, 10.5 * s, 0);
    const kneeRest = restPos(B.kneeL);
    const thigh = kneeRest ? Math.max(1, hipRest.y - kneeRest.y) : 4.6 * s;
    const pivot1 = restPos(B.upper) ?? V(0, hipRest.y + 0.8 * s, 0);
    const pivot2 = restPos(B.upper2) ?? pivot1;
    const eyeL = restPos(B.eyeL);
    const eyeR = restPos(B.eyeR);
    const eyes = eyeL && eyeR ? eyeL.add(eyeR).scale(0.5) : headRest.add(V(0, 1.2 * s, -0.5 * s));
    // the middle of her head: a little below her eyes, behind them
    const headMid = eyes.add(V(0, -0.2 * s, 0.6 * s));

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
        return { along: alongRaw.normalize(), palm, length: alongRaw.length() };
    };
    const hands = { R: handInfo("右"), L: handInfo("左") };
    const wrists = { R: find("右手首", "右手腕"), L: find("左手首", "左手腕") };
    interface FingerRig {
        bones: IMmdRuntimeBone[];
        axis: Vector3;
        finger: Finger;
    }
    const fingerRig = (side: "R" | "L"): FingerRig[] => {
        const info = hands[side];
        const out: FingerRig[] = [];
        for (const f of FINGERS) {
            const bs = fingerBones(names, side === "R" ? "右" : "左", f)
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
    const fingers = { R: fingerRig("R"), L: fingerRig("L") };

    // ---------- the poses ----------
    const handLength = (side: "R" | "L"): number => hands[side]?.length ?? 1.1 * s;
    /** The wrist of a hand whose palm, in its middle, rests on `contact` */
    const wristAt = (side: "R" | "L", contact: Vector3, along: Vector3, palm: Vector3): Vector3 =>
        contact.subtract(along.scale(0.45 * handLength(side))).subtract(palm.scale(0.16 * handLength(side)));
    const square = (along: Vector3, palm: Vector3): { along: Vector3; palm: Vector3 } => {
        const a = along.normalize();
        return { along: a, palm: palm.subtract(a.scale(Vector3.Dot(palm, a))).normalize() };
    };
    // her hands on her middle, one over the other, palms down on her (toward her back, +Z), fingers loose
    const belly = V(0, hipRest.y + 2.3 * s, -1.25 * s);
    const handR = square(V(0.9, 0.3, -0.05), V(0, 0, 1));
    const handL = square(V(-0.9, 0.15, -0.1), V(0, 0, 1));
    const onBelly = (side: "R" | "L", breathe: number): HandPose => {
        const h = side === "R" ? handR : handL;
        const contact = belly.add(side === "R" ? V(-0.35 * s, -0.15 * s, 0) : V(0.3 * s, 0.55 * s, -0.25 * s)).add(V(0, 0, -0.08 * s * breathe));
        return {
            at: wristAt(side, contact, h.along, h.palm),
            pole: side === "R" ? V(-1, -0.2, 0.9) : V(1, -0.2, 0.9),
            wrist: V(0, 0, 0),
            curl: (side === "R" ? [0.25, 0.3, 0.35, 0.42, 0.48] : [0.2, 0.22, 0.28, 0.34, 0.4]) as Curl,
            aim: { along: h.along, palm: h.palm, w: 1 }
        };
    };
    /** Where you are, in her model space */
    let viewer: Vector3 | null = null;
    let attention = 0;
    /** Head turn toward you (yaw, pitch), from her head in her rest space */
    const towardYou = (): { yaw: number; pitch: number } => {
        if (!viewer) return { yaw: 0, pitch: 0 };
        const d = viewer.subtract(headMid);
        return { yaw: clamp(Math.atan2(-d.x, -d.z), -1.1, 1.1), pitch: clamp(Math.atan2(d.y, Math.hypot(d.x, d.z)), -0.55, 0.25) };
    };
    /** How high the pillow under her head is above the mattress (units) */
    let pillow = 0.8 * s;
    /** The forward bend of her neck that puts her head on the pillow */
    const onPillow = (): number => clamp((pillow - 0.6 * s) / (2.6 * s), 0, 0.55);

    const base = (breathe: number): BedPose => ({
        upper: 0,
        upper2: -0.02 * breathe,
        neck: V(-onPillow() * 0.6, 0, 0),
        head: V(-onPillow() * 0.4, 0, 0),
        R: onBelly("R", breathe),
        L: onBelly("L", breathe),
        eyes: 0,
        footL: V(0.35 * s, 0, 0),
        footR: V(-0.25 * s, 0, 0),
        roll: 0
    });
    /** Her right knee drawn up a little (0..1): her foot slides up the bed */
    const kneeUp = (p: BedPose, knee: number): void => {
        p.footR = V(-0.25 * s, thigh * 0.2 * knee, -thigh * 0.04 * knee);
    };

    // on her side, curled a little: knees drawn up (the upper one further, down over the lower), her lower hand by
    // her face on the pillow, her upper arm across in front of her, its hand on the sheet; her head level on the
    // pillow. Made for her right side (the bed below her is -X in her rest space) and mirrored for her left.
    const shoulderR = arms.R?.S ?? V(-1.5 * s, 16.9 * s, 0.3 * s);
    /** How far her side is from the length of her body, to the bed below her (her shoulder, her hip) */
    const sideDepth = 1.62 * s;
    const mirror = (v: Vector3, m: number): Vector3 => V(v.x * m, v.y, v.z);
    const mirrorHand = (h: HandPose, m: number): HandPose =>
        m > 0 ? h : { ...h, at: mirror(h.at, m), pole: mirror(h.pole, m), aim: h.aim ? { ...h.aim, along: mirror(h.aim.along, m), palm: mirror(h.aim.palm, m) } : undefined };
    const byFace: HandPose = {
        at: V(-sideDepth + 0.35 * s, headMid.y - 1.7 * s, headMid.z - 2.1 * s),
        pole: V(-0.3, -1, -0.45),
        wrist: V(0, 0, 0),
        curl: [0.3, 0.32, 0.4, 0.46, 0.52],
        aim: { along: V(0, 0.55, -0.8).normalize(), palm: V(-1, 0, 0), w: 1 }
    };
    const onSheet: HandPose = {
        at: V(-sideDepth + 0.55 * s, hipRest.y + 4.1 * s, shoulderR.z - 2.9 * s),
        pole: V(0.75, -0.25, 0.6),
        wrist: V(0, 0, 0),
        curl: [0.2, 0.25, 0.3, 0.36, 0.42],
        aim: { along: V(-0.25, -0.1, -1).normalize(), palm: V(-1, 0, 0), w: 1 }
    };
    const onSide = (side: "right" | "left", breathe: number): BedPose => {
        // m: +1 her right side down, -1 her left (mirrored)
        const m = side === "right" ? 1 : -1;
        const lower = mirrorHand(byFace, m);
        const upper = mirrorHand(onSheet, m);
        const lowerFoot = V(-0.1 * s * m, 2.5 * s, -1.3 * s);
        const upperFoot = V(-1.1 * s * m, 3.3 * s, -2.2 * s);
        // her head stays level: it tips up off the shoulder below it, away from the bed
        const tip = -0.13 * m;
        return {
            upper: -0.08,
            upper2: -0.06 - 0.02 * breathe,
            neck: V(-0.12, 0, tip),
            head: V(-0.06, 0, tip * 0.7),
            R: m > 0 ? lower : upper,
            L: m > 0 ? upper : lower,
            eyes: 1,
            footR: m > 0 ? lowerFoot : upperFoot,
            footL: m > 0 ? upperFoot : lowerFoot,
            roll: ROLL[side]
        };
    };

    type Timeline = (t: number, T: number) => BedPose;
    let breath = 0;
    /** Just woken: her eyes open slowly over the first seconds of lying awake */
    let woke = false;
    /** Asleep: when she turns over, and onto what (made when she falls asleep) */
    let turns: Turn[] = [];
    // asleep on her back: slow, deep breaths; her head a little toward you, a little to one side
    const onBack = (t: number, b: number): BedPose => {
        const p = base(b);
        const you = towardYou();
        p.neck = p.neck.add(V(0, you.yaw * 0.2, 0));
        p.head = p.head.add(V(0, you.yaw * 0.25, Math.sign(you.yaw || 1) * -0.12));
        p.eyes = 1;
        kneeUp(p, 0.35 + 0.1 * seg(t % 600, 300, 320) * (1 - seg(t % 600, 560, 590)));
        return p;
    };
    const lying = (posture: Posture, t: number, b: number): BedPose => (posture === "back" ? onBack(t, b) : onSide(posture, b));
    // asleep: on her back or a side, turning over now and then (her arms and legs a little behind her body)
    const sleep: Timeline = (t) => {
        const b = 0.5 + 0.5 * Math.sin(breath * 1.15);
        const { from, to, k } = turning(turns, t);
        if (k >= 1 || from === to) return lying(to, t, b);
        const p = mixPose(lying(from, t, b), lying(to, t, b), k);
        const limbs = ease(Math.min(1, Math.max(0, k * 1.25 - 0.2)));
        const late = mixPose(lying(from, t, b), lying(to, t, b), limbs);
        return { ...p, R: late.R, L: late.L, footL: late.footL, footR: late.footR };
    };
    // awake: looking up at the ceiling, now and then somewhere else for a while, at you when you talk
    const lie: Timeline = (t) => {
        const b = 0.5 + 0.5 * Math.sin(breath * 1.5);
        const p = base(b);
        const you = towardYou();
        // every ~25 s her eyes wander: toward the window side, back up, toward you
        const c = t % 26;
        const wander = seg(c, 9, 11) * (1 - seg(c, 15, 17));
        const glance = seg(c, 19, 20.5) * (1 - seg(c, 23, 24.5));
        const k = Math.max(attention, glance * 0.6);
        p.neck = p.neck.add(V(0, lerp(0.25 * wander, you.yaw * 0.35, k), 0));
        p.head = p.head.add(V(lerp(0.05 * Math.sin(t * 0.21), you.pitch * 0.6, k), lerp(0.35 * wander + 0.05 * Math.sin(t * 0.13), you.yaw * 0.55, k), 0));
        p.eyes = woke ? 1 - seg(t, 0.4, 3.2) : 0;
        kneeUp(p, 0.6 + 0.15 * Math.sin(t * 0.05));
        return p;
    };
    const TIMELINES: Record<BedActivity, Timeline> = { sleep, lie };

    // ---------- placing her ----------
    interface Bend {
        q1: Quaternion;
        q2: Quaternion;
    }
    const turnAbout = (v: Vector3, pivot: Vector3, q: Quaternion): Vector3 => v.subtract(pivot).rotateByQuaternionToRef(q, new Vector3()).add(pivot);
    const unposed = (v: Vector3, b: Bend): Vector3 => turnAbout(turnAbout(v, pivot1, Quaternion.Inverse(b.q1)), pivot2, Quaternion.Inverse(b.q2));
    const wristTurn = (side: "R" | "L", h: HandPose, sol: { arm: Quaternion; elbow: Quaternion }, b: Bend): Quaternion => {
        const given = qPYR(h.wrist);
        const info = hands[side];
        if (!h.aim || h.aim.w < 1e-3 || !info) return given;
        const back = Quaternion.Inverse(b.q1);
        const back2 = Quaternion.Inverse(b.q2);
        const unturn = (v: Vector3): Vector3 => v.rotateByQuaternionToRef(back, new Vector3()).rotateByQuaternionToRef(back2, new Vector3()).normalize();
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
        // her legs lie out straight, a little apart, one knee drawn up a little; on her side both are drawn up
        ctx.move(B.ikL, p.footL);
        ctx.move(B.ikR, p.footR);
        const bend: Bend = { q1: qX(p.upper), q2: qX(p.upper2) };
        ctx.set(B.upper, bend.q1);
        ctx.set(B.upper2, bend.q2);
        ctx.rotate(B.neck, qPYR(p.neck));
        ctx.rotate(B.head, qPYR(p.head));
        for (const side of ["R", "L"] as const) {
            const arm = arms[side];
            const h = p[side];
            if (!arm) continue;
            const sol = reach(arm, unposed(h.at, bend), h.pole);
            ctx.set(arm.arm, sol.arm);
            ctx.set(arm.elbow, sol.elbow);
            ctx.set(wrists[side], wristTurn(side, h, sol, bend));
            for (const f of fingers[side]) {
                const i = FINGERS.indexOf(f.finger);
                const angles = jointAngles(f.finger, h.curl[i]!, f.bones.length, h.profile?.[f.finger]);
                f.bones.forEach((b, j) => ctx.set(b, Quaternion.RotationAxis(f.axis, (angles[j]! * Math.PI) / 180)));
            }
        }
    };

    let current: BedActivity = "lie";
    let time = 0;
    let length = 60;
    let from: BedPose | null = null;
    let fade = 1;
    let pose: BedPose = base(0.5);
    const poser: BedPoser = {
        get activity(): BedActivity {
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
        get attention(): number {
            return attention;
        },
        set attention(v: number) {
            attention = v;
        },
        get viewer(): Vector3 | null {
            return viewer;
        },
        set viewer(v: Vector3 | null) {
            viewer = v;
        },
        get pose(): BedPose {
            return pose;
        },
        hipY: hipRest.y,
        hipAbove: headRest.y * 0.07,
        headFromHip: headMid.y - hipRest.y,
        above(roll: number): number {
            const side = Math.sin(roll) ** 2;
            // rolling over she goes over her shoulder blade, a little higher on the way
            return lerp(headRest.y * 0.07, sideDepth, side) + 0.12 * s * Math.sin(2 * roll) ** 2;
        },
        get pillow(): number {
            return pillow;
        },
        get turns(): Turn[] {
            return turns;
        },
        set turns(v: Turn[]) {
            turns = v;
        },
        set pillow(v: number) {
            pillow = v;
        },
        start(a: BedActivity, seconds: number): void {
            woke = current === "sleep" && a === "lie" && time > 0;
            // falling asleep: her first turn is toward you (the side you are on, as she lies on her back)
            if (a === "sleep") turns = sleepTurns(Math.max(5, seconds), viewer ? (viewer.x > 0 ? "left" : "right") : null);
            from = pose;
            fade = 0;
            current = a;
            time = 0;
            length = Math.max(5, seconds);
        },
        wrapUp(): void {
            time = Math.max(time, length - 1);
        },
        update(dt: number): void {
            time += dt;
            breath += dt;
            fade = Math.min(1, fade + dt / 1.5);
            const next = TIMELINES[current](Math.min(time, length), length);
            pose = from && fade < 1 ? mixPose(from, next, ease(fade)) : next;
            if (fade >= 1) from = null;
        },
        apply
    };
    pose = TIMELINES[current](0, length);
    return poser;
}
