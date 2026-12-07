// How the Mac is asked what you are doing. Everything here only reads: the app in front (lsappinfo, no permission),
// Spotify's current track and a browser's current tab (AppleScript: macOS asks once whether the app that started
// her may control Spotify / the browser), and the system's 「正在播放」 (a JavaScript for Automation script that loads
// the private MediaRemote framework; osascript is an Apple binary, which is what macOS 15.4+ requires for that).
import { execFile } from "node:child_process";

export interface FrontApp {
    name: string;
    bundleId: string | null;
    pid: number | null;
}

export interface SpotifyTrack {
    title: string;
    artist: string;
    album: string;
    durationSec: number;
    positionSec: number;
    playing: boolean;
    /** spotify:track:… */
    id: string;
}

export interface NowPlaying {
    title: string;
    artist: string;
    album: string;
    durationSec: number | null;
    /** Position at `atMs` */
    elapsedSec: number | null;
    atMs: number | null;
    playing: boolean;
    /** The app playing it, when macOS says */
    bundleId: string | null;
}

export interface TabInfo {
    title: string;
    url: string;
    /** "yes" = an incognito / private window; "unknown" = the browser can't tell us */
    private: "no" | "yes" | "unknown";
    /**
     * Whether any of the browser's windows is private. Its sound comes out of one process for all windows, so
     * she only listens to a browser with no private window open. Missing (tests): the same as `private`.
     */
    anyPrivate?: "no" | "yes" | "unknown";
}

export type Probe<T> = { ok: true; value: T } | { ok: false; reason: "no_permission" | "not_running" | "broken"; message: string };

export type BrowserKind = "chromium" | "arc" | "safari";
export interface BrowserInfo {
    bundleId: string;
    /** The name AppleScript knows it by */
    app: string;
    /** What she calls it */
    name: string;
    kind: BrowserKind;
}

export const BROWSERS: BrowserInfo[] = [
    { bundleId: "com.google.Chrome", app: "Google Chrome", name: "Chrome", kind: "chromium" },
    { bundleId: "com.microsoft.edgemac", app: "Microsoft Edge", name: "Edge", kind: "chromium" },
    { bundleId: "com.brave.Browser", app: "Brave Browser", name: "Brave", kind: "chromium" },
    { bundleId: "company.thebrowser.Browser", app: "Arc", name: "Arc", kind: "arc" },
    { bundleId: "com.apple.Safari", app: "Safari", name: "Safari", kind: "safari" }
];

export const SPOTIFY_ID = "com.spotify.client";

export interface SenseProbes {
    frontApp(): Promise<FrontApp | null>;
    isRunning(bundleId: string): Promise<boolean>;
    spotify(): Promise<Probe<SpotifyTrack | null>>;
    nowPlaying(): Promise<Probe<NowPlaying | null>>;
    tab(browser: BrowserInfo): Promise<Probe<TabInfo | null>>;
}

// ---------- parsing (pure, tested) ----------

/** `lsappinfo info <ASN>`: the first line is `"Name" ASN:…`, then `bundleID="…"` and `pid = 123 …` */
export function parseAppInfo(out: string): FrontApp | null {
    const name = out.match(/^\s*"([^"]+)"\s+ASN:/m)?.[1] ?? out.match(/"LSDisplayName"\s*=\s*"([^"]+)"/)?.[1];
    if (!name) return null;
    const bundleId = out.match(/bundleID\s*=\s*"([^"]+)"/)?.[1] ?? out.match(/"CFBundleIdentifier"\s*=\s*"([^"]+)"/)?.[1] ?? null;
    const pid = Number(out.match(/\bpid\s*=\s*(\d+)/)?.[1]);
    return { name, bundleId, pid: Number.isFinite(pid) && pid > 0 ? pid : null };
}

/** Fields come back joined by the unit separator (ASCII 31), so titles with tabs or commas stay whole */
export const SEP = "\u001f";

const num = (s: string | undefined): number => {
    const n = Number(String(s ?? "").trim().replace(",", "."));
    return Number.isFinite(n) ? n : 0;
};

export function parseSpotify(out: string): SpotifyTrack | null {
    const text = out.replace(/\r?\n$/, "");
    if (!text || text === "stopped") return null;
    const [state, title, artist, album, durationMs, position, id] = text.split(SEP);
    if (!title) return null;
    return {
        title: title.trim(),
        artist: (artist ?? "").trim(),
        album: (album ?? "").trim(),
        durationSec: num(durationMs) / 1000,
        positionSec: num(position),
        playing: state === "playing",
        id: (id ?? "").trim() || `${title}\u0000${artist}`
    };
}

