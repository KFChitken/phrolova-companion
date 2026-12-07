// 「让她看一眼」 and 「陪你看」, the parts that don't touch Electron: when a message asks her to look, which window of
// an app is the one in front, and when 陪你看 takes its next look.

/** A picture of one window, kept in memory for one turn only */
export interface Shot {
    mediaType: "image/jpeg" | "image/png";
    /** base64 */
    data: string;
    width: number;
    height: number;
    /** What it shows, e.g. "CapCut 的窗口" */
    what: string;
}

const LOOK_PATTERNS: RegExp[] = [
    /(你|妳|快|来|帮我)(看|瞧|瞅)(看|一下|一眼|瞧|瞅)?(这个|那个|这里|这边|这(?![样么种些回次])|屏幕|我的?屏幕|我在|我正在)/,
    /^(你|妳|快)?(看|瞧|瞅)(看|一下|一眼)?[!！~～。.…]*$/,
    /^(看|瞧|瞅)(看|一下|一眼)?(这个|这里|这(?![样么种些回次])|屏幕)/,
    /帮我(看|瞧)(看|一下|一眼)/,
    /(看|瞧)(看|一下|一眼)?我的?屏幕/,
    /给你看(看|一下|一眼)?/,
    /\blook at (this|that|my screen)\b/i,
    /\bcheck (this|it) out\b/i
];

/** Whether something you wrote asks her to look at your screen (「你看这个」「帮我看看」「看我屏幕」…) */
export function asksToLook(text: string): boolean {
    const t = text.replace(/\s+/g, "");
    if (!t) return false;
    // 「你看这个怎么样」 yes; 「我看这个不行」 (= I think) no: the first pattern needs 你/快/来/帮我 before 看
    return LOOK_PATTERNS.some((p) => p.test(t) || p.test(text));
}

/** One window from CGWindowListCopyWindowInfo */
export interface WindowEntry {
    pid: number;
    id: number;
    layer: number;
    alpha: number;
    width: number;
    height: number;
}

export function parseWindows(json: string): WindowEntry[] {
    try {
        const raw = JSON.parse(json) as unknown;
        if (!Array.isArray(raw)) return [];
        return raw
            .filter((w): w is Record<string, unknown> => !!w && typeof w === "object")
            .map((w) => ({
                pid: Number(w["pid"]),
                id: Number(w["id"]),
                layer: Number(w["layer"] ?? 0),
                alpha: Number(w["alpha"] ?? 1),
                width: Number(w["w"] ?? 0),
                height: Number(w["h"] ?? 0)
            }))
            .filter((w) => Number.isFinite(w.pid) && Number.isFinite(w.id));
    } catch {
        return [];
    }
}

/** The app's front window: the first ordinary, visible, reasonably big one (the list is front to back) */
export function frontWindowOf(list: WindowEntry[], pid: number): number | null {
    const w = list.find((x) => x.pid === pid && x.layer === 0 && x.alpha > 0.05 && x.width >= 120 && x.height >= 80);
    return w ? w.id : null;
}

/** JavaScript for Automation: the on-screen windows, front to back (titles need a permission, so they are left out) */
export const WINDOWS_JXA = `
ObjC.import('CoreGraphics');
var raw = $.CGWindowListCopyWindowInfo(17, 0);
var list = ObjC.deepUnwrap(ObjC.castRefToObject(raw)) || [];
JSON.stringify(list.map(function (w) {
    var b = w.kCGWindowBounds || {};
    return { pid: w.kCGWindowOwnerPID, id: w.kCGWindowNumber, layer: w.kCGWindowLayer, alpha: w.kCGWindowAlpha, w: b.Width || 0, h: b.Height || 0 };
}));
`;

// ---------- 陪你看 ----------

/** After she said something while watching, the next look waits at least this long */
export const WATCH_AFTER_SPEAKING_MS = 10 * 60_000;
/** One look (a picture of ~1,300 tokens and her short reply) costs about this much; it must fit in the day's room */
export const LOOK_EST_USD = 0.02;

export interface WatchInput {
    now: number;
    /** 陪你看 is on */
    on: boolean;
    minutes: number;
    /** The picture layer is on and not paused */
    canLook: boolean;
    /** The screen is locked, or nothing to look at */
    away: boolean;
    /** She is already talking */
    busy: boolean;
    /** What is left of today's picture budget */
    roomUsd: number;
}

export class WatchClock {
    private lastLookAt = -Infinity;
    private lastSpokeAt = -Infinity;

    reset(now: number): void {
        // the first look comes a little after turning it on, not at once
        this.lastLookAt = now - 0.5 * 60_000;
        this.lastSpokeAt = -Infinity;
    }

    due(i: WatchInput): boolean {
        if (!i.on || !i.canLook || i.away || i.busy) return false;
        if (i.roomUsd < LOOK_EST_USD) return false;
        if (i.now - this.lastLookAt < i.minutes * 60_000) return false;
        if (i.now - this.lastSpokeAt < WATCH_AFTER_SPEAKING_MS) return false;
        return true;
    }

    looked(now: number): void {
        this.lastLookAt = now;
    }

    spoke(now: number): void {
        this.lastSpokeAt = now;
    }

    /** When the next look may come (for the panel), or null */
    nextAt(minutes: number): number | null {
        if (!Number.isFinite(this.lastLookAt)) return null;
        return Math.max(this.lastLookAt + minutes * 60_000, Number.isFinite(this.lastSpokeAt) ? this.lastSpokeAt + WATCH_AFTER_SPEAKING_MS : 0);
    }
}
