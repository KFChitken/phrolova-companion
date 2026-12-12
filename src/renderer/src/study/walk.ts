// Her walking across a room from one spot to another, with her own walk (roomWalk.ts: made for her body with a room's
// small steps; else the walking motion she walks with on the desktop, else the home's 走路.vmd, its steps kept small):
// one stride of it looped in place, its steps fitted to her legs (in heels), her body going the way she faces at her
// pace (the motion runs at that pace, so her feet keep up with her), steering along the way and coming into her spot
// facing the way she faces there; a foot on the floor is held where it was put down while she turns over it, and one
// coming down is eased onto the floor rather than glided in. Then the motion fades out into whatever pose is
// underneath (stand.ts at her spot), the foot she stands on kept where it is and, if that is well off where she
// stands, stepped there after.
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
 * at most `cap` of the motion's own (STEP; her own walk made for a room, roomWalk.ts, already has a room's steps: 1)
 */
export function prepareWalk(stage: Stage, raw: MmdAnimation, opts: { cap?: number } = {}): WalkMotion {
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
    const stride = fitStride(raw.movableBoneTracks, legs, cycle, { cap: opts.cap ?? STEP, kneesKeyed });
    const anim = stride ? withStride(raw, stride) : raw;
    if (stride) notes.push(`步子 ${stride.scale.toFixed(2)} 倍，脚最远够到腿长的 ${stride.before.toFixed(3)} → ${stride.after.toFixed(3)}${stride.drop > 0 ? `，臀部低 ${stride.drop.toFixed(2)}` : ""}`);
    const unitsPerSec = made ? made * (stride?.scale ?? 1) : null;
    return { anim, from: cycle?.from ?? 0, to: cycle?.to ?? Math.max(1, lastFrame(anim)), unitsPerSec, note: notes.join("；") };
}