export function parseTab(out: string): TabInfo | null {
    const text = out.replace(/\r?\n$/, "");
    if (!text) return null;
    const [mode, title, url, any] = text.split(SEP);
    if (url === undefined) return null;
    const m = (mode ?? "").trim().toLowerCase();
    const priv: TabInfo["private"] = m === "incognito" || m === "true" ? "yes" : m === "unknown" ? "unknown" : "no";
    const a = (any ?? "").trim().toLowerCase();
    const anyPrivate: TabInfo["private"] = priv === "yes" || a === "yes" ? "yes" : a === "no" ? priv : "unknown";
    return { title: (title ?? "").trim(), url: url.trim(), private: priv, anyPrivate };
}

export function parseNowPlaying(out: string): Probe<NowPlaying | null> {
    let j: Record<string, unknown>;
    try {
        j = JSON.parse(out.trim()) as Record<string, unknown>;
    } catch {
        return { ok: false, reason: "broken", message: "读不懂系统「正在播放」的回答" };
    }
    if (j["ok"] !== true) return { ok: false, reason: "broken", message: String(j["error"] ?? "系统「正在播放」读不到") };
    const item = j["item"];
    if (!item || typeof item !== "object") return { ok: true, value: null };
    const it = item as Record<string, unknown>;
    const str = (k: string): string => (typeof it[k] === "string" ? (it[k] as string).trim() : "");
    const n = (k: string): number | null => (typeof it[k] === "number" && Number.isFinite(it[k]) ? (it[k] as number) : null);
    const title = str("title");
    if (!title) return { ok: true, value: null };
    return {
        ok: true,
        value: {
            title,
            artist: str("artist"),
            album: str("album"),
            durationSec: n("duration"),
            elapsedSec: n("elapsed"),
            atMs: n("timestamp"),
            playing: (n("rate") ?? 0) > 0,
            bundleId: str("bundleId") || null
        }
    };
}

/** What osascript's error says */
export function scriptFailure(message: string): Probe<never> {
    if (/-1743|not authori[sz]ed|不允许|未获得授权/i.test(message)) return { ok: false, reason: "no_permission", message };
    if (/-600|isn.t running|没有运行/i.test(message)) return { ok: false, reason: "not_running", message };
    return { ok: false, reason: "broken", message: message.split("\n")[0]!.slice(0, 200) };
}

// ---------- the scripts ----------

// Variable names: AppleScript reads "st", "nd", "rd" and "th" as parts of ordinals (1st, 2nd…), so `set st to`
// doesn't even compile (-2741, seen on a Mac). Spelled-out names only.
export const SPOTIFY_SCRIPT = `tell application "Spotify"
    set playerState to player state as string
    if playerState is "stopped" then return "stopped"
    set theTrack to current track
    set sep to ASCII character 31
    return playerState & sep & (name of theTrack) & sep & (artist of theTrack) & sep & (album of theTrack) & sep & ((duration of theTrack) as string) & sep & ((player position) as string) & sep & (id of theTrack)
end tell`;

export function tabScript(b: BrowserInfo): string {
    if (b.kind === "safari") {
        return `tell application "Safari"
    if (count of windows) is 0 then return ""
    set w to front window
    set sep to ASCII character 31
    return "unknown" & sep & (name of current tab of w) & sep & (URL of current tab of w) & sep & "unknown"
end tell`;
    }
    if (b.kind === "arc") {
        return `tell application "Arc"
    if (count of windows) is 0 then return ""
    set w to front window
    set sep to ASCII character 31
    set m to "unknown"
    try
        if incognito of w then
            set m to "incognito"
        else
            set m to "normal"
        end if
    end try
    set anyInc to "no"
    try
        repeat with x in windows
            if incognito of x then set anyInc to "yes"
        end repeat
    on error
        set anyInc to "unknown"
    end try
    return m & sep & (title of active tab of w) & sep & (URL of active tab of w) & sep & anyInc
end tell`;
    }
    return `tell application "${b.app}"
    if (count of windows) is 0 then return ""
    set w to front window
    set sep to ASCII character 31
    set anyInc to "no"
    try
        repeat with x in windows
            if (mode of x) is "incognito" then set anyInc to "yes"
        end repeat
    on error
        set anyInc to "unknown"
    end try
    return (mode of w) & sep & (title of active tab of w) & sep & (URL of active tab of w) & sep & anyInc
end tell`;
}

