// Builds a babylon-mmd animation straight from the workshop's keyframes (the same data a .vmd file is written from),
// so playback is exactly what gets saved, including names MMD's file format cannot hold (simplified Chinese morphs).
import { MmdAnimation } from "babylon-mmd/esm/Loader/Animation/mmdAnimation";
import {
    MmdBoneAnimationTrack,
    MmdCameraAnimationTrack,
    MmdMorphAnimationTrack,
    MmdMovableBoneAnimationTrack,
    MmdPropertyAnimationTrack
} from "babylon-mmd/esm/Loader/Animation/mmdAnimationTrack";

import type { VmdBoneKey, VmdMorphKey, VmdMotion } from "../../../shared/vmd";

function groupBy<T extends { name: string; frame: number }>(keys: readonly T[]): Map<string, T[]> {
    const map = new Map<string, T[]>();
    for (const k of keys) {
        const list = map.get(k.name) ?? [];
        list.push(k);
        map.set(k.name, list);
    }
    for (const [name, list] of map) {
        // one key per frame (the last one wins), in time order
        const byFrame = new Map<number, T>();
        for (const k of list) byFrame.set(Math.max(0, Math.round(k.frame)), k);
        map.set(
            name,
            [...byFrame.entries()].sort((a, b) => a[0] - b[0]).map(([frame, k]) => ({ ...k, frame }))
        );
    }
    return map;
}

export function motionToAnimation(name: string, motion: VmdMotion): MmdAnimation {
    const boneTracks: MmdBoneAnimationTrack[] = [];
    const movableTracks: MmdMovableBoneAnimationTrack[] = [];
    for (const [bone, keys] of groupBy<VmdBoneKey>(motion.bones)) {
        const movable = keys.some((k) => k.t.some((v) => Math.abs(v) > 1e-6));
        const track = movable ? new MmdMovableBoneAnimationTrack(bone, keys.length) : new MmdBoneAnimationTrack(bone, keys.length);
        keys.forEach((k, i) => {
            const [x1, y1, x2, y2] = k.curve.map((v) => Math.max(0, Math.min(127, Math.round(v))));
            track.frameNumbers[i] = k.frame;
            track.rotations.set(k.r, i * 4);
            // babylon-mmd's order: x1, x2, y1, y2
            track.rotationInterpolations.set([x1!, x2!, y1!, y2!], i * 4);
            track.physicsToggles[i] = 1;
            if (track instanceof MmdMovableBoneAnimationTrack) {
                track.positions.set(k.t, i * 3);
                for (let axis = 0; axis < 3; axis++) track.positionInterpolations.set([x1!, x2!, y1!, y2!], i * 12 + axis * 4);
            }
        });
        (track instanceof MmdMovableBoneAnimationTrack ? movableTracks : boneTracks).push(track as never);
    }
    const morphTracks: MmdMorphAnimationTrack[] = [];
    for (const [morph, keys] of groupBy<VmdMorphKey>(motion.morphs)) {
        const track = new MmdMorphAnimationTrack(morph, keys.length);
        keys.forEach((k, i) => {
            track.frameNumbers[i] = k.frame;
            track.weights[i] = k.weight;
        });
        morphTracks.push(track);
    }
    const ikFrames = [...motion.ik].sort((a, b) => a.frame - b.frame);
    const ikNames = [...new Set(ikFrames.flatMap((k) => k.states.map((s) => s.name)))];
    const propertyTrack = new MmdPropertyAnimationTrack(ikFrames.length, ikNames);
    ikFrames.forEach((k, i) => {
        propertyTrack.frameNumbers[i] = Math.max(0, Math.round(k.frame));
        propertyTrack.visibles[i] = 1;
        ikNames.forEach((ik, j) => {
            const state = k.states.find((s) => s.name === ik);
            propertyTrack.getIkState(j)[i] = state && !state.on ? 0 : 1;
        });
    });
    return new MmdAnimation(name, boneTracks, movableTracks, morphTracks, propertyTrack, new MmdCameraAnimationTrack(0));
}
