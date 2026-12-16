// Her own platform (「她的台子」): a small glass stand of hers on the desktop. Its window is always in front of other
// apps' windows and goes with you to every desktop (main/platform.ts), so she can sit on it without another window
// coming over her seat, and without being left behind when you swipe to another desktop. To the rest of the app it is
// one more window to stand and sit on, the front one: it heads the window list under its own number (PLATFORM_ID).
// Pure rules here: how big it is, where it may go, and when she goes back up to it after she has been down.
// (.ts extensions: the Node test runner loads these files directly)
import type { SizePreset } from "./config.ts";
import type { Rect, ScreenWindow } from "./geometry.ts";

/** Its number in the window list (macOS numbers real windows from 1 up) */
export const PLATFORM_ID = -1;

export const isPlatformId = (id: number): boolean => id === PLATFORM_ID;

/**
 * How it looks: glass (a stand of her red spider lilies is planned), or her lycoris wand, which she calls up and sits
 * on wherever she is (shared/wand.ts): that one has no window of its own, it is drawn in her own picture
 */
export type PlatformLook = "glass" | "wand";
export const PLATFORM_LOOKS: readonly PlatformLook[] = ["glass", "wand"];
/** In the menu */
export const PLATFORM_LOOK_LABELS: Record<PlatformLook, string> = { glass: "玻璃台", wand: "法杖" };
/** What she calls it (her chat, her little book) */
export const PLATFORM_NAMES: Record<PlatformLook, string> = { glass: "小玻璃台", wand: "彼岸花法杖" };
/** A look that is a window of its own on the desktop (not her wand) */
export const hasWindow = (look: PlatformLook | null): look is "glass" => look === "glass";

/** What its page draws (platform.html) */
export interface PlatformView {
    look: PlatformLook;
    size: PlatformSize;
    /** Shown, or faded out (she is hidden, or at home) */
    shown: boolean;
}

export interface PlatformSettings {
    /** Out on the desktop, and how it looks; null: put away */
    look: PlatformLook | null;
    /** Where: the middle of its top edge, the line she sits on (screen px); null: not placed yet (it comes out above her) */
    at: { x: number; y: number } | null;
    /** How wide it was last (px), so it comes back the same before she has been measured again; 0: not known */
    width: number;
    /**
     * It is her place: down from it by herself (a dance at the bottom of the screen, coming over to you) she goes back
     * up to it. Put down somewhere else by you, it is not, until you put her back on it or call her up
     */
    home: boolean;
    /** Her prop kit's folder (弗洛洛套件_by_黑夜鸭_…, on this computer only), where her wand is read from; null: not found yet */
    kit: string | null;
    /**
     * How far round you turned her on her wand (degrees in [-180, 180), as her own turn: positive = her face toward
     * the right of the screen; 0 = facing you, as at first). She sits on it that way the next time too. Her own turn
     * standing (AppConfig.rotation) is another thing, given back when she hops down
     */
    wandTurn: number;
    /**
     * 随她 (her wand): she decides herself when she calls it up, how long she sits on it, and when she sends it away
     * and goes about on her feet (shared/wand.ts WandClock). Off: she is on it whenever she can be
     */
    whim: boolean;
}

export const DEFAULT_PLATFORM: PlatformSettings = { look: null, at: null, width: 0, home: true, kit: null, wandTurn: 0, whim: true };

/** An angle in degrees in [-180, 180) (as shared/config.ts wrapDegrees, which imports this file) */
const wrapTurn = (deg: number): number => {
    const d = ((((deg + 180) % 360) + 360) % 360) - 180;
    return Object.is(d, -0) ? 0 : d;
};

const isLook = (v: unknown): v is PlatformLook => PLATFORM_LOOKS.includes(v as PlatformLook);

