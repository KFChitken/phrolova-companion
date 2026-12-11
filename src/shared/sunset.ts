// Watching the sun go down together from her roof terrace (观景台), for her memory: whether you were there when it
// went into the sea and stayed round it, or what of the evening you saw if not that (you came after it had set, left
// before it did, rain hid it). The terrace's sun is the real one where you are (sky.ts); the main process feeds this
// the sky the page shows and whether you are looking at it. Pure (no Electron), so the tests can check it.
// .ts extensions: the Node test runner loads these files directly

/** The sun's centre this far below the horizon: sunset as a forecast gives it (refraction and the sun's radius) */
export const SUNSET_ELEVATION = -0.833;
/** The stretch of the evening that counts: from golden hour (10° on the way down) to the end of the blue hour (-8°) */
export const EVENING_TOP = 10;
export const EVENING_BOTTOM = -8;
/** There when it set, and this long in the evening round it (before and after together): you watched it together */
export const SUNSET_MIN_MS = 5 * 60_000;

export interface SunsetWatch {
    /** The sky last seen: the sun's height (null before any), whether it is climbing, whether it rains (weather asked) */
    elevation: number | null;
    rising: boolean;
    rain: boolean;
    /** Up to when the time has been counted (ms) */
    at: number;
    /** You are looking at the terrace */
    present: boolean;
    /** Time you were there in this evening's stretch with the sun still up, and after it had gone down (ms) */
    before: number;
    after: number;
    /** When you were first there this evening (ms) */
    firstAt: number | null;
    /** When the sun went into the sea this evening (ms; null: not seen go down, maybe already down when you came) */
    setAt: number | null;
    /** You were there when it went down; it was raining then */
    sawSet: boolean;
    setRain: boolean;
    /** Written down as a sunset you watched together */
    counted: boolean;
}

export type SunsetEvent =
    /** The sun just went into the sea with you there (`counted`: you have been there long enough already) */
    | { kind: "set"; rain: boolean; counted: boolean }
    /** You watched it together: write it down (at the moment it set, or once you have stayed long enough after) */
    | { kind: "watched"; setAt: number; firstAt: number };

/** What of this evening you saw, for the line written when you leave the terrace */
export type EveningSeen = "watched" | "rain" | "late" | "left" | null;

export function newSunsetWatch(now: number, present: boolean): SunsetWatch {
    return { elevation: null, rising: false, rain: false, at: now, present, before: 0, after: 0, firstAt: null, setAt: null, sawSet: false, setRain: false, counted: false };
}

const inEvening = (elevation: number, rising: boolean): boolean => !rising && elevation <= EVENING_TOP && elevation >= EVENING_BOTTOM;

/** Counts the time up to `now` at the last sky and presence */
function advance(w: SunsetWatch, now: number): void {
    const dt = Math.max(0, now - w.at);
    if (w.present && w.elevation !== null && inEvening(w.elevation, w.rising)) {
        w.firstAt ??= w.at;
        if (w.elevation >= SUNSET_ELEVATION) w.before += dt;
        else w.after += dt;
    }
    w.at = Math.max(w.at, now);
}

/** Watched it: there when it set (no rain), and long enough round it */
function check(w: SunsetWatch, minMs: number): SunsetEvent[] {
    if (w.counted || !w.sawSet || w.setRain || w.setAt === null || w.before + w.after < minMs) return [];
    // after the blue hour the evening is over: too short a stay round it is not watching it together
    if (w.elevation !== null && !inEvening(w.elevation, w.rising)) return [];
    w.counted = true;
    return [{ kind: "watched", setAt: w.setAt, firstAt: w.firstAt ?? w.setAt }];
}

/** You came to the terrace, or looked away (another desktop, the window closed) */
export function sunsetPresence(w: SunsetWatch, now: number, present: boolean, minMs = SUNSET_MIN_MS): SunsetEvent[] {
    advance(w, now);
    w.present = present;
    return check(w, minMs);
}

