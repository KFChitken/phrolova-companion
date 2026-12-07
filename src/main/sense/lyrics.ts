// Spotify's lyrics, from LRCLIB (https://lrclib.net), a free and open lyrics database. Only the song's title, artist,
// album and length are sent there. Timed (LRC) lyrics let her know which line you are at.

export interface LrcLine {
    /** Seconds from the start */
    t: number;
    text: string;
}

export interface Lyrics {
    instrumental: boolean;
    /** Timed lines, sorted; empty when only plain lyrics exist */
    lines: LrcLine[];
}

export interface SongQuery {
    title: string;
    artist: string;
    album: string;
    durationSec: number;
}

/** "[01:02.34]text" lines (several stamps on one line allowed); tags like [ar:…] are skipped */
export function parseLrc(lrc: string): LrcLine[] {
    const out: LrcLine[] = [];
    for (const raw of lrc.split(/\r?\n/)) {
        const stamps = [...raw.matchAll(/\[(\d{1,3}):(\d{1,2}(?:[.:]\d{1,3})?)\]/g)];
        if (!stamps.length) continue;
        const text = raw.replace(/\[[^\]]*\]/g, "").trim();
        for (const s of stamps) {
            const t = Number(s[1]) * 60 + Number(s[2]!.replace(":", "."));
            if (Number.isFinite(t)) out.push({ t, text });
        }
    }
    return out.sort((a, b) => a.t - b.t);
}

/** The line being sung at `pos` seconds, with the one before and after (blank lines skipped) */
export function lyricAt(lines: LrcLine[], pos: number): { prev: string | null; line: string | null; next: string | null } {
    const sung = lines.filter((l) => l.text);
    let i = -1;
    for (let k = 0; k < sung.length; k++) {
        if (sung[k]!.t <= pos + 0.3) i = k;
        else break;
    }
    // a long instrumental gap after a line: say nothing is being sung
    const cur = i >= 0 ? sung[i]! : null;
    const nxt = sung[i + 1] ?? null;
    const gapOver = cur && nxt ? pos - cur.t > 15 && nxt.t - cur.t > 20 : cur ? pos - cur.t > 15 : false;
    return {
        prev: i > 0 ? sung[i - 1]!.text : null,
        line: cur && !gapOver ? cur.text : null,
        next: nxt?.text ?? null
    };
}

type Fetch = (url: string) => Promise<{ status: number; json: () => Promise<unknown> }>;

const API = "https://lrclib.net/api";

interface Record_ {
    duration?: unknown;
    instrumental?: unknown;
    syncedLyrics?: unknown;
    plainLyrics?: unknown;
}

function toLyrics(r: Record_): Lyrics | null {
    if (r.instrumental === true) return { instrumental: true, lines: [] };
    if (typeof r.syncedLyrics === "string" && r.syncedLyrics.trim()) return { instrumental: false, lines: parseLrc(r.syncedLyrics) };
    if (typeof r.plainLyrics === "string" && r.plainLyrics.trim()) return { instrumental: false, lines: [] };
    return null;
}

/** Looks a song up: the exact match first (title, artist, album, length ±2 s), then a search */
export async function findLyrics(q: SongQuery, fetch: Fetch): Promise<Lyrics | null> {
    const base = { track_name: q.title, artist_name: q.artist };
    const exact = new URLSearchParams({ ...base, ...(q.album ? { album_name: q.album } : {}), ...(q.durationSec > 0 ? { duration: String(Math.round(q.durationSec)) } : {}) });
    const r1 = await fetch(`${API}/get?${exact}`);
    if (r1.status === 200) {
        const got = toLyrics((await r1.json()) as Record_);
        if (got) return got;
    }
    const r2 = await fetch(`${API}/search?${new URLSearchParams(base)}`);
    if (r2.status !== 200) return null;
    const list = (await r2.json()) as unknown;
    if (!Array.isArray(list)) return null;
    const close = (list as Record_[]).filter((r) => !(q.durationSec > 0) || (typeof r.duration === "number" && Math.abs(r.duration - q.durationSec) <= 3));
    for (const r of [...close.filter((r) => typeof r.syncedLyrics === "string"), ...close]) {
        const got = toLyrics(r);
        if (got) return got;
    }
    return null;
}
