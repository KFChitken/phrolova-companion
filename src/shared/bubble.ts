// Where the speech bubble goes on screen: beside her head, with its tail pointing at her mouth.
// Shared by the main process (which moves the bubble window) and the bubble page (which draws it).
import type { BubbleSide, HeadAnchor } from "./chat";

/** The transparent bubble window; the bubble sits near its bottom corner on her side and grows upward */
export const BUBBLE_WINDOW = { width: 260, height: 220 } as const;

/**
 * The tail's tip sits `tipX`/`tipY` pixels in from the window's bottom corner on her side (room for the shadow).
 * The bubble box starts `dx` pixels to the side of the tip and its bottom edge is `dy` pixels above it
 * (bubble.html draws it with the same numbers).
 */
export const TAIL = { tipX: 12, tipY: 12, dx: 8, dy: 13 } as const;

/** Room the box keeps from the window's other edges, for its shadow */
export const BOX_MARGIN = 14;

export interface Rect {
    x: number;
    y: number;
    width: number;
    height: number;
}

export interface Size {
    width: number;
    height: number;
}

/** Where her mouth is when no model is loaded (the empty-state hint is showing) */
export function fallbackAnchor(pet: Size): HeadAnchor {
    return { x: pet.width / 2, y: pet.height * 0.12, r: pet.width * 0.18 };
}

/**
 * The bubble window's top-left corner for a given head position.
 * - The bubble stays on its current side while it fits on the screen there; otherwise it moves to the other
 *   side; when neither side fits it takes the roomier one and slides back onto the screen.
 * - Near the top of the screen it moves down so the box stays visible.
 * @param pet the pet window's bounds on screen
 * @param anchor her mouth in the pet window, and how far from it the tail stops
 * @param area the work area of the screen she is on
 * @param box the bubble box's current size (as the bubble page measured it)
 * @param side the side it is on now (null: not shown yet; prefers the right)
 */
export function placeBubble(o: { pet: Rect; anchor: HeadAnchor; area: Rect; box: Size; side: BubbleSide | null }): {
    x: number;
    y: number;
    side: BubbleSide;
} {
    const { width: W, height: H } = BUBBLE_WINDOW;
    const boxW = Math.min(Math.max(o.box.width, 24), W - TAIL.tipX - TAIL.dx - BOX_MARGIN);
    const boxH = Math.min(Math.max(o.box.height, 24), H - TAIL.tipY - TAIL.dy - BOX_MARGIN);
    const left = o.area.x;
    const right = o.area.x + o.area.width;

    const tipX = (side: BubbleSide): number => o.pet.x + o.anchor.x + (side === "right" ? o.anchor.r : -o.anchor.r);
    const span = (side: BubbleSide): [number, number] => {
        const t = tipX(side);
        return side === "right" ? [t + TAIL.dx, t + TAIL.dx + boxW] : [t - TAIL.dx - boxW, t - TAIL.dx];
    };
    const fits = (side: BubbleSide): boolean => {
        const [a, b] = span(side);
        return a >= left && b <= right;
    };

    let side: BubbleSide = o.side ?? "right";
    if (!fits(side)) {
        const other: BubbleSide = side === "right" ? "left" : "right";
        if (fits(other)) side = other;
        else side = right - tipX("right") >= tipX("left") - left ? "right" : "left";
    }

    let x = side === "right" ? tipX(side) - TAIL.tipX : tipX(side) - (W - TAIL.tipX);
    const [a, b] = span(side);
    if (a < left) x += left - a;
    else if (b > right) x -= b - right;

    const tipY = o.pet.y + o.anchor.y;
    let y = tipY - (H - TAIL.tipY);
    const boxTop = tipY - TAIL.dy - boxH;
    if (boxTop < o.area.y) y += o.area.y - boxTop;

    // `|| 0`: never -0, which Electron refuses as a window position
    return { x: Math.round(x) || 0, y: Math.round(y) || 0, side };
}
