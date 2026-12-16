// Sizing the pet window to the model. The size presets (S / M / L) fix how big she is on screen: the preset height
// is her own height (the head bone, see stage.ts frameCamera) plus a small margin. A model with wings, a tall crown or
// hair reaching past her hands would be cut off by a window of that shape, so the window grows around whatever pokes
// out, at the same scale. No Electron or Babylon imports, so it can be unit-tested with plain Node (see tests/).

/** How far a model reaches, measured from her posed vertices (scene units, feet at y = 0) */
export interface ModelExtent {
    /** Highest point */
    top: number;
    /** Lowest point (below 0 when something hangs below her feet) */
    bottom: number;
    /** Farthest point from the vertical axis she turns around, so turning her never cuts anything off */
    radius: number;
    /** Her own height as the size presets measure it */
    body: number;
}

/** The part of the scene the window shows: from `bottom` to `top`, and `half` to each side of her axis */
export interface PetFrame {
    top: number;
    bottom: number;
    half: number;
}

export interface PetFit {
    width: number;
    height: number;
    /** null: the plain preset framing (no measurement yet) */
    frame: PetFrame | null;
}

/** The preset framing shows 3% of her height below her feet and above her head (stage.ts frameCamera) */
const BASE_MARGIN = 0.03;
/** Room around a part that pokes out of the preset framing: swaying, physics, breathing (fraction of her height) */
const MARGIN = 0.05;
/** The window never takes more of the screen than this */
const MAX_SCREEN = 0.92;

/**
 * The window size and framing for a model: the preset framing, grown wherever the model reaches past it.
 * If that would not fit on the screen, everything is scaled down together (she is drawn smaller).
 */
export function fitPetWindow(extent: ModelExtent | null, preset: { width: number; height: number }, screen: { width: number; height: number }): PetFit {
    if (!extent || !(extent.body > 0) || ![extent.top, extent.bottom, extent.radius].every(Number.isFinite)) {
        return { width: preset.width, height: preset.height, frame: null };
    }
    const body = extent.body;
    const baseTop = body * (1 + BASE_MARGIN);
    const baseBottom = -body * BASE_MARGIN;
    const baseHalf = ((preset.width / preset.height) * (body * (1 + 2 * BASE_MARGIN))) / 2;
    const m = body * MARGIN;
    // grow only where something actually pokes out, so an ordinary model keeps the preset shape
    const top = extent.top > baseTop ? extent.top + m : baseTop;
    const bottom = extent.bottom < baseBottom ? extent.bottom - m : baseBottom;
    const half = extent.radius > baseHalf ? extent.radius + m : baseHalf;

    const pxPerUnit = preset.height / (baseTop - baseBottom);
    let width = 2 * half * pxPerUnit;
    let height = (top - bottom) * pxPerUnit;
    const k = Math.min(1, (MAX_SCREEN * screen.width) / width, (MAX_SCREEN * screen.height) / height);
    width = Math.max(1, Math.round(width * k));
    height = Math.max(1, Math.round(height * k));
    return { width, height, frame: { top, bottom, half } };
}

/** How many pixels a scene unit takes in a fitted window */
function pxPerUnitOf(fit: PetFit, preset: { width: number; height: number }, body: number): number {
    return fit.frame ? fit.height / (fit.frame.top - fit.frame.bottom) : preset.height / (body * (1 + 2 * BASE_MARGIN));
}

/**
 * Her own extent with extra room for a while (her arms wide in a dance), but never so much that she would have to be
 * drawn smaller to fit the screen: then the room stops where the screen does (a hand may go past the edge).
 */
export function withRoom(
    own: ModelExtent | null,
    extra: ModelExtent,
    preset: { width: number; height: number },
    screen: { width: number; height: number }
): ModelExtent {
    const body = own?.body ?? extra.body;
    const base: ModelExtent = own ?? { top: body * (1 + BASE_MARGIN), bottom: 0, radius: 0, body };
    const full = unionExtent(base, { ...extra, body });
    const scale = pxPerUnitOf(fitPetWindow(own, preset, screen), preset, body);
    const at = (t: number): ModelExtent => ({
        top: base.top + (full.top - base.top) * t,
        bottom: base.bottom + (full.bottom - base.bottom) * t,
        radius: base.radius + (full.radius - base.radius) * t,
        body
    });
    const fits = (e: ModelExtent): boolean => pxPerUnitOf(fitPetWindow(e, preset, screen), preset, body) >= scale * 0.997;
    if (fits(full)) return full;
    let lo = 0;
    let hi = 1;
    for (let i = 0; i < 20; i++) {
        const mid = (lo + hi) / 2;
        if (fits(at(mid))) lo = mid;
        else hi = mid;
    }
    return at(lo);
}

