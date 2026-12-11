// Her walking on the desktop: along the line she stands on (the bottom of the screen above the Dock, or the top of a
// window), turned mostly sideways and stepping in place while the window moves at her own pace. She strolls near her
// own spot now and then, steps aside when the mouse is busy behind her, and walks over or away when asked from the
// menus. Pure (no Electron, no Babylon), so the tests can drive it: the settings, when she strolls, where she goes.
// .ts extensions: the Node test runner loads these files directly
import { CENTER_BONES, CLOCK_GAP_MS, isNight, type PositionTrack, ROOT_BONES, sideAt } from "./idle.ts";

/** How often she strolls on her own */
export type StrollPace = "off" | "sometimes" | "often";

export interface WalkSettings {
    /** She may walk about by herself (strolling, stepping aside); asked from the menus, she walks either way */
    enabled: boolean;
    stroll: StrollPace;
    /** The mouse is busy behind her: she steps aside */
    stepAside: boolean;
}

export const DEFAULT_WALK: WalkSettings = { enabled: true, stroll: "sometimes", stepAside: true };

export const STROLL_PACES: { id: StrollPace; label: string; note: string }[] = [
    { id: "off", label: "不闲逛", note: "只在你叫她、该睡觉了或让开时才走" },
    { id: "sometimes", label: "偶尔（推荐）", note: "大约 3–6 分钟在自己的位置附近走几步" },
    { id: "often", label: "常常", note: "大约 1–2 分钟走一次" }
];

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** Fills in missing walk settings and drops values that are not allowed */
export function normalizeWalk(raw: unknown): WalkSettings {
    const r = isObj(raw) ? raw : {};
    const stroll = STROLL_PACES.some((p) => p.id === r["stroll"]) ? (r["stroll"] as StrollPace) : DEFAULT_WALK.stroll;
    return {
        enabled: r["enabled"] !== false,
        stroll,
        stepAside: r["stepAside"] !== false
    };
}

// ---------- how she walks ----------

/** She turns this far to walk (degrees; 90 = side on): mostly sideways, a little toward you */
export const WALK_YAW = 75;
/** Seconds to reach full pace from standing, and to stop from it */
export const WALK_EASE_SEC = 0.3;
/** Her pace (scene units a second) when the walking motion cannot tell, and the range it is kept in */
export const WALK_SPEED = { fallback: 13, min: 6, max: 17 };
/** Of the walking motion's own pace: a little slower, unhurried (the motion is slowed to match, so no feet slide) */
export const WALK_PACE = 0.8;

/** Her pace from her walking motion's own (null: the motion's pace is unknown) and how fast to play it */
export function walkPace(clipSpeed: number | null): { unitsPerSec: number; rate: number } {
    if (!clipSpeed || !(clipSpeed > 0)) return { unitsPerSec: WALK_SPEED.fallback, rate: 1 };
    const unitsPerSec = Math.max(WALK_SPEED.min, Math.min(WALK_SPEED.max, clipSpeed * WALK_PACE));
    return { unitsPerSec, rate: unitsPerSec / clipSpeed };
}

/** A stride cycle is this long at least / at most (frames, 30 a second) */
const CYCLE_FRAMES = { min: 12, max: 100 };

/**
 * A walking motion that walks off across the floor (most MMD walks do; a looping one from Mixamo stays in place):
 * one stride cycle from its steady middle, to loop in place, and how fast it travels then (units a second). The
 * cycle runs from one strike of the left foot to the next; the first and last strides (setting off, stopping) are
 * left out when there are others. Null when it doesn't look like a walk (no foot IK, fewer than two strides).
 */
export function walkCycle(tracks: readonly PositionTrack[]): { from: number; to: number; unitsPerSec: number } | null {
    const foot = tracks.find((t) => t.name === "左足ＩＫ") ?? tracks.find((t) => t.name === "右足ＩＫ");
    if (!foot || foot.frameNumbers.length < 4) return null;
    const n = foot.frameNumbers.length;
    let lo = Infinity;
    let hi = -Infinity;
    for (let i = 0; i < n; i++) {
        lo = Math.min(lo, foot.positions[i * 3 + 1]!);
        hi = Math.max(hi, foot.positions[i * 3 + 1]!);
    }
    if (!(hi - lo > 0.1)) return null;
    // the foot comes down: from its lifted part to its lowest quarter
    const low = lo + (hi - lo) * 0.25;
    const strikes: number[] = [];
    for (let i = 1; i < n; i++) if (foot.positions[i * 3 + 1]! <= low && foot.positions[(i - 1) * 3 + 1]! > low) strikes.push(foot.frameNumbers[i]!);
    const cycles: [number, number][] = [];
    for (let i = 1; i < strikes.length; i++) {
        const len = strikes[i]! - strikes[i - 1]!;
        if (len >= CYCLE_FRAMES.min && len <= CYCLE_FRAMES.max) cycles.push([strikes[i - 1]!, strikes[i]!]);
    }
    if (!cycles.length) return null;
    // the steady part: without the first and last stride when there are more, then the one nearest the middle
    const steady = cycles.length > 2 ? cycles.slice(1, -1) : cycles;
    const mid = (foot.frameNumbers[0]! + foot.frameNumbers[n - 1]!) / 2;
    const [from, to] = steady.reduce((a, b) => (Math.abs((b[0] + b[1]) / 2 - mid) < Math.abs((a[0] + a[1]) / 2 - mid) ? b : a));
    // how far her whole body travels over it (the root and the centre together)
    const moving = tracks.filter((t) => ROOT_BONES.includes(t.name) || CENTER_BONES.includes(t.name));
    let dx = 0;
    let dz = 0;
    for (const t of moving) {
        const [x0, z0] = sideAt(t, from);
        const [x1, z1] = sideAt(t, to);
        dx += x1 - x0;
        dz += z1 - z0;
    }
    const unitsPerSec = (Math.hypot(dx, dz) / (to - from)) * 30;
    return unitsPerSec > 1 ? { from, to, unitsPerSec } : null;
}

