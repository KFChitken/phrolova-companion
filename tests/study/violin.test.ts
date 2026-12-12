// Her violin in the study: which way the violin and its bow point, from their shapes, however they lie
import { Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { describe, expect, test } from "vitest";

import { bowPart, type Frame, frameQuaternion, heightsOf, principalFrame, violinPart } from "../../src/renderer/src/study/violin";

/** Points filling a box (a grid of n per side) */
function fill(min: [number, number, number], max: [number, number, number], n = 6): Vector3[] {
    const out: Vector3[] = [];
    for (let i = 0; i <= n; i++)
        for (let j = 0; j <= n; j++)
            for (let k = 0; k <= n; k++) out.push(new Vector3(min[0] + ((max[0] - min[0]) * i) / n, min[1] + ((max[1] - min[1]) * j) / n, min[2] + ((max[2] - min[2]) * k) / n));
    return out;
}

/** A turn and a place to put a shape somewhere odd (leaning on a stand, turned in the room) */
const turn = Quaternion.RotationYawPitchRoll(0.7, -0.3, 1.1);
const place = (pts: Vector3[]): Vector3[] => pts.map((p) => p.applyRotationQuaternion(turn).add(new Vector3(3, 9, -2)));
const toWorld = (f: Frame, v: Vector3): Vector3 => f.axes[0].scale(v.x).add(f.axes[1].scale(v.y)).add(f.axes[2].scale(v.z));

describe("her violin's shape", () => {
    test("main axes: the longest first, right-handed, its rotation turning its own space into the world's", () => {
        const pts = place(fill([0, -0.1, -0.02], [0.6, 0.1, 0.02]));
        const f = principalFrame(pts);
        expect(Math.abs(Vector3.Dot(f.axes[0], new Vector3(1, 0, 0).applyRotationQuaternion(turn)))).toBeGreaterThan(0.999);
        expect(Math.abs(Vector3.Dot(f.axes[1], new Vector3(0, 1, 0).applyRotationQuaternion(turn)))).toBeGreaterThan(0.999);
        expect(Vector3.Dot(Vector3.Cross(f.axes[0], f.axes[1]), f.axes[2])).toBeCloseTo(1);
        const q = frameQuaternion(f);
        expect(Vector3.Distance(new Vector3(1, 0, 0).applyRotationQuaternion(q), f.axes[0])).toBeLessThan(1e-6);
        expect(Vector3.Distance(new Vector3(0, 0, 1).applyRotationQuaternion(q), f.axes[2])).toBeLessThan(1e-6);
    });

    test("a violin: tail to scroll from its wide body, its strings where the fingerboard lies along the neck", () => {
        // its own space: tail at x 0, scroll at 0.59; strings on +z
        const own = [
            ...fill([0, -0.1, -0.02], [0.36, 0.1, 0.02]),
            ...fill([0.36, -0.015, -0.012], [0.59, 0.015, 0.012]),
            ...fill([0.25, -0.022, 0.012], [0.52, 0.022, 0.018])
        ];
        for (const flip of [1, -1]) {
            // the same violin the other way round in its file
            const pts = place(own.map((p) => new Vector3(p.x * flip, p.y, p.z * flip)));
            const f = principalFrame(pts);
            const part = violinPart([], pts, f);
            const along = new Vector3(flip, 0, 0).applyRotationQuaternion(turn);
            const strings = new Vector3(0, 0, flip).applyRotationQuaternion(turn);
            expect(Vector3.Dot(toWorld(f, part.axis), along)).toBeGreaterThan(0.99);
            expect(Vector3.Dot(toWorld(f, part.up), strings)).toBeGreaterThan(0.99);
            expect(part.length).toBeCloseTo(0.59, 2);
            // its grip is at its tail end
            const grip = f.centre.add(toWorld(f, part.grip));
            const tail = new Vector3(0.024 * flip, 0, 0).applyRotationQuaternion(turn).add(new Vector3(3, 9, -2));
            expect(Vector3.Distance(grip, tail)).toBeLessThan(0.02);
        }
    });

    test("a bow: its frog the end that sticks out to one side, the side its hair is on", () => {
        // its own space: frog end at x 0, tip at 0.75; the frog and hair on -y
        const own = [...fill([0, -0.004, -0.004], [0.75, 0.004, 0.004], 12), ...fill([0.02, -0.02, -0.005], [0.07, -0.004, 0.005]), ...fill([0.07, -0.019, -0.005], [0.73, -0.018, 0.005], 12)];
        const pts = place(own);
        const f = principalFrame(pts);
        const part = bowPart([], pts, f);
        expect(Vector3.Dot(toWorld(f, part.axis), new Vector3(1, 0, 0).applyRotationQuaternion(turn))).toBeGreaterThan(0.99);
        expect(Vector3.Dot(toWorld(f, part.up), new Vector3(0, -1, 0).applyRotationQuaternion(turn))).toBeGreaterThan(0.95);
        expect(part.length).toBeCloseTo(0.75, 2);
    });
});

describe("where her violin touches her", () => {
    test("its top and back near the tail end, from either end and either way up", () => {
        // its own space: a body 0.36 long and 4 cm deep, a neck on to 0.59; the tail end at x 0
        const own = [...fill([0, -0.1, -0.02], [0.36, 0.1, 0.02], 12), ...fill([0.36, -0.015, -0.012], [0.59, 0.015, 0.012], 12)];
        for (const flipX of [1, -1])
            for (const flipZ of [1, -1]) {
                const pts = own.map((p) => new Vector3(p.x * flipX, p.y, p.z * flipZ));
                const h = heightsOf(pts, { meshes: [], axis: new Vector3(flipX, 0, 0), up: new Vector3(0, 0, flipZ), grip: Vector3.Zero(), length: 0.59 });
                expect(h.fromTail(0.03 * flipX)).toBeCloseTo(0.03 / 0.59, 3);
                const c = h.at(0.06 * flipX, 0)!;
                expect(c.top).toBeCloseTo(0.02, 3);
                expect(c.back).toBeCloseTo(-0.02, 3);
                // its own z the right way up: a point 1 cm over its top is 1 cm over it
                expect(0.03 * flipZ * h.up - c.top).toBeCloseTo(0.01, 3);
                // only the part near its tail is kept (where her jaw and her collarbone can be)
                expect(h.at(0.5 * flipX, 0)).toBeUndefined();
            }
    });
});
