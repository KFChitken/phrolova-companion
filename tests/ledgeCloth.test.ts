// Her clothes as they are drawn while she sits on a window's edge (shared/ledgeCloth.ts): at rest once she sits
// still, and each chain on one side of the window's face all the way down.
import assert from "node:assert/strict";
import { test } from "node:test";

import {
    Calm,
    CLOTH_SAMPLE,
    type ClothSide,
    drawnAt,
    hangsFromUpperBody,
    REST_AFTER_SEC,
    REST_IN_SEC,
    REST_OUT_SEC,
    RestWeight,
    SHOW_TO,
    SIDE_AT,
    SIDE_SLACK,
    sideOf,
    TUCK_BEHIND,
    TUCK_TO
} from "../src/shared/ledgeCloth.ts";

const DT = 1 / 60;
const near = (a: number, b: number, eps: number): boolean => Math.abs(a - b) <= eps;
/** x y z and no turn */
const at = (x: number, y = 0, z = 0): Float64Array => Float64Array.of(x, y, z, 0, 0, 0, 1);
/** A turn of `deg` about the x axis */
const turnX = (deg: number): Float64Array => {
    const h = (deg * Math.PI) / 360;
    return Float64Array.of(0, 0, 0, Math.sin(h), 0, 0, Math.cos(h));
};

test("her clothes start coming to rest only once she has sat still for a moment, and are the physics' again at once", () => {
    const r = new RestWeight();
    let k = 0;
    let t = 0;
    for (; t < REST_AFTER_SEC - 2 * DT; t += DT) k = r.step(DT, true);
    assert.equal(k, 0, "nothing yet while she has only just sat still");
    for (; t < REST_AFTER_SEC + REST_IN_SEC / 2; t += DT) k = r.step(DT, true);
    assert.ok(k > 0.35 && k < 0.65, `half way there half way through (${k.toFixed(2)})`);
    let last = k;
    for (; t < REST_AFTER_SEC + REST_IN_SEC + 3 * DT; t += DT) {
        k = r.step(DT, true);
        assert.ok(k >= last, "never back while she sits still");
        last = k;
    }
    assert.equal(k, 1, "all the way after REST_IN_SEC");
    // anything moves: most of it is still there one frame later (no jump), and none after REST_OUT_SEC
    k = r.step(DT, false);
    assert.ok(k > 0.9 && k < 1, `eased out, not cut (${k.toFixed(3)} a frame later)`);
    for (let s = DT; s < REST_OUT_SEC + DT; s += DT) k = r.step(DT, false);
    assert.equal(k, 0);
    // still again: the moment of sitting still is counted afresh
    for (let s = 0; s < REST_AFTER_SEC - 2 * DT; s += DT) k = r.step(DT, true);
    assert.equal(k, 0);
    for (let s = 0; s < REST_IN_SEC + 4 * DT; s += DT) k = r.step(DT, true);
    assert.equal(k, 1);
    r.reset();
    assert.equal(r.step(DT, true), 0);
});

test("a piece at rest is drawn where it has been on average: what rocks 2.5 times a second all but stops", () => {
    const calm = new Calm();
    const out = new Float64Array(CLOTH_SAMPLE);
    let worst = 0;
    for (let i = 0; i < 6 * 60; i++) {
        const t = i * DT;
        calm.push(DT, at(1 + Math.sin(2 * Math.PI * 2.5 * t), 5, -2), 1, out);
        if (t > 4) worst = Math.max(worst, Math.abs(out[0]! - 1));
        assert.ok(near(out[1]!, 5, 1e-9) && near(out[2]!, -2, 1e-9), "what does not move stays where it is");
    }
    assert.ok(worst < 0.03, `a swing of 1 either way is left with ${worst.toFixed(3)} (about a fiftieth)`);
});

test("…and what changes over seconds comes through", () => {
    const calm = new Calm();
    const out = new Float64Array(CLOTH_SAMPLE);
    const xs: number[] = [];
    for (let i = 0; i < 8 * 60; i++) {
        calm.push(DT, at(0.1 * i * DT), 1, out);
        xs.push(out[0]!);
    }
    // a piece carried along at 0.1 a second is drawn moving at 0.1 a second, a little behind
    const speed = xs.at(-1)! - xs.at(-61)!;
    assert.ok(near(speed, 0.1, 0.002), `speed ${speed.toFixed(4)}`);
    const behind = 0.1 * 8 - xs.at(-1)!;
    assert.ok(behind > 0.05 && behind < 0.12, `behind by ${behind.toFixed(3)}`);
});

