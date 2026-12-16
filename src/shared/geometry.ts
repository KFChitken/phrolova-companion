// Pure screen geometry for the pet window: where she may stand, where she lands after a fall, and keeping her on a
// connected display. No Electron imports, so it can be unit-tested with plain Node (see tests/).

export interface Rect {
    x: number;
    y: number;
    width: number;
    height: number;
}

/** Another app's window, as macOS reports it (screen coordinates, front-to-back order) */
export interface ScreenWindow extends Rect {
    id: number;
    /** Name of the app that owns it (for the log; she is told which app's window she sits on only where 「她能看到的」 lets her) */
    app?: string;
}

/** What she is standing on */
/**
 * What she stands or sits on: the bottom of the screen, a window's top (her own platform's too), or her lycoris wand
 * (shared/wand.ts), which goes wherever she goes: nothing under it to watch
 */
export type Perch = { kind: "ground" } | { kind: "window"; id: number; bounds: Rect } | { kind: "wand" };

export interface Landing {
    /** Screen y of the surface under her feet */
    footY: number;
    perch: Perch;
}

/** Her feet must be this far inside a window's left/right edges to stand on it */
const EDGE_MARGIN = 6;

function contains(r: Rect, x: number, y: number): boolean {
    return x >= r.x && x < r.x + r.width && y >= r.y && y < r.y + r.height;
}

/** The default spot: bottom-right corner of a work area (the screen minus menu bar and Dock) */
export function defaultPetPosition(size: { width: number; height: number }, workArea: Rect): { x: number; y: number } {
    return { x: workArea.x + workArea.width - size.width - 40, y: workArea.y + workArea.height - size.height };
}

/** True if the middle of the pet window is on one of the displays (so she is not lost after a screen is unplugged) */
export function isOnSomeDisplay(bounds: Rect, displays: Rect[]): boolean {
    const cx = bounds.x + bounds.width / 2;
    const cy = bounds.y + bounds.height / 2;
    return displays.some((d) => contains(d, cx, cy));
}

/**
 * Is the top edge of `windows[index]` visible at x, i.e. not covered by a window in front of it?
 * `windows` is front-to-back.
 */
function topEdgeVisible(windows: ScreenWindow[], index: number, x: number): boolean {
    const w = windows[index]!;
    for (let i = 0; i < index; i++) if (contains(windows[i]!, x, w.y + 1)) return false;
    return true;
}

/**
 * Find the first surface her feet cross while moving down from `fromFootY` to `toFootY` at horizontal position
 * `centerX`: the top edge of a visible window under her, or the bottom of the work area (above the Dock).
 * Windows whose top edge would put her head above `screenTop` are skipped (e.g. maximised windows).
 * Returns null if nothing is crossed.
 */
export function findLanding(opts: {
    centerX: number;
    fromFootY: number;
    toFootY: number;
    /** Distance from the top of the pet window to her feet */
    footOffset: number;
    windows: ScreenWindow[];
    workArea: Rect;
    screenTop: number;
    /** A window she does not land on (the one she hops down from, in front of it); it still covers what is behind it */
    skip?: number;
}): Landing | null {
    const { centerX, fromFootY, toFootY, footOffset, windows, workArea, screenTop, skip } = opts;
    const ground = workArea.y + workArea.height;
    // Already at or below the ground (e.g. dragged over the Dock): stand on the ground right away
    if (fromFootY >= ground) return { footY: ground, perch: { kind: "ground" } };

    let best: Landing | null = null;
    windows.forEach((w, i) => {
        const top = w.y;
        if (skip !== undefined && w.id === skip) return;
        if (centerX < w.x + EDGE_MARGIN || centerX > w.x + w.width - EDGE_MARGIN) return;
        if (top < fromFootY - 1 || top > toFootY) return;
        if (top >= ground) return;
        if (top - footOffset < screenTop) return;
        if (!topEdgeVisible(windows, i, centerX)) return;
        if (!best || top < best.footY) best = { footY: top, perch: { kind: "window", id: w.id, bounds: { ...w } } };
    });
    if (best) return best;
    if (ground >= fromFootY - 1 && ground <= toFootY) return { footY: ground, perch: { kind: "ground" } };
    return null;
}

/** The window went at least this far (screen points) before she starts to go with the pointer (see carriedByHand) */
export const HAND_MIN_PX = 3;
/** …and it and the pointer went the same way within this (points: the pointer is read a moment after the list) */
export const HAND_SLACK_PX = 8;
/** …or within this share of how far the pointer went, if that is more (a fast drag is read a few points apart) */
export const HAND_SLACK_SHARE = 0.25;

/**
 * Whether the window she is on is being dragged by hand. The window list is only read every so often (QUICK_MS at
 * best, see windowWatcher.ts), and going after it alone she slid behind a window that was shaken, and was off its end
 * when the shake turned; the pointer can be read whenever she likes. `moved`: how far she has to go with the window
 * since the list was last read; `hand`: how far the pointer went meanwhile; `down`: whether the left button is down
 * (null: not known). `already`: she was going with the pointer (a window held still is still in your hand).
 */
export function carriedByHand(moved: { x: number; y: number }, hand: { x: number; y: number }, down: boolean | null, already = false): boolean {
    if (down !== true) return false;
    if (!already && Math.hypot(moved.x, moved.y) < HAND_MIN_PX) return false;
    const slack = Math.max(HAND_SLACK_PX, HAND_SLACK_SHARE * Math.hypot(hand.x, hand.y));
    return Math.hypot(moved.x - hand.x, moved.y - hand.y) <= slack;
}

export type PerchUpdate =
    /** Still standing there; move the pet by (dx, dy) to follow the window */
    | { kind: "stay"; dx: number; dy: number; perch: Perch }
    /** The window is gone, minimised, covered or no longer under her: fall from where she is */
    | { kind: "fall" };

/**
 * Check the window she stands on against a fresh window list. `need`: sitting on its edge she needs this much of it
 * to each side of her middle (px); when the window got narrower and is still wide enough for that, she moves along to
 * the part that is left instead of falling off its end.
 */
export function updatePerch(perch: Perch, windows: ScreenWindow[], centerX: number, need = 0): PerchUpdate {
    if (perch.kind !== "window") return { kind: "stay", dx: 0, dy: 0, perch };
    const index = windows.findIndex((w) => w.id === perch.id);
    if (index < 0) return { kind: "fall" };
    const w = windows[index]!;
    const dy = w.y - perch.bounds.y;
    let x = centerX + (w.x - perch.bounds.x);
    if (need > 0 && w.width >= 2 * need) x = Math.min(Math.max(x, w.x + need), w.x + w.width - need);
    if (x < w.x + EDGE_MARGIN || x > w.x + w.width - EDGE_MARGIN) return { kind: "fall" };
    if (!topEdgeVisible(windows, index, x)) return { kind: "fall" };
    return { kind: "stay", dx: x - centerX, dy, perch: { kind: "window", id: w.id, bounds: { ...w } } };
}
