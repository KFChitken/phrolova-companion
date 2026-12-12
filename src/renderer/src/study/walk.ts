// Her walking across a room from one spot to another, with her own walking motion (the one she walks with on the
// desktop, else the home's 走路.vmd): one stride of it looped in place, its steps fitted to her legs (in heels) and
// kept small, her body carried along the way at her pace (the motion runs at that pace, so her feet do not slide),
// turning into each new stretch of the way before she gets to it, and round to the way she faces there when she
// arrives. Then the motion fades out into whatever pose is underneath (stand.ts at her spot).
//
// Room space here is the app's (MMD units, y up); a body's yaw is the rotation Babylon gives her body node (she faces
// her own -Z: rotation.y = t faces (-sin t, -cos t)).
import { Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { MmdAnimation } from "babylon-mmd/esm/Loader/Animation/mmdAnimation";
import type { IMmdRuntimeBone } from "babylon-mmd/esm/Runtime/IMmdRuntimeBone";

import { keepInPlace, pinFollowers, rootWander, WANDER_LIMIT } from "../../../shared/idle";
import { fitStride, sampleAt, walkCycle, type WalkTrack } from "../../../shared/walk";
import type { PoseContext } from "../behavior";
import { lastFrame, walkSpeed } from "../home/clipInfo";
import type { Stage } from "../stage";
import { legRests, restOf, withStride } from "../walkFit";

/** A motion's pose at one frame: each keyed bone's rotation, and the movable ones' offsets (linear between keys) */
export interface ClipPose {
    rot: Map<string, Quaternion>;
    move: Map<string, Vector3>;
}

/** Each animation's tracks as the curve-following sampler takes them (shared/walk.ts sampleAt) */
const sampled = new WeakMap<MmdAnimation, { turns: WalkTrack[]; moves: WalkTrack[] }>();

/** A motion's pose at one frame, following its curves as babylon-mmd plays them */
export function clipPose(anim: MmdAnimation, frame: number): ClipPose {
    let tracks = sampled.get(anim);
    if (!tracks) {
        tracks = {
            turns: anim.boneTracks
                .filter((t) => t.frameNumbers.length)
                .map((t) => ({ name: t.name, frameNumbers: t.frameNumbers, positions: new Float32Array(t.frameNumbers.length * 3), rotations: t.rotations, rotationInterpolations: t.rotationInterpolations })),
            moves: anim.movableBoneTracks
                .filter((t) => t.frameNumbers.length)
                .map((t) => ({
                    name: t.name,
                    frameNumbers: t.frameNumbers,
                    positions: t.positions,
                    positionInterpolations: t.positionInterpolations,
                    rotations: t.rotations,
                    rotationInterpolations: t.rotationInterpolations
                }))
        };
        sampled.set(anim, tracks);
    }
    const rot = new Map<string, Quaternion>();
    const move = new Map<string, Vector3>();
    for (const t of tracks.turns) {
        const q = sampleAt(t, frame).q;
        rot.set(t.name, new Quaternion(q[0], q[1], q[2], q[3]));
    }
    for (const t of tracks.moves) {
        const { p, q } = sampleAt(t, frame);
        rot.set(t.name, new Quaternion(q[0], q[1], q[2], q[3]));
        move.set(t.name, new Vector3(p[0], p[1], p[2]));
    }
    return { rot, move };
}

/** A walking motion made ready for walking in a room: kept in place, one stride of it to loop, its pace */
export interface WalkMotion {
    anim: MmdAnimation;
    /** The frames to loop (a stride cycle of a walk that walks off; all of a walk in place) */
    from: number;
    to: number;
    /** How fast its feet go back along the floor as fitted (units a second at 30 frames); null: it can't tell */
    unitsPerSec: number | null;
    /** What was done to it, for the log */
    note: string;
}

/** Her steps at most this share of the motion's own: small steps (Breeze, 2026-12-11: 「走的慢些步子小些」) */
export const STEP = 0.8;

/**
 * A walking motion ready for her to walk with: a walk that walks off across the floor is kept in place and one steady
 * stride of it looped; her steps fitted to her legs (in heels her back foot would hang off the floor pushing off) and
 * at most STEP of the motion's own
 */
export function prepareWalk(stage: Stage, raw: MmdAnimation): WalkMotion {
    const bones = stage.model!.runtimeBones;
    const head = bones.find((b) => b.name === "頭" || b.name === "头");
    const body = head ? restOf(head).y * 1.13 : 18;
    const notes: string[] = [];
    const walksOff = rootWander(raw.movableBoneTracks) > WANDER_LIMIT * body;
    const cycle = walksOff ? walkCycle(raw.movableBoneTracks) : null;
    // its pace as made, before it is kept in place
    const made = cycle ? cycle.unitsPerSec : walkSpeed(raw);
    if (walksOff) {
        const keyed = new Set(raw.movableBoneTracks.map((t) => t.name));
        keepInPlace(raw.movableBoneTracks, pinFollowers(bones.map((b) => ({ name: b.name, parent: b.parentBone?.name ?? null })), keyed));
        notes.push(cycle ? `往前走的动作，取第 ${cycle.from}–${cycle.to} 帧原地循环` : "往前走的动作，改成原地");
    }
    // (a walk made for her keys how her knees bend: the desktop plays it as made; here its steps are still shortened)
    const legs = legRests(bones);
    const kneesKeyed = legs.every((l) => [...raw.boneTracks, ...raw.movableBoneTracks].some((t) => t.name === `${l.side}ひざ` && t.frameNumbers.length > 1));
    const stride = fitStride(raw.movableBoneTracks, legs, cycle, { cap: STEP, kneesKeyed });
    const anim = stride ? withStride(raw, stride) : raw;
    if (stride) notes.push(`步子 ${stride.scale.toFixed(2)} 倍，脚最远够到腿长的 ${stride.before.toFixed(3)} → ${stride.after.toFixed(3)}${stride.drop > 0 ? `，臀部低 ${stride.drop.toFixed(2)}` : ""}`);
    const unitsPerSec = made ? made * (stride?.scale ?? 1) : null;
    return { anim, from: cycle?.from ?? 0, to: cycle?.to ?? Math.max(1, lastFrame(anim)), unitsPerSec, note: notes.join("；") };
}

/** The yaw that faces a direction on the floor */
export const yawToward = (dx: number, dz: number): number => Math.atan2(-dx, -dz);
/** The shortest turn from yaw a to yaw b (radians, -π..π) */
export const turnBetween = (a: number, b: number): number => {
    let d = (b - a) % (2 * Math.PI);
    if (d > Math.PI) d -= 2 * Math.PI;
    if (d < -Math.PI) d += 2 * Math.PI;
    return d;
};

/** A way along the floor: its points, how far each is along it, and its length */
export interface Way {
    points: Vector3[];
    at: number[];
    length: number;
}

export function wayOf(points: Vector3[]): Way {
    const pts = points.filter((p, i) => i === 0 || Vector3.Distance(p, points[i - 1]!) > 1e-3);
    const at = [0];
    for (let i = 1; i < pts.length; i++) at.push(at[i - 1]! + Vector3.Distance(pts[i]!, pts[i - 1]!));
    return { points: pts, at, length: at[at.length - 1] ?? 0 };
}

/** The point `d` along a way (its ends beyond them) */
export function pointAlong(w: Way, d: number): Vector3 {
    const n = w.points.length;
    if (n === 0) return Vector3.Zero();
    if (d <= 0 || n === 1) return w.points[0]!.clone();
    if (d >= w.length) return w.points[n - 1]!.clone();
    let i = 1;
    while (i < n - 1 && w.at[i]! < d) i++;
    const a = w.at[i - 1]!;
    const f = (d - a) / Math.max(1e-6, w.at[i]! - a);
    return Vector3.Lerp(w.points[i - 1]!, w.points[i]!, f);
}

export interface Walker {
    /** On her way (or turning round and settling once there) */
    readonly walking: boolean;
    /** How much of her walking motion shows (1 on the way, down to 0 as she settles at the end) */
    readonly weight: number;
    /** Where her body is and which way it faces */
    readonly position: Vector3;
    readonly yaw: number;
    /** How far there is still to go (units) */
    readonly left: number;
    /** Sets off along `points` (room space, on the floor) from facing `fromYaw`, to face `toYaw` at the end */
    start(points: Vector3[], fromYaw: number, toYaw: number): void;
    update(dt: number): void;
    /** Her walking pose over whatever is underneath (call after it, in the pose layer) */
    apply(ctx: PoseContext): void;
    /** Stops at once (no settling) */
    stop(): void;
}

/** Her pace when she sets off, as a share of her full pace, and how long she takes to reach it (s) */
const START = 0.4;
const RAMP = 0.4;

/** How much of her full pace's going `dt` seconds is worth from `t0` seconds after she set off (she starts off gently) */
export function paced(t0: number, dt: number): number {
    const at = (t: number) => (t >= RAMP ? t - (RAMP * (1 - START)) / 2 : START * t + ((1 - START) * t * t) / (2 * RAMP));
    return at(t0 + dt) - at(t0);
}

/** Her pace (m/s): of the motion's own as fitted, a little slower, and kept between these (an unhurried stroll) */
export const PACE = { of: 0.85, min: 0.45, max: 0.65 };

/**
 * A walker using a walking motion (prepareWalk's, or a motion as it is). `units` is MMD units per metre of the room
 * (12.5); she strolls, a little slower than the motion's own pace (PACE). Faced well away from the way, she first turns
 * round on the spot (a turn at a walk flings her hair and skirt out), and she sets off gently, at full pace after
 * `RAMP` seconds.
 */
export function createWalker(stage: Stage, motion: MmdAnimation | WalkMotion, units: number): Walker {
    const walk: WalkMotion = "anim" in motion ? motion : { anim: motion, from: 0, to: Math.max(1, lastFrame(motion)), unitsPerSec: walkSpeed(motion), note: "" };
    const { anim, from } = walk;
    const bones = new Map<string, IMmdRuntimeBone>(stage.model!.runtimeBones.map((b) => [b.name, b]));
    /** The stride's length in frames (looped from `from`) */
    const frames = Math.max(1, walk.to - from);
    const clipSpeed = walk.unitsPerSec ?? 0.7 * units;
    const speed = Math.max(PACE.min * units, Math.min(PACE.max * units, clipSpeed * PACE.of));
    /** How many of the motion's frames go by per second at her pace */
    const rate = 30 * (speed / clipSpeed);
    /** How far ahead she looks to turn into the way (units): she turns before a corner, not at it */
    const AHEAD = 0.45 * units;
    /** The last bit of the way, over which she turns round to face where she is going to face */
    const LAST = 0.5 * units;
    const SETTLE = 0.45;
    // a stride cut out of one going forward does not quite end where it began (her hips and feet a few centimetres
    // on): that much taken off bit by bit through the loop, so it goes round without a jump
    const centre = (f: number): Vector3 => {
        const m = clipPose(anim, f).move;
        return m.get("センター") ?? m.get("center") ?? Vector3.Zero();
    };
    const c0 = centre(from);
    const c1 = centre(walk.to);
    const drift = new Vector3(c1.x - c0.x, 0, c1.z - c0.z);

    let way: Way = wayOf([]);
    let travelled = 0;
    /** Seconds since she set off (after any turn on the spot) */
    let since = 0;
    /** Turning round on the spot before setting off */
    let turning = false;
    let spin = 0; // how fast she is turning round on the spot (rad/s): she eases into a turn and out of it
    // up to 2 rad/s, gathering speed at 4 rad/s² and slowing down to stop on the way she wants: a sudden spin
    // throws her hair and skirt out
    const turnStep = (left: number, dt: number): number => {
        spin = Math.min(spin + 4 * dt, 2, Math.sqrt(2 * 4 * left));
        return spin * dt;
    };
    let endYaw = 0;
    let yaw = 0;
    let phase = 0;
    let walking = false;
    let settling = -1;
    let weight = 0;
    const position = Vector3.Zero();

    const walker: Walker = {
        get walking() {
            return walking;
        },
        get weight() {
            return weight;
        },
        get position() {
            return position;
        },
        get yaw() {
            return yaw;
        },
        get left() {
            return Math.max(0, way.length - travelled);
        },
        start(points, fromYaw, toYaw) {
            way = wayOf(points);
            travelled = 0;
            endYaw = toYaw;
            yaw = fromYaw;
            phase = 0;
            settling = -1;
            walking = true;
            weight = 1;
            since = 0;
            spin = 0;
            position.copyFrom(pointAlong(way, 0));
            const ahead = pointAlong(way, AHEAD).subtract(position);
            turning = ahead.lengthSquared() > 1e-6 && Math.abs(turnBetween(fromYaw, yawToward(ahead.x, ahead.z))) > 1.0;
        },
        update(dt) {
            if (!walking) return;
            if (turning) {
                // stepping round to face the way, then off
                const ahead = pointAlong(way, AHEAD).subtract(position);
                const d = turnBetween(yaw, yawToward(ahead.x, ahead.z));
                yaw += Math.sign(d) * Math.min(Math.abs(d), turnStep(Math.abs(d), dt));
                phase = (phase + dt * rate * 0.5) % frames;
                if (Math.abs(d) < 0.3) {
                    turning = false;
                    spin = 0;
                }
            } else if (settling < 0) {
                const go = paced(since, dt);
                since += dt;
                travelled = Math.min(way.length, travelled + speed * go);
                position.copyFrom(pointAlong(way, travelled));
                const left = way.length - travelled;
                // the way ahead, then round to her end yaw over the last bit
                const ahead = pointAlong(way, travelled + AHEAD).subtract(position);
                let want = ahead.lengthSquared() > 1e-6 ? yawToward(ahead.x, ahead.z) : yaw;
                if (left < LAST) want += turnBetween(want, endYaw) * (1 - left / LAST);
                const d = turnBetween(yaw, want);
                yaw += Math.sign(d) * Math.min(Math.abs(d), 3 * dt);
                phase = (phase + go * rate) % frames;
                // there: a turn on the spot (stepping round) until she faces the right way, then settle
                if (left <= 1e-3) {
                    const rest = turnBetween(yaw, endYaw);
                    if (Math.abs(rest) < 0.03) settling = 0;
                    else yaw += Math.sign(rest) * Math.min(Math.abs(rest), turnStep(Math.abs(rest), dt));
                }
            } else {
                settling += dt;
                // the motion runs on (slower) while it fades, so her feet come to rest rather than freeze mid-step
                phase = (phase + dt * rate * 0.5) % frames;
                weight = Math.max(0, 1 - settling / SETTLE);
                weight = weight * weight * (3 - 2 * weight);
                if (settling >= SETTLE) {
                    walking = false;
                    weight = 0;
                    yaw = endYaw;
                }
            }
        },
        apply(ctx) {
            if (weight <= 1e-3) return;
            const pose = clipPose(anim, from + phase);
            for (const [name, q] of pose.rot) {
                const b = bones.get(name);
                if (b) ctx.set(b, q, weight);
            }
            const undrift = drift.scale(-phase / frames);
            for (const [name, p] of pose.move) {
                const b = bones.get(name);
                if (b) ctx.move(b, p.add(undrift).scale(weight));
            }
        },
        stop() {
            walking = false;
            turning = false;
            settling = -1;
            weight = 0;
        }
    };
    return walker;
}
