// Conducting, made in code: nobody has published a conducting motion that fits her, so she gets one built from her
// own skeleton. A slow waltz (3/4, about 66 beats a minute): both hands rise to the ready position, a breath, the
// upbeat, then the right hand beats the three-pattern (down, out, up) with a small flick of the wrist on each beat,
// the left hand comes in palm up as the music swells and settles again, and at the end a cut-off, a held moment and a
// small bow of the head before her arms come down. The arms reach their targets by two-bone IK, so the same motion
// fits any model with the standard arm bones; whatever bones a model lacks are simply left out.
import { Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { MmdAnimation } from "babylon-mmd/esm/Loader/Animation/mmdAnimation";
import { MmdBoneAnimationTrack, MmdCameraAnimationTrack, MmdPropertyAnimationTrack } from "babylon-mmd/esm/Loader/Animation/mmdAnimationTrack";
import type { IMmdRuntimeBone } from "babylon-mmd/esm/Runtime/IMmdRuntimeBone";

import type { ArmPose } from "../../shared/config";
import { armRotations } from "./armPose";
import type { Stage } from "./stage";

const FPS = 30;
/** A key every this many frames (straight lines between them) */
const STEP = 2;
const BEAT = 60 / 66;
const BAR = BEAT * 3;
/** She faces -Z */
const FORWARD = new Vector3(0, 0, -1);
const LINEAR = [20, 107, 20, 107];

const clamp = (v: number, a: number, b: number): number => Math.min(b, Math.max(a, v));
const smooth = (t: number): number => {
    const k = clamp(t, 0, 1);
    return k * k * (3 - 2 * k);
};
/** 0 before `a`, rising to 1 at `b`, staying 1 until `c`, falling to 0 at `d` */
const window4 = (t: number, a: number, b: number, c: number, d: number): number => (t < b ? smooth((t - a) / (b - a)) : t < c ? 1 : 1 - smooth((t - c) / (d - c)));

export function restPos(bone: IMmdRuntimeBone): Vector3 {
    return bone.linkedBone.getAbsoluteInverseBindMatrix().clone().invert().getTranslation();
}

/** The rotation that takes direction `from` to `to` and, around it, the plane normal `n0` to `n1` */
function frameRotation(from: Vector3, to: Vector3, n0: Vector3, n1: Vector3): Quaternion {
    const q1 = new Quaternion();
    Quaternion.FromUnitVectorsToRef(from, to, q1);
    const turned = n0.rotateByQuaternionToRef(q1, new Vector3());
    const angle = Math.atan2(Vector3.Dot(Vector3.Cross(turned, n1), to), Vector3.Dot(turned, n1));
    return Quaternion.RotationAxis(to, angle).multiply(q1);
}

export interface Arm {
    side: 1 | -1;
    arm: IMmdRuntimeBone;
    elbow: IMmdRuntimeBone;
    wrist: IMmdRuntimeBone | null;
    twist: IMmdRuntimeBone | null;
    S: Vector3;
    a: number;
    b: number;
    /** Rest directions: upper arm, forearm; the axis the elbow bends around */
    x0: Vector3;
    f0: Vector3;
    n0: Vector3;
}

export function findArm(bones: readonly IMmdRuntimeBone[], side: "左" | "右"): Arm | null {
    const get = (...names: string[]): IMmdRuntimeBone | null => {
        for (const n of names) {
            const b = bones.find((x) => x.name === side + n);
            if (b) return b;
        }
        return null;
    };
    const arm = get("腕");
    const elbow = get("ひじ", "肘");
    const wrist = get("手首", "手腕");
    if (!arm || !elbow) return null;
    const S = restPos(arm);
    const E = restPos(elbow);
    const W = wrist ? restPos(wrist) : E.add(E.subtract(S));
    const x0 = E.subtract(S).normalize();
    const f0 = W.subtract(E).normalize();
    return {
        side: side === "左" ? 1 : -1,
        arm,
        elbow,
        wrist,
        twist: get("手捩"),
        S,
        a: Vector3.Distance(S, E),
        b: Vector3.Distance(E, W),
        x0,
        f0,
        n0: Vector3.Cross(x0, FORWARD).normalize()
    };
}

/** Upper arm and elbow rotations that put the wrist at `target` (her own space), the elbow out toward `pole` */
export function reach(arm: Arm, target: Vector3, pole: Vector3): { arm: Quaternion; elbow: Quaternion } {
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

/** Points of the three-pattern for the right hand: o = outward, u = up, f = forward (shares of the arm's length) */
const PATTERN: { at: number; o: number; u: number; f: number; ictus?: boolean }[] = [
    { at: 0, o: 0.0, u: -0.2, f: 0.03, ictus: true },
    { at: 0.4, o: -0.05, u: -0.06, f: 0 },
    { at: 1.0, o: 0.26, u: -0.14, f: -0.03, ictus: true },
    { at: 1.4, o: 0.32, u: 0.02, f: -0.04 },
    { at: 2.0, o: 0.2, u: -0.05, f: 0, ictus: true },
    { at: 2.65, o: 0.04, u: 0.22, f: 0.03 }
];

/** Where the right hand is in the pattern at `beat` beats into a bar (smooth through the points, quick into each beat) */
function patternAt(beat: number): { o: number; u: number; f: number } {
    const n = PATTERN.length;
    const b = ((beat % 3) + 3) % 3;
    let i = n - 1;
    for (let k = 0; k < n; k++) if (PATTERN[k]!.at <= b) i = k;
    const p = (k: number): { at: number; o: number; u: number; f: number; ictus?: boolean } => {
        const m = ((k % n) + n) % n;
        const wrap = Math.floor(k / n) * 3;
        return { ...PATTERN[m]!, at: PATTERN[m]!.at + wrap };
    };
    const p0 = p(i - 1);
    const p1 = p(i);
    const p2 = p(i + 1);
    const p3 = p(i + 2);
    const span = p2.at - p1.at;
    const s = (b - p1.at) / span;
    // tangents from the neighbours; small at a beat, so the hand slows into it and snaps away
    const tangent = (a: typeof p0, c: typeof p0, mid: typeof p0, key: "o" | "u" | "f"): number => ((c[key] - a[key]) / (c.at - a.at)) * (mid.ictus ? 0.45 : 1);
    const out = { o: 0, u: 0, f: 0 };
    const h00 = 2 * s ** 3 - 3 * s ** 2 + 1;
    const h10 = s ** 3 - 2 * s ** 2 + s;
    const h01 = -2 * s ** 3 + 3 * s ** 2;
    const h11 = s ** 3 - s ** 2;
    for (const key of ["o", "u", "f"] as const) {
        out[key] = h00 * p1[key] + h10 * span * tangent(p0, p2, p1, key) + h01 * p2[key] + h11 * span * tangent(p1, p3, p2, key);
    }
    return out;
}

export interface ConductOptions {
    /** Bars of the pattern: 6 for the whole piece, 1 for 「抬手指挥」 in a reply */
    bars: number;
    /** The left hand joins (the whole piece) */
    leftHand: boolean;
}

/** The conducting motion for this model, or null when it has no arm bones */
export function makeConducting(stage: Stage, armPose: ArmPose, name: string, opts: ConductOptions): MmdAnimation | null {
    const bones = stage.model?.runtimeBones ?? [];
    const right = findArm(bones, "右");
    const left = findArm(bones, "左");
    if (!right || !left) return null;
    const bone = (...names: string[]): IMmdRuntimeBone | null => {
        for (const n of names) {
            const b = bones.find((x) => x.name === n);
            if (b) return b;
        }
        return null;
    };
    const upper = bone("上半身");
    const upper2 = bone("上半身2", "上半身２");
    const neck = bone("首");
    const head = bone("頭", "头");

    // her arms at rest (as the arm pose puts them), and her left fingers relaxed open for the raised hand
    const rest = new Map(armRotations(stage, armPose).map((r) => [r.name, r.rotation]));
    const open = new Map(armRotations(stage, { ...armPose, fingers: Math.min(armPose.fingers, 6) }).map((r) => [r.name, r.rotation]));
    const leftFingers = [...rest.keys()].filter((n) => /^左(人指|中指|薬指|小指)/.test(n));
    const restOf = (b: IMmdRuntimeBone | null): Quaternion => (b && rest.get(b.name)?.clone()) || Quaternion.Identity();

    const L = right.a + right.b;
    // the middle of the beating field: in front of her chest on the right, a little inward
    const centerR = right.S.add(new Vector3(0.12 * L, -0.2 * L, -0.45 * L));
    const centerL = left.S.add(new Vector3(-0.12 * L, -0.2 * L, -0.45 * L));
    const handR = (o: number, u: number, f: number, size = 1): Vector3 => centerR.add(new Vector3(-o * L * size, u * L * size, -f * L * size));
    const handL = (o: number, u: number, f: number, size = 1): Vector3 => centerL.add(new Vector3(o * L * size, u * L * size, -f * L * size));
    // elbows down and a little out, not winged back
    const poleR = new Vector3(-0.6, -1, 0.1).normalize();
    const poleL = new Vector3(0.6, -1, 0.1).normalize();

    // ---- the timeline (seconds) ----
    const raiseEnd = 1.2;
    const breathEnd = 1.6;
    const prepStart = breathEnd;
    const first = prepStart + BEAT; // the first downbeat
    const last = first + opts.bars * BAR; // the final downbeat (the cut-off)
    const holdEnd = last + (opts.bars > 1 ? 1.0 : 0.5);
    const lowerEnd = holdEnd + 1.5;
    const total = lowerEnd + 0.6;
    const ready = { o: 0.03, u: 0.14, f: 0.02 };

    /** How big the pattern is in each bar: gentle, growing, the swell, then quieter */
    const dynamics = (bar: number): number => {
        if (opts.bars <= 2) return 0.9;
        const shape = [0.8, 0.85, 1.0, 1.08, 1.15, 0.75, 0.7, 0.7];
        return shape[clamp(Math.floor(bar), 0, shape.length - 1)]!;
    };

    /** The right wrist's target and how far the arm is raised (0 = at rest) at time t */
    const rightAt = (t: number): { target: Vector3; w: number; flick: number } => {
        const w = window4(t, 0, raiseEnd, holdEnd, lowerEnd);
        if (t < prepStart) {
            // rising to ready, a breath
            const lift = smooth((t - breathEnd + 0.4) / 0.4) * 0.03;
            return { target: handR(ready.o, ready.u + lift, ready.f), w, flick: 0 };
        }
        if (t < first) {
            // the upbeat: up a little more, then down into the first beat
            const k = (t - prepStart) / BEAT;
            const up = Math.sin(Math.min(1, k / 0.55) * Math.PI * 0.5);
            const from = { o: ready.o, u: ready.u + 0.03 + 0.08 * up, f: ready.f };
            const into = smooth((k - 0.55) / 0.45);
            const p0 = PATTERN[0]!;
            const size = dynamics(0);
            return {
                target: handR(from.o + (p0.o * size - from.o) * into, from.u + (p0.u * size - from.u) * into ** 1.6, from.f + (p0.f - from.f) * into),
                w,
                flick: 0
            };
        }
        if (t < last) {
            const beats = (t - first) / BEAT;
            const bar = beats / 3;
            const size = dynamics(bar);
            const p = patternAt(beats);
            // the flick: just after each beat the wrist snaps and recovers
            const sinceBeat = beats - Math.floor(beats);
            const flick = Math.exp(-sinceBeat * 9) * 1 - Math.exp(-sinceBeat * 30) * 0.6;
            // the last beat of the last bar rises higher for the cut-off
            const lastBar = bar >= opts.bars - 1;
            const extra = lastBar ? smooth((beats - (opts.bars - 1) * 3 - 2) / 0.8) * 0.08 : 0;
            return { target: handR(p.o * size, p.u * size + extra, p.f, 1), w, flick: flick * size };
        }
        // the cut-off: a small closing curl after the final beat, then held still
        const k = smooth((t - last) / 0.45);
        const p = PATTERN[0]!;
        const end = { o: p.o + 0.05 * Math.sin(k * Math.PI), u: p.u * 0.8 + 0.1 * Math.sin(k * Math.PI) + 0.06 * k, f: p.f + 0.02 };
        return { target: handR(end.o, end.u, end.f, 0.95), w, flick: t - last < 0.3 ? Math.exp(-(t - last) * 9) : 0 };
    };

    /** The left hand: helps with the start, joins palm up as the music swells, and for the final chord */
    const leftAt = (t: number): { target: Vector3; w: number; palm: number } => {
        if (!opts.leftHand) return { target: handL(0, 0, 0), w: 0, palm: 0 };
        const start = window4(t, 0, raiseEnd, first + 0.3, first + BAR * 0.9);
        const swell = opts.bars >= 5 ? window4(t, first + BAR * 2, first + BAR * 3, first + BAR * 4.6, first + BAR * 5.4) : 0;
        const finish = window4(t, last - BEAT * 1.6, last - BEAT * 0.4, holdEnd, lowerEnd);
        const w = Math.max(start, swell, finish);
        // the swell: rises slowly from the waist to shoulder height, floating a little
        const rise = smooth((t - (first + BAR * 2)) / (BAR * 2.4));
        const float = Math.sin((t - first) * 1.3) * 0.02;
        const swellAt = handL(0.18, -0.1 + 0.32 * rise + float, 0.05);
        const startAt = handL(ready.o, ready.u, ready.f);
        const finishAt = handL(0.02, -0.12 + 0.12 * smooth((t - last) / 0.45), 0.04);
        const total = start + swell + finish || 1;
        const target = startAt
            .scale(start / total)
            .add(swellAt.scale(swell / total))
            .add(finishAt.scale(finish / total));
        return { target, w, palm: swell / Math.max(w, 1e-3) };
    };

    // ---- bake the keys ----
    const frames = Math.ceil(total * FPS);
    const times: number[] = [];
    for (let f = 0; f <= frames; f += STEP) times.push(f);
    const tracks = new Map<string, Quaternion[]>();
    const put = (b: IMmdRuntimeBone | null, q: Quaternion): void => {
        if (!b) return;
        let list = tracks.get(b.name);
        if (!list) tracks.set(b.name, (list = []));
        list.push(q);
    };
    const restArmR = restOf(right.arm);
    const restElbowR = restOf(right.elbow);
    const restArmL = restOf(left.arm);
    const restElbowL = restOf(left.elbow);
    const twistAxisL = left.f0;
    // the right hand's flick bends the wrist around the hand's own sideways axis
    const flickAxisR = Vector3.Cross(right.f0, new Vector3(0, -1, 0)).normalize();

    for (const frame of times) {
        const t = frame / FPS;
        const r = rightAt(t);
        const l = leftAt(t);
        const solvedR = reach(right, r.target, poleR);
        const solvedL = reach(left, l.target, poleL);
        put(right.arm, Quaternion.Slerp(restArmR, solvedR.arm, r.w));
        put(right.elbow, Quaternion.Slerp(restElbowR, solvedR.elbow, r.w));
        put(right.wrist, restOf(right.wrist).multiply(Quaternion.RotationAxis(flickAxisR, (-0.1 + 0.28 * r.flick) * r.w)));
        put(left.arm, Quaternion.Slerp(restArmL, solvedL.arm, l.w));
        put(left.elbow, Quaternion.Slerp(restElbowL, solvedL.elbow, l.w));
        // palm up: turn the forearm (its twist bone, else the wrist)
        const turn = Quaternion.RotationAxis(twistAxisL, 1.9 * l.palm * l.w);
        if (left.twist) put(left.twist, turn);
        put(left.wrist, left.twist ? restOf(left.wrist) : restOf(left.wrist).multiply(turn));
        for (const n of leftFingers) put(bone(n), Quaternion.Slerp(rest.get(n)!, open.get(n) ?? rest.get(n)!, l.w));

        // body: a breath before the start, a lean into each first beat, turning a little toward each section,
        // a small bow of the head at the end
        const breath = window4(t, raiseEnd - 0.3, breathEnd, breathEnd + 0.2, first);
        let lean = 0;
        let yaw = 0;
        let nod = 0;
        if (t >= first && t < last) {
            const beats = (t - first) / BEAT;
            const since = beats % 3;
            lean = Math.exp(-since * 2.2) * 0.03 * dynamics(beats / 3);
            nod = Math.exp(-since * 3) * 0.05;
            yaw = Math.sin(((t - first) / (BAR * 2)) * Math.PI) * 0.05;
        }
        const swellLook = opts.leftHand && opts.bars >= 5 ? window4(t, first + BAR * 2.2, first + BAR * 3, first + BAR * 4.4, first + BAR * 5.2) : 0;
        const bow = window4(t, holdEnd - 0.2, holdEnd + 0.5, holdEnd + 0.9, total);
        put(upper, Quaternion.RotationYawPitchRoll(yaw * 0.6, 0.025 * breath - lean - 0.05 * bow, 0));
        put(upper2, Quaternion.RotationYawPitchRoll(yaw * 0.4, 0.015 * breath - lean * 0.5, 0));
        put(neck, Quaternion.RotationYawPitchRoll(-swellLook * 0.08, 0.02 * breath - nod * 0.3 - 0.06 * bow, 0));
        // her head: up with the breath, a dip on each first beat, toward the raised left hand in the swell
        put(head, Quaternion.RotationYawPitchRoll(-swellLook * 0.14, 0.04 * breath - nod * 0.7 + swellLook * 0.05 - 0.12 * bow, -swellLook * 0.05));
    }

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