/** The yaw that faces a direction on the floor */
export const yawToward = (dx: number, dz: number): number => Math.atan2(-dx, -dz);
/** A vector on the floor turned as yaw `t` turns her body (Babylon's: x' = x cos t + z sin t, z' = z cos t - x sin t) */
export const spun = (x: number, z: number, t: number): [number, number] => [x * Math.cos(t) + z * Math.sin(t), z * Math.cos(t) - x * Math.sin(t)];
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
 * (12.5); she strolls, a little slower than the motion's own pace (PACE), always the way she faces: she steers along
 * her way (taking its corners a little round and slowing for a sharp one, as anyone does) and comes into her spot
 * facing the way she will face there. A foot on the floor stays where it was put down while her body turns over it
 * (its IK held there in the room, let go of as it lifts). Faced well away from the way, she first turns round on the
 * spot (a turn at a walk flings her hair and skirt out), as she does at the end if she gets there facing another way,
 * and she sets off gently, at full pace after `RAMP` seconds.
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
    /** How far along her way she looks to steer (units): she turns before a corner, not at it */
    const AHEAD = 0.3 * units;
    /** How far before her spot she is to be facing the way she faces there (units): she comes into it that way */
    const LEAD = 0.3 * units;
    /** How fast she turns at a walk (rad/s) */
    const TURN = 2;
    const SETTLE = 0.45;
    /** A foot she stood on, still well off where she stands (units): it is stepped there once the walk has faded */
    const NEAR = 0.03 * units;
    /** That last step: how long it takes (s) and how high the foot comes up (units) */
    const STEP_TIME = 0.3;
    const STEP_UP = 0.04 * units;
    /** How far a foot on the floor is held from where the motion has it (units): past that it is let slide */
    const HOLD = 0.25 * units;
    /** How quickly a lifted foot goes back to where the motion has it (s) */
    const LET_GO = 0.1;
    // a stride cut out of one going forward does not quite end where it began (her hips and feet a few centimetres
    // on): that much taken off bit by bit through the loop, so it goes round without a jump
    const centre = (f: number): Vector3 => {
        const m = clipPose(anim, f).move;
        return m.get("センター") ?? m.get("center") ?? Vector3.Zero();
    };
    const c0 = centre(from);
    const c1 = centre(walk.to);
    const drift = new Vector3(c1.x - c0.x, 0, c1.z - c0.z);
    /** The motion's pose where it is now (worked out once a frame, for her feet and for her pose) */
    let posed: { at: number; pose: ClipPose } | null = null;
    const poseAt = (f: number): ClipPose => {
        if (posed?.at !== f) posed = { at: f, pose: clipPose(anim, f) };
        return posed.pose;
    };
    // her feet (their IK) where the motion puts them, from where they rest
    const FEET = ["左足ＩＫ", "右足ＩＫ"] as const;
    const rests = FEET.map((name) => {
        const b = bones.get(name);
        if (!b || !anim.movableBoneTracks.some((t) => t.name === name && t.frameNumbers.length)) return null;
        try {
            return restOf(b);
        } catch {
            return Vector3.Zero(); // (a bone without its bind pose: where the motion puts it)
        }
    });
    /** From each ankle (its IK) to the ball of the foot (its toe IK, or toe): the point a foot on the floor is held by */
    const toes = FEET.map((name, i) => {
        const side = name[0]!;
        const toe = bones.get(`${side}つま先ＩＫ`) ?? bones.get(`${side}つま先`);
        if (!rests[i] || !toe) return Vector3.Zero();
        try {
            return restOf(toe).subtract(rests[i]!);
        } catch {
            return Vector3.Zero();
        }
    });
    /** Through the loop (64 steps of it), when each foot is on the floor: going back under her as she goes on */
    const onFloor = FEET.map((name, i) => {
        if (!rests[i]) return null;
        const zAt = (k: number) => clipPose(anim, from + ((((k % 64) + 64) % 64) / 64) * frames).move.get(name)?.z ?? 0;
        return Array.from({ length: 64 }, (_, k) => zAt(k + 1) - zAt(k - 1) > 1e-4);
    });
    const down = (i: number): boolean => !!onFloor[i]?.[Math.floor((phase / frames) * 64) % 64];
    /** Through the loop, when each foot is coming down at the end of its step (nearer the next time on the floor) */
    const comingDown = onFloor.map((floor) =>
        floor?.map((d, k) => {
            if (d || floor.every((x) => !x)) return false;
            let on = 1;
            while (!floor[(k + on) % 64]) on++;
            let off = 1;
            while (!floor[(k - off + 64) % 64]) off++;
            return on < off;
        }) ?? null
    );
    /** How low a foot coming down is to be (its IK over where it rests, units) for her to start putting it down */
    const LAND = 0.02 * units;
    /**
     * How far a foot coming down is already put down (0 to 1): the motion brings it in low over the floor still
     * going on, so its last couple of centimetres down it is let go on less and less, and it comes to rest without
     * gliding in over the floor
     */
    const landing = (i: number): number => {
        if (!comingDown[i]?.[Math.floor((phase / frames) * 64) % 64]) return 0;
        const y = poseAt(from + phase).move.get(FEET[i]!)?.y ?? LAND;
        return Math.max(0, Math.min(1, 1 - y / LAND));
    };
    /**
     * Where in the loop each foot is halfway through its step, in the air beside the other (frames from `from`): she
     * arrives at one of these, so as the walk fades the lifted foot comes down beside the one she stands on
     */
    const midSteps = onFloor.flatMap((floor) => {
        if (!floor || floor.every(Boolean) || !floor.some(Boolean)) return [];
        const start = floor.findIndex((d, k) => !d && floor[(k + 63) % 64]);
        let n = 0;
        while (!floor[(start + n) % 64]) n++;
        return [(((start + n / 2) % 64) / 64) * frames];
    });
    /**
     * Where each foot is held in the room while it is on the floor, how far that is from where the motion has it, and
     * which way it is held facing in the room (turned from her body's way by `twist`)
     */
    const held: (Vector3 | null)[] = [null, null];
    const shift = [Vector3.Zero(), Vector3.Zero()];
    /** A foot coming down: where it was shown last frame in the room, and where the motion had it then */
    const landed: ({ shown: Vector3; made: Vector3 } | null)[] = [null, null];
    /** Feet she stands on as the walk fades, kept where they are and then stepped to where she stands, in turn */
    let toStep: number[] = [];
    /** Of those, one that was still coming down (just off the floor): put down where it is as the walk fades */
    const putDown = [false, false];
    /** Where she was as the walk began to fade (she goes on to her spot as it does: those feet kept where they were) */
    const fadeFrom = Vector3.Zero();
    const heldYaw: (number | null)[] = [null, null];
    const twist = [0, 0];

    let way: Way = wayOf([]);
    /** How far along her way she has got (where she is, as near as it comes) */
    let along = 0;
    /** Seconds since she set off (after any turn on the spot) */
    let since = 0;
    /** Turning round on the spot before setting off */
    let turning = false;
    /** At her spot (or as near as she came), turning round on it to face the right way before settling */
    let arrived = false;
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
    /** How far from her spot she was when she got there (it goes as the walk fades) */
    const off = Vector3.Zero();
    const endOf = (): Vector3 => way.points[way.points.length - 1] ?? Vector3.Zero();

    /** Each foot where the motion has it now, in her body's own space (null: no IK to go by) */
    const footAt = (i: number): Vector3 | null => {
        const m = poseAt(from + phase).move.get(FEET[i]!);
        return rests[i] && m ? m.add(drift.scale(-phase / frames)).addInPlace(rests[i]!) : null;
    };
    /** How far a foot is (on the floor) from where it is when she stands: x and z, units */
    const placed = (i: number): [number, number] => {
        const m = poseAt(from + phase).move.get(FEET[i]!);
        if (!m) return [0, 0];
        const u = drift.scale(-phase / frames);
        return [m.x + u.x + shift[i]!.x, m.z + u.z + shift[i]!.z];
    };
    /**
     * Each foot's share of the walk now (0 to 1) and how far it is lifted (units): as the walk itself, but one she
     * stood on as it faded stays put till her own turn to step, then comes up and over to where she stands
     */
    const footShare = (i: number): { share: number; turned: number; up: number; down: number } => {
        const k = toStep.indexOf(i);
        if (settling < 0 || k < 0) return { share: weight, turned: weight, up: 0, down: 0 };
        const t = Math.max(0, Math.min(1, (settling - SETTLE - k * STEP_TIME) / STEP_TIME));
        const share = 1 - t * t * (3 - 2 * t);
        // (one still coming down: down onto the floor, flat, as the walk fades)
        const f = putDown[i] ? Math.min(1, settling / SETTLE) : 0;
        const down = f * f * (3 - 2 * f);
        return { share, turned: share * (1 - down), up: STEP_UP * Math.sin(Math.PI * t), down };
    };
    /** From a foot's ankle to the ball of it, as the foot is turned now (as the motion turns it, and `twist` round) */
    const toeFrom = (i: number): Vector3 => {
        const q = poseAt(from + phase).rot.get(FEET[i]!) ?? Quaternion.Identity();
        return toes[i]!.applyRotationQuaternion(Quaternion.RotationAxis(Vector3.Up(), twist[i]!).multiply(q));
    };
    /**
     * A foot on the floor stays where it is in the room: the ball of it held there, the foot facing the way it was put
     * down (as far as HOLD from where the motion has it, and turned at most 0.8 rad from her body's way), the heel
     * lifting round it as the motion lifts it; lifted, it goes back to where the motion has it. `hold` false: let go
     * (turning round on the spot)
     */
    const holdFeet = (hold: boolean, dt: number): void => {
        for (let i = 0; i < 2; i++) {
            const at = footAt(i);
            if (!at) continue;
            if (hold && down(i)) {
                if (!held[i]) {
                    const ball = at.add(shift[i]!).addInPlace(toeFrom(i));
                    const [x, z] = spun(ball.x, ball.z, yaw);
                    held[i] = new Vector3(position.x + x, 0, position.z + z);
                }
                heldYaw[i] ??= yaw + twist[i]!;
                twist[i] = Math.max(-0.8, Math.min(0.8, turnBetween(yaw, heldYaw[i]!)));
                // where its ball is held, in her body's space now, and the ankle from there
                const [hx, hz] = spun(held[i]!.x - position.x, held[i]!.z - position.z, -yaw);
                const toe = toeFrom(i);
                shift[i]!.set(hx - toe.x - at.x, 0, hz - toe.z - at.z);
                const far = shift[i]!.length();
                if (far > HOLD) {
                    // (held too far: it slides with her that much)
                    shift[i]!.scaleInPlace(HOLD / far);
                    const [sx, sz] = spun(at.x + shift[i]!.x + toe.x, at.z + shift[i]!.z + toe.z, yaw);
                    held[i]!.set(position.x + sx, 0, position.z + sz);
                }
                landed[i] = null;
            } else if (hold && landing(i) > 0) {
                // coming down: it goes on only as much as it is still in the air
                held[i] = null;
                heldYaw[i] = null;
                const toe = toeFrom(i);
                const inRoom = (v: Vector3): Vector3 => {
                    const [x, z] = spun(v.x, v.z, yaw);
                    return new Vector3(position.x + x, 0, position.z + z);
                };
                const made = inRoom(at.add(toe));
                landed[i] ??= { shown: inRoom(at.add(shift[i]!).addInPlace(toe)), made };
                const shown = landed[i]!.shown.addInPlace(made.subtract(landed[i]!.made).scaleInPlace(1 - landing(i)));
                landed[i]!.made = made;
                const [hx, hz] = spun(shown.x - position.x, shown.z - position.z, -yaw);
                shift[i]!.set(hx - toe.x - at.x, 0, hz - toe.z - at.z);
                const far = shift[i]!.length();
                if (far > HOLD) {
                    shift[i]!.scaleInPlace(HOLD / far);
                    landed[i]!.shown = inRoom(at.add(shift[i]!).addInPlace(toe));
                }
            } else {
                held[i] = null;
                heldYaw[i] = null;
                landed[i] = null;
                shift[i]!.scaleInPlace(Math.exp(-dt / LET_GO));
                twist[i] = twist[i]! * Math.exp(-dt / LET_GO);
            }
        }
    };
    /** How much quicker (or slower) her steps go for her to get there halfway through one, `left` from there */
    const arriving = (left: number): number => {
        const natural = (left / speed) * rate;
        // (over the last stride or so)
        if (!midSteps.length || natural > 0.75 * frames || natural < 1e-3) return 1;
        let best = Infinity;
        for (const m of midSteps) {
            const ahead = (((m - phase) % frames) + frames) % frames;
            for (const d of [ahead, ahead + frames]) if (Math.abs(Math.log(d / natural)) < Math.abs(Math.log(best / natural))) best = d;
        }
        return Math.max(0.8, Math.min(1.25, best / natural));
    };
    /** The point along her way she steers for (past its end, straight on: she comes into her spot that way) */
    const steerFor = (): Vector3 => {
        const past = along + AHEAD - way.length;
        const n = way.points.length;
        if (past <= 0 || n < 2) return pointAlong(way, along + AHEAD);
        const last = way.points[n - 1]!.subtract(way.points[n - 2]!).normalize();
        return last.scaleInPlace(past).addInPlace(way.points[n - 1]!);
    };
    const forward = (t: number): Vector3 => new Vector3(-Math.sin(t), 0, -Math.cos(t));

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
            return arrived || !walking ? 0 : Math.max(0, way.length - along);
        },
        start(points, fromYaw, toYaw) {
            way = wayOf(leadIn(points, toYaw, LEAD));
            along = 0;
            endYaw = toYaw;
            yaw = fromYaw;
            phase = 0;
            settling = -1;
            walking = true;
            arrived = way.length < 1e-3;
            weight = 1;
            since = 0;
            spin = 0;
            off.setAll(0);
            posed = null;
            held.fill(null);
            heldYaw.fill(null);
            landed.fill(null);
            toStep = [];
            twist.fill(0);
            for (const s of shift) s.setAll(0);
            position.copyFrom(pointAlong(way, 0));
            const ahead = steerFor().subtract(position);
            turning = !arrived && ahead.lengthSquared() > 1e-6 && Math.abs(turnBetween(fromYaw, yawToward(ahead.x, ahead.z))) > 1.0;
        },
        update(dt) {
            if (!walking) return;
            if (settling >= 0) {
                settling += dt;
                // (halfway through a step: the walk fades with her lifted foot coming down beside the other, the one
                // she stands on kept where it is)
                weight = Math.max(0, 1 - settling / SETTLE);
                weight = weight * weight * (3 - 2 * weight);
                // how far from her spot she got there goes as the walk does
                position.copyFrom(endOf()).addInPlace(off.scale(weight));
                // (then a foot she stood on well off where she stands steps there)
                if (settling >= SETTLE + toStep.length * STEP_TIME) {
                    walking = false;
                    weight = 0;
                    yaw = endYaw;
                    toStep = [];
                }
                return;
            }
            if (turning) {
                // stepping round to face the way, then off
                const ahead = steerFor().subtract(position);
                const d = turnBetween(yaw, yawToward(ahead.x, ahead.z));
                yaw += Math.sign(d) * Math.min(Math.abs(d), turnStep(Math.abs(d), dt));
                phase = (phase + dt * rate * 0.5) % frames;
                holdFeet(false, dt);
                if (Math.abs(d) < 0.3) {
                    turning = false;
                    spin = 0;
                }
                return;
            }
            if (arrived) {
                // there: round on the foot she stands on (the other lifted, halfway through its step) until she faces
                // the right way, then settle
                const rest = turnBetween(yaw, endYaw);
                if (Math.abs(rest) < 0.03) {
                    settling = 0;
                    off.copyFrom(position).subtractInPlace(endOf());
                    off.y = 0;
                    fadeFrom.copyFrom(position);
                    // a foot she stands on (or all but: coming down, just off the floor) well off where it is to be: it
                    // stays put as the walk fades (no sliding it over the floor), then steps there; the farther first
                    const low = (i: number): boolean => {
                        // (its heel or its toes)
                        const y = poseAt(from + phase).move.get(FEET[i]!)?.y ?? Infinity;
                        return Math.min(y, y + toeFrom(i).y - toes[i]!.y) < STEP_UP;
                    };
                    toStep = [0, 1]
                        .filter((i) => (held[i] || low(i)) && Math.hypot(...placed(i)) > NEAR)
                        .sort((a, b) => Math.hypot(...placed(b)) - Math.hypot(...placed(a)));
                    for (const i of [0, 1]) putDown[i] = toStep.includes(i) && !held[i];
                } else {
                    yaw += Math.sign(rest) * Math.min(Math.abs(rest), turnStep(Math.abs(rest), dt));
                    holdFeet(true, dt);
                }
                return;
            }
            const go = paced(since, dt);
            since += dt;
            along = closestAlong(way, position, along, along + 2 * AHEAD + speed * dt);
            const ahead = steerFor().subtract(position);
            const toEnd = endOf().subtract(position);
            toEnd.y = 0;
            const left = toEnd.length();
            const err = ahead.lengthSquared() > 1e-6 ? turnBetween(yaw, yawToward(ahead.x, ahead.z)) : 0;
            // her spot behind her or off to one side close by (she came in wide): there, as near as she came; the
            // rest of the way round on the spot
            const spotAt = left > 1e-6 ? Math.abs(turnBetween(yaw, yawToward(toEnd.x, toEnd.z))) : 0;
            if (left < 1e-3 || (left < AHEAD && spotAt > 1.2)) {
                arrived = true;
                holdFeet(false, dt);
                return;
            }
            yaw += Math.sign(err) * Math.min(Math.abs(err), TURN * dt);
            // on the way she faces, slower the more she has still to turn, as far as her pace takes her (and no
            // further than her spot); the last few centimetres straight onto it
            const slow = Math.max(0.3, Math.cos(Math.min(Math.abs(err), Math.PI / 2)));
            const ds = Math.min(speed * go * slow, left);
            position.addInPlace((left < 0.1 * units ? toEnd.normalize() : forward(yaw)).scale(ds));
            // over her last steps, a little longer or shorter so that she gets there halfway through one (her feet on
            // the floor held where they are, so neither slides for it)
            phase = (phase + (ds / speed) * rate * arriving(left)) % frames;
            if (left - ds <= 1e-3) arrived = true;
            holdFeet(true, dt);
        },
        apply(ctx) {
            if (weight <= 1e-3 && !toStep.length) return;
            const pose = poseAt(from + phase);
            const feet = [footShare(0), footShare(1)];
            for (const [name, q] of pose.rot) {
                const b = bones.get(name);
                const i = FEET.indexOf(name as (typeof FEET)[number]);
                const w = i >= 0 ? feet[i]!.turned : weight;
                // a foot held on the floor faces the way it was put down
                if (b && w > 1e-3) ctx.set(b, i >= 0 && twist[i] ? Quaternion.RotationAxis(Vector3.Up(), twist[i]!).multiply(q) : q, w);
            }
            const undrift = drift.scale(-phase / frames);
            for (const [name, p] of pose.move) {
                const b = bones.get(name);
                if (!b) continue;
                const v = p.add(undrift);
                const i = FEET.indexOf(name as (typeof FEET)[number]);
                if (i < 0) {
                    if (weight > 1e-3) ctx.move(b, v.scaleInPlace(weight));
                    continue;
                }
                v.addInPlace(shift[i]!);
                if (settling >= 0 && toStep.includes(i)) {
                    // (kept where it was in the room as she goes on the last bit to her spot; one coming down put down)
                    const [x, z] = spun(fadeFrom.x - position.x, fadeFrom.z - position.z, -yaw);
                    v.x += x;
                    v.z += z;
                    v.y *= 1 - feet[i]!.down;
                }
                v.scaleInPlace(feet[i]!.share);
                v.y += feet[i]!.up;
                ctx.move(b, v);
            }
        },
        stop() {
            walking = false;
            turning = false;
            arrived = false;
            settling = -1;
            weight = 0;
            toStep = [];
        }
    };
    return walker;
}

