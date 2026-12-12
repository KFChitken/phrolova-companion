// Her walk in her rooms: her own walk made for the body she is in (her bones at rest), as a motion the mixer and the
// study's walker play, kept in place with one stride looped and not shortened again.
import { Matrix } from "@babylonjs/core/Maths/math.vector";
import type { IMmdRuntimeBone } from "babylon-mmd/esm/Runtime/IMmdRuntimeBone";
import { describe, expect, test } from "vitest";

import { WALK_PACE } from "../../src/shared/walk";
import { GAME_WALK, makeWalk, ROOM_WALK, type WalkKey } from "../../src/shared/walkMaker";
import { animationOf, madeWalk } from "../../src/renderer/src/roomWalk";
import type { Stage } from "../../src/renderer/src/stage";
import { clipPose, prepareWalk } from "../../src/renderer/src/study/walk";

type V = [number, number, number];
// her bones at rest, as measured on her model (heels: ankles behind and below her hips, toes far in front and below)
const rest: [string, string | null, V][] = [
    ["全ての親", null, [0, 0, 0]],
    ["センター", "全ての親", [0, 10.565, 0.13]],
    ["下半身", "センター", [0, 12.578, -0.045]],
    ["上半身", "センター", [0, 12.665, -0.048]],
    ["上半身2", "上半身", [0, 14, -0.05]],
    ["首", "上半身2", [0, 17.6, 0.3]],
    ["頭", "首", [0, 18.3, 0.2]],
    ["頭先", "頭", [0, 20.9, 0]],
    ...(["左", "右"] as const).flatMap((side): [string, string | null, V][] => {
        const s = side === "左" ? 1 : -1;
        return [
            [side + "足", "下半身", [0.958 * s, 11.804, 0.114]],
            [side + "ひざ", side + "足", [1.004 * s, 6.639, 0.398]],
            [side + "足首", side + "ひざ", [1.191 * s, 1.774, 0.989]],
            [side + "つま先", side + "足首", [1.191 * s, 0.104, -0.842]],
            [side + "足ＩＫ", "全ての親", [1.191 * s, 1.774, 0.989]],
            [side + "肩", "上半身2", [0.168 * s, 17.113, 0.789]],
            [side + "腕", side + "肩", [1.321 * s, 17.113, 0.789]],
            [side + "ひじ", side + "腕", [3.637 * s, 15.562, 0.738]],
            [side + "手首", side + "ひじ", [5.969 * s, 13.977, 0.72]]
        ];
    })
];

/** Her runtime bones, as far as the walk reads them: name, parent, and where each is at rest (its inverse bind matrix) */
function herBones(only: (name: string) => boolean = () => true): IMmdRuntimeBone[] {
    const bones = new Map<string, IMmdRuntimeBone>();
    for (const [name, parent, at] of rest.filter(([n]) => only(n))) {
        const inverse = Matrix.Translation(-at[0], -at[1], -at[2]);
        bones.set(name, { name, parentBone: parent ? (bones.get(parent) ?? null) : null, linkedBone: { getAbsoluteInverseBindMatrix: () => inverse } } as unknown as IMmdRuntimeBone);
    }
    return [...bones.values()];
}
const stageOf = (bones: IMmdRuntimeBone[]): Stage => ({ model: { runtimeBones: bones } }) as unknown as Stage;

describe("her walk in her rooms", () => {
    test("keys as a motion: the bones that move off their rest place move, the rest turn; each key where it was", () => {
        const keys: WalkKey[] = [
            { bone: "センター", frame: 2, pos: [0, -0.2, -1] },
            { bone: "センター", frame: 0, pos: [0, 0, 0] },
            { bone: "左ひざ", frame: 0, rot: [-0.1, 0, 0, Math.sqrt(1 - 0.01)] },
            { bone: "左ひざ", frame: 2, rot: [-0.2, 0, 0, Math.sqrt(1 - 0.04)] }
        ];
        const anim = animationOf("walk", keys);
        expect(anim.movableBoneTracks.map((t) => t.name)).toEqual(["センター"]);
        expect(anim.boneTracks.map((t) => t.name)).toEqual(["左ひざ"]);
        // sorted by frame, straight lines between keys: halfway between two keys is halfway
        expect(Array.from(anim.movableBoneTracks[0]!.frameNumbers)).toEqual([0, 2]);
        const mid = clipPose(anim, 1);
        expect(mid.move.get("センター")!.z).toBeCloseTo(-0.5, 5);
        expect(mid.move.get("センター")!.y).toBeCloseTo(-0.1, 5);
        expect(clipPose(anim, 2).rot.get("左ひざ")!.x).toBeCloseTo(-0.2, 6);
        // her hair and skirt keep their physics
        expect(Array.from(anim.boneTracks[0]!.physicsToggles)).toEqual([1, 1]);
    });

    test("made for her body with a room's steps, then kept in place with one stride looped, its steps not shortened again", () => {
        const bones = herBones();
        const made = madeWalk(bones, "walk")!;
        expect(made).toBeTruthy();
        expect(made.height).toBeCloseTo(20.9, 6);
        expect(made.step / made.height).toBeCloseTo(ROOM_WALK.step, 6);
        expect(made.stanceKnee).toBeLessThan(20);
        // her legs keyed every frame (not left to her IK)
        expect(made.animation.boneTracks.find((t) => t.name === "左ひざ")!.frameNumbers.length).toBeGreaterThan(100);
        const motion = prepareWalk(stageOf(bones), made.animation, { cap: 1 });
        // one stride looped: two steps of stepSec, at WALK_PACE as the pet plays walks; its pace as made
        const stepFrames = Math.round(ROOM_WALK.stepSec * WALK_PACE * 30);
        expect(motion.to - motion.from).toBe(2 * stepFrames);
        expect(motion.unitsPerSec!).toBeCloseTo((made.step / stepFrames) * 30, 0);
        // kept in place: her centre stays over where she stands through the stride
        for (let f = motion.from; f <= motion.to; f++) expect(Math.abs(clipPose(motion.anim, f).move.get("センター")!.z)).toBeLessThan(made.step);
        // its steps as made (a room's already); a walking motion file is shortened to the study's
        expect(motion.note).toMatch(/步子 1\.00 倍/);
        expect(prepareWalk(stageOf(bones), madeWalk(bones, "walk", GAME_WALK)!.animation).note).toMatch(/步子 0\.80 倍/);
    });

    test("a model without knees to walk on gets none: her walking motion file stands in", () => {
        expect(madeWalk(herBones((n) => !n.endsWith("ひざ")), "walk")).toBeNull();
        expect(madeWalk(herBones(), "walk")).not.toBeNull();
    });
});
