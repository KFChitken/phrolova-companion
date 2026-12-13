import assert from "node:assert/strict";
import { test } from "node:test";

import { isRestingProxy, isSeatProxy, looseCollisionGroup, roomBox } from "../src/shared/roomCollision.ts";
import { isFootBone, isShoeMaterial, isTrimMaterial, splitFeet } from "../src/shared/shoes.ts";
import { sleepTurns, TURN_SECONDS, turning } from "../src/shared/sleep.ts";

test("the bed's fixed bodies go in the group most of her loose parts collide with", () => {
    const body = { physicsMode: 0, collisionMask: 0xffff };
    // hair collides with everything but its own group 4; the skirt with everything but 8 and 9
    const hair = { physicsMode: 1, collisionMask: 0xffef };
    const skirt = { physicsMode: 1, collisionMask: 0xfcff };
    assert.equal(looseCollisionGroup([body, hair, hair, skirt]), 15);
    // a group none of them collides with is never picked, whatever the body bones say
    assert.equal(looseCollisionGroup([body, { physicsMode: 2, collisionMask: 0x0001 }]), 0);
    assert.equal(looseCollisionGroup([body]), -1);
    assert.equal(looseCollisionGroup([{ physicsMode: 1, collisionMask: 0 }]), -1);
});

test("her hair rests on the bed's stand-ins and the pillow, not on the rest of the room", () => {
    for (const n of ["bed", "bed_mattress", "bed_head", "bed_foot", "pillow", "pillow_01", "bed.001", "Bed_Mattress"]) assert.ok(isRestingProxy(n), n);
    for (const n of ["bedside_table", "desk", "chair_seat", "wall", "bedroom_floor", "mirror"]) assert.ok(!isRestingProxy(n), n);
});

test("her skirt rests on what she sits on: the chair's seat and back, the terrace's bench, the bedroom's stool", () => {
    for (const n of ["chair_seat", "chair_back", "bench_seat", "bench_back", "stool", "_chair_seat", "chair_seat.001", "Stool_01"]) assert.ok(isSeatProxy(n), n);
    for (const n of ["desk_top", "armchair", "chair_leg", "bench", "stool_top", "stool_leg", "seat_cushion", "bed"]) assert.ok(!isSeatProxy(n), n);
});

test("a stand-in's box in her physics: square to the room its bounds, a seat down to the floor, a leaning back its own axes", () => {
    const near = (a: readonly number[], b: readonly number[], eps = 1e-6): void => {
        assert.equal(a.length, b.length);
        a.forEach((v, i) => assert.ok(Math.abs(v - b[i]!) < eps, `${a.join(", ")} is not ${b.join(", ")}`));
    };
    // a matrix as Babylon has it: rows are where the stand-in's own x, y, z go, then where its origin goes
    const placed = (x: number[], y: number[], z: number[], o: number[]): number[] => [...x, 0, ...y, 0, ...z, 0, ...o, 1];
    // a unit cube scaled and moved (how a plain box comes out of a glTF file, mirrored by its root): its bounds
    const plain = roomBox(placed([-2, 0, 0], [0, 0.5, 0], [0, 0, 3], [10, 5, -4]), [-1, -1, -1], [1, 1, 1])!;
    near(plain.centre, [10, 5, -4]);
    near(plain.half, [2, 0.5, 3]);
    assert.equal(plain.axes, null);
    // a seat reaches down to the floor (never up to it)
    const seat = roomBox(placed([1, 0, 0], [0, 1, 0], [0, 0, 1], [0, 5, 0]), [-2, -0.5, -2], [2, 0.5, 2], 0)!;
    near(seat.centre, [0, 2.75, 0]);
    near(seat.half, [2, 2.75, 2]);
    near(roomBox(placed([1, 0, 0], [0, 1, 0], [0, 0, 1], [0, 5, 0]), [-2, -0.5, -2], [2, 0.5, 2], 9)!.half, [2, 0.5, 2]);
    // a chair's back, leaning 30 degrees about the room's z: it keeps its own size, turned
    const c = Math.cos(Math.PI / 6);
    const s = Math.sin(Math.PI / 6);
    const back = roomBox(placed([c, s, 0], [-s, c, 0], [0, 0, 1], [1, 2, 3]), [-0.5, 0, -2], [0.5, 6, 2])!;
    near(back.half, [0.5, 3, 2]);
    near(back.centre, [1 - 3 * s, 2 + 3 * c, 3]);
    near(back.axes![0], [c, s, 0]);
    near(back.axes![1], [-s, c, 0]);
    near(back.axes![2], [0, 0, 1]);
    // (the box of its bounds in the room would be 2 thick at its foot instead of 1)
    // mirrored and scaled as well: the same box, its axes right-handed and of length one
    const mirrored = roomBox(placed([-2 * c, -2 * s, 0], [-s, c, 0], [0, 0, 1], [1, 2, 3]), [-0.25, 0, -2], [0.25, 6, 2])!;
    near(mirrored.half, [0.5, 3, 2]);
    near(mirrored.centre, back.centre);
    const [x, y, z] = mirrored.axes!;
    const det = x[0] * (y[1] * z[2] - y[2] * z[1]) - x[1] * (y[0] * z[2] - y[2] * z[0]) + x[2] * (y[0] * z[1] - y[1] * z[0]);
    assert.ok(Math.abs(det - 1) < 1e-9);
    // a seat that leans is still a box square to the room, down to the floor
    assert.equal(roomBox(placed([c, s, 0], [-s, c, 0], [0, 0, 1], [0, 5, 0]), [-1, -1, -1], [1, 1, 1], 0)!.axes, null);
    // nothing to it
    assert.equal(roomBox(placed([1, 0, 0], [0, 1, 0], [0, 0, 1], [0, 0, 0]), [0, 0, 0], [1, 0, 1]), null);
    assert.equal(roomBox(placed([0, 0, 0], [0, 1, 0], [0, 0, 1], [0, 0, 0]), [0, 0, 0], [1, 1, 1]), null);
});

