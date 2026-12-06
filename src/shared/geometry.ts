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
    /** Name of the app that owns it (for the log only) */
    app?: string;
}

/** What she is standing on */
export type Perch = { kind: "ground" } | { kind: "window"; id: number; bounds: Rect };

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
}): Landing | null {
    const { centerX, fromFootY, toFootY, footOffset, windows, workArea, screenTop } = opts;
    const ground = workArea.y + workArea.height;
    // Already at or below the ground (e.g. dragged over the Dock): stand on the ground right away
    if (fromFootY >= ground) return { footY: ground, perch: { kind: "ground" } };

    let best: Landing | null = null;
    windows.forEach((w, i) => {
        const top = w.y;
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

export type PerchUpdate =
    /** Still standing there; move the pet by (dx, dy) to follow the window */
    | { kind: "stay"; dx: number; dy: number; perch: Perch }
    /** The window is gone, minimised, covered or no longer under her: fall from where she is */
    | { kind: "fall" };

/** Check the window she stands on against a fresh window list */
export function updatePerch(perch: Perch, windows: ScreenWindow[], centerX: number): PerchUpdate {
    if (perch.kind === "ground") return { kind: "stay", dx: 0, dy: 0, perch };
    const index = windows.findIndex((w) => w.id === perch.id);
    if (index < 0) return { kind: "fall" };
    const w = windows[index]!;
    const dx = w.x - perch.bounds.x;
    const dy = w.y - perch.bounds.y;
    const x = centerX + dx;
    if (x < w.x + EDGE_MARGIN || x > w.x + w.width - EDGE_MARGIN) return { kind: "fall" };
    if (!topEdgeVisible(windows, index, x)) return { kind: "fall" };
    return { kind: "stay", dx, dy, perch: { kind: "window", id: w.id, bounds: { ...w } } };
}
