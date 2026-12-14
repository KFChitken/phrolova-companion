// 「我们听过的歌」: the songs played on Spotify on this Mac, kept in her memory folder (听过的歌.json): title, artist, the
// Spotify link, how many times, how many of those it was heard through, and the part of the day you usually play
// it; and how long you listened each day. A song counts once it has played for half a minute (a loop counts again).
// Songs she put on herself are kept too. What goes to Claude: a few of the songs in the message when you two talk
// about music, a short summary of your listening in her memory (made once a day), and today's time.
import { readFileSync, writeFileSync } from "node:fs";

import type { SongView } from "../../shared/actions";
import { dayKey, shiftDay } from "../chat/memory";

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
    /** Times it was heard through, from the top (as 「她能看到的」 followed it) */
    done: number;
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
/** Days of listening time kept */
const MAX_DAYS = 60;
/** In her summary: the most played songs and artists, and the days back */
const TOP_SONGS = 6;
const TOP_ARTISTS = 3;
const WEEK = 7;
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
/** "2026-12-12" → 「12月12日」 */
const dayName = (day: string): string => `${Number(day.slice(5, 7))}月${Number(day.slice(8, 10))}日`;

/** 「40 分钟」「1 小时 20 分」 */
export function listenTime(sec: number): string {
    const min = Math.round(sec / 60);
    if (min < 60) return `${Math.max(1, min)} 分钟`;
    const h = Math.floor(min / 60);
    const m = min % 60;
    return m ? `${h} 小时 ${m} 分` : `${h} 小时`;
}

/** Each artist of a Spotify artist line ("A, B" or "A & B") */
const artistsOf = (artist: string): string[] =>
    artist
        .split(/\s*[,，、&]\s*|\s+feat\.?\s+/i)
        .map((a) => a.trim())
        .filter(Boolean);

/** A time through a song, as 「她能看到的」 followed it */
export interface HeardSong {
    id: string;
    title: string;
    artist: string;
    /** Heard through from the top */
    whole: boolean;
    heardSec: number;
    /** When it ended (ms) */
    at: number;
}

export class MusicLibrary {
    private songs: SongEntry[] = [];
    /** Seconds listened and songs heard (half a minute or more) by day (her days: from 4 AM) */
    private days: Record<string, { sec: number; songs: number }> = {};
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
            const j = JSON.parse(readFileSync(this.path, "utf8")) as { songs?: unknown; days?: unknown };
            if (j.days && typeof j.days === "object") {
                for (const [day, v] of Object.entries(j.days as Record<string, unknown>)) {
                    const d = v as { sec?: unknown; songs?: unknown };
                    if (/^\d{4}-\d{2}-\d{2}$/.test(day)) this.days[day] = { sec: Math.max(0, Number(d?.sec) || 0), songs: Math.max(0, Number(d?.songs) || 0) };
                }
            }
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
                    done: Math.max(0, Number(s.done) || 0),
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
            writeFileSync(this.path, JSON.stringify({ about: "弗洛洛记下的、你们在这台 Mac 上用 Spotify 听过的歌，和每天听了多久", songs: this.songs, days: this.days }, null, 2), "utf8");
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
            e = { id, title, artist, plays: 0, byHer: 0, done: 0, firstAt: at, lastAt: at, parts: [0, 0, 0, 0] };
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

    /** A time through a song ended: its time goes to that day, and a song heard through is counted */
    noteListen(h: HeardSong): void {
        const sec = Math.max(0, Math.round(h.heardSec));
        if (!sec && !h.whole) return;
        const day = dayKey(new Date(h.at));
        const d = (this.days[day] ??= { sec: 0, songs: 0 });
        d.sec += sec;
        if (sec >= COUNT_SEC) d.songs++;
        const keys = Object.keys(this.days).sort();
        for (const k of keys.slice(0, Math.max(0, keys.length - MAX_DAYS))) delete this.days[k];
        if (h.whole && h.id.startsWith("spotify:track:") && h.title) this.entry(h.id, h.title, h.artist).done++;
        this.save();
    }

