// 「我们听过的歌」: the songs played on Spotify on this Mac, kept in her memory folder (听过的歌.json): title, artist, the
// Spotify link, how many times, and the part of the day you usually play it. A song counts once it has played for
// half a minute (a loop counts again). Songs she put on herself are kept too. Nothing here leaves the Mac; a few
// of the songs go to Claude in the message when you two talk about music.
import { readFileSync, writeFileSync } from "node:fs";

import type { SongView } from "../../shared/actions";

/** 早上 5–11, 下午 11–17, 晚上 17–23, 深夜 23–5 */
export const PARTS = ["早上", "下午", "晚上", "深夜"] as const;
export const partOf = (d: Date): number => {
    const h = d.getHours();
    return h >= 5 && h < 11 ? 0 : h >= 11 && h < 17 ? 1 : h >= 17 && h < 23 ? 2 : 3;
};

export interface SongEntry {
    /** spotify:track:… */
    id: string;
    title: string;
    artist: string;
    plays: number;
    byHer: number;
    /** ISO */
    firstAt: string;
    lastAt: string;
    /** Plays by part of the day (PARTS) */
    parts: [number, number, number, number];
}

/** What the library is shown when Spotify is read */
export interface SeenTrack {
    id: string;
    title: string;
    artist: string;
    playing: boolean;
    positionSec: number;
    durationSec: number;
}

const MAX_SONGS = 600;
/** Seconds of a song before it counts as played (or half of a shorter one) */
const COUNT_SEC = 30;

