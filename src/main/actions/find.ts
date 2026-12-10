// Finding a song you never played here: Apple's free music search (iTunes Search, no account) finds the song, and
// song.link (Odesli, free, no account) turns it into a Spotify link. Only the song name she wrote goes out. When
// neither finds it, the caller opens Spotify's own search page instead. Spotify's Web API isn't used: its rules
// forbid AI assistants.
import { norm, splitQuery } from "./library";

export interface FoundSong {
    uri: string;
    title: string;
    artist: string;
}

export type FetchJson = (url: string) => Promise<{ status: number; json: () => Promise<unknown> }>;

/** Stores tried in order: the US one first, then the ones with the most Chinese and Japanese songs */
const STORES = ["US", "TW", "HK", "JP"];
const hasCjk = (s: string): boolean => /[぀-ヿ㐀-鿿]/.test(s);

export function itunesUrl(term: string, country: string): string {
    return `https://itunes.apple.com/search?term=${encodeURIComponent(term)}&media=music&entity=song&limit=10&country=${country}`;
}

export function odesliUrl(itunesId: number, country = "US"): string {
    return `https://api.song.link/v1-alpha.1/links?platform=itunes&type=song&id=${itunesId}&userCountry=${country}&songIfSingle=true`;
}

/** The search result that is the song asked for, or null */
export function pickItunes(json: unknown, query: string): { id: number; title: string; artist: string } | null {
    const results = (json as { results?: unknown })?.results;
    if (!Array.isArray(results)) return null;
    const { title, artist } = splitQuery(query);
    const t = norm(title);
    const a = norm(artist);
    let best: { id: number; title: string; artist: string; score: number } | null = null;
    for (const r of results as Record<string, unknown>[]) {
        if (r["kind"] !== "song" || typeof r["trackId"] !== "number" || typeof r["trackName"] !== "string") continue;
        const rt = norm(r["trackName"]);
        // "晴天 (Live)" still is 晴天; the version without brackets wins a tie
        const bare = norm(r["trackName"].replace(/\s*[(（[【].*?[)）\]】]\s*/g, ""));
        const ra = norm(typeof r["artistName"] === "string" ? r["artistName"] : "");
        let score = rt === t ? 4 : bare === t ? 3 : t.length >= 2 && (rt.includes(t) || t.includes(bare)) ? 1 : 0;
        if (!score) continue;
        if (a) {
            if (!ra || !(ra.includes(a) || a.includes(ra))) continue;
            score += 2;
        }
        if (!best || score > best.score) best = { id: r["trackId"], title: r["trackName"], artist: typeof r["artistName"] === "string" ? r["artistName"] : "", score };
    }
    return best ? { id: best.id, title: best.title, artist: best.artist } : null;
}

/** The Spotify track in song.link's answer, or null */
export function readOdesli(json: unknown): FoundSong | null {
    const j = json as { linksByPlatform?: Record<string, { url?: string; nativeAppUriDesktop?: string; entityUniqueId?: string }>; entitiesByUniqueId?: Record<string, { title?: string; artistName?: string }> };
    const link = j?.linksByPlatform?.["spotify"];
    if (!link) return null;
    const raw = link.nativeAppUriDesktop ?? "";
    const fromUrl = link.url?.match(/open\.spotify\.com\/track\/([A-Za-z0-9]{8,40})/)?.[1];
    const id = raw.match(/^spotify:track:([A-Za-z0-9]{8,40})$/)?.[1] ?? fromUrl;
    if (!id) return null;
    const entity = link.entityUniqueId ? j.entitiesByUniqueId?.[link.entityUniqueId] : undefined;
    return { uri: `spotify:track:${id}`, title: entity?.title ?? "", artist: entity?.artistName ?? "" };
}

/** iTunes Search, then song.link; null when the song isn't found on Spotify this way */
export async function findSong(query: string, fetchJson: FetchJson, log?: (m: string) => void): Promise<FoundSong | null> {
    const { title, artist } = splitQuery(query);
    const term = [title, artist].filter(Boolean).join(" ");
    const stores = hasCjk(term) ? ["TW", "HK", "US", "JP"] : STORES;
    for (const store of stores) {
        let hit: ReturnType<typeof pickItunes> = null;
        try {
            const res = await fetchJson(itunesUrl(term, store));
            if (res.status !== 200) {
                log?.(`[放歌] iTunes 搜索（${store}）回了 ${res.status}`);
                continue;
            }
            hit = pickItunes(await res.json(), query);
        } catch (err) {
            log?.(`[放歌] iTunes 搜索（${store}）出错：${(err as Error).message}`);
            continue;
        }
        if (!hit) continue;
        try {
            const res = await fetchJson(odesliUrl(hit.id, store));
            if (res.status !== 200) {
                log?.(`[放歌] song.link 回了 ${res.status}`);
                return null;
            }
            const found = readOdesli(await res.json());
            if (found) return { uri: found.uri, title: found.title || hit.title, artist: found.artist || hit.artist };
            log?.(`[放歌] song.link 没有《${hit.title}》的 Spotify 链接`);
            return null;
        } catch (err) {
            log?.(`[放歌] song.link 出错：${(err as Error).message}`);
            return null;
        }
    }
    return null;
}

/** Tests: songs whose names contain 「找不到」 aren't found; others get a made-up Spotify id */
export async function fakeFindSong(query: string): Promise<FoundSong | null> {
    if (query.includes("找不到")) return null;
    const { title, artist } = splitQuery(query);
    const id = Array.from(norm(query))
        .map((c) => c.codePointAt(0)!.toString(36))
        .join("")
        .replace(/[^A-Za-z0-9]/g, "")
        .slice(0, 22)
        .padEnd(22, "x");
    return { uri: `spotify:track:${id}`, title, artist: artist || "某位歌手" };
}
