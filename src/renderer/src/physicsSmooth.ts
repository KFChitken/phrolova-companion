// Cloth and hair are drawn without the physics' step-to-step buzz (see stepSmoother.ts), and settle while she keeps
// still (see calm.ts).
import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Scene } from "@babylonjs/core/scene";
import type { MmdModelMetadata } from "babylon-mmd/esm/Loader/mmdModelMetadata";
import type { IMmdRuntimeBone } from "babylon-mmd/esm/Runtime/IMmdRuntimeBone";
import type { MmdModel } from "babylon-mmd/esm/Runtime/mmdModel";

import { CalmFilter, MOVING_SPEED, STILL_SPEED, followCalm, segmentDistance, stillness } from "../../shared/calm";
import { bodyAxes } from "../../shared/physicsRepair";
import { SAMPLE, StepSmoother } from "../../shared/stepSmoother";

export interface PhysicsSmoothing {
    /** Off: bones are drawn exactly where the physics puts them */
    enabled: boolean;
    /** Off: pieces are not settled while she keeps still (the step-to-step buzz is still taken out) */
    calm: boolean;
    /** How many bones the physics moves (and are smoothed) */
    readonly bones: number;
    /** How calm the pieces are now, 0..1 on average (tests and pictures) */
    readonly calmed: number;
}

/** A frame longer than this (ms: a hidden window, a stall) starts over rather than averaging across the gap */
const GAP = 250;
/** How near (model units, between the two bodies' surfaces) a moving part of her has to be to keep a piece from settling */
const NEAR = 1;

type V3 = [number, number, number];
export interface PhysicsBodies {
    /** By bone: the bodies the physics moves (the first one's centre in the model's rest pose, and a radius that holds them) */
    simulated: Map<number, { bodies: number[]; at: V3; reach: number }>;
    /**
     * The bodies that follow her bones (what pushes the others about), each as a rounded stick in the model's rest
     * pose: a capsule is its own axis and radius, a ball or a box a point and the radius that holds it
     */
    drivers: { bone: number; from: V3; to: V3; radius: number }[];
}

/** The rigid bodies the physics moves and the ones that follow her bones. Read before `createMmdModel`, which drops the metadata */
export function physicsBodies(metadata: Pick<MmdModelMetadata, "rigidBodies">): PhysicsBodies {
    const found: PhysicsBodies = { simulated: new Map(), drivers: [] };
    metadata.rigidBodies.forEach((b, i) => {
        if (b.boneIndex < 0) return;
        const s = b.shapeSize;
        // 0 sphere (radius), 1 box (half sizes), 2 capsule (radius, height along its own Y)
        const reach = b.shapeType === 0 ? s[0] : b.shapeType === 1 ? Math.hypot(s[0], s[1], s[2]) : s[0] + s[1] / 2;
        const at: V3 = [b.shapePosition[0], b.shapePosition[1], b.shapePosition[2]];
        const piece = found.simulated.get(b.boneIndex);
        if (b.physicsMode === 0) {
            if (b.shapeType === 2) {
                const axes = bodyAxes(b.shapeRotation);
                const half = s[1] / 2;
                const end = (side: number): V3 => [at[0] + side * half * axes[3]!, at[1] + side * half * axes[4]!, at[2] + side * half * axes[5]!];
                found.drivers.push({ bone: b.boneIndex, from: end(-1), to: end(1), radius: s[0] });
            } else found.drivers.push({ bone: b.boneIndex, from: at, to: at, radius: reach });
        } else if (piece) {
            piece.bodies.push(i);
            piece.reach = Math.max(piece.reach, reach);
        } else found.simulated.set(b.boneIndex, { bodies: [i], at, reach });
    });
    return found;
}

interface Anchor {
    /** (none: the model itself, for a piece no bone of hers carries) */
    bone: IMmdRuntimeBone | null;
    world: Matrix;
    inverse: Matrix;
    /** Where it was in the room a frame ago, and what takes a point in the room back to where this bone had it then */
    before: Matrix;
    back: Matrix;
}
interface Piece {
    bone: IMmdRuntimeBone;
    bodies: number[];
    /** Its nearest ancestor bone the physics does not move: the piece is averaged in that bone's space */
    anchor: Anchor;
    /** Its body's centre from its bone, and a radius that holds it */
    offset: Vector3;
    reach: number;
    smoother: StepSmoother;
    settle: CalmFilter;
    calm: number;
}
interface Driver {
    bone: IMmdRuntimeBone;
    /** Its two ends from its bone, and its radius */
    offsets: [Vector3, Vector3];
    radius: number;
    /** Where its two ends are, in the room, and were a frame ago */
    ends: [Vector3, Vector3];
    last: [Vector3, Vector3];
    still: number;
}