/**
 * Her way with a last bit into her spot (`lead` long) facing the way she faces there, so she comes into it facing that
 * way; turns of her way that close to the end are dropped. Coming at it from well round (more than `most` radians), the
 * last bit is only turned that far towards it: she turns the rest on the spot there, on the foot she stands on.
 */
export function leadIn(points: Vector3[], endYaw: number, lead: number, most = Math.PI / 4): Vector3[] {
    const pts = wayOf(points).points.slice();
    if (pts.length < 2) return pts;
    const end = pts[pts.length - 1]!;
    while (pts.length > 2 && Vector3.Distance(pts[pts.length - 2]!, end) < lead * 1.2) pts.splice(pts.length - 2, 1);
    const before = pts[pts.length - 2]!;
    const coming = yawToward(end.x - before.x, end.z - before.z);
    const turn = turnBetween(coming, endYaw);
    const last = coming + Math.sign(turn) * Math.min(Math.abs(turn), most);
    const into = new Vector3(Math.sin(last) * lead, 0, Math.cos(last) * lead).addInPlace(end);
    // (far enough from where she comes from)
    if (Vector3.Distance(into, before) > lead * 0.5) pts.splice(pts.length - 1, 0, into);
    return pts;
}

/** How far along a way (between `lo` and `hi`) comes nearest to a point on the floor */
export function closestAlong(w: Way, p: Vector3, lo: number, hi: number): number {
    let best = lo;
    let bestD = Infinity;
    for (let i = 1; i < w.points.length; i++) {
        const a0 = w.at[i - 1]!;
        const a1 = w.at[i]!;
        if (a1 < lo || a0 > hi) continue;
        const A = w.points[i - 1]!;
        const B = w.points[i]!;
        const ab = B.subtract(A);
        const l2 = ab.x * ab.x + ab.z * ab.z;
        const t = l2 > 1e-12 ? ((p.x - A.x) * ab.x + (p.z - A.z) * ab.z) / l2 : 0;
        const at = Math.max(lo, Math.min(hi, a0 + Math.max(0, Math.min(1, t)) * (a1 - a0)));
        const q = pointAlong(w, at);
        const d = (q.x - p.x) ** 2 + (q.z - p.z) ** 2;
        if (d < bestD) {
            bestD = d;
            best = at;
        }
    }
    return best;
}
