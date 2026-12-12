// Her walk across the study: the way along the floor, the turns, and the walker carrying her at her pace to face
// the right way at the end, its motion fading out once she is there.
import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { MmdAnimation } from "babylon-mmd/esm/Loader/Animation/mmdAnimation";
import { describe, expect, test } from "vitest";

import type { PoseContext } from "../../src/renderer/src/behavior";
import type { Stage } from "../../src/renderer/src/stage";
import { closestAlong, clipPose, createWalker, leadIn, PACE, pointAlong, spun, turnBetween, wayOf, yawToward } from "../../src/renderer/src/study/walk";

const U = 12.5;

/**
 * A walk in place, one second a loop: each foot on the ground sliding back 4 units over half of it, then up (`lift`
 * units) and forward
 */
function testWalk(drift = 0, lift = 1): MmdAnimation {
    const frames: number[] = [];
    const foot = (shift: number): number[][] =>
        frames.map((f) => {
            const t = ((f + shift) % 30) / 30;
            return t < 0.5 ? [0, 0, -2 + 8 * t] : [0, lift, 2 - 8 * (t - 0.5)];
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

    test("a last bit into her spot facing the way she faces there, turned at most 45° from the way she comes", () => {
        const P = (x: number, z: number) => new Vector3(x * U, 0, z * U);
        const comingIn = (pts: Vector3[]) => {
            const [a, b] = pts.slice(-2);
            return yawToward(b!.x - a!.x, b!.z - a!.z);
        };
        // along -Z, to face -X (yaw 45° each side is as far as the last bit turns: the rest on the spot); the turn 0.2 m
        // before the end dropped
        const into = leadIn([P(0, 0), P(0, -2), P(0, -2.2)], Math.PI / 2, 0.3 * U);
        expect(into.length).toBe(3);
        expect(Vector3.Distance(into[1]!, into[2]!)).toBeCloseTo(0.3 * U);
        expect(comingIn(into)).toBeCloseTo(Math.PI / 4);
        // a little round from the way she comes: all the way
        expect(comingIn(leadIn([P(0, 0), P(0, -2)], 0.3, 0.3 * U))).toBeCloseTo(0.3);
        // facing back the way she came: in turned 45°, the rest on the spot
        expect(Math.abs(comingIn(leadIn([P(0, 0), P(0, -2)], Math.PI, 0.3 * U)))).toBeCloseTo(Math.PI / 4);
        // how far along a way comes nearest a point, only between the two given
        const w = wayOf([P(0, 0), P(0, -2), P(1, -2)]);
        expect(closestAlong(w, P(0.1, -1), 0, 99)).toBeCloseTo(1 * U);
        expect(closestAlong(w, P(0.5, -2.3), 0, 99)).toBeCloseTo(2.5 * U);
        expect(closestAlong(w, P(0.5, -2.3), 0, 0.5 * U)).toBeCloseTo(0.5 * U);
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
        let lastYaw = walker.yaw;
        let fastest = 0;
        let t = 0;
        let facedFirst = false;
        while (walker.walking && t < 20) {
            walker.update(dt);
            t += dt;
            // her pace going straight on (turning, her body goes round the foot she stands on)
            if (walker.yaw === lastYaw && walker.weight === 1) fastest = Math.max(fastest, Vector3.Distance(walker.position, last) / dt);
            last = walker.position.clone();
            lastYaw = walker.yaw;
            // well along the first stretch she faces down it (-Z)
            if (Math.abs(walker.position.z + U) < 0.2) facedFirst = Math.abs(turnBetween(walker.yaw, 0)) < 0.2;
        }
        expect(walker.walking).toBe(false);
        expect(facedFirst).toBe(true);
        // a little slower than the motion's own pace (8 units a second): 0.85 of it, 6.8 (0.54 m/s)
        const pace = (8 * PACE.of) / U;
        expect(pace).toBeGreaterThan(PACE.min);
        expect(pace).toBeLessThan(PACE.max);
        expect(fastest).toBeLessThanOrEqual(pace * U + 1e-3);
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
        // off: as soon as she goes, at well under her full pace (from her feet under her, a step to put one forward)
        let before = walker.position.clone();
        let first = 0;
        for (let i = 0; i < 18 && !first; i++) {
            walker.update(dt);
            first = Vector3.Distance(walker.position, before) / dt;
            before = walker.position.clone();
        }
        expect(first).toBeGreaterThan(0);
        expect(first).toBeLessThan(0.7 * 0.7 * U);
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

    test("a foot on the floor is held where she put it down: through a corner, round on it at the end, and as she settles", () => {
        // her feet rest a unit to each side of her middle (her IK bones' bind pose)
        const rested = (name: string, x: number) => ({ name, linkedBone: { getAbsoluteInverseBindMatrix: () => Matrix.Translation(-x, 0, 0) } });
        const stage = { model: { runtimeBones: [bone("センター"), rested("左足ＩＫ", 1), rested("右足ＩＫ", -1), bone("上半身")] } } as unknown as Stage;
        const rest = new Map([
            ["左足ＩＫ", 1],
            ["右足ＩＫ", -1]
        ]);
        const walker = createWalker(stage, testWalk(), U);
        const moved = new Map<string, Vector3>();
        const ctx = { dt: 1 / 30, rotate: () => {}, rotateAfter: () => {}, set: () => {}, move: (b: { name: string } | null, v: Vector3) => b && moved.set(b.name, v.clone()) } as unknown as PoseContext;
        // a corner (a quarter turn to her right), then to face -Z at the end (a quarter turn to her left)
        const way = [new Vector3(0, 0, 0), new Vector3(0, 0, -2 * U), new Vector3(1.5 * U, 0, -2 * U)];
        walker.start(way, 0, 0);
        const down = new Map<string, Vector3>();
        let slide = 0;
        let turned = 0;
        let lastYaw = walker.yaw;
        let t = 0;
        let stepped = 0;
        for (;;) {
            walker.update(1 / 30);
            t += 1 / 30;
            if (!walker.walking || t > 20) break;
            turned += Math.abs(turnBetween(lastYaw, walker.yaw));
            lastYaw = walker.yaw;
            moved.clear();
            walker.apply(ctx);
            for (const [name, x] of rest) {
                // (settled into how she stands: a foot no longer moved by the walk is where she stands)
                const m = moved.get(name) ?? Vector3.Zero();
                if (walker.weight < 1e-3 && m.y > 1e-6) stepped = Math.max(stepped, m.y);
                const [dx, dz] = spun(x + m.x, m.z, walker.yaw);
                const at = new Vector3(walker.position.x + dx, 0, walker.position.z + dz);
                // on the floor: how far it has gone since it was put down
                if (m.y < 1e-6) {
                    if (!down.has(name)) down.set(name, at);
                    slide = Math.max(slide, Vector3.Distance(at, down.get(name)!));
                } else down.delete(name);
            }
        }
        // the corner and the turn at the end (turned over a foot out in front of her or behind, it would skate two
        // units or more: here as far as it can be held, 0.25 m, it stays put); as the walk fades, the foot she stood
        // on well off where she stands is not slid there over the floor but stepped (lifted once the walk has gone)
        expect(turned).toBeGreaterThan(0.9 * Math.PI);
        expect(slide).toBeLessThan(0.5);
        expect(stepped).toBeGreaterThan(0.02 * U);
        // and there, facing the right way, once settled, nothing of the walk left on her feet
        expect(walker.walking).toBe(false);
        expect(Vector3.Distance(walker.position, way[2]!)).toBeLessThan(1e-6);
        expect(walker.yaw).toBeCloseTo(0);
        moved.clear();
        walker.apply(ctx);
        expect(moved.size).toBe(0);
    });

    test("as she settles, a foot still coming down (just off the floor) is put down where it is and stepped, not slid", () => {
        const rested = (name: string, x: number) => ({ name, linkedBone: { getAbsoluteInverseBindMatrix: () => Matrix.Translation(-x, 0, 0) } });
        const stage = { model: { runtimeBones: [bone("センター"), rested("左足ＩＫ", 1), rested("右足ＩＫ", -1), bone("上半身")] } } as unknown as Stage;
        const rest = new Map([
            ["左足ＩＫ", 1],
            ["右足ＩＫ", -1]
        ]);
        const moved = new Map<string, Vector3>();
        const ctx = { dt: 1 / 30, rotate: () => {}, rotateAfter: () => {}, set: () => {}, move: (b: { name: string } | null, v: Vector3) => b && moved.set(b.name, v.clone()) } as unknown as PoseContext;
        // her swinging foot only ever just off the floor (as one coming in to land is), and ways of many lengths: on
        // the shorter ones the last step's pace cannot always bring her there halfway through a step, so some end with
        // that foot well off where she stands
        let slid = 0;
        let putDown = 0;
        for (let k = 0; k <= 20; k++) {
            const walker = createWalker(stage, testWalk(0, 0.2), U);
            walker.start([new Vector3(0, 0, 0), new Vector3(0, 0, -(0.3 + 0.05 * k) * U)], 0, 0);
            const last = new Map<string, { at: Vector3; y: number }>();
            const along = new Map<string, number>();
            const coming = new Map<string, "low" | "down" | "stepped">();
            let fading = false;
            for (let t = 0; walker.walking && t < 20; t += 1 / 30) {
                walker.update(1 / 30);
                moved.clear();
                walker.apply(ctx);
                const began: boolean = !fading && walker.weight < 1;
                fading ||= began;
                for (const [name, x] of rest) {
                    const m = moved.get(name) ?? Vector3.Zero();
                    const [dx, dz] = spun(x + m.x, m.z, walker.yaw);
                    const at = new Vector3(walker.position.x + dx, 0, walker.position.z + dz);
                    const was = last.get(name);
                    last.set(name, { at, y: m.y });
                    if (!fading) continue;
                    // as the walk fades: how far it goes along the floor while on it or all but (under 1 cm up)
                    if (was && !began && was.y < 0.1 && m.y < 0.1) along.set(name, (along.get(name) ?? 0) + Vector3.Distance(at, was.at));
                    // one off the floor as it began to fade, well off where she stands: down onto it, then stepped
                    if (began && m.y > 1e-3 && Math.hypot(at.x - (walker.position.x + x), at.z - walker.position.z) > 0.05 * U) coming.set(name, "low");
                    if (coming.get(name) === "low" && m.y < 0.02) coming.set(name, "down");
                    if (coming.get(name) === "down" && m.y > 0.02 * U) coming.set(name, "stepped");
                }
            }
            expect(walker.walking).toBe(false);
            slid = Math.max(slid, ...along.values());
            putDown += [...coming.values()].filter((c) => c === "stepped").length;
        }
        // (one beside where it is to be, within 3 cm, may just fade in: no more than that)
        expect(putDown).toBeGreaterThan(0);
        expect(slid).toBeLessThan(0.03 * U);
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
