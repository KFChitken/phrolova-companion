// The page she turns in her open book: where it lies (measured from the book's points), and how it bends as she
// lifts it by its corner, carries it over and lets it fall, keeping its size and staying off the pages under it.
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Scene } from "@babylonjs/core/scene";
import { afterAll, describe, expect, test } from "vitest";

import { type LeafShape, makeLeaf, measureLeaf } from "../../src/renderer/src/study/page";

/** An open book's points: two halves of pages rising `tilt` from a spine at `centre` (height y0), across +X */
function openBook(centre: Vector3, y0: number, w: number, h: number, tilt: number): Vector3[] {
    const pts: Vector3[] = [];
    for (let i = 0; i <= 40; i++) {
        const a = (i / 40) * (w / 2);
        for (let j = 0; j <= 10; j++) {
            const b = (j / 10 - 0.5) * h;
            for (const side of [1, -1]) {
                pts.push(new Vector3(centre.x + side * a, y0 + a * Math.tan(tilt), centre.z + b));
                // the cover under the pages
                pts.push(new Vector3(centre.x + side * a, y0 - 0.1, centre.z + b));
            }
        }
    }
    return pts;
}

describe("measureLeaf", () => {
    test("finds the spine's height on top of the pages and how steeply each half rises", () => {
        const centre = new Vector3(1, 0, -2);
        const tilt = (6 * Math.PI) / 180;
        const s = measureLeaf(openBook(centre, 0.4, 2.6, 1.9, tilt), new Vector3(1, 0.3, -2), new Vector3(1, 0, 0), 2.6, 1.9);
        expect(s.hinge.y).toBeCloseTo(0.4, 2);
        expect(s.hinge.x).toBeCloseTo(1, 6);
        expect(s.slope[0]).toBeCloseTo(tilt, 2);
        expect(s.slope[1]).toBeCloseTo(tilt, 2);
        // a page is a little smaller than its cover, along the spine at right angles to across
        expect(s.w).toBeLessThan(1.3);
        expect(s.h).toBeLessThan(1.9);
        expect(Math.abs(Vector3.Dot(s.along, s.across))).toBeLessThan(1e-9);
    });
});

describe("the turning page", () => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    afterAll(() => engine.dispose());
    const shape: LeafShape = {
        hinge: new Vector3(0, 1, 0),
        across: new Vector3(1, 0, 0),
        along: new Vector3(0, 0, 1),
        w: 1.2,
        h: 1.8,
        slope: [0.1, 0.1]
    };
    const leaf = makeLeaf(scene, shape, null, null);
    const pointsOf = (): Vector3[] => {
        const p = leaf.mesh.getVerticesData("position")!;
        const out: Vector3[] = [];
        for (let k = 0; k < p.length / 2; k += 3) out.push(new Vector3(p[k]!, p[k + 1]!, p[k + 2]!));
        return out;
    };

    test("is hidden until she turns a page, and hidden again after", () => {
        expect(leaf.mesh.isEnabled()).toBe(false);
        leaf.set({ chord: 1, bend: 0.5, lag: 0.3 }, 1, 1);
        expect(leaf.mesh.isEnabled()).toBe(true);
        leaf.set(null, 1, 1);
        expect(leaf.mesh.isEnabled()).toBe(false);
    });

    test("lies on the right-hand pages at the start and on the left-hand ones at the end", () => {
        leaf.set({ chord: 0, bend: 0, lag: 0 }, 1, 1);
        const start = leaf.corner("near");
        expect(start.x).toBeCloseTo(1.2 * Math.cos(0.1), 3);
        leaf.set({ chord: Math.PI, bend: 0, lag: 0 }, 1, 1);
        const end = leaf.corner("near");
        expect(end.x).toBeCloseTo(-1.2 * Math.cos(0.1), 3);
        // the corner she pinches is the end of the spine on `near`'s side
        expect(end.z).toBeCloseTo(0.9, 6);
        // turning the other way (a book lying the other way round her)
        leaf.set({ chord: 0, bend: 0, lag: 0 }, -1, -1);
        expect(leaf.corner("near").x).toBeLessThan(-1);
        expect(leaf.corner("near").z).toBeCloseTo(-0.9, 6);
    });

    test("keeps its size however it bends, and never dips into the pages", () => {
        for (let t = 0; t <= 1; t += 0.05) {
            const chord = t * Math.PI;
            for (const pose of [
                { chord, bend: 0.9, lag: 0.45 },
                { chord, bend: -0.8, lag: 0 }
            ]) {
                leaf.set(pose, 1, 1);
                const pts = pointsOf();
                for (let j = 0; j <= 6; j++) {
                    let len = 0;
                    for (let i = 0; i < 14; i++) len += Vector3.Distance(pts[j * 15 + i]!, pts[j * 15 + i + 1]!);
                    expect(len).toBeCloseTo(1.2, 6);
                    for (let i = 0; i <= 14; i++) {
                        const p = pts[j * 15 + i]!;
                        const out = Math.abs(p.x);
                        // the pages rise 0.1 rad from the spine on each side
                        expect(p.y - 1).toBeGreaterThan(out * Math.tan(0.1) - 1e-6);
                    }
                }
            }
        }
    });

    test("lifted by its corner, the near corner leads the far one; falling, its edge trails", () => {
        leaf.set({ chord: 1.2, bend: 0.9, lag: 0.45 }, 1, 1);
        const near = leaf.corner("near");
        const far = leaf.corner("far");
        // further round the spine (higher, nearer the middle) is further turned
        expect(Math.atan2(near.y - 1, near.x)).toBeGreaterThan(Math.atan2(far.y - 1, far.x));
        leaf.set({ chord: 2.4, bend: -0.8, lag: 0 }, 1, 1);
        const pts = pointsOf();
        const spineSide = Math.atan2(pts[3]!.y - 1, pts[3]!.x);
        const edge = leaf.corner("near");
        expect(Math.atan2(edge.y - 1, edge.x)).toBeLessThan(spineSide);
    });
});