/** For matching names as people write them: no case, spaces, punctuation or brackets */
export function norm(s: string): string {
    return s
        .normalize("NFKC")
        .toLowerCase()
        .replace(/[\s《》「」『』“”"'‘’()（）[\]【】·・.,，。!！?？:：;；\-–—_~～/\\|]+/g, "");
}

/** "晴天 - 周杰伦", "晴天 — 周杰伦", "Lacrimosa by Mozart", "《晴天》周杰伦" → title and artist */
export function splitQuery(q: string): { title: string; artist: string } {
    const s = q.trim();
    const book = s.match(/^《([^》]+)》\s*[-–—]?\s*(.*)$/);
    if (book) return { title: book[1]!.trim(), artist: book[2]!.trim() };
    const dash = s.split(/\s+[-–—]\s+|\s*[—–]\s*|\s*／\s*|\s+by\s+/i);
    if (dash.length >= 2) return { title: dash[0]!.trim(), artist: dash.slice(1).join(" ").trim() };
    return { title: s, artist: "" };
}

const short = (d: Date): string => `${d.getMonth() + 1}月${d.getDate()}日`;

export class MusicLibrary {
    private songs: SongEntry[] = [];
    /** The song being listened to now: counted once per time through */
    private cur: { id: string; counted: boolean; lastPos: number } | null = null;

    constructor(
        private readonly path: string | null,
        private readonly now: () => Date = () => new Date(),
        private readonly log?: (m: string) => void
    ) {
        this.load();
    }

    private load(): void {
        if (!this.path) return;
        try {
            const j = JSON.parse(readFileSync(this.path, "utf8")) as { songs?: unknown };
            if (!Array.isArray(j.songs)) return;
            for (const raw of j.songs) {
                const s = raw as Partial<SongEntry>;
                if (typeof s.id !== "string" || typeof s.title !== "string") continue;
                const parts = Array.isArray(s.parts) && s.parts.length === 4 ? (s.parts.map((n) => Math.max(0, Number(n) || 0)) as SongEntry["parts"]) : [0, 0, 0, 0];
                this.songs.push({
                    id: s.id,
                    title: s.title,
                    artist: typeof s.artist === "string" ? s.artist : "",
                    plays: Math.max(0, Number(s.plays) || 0),
                    byHer: Math.max(0, Number(s.byHer) || 0),
                    firstAt: typeof s.firstAt === "string" ? s.firstAt : new Date(0).toISOString(),
                    lastAt: typeof s.lastAt === "string" ? s.lastAt : new Date(0).toISOString(),
                    parts: parts as SongEntry["parts"]
                });
            }
        } catch {
            // no library yet
        }
    }

    private save(): void {
        if (!this.path) return;
        try {
            writeFileSync(this.path, JSON.stringify({ about: "弗洛洛记下的、你们在这台 Mac 上用 Spotify 听过的歌", songs: this.songs }, null, 2), "utf8");
        } catch (err) {
            this.log?.(`[放歌] 保存听过的歌失败：${(err as Error).message}`);
        }
    }

    get size(): number {
        return this.songs.length;
    }

    private entry(id: string, title: string, artist: string): SongEntry {
        let e = this.songs.find((s) => s.id === id);
        const at = this.now().toISOString();
        if (!e) {
            e = { id, title, artist, plays: 0, byHer: 0, firstAt: at, lastAt: at, parts: [0, 0, 0, 0] };
            this.songs.push(e);
            if (this.songs.length > MAX_SONGS) {
                // the least played of the oldest go first
                const drop = [...this.songs].sort((a, b) => a.plays + a.byHer - (b.plays + b.byHer) || a.lastAt.localeCompare(b.lastAt))[0]!;
                this.songs = this.songs.filter((s) => s !== drop);
            }
        }
        if (title) e.title = title;
        if (artist) e.artist = artist;
        return e;
    }

    /** What Spotify is playing, every few seconds; true when a play was counted */
    observe(t: SeenTrack | null): boolean {
        if (!t || !t.id.startsWith("spotify:track:")) return false;
        const restarted = this.cur?.id === t.id && t.positionSec + 5 < this.cur.lastPos && t.positionSec < 20;
        if (!this.cur || this.cur.id !== t.id || restarted) this.cur = { id: t.id, counted: false, lastPos: t.positionSec };
        this.cur.lastPos = t.positionSec;
        if (!t.playing || this.cur.counted) return false;
        const need = t.durationSec > 0 ? Math.min(COUNT_SEC, t.durationSec / 2) : COUNT_SEC;
        if (t.positionSec < need) return false;
        this.cur.counted = true;
        const e = this.entry(t.id, t.title, t.artist);
        e.plays++;
        e.lastAt = this.now().toISOString();
        e.parts[partOf(this.now())]++;
        this.save();
        return true;
    }

    /** She put this song on herself */
    noteByHer(id: string, title: string, artist: string): void {
        if (!id.startsWith("spotify:track:") || !title) return;
        const e = this.entry(id, title, artist);
        e.byHer++;
        e.lastAt = this.now().toISOString();
        this.save();
    }

    /** The song a name means ("晴天 - 周杰伦", "晴天"), the most played when several fit; null when none */
    find(query: string): SongEntry | null {
        const { title, artist } = splitQuery(query);
        const t = norm(title);
        const a = norm(artist);
        if (!t) return null;
        let best: { e: SongEntry; score: number } | null = null;
        for (const e of this.songs) {
            const et = norm(e.title);
            const ea = norm(e.artist);
            let score = 0;
            if (et === t) score = 3;
            else if (t.length >= 2 && (et.includes(t) || t.includes(et))) score = 2;
            else if (!a && norm(`${e.title}${e.artist}`) === t) score = 3;
            if (!score) continue;
            if (a) {
                if (!ea || !(ea.includes(a) || a.includes(ea))) continue;
                score += 2;
            }
            if (!best || score > best.score || (score === best.score && e.plays + e.byHer > best.e.plays + best.e.byHer)) best = { e, score };
        }
        return best?.e ?? null;
    }

    /** The most played and the latest, for her to pick from */
    pick(top = 8, recent = 4): SongEntry[] {
        const byPlays = [...this.songs].sort((a, b) => b.plays + b.byHer - (a.plays + a.byHer) || b.lastAt.localeCompare(a.lastAt)).slice(0, top);
        const latest = [...this.songs].sort((a, b) => b.lastAt.localeCompare(a.lastAt)).filter((s) => !byPlays.includes(s)).slice(0, recent);
        return [...byPlays, ...latest];
    }

    /** 「《晴天》— 周杰伦：放过 12 次，多在晚上，最近 12月8日（你放过 2 次）」 */
    describe(e: SongEntry): string {
        const total = e.parts.reduce((a, b) => a + b, 0);
        const most = e.parts.indexOf(Math.max(...e.parts));
        const when = total >= 3 && e.parts[most]! / total >= 0.5 ? `，多在${PARTS[most]}` : "";
        const plays = e.plays ? `放过 ${e.plays} 次${when}` : "还没完整放过";
        const her = e.byHer ? `（你放过 ${e.byHer} 次）` : "";
        return `《${e.title}》${e.artist ? `— ${e.artist}` : ""}：${plays}，最近 ${short(new Date(e.lastAt))}${her}`;
    }

    views(n: number): SongView[] {
        return this.pick(n, 0).map((e) => ({ title: e.title, artist: e.artist, plays: e.plays, byHer: e.byHer, lastAt: e.lastAt }));
    }

    clear(): void {
        this.songs = [];
        this.cur = null;
        this.save();
    }
}