/** As read from config.json: anything missing or odd gets the default */
export function normalizePlatform(raw: unknown): PlatformSettings {
    const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
    const at = r["at"] as { x?: unknown; y?: unknown } | null | undefined;
    const width = Number(r["width"]);
    const turn = r["wandTurn"];
    return {
        look: isLook(r["look"]) ? r["look"] : null,
        at: at && typeof at === "object" && Number.isFinite(at.x) && Number.isFinite(at.y) ? { x: Math.round(at.x as number), y: Math.round(at.y as number) } : null,
        width: Number.isFinite(width) && width > 0 ? Math.round(width) : 0,
        home: r["home"] !== false,
        kit: typeof r["kit"] === "string" && r["kit"].trim() ? r["kit"] : null,
        wandTurn: typeof turn === "number" && Number.isFinite(turn) ? Math.round(wrapTurn(turn)) : 0,
        whim: r["whim"] !== false
    };
}

// ---------- its size ----------

/** How thick its front is (px), by her size */
const FRONT_PX: Record<SizePreset, number> = { S: 12, M: 15, L: 19 };
/** How deep its top looks, seen from a little above (px) */
const TOP_PX: Record<SizePreset, number> = { S: 7, M: 9, L: 11 };
/** A soft shadow under it, inside its window (px) */
export const SHADOW_PX = 6;
/** As wide as the widest way she sits on it needs, and this much more */
const WIDTH_SPARE = 1.08;
/** …and never narrower than this share of her own window's width (before she has been measured, a model that can't sit) */
const MIN_OF_HER = 1.1;

export interface PlatformSize {
    width: number;
    /** Its front, under the line she sits on (px) */
    front: number;
    /** Its top, seen from a little above, over that line (px) */
    top: number;
}

/**
 * How big it is: `herWidth` her own window's width standing (px), `needHalf` the most any way she sits needs to each
 * side of her middle (px; 0: not known), `lastWidth` how wide it was last (used while `needHalf` is not known).
 */
export function platformSize(size: SizePreset, herWidth: number, needHalf: number, lastWidth = 0): PlatformSize {
    const least = Math.max(1, herWidth) * MIN_OF_HER;
    const want = needHalf > 0 ? 2 * needHalf * WIDTH_SPARE : lastWidth > 0 ? lastWidth : 1.5 * least;
    return { width: Math.round(Math.max(least, want)), front: FRONT_PX[size] ?? FRONT_PX.M, top: TOP_PX[size] ?? TOP_PX.M };
}

// ---------- where it is ----------

export interface Point {
    x: number;
    y: number;
}

/** What it must leave room for on the screen (px) */
export interface PlatformRoom {
    /** Her height, from her feet to the top of her window: its top stays this far under the top of the work area */
    above: number;
    /** Her legs hanging over its front: its top stays this far over the bottom of the work area (the Dock) */
    below: number;
}

/** The line she stands on (the middle of its top edge), moved onto the work area where it fits with her on it */
export function placePlatform(want: Point, size: PlatformSize, area: Rect, room: PlatformRoom): Point {
    const half = size.width / 2;
    const x = size.width >= area.width ? area.x + area.width / 2 : Math.min(Math.max(want.x, area.x + half), area.x + area.width - half);
    const minY = area.y + Math.max(0, room.above);
    const maxY = area.y + area.height - Math.max(room.below, size.front + SHADOW_PX);
    const y = minY <= maxY ? Math.min(Math.max(want.y, minY), maxY) : (minY + maxY) / 2;
    return { x: Math.round(x), y: Math.round(y) };
}

/** Where it comes out the first time: over her, a little under the middle of the screen (then placed with placePlatform) */
export function firstSpot(area: Rect, herMiddle: number): Point {
    return { x: herMiddle, y: area.y + area.height * 0.55 };
}

/** What she stands and sits on: from the line at `at` down its front (screen px) */
export function slabOf(at: Point, size: PlatformSize): Rect {
    return { x: Math.round(at.x - size.width / 2), y: Math.round(at.y), width: size.width, height: size.front };
}

/** Its window: the slab, its top over the line, and the shadow under it */
export function platformBounds(at: Point, size: PlatformSize): Rect {
    const slab = slabOf(at, size);
    return { x: slab.x, y: slab.y - size.top, width: slab.width, height: size.top + size.front + SHADOW_PX };
}

