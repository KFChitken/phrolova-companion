// Her walk across the study: the way along the floor, the turns, and the walker carrying her at her pace to face
// the right way at the end, its motion fading out once she is there.
import { Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { MmdAnimation } from "babylon-mmd/esm/Loader/Animation/mmdAnimation";
import { describe, expect, test } from "vitest";

import type { PoseContext } from "../../src/renderer/src/behavior";
import type { Stage } from "../../src/renderer/src/stage";
import { clipPose, createWalker, PACE, pointAlong, turnBetween, wayOf, yawToward } from "../../src/renderer/src/study/walk";

const U = 12.5;

/** A walk in place, one second a loop: each foot on the ground sliding back 4 units over half of it, then up and forward */
function testWalk(drift = 0): MmdAnimation {
    const frames: number[] = [];
    const foot = (shift: number): number[][] =>
        frames.map((f) => {
            const t = ((f + shift) % 30) / 30;
            return t < 0.5 ? [0, 0, -2 + 8 * t] : [0, 1, 2 - 8 * (t - 0.5)];
        });
    for (let f = 0; f <= 30; f += 2) frames.push(f);
    const track = (name: string, positions: number[][]) => ({
        name,
        frameNumbers: Uint32Array.from(frames),
        positions: Float32Array.from(positions.flat()),
        rotations: Float32Array.from(frames.flatMap(() => [0, 0, 0, 1]))
    });
    const centre = frames.map((f) => [0, 0.3 * Math.abs(Math.sin((f / 30) * 2 * Math.PI)), (drift * f) / 30]);
    return {
        boneTracks: [{ name: "上半身", frameNumbers: Uint32Array.from([0, 30]), rotations: Float32Array.from([0, 0, 0, 1, 0, 0, 0, 1]) }],
        movableBoneTracks: [track("センター", centre), track("左足ＩＫ", foot(0)), track("右足ＩＫ", foot(15))]
    } as unknown as MmdAnimation;
}

const bone = (name: string) => ({ name });
const fakeStage = { model: { runtimeBones: ["センター", "左足ＩＫ", "右足ＩＫ", "上半身"].map(bone) } } as unknown as Stage;

describe("her way along the floor", () => {
    test("points along it, its length; repeated points dropped", () => {
        const w = wayOf([new Vector3(0, 0, 0), new Vector3(0, 0, 0), new Vector3(3, 0, 0), new Vector3(3, 0, 4)]);
        expect(w.points.length).toBe(3);
        expect(w.length).toBeCloseTo(7);
        expect(pointAlong(w, 1.5).asArray()).toEqual([1.5, 0, 0]);
        expect(pointAlong(w, 5).x).toBeCloseTo(3);
        expect(pointAlong(w, 5).z).toBeCloseTo(2);
        expect(pointAlong(w, -1).asArray()).toEqual([0, 0, 0]);
        expect(pointAlong(w, 99).asArray()).toEqual([3, 0, 4]);
    });

    test("the yaw that faces a way (she faces -Z at yaw 0) and the shorter turn round to another", () => {
        expect(yawToward(0, -1)).toBeCloseTo(0);
        // yaw t faces (-sin t, -cos t): her +X is at -90°
        expect(yawToward(1, 0)).toBeCloseTo(-Math.PI / 2);
        expect(Math.abs(yawToward(0, 1))).toBeCloseTo(Math.PI);
        expect(turnBetween(3, -3)).toBeCloseTo(2 * Math.PI - 6);
        expect(turnBetween(-3, 3)).toBeCloseTo(6 - 2 * Math.PI);
        expect(turnBetween(0.2, 0.5)).toBeCloseTo(0.3);
    });
});

describe("the walker", () => {
    test("carries her along the way at her pace, facing it, and round to the way she faces at the end", () => {
        const walker = createWalker(fakeStage, testWalk(), U);
        const way = [new Vector3(0, 0, 0), new Vector3(0, 0, -2 * U), new Vector3(1.5 * U, 0, -2 * U)];
        const endYaw = Math.PI; // facing +Z at the end: a half turn from the way's last stretch
        walker.start(way, 0, endYaw);
        expect(walker.walking).toBe(true);
        expect(walker.weight).toBe(1);
        const dt = 1 / 30;
        let last = walker.position.clone();
        let fastest = 0;
        let t = 0;
        let facedFirst = false;
        while (walker.walking && t < 20) {
            walker.update(dt);
            t += dt;
            fastest = Math.max(fastest, Vector3.Distance(walker.position, last) / dt);
            last = walker.position.clone();
            // well along the first stretch she faces down it (-Z)
            if (Math.abs(walker.position.z + U) < 0.2) facedFirst = Math.abs(turnBetween(walker.yaw, 0)) < 0.2;
        }
        expect(walker.walking).toBe(false);
        expect(facedFirst).toBe(true);
        // a little slower than the motion's own pace (8 units a second): 0.85 of it, 6.8 (0.54 m/s)
        const pace = (8 * PACE.of) / U;
        expect(pace).toBeGreaterThan(PACE.min);
        expect(pace).toBeLessThan(PACE.max);
        expect(fastest).toBeLessThanOrEqual(pace * U + 1e-6);
        expect(fastest).toBeGreaterThan(pace * U * 0.99);
        // there in about the time it takes (3.5 m at that pace), setting off, the turn and settling on top
        expect(t).toBeGreaterThan(3.5 / pace);
        expect(t).toBeLessThan(3.5 / pace + 2.5);
        expect(Vector3.Distance(walker.position, way[2]!)).toBeLessThan(1e-6);
        expect(walker.yaw).toBeCloseTo(endYaw);
        expect(walker.weight).toBe(0);
        expect(walker.left).toBe(0);
    });

    test("faced away from the way, she turns round on the spot first, then sets off gently", () => {
        const walker = createWalker(fakeStage, testWalk(), U);
        // the way goes -Z; she faces +Z
        walker.start([new Vector3(0, 0, 0), new Vector3(0, 0, -2 * U)], Math.PI, 0);
        const dt = 1 / 30;
        let t = 0;
        walker.update(dt);
        t += dt;
        // she eases into the turn (no sudden spin)
        expect(Math.abs(turnBetween(walker.yaw, Math.PI))).toBeLessThan(0.01);
        while (Math.abs(turnBetween(walker.yaw, 0)) > 0.3 && t < 4) {
            walker.update(dt);
            t += dt;
            expect(walker.position.length()).toBe(0);
        }
        // a half turn at up to 2 rad/s, gathering speed and slowing down at the end
        expect(t).toBeGreaterThan((Math.PI - 0.3) / 2);
        expect(t).toBeLessThan((Math.PI - 0.3) / 2 + 0.6);
        walker.update(dt);
        walker.update(dt);
        const before = walker.position.clone();
        walker.update(dt);
        // off at well under her full pace
        expect(Vector3.Distance(walker.position, before) / dt).toBeLessThan(0.7 * 0.7 * U);
        expect(Vector3.Distance(walker.position, before)).toBeGreaterThan(0);
    });

    test("its pose over what is underneath while she walks, nothing once she has settled; a loop with no jump", () => {
        const walker = createWalker(fakeStage, testWalk(0.4), U);
        const set: string[] = [];
        const moved = new Map<string, Vector3>();
        const ctx = {
            dt: 1 / 30,
            rotate: () => {},
            rotateAfter: () => {},
            set: (b: { name: string } | null, _q: Quaternion, w = 1) => {
                if (b && w > 0) set.push(b.name);
            },
            move: (b: { name: string } | null, v: Vector3) => {
                if (b) moved.set(b.name, v.clone());
            }
        } as unknown as PoseContext;
        walker.start([new Vector3(0, 0, 0), new Vector3(0, 0, -U)], 0, 0);
        walker.apply(ctx);
        expect(set).toContain("上半身");
        expect(moved.get("左足ＩＫ")!.z).toBeCloseTo(-2);
        // the hips' drift through the loop is taken off: just before it starts again they are back where they began
        // (setting off gently costs 0.12 s of going: 0.4 s from 40% of her pace)
        walker.update(29.9 / (30 * PACE.of) + 0.12);
        walker.apply(ctx);
        expect(Math.abs(moved.get("センター")!.z)).toBeLessThan(0.02);
        // there and settled: nothing of the walk left
        while (walker.walking) walker.update(1 / 30);
        set.length = 0;
        moved.clear();
        walker.apply(ctx);
        expect(set.length).toBe(0);
        expect(moved.size).toBe(0);
    });

    test("a motion's pose at a frame: rotations slerped and positions lerped between its keys", () => {
        const p = clipPose(testWalk(), 1);
        expect(p.move.get("左足ＩＫ")!.z).toBeCloseTo(-2 + 8 / 30);
        expect(p.rot.get("上半身")!.equals(Quaternion.Identity())).toBe(true);
    });

    test("and along its curves where it has them (a slow start between two keys), as babylon-mmd plays it", () => {
        const half = Math.SQRT1_2;
        // z from 0 to 10 over frames 0–10 starting slowly (x1 x2 y1 y2 = 76 127 0 51 on the later key); a quarter turn
        // round Y, straight
        const anim = {
            boneTracks: [{ name: "上半身", frameNumbers: Uint32Array.from([0, 10]), rotations: Float32Array.from([0, 0, 0, 1, 0, half, 0, half]), rotationInterpolations: Uint8Array.from([20, 107, 20, 107, 20, 107, 20, 107]) }],
            movableBoneTracks: [
                {
                    name: "センター",
                    frameNumbers: Uint32Array.from([0, 10]),
                    positions: Float32Array.from([0, 0, 0, 0, 0, 10]),
                    positionInterpolations: Uint8Array.from([...new Array(12).fill(20), 20, 107, 20, 107, 20, 107, 20, 107, 76, 127, 0, 51]),
                    rotations: Float32Array.from([0, 0, 0, 1, 0, 0, 0, 1])
                }
            ]
        } as unknown as MmdAnimation;
        const p = clipPose(anim, 5);
        expect(p.move.get("センター")!.z).toBeLessThan(3);
        expect(p.move.get("センター")!.z).toBeGreaterThan(0);
        expect(p.rot.get("上半身")!.y).toBeCloseTo(Math.sin(Math.PI / 8), 3);
    });
});