/** Where her feet are in a window showing this frame, as a fraction of its height from the top */
export function footRatioOf(frame: PetFrame | null): number {
    if (!frame) return (1 + BASE_MARGIN) / (1 + 2 * BASE_MARGIN);
    return frame.top / (frame.top - frame.bottom);
}

/**
 * A fitted window with room below her feet: sitting on a window's edge (shared/ledge.ts) her legs hang under the line
 * she stood on. `wide`: and at least this much to each side of her middle (what hangs from her hips lies out along
 * the edge beside her). Added after the fit, at the same scale, so she is never drawn smaller for it (the window may
 * reach past the edges of the screen). Without a measured frame there is nothing to add to.
 */
export function hangBelow(fit: PetFit, hang: number, wide = 0): PetFit {
    if (!fit.frame || !(hang > 0) || !Number.isFinite(hang)) return fit;
    const pxPerUnit = fit.height / (fit.frame.top - fit.frame.bottom);
    const half = Number.isFinite(wide) && wide > fit.frame.half ? wide : fit.frame.half;
    const frame = { ...fit.frame, bottom: fit.frame.bottom - hang, half };
    return {
        width: half > fit.frame.half ? Math.max(1, Math.round(2 * half * pxPerUnit)) : fit.width,
        height: Math.max(1, Math.round((frame.top - frame.bottom) * pxPerUnit)),
        frame
    };
}

/**
 * A fitted window with room over her head and to her sides: on her lycoris wand (shared/wand.ts) she sits higher than
 * she stands, hops higher still on her way up, and the wand reaches out to each side of her (`up`, `half`: scene
 * units). Added after the fit, at the same scale, like hangBelow (the window may reach past the edges of the screen).
 */
export function roomAround(fit: PetFit, up: number, half: number): PetFit {
    if (!fit.frame || !(up >= 0) || !Number.isFinite(up) || !Number.isFinite(half)) return fit;
    const pxPerUnit = fit.height / (fit.frame.top - fit.frame.bottom);
    const frame = { ...fit.frame, top: fit.frame.top + up, half: Math.max(fit.frame.half, half) };
    return {
        width: frame.half > fit.frame.half ? Math.max(1, Math.round(2 * frame.half * pxPerUnit)) : fit.width,
        height: Math.max(1, Math.round((frame.top - frame.bottom) * pxPerUnit)),
        frame
    };
}

/** Both extents together (a model measured again later keeps what it reached before) */
export function unionExtent(a: ModelExtent | null, b: ModelExtent): ModelExtent {
    if (!a) return b;
    return {
        top: Math.max(a.top, b.top),
        bottom: Math.min(a.bottom, b.bottom),
        radius: Math.max(a.radius, b.radius),
        body: b.body
    };
}

/** Different enough to resize the window for (1% of her height) */
export function extentChanged(a: ModelExtent | null, b: ModelExtent | null): boolean {
    if (!a || !b) return a !== b;
    const tol = 0.01 * Math.max(a.body, b.body);
    return (
        Math.abs(a.top - b.top) > tol ||
        Math.abs(a.bottom - b.bottom) > tol ||
        Math.abs(a.radius - b.radius) > tol ||
        Math.abs(a.body - b.body) > tol
    );
}

/** A stored or reported extent that can be used (numbers, her height positive) */
export function isModelExtent(v: unknown): v is ModelExtent {
    const e = v as Partial<ModelExtent> | null;
    return (
        !!e &&
        typeof e === "object" &&
        [e.top, e.bottom, e.radius, e.body].every((n) => typeof n === "number" && Number.isFinite(n)) &&
        e.body! > 0 &&
        e.radius! >= 0 &&
        e.top! > e.bottom!
    );
}
