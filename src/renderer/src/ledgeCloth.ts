// Her clothes while she sits on a window's edge, as they are drawn (see shared/ledgeCloth.ts): at rest once she sits
// still, and each chain on one side of the window's face all the way down. On top of the window only the first: no
// face of the window is in her scene there. Only the bones' drawn places are changed, after the physics has stepped;
// the physics itself never hears of it.
import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Scene } from "@babylonjs/core/scene";
import type { IMmdRuntimeBone } from "babylon-mmd/esm/Runtime/IMmdRuntimeBone";
import type { MmdModel } from "babylon-mmd/esm/Runtime/mmdModel";

import { Calm, CLOTH_SAMPLE, type ClothSide, drawnAt, hangsFromUpperBody, RestWeight, sideOf, TUCK_SEC } from "../../shared/ledgeCloth";

export interface LedgeCloth {
    /** How many bones it looks after (0: this model has no clothes that hang from her hips) */
    readonly bones: number;
    /** Off: her clothes are drawn exactly where the physics has them */
    enabled: boolean;
    /**
     * Every frame while she sits on the window: does she sit still, and how high the window's line is in her model's
     * own space (scene units). null: the window's face is not in her scene (all of her is on top of it), so nothing
     * is taken to a side of it; her clothes still come to rest
     */
    sitting(still: boolean, lineY: number | null): void;
    /** She is off the window: her clothes are the physics' again */
    off(): void;
    /** How far her clothes are at rest (0..1), and how many links are drawn on another side of the window's face than the physics has them */
    readonly rest: number;
    readonly tucked: number;
}

interface Anchor {
    bone: IMmdRuntimeBone;
    world: Matrix;
    inverse: Matrix;
}
interface Piece {
    bone: IMmdRuntimeBone;
    bodies: readonly number[];
    anchor: Anchor;
    /** The link it hangs from, when the physics moves that one too */
    above: Piece | null;
    calm: Calm;
    /** Where the physics has it (at rest: its average): above the window's line, behind its face (her scale units) */
    y: number;
    z: number;
    /** The side of the face its chain hangs on, and how far it has been taken there (-1 in front .. 1 behind) */
    side: ClothSide;
    tuck: number;
}

/**
 * `modes`: each rigid body's physicsMode as the physics was built (0 = it follows its bone). `scale`: her scale (the
 * sizes in shared/ledgeCloth.ts are in units of it).
 */
