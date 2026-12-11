import { describe, expect, it } from "vitest";

import { BUBBLE_WINDOW, fallbackAnchor, placeBubble, TAIL } from "../../src/shared/bubble";

const area = { x: 0, y: 25, width: 1440, height: 875 };
const pet = { x: 600, y: 300, width: 340, height: 600 };
const anchor = { x: 170, y: 60, r: 55 };
const box = { width: 180, height: 60 };

/** The bubble box on screen for a placement */
function boxRect(p: { x: number; y: number; side: "left" | "right" }, size = box) {
    const tip = tipOf(p);
    const bottom = tip.y - TAIL.dy;
    const left = p.side === "right" ? tip.x + TAIL.dx : tip.x - TAIL.dx - size.width;
    return { left, right: left + size.width, top: bottom - size.height, bottom };
}

/** Where the tail's tip ends up on screen */
function tipOf(p: { x: number; y: number; side: "left" | "right" }) {
    return {
        x: p.side === "right" ? p.x + TAIL.tipX : p.x + BUBBLE_WINDOW.width - TAIL.tipX,
        y: p.y + BUBBLE_WINDOW.height - TAIL.tipY
    };
}

describe("placeBubble", () => {
    it("puts the tail's tip beside her mouth and the bubble above and to the right of it", () => {
        const p = placeBubble({ pet, anchor, area, box, side: null });
        expect(p.side).toBe("right");
        expect(tipOf(p)).toEqual({ x: pet.x + anchor.x + anchor.r, y: pet.y + anchor.y });
        const b = boxRect(p);
        // clear of her face: the box starts beyond the tail gap and ends above her mouth
        expect(b.left).toBeGreaterThan(pet.x + anchor.x + anchor.r);
        expect(b.bottom).toBeLessThan(pet.y + anchor.y);
    });

    it("moves to the left near the right edge of the screen, and back only when the left no longer fits", () => {
        const nearRight = { ...pet, x: area.width - 260 };
        const p = placeBubble({ pet: nearRight, anchor, area, box, side: "right" });
        expect(p.side).toBe("left");
        expect(tipOf(p)).toEqual({ x: nearRight.x + anchor.x - anchor.r, y: nearRight.y + anchor.y });
        expect(boxRect(p).right).toBeLessThan(nearRight.x + anchor.x - anchor.r);
        // in the middle of the screen it stays on the left (no flip-flopping)
        expect(placeBubble({ pet, anchor, area, box, side: "left" }).side).toBe("left");
        // at the left edge it comes back to the right
        expect(placeBubble({ pet: { ...pet, x: -100 }, anchor, area, box, side: "left" }).side).toBe("right");
    });

    it("on a screen too narrow for either side, takes the roomier side and stays on the screen", () => {
        const tiny = { x: 0, y: 0, width: 400, height: 800 };
        const wide = { width: 226, height: 60 };
        const p = placeBubble({ pet: { ...pet, x: 0 }, anchor, area: tiny, box: wide, side: null });
        expect(p.side).toBe("right");
        expect(boxRect(p, wide).right).toBe(tiny.width);
    });

    it("never places the window at -0 (Electron refuses it): she walks right up to the left edge", () => {
        const p = placeBubble({ pet: { ...pet, x: TAIL.tipX - anchor.x - anchor.r - 0.3 }, anchor, area, box, side: "right" });
        expect(p.side).toBe("right");
        expect(Object.is(p.x, -0)).toBe(false);
        expect(p.x).toBe(0);
    });

    it("moves down near the top of the screen so the whole bubble is visible", () => {
        const high = { ...pet, y: 0 };
        const p = placeBubble({ pet: high, anchor, area, box, side: null });
        expect(boxRect(p).top).toBe(area.y);
    });

    it("works on a second screen to the left of the main one", () => {
        const second = { x: -1920, y: 0, width: 1920, height: 1080 };
        const p = placeBubble({ pet: { ...pet, x: -1000 }, anchor, area: second, box, side: null });
        expect(p.side).toBe("right");
        expect(tipOf(p).x).toBe(-1000 + anchor.x + anchor.r);
    });

    it("has a fallback position when no model is loaded", () => {
        const a = fallbackAnchor({ width: 340, height: 600 });
        expect(a.x).toBe(170);
        expect(a.y).toBeGreaterThan(0);
        expect(a.r).toBeGreaterThan(0);
    });
});
