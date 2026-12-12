// A walking motion fitted to her: her legs at rest (what shared/walk.ts fitStride fits a walk's steps to), and the walk
// with its feet as fitted. The desktop walk (idle.ts) and the study's (study/walk.ts) both use these.
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { MmdAnimation } from "babylon-mmd/esm/Loader/Animation/mmdAnimation";
import { MmdMovableBoneAnimationTrack } from "babylon-mmd/esm/Loader/Animation/mmdAnimationTrack";
import type { IMmdRuntimeBone } from "babylon-mmd/esm/Runtime/IMmdRuntimeBone";

import { dropCentre, type LegRest, type StrideFit } from "../../shared/walk";

/** Where a bone is in her rest pose (her own space) */
export function restOf(b: IMmdRuntimeBone): Vector3 {
    return b.linkedBone.getAbsoluteInverseBindMatrix().clone().invert().getTranslation();
}

/** Her legs at rest, for fitting a walk's steps to them (shared/walk.ts fitStride) */
export function legRests(bones: readonly IMmdRuntimeBone[]): LegRest[] {
    const find = (name: string): IMmdRuntimeBone | null => bones.find((x) => x.name === name) ?? null;
    return (["左", "右"] as const).flatMap((side) => {
        const hip = find(side + "足");
        const knee = find(side + "ひざ");
        const ankle = find(side + "足首");
        const toeBone = find(side + "つま先");
        if (!hip || !knee || !ankle) return [];
        const [h, k, a] = [restOf(hip), restOf(knee), restOf(ankle)];
        const t = toeBone ? restOf(toeBone) : null;
        return [{ side, hip: [h.x, h.y, h.z], ankle: [a.x, a.y, a.z], ...(t ? { toe: [t.x, t.y, t.z] as [number, number, number] } : {}), leg: Vector3.Distance(h, k) + Vector3.Distance(k, a) }];
    });
}

/** A walk with its feet as fitted to her legs (a key on every frame) and her hips as low as the fit says */
export function withStride(animation: MmdAnimation, fit: StrideFit): MmdAnimation {
    dropCentre(animation.movableBoneTracks, fit);
    const tracks = animation.movableBoneTracks.map((t) => {
        const side = /^([左右])足ＩＫ$/.exec(t.name)?.[1];
        const foot = side ? fit.legs[side]?.foot : undefined;
        if (!foot) return t;
        const n = foot.frameNumbers.length;
        const out = new MmdMovableBoneAnimationTrack(t.name, n);
        out.frameNumbers.set(foot.frameNumbers);
        out.positions.set(foot.positions);
        out.rotations.set(foot.rotations);
        out.physicsToggles.set(foot.physicsToggles);
        // straight lines between the keys (one a frame)
        for (let i = 0; i < n; i++) {
            for (let axis = 0; axis < 3; axis++) out.positionInterpolations.set([20, 107, 20, 107], i * 12 + axis * 4);
            out.rotationInterpolations.set([20, 107, 20, 107], i * 4);
        }
        return out;
    });
    return new MmdAnimation(animation.name, animation.boneTracks, tracks, animation.morphTracks, animation.propertyTrack, animation.cameraTrack);
}