/** JavaScript for Automation: the system's now-playing item through MediaRemote's MRNowPlayingRequest */
export const NOW_PLAYING_JXA = `ObjC.import("Foundation");
function run() {
    try {
        var bundle = $.NSBundle.bundleWithPath("/System/Library/PrivateFrameworks/MediaRemote.framework/");
        if (!bundle || bundle.isNil() || !bundle.load) return JSON.stringify({ ok: false, error: "MediaRemote 载入不了" });
        var Req = $.MRNowPlayingRequest;
        if (!Req || (Req.isNil && Req.isNil())) Req = $.NSClassFromString("MRNowPlayingRequest");
        if (!Req || (Req.isNil && Req.isNil())) return JSON.stringify({ ok: false, error: "这个 macOS 上没有 MRNowPlayingRequest" });
        var item = Req.localNowPlayingItem;
        if (!item || item.isNil()) return JSON.stringify({ ok: true, item: null });
        var info = item.nowPlayingInfo;
        if (!info || info.isNil()) return JSON.stringify({ ok: true, item: null });
        var val = function (k) {
            var v = info.valueForKey(k);
            if (!v || v.isNil()) return null;
            var j = v.js;
            if (j instanceof Date) return j.getTime();
            if (typeof j === "string" || typeof j === "number") return j;
            return null;
        };
        var bundleId = null;
        try {
            var path = Req.localNowPlayingPlayerPath;
            if (path && !path.isNil()) {
                var client = path.client;
                if (client && !client.isNil()) bundleId = client.bundleIdentifier.js || null;
            }
        } catch (e) {}
        return JSON.stringify({
            ok: true,
            item: {
                title: val("kMRMediaRemoteNowPlayingInfoTitle"),
                artist: val("kMRMediaRemoteNowPlayingInfoArtist"),
                album: val("kMRMediaRemoteNowPlayingInfoAlbum"),
                duration: val("kMRMediaRemoteNowPlayingInfoDuration"),
                elapsed: val("kMRMediaRemoteNowPlayingInfoElapsedTime"),
                rate: val("kMRMediaRemoteNowPlayingInfoPlaybackRate"),
                timestamp: val("kMRMediaRemoteNowPlayingInfoTimestamp"),
                bundleId: bundleId
            }
        });
    } catch (e) {
        return JSON.stringify({ ok: false, error: String(e) });
    }
}`;

// ---------- the real thing (macOS) ----------

function run(cmd: string, args: string[], timeout = 4000): Promise<{ out: string; err: string | null }> {
    return new Promise((resolve) =>
        execFile(cmd, args, { timeout, maxBuffer: 256 * 1024 }, (error, stdout, stderr) =>
            resolve({ out: String(stdout ?? ""), err: error ? String(stderr || error.message) : null })
        )
    );
}

/** AppleScript waits while macOS asks you (the first time) whether she may control Spotify or the browser */
const osascript = (script: string, lang: "AppleScript" | "JavaScript" = "AppleScript"): Promise<{ out: string; err: string | null }> =>
    run("/usr/bin/osascript", ["-l", lang, "-e", script], lang === "AppleScript" ? 60_000 : 8_000);

export const macProbes: SenseProbes = {
    async frontApp() {
        const front = await run("/usr/bin/lsappinfo", ["front"], 2000);
        const asn = front.out.trim();
        if (front.err || !asn) return null;
        const info = await run("/usr/bin/lsappinfo", ["info", asn], 2000);
        return info.err ? null : parseAppInfo(info.out);
    },
    async isRunning(bundleId) {
        const r = await run("/usr/bin/lsappinfo", ["find", `bundleid=${bundleId}`], 2000);
        return !r.err && /ASN:/.test(r.out);
    },
    async spotify() {
        const r = await osascript(SPOTIFY_SCRIPT);
        return r.err ? scriptFailure(r.err) : { ok: true, value: parseSpotify(r.out) };
    },
    async nowPlaying() {
        const r = await osascript(NOW_PLAYING_JXA, "JavaScript");
        return r.err ? { ok: false, reason: "broken", message: r.err.split("\n")[0]!.slice(0, 200) } : parseNowPlaying(r.out);
    },
    async tab(b) {
        const r = await osascript(tabScript(b));
        return r.err ? scriptFailure(r.err) : { ok: true, value: parseTab(r.out) };
    }
};

// ---------- tests: values set by hand ----------

export interface FakeSenseState {
    front: FrontApp | null;
    running: string[];
    spotify: Probe<SpotifyTrack | null>;
    nowPlaying: Probe<NowPlaying | null>;
    tabs: Record<string, Probe<TabInfo | null>>;
}

export function fakeProbes(): { probes: SenseProbes; state: FakeSenseState } {
    const state: FakeSenseState = {
        front: null,
        running: [],
        spotify: { ok: true, value: null },
        nowPlaying: { ok: true, value: null },
        tabs: {}
    };
    const probes: SenseProbes = {
        frontApp: async () => state.front,
        isRunning: async (id) => state.running.includes(id),
        spotify: async () => state.spotify,
        nowPlaying: async () => state.nowPlaying,
        tab: async (b) => state.tabs[b.bundleId] ?? { ok: true, value: null }
    };
    return { probes, state };
}
