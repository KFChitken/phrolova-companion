// Her walk in her rooms (the study, as she gets up and walks to the window, the gramophone or her violin; the
// walk-around home): her own walk (shared/walkMaker.ts, the walk she walks with on the desktop) made for the body she
// is in, with a room's shorter steps (ROOM_WALK), instead of a walking motion file made for one model and shortened
// afterwards (which bends her knees). A walking motion file stands in only when her model hasn't the bones for it.
import { MmdAnimation } from "babylon-mmd/esm/Loader/Animation/mmdAnimation";
import {
    MmdBoneAnimationTrack,
    MmdCameraAnimationTrack,
    MmdMovableBoneAnimationTrack,
    MmdPropertyAnimationTrack
} from "babylon-mmd/esm/Loader/Animation/mmdAnimationTrack";
import type { IMmdRuntimeBone } from "babylon-mmd/esm/Runtime/IMmdRuntimeBone";

import { makeWalk, ROOM_WALK, walkBodyOf, type WalkDesign, type WalkKey } from "../../shared/walkMaker";
import type { Stage } from "./stage";
import { prepareWalk, type WalkMotion } from "./study/walk";
import { restOf } from "./walkFit";

/** Straight lines between keys (MMD's curve with its handles on the diagonal) */
const LINEAR = [20, 107, 20, 107];

/** Keys (a bone's offset from its rest place and its turn, each frame) as a motion, the way a VMD of them reads */
export function animationOf(name: string, keys: readonly WalkKey[]): MmdAnimation {
    const byBone = new Map<string, WalkKey[]>();
    for (const k of keys) {
        const list = byBone.get(k.bone);
        if (list) list.push(k);
        else byBone.set(k.bone, [k]);
    }
    const boneTracks: MmdBoneAnimationTrack[] = [];
    const movableTracks: MmdMovableBoneAnimationTrack[] = [];
    for (const [bone, list] of byBone) {
        list.sort((a, b) => a.frame - b.frame);
        // as a VMD loader reads it: a bone that is ever moved off its rest place moves, the others only turn
        const moves = list.some((k) => k.pos?.some((v) => v !== 0));
        const track = moves ? new MmdMovableBoneAnimationTrack(bone, list.length) : new MmdBoneAnimationTrack(bone, list.length);
        list.forEach((k, i) => {
            track.frameNumbers[i] = k.frame;
            track.rotations.set(k.rot ?? [0, 0, 0, 1], i * 4);
            track.rotationInterpolations.set(LINEAR, i * 4);
            // physics stays on (her hair, her skirt)
            track.physicsToggles[i] = 1;
            if (track instanceof MmdMovableBoneAnimationTrack) {
                track.positions.set(k.pos ?? [0, 0, 0], i * 3);
                for (let axis = 0; axis < 3; axis++) track.positionInterpolations.set(LINEAR, i * 12 + axis * 4);
            }
        });
        if (track instanceof MmdMovableBoneAnimationTrack) movableTracks.push(track);
        else boneTracks.push(track);
    }
    return new MmdAnimation(name, boneTracks, movableTracks, [], new MmdPropertyAnimationTrack(0, []), new MmdCameraAnimationTrack(0));
}

/** Her own walk made for the body she is in (her bones at rest), and what it came out as; null: her model hasn't the legs for it */
export function madeWalk(
    bones: readonly IMmdRuntimeBone[],
    name: string,
    design: WalkDesign = ROOM_WALK
): { animation: MmdAnimation; step: number; height: number; stanceKnee: number } | null {
    const body = walkBodyOf(
        bones.map((b) => {
            const p = restOf(b);
            return { name: b.name, pos: [p.x, p.y, p.z] };
        })
    );
    if (!body) return null;
    try {
        const made = makeWalk(body, design);
        return { animation: animationOf(name, made.keys), step: made.report.step, height: body.height, stanceKnee: made.report.stanceKnee };
    } catch (err) {
        console.warn("[走路] 按她的身子做不出走路：", err);
        return null;
    }
}

/**
 * Her own walk in a room, ready to walk with (study/walk.ts prepareWalk: kept in place, one stride looped, fitted to
 * her legs, its steps as made: a room's already); null when her model hasn't the legs for it (her walking motion file
 * then, its steps shortened as the study shortens them)
 */
export function ownRoomWalk(stage: Stage, name: string): WalkMotion | null {
    const made = stage.model ? madeWalk(stage.model.runtimeBones, name) : null;
    if (!made) return null;
    const motion = prepareWalk(stage, made.animation, { cap: 1 });
    const how = `她自己的走路（按她这套模型现做，一步 ${(made.step / made.height).toFixed(2)} 身高，脚着地时膝盖最多弯 ${made.stanceKnee.toFixed(0)}°）`;
    return { ...motion, note: motion.note ? `${how}；${motion.note}` : how };
}