export function attachLedgeCloth(model: MmdModel, scene: Scene, modes: readonly number[], scale: number): LedgeCloth {
    const simulated = new Map<IMmdRuntimeBone, readonly number[]>();
    for (const bone of model.runtimeBones) {
        const bodies = bone.rigidBodyIndices.filter((i) => (modes[i] ?? 0) !== 0);
        if (bodies.length > 0) simulated.set(bone, bodies);
    }
    const anchors = new Map<IMmdRuntimeBone, Anchor | null>();
    const anchorOf = (bone: IMmdRuntimeBone): Anchor | null => {
        let up = bone.parentBone;
        while (up && simulated.has(up)) up = up.parentBone;
        if (!up) return null;
        let a = anchors.get(up);
        if (a === undefined) {
            const chain: string[] = [];
            for (let b: IMmdRuntimeBone | null = up; b; b = b.parentBone) chain.push(b.name);
            a = hangsFromUpperBody(chain) ? null : { bone: up, world: new Matrix(), inverse: new Matrix() };
            anchors.set(up, a);
        }
        return a;
    };
    // (links in the order they hang: each after the one it hangs from)
    const pieces: Piece[] = [];
    const byBone = new Map<IMmdRuntimeBone, Piece>();
    const add = (bone: IMmdRuntimeBone): Piece | null => {
        const had = byBone.get(bone);
        if (had) return had;
        const bodies = simulated.get(bone);
        const anchor = bodies ? anchorOf(bone) : null;
        if (!bodies || !anchor) return null;
        const above = bone.parentBone && simulated.has(bone.parentBone) ? add(bone.parentBone) : null;
        const p: Piece = { bone, bodies, anchor, above, calm: new Calm(), y: 0, z: 0, side: 0, tuck: 0 };
        byBone.set(bone, p);
        pieces.push(p);
        return p;
    };
    for (const bone of simulated.keys()) add(bone);
    const used = [...anchors.values()].filter((a): a is Anchor => a !== null);

    const rest = new RestWeight();
    let on = false;
    let still = false;
    let lineY: number | null = 0;
    let restNow = 0;
    let tuckedNow = 0;
    let dirty = false;
    const clear = (): void => {
        if (!dirty) return;
        dirty = false;
        rest.reset();
        restNow = 0;
        tuckedNow = 0;
        for (const p of pieces) {
            p.calm.reset();
            p.side = 0;
            p.tuck = 0;
        }
    };

    const state: LedgeCloth = {
        bones: pieces.length,
        enabled: true,
        sitting(isStill, y) {
            on = true;
            still = isStill;
            lineY = y;
        },
        off() {
            on = false;
        },
        get rest() {
            return restNow;
        },
        get tucked() {
            return tuckedNow;
        }
    };
    if (pieces.length === 0) return state;

    const raw = new Matrix(),
        local = new Matrix(),
        size = new Vector3(),
        turn = new Quaternion(),
        at = new Vector3(),
        sample = new Float64Array(CLOTH_SAMPLE),
        out = new Float64Array(CLOTH_SAMPLE);
    const init = model.initializePhysics.bind(model);
    model.initializePhysics = () => {
        clear();
        init();
    };
    const after = model.afterPhysics.bind(model);
    model.afterPhysics = () => {
        after();
        if (!on || !state.enabled) return clear();
        dirty = true;
        // the time the physics stepped by this frame (as MultiPhysicsRuntime reads it); a stall is not averaged over
        const ms = scene.useConstantAnimationDeltaTime ? 16 : Math.max(Scene.MinDeltaTime, Math.min(scene.getEngine().getDeltaTime(), Scene.MaxDeltaTime));
        const dt = Math.min(0.1, ms / 1000);
        const k = rest.step(dt, still);
        restNow = k;
        for (const a of used) {
            a.bone.getWorldMatrixToRef(a.world);
            a.world.invertToRef(a.inverse);
        }
        let n = 0;
        for (const p of pieces) {
            // a piece whose bodies are all set to follow its bone right now is animated, not simulated
            if (!p.bodies.some((i) => model.rigidBodyStates[i] !== 0)) {
                p.calm.reset();
                p.side = 0;
                p.tuck = 0;
                p.y = 1e3;
                continue;
            }
            const m = p.bone.worldMatrix;
            let changed = false;
            // at rest: where it has been on average lately, in the space of the part of her it hangs from (that part
            // carries it along at once: her breathing, a lean; only its own swing is averaged)
            Matrix.FromArrayToRef(m, 0, raw);
            raw.multiplyToRef(p.anchor.inverse, local);
            local.decompose(size, turn, at);
            sample[0] = at.x;
            sample[1] = at.y;
            sample[2] = at.z;
            sample[3] = turn.x;
            sample[4] = turn.y;
            sample[5] = turn.z;
            sample[6] = turn.w;
            p.calm.push(dt, sample, k, out);
            if (k > 0) {
                at.set(out[0]!, out[1]!, out[2]!);
                turn.set(out[3]!, out[4]!, out[5]!, out[6]!);
                Matrix.ComposeToRef(size, turn, at, local);
                local.multiplyToRef(p.anchor.world, raw);
                changed = true;
            }
            // under the window's top a chain is drawn on the side of the face where it came down, all of it (on top
            // of the window there is no face to be on a side of)
            p.y = lineY === null ? 1e3 : (raw.m[13]! - lineY) / scale;
            p.z = raw.m[14]! / scale;
            p.side = lineY === null ? 0 : sideOf(p.above, p.y, p.z, p.side);
            const step = dt / TUCK_SEC;
            p.tuck = p.tuck < p.side ? Math.min(p.side, p.tuck + step) : Math.max(p.side, p.tuck - step);
            if (p.tuck !== 0) {
                const to = drawnAt(p.z, p.tuck);
                if (to !== p.z) {
                    raw.setRowFromFloats(3, raw.m[12]!, raw.m[13]!, to * scale, raw.m[15]!);
                    changed = true;
                    n++;
                }
            }
            if (changed) raw.copyToArray(m);
        }
        tuckedNow = n;
    };
    return state;
}