/** The window list with her platform at its head (in front of every other window), or without it */
export function withPlatform(windows: readonly ScreenWindow[], slab: Rect | null): ScreenWindow[] {
    const others = windows.filter((w) => w.id !== PLATFORM_ID);
    return slab ? [{ id: PLATFORM_ID, x: slab.x, y: slab.y, width: slab.width, height: slab.height }, ...others] : others;
}

/** Is this rectangle on one of the screens (its middle), e.g. after a screen was unplugged */
export function platformOnScreens(slab: Rect, screens: readonly Rect[]): boolean {
    const cx = slab.x + slab.width / 2;
    const cy = slab.y;
    return screens.some((d) => cx >= d.x && cx < d.x + d.width && cy >= d.y && cy < d.y + d.height);
}

// ---------- going back up to it ----------

/** Down from it by herself, she goes back up once she has been on her own on the ground this long (ms) */
export const BACK_UP_AFTER_MS = 20_000;
/** …and right after it came out, or when you call her up (ms) */
export const UP_SOON_MS = 1200;

export interface UpEnv {
    /** It is out (and shown) */
    out: boolean;
    /** It is her place (PlatformSettings.home) */
    home: boolean;
    /** She is on it now */
    onIt: boolean;
    /** She stands (or sits) somewhere, with nothing going on: not carried, falling, walking, visiting you, dancing */
    free: boolean;
}

/**
 * When she goes back up to her platform: after `after` (ms) of being free somewhere else, or soon after it came out or
 * you called her (until she is up on it, or you put her down somewhere else)
 */
export class UpClock {
    private freeSince = 0;
    private soonNow = false;
    after: number;

    constructor(after = BACK_UP_AFTER_MS) {
        this.after = after;
    }

    /** It just came out, or you called her up: she goes as soon as she is free */
    soon(): void {
        this.soonNow = true;
        this.freeSince = 0;
    }

    /** true: she goes up now */
    tick(env: UpEnv, now: number): boolean {
        if (env.onIt || !env.home) this.soonNow = false;
        if (!env.out || !env.home || env.onIt || !env.free) {
            this.freeSince = 0;
            return false;
        }
        if (!this.freeSince) this.freeSince = now;
        if (now - this.freeSince < (this.soonNow ? UP_SOON_MS : this.after)) return false;
        this.freeSince = 0;
        this.soonNow = false;
        return true;
    }
}

/** Floating up to it, she rises this far over its top, then comes down onto it (px) */
export const LIFT_HOVER_PX = 10;
/** …in this last share of the way */
const LIFT_DOWN_SHARE = 0.22;

/** How long floating up to it takes (ms) for this far (px) */
export function liftMs(distance: number): number {
    return Math.round(Math.min(2400, Math.max(1000, (Math.abs(distance) / 420) * 1000)));
}

const easeInOut = (u: number): number => (u < 0.5 ? 4 * u * u * u : 1 - (-2 * u + 2) ** 3 / 2);
const easeOut = (u: number): number => 1 - (1 - u) ** 2;

/**
 * Her window's top-left `t` (0–1) of the way up from `from` to `to` (her window on it): she rises, eased, to a little
 * over its top, and comes down onto it softly at the end
 */
export function liftAt(from: Point, to: Point, t: number): Point {
    const u = Math.min(1, Math.max(0, t));
    const x = from.x + (to.x - from.x) * easeInOut(u);
    const over = to.y - (from.y > to.y ? LIFT_HOVER_PX : 0);
    if (u <= 1 - LIFT_DOWN_SHARE) return { x, y: from.y + (over - from.y) * easeInOut(u / (1 - LIFT_DOWN_SHARE)) };
    return { x, y: over + (to.y - over) * easeOut((u - (1 - LIFT_DOWN_SHARE)) / LIFT_DOWN_SHARE) };
}

/**
 * Her window's top-left once she stands on it (`width`: her window, `footOffset`: its top to her feet): straight above
 * where she is when it is over her, else over the nearer half of it
 */
export function liftTarget(slab: Rect, middle: number, width: number, footOffset: number): Point {
    const mid = Math.min(Math.max(middle, slab.x + slab.width / 4), slab.x + (slab.width * 3) / 4);
    return { x: Math.round(mid - width / 2), y: Math.round(slab.y - footOffset) };
}
