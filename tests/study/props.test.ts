// The study's cup: its body and handle are measured from its points, so her hand can wrap round the body and keep
// clear of the handle.
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { describe, expect, test } from "vitest";

import { measureCup } from "../../src/renderer/src/study/props";

/** A mug: a cylinder (radius r, height h) standing at `at`, with a loop of a handle sticking out `reach` along `dir` */
function mug(at: Vector3, r: number, h: number, dir: Vector3 | null, reach = 0.35): Vector3[] {
    const pts: Vector3[] = [];
    for (let i = 0; i < 32; i++) {
        const a = (i / 32) * Math.PI * 2;
        for (const y of [0, h * 0.5, h]) pts.push(new Vector3(at.x + r * Math.cos(a), at.y + y, at.z + r * Math.sin(a)));
    }
    if (dir) {
        for (let i = 0; i <= 12; i++) {
            const a = (i / 12) * Math.PI;
            const out = r + reach * Math.sin(a);
            pts.push(new Vector3(at.x + dir.x * out, at.y + h * 0.5 + h * 0.25 * Math.cos(a), at.z + dir.z * out));
        }
    }
    return pts;
}

describe("measureCup", () => {
    test("finds the body's axis, radius and the handle's way and reach", () => {
        const at = new Vector3(2, 1, 3);
        const dir = new Vector3(0.6, 0, -0.8);
        const m = measureCup(mug(at, 0.5, 1.1, dir), 1, 2.1);
        expect(Vector3.Distance(m.bottom, at)).toBeLessThan(1e-6);
        expect(m.r).toBeCloseTo(0.5, 2);
        expect(m.handle).not.toBeNull();
        expect(Vector3.Dot(m.handle!, dir)).toBeGreaterThan(0.99);
        expect(m.reach).toBeCloseTo(0.35, 2);
    });

    test("a cup without a handle has none", () => {
        const m = measureCup(mug(new Vector3(0, 0, 0), 0.4, 1, null), 0, 1);
        expect(m.handle).toBeNull();
        expect(m.reach).toBe(0);
        expect(m.r).toBeCloseTo(0.4, 2);
    });
});
