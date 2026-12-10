import { describe, expect, it } from "vitest";

import { windDirection, windPush } from "../../src/renderer/src/study/wind";

describe("the wind on the terrace", () => {
    it("blows from where it comes from: off the sea (the west) toward the house, app -Z", () => {
        const w = windDirection(270);
        expect(w.x).toBeCloseTo(0, 6);
        expect(w.z).toBeCloseTo(-1, 6);
        // from the north (Blender -X): toward Blender +X = app -X
        const n = windDirection(0);
        expect(n.x).toBeCloseTo(-1, 6);
        expect(n.z).toBeCloseTo(0, 6);
    });
    it("pushes harder the stronger it is, never throwing her hair straight out", () => {
        expect(windPush(0)).toBe(0);
        expect(windPush(3)).toBeGreaterThan(0.1);
        expect(windPush(8)).toBeGreaterThan(windPush(3));
        expect(windPush(60)).toBe(0.42);
    });
});