const restOf = (b: IMmdRuntimeBone): Vector3 => b.linkedBone.getAbsoluteInverseBindMatrix().clone().invert().getTranslation();

/**
 * After each physics step, each bone the physics moves is redrawn at the average of its last two steps, taken in the
 * space of its nearest bone the physics does not move (her hips for a skirt chain, her head for hair): walking or
 * turning carries it along at once, and only its own swing is averaged. Every piece of a chain is averaged in that one
 * space, not piece by piece down the chain: in a long chain those small differences add up to a new shake at its end.
 *
 * While that bone carries the piece nowhere in the room, every part of her near the piece keeps still and gravity
 * points straight down (no wind), the piece also settles: it follows the physics slowly (calm.ts). Any of them moving
 * lets it go within a moment. How far the bone carries the piece is taken where the piece is: the end of a long
 * ribbon is let go by a lean of her back too slow to tell at her waist. Nothing goes back into the physics.
 *
 * @param windy whether a wind blows now (gravity turned sideways): cloth is meant to sway then, so nothing settles
 */
export function smoothPhysics(model: MmdModel, scene: Scene, found: PhysicsBodies, windy: () => boolean = () => false, stepMs = 1000 / 60): PhysicsSmoothing {
    const simulated = new Set<IMmdRuntimeBone>();
    for (const index of found.simulated.keys()) {
        const bone = model.runtimeBones[index];
        if (bone) simulated.add(bone);
    }
    const anchors = new Map<IMmdRuntimeBone | null, Anchor>();
    const anchorOf = (bone: IMmdRuntimeBone): Anchor => {
        let up = bone.parentBone;
        while (up && simulated.has(up)) up = up.parentBone;
        let a = anchors.get(up);
        if (!a) anchors.set(up, (a = { bone: up, world: Matrix.Identity(), inverse: Matrix.Identity(), before: new Matrix(), back: new Matrix() }));
        return a;
    };
    const pieces: Piece[] = [];
    for (const [index, b] of found.simulated) {
        const bone = model.runtimeBones[index];
        if (!bone) continue;
        pieces.push({
            bone,
            bodies: b.bodies,
            anchor: anchorOf(bone),
            offset: new Vector3(...b.at).subtractInPlace(restOf(bone)),
            reach: b.reach,
            smoother: new StepSmoother(2 * stepMs),
            settle: new CalmFilter(),
            calm: 0
        });
    }
    const drivers: Driver[] = [];
    for (const d of found.drivers) {
        const bone = model.runtimeBones[d.bone];
        if (!bone) continue;
        const rest = restOf(bone);
        drivers.push({
            bone,
            offsets: [new Vector3(...d.from).subtractInPlace(rest), new Vector3(...d.to).subtractInPlace(rest)],
            radius: d.radius,
            ends: [new Vector3(), new Vector3()],
            last: [new Vector3(), new Vector3()],
            still: 0
        });
    }

    let fresh = true;
    const reset = (): void => {
        fresh = true;
        for (const p of pieces) {
            p.smoother.reset();
            p.settle.reset();
            p.calm = 0;
        }
    };
    const state = {
        enabled: true,
        calm: true,
        bones: pieces.length,
        get calmed(): number {
            return pieces.length ? pieces.reduce((sum, p) => sum + p.calm, 0) / pieces.length : 0;
        }
    };
    const raw = new Matrix(),
        local = new Matrix(),
        drawn = new Matrix(),
        inRoom = new Matrix(),
        scale = new Vector3(),
        turn = new Quaternion(),
        at = new Vector3(),
        centre = new Vector3(),
        was = new Vector3(),
        sample = new Float64Array(SAMPLE),
        out = new Float64Array(SAMPLE),
        moving: Driver[] = [];

    const init = model.initializePhysics.bind(model);
    model.initializePhysics = () => {
        reset();
        init();
    };
    const after = model.afterPhysics.bind(model);
    model.afterPhysics = () => {
        after();
        if (!state.enabled || pieces.length === 0) return reset();
        // the time the physics stepped by this frame (as MultiPhysicsRuntime reads it)
        const dt = scene.useConstantAnimationDeltaTime ? 16 : Math.max(Scene.MinDeltaTime, Math.min(scene.getEngine().getDeltaTime(), Scene.MaxDeltaTime));
        if (dt > GAP) reset();
        const seconds = dt / 1000;
        const settling = state.calm && !windy();
        const room = model.mesh.getWorldMatrix();
        // speeds and distances are told in her model's own units: in a room she may be drawn at a scale
        const unit = Math.hypot(room.m[0]!, room.m[1]!, room.m[2]!) || 1;
        const perSecond = 1 / (unit * seconds);

        // the bones the pieces hang from: where each is now, and how it has moved in the room since the last frame
        for (const a of anchors.values()) {
            if (a.bone) {
                a.bone.getWorldMatrixToRef(a.world);
                a.world.invertToRef(a.inverse);
            }
            a.world.multiplyToRef(room, inRoom);
            inRoom.invertToRef(local).multiplyToRef(a.before, a.back);
            a.before.copyFrom(inRoom);
        }
        // which parts of her move now (her arms, her legs: the bodies that follow her bones)
        moving.length = 0;
        if (settling) {
            for (const d of drivers) {
                d.bone.getWorldMatrixToRef(raw).multiplyToRef(room, inRoom);
                // the faster of its two ends: a forearm turning about its middle moves too
                let moved = 0;
                for (let end = 0; end < 2; end++) {
                    Vector3.TransformCoordinatesToRef(d.offsets[end]!, inRoom, d.ends[end]!);
                    moved = Math.max(moved, Vector3.Distance(d.ends[end]!, d.last[end]!));
                    d.last[end]!.copyFrom(d.ends[end]!);
                }
                d.still = fresh ? 0 : stillness(moved * perSecond, STILL_SPEED, MOVING_SPEED);
                if (d.still < 1) moving.push(d);
            }
        }

        for (const p of pieces) {
            // a piece whose bodies are all set to follow its bone right now is animated, not simulated
            if (!p.bodies.some((i) => model.rigidBodyStates[i] !== 0)) {
                p.smoother.reset();
                p.settle.reset();
                p.calm = 0;
                continue;
            }
            Matrix.FromArrayToRef(p.bone.worldMatrix, 0, raw);
            let target = 0;
            if (settling && !fresh) {
                // how fast its bone carries the place where the piece is
                Vector3.TransformCoordinatesToRef(p.offset, raw.multiplyToRef(room, inRoom), centre);
                Vector3.TransformCoordinatesToRef(centre, p.anchor.back, was);
                target = stillness(Vector3.Distance(centre, was) * perSecond, STILL_SPEED, MOVING_SPEED);
                if (target > 0) {
                    for (const d of moving) {
                        if (d.still >= target) continue;
                        const a = d.ends[0],
                            b = d.ends[1];
                        const gap = segmentDistance(centre.x, centre.y, centre.z, a.x, a.y, a.z, b.x, b.y, b.z);
                        if (gap < (p.reach + d.radius + NEAR) * unit) target = d.still;
                    }
                }
            }
            p.calm = followCalm(p.calm, target, seconds);

            raw.multiplyToRef(p.anchor.inverse, local);
            local.decompose(scale, turn, at);
            sample[0] = at.x;
            sample[1] = at.y;
            sample[2] = at.z;
            sample[3] = turn.x;
            sample[4] = turn.y;
            sample[5] = turn.z;
            sample[6] = turn.w;
            p.smoother.push(dt, sample, out);
            p.settle.push(seconds, p.calm, out, out);
            at.set(out[0]!, out[1]!, out[2]!);
            turn.set(out[3]!, out[4]!, out[5]!, out[6]!);
            Matrix.ComposeToRef(scale, turn, at, local);
            local.multiplyToRef(p.anchor.world, drawn);
            drawn.copyToArray(p.bone.worldMatrix);
        }
        fresh = false;
    };
    return state;
}
