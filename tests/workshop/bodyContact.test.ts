import { Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { describe, expect, it } from "vitest";

import { contactPush } from "../../src/renderer/src/bodyContact";

describe("contact against a posed body section", () => {
    const radii = new Vector3(1, 2, 0.7);
    const center = new Vector3(1.8, 9.1, -2.5);
    const turn = Quaternion.RotationYawPitchRoll(0.9, -0.5, 0.2);
    const inverse = Quaternion.Inverse(turn);
    const radius = 0.23;
    const world = (local: Vector3) => local.applyRotationQuaternion(turn).add(center);

    it("moves a cuff out to the rotated surface by its own thickness", () => {
        for (const p of [new Vector3(0.7, 0.1, -0.5), Vector3.Zero(), new Vector3(-1.1, 0.02, 0)]) {
            const v = world(p);
            const correction = contactPush(v, radius, center, radii, turn, inverse);
            expect(correction).not.toBeNull();
            const moved = v.add(correction!).subtract(center).applyRotationQuaternion(inverse);
            const scaled = moved.divide(radii.add(new Vector3(radius, radius, radius)));
            expect(scaled.length()).toBeCloseTo(1, 5);
        }
    });

    it("leaves a hand a fraction outside the visible surface alone", () => {
        for (const p of [new Vector3(1.24, 0, 0), new Vector3(0, 0, -0.94), new Vector3(6, 4, 9)]) {
            expect(contactPush(world(p), radius, center, radii, turn, inverse)).toBeNull();
        }
    });
});
