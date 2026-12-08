// The study's cup: its body and handle are measured from its points, so her hand can wrap round the body and keep
// clear of the handle. Her pen: which end is its tip, how thick it is where she holds it, and where its clip is.
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { describe, expect, test } from "vitest";

import { measureCup, measurePen } from "../../src/renderer/src/study/props";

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

/** A pen along `axis` (its tip at the far end of `axis`): a cone to the tip, a grip, a thicker barrel, a clip along `clip` */
function pen(axis: Vector3, clip: Vector3 | null): Vector3[] {
    const side = Vector3.Cross(axis, Math.abs(axis.y) < 0.9 ? Vector3.Up() : Vector3.Right()).normalize();
    const up = Vector3.Cross(side, axis).normalize();
    const pts: Vector3[] = [];
    const ring = (t: number, r: number): void => {
        for (let i = 0; i < 24; i++) {
            const a = (i / 24) * Math.PI * 2;
            pts.push(axis.scale(t).add(side.scale(r * Math.cos(a))).add(up.scale(r * Math.sin(a))));
        }
    };
    // from the tip (t = +0.7) back to the end (t = -0.7)
    ring(0.7, 0.005);
    ring(0.62, 0.035);
    for (let t = 0.55; t > 0.2; t -= 0.05) ring(t, 0.04);
    for (let t = 0.2; t >= -0.65; t -= 0.05) ring(t, 0.046);
    ring(-0.7, 0.02);
    if (clip) for (let t = -0.6; t <= -0.1; t += 0.05) pts.push(axis.scale(t).add(clip.scale(0.07)));
    return pts;
}

describe("measurePen", () => {
    const axis = new Vector3(0.3, 0.1, -0.95).normalize();
    test("points its axis at the tip, whichever way it was found", () => {
        const pts = pen(axis, null);
        expect(Vector3.Dot(measurePen(pts, Vector3.Zero(), axis).axis, axis)).toBeGreaterThan(0.999);
        expect(Vector3.Dot(measurePen(pts, Vector3.Zero(), axis.negate()).axis, axis)).toBeGreaterThan(0.999);
    });

    test("measures its grip and its barrel, and finds its clip", () => {
        const clip = Vector3.Cross(axis, Vector3.Up()).normalize();
        const m = measurePen(pen(axis, clip), Vector3.Zero(), axis);
        expect(m.r).toBeCloseTo(0.04, 3);
        expect(m.R).toBeCloseTo(0.046, 3);
        expect(m.clip).not.toBeNull();
        expect(Vector3.Dot(m.clip!, clip)).toBeGreaterThan(0.99);
    });

    test("a pen without a clip has none", () => {
        expect(measurePen(pen(axis, null), Vector3.Zero(), axis).clip).toBeNull();
    });
});