/**
 * The window's next speed (px/s): from `v`, with `left` px still to go at full speed `full` (px/s), `dt` s later. It
 * speeds up over WALK_EASE_SEC and slows down over the same before the end, but never crawls the last few pixels.
 */
export function nextSpeed(v: number, left: number, full: number, dt: number): number {
    const accel = full / WALK_EASE_SEC;
    const brake = Math.sqrt(2 * accel * Math.max(0, left));
    return Math.max(full * 0.15, Math.min(full, v + accel * dt, brake));
}

// ---------- where she walks ----------

export interface Span {
    x: number;
    width: number;
}

/** Where the window's left edge may go while she walks on a surface */
export interface Lane {
    min: number;
    max: number;
}

/**
 * The lane for a window `winWidth` wide on a surface: on the bottom of the screen her middle stays a quarter of the
 * window inside the screen's edges (her arms and hair stay on screen); on a window's top her feet stay on it.
 */
export function laneOn(surface: Span, winWidth: number, kind: "ground" | "window"): Lane {
    const margin = kind === "ground" ? 0.25 * winWidth : Math.max(30, 0.12 * winWidth);
    let lo = surface.x + margin - winWidth / 2;
    let hi = surface.x + surface.width - margin - winWidth / 2;
    if (hi < lo) lo = hi = surface.x + surface.width / 2 - winWidth / 2;
    return { min: Math.round(lo), max: Math.round(hi) };
}

export const clampTo = (lane: Lane, x: number): number => Math.round(Math.min(lane.max, Math.max(lane.min, x)));

/**
 * Beside the mouse, on the side she comes from: half her window between her middle and the mouse, so she never stands
 * right under it. Returns the window's left edge.
 */
export function besideCursor(cursorX: number, x: number, winWidth: number, lane: Lane): number {
    const center = x + winWidth / 2;
    const side = cursorX >= center ? -1 : 1;
    return clampTo(lane, cursorX + side * 0.45 * winWidth - winWidth / 2);
}

/** The far end of the lane from where she is */
export function otherSide(x: number, lane: Lane): number {
    return x <= (lane.min + lane.max) / 2 ? lane.max : lane.min;
}

/**
 * Out of the mouse's way: the nearest place where her middle is at least half her window from the mouse. null when
 * there is no such place in the lane.
 */
export function asideFrom(cursorX: number, x: number, winWidth: number, lane: Lane): number | null {
    const need = 0.55 * winWidth;
    let best: number | null = null;
    for (const t of [cursorX - need - winWidth / 2, cursorX + need - winWidth / 2]) {
        const c = clampTo(lane, t);
        if (Math.abs(c + winWidth / 2 - cursorX) < 0.4 * winWidth) continue;
        if (best === null || Math.abs(c - x) < Math.abs(best - x)) best = c;
    }
    return best;
}

/** Short strolls keep within this share of the screen's width either side of her spot */
export const STROLL_NEAR = 0.25;
/** …and when you have been away from the keyboard and mouse for a minute, this far */
export const STROLL_FAR = 0.5;
export const FAR_AFTER_IDLE_SEC = 60;

/**
 * Where a stroll takes her: back to her own spot when she is away from it (most of the time), otherwise somewhere
 * near it, at least most of a window away from where she is. null when there is nowhere worth walking to.
 */