test("the average starts over from where the piece is: no jump when her clothes begin to come to rest", () => {
    const calm = new Calm();
    const out = new Float64Array(CLOTH_SAMPLE);
    calm.push(DT, at(3, 1, 2), 0, out);
    assert.deepEqual([...out], [...at(3, 1, 2)], "not at rest: drawn where the physics has it");
    calm.push(DT, at(4, 1, 2), 0, out);
    assert.deepEqual([...out], [...at(4, 1, 2)]);
    // the first frame at rest: still exactly where it is
    calm.push(DT, at(5, 1, 2), 0.01, out);
    assert.deepEqual([...out], [...at(5, 1, 2)]);
    // from then on the average lags behind, and `k` says how far toward it the piece is drawn
    calm.push(DT, at(6, 1, 2), 0.5, out);
    assert.ok(out[0]! > 5.4 && out[0]! < 6, `half way between where it is (6) and its average (just over 5): ${out[0]!.toFixed(3)}`);
    calm.push(DT, at(6, 1, 2), 1, out);
    assert.ok(out[0]! > 5 && out[0]! < 5.1, `at its average: ${out[0]!.toFixed(3)}`);
    // not at rest any more (k 0), then at rest again: the old average is forgotten
    calm.push(DT, at(9, 1, 2), 0, out);
    calm.push(DT, at(9, 1, 2), 1, out);
    assert.deepEqual([...out], [...at(9, 1, 2)]);
    calm.reset();
    calm.push(DT, at(-7, 0, 0), 1, out);
    assert.deepEqual([...out], [...at(-7, 0, 0)]);
});

test("turns are averaged as turns: a quaternion and its negative are the same turn, and the result is a unit one", () => {
    const calm = new Calm();
    const out = new Float64Array(CLOTH_SAMPLE);
    const q = turnX(40);
    for (let i = 0; i < 240; i++) {
        // (the physics hands back either sign of the same turn)
        const s = i % 2 === 0 ? 1 : -1;
        calm.push(DT, Float64Array.of(0, 0, 0, s * q[3]!, s * q[4]!, s * q[5]!, s * q[6]!), 1, out);
        const len = Math.hypot(out[3]!, out[4]!, out[5]!, out[6]!);
        assert.ok(near(len, 1, 1e-9));
        const dot = Math.abs(out[3]! * q[3]! + out[6]! * q[6]!);
        assert.ok(dot > 0.999999, `frame ${i}: the same turn (${dot})`);
    }
    // a piece rocking 10° either way about 40°, 2.5 times a second: drawn within half a degree of 40°
    const rock = new Calm();
    let worst = 0;
    for (let i = 0; i < 6 * 60; i++) {
        const t = i * DT;
        rock.push(DT, turnX(40 + 10 * Math.sin(2 * Math.PI * 2.5 * t)), 1, out);
        const deg = (2 * Math.atan2(out[3]!, out[6]!) * 180) / Math.PI;
        if (t > 4) worst = Math.max(worst, Math.abs(deg - 40));
    }
    assert.ok(worst < 0.5, `${worst.toFixed(2)}° left of 10°`);
});

/** A chain of links hanging from her, each `[y above the line, z behind the face]`: the side each is on, top down */
function sides(links: readonly (readonly [number, number])[], was: readonly ClothSide[] = []): ClothSide[] {
    const out: ClothSide[] = [];
    let above: { y: number; z: number; side: ClothSide } | null = null;
    links.forEach(([y, z], i) => {
        const side = sideOf(above, y, z, was[i] ?? 0);
        out.push(side);
        above = { y, z, side };
    });
    return out;
}

test("a chain is on the side of the window's face where it comes down past SIDE_AT under the line, all the way to its end", () => {
    // over the front: every link in front of the face
    assert.deepEqual(sides([[0.6, -0.4], [-0.3, -0.5], [-1.2, -0.4], [-2.2, -0.35]]), [0, 0, -1, -1]);
    // down behind the window (beside the seat): behind from where it passes that height
    assert.deepEqual(sides([[0.6, 0.5], [-0.3, 0.7], [-1.2, 0.8], [-2.2, 0.9]]), [0, 0, 1, 1]);
    // a strap that came down in front, its lower end pulled behind the face by the straps it is tied to: in front,
    // all of it (drawn with a stretch missing otherwise)
    assert.deepEqual(sides([[0.6, -0.4], [-0.6, -0.4], [-1.6, 0.5], [-2.6, 0.8], [-3.6, -0.4]]), [0, -1, -1, -1, -1]);
    // a strap that went over the edge behind the window, its end held in front by the others: gone, all of it (its
    // end would show as a loose piece under the window's top)
    assert.deepEqual(sides([[0.3, 0.2], [-0.7, 0.6], [-1.7, 0.2], [-2.7, -0.5]]), [0, 1, 1, 1]);
    // nothing of a chain that has not come down that far yet is touched
    assert.deepEqual(sides([[2, 0.9], [1, 0.9], [-SIDE_AT + 0.01, 0.9]]), [0, 0, 0]);
});