test("shoes: shoe materials whole, foot pieces of trim materials, feet bones but not their IK", () => {
    for (const n of ["Down_Shoe", "boots", "鞋子", "靴", "ブーツ", "High Heel"]) assert.ok(isShoeMaterial(n), n);
    for (const n of ["Down_Skin", "Down_", "Up_Dress", "Hair_Back"]) assert.ok(!isShoeMaterial(n), n);
    for (const n of ["Down_Metal", "Down_Sliver", "金属"]) assert.ok(isTrimMaterial(n), n);
    assert.ok(!isTrimMaterial("Down_Skin"));
    for (const n of ["左足首", "右足首D", "左足先EX", "右つま先"]) assert.ok(isFootBone(n), n);
    for (const n of ["左足ＩＫ", "右つま先ＩＫ", "左足", "右ひざD", "左足D"]) assert.ok(!isFootBone(n), n);
});

test("a trim material loses only the triangles wholly on her feet", () => {
    const foot = new Set([3, 4, 5, 6]);
    const { keep, feet } = splitFeet([0, 1, 2, 3, 4, 5, 2, 3, 4, 4, 5, 6], (v) => foot.has(v));
    assert.deepEqual(feet, [3, 4, 5, 4, 5, 6]);
    // a triangle with one corner on her ankle and one up her leg stays (a buckle strap)
    assert.deepEqual(keep, [0, 1, 2, 2, 3, 4]);
});

test("asleep she turns first toward you, then every minute or few, side to side over her back", () => {
    let seed = 7;
    const random = (): number => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
    const turns = sleepTurns(3600, "left", random);
    assert.ok(turns.length >= 10);
    assert.equal(turns[0]!.to, "left");
    assert.ok(turns[0]!.at >= 25 && turns[0]!.at <= 60);
    let now = "back";
    for (let i = 0; i < turns.length; i++) {
        const t = turns[i]!;
        assert.notEqual(t.to, now, "every turn changes how she lies");
        // never straight from one side to the other: over her back, one turn after the other
        if (now !== "back") assert.equal(t.to, "back", `${now} → ${t.to}`);
        if (i > 0) assert.ok(t.at - turns[i - 1]!.at >= TURN_SECONDS - 1e-9);
        assert.ok(t.at + TURN_SECONDS < 3600);
        now = t.to;
    }
    // half way through a turn, and after it
    const first = turns[0]!;
    const mid = turning(turns, first.at + TURN_SECONDS / 2);
    assert.deepEqual([mid.from, mid.to], ["back", "left"]);
    assert.ok(Math.abs(mid.k - 0.5) < 1e-9);
    assert.deepEqual(turning(turns, first.at + TURN_SECONDS + 1), { from: "back", to: "left", k: 1 });
    assert.deepEqual(turning(turns, 1), { from: "back", to: "back", k: 1 });
    assert.deepEqual(sleepTurns(20, null), []);
});