/** The sky the terrace shows now: the sun's height and whether it is climbing, and rain (when the weather is asked) */
export function sunsetSky(w: SunsetWatch, now: number, elevation: number, rising: boolean, rain: boolean, minMs = SUNSET_MIN_MS): SunsetEvent[] {
    advance(w, now);
    const prev = w.elevation;
    // a new day: this evening's count starts again
    if ((rising || elevation > EVENING_TOP) && (w.firstAt !== null || w.setAt !== null)) {
        Object.assign(w, { before: 0, after: 0, firstAt: null, setAt: null, sawSet: false, setRain: false, counted: false });
    }
    w.elevation = elevation;
    w.rising = rising;
    w.rain = rain;
    const out: SunsetEvent[] = [];
    if (prev !== null && !rising && prev >= SUNSET_ELEVATION && elevation < SUNSET_ELEVATION && w.setAt === null) {
        w.setAt = now;
        w.setRain = rain;
        if (w.present) {
            w.sawSet = true;
            w.firstAt ??= now;
            const done = check(w, minMs);
            out.push({ kind: "set", rain, counted: done.length > 0 }, ...done);
            return out;
        }
    }
    return check(w, minMs);
}

/** What of this evening you saw (at the time you leave the terrace) */
export function eveningSeen(w: SunsetWatch, now: number, minMs = SUNSET_MIN_MS): EveningSeen {
    advance(w, now);
    if (w.counted) return "watched";
    if (w.sawSet && w.setRain && w.before + w.after >= minMs) return "rain";
    if (w.sawSet) return null;
    if (w.before >= minMs && w.after < minMs) return "left";
    if (w.after >= minMs) return "late";
    return null;
}

/** The evening, for the line written when you leave the terrace ("" when there is nothing to say about it) */
export function eveningText(seen: EveningSeen): string {
    switch (seen) {
        case "watched":
            return "你们一起看了日落。";
        case "rain":
            return "本该是日落的时候，下着雨，没看到太阳落下去。";
        case "late":
            return "对方来的时候太阳已经落了，赶上了天暗下来、对岸小城的灯一盏盏亮起来。";
        case "left":
            return "对方陪你看了一会儿黄昏，太阳还没落进海里就走了。";
        default:
            return "";
    }
}

const hhmm = (t: number): string => {
    const d = new Date(t);
    return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
};

/** 「12 月 8 日（3 天前）」, 「今天」, 「昨天」 by the local calendar */
export function dayWords(t: number, now: number): string {
    const a = new Date(t);
    const b = new Date(now);
    const days = Math.round((Date.UTC(b.getFullYear(), b.getMonth(), b.getDate()) - Date.UTC(a.getFullYear(), a.getMonth(), a.getDate())) / 86_400_000);
    if (days <= 0) return "今天";
    if (days === 1) return "昨天";
    return `${a.getMonth() + 1} 月 ${a.getDate()} 日（${days} 天前）`;
}

/** 「上一次是今天」, 「上一次是 12 月 8 日（3 天前）」 (a space before a number, as her other lines have) */
const lastWas = (t: number, now: number): string => {
    const w = dayWords(t, now);
    return `上一次是${/^\d/.test(w) ? " " : ""}${w}`;
};

/**
 * The line in her chat log for a sunset you watched together: when it set, since when you were there, where she was,
 * and how many you have watched (`before`: the times of the ones before this, oldest first)
 */
export function watchedText(e: { setAt: number; firstAt: number }, where: string, before: readonly number[], now: number): string {
    const since = e.firstAt < e.setAt - 60_000 ? `从 ${hhmm(e.firstAt)} 就在了，` : "";
    const last = before.length ? before[before.length - 1]! : null;
    const count = last === null ? "这是你们第一次一起看日落。" : `这是你们第 ${before.length + 1} 次一起看日落，${lastWas(last, now)}。`;
    return `太阳在 ${hhmm(e.setAt)} 落进海里，对方在观景台陪你一起看着（${since}你在${where}）。${count}`;
}

/** For the chat on the terrace as the sun goes down: the sunsets you watched together before (times, oldest first) */
export function sunsetsText(times: readonly number[], now: number): string {
    const last = times[times.length - 1];
    if (last === undefined) return "";
    return `你们在观景台一起看过 ${times.length} 次日落，${lastWas(last, now)}。`;
}