    /** Seconds listened today (songs that ended; not the one playing now) */
    todaySec(): number {
        return this.days[dayKey(this.now())]?.sec ?? 0;
    }

    /**
     * Your listening, for her memory: the most played songs and artists, when you usually listen, and how long each
     * of the last days (not today). Null with nothing to say.
     */
    summary(): string | null {
        const lines: string[] = [];
        const played = this.songs.filter((e) => e.plays > 0);
        const top = [...played].sort((a, b) => b.plays - a.plays || b.lastAt.localeCompare(a.lastAt)).slice(0, TOP_SONGS);
        if (top.length) {
            const since = played.reduce((m, e) => (e.firstAt < m ? e.firstAt : m), played[0]!.firstAt);
            lines.push(
                `- 最常听的歌（从 ${short(new Date(since))} 开始记）：${top.map((e) => `《${e.title}》${e.artist ? `— ${e.artist}` : ""}（${e.plays} 次${e.done ? `，完整听完 ${e.done} 次` : ""}）`).join("；")}`
            );
        }
        const byArtist = new Map<string, { name: string; plays: number }>();
        for (const e of played) {
            for (const name of artistsOf(e.artist)) {
                const k = norm(name);
                if (!k) continue;
                const a = byArtist.get(k) ?? { name, plays: 0 };
                a.plays += e.plays;
                byArtist.set(k, a);
            }
        }
        const artists = [...byArtist.values()].filter((a) => a.plays >= 3).sort((a, b) => b.plays - a.plays).slice(0, TOP_ARTISTS);
        if (artists.length) lines.push(`- 最常听的歌手：${artists.map((a) => `${a.name}（${a.plays} 次）`).join("、")}`);
        const parts = played.reduce<number[]>((acc, e) => acc.map((n, i) => n + e.parts[i]!), [0, 0, 0, 0]);
        const total = parts.reduce((a, b) => a + b, 0);
        const most = parts.indexOf(Math.max(...parts));
        const share = total ? parts[most]! / total : 0;
        if (total >= 10 && share >= 0.4) lines.push(share >= 0.95 ? `- 几乎都在${PARTS[most]}听` : `- 多在${PARTS[most]}听（约 ${Math.round(share * 10)} 成）`);
        const today = dayKey(this.now());
        const first = Object.keys(this.days).sort()[0];
        if (first && first < today) {
            const week: string[] = [];
            let sum = 0;
            let n = 0;
            for (let i = 1; i <= WEEK; i++) {
                const day = shiftDay(today, i);
                if (day < first) break;
                const sec = this.days[day]?.sec ?? 0;
                sum += sec;
                n++;
                week.push(`${dayName(day)} ${sec >= 60 ? listenTime(sec) : "没怎么听"}`);
            }
            if (sum >= 60) lines.push(`- 最近${n < WEEK ? ` ${n} 天（${dayName(first)} 才开始记）` : ` ${WEEK} 天`}每天听了多久：${week.join("、")}；一共 ${listenTime(sum)}，平均每天约 ${listenTime(sum / n)}`);
        }
        return lines.length ? lines.join("\n") : null;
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
        const plays = e.plays ? `放过 ${e.plays} 次${e.done ? `（完整听完 ${e.done} 次）` : ""}${when}` : "还没完整放过";
        const her = e.byHer ? `（你放过 ${e.byHer} 次）` : "";
        return `《${e.title}》${e.artist ? `— ${e.artist}` : ""}：${plays}，最近 ${short(new Date(e.lastAt))}${her}`;
    }

    views(n: number): SongView[] {
        return this.pick(n, 0).map((e) => ({ title: e.title, artist: e.artist, plays: e.plays, byHer: e.byHer, lastAt: e.lastAt }));
    }

    clear(): void {
        this.songs = [];
        this.days = {};
        this.cur = null;
        this.save();
    }
}
