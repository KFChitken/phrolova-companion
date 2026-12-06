// Several people on the workshop's stage: where the quick line-ups put them, which way they face (checked against
// how Babylon turns the model), and settings from before there could be more than one.
import { Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { describe, expect, test } from "vitest";

import { facing, HOME_PLACE, lineUp, MAX_CAST, nextSpot, normalizePlacement, wrapYaw, yawToward } from "../../src/shared/cast";
import { normalizeWorkshop } from "../../src/shared/workshop";

const H = 18.6; // Phrolova's head height
const dist = (a: { x: number; z: number }, b: { x: number; z: number }): number => Math.hypot(a.x - b.x, a.z - b.z);
/** How well `p` faces the point `q`: 1 = straight at it */
const facesToward = (p: { x: number; z: number; yaw: number }, q: { x: number; z: number }): number => {
    const f = facing(p.yaw);
    const d = dist(p, q);
    return (f.x * (q.x - p.x) + f.z * (q.z - p.z)) / d;
};

describe("which way she faces", () => {
    test("yaw 0 faces the front (-z), 90 faces +x; yawToward is the way back", () => {
        expect(facing(0).x).toBeCloseTo(0, 9);
        expect(facing(0).z).toBeCloseTo(-1, 9);
        expect(facing(90).x).toBeCloseTo(1, 9);
        expect(yawToward({ x: 0, z: 0 }, { x: 5, z: 0 })).toBeCloseTo(90, 9);
        expect(yawToward({ x: 0, z: 0 }, { x: 0, z: 5 })).toBeCloseTo(180, 9);
        expect(yawToward({ x: 2, z: 3 }, { x: 2, z: 3 })).toBe(0);
        for (const yaw of [-170, -90, -30, 0, 45, 135, 180]) {
            const f = facing(yaw);
            expect(yawToward({ x: 0, z: 0 }, f)).toBeCloseTo(wrapYaw(yaw), 6);
        }
    });

    test("the model turned the way the scene turns it faces where facing() says", () => {
        // scene.place(): rotationQuaternion = RotationAxis(up, -yaw); a model faces -z when not turned
        for (const yaw of [-120, -45, 0, 30, 90, 160]) {
            const q = Quaternion.RotationAxis(Vector3.Up(), (-yaw * Math.PI) / 180);
            const v = new Vector3(0, 0, -1).applyRotationQuaternion(q);
            const f = facing(yaw);
            expect(v.x).toBeCloseTo(f.x, 6);
            expect(v.z).toBeCloseTo(f.z, 6);
        }
    });

    test("yaw is folded into (-180, 180]", () => {
        expect(wrapYaw(190)).toBe(-170);
        expect(wrapYaw(-180)).toBe(180);
        expect(wrapYaw(720)).toBe(0);
        expect(wrapYaw(Number.NaN)).toBe(0);
    });
});

describe("line-ups", () => {
    test("side by side: a row across the front, evenly spaced, all facing the front", () => {
        const row = lineUp("row", 3, H);
        expect(row.map((p) => p.yaw)).toEqual([0, 0, 0]);
        expect(row.map((p) => p.z)).toEqual([0, 0, 0]);
        expect(row[1]!.x).toBeCloseTo(0, 6);
        expect(row[2]!.x - row[1]!.x).toBeCloseTo(row[1]!.x - row[0]!.x, 6);
        expect(row[1]!.x - row[0]!.x).toBeGreaterThan(5); // shoulders do not touch
    });

    test("face to face: two people turned to each other, an arm's length or so apart", () => {
        const [a, b] = lineUp("face", 2, H);
        expect(facesToward(a!, b!)).toBeGreaterThan(0.999);
        expect(facesToward(b!, a!)).toBeGreaterThan(0.999);
        expect(dist(a!, b!)).toBeGreaterThan(6);
        expect(dist(a!, b!)).toBeLessThan(12);
        expect(a!.x).toBeLessThan(b!.x); // the first one on the left
    });

    test("in a circle: everyone faces the middle, nobody stands on someone else", () => {
        for (let n = 2; n <= MAX_CAST; n++) {
            const ring = lineUp("circle", n, H);
            for (const p of ring) expect(facesToward(p, { x: 0, z: 0 })).toBeGreaterThan(0.999);
            for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) expect(dist(ring[i]!, ring[j]!)).toBeGreaterThan(5);
            // nobody with her back straight at the camera (the front is -z)
            for (const p of ring) expect(p.yaw === 180 && p.z < 0).toBe(false);
        }
    });

    test("where the motions put them: everyone at the centre, unturned", () => {
        expect(lineUp("motion", 3, H)).toEqual([HOME_PLACE, HOME_PLACE, HOME_PLACE]);
    });

    test("someone joining stands to the right of the others", () => {
        expect(nextSpot([], H)).toEqual(HOME_PLACE);
        const p = nextSpot([{ x: 0, z: 0, yaw: 0 }, { x: 8, z: 2, yaw: 40 }], H);
        expect(p.x).toBeGreaterThan(8 + 5);
        expect(p.yaw).toBe(0);
    });
});

describe("settings", () => {
    test("settings from before (one model) become a stage with her on it, her work kept", () => {
        const pose = { bones: { 左腕: { r: [0, 0, 0.5, 0.866] } }, morphs: { 笑い: 0.5 } };
        const s = normalizeWorkshop({
            modelPath: "/m/弗洛洛.pmx",
            gaze: "camera",
            pose,
            timeline: { keys: [{ frame: 0, pose, ease: "linear" }], loop: false, speed: 0.5 },
            motionName: "打招呼"
        });
        expect(s.cast).toHaveLength(1);
        const m = s.cast[0]!;
        expect(m.path).toBe("/m/弗洛洛.pmx");
        expect(m.gaze).toBe("camera");
        expect(m.place).toEqual(HOME_PLACE);
        expect(m.hidden).toBe(false);
        expect(m.pose?.morphs["笑い"]).toBe(0.5);
        expect(m.timeline.keys).toHaveLength(1);
        expect(m.timeline.speed).toBe(0.5);
        expect(m.motionName).toBe("打招呼");
        expect(s.selected).toBe(0);
        expect("modelPath" in s).toBe(false);
    });

    test("a stage from disk is cleaned: at most four, broken entries dropped, spots and gazes checked", () => {
        const s = normalizeWorkshop({
            cast: [
                { path: "/a.pmx", place: { x: 3, z: "far", yaw: 270 }, gaze: "other" },
                { path: "" },
                "nonsense",
                { path: "/b.pmx", gaze: "sideways", hidden: true },
                { path: "/c.pmx" },
                { path: "/d.pmx" },
                { path: "/e.pmx" }
            ],
            selected: 9
        });
        expect(s.cast.map((m) => m.path)).toEqual(["/a.pmx", "/b.pmx", "/c.pmx", "/d.pmx"]);
        expect(s.cast[0]!.place).toEqual({ x: 3, z: 0, yaw: -90 });
        expect(s.cast[0]!.gaze).toBe("other");
        expect(s.cast[1]!.gaze).toBe("fixed");
        expect(s.cast[1]!.hidden).toBe(true);
        expect(s.cast[2]!.pose).toBeNull();
        expect(s.selected).toBe(3);
        expect(normalizeWorkshop({}).cast).toEqual([]);
    });

    test("spots out of the world are pulled back", () => {
        expect(normalizePlacement({ x: 1e9, z: -1e9, yaw: 3600 })).toEqual({ x: 500, z: -500, yaw: 0 });
        expect(normalizePlacement(null)).toEqual(HOME_PLACE);
    });
});