export function strollTarget(o: { x: number; home: number; lane: Lane; winWidth: number; screenWidth: number; far: boolean; random: () => number }): number | null {
    const w = o.winWidth;
    const home = clampTo(o.lane, o.home);
    const away = Math.abs(o.x - home);
    if (away > 0.5 * w && o.random() < 0.6) return home;
    const reach = (o.far ? STROLL_FAR : STROLL_NEAR) * o.screenWidth;
    const lo = Math.max(o.lane.min, home - reach);
    const hi = Math.min(o.lane.max, home + reach);
    // the parts of that stretch at least 0.6 of a window from where she is, one point picked evenly over them
    const parts = [
        [lo, Math.min(hi, o.x - 0.6 * w)],
        [Math.max(lo, o.x + 0.6 * w), hi]
    ].filter(([a, b]) => b! > a!) as [number, number][];
    const total = parts.reduce((n, [a, b]) => n + (b - a), 0);
    if (total > 0) {
        let r = o.random() * total;
        for (const [a, b] of parts) {
            if (r <= b - a) return Math.round(a + r);
            r -= b - a;
        }
    }
    return away > 0.2 * w ? home : null;
}

// ---------- when she strolls ----------

/** Seconds between strolls */
export const STROLL_EVERY: Record<Exclude<StrollPace, "off">, [number, number]> = { sometimes: [180, 360], often: [60, 120] };
/** She waits for a pause: no keyboard or mouse for this long (s) before setting off */
export const PAUSE_SEC = 5;

export interface StrollEnv {
    /** ms */
    now: number;
    /** Local hour, 0–23 */
    hour: number;
    /** Seconds since the keyboard or mouse was last used */
    userIdleSec: number;
    /** A meeting app is in front, focus time, or watching a video together */
    quiet: boolean;
    /** Hidden, carried, falling, already walking */
    busy: boolean;
}

/** Decides when she goes for a stroll: "near" or "far" when it is time */
export class StrollClock {
    private next: number | null = null;
    private last: number | null = null;
    private readonly random: () => number;

    constructor(random: () => number = Math.random) {
        this.random = random;
    }

    tick(s: WalkSettings, env: StrollEnv): "near" | "far" | null {
        const { now } = env;
        const gap = this.last === null ? 0 : now - this.last;
        this.last = now;
        if (!s.enabled || s.stroll === "off") {
            this.next = null;
            return null;
        }
        // first time, or the clock jumped (asleep, hidden): count from now
        if (this.next === null || Math.abs(gap) > CLOCK_GAP_MS) {
            this.schedule(s, now);
            return null;
        }
        if (now < this.next) return null;
        // due: waits (stays due) until she is free, it is not quiet or night, and you pause
        if (env.busy || env.quiet || isNight(env.hour) || env.userIdleSec < PAUSE_SEC) return null;
        this.schedule(s, now);
        return env.userIdleSec >= FAR_AFTER_IDLE_SEC ? "far" : "near";
    }

    /** She could not go: try again in a while */
    later(now: number, sec: number): void {
        this.next = now + sec * 1000;
    }

    /** Tests: when the next stroll is due (ms), or null */
    get due(): number | null {
        return this.next;
    }

    private schedule(s: WalkSettings, now: number): void {
        const [a, b] = STROLL_EVERY[s.stroll === "often" ? "often" : "sometimes"];
        this.next = now + (a + (b - a) * this.random()) * 1000;
    }
}

// ---------- stepping aside ----------

/** The mouse has been busy behind her this long (ms) before she steps aside */
export const ASIDE_DWELL_MS = 2000;
/** …moving at least this many times meanwhile (a mouse left lying there is not busy) */
export const ASIDE_MOVES = 3;
/** The mouse still for this long (ms): it was left lying there, and its next move starts counting afresh */
export const ASIDE_STILL_MS = 1500;
/** She doesn't step aside again sooner than this (ms) */
export const ASIDE_COOLDOWN_MS = 15_000;
/** Back to where she stood once the mouse has been away from there this long (ms) */
export const ASIDE_RETURN_MS = 8000;

/**
 * Watches the mouse over her window (window coordinates, ~30 times a second): when it has been working in the
 * middle of her window but not on her (clicks there go through to what is behind her), she should step aside.
 */
export class AsideWatch {
    private since: number | null = null;
    private moves = 0;
    private last = "";
    private movedAt = 0;
    private fired = -Infinity;

    /** true when she should step aside now */
    feed(now: number, p: { x: number; y: number }, win: { width: number; height: number }, onHer: boolean): boolean {
        const inside = p.x >= win.width * 0.15 && p.x <= win.width * 0.85 && p.y >= 0 && p.y < win.height;
        if (!inside || onHer) {
            this.since = null;
            this.moves = 0;
            return false;
        }
        const key = `${Math.round(p.x)},${Math.round(p.y)}`;
        if (this.since === null) {
            this.since = now;
            this.moves = 0;
            this.last = key;
            this.movedAt = now;
            return false;
        }
        if (key !== this.last) {
            // left lying there a while: this move starts it again
            if (now - this.movedAt > ASIDE_STILL_MS) {
                this.since = now;
                this.moves = 0;
            } else this.moves++;
            this.last = key;
            this.movedAt = now;
        }
        if (now - this.since < ASIDE_DWELL_MS || this.moves < ASIDE_MOVES || now - this.fired < ASIDE_COOLDOWN_MS) return false;
        this.fired = now;
        this.since = null;
        this.moves = 0;
        return true;
    }
}
