// Cloth and hair the physics keeps pushing back and forth are drawn without the step-to-step buzz (see stepSmoother.ts).
import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Scene } from "@babylonjs/core/scene";
import type { MmdModelMetadata } from "babylon-mmd/esm/Loader/mmdModelMetadata";
import type { IMmdRuntimeBone } from "babylon-mmd/esm/Runtime/IMmdRuntimeBone";
import type { MmdModel } from "babylon-mmd/esm/Runtime/mmdModel";

import { SAMPLE, StepSmoother } from "../../shared/stepSmoother";

export interface PhysicsSmoothing {
    /** Off: bones are drawn exactly where the physics puts them */
    enabled: boolean;
    /** How many bones the physics moves (and are smoothed) */
    readonly bones: number;
}

/** A frame longer than this (ms: a hidden window, a stall) starts over rather than averaging across the gap */
const GAP = 250;

/** The rigid bodies the physics moves, by bone. Read before `createMmdModel`, which drops the metadata */
export function simulatedBodies(metadata: Pick<MmdModelMetadata, "rigidBodies">): Map<number, number[]> {
    const bones = new Map<number, number[]>();
    metadata.rigidBodies.forEach((b, i) => {
        if (b.physicsMode === 0 || b.boneIndex < 0) return;
        bones.set(b.boneIndex, [...(bones.get(b.boneIndex) ?? []), i]);
    });
    return bones;
}

interface Piece {
    bone: IMmdRuntimeBone;
    bodies: number[];
    /** Its nearest ancestor bone the physics does not move: the piece is averaged in that bone's space */
    anchor: Anchor | null;
    smoother: StepSmoother;
}
interface Anchor {
    bone: IMmdRuntimeBone;
    world: Matrix;
    inverse: Matrix;
}

/**
 * After each physics step, each bone the physics moves is redrawn at the average of its last two steps, taken in the
 * space of its nearest bone the physics does not move (her hips for a skirt chain, her head for hair): walking or
 * turning carries it along at once, and only its own swing is averaged. Every piece of a chain is averaged in that one
 * space, not piece by piece down the chain: in a long chain those small differences add up to a new shake at its end.
 * Nothing goes back into the physics.
 */
export function smoothPhysics(model: MmdModel, scene: Scene, bodies: Map<number, number[]>, stepMs = 1000 / 60): PhysicsSmoothing {
    const simulated = new Set<IMmdRuntimeBone>();
    for (const index of bodies.keys()) {
        const bone = model.runtimeBones[index];
        if (bone) simulated.add(bone);
    }
    const anchors = new Map<IMmdRuntimeBone, Anchor>();
    const anchorOf = (bone: IMmdRuntimeBone): Anchor | null => {
        let up = bone.parentBone;
        while (up && simulated.has(up)) up = up.parentBone;
        if (!up) return null;
        let a = anchors.get(up);
        if (!a) anchors.set(up, (a = { bone: up, world: new Matrix(), inverse: new Matrix() }));
        return a;
    };
    const pieces: Piece[] = [];
    for (const [index, list] of bodies) {
        const bone = model.runtimeBones[index];
        if (bone) pieces.push({ bone, bodies: list, anchor: anchorOf(bone), smoother: new StepSmoother(2 * stepMs) });
    }

    const state: PhysicsSmoothing = { enabled: true, bones: pieces.length };
    const reset = (): void => {
        for (const p of pieces) p.smoother.reset();
    };
    const raw = new Matrix(),
        local = new Matrix(),
        drawn = new Matrix(),
        scale = new Vector3(),
        turn = new Quaternion(),
        at = new Vector3(),
        sample = new Float64Array(SAMPLE),
        out = new Float64Array(SAMPLE);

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
        for (const a of anchors.values()) {
            a.bone.getWorldMatrixToRef(a.world);
            a.world.invertToRef(a.inverse);
        }
        for (const p of pieces) {
            // a piece whose bodies are all set to follow its bone right now is animated, not simulated
            if (!p.bodies.some((i) => model.rigidBodyStates[i] !== 0)) {
                p.smoother.reset();
                continue;
            }
            Matrix.FromArrayToRef(p.bone.worldMatrix, 0, raw);
            if (p.anchor) raw.multiplyToRef(p.anchor.inverse, local);
            else local.copyFrom(raw);
            local.decompose(scale, turn, at);
            sample[0] = at.x;
            sample[1] = at.y;
            sample[2] = at.z;
            sample[3] = turn.x;
            sample[4] = turn.y;
            sample[5] = turn.z;
            sample[6] = turn.w;
            p.smoother.push(dt, sample, out);
            at.set(out[0]!, out[1]!, out[2]!);
            turn.set(out[3]!, out[4]!, out[5]!, out[6]!);
            Matrix.ComposeToRef(scale, turn, at, local);
            if (p.anchor) local.multiplyToRef(p.anchor.world, drawn);
            else drawn.copyFrom(local);
            drawn.copyToArray(p.bone.worldMatrix);
        }
    };
    return state;
}
