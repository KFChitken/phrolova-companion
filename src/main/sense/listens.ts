// What played on Spotify lately, as 「她能看到的」 reads it every few seconds (once a minute while you are away from the
// keyboard): each time through a song, how much of it played and how it ended (played to the end, left part way, or
// Spotify stopped). Kept in memory only, for her <sense> block: she knows which songs you heard out, not only where
// the one in Spotify now happens to be paused.
import type { SpotifyTrack } from "./probes";

/** A song counts as played to the end if it got this close to its length (readings are seconds apart) */
export const END_SLACK_SEC = 20;
/** A song first seen this far in, right after another, started from the top */
const FROM_TOP_SEC = 120;
/** With nothing seen before it, a song this far in still counts as heard from the top */
const NEAR_TOP_SEC = 30;
/** Readings further apart than this (the Mac slept, the layer was off): nothing is guessed about the gap */
const MAX_GAP_MS = 3 * 60_000;
/** Most of a song: played this share or more, from the top to the end, it was heard whole */
const WHOLE_SHARE = 0.8;
const MAX_LISTENS = 12;

export interface Listen {
    id: string;
    title: string;
    artist: string;
    album: string;
    durationSec: number;
    /** About when it started (ms), and how far in it was when first seen */
    startAt: number;
    fromSec: number;
    /** The latest reading that saw it */
    lastAt: number;
    lastPos: number;
    playing: boolean;
    /** Since when it has been seen paused (null while playing) */
    pausedAt: number | null;
    /** About how many seconds of it played */
    heardSec: number;
    /** It came on right after this song played to the end (`same`: the same song again, on repeat) */
    after: { title: string; same: boolean } | null;
    /** How it ended; null while it is still the song in Spotify */
    end: { at: number; pos: number; finished: boolean; how: "next" | "stopped" } | null;
}

/** What she is told about a song that ended */
export interface ListenEnd {
    id: string;
    title: string;
    artist: string;
    /** Played to the end */
    finished: boolean;
    /** Played to the end from the top, most of it */
    whole: boolean;
    /** About how many seconds of it played */
    heardSec: number;
    /** When it ended (ms) */
    at: number;
}

const mmss = (sec: number): string => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, "0")}`;
const minutes = (sec: number): string => (sec < 90 ? `${Math.max(1, Math.round(sec))} 秒` : `${Math.round(sec / 60)} 分钟`);

/** Heard from the top to the end, most of it */
export function wasWhole(l: Listen): boolean {
    return !!l.end?.finished && l.fromSec < NEAR_TOP_SEC && l.durationSec > 0 && l.heardSec >= WHOLE_SHARE * l.durationSec;
}

/** 「听完了」「放到 3:10 / 8:23 就换了」…: how a song that ended went */
export function howItWent(l: Listen): string {
    const end = l.end;
    if (!end) return "";
    if (end.finished) {
        if (wasWhole(l)) return "听完了";
        if (l.fromSec >= NEAR_TOP_SEC) return `从 ${mmss(l.fromSec)} 起听到了结尾`;
        return `放到了结尾，但中间跳过了一段（实际放了约 ${minutes(l.heardSec)}）`;
    }
    const where = l.durationSec > 0 ? `${mmss(end.pos)} / ${mmss(l.durationSec)}` : mmss(end.pos);
    return end.how === "next" ? `放到 ${where} 就换了` : `放到 ${where}，Spotify 停了`;
}

export function endOf(l: Listen): ListenEnd {
    return { id: l.id, title: l.title, artist: l.artist, finished: !!l.end?.finished, whole: wasWhole(l), heardSec: Math.round(l.heardSec), at: l.end?.at ?? l.lastAt };
}

export class ListenLog {
    private list: Listen[] = [];

    /** The song in Spotify now, if it is being followed */
    current(): Listen | null {
        const l = this.list[this.list.length - 1];
        return l && !l.end ? l : null;
    }

    /** Songs that ended at `sinceMs` or later, oldest first */
    ended(sinceMs: number): Listen[] {
        return this.list.filter((l) => l.end && l.end.at >= sinceMs);
    }

    clear(): void {
        this.list = [];
    }

    /** What Spotify shows now (`null`: stopped, or Spotify closed); the song this reading ended, if any */
    observe(t: SpotifyTrack | null, nowMs: number): Listen | null {
        const cur = this.current();
        if (!t) {
            if (!cur) return null;
            this.close(cur, nowMs, 0, "stopped");
            return cur;
        }
        if (cur && cur.id === t.id) {
            const gapSec = Math.max(0, nowMs - cur.lastAt) / 1000;
            // back near the top, as if from the start some time since the last reading: on repeat, or started over
            const again = t.positionSec + 10 < cur.lastPos && t.positionSec <= gapSec + 10;
            if (!again) {
                if (cur.playing || t.playing) cur.heardSec += Math.max(0, Math.min(t.positionSec - cur.lastPos, gapSec + 5));
                if (t.playing) cur.pausedAt = null;
                else cur.pausedAt ??= nowMs;
                cur.lastAt = nowMs;
                cur.lastPos = t.positionSec;
                cur.playing = t.playing;
                return null;
            }
        }
        let after: Listen["after"] = null;
        if (cur) {
            this.close(cur, nowMs, t.positionSec, "next");
            if (cur.end!.finished && t.positionSec < FROM_TOP_SEC) after = { title: cur.title, same: cur.id === t.id };
        }
        // right after another song, or near the top: heard from the top
        const fromTop = (cur && t.positionSec < FROM_TOP_SEC) || t.positionSec < NEAR_TOP_SEC;
        const fromSec = fromTop ? 0 : t.positionSec;
        this.list.push({
            id: t.id,
            title: t.title,
            artist: t.artist,
            album: t.album,
            durationSec: t.durationSec,
            startAt: Math.max(cur?.lastAt ?? -Infinity, nowMs - (t.positionSec - fromSec) * 1000),
            fromSec,
            lastAt: nowMs,
            lastPos: t.positionSec,
            playing: t.playing,
            pausedAt: t.playing ? null : nowMs,
            heardSec: t.positionSec - fromSec,
            after,
            end: null
        });
        if (this.list.length > MAX_LISTENS) this.list.shift();
        return cur;
    }

    /**
     * Where the song got to before it ended. `nextPos`: how far in the song after it is, which has played about that
     * long since this one ended.
     */
    private close(l: Listen, nowMs: number, nextPos: number, how: "next" | "stopped"): void {
        const gap = Math.max(0, nowMs - l.lastAt);
        const ranSec = l.playing && gap <= MAX_GAP_MS ? Math.max(0, gap / 1000 - nextPos) : 0;
        const reached = l.durationSec > 0 ? Math.min(l.durationSec, l.lastPos + ranSec) : l.lastPos + ranSec;
        l.heardSec += Math.max(0, reached - l.lastPos);
        const finished = l.durationSec > 0 && reached >= l.durationSec - END_SLACK_SEC;
        l.end = { at: Math.min(nowMs, l.lastAt + ranSec * 1000), pos: finished ? l.durationSec : reached, finished, how };
        l.playing = false;
    }
}