test("where a chain passes that height is read between its links, not at the link under it", () => {
    // the link above is in front of the face and just over the height, the one under it far behind and far down:
    // the chain passed the height in front
    assert.deepEqual(sides([[-0.4, -0.4], [-2.4, 1.6]]), [0, -1]);
    // …and the other way round
    assert.deepEqual(sides([[-0.4, 0.8], [-2.4, -1.2]]), [0, 1]);
    // its first link already under the height: where that link is
    assert.deepEqual(sides([[-0.8, TUCK_BEHIND + 0.01]]), [1]);
    assert.deepEqual(sides([[-0.8, TUCK_BEHIND - 0.01]]), [-1]);
});

test("a chain right at the face does not flicker between its sides", () => {
    const y = -1;
    // new to that height: behind from TUCK_BEHIND on
    assert.equal(sideOf(null, y, TUCK_BEHIND + 0.01), 1);
    assert.equal(sideOf(null, y, TUCK_BEHIND - 0.01), -1);
    // in front a moment ago: stays in front until it is SIDE_SLACK past that
    assert.equal(sideOf(null, y, TUCK_BEHIND + SIDE_SLACK - 0.01, -1), -1);
    assert.equal(sideOf(null, y, TUCK_BEHIND + SIDE_SLACK + 0.01, -1), 1);
    // behind a moment ago: stays behind likewise
    assert.equal(sideOf(null, y, TUCK_BEHIND - SIDE_SLACK + 0.01, 1), 1);
    assert.equal(sideOf(null, y, TUCK_BEHIND - SIDE_SLACK - 0.01, 1), -1);
    // (the side of the link it hangs from wins over its own)
    assert.equal(sideOf({ y: -0.8, z: 0.9, side: 1 }, y, -2, -1), 1);
});

test("what is behind the face is drawn well behind it, what is in front well in front, and nothing else is moved", () => {
    const same = (got: number, want: number): void => assert.ok(near(got, want, 1e-12), `${got} is not ${want}`);
    // not taken to a side (yet): where it is
    for (const z of [-2, -0.1, 0, 0.2, 3]) assert.equal(drawnAt(z, 0), z);
    // behind: at least TUCK_TO behind the face (where the window hides it), never pulled forward
    same(drawnAt(-0.4, 1), TUCK_TO);
    same(drawnAt(0.2, 1), TUCK_TO);
    same(drawnAt(TUCK_TO + 1, 1), TUCK_TO + 1);
    // in front: at least SHOW_TO in front of it, never pushed back
    same(drawnAt(0.8, -1), -SHOW_TO);
    same(drawnAt(-0.1, -1), -SHOW_TO);
    same(drawnAt(-SHOW_TO - 1, -1), -SHOW_TO - 1);
    // on its way there: in between, further the further along (and past 1 is 1)
    let last = -0.4;
    for (const t of [0.1, 0.3, 0.5, 0.7, 0.9, 1]) {
        const z = drawnAt(-0.4, t);
        assert.ok(z > last && z <= TUCK_TO + 1e-12, `t ${t}: ${z}`);
        last = z;
    }
    last = 0.8;
    for (const t of [-0.1, -0.3, -0.5, -0.7, -0.9, -1]) {
        const z = drawnAt(0.8, t);
        assert.ok(z < last && z >= -SHOW_TO - 1e-12, `t ${t}: ${z}`);
        last = z;
    }
    same(drawnAt(-0.4, 5), TUCK_TO);
    same(drawnAt(0.8, -5), -SHOW_TO);
});

test("only what hangs from her hips and waist is looked after: hair, a bow at her neck and sleeves are left alone", () => {
    // (the bone a piece hangs from, then that bone's ancestors)
    assert.equal(hangsFromUpperBody(["上半身", "センター", "全ての親"]), false, "her straps and ribbon hang from 上半身");
    assert.equal(hangsFromUpperBody(["下半身", "センター", "全ての親"]), false, "her skirt");
    assert.equal(hangsFromUpperBody(["左足", "下半身", "センター"]), false);
    assert.equal(hangsFromUpperBody(["頭", "首", "上半身2", "上半身", "センター"]), true, "hair");
    assert.equal(hangsFromUpperBody(["NeckBow_ROOT", "首", "上半身2", "上半身"]), true, "the bow at her neck");
    assert.equal(hangsFromUpperBody(["上半身2", "上半身", "センター"]), true, "her chest");
    assert.equal(hangsFromUpperBody(["上半身１", "上半身"]), true);
    assert.equal(hangsFromUpperBody(["左手首", "左ひじ", "左腕", "左肩", "上半身2", "上半身"]), true, "the flower on her wrist");
    assert.equal(hangsFromUpperBody(["右腕捩", "右腕", "右肩"]), true);
    assert.equal(hangsFromUpperBody([]), false);
});
