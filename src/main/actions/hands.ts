// What her hands do on the Mac: each action is a fixed AppleScript or a fixed command with her values quoted in,
// never a script or command she writes. Spotify through its own AppleScript (the same door 「她能看到的」 reads it
// through), the Mac's volume, `open` for apps, `shortcuts run` for Do Not Disturb, Reminders and Calendar.
// The tests and the smoke run use the fake hands at the bottom.
import { execFile } from "node:child_process";

import type { PlayerOp } from "../../shared/life";
import { type BrowserInfo, SEP } from "../sense/probes";

export type Done = { ok: true; note?: string } | { ok: false; why: string; permission?: boolean };

export interface SpotifyNow {
    running: boolean;
    playing: boolean;
    /** 0–100, null when Spotify isn't running */
    volume: number | null;
    track: { id: string; title: string; artist: string } | null;
}

/** A tab in one of your browsers, as her hands see it */
export interface BrowserTab {
    /** The window's id */
    window: string;
    /** Chrome-family and Arc: the tab's id; Safari: its place in the window (1, 2, …) */
    tab: string;
    /** An incognito window ("unknown" in Safari, which can't tell) */
    private: "no" | "yes" | "unknown";
    /** The tab in front in its window */
    active: boolean;
    title: string;
    url: string;
    /** Windows front first: 0 is the front window */
    order: number;
}

export type TabsResult = { tabs: BrowserTab[] } | { error: string; permission: boolean };
/** What a script in each tab returned (null where it failed); `jsOff`: the browser doesn't let scripts in */
export type InTabsResult = { results: (string | null)[]; jsOff: boolean } | { error: string; permission: boolean };

export interface MacHands {
    spotifyNow(): Promise<SpotifyNow | { error: string; permission: boolean }>;
    /** Starts Spotify first if it isn't running */
    spotifyPlay(uri: string): Promise<Done>;
    spotifyOp(op: PlayerOp): Promise<Done>;
    spotifySeek(sec: number): Promise<Done>;
    spotifyVolume(volume: number): Promise<Done>;
    systemVolume(): Promise<number | null>;
    setSystemVolume(volume: number): Promise<Done>;
    /** http(s) pages in your browser; spotify:search:… in Spotify */
    openUrl(url: string): Promise<Done>;
    openApp(name: string, bundleId: string | null): Promise<Done>;
    runShortcut(name: string): Promise<Done>;
    addReminder(text: string, at: Date): Promise<Done>;
    addEvent(text: string, at: Date, minutes: number, calendar: string): Promise<Done>;
    /** The tabs of a browser's windows ([] when it isn't running) */
    browserTabs(b: BrowserInfo): Promise<TabsResult>;
    /** A fixed piece of JavaScript in these tabs (needs 「允许 Apple 事件中的 JavaScript」 in the browser) */
    inTabs(b: BrowserInfo, tabs: BrowserTab[], js: string): Promise<InTabsResult>;
    /** Closes these tabs; the note says how many */
    closeTabs(b: BrowserInfo, tabs: BrowserTab[]): Promise<Done & { closed?: number }>;
}

// ---------- the scripts (pure, tested) ----------

/** An AppleScript string literal */
export const asString = (s: string): string => `"${s.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/[\r\n]+/g, " ")}"`;

// Variable names: AppleScript reads "st", "nd", "rd" and "th" as parts of ordinals, so they are never used (see probes.ts).
export const SPOTIFY_NOW_SCRIPT = `if application "Spotify" is not running then return "not_running"
tell application "Spotify"
    set sep to ASCII character 31
    set playerState to player state as string
    set vol to (sound volume) as string
    if playerState is "stopped" then return "stopped" & sep & vol
    set theTrack to current track
    return playerState & sep & vol & sep & (id of theTrack) & sep & (name of theTrack) & sep & (artist of theTrack)
end tell`;

export function parseSpotifyNow(out: string): SpotifyNow {
    const text = out.replace(/\r?\n$/, "").trim();
    if (!text || text === "not_running") return { running: false, playing: false, volume: null, track: null };
    const [state, vol, id, title, artist] = text.split(SEP);
    const v = Number(String(vol ?? "").trim().replace(",", "."));
    const volume = Number.isFinite(v) ? Math.round(v) : null;
    const track = id && title ? { id: id.trim(), title: title.trim(), artist: (artist ?? "").trim() } : null;
    return { running: true, playing: state === "playing", volume, track };
}

/** Plays a Spotify URI; Spotify is started first and given a few tries while it wakes up */
export function spotifyPlayScript(uri: string): string {
    return `if application "Spotify" is not running then
    tell application "Spotify" to launch
    repeat 20 times
        delay 0.5
        if application "Spotify" is running then exit repeat
    end repeat
    delay 2
end if
tell application "Spotify"
    set tries to 0
    repeat
        try
            play track ${asString(uri)}
            exit repeat
        on error errMsg number errNum
            set tries to tries + 1
            if tries > 6 then error errMsg number errNum
            delay 1
        end try
    end repeat
end tell
return "ok"`;
}

const OPS: Record<PlayerOp, string> = {
    pause: "pause",
    resume: "play",
    next: "next track",
    previous: "previous track",
    shuffle_on: "set shuffling to true",
    shuffle_off: "set shuffling to false",
    repeat_on: "set repeating to true",
    repeat_off: "set repeating to false"
};

/** One of Spotify's buttons; nothing happens (and "not_running" comes back) when Spotify isn't open */
export function spotifyOpScript(op: PlayerOp | { seek: number } | { volume: number }): string {
    const line =
        typeof op === "string"
            ? OPS[op]
            : "seek" in op
              ? `set player position to ${Math.max(0, Math.round(op.seek))}`
              : `set sound volume to ${Math.max(0, Math.min(100, Math.round(op.volume)))}`;
    return `if application "Spotify" is not running then return "not_running"
tell application "Spotify"
    ${line}
end tell
return "ok"`;
}

export const SYSTEM_VOLUME_SCRIPT = "return (output volume of (get volume settings)) as string";
export const setSystemVolumeScript = (v: number): string => `set volume output volume ${Math.max(0, Math.min(100, Math.round(v)))}\nreturn "ok"`;

/** Lines that build an AppleScript date (locale-proof: field by field, the day set to 1 first) */
export function dateLines(name: string, d: Date): string {
    return [
        `set ${name} to current date`,
        `set day of ${name} to 1`,
        `set year of ${name} to ${d.getFullYear()}`,
        `set month of ${name} to ${d.getMonth() + 1}`,
        `set day of ${name} to ${d.getDate()}`,
        `set time of ${name} to ${d.getHours() * 3600 + d.getMinutes() * 60}`
    ].join("\n");
}

/** A reminder with a due date in your default Reminders list */
export function reminderScript(text: string, at: Date): string {
    return `${dateLines("dueAt", at)}
tell application "Reminders"
    set theList to default list
    tell theList
        set newItem to make new reminder with properties {name:${asString(text)}, due date:dueAt}
    end tell
    try
        set remind me date of newItem to dueAt
    end try
end tell
return "ok"`;
}

/** An event in the calendar named `calendar` (or the first one that can be written to) */
export function eventScript(text: string, at: Date, minutes: number, calendar: string): string {
    const pick = calendar
        ? `    try
        set targetCal to first calendar whose name is ${asString(calendar)}
    end try
`
        : "";
    return `${dateLines("startAt", at)}
set endAt to startAt + (${Math.max(5, Math.round(minutes))} * minutes)
tell application "Calendar"
    set targetCal to missing value
${pick}    if targetCal is missing value then set targetCal to first calendar whose writable is true
    tell targetCal
        make new event at end with properties {summary:${asString(text)}, start date:startAt, end date:endAt}
    end tell
end tell
return "ok"`;
}

// ---------- browser tabs (level 2: pause a web video, close a tab; only when you ask) ----------

const RS = "\u001e";

/** Lists every tab of every window, front window first: window, tab, mode, active, title, URL, order */
export function tabsScript(b: BrowserInfo): string {
    const head = `if application "${b.app}" is not running then return "not_running"
tell application "${b.app}"
    set sep to ASCII character 31
    set rsep to ASCII character 30
    set out to ""
    set n to -1
    repeat with w in windows
        set n to n + 1
`;
    const tail = `    end repeat
    return out
end tell`;
    if (b.kind === "safari") {
        return `${head}        set wid to ""
        try
            set wid to (id of w) as string
        end try
        if wid is not "" then
            set cur to 0
            try
                set cur to index of current tab of w
            end try
            try
                set i to 0
                repeat with t in tabs of w
                    set i to i + 1
                    set u to ""
                    try
                        set u to (URL of t) as string
                    end try
                    set isActive to "0"
                    if i is cur then set isActive to "1"
                    set out to out & wid & sep & (i as string) & sep & "unknown" & sep & isActive & sep & (name of t) & sep & u & sep & (n as string) & rsep
                end repeat
            end try
        end if
${tail}`;
    }
    const mode =
        b.kind === "arc"
            ? `        set m to "unknown"
        try
            if incognito of w then
                set m to "incognito"
            else
                set m to "normal"
            end if
        end try
`
            : `        set m to "unknown"
        try
            set m to (mode of w) as string
        end try
`;
    return `${head}${mode}        set wid to (id of w) as string
        set activeId to ""
        try
            set activeId to (id of active tab of w) as string
        end try
        repeat with t in tabs of w
            set tid to (id of t) as string
            set isActive to "0"
            if tid is activeId then set isActive to "1"
            set out to out & wid & sep & tid & sep & m & sep & isActive & sep & (title of t) & sep & (URL of t) & sep & (n as string) & rsep
        end repeat
${tail}`;
}

export function parseTabs(out: string): BrowserTab[] {
    const tabs: BrowserTab[] = [];
    for (const row of out.replace(/\r?\n$/, "").split(RS)) {
        const [window, tab, mode, active, title, url, order] = row.split(SEP);
        if (!window || !tab) continue;
        const m = (mode ?? "").trim();
        tabs.push({
            window: window.trim(),
            tab: tab.trim(),
            private: m === "incognito" ? "yes" : m === "normal" ? "no" : "unknown",
            active: active === "1",
            title: (title ?? "").trim(),
            url: (url ?? "").trim() === "missing value" ? "" : (url ?? "").trim(),
            order: Number(order) || 0
        });
    }
    return tabs;
}

/** A tab as AppleScript names it; null when its ids aren't plain (nothing she could slip a script into) */
export function tabRef(b: BrowserInfo, t: BrowserTab): string | null {
    if (b.kind === "chromium") return /^\d+$/.test(t.tab) && /^\d+$/.test(t.window) ? `tab id ${t.tab} of window id ${t.window}` : null;
    if (b.kind === "arc") return /^[\w-]+$/.test(t.tab) && /^[\w-]+$/.test(t.window) ? `tab id ${asString(t.tab)} of window id ${asString(t.window)}` : null;
    return /^\d+$/.test(t.tab) && /^\d+$/.test(t.window) ? `tab ${t.tab} of window id ${t.window}` : null;
}

/** Runs a fixed piece of JavaScript in each tab; one line per tab: "ok:<result>" or "err:<number> <message>" */
export function inTabsScript(b: BrowserInfo, tabs: BrowserTab[], js: string): string {
    const run = (ref: string): string => (b.kind === "safari" ? `do JavaScript ${asString(js)} in ${ref}` : `execute (${ref}) javascript ${asString(js)}`);
    const parts = tabs.map((t) => {
        const ref = tabRef(b, t);
        if (!ref) return `    set out to out & "err:0 bad tab" & rsep`;
        return `    try
        set r to ${run(ref)}
        set out to out & "ok:" & (r as string) & rsep
    on error errMsg number errNum
        set out to out & "err:" & (errNum as string) & " " & errMsg & rsep
    end try`;
    });
    return `if application "${b.app}" is not running then return "not_running"
tell application "${b.app}"
    set rsep to ASCII character 30
    set out to ""
${parts.join("\n")}
    return out
end tell`;
}

/** The browser refuses scripts from AppleScript until you allow it */
const JS_OFF = /JavaScript.*(Apple ?Events?|AppleScript)|Apple 事件|turned off|已关闭/i;

export function parseInTabs(out: string, count: number): { results: (string | null)[]; jsOff: boolean } {
    const rows = out.replace(/\r?\n$/, "").split(RS).slice(0, count);
    let jsOff = false;
    const results = rows.map((r) => {
        if (r.startsWith("ok:")) return r.slice(3);
        if (JS_OFF.test(r)) jsOff = true;
        return null;
    });
    while (results.length < count) results.push(null);
    return { results, jsOff };
}

/** Closes tabs; Safari's by place, the last first, so the others keep their places */
export function closeTabsScript(b: BrowserInfo, tabs: BrowserTab[]): string {
    const sorted = b.kind === "safari" ? [...tabs].sort((x, y) => (x.window === y.window ? Number(y.tab) - Number(x.tab) : 0)) : tabs;
    const parts = sorted.map((t) => {
        const ref = tabRef(b, t);
        if (!ref) return "";
        return `    try
        close (${ref})
        set closed to closed + 1
    end try`;
    });
    return `if application "${b.app}" is not running then return "not_running"
tell application "${b.app}"
    set closed to 0
${parts.filter(Boolean).join("\n")}
    return closed as string
end tell`;
}

/** Pauses whatever plays in a page (videos and sounds) and keeps them, so she can start them again; how many */
export const PAUSE_JS =
    "(function(){var l=[];document.querySelectorAll('video,audio').forEach(function(m){if(!m.paused&&!m.ended){m.pause();l.push(m);}});if(l.length)window.__phrolovaPaused=l;return String(l.length);})()";
/** Starts again what she paused in this page; how many */
export const RESUME_JS =
    "(function(){var l=window.__phrolovaPaused||[];var n=0;l.forEach(function(m){if(m.isConnected&&m.paused){var p=m.play();if(p&&p.catch)p.catch(function(){});n++;}});window.__phrolovaPaused=[];return String(n);})()";
/** She paused nothing here: the page's video that was playing before (started, not over) plays again */
export const PLAY_JS =
    "(function(){var v=Array.prototype.find.call(document.querySelectorAll('video,audio'),function(m){return m.paused&&m.currentTime>0&&!m.ended;});if(!v)return '0';var p=v.play();if(p&&p.catch)p.catch(function(){});return '1';})()";

/** What an osascript / command error means for you */
export function failure(message: string, app: string): Extract<Done, { ok: false }> {
    if (/-1743|not authori[sz]ed|不允许|未获得授权/i.test(message)) {
        return { ok: false, permission: true, why: `没有控制「${app}」的权限：在 系统设置 → 隐私与安全性 → 自动化 里打开` };
    }
    if (/-600|isn.t running|没有运行/i.test(message)) return { ok: false, why: `${app} 没开` };
    return { ok: false, why: message.split("\n")[0]!.replace(/^.*?execution error:\s*/, "").slice(0, 160) };
}

// ---------- the real thing (macOS) ----------

function run(cmd: string, args: string[], timeout: number): Promise<{ out: string; err: string | null }> {
    return new Promise((resolve) =>
        execFile(cmd, args, { timeout, maxBuffer: 256 * 1024 }, (error, stdout, stderr) =>
            resolve({ out: String(stdout ?? ""), err: error ? String(stderr || error.message) : null })
        )
    );
}

/** AppleScript waits while macOS asks you (the first time) whether she may control the app */
const osascript = (script: string, timeout = 60_000): Promise<{ out: string; err: string | null }> => run("/usr/bin/osascript", ["-e", script], timeout);

async function script(src: string, app: string): Promise<Done> {
    const r = await osascript(src);
    if (r.err) return failure(r.err, app);
    if (r.out.trim() === "not_running") return { ok: false, why: `${app} 没开` };
    return { ok: true };
}

export function macHands(openExternal: (url: string) => Promise<void>): MacHands {
    return {
        async spotifyNow() {
            const r = await osascript(SPOTIFY_NOW_SCRIPT, 30_000);
            if (r.err) {
                const f = failure(r.err, "Spotify");
                return { error: f.why, permission: !!f.permission };
            }
            return parseSpotifyNow(r.out);
        },
        spotifyPlay: (uri) => script(spotifyPlayScript(uri), "Spotify"),
        spotifyOp: (op) => script(spotifyOpScript(op), "Spotify"),
        spotifySeek: (sec) => script(spotifyOpScript({ seek: sec }), "Spotify"),
        spotifyVolume: (volume) => script(spotifyOpScript({ volume }), "Spotify"),
        async systemVolume() {
            const r = await osascript(SYSTEM_VOLUME_SCRIPT, 8000);
            const v = Number(r.out.trim());
            return r.err || !Number.isFinite(v) ? null : Math.round(v);
        },
        setSystemVolume: (v) => script(setSystemVolumeScript(v), "系统音量"),
        async openUrl(url) {
            try {
                await openExternal(url);
                return { ok: true };
            } catch (err) {
                return { ok: false, why: (err as Error).message.slice(0, 160) };
            }
        },
        async openApp(name, bundleId) {
            const r = await run("/usr/bin/open", bundleId ? ["-b", bundleId] : ["-a", name], 15_000);
            if (!r.err) return { ok: true };
            if (/Unable to find application|can.t find|找不到/i.test(r.err)) return { ok: false, why: `这台 Mac 上没找到「${name}」` };
            return { ok: false, why: r.err.split("\n")[0]!.slice(0, 160) };
        },
        async runShortcut(name) {
            const r = await run("/usr/bin/shortcuts", ["run", name], 20_000);
            if (!r.err) return { ok: true };
            if (/couldn.t find|not found|找不到/i.test(r.err)) return { ok: false, why: `「快捷指令」里没有叫「${name}」的` };
            return { ok: false, why: r.err.split("\n")[0]!.slice(0, 160) };
        },
        addReminder: (text, at) => script(reminderScript(text, at), "提醒事项"),
        addEvent: (text, at, minutes, calendar) => script(eventScript(text, at, minutes, calendar), "日历"),
        async browserTabs(b) {
            const r = await osascript(tabsScript(b), 20_000);
            if (r.err) {
                const f = failure(r.err, b.name);
                return { error: f.why, permission: !!f.permission };
            }
            return { tabs: r.out.trim() === "not_running" ? [] : parseTabs(r.out) };
        },
        async inTabs(b, tabs, js) {
            if (!tabs.length) return { results: [], jsOff: false };
            const r = await osascript(inTabsScript(b, tabs, js), 30_000);
            if (r.err) {
                const f = failure(r.err, b.name);
                return { error: f.why, permission: !!f.permission };
            }
            if (r.out.trim() === "not_running") return { results: tabs.map(() => null), jsOff: false };
            return parseInTabs(r.out, tabs.length);
        },
        async closeTabs(b, tabs) {
            if (!tabs.length) return { ok: true, closed: 0 };
            const r = await osascript(closeTabsScript(b, tabs), 20_000);
            if (r.err) return failure(r.err, b.name);
            if (r.out.trim() === "not_running") return { ok: false, why: `${b.name} 没开` };
            return { ok: true, closed: Number(r.out.trim()) || 0 };
        }
    };
}

// ---------- tests: hands that write down what they were asked to do ----------

export interface FakeHandsState {
    spotify: SpotifyNow;
    systemVolume: number;
    /** What was done, in order: "play spotify:track:…", "op pause", "open https://…" … */
    calls: string[];
    /** Make the next calls of this kind fail with this reason (e.g. { play: "没有权限" }) */
    fail: Partial<Record<"play" | "op" | "volume" | "open" | "app" | "shortcut" | "reminder" | "event" | "now" | "tabs", string>>;
    /** Apps that "exist" (any when empty) */
    apps: string[];
    /** Browser tabs, by the browser's AppleScript name; `playing`: a video plays in it; `paused`: she paused it */
    browsers: Record<string, (BrowserTab & { playing?: boolean; paused?: boolean; started?: boolean })[]>;
    /** Browsers that don't let scripts in */
    jsOff: string[];
}

export function fakeHands(): { hands: MacHands; state: FakeHandsState } {
    const state: FakeHandsState = {
        spotify: { running: false, playing: false, volume: null, track: null },
        systemVolume: 30,
        calls: [],
        fail: {},
        apps: [],
        browsers: {},
        jsOff: []
    };
    const failed = (kind: keyof FakeHandsState["fail"]): Done | null => {
        const why = state.fail[kind];
        return why ? { ok: false, why, permission: /权限/.test(why) } : null;
    };
    const hands: MacHands = {
        async spotifyNow() {
            if (state.fail.now) return { error: state.fail.now, permission: /权限/.test(state.fail.now) };
            return { ...state.spotify };
        },
        async spotifyPlay(uri) {
            state.calls.push(`play ${uri}`);
            const f = failed("play");
            if (f) return f;
            state.spotify = { running: true, playing: true, volume: state.spotify.volume ?? 50, track: { id: uri, title: uri, artist: "" } };
            return { ok: true };
        },
        async spotifyOp(op) {
            state.calls.push(`op ${op}`);
            const f = failed("op");
            if (f) return f;
            if (!state.spotify.running) return { ok: false, why: "Spotify 没开" };
            if (op === "pause") state.spotify.playing = false;
            if (op === "resume") state.spotify.playing = true;
            return { ok: true };
        },
        async spotifySeek(sec) {
            state.calls.push(`seek ${sec}`);
            return state.spotify.running ? { ok: true } : { ok: false, why: "Spotify 没开" };
        },
        async spotifyVolume(volume) {
            state.calls.push(`volume ${volume}`);
            const f = failed("volume");
            if (f) return f;
            if (!state.spotify.running) return { ok: false, why: "Spotify 没开" };
            state.spotify.volume = volume;
            return { ok: true };
        },
        async systemVolume() {
            return state.systemVolume;
        },
        async setSystemVolume(v) {
            state.calls.push(`system-volume ${v}`);
            state.systemVolume = v;
            return { ok: true };
        },
        async openUrl(url) {
            state.calls.push(`open ${url}`);
            return failed("open") ?? { ok: true };
        },
        async openApp(name, bundleId) {
            state.calls.push(`app ${bundleId ?? name}`);
            const f = failed("app");
            if (f) return f;
            if (state.apps.length && !state.apps.includes(name)) return { ok: false, why: `这台 Mac 上没找到「${name}」` };
            return { ok: true };
        },
        async runShortcut(name) {
            state.calls.push(`shortcut ${name}`);
            return failed("shortcut") ?? { ok: true };
        },
        async addReminder(text, at) {
            state.calls.push(`reminder ${at.toISOString()} ${text}`);
            return failed("reminder") ?? { ok: true };
        },
        async addEvent(text, at, minutes, calendar) {
            state.calls.push(`event ${at.toISOString()} ${minutes} ${calendar || "-"} ${text}`);
            return failed("event") ?? { ok: true };
        },
        async browserTabs(b) {
            if (state.fail.tabs) return { error: state.fail.tabs, permission: /权限/.test(state.fail.tabs) };
            return { tabs: (state.browsers[b.app] ?? []).map(({ playing: _p, paused: _q, started: _s, ...t }) => t) };
        },
        async inTabs(b, tabs, js) {
            const kind = js === PAUSE_JS ? "pause" : js === RESUME_JS ? "resume" : "play";
            state.calls.push(`js ${kind} ${b.app} ${tabs.map((t) => t.tab).join(",")}`);
            if (state.jsOff.includes(b.app)) return { results: tabs.map(() => null), jsOff: true };
            const all = state.browsers[b.app] ?? [];
            const results = tabs.map((t) => {
                const x = all.find((y) => y.window === t.window && y.tab === t.tab);
                if (!x) return null;
                if (kind === "pause") {
                    if (!x.playing) return "0";
                    x.playing = false;
                    x.paused = true;
                    return "1";
                }
                if (kind === "resume") {
                    if (!x.paused) return "0";
                    x.paused = false;
                    x.playing = true;
                    return "1";
                }
                if (x.playing || !x.started) return "0";
                x.playing = true;
                return "1";
            });
            return { results, jsOff: false };
        },
        async closeTabs(b, tabs) {
            state.calls.push(`close ${b.app} ${tabs.map((t) => t.tab).join(",")}`);
            const before = (state.browsers[b.app] ?? []).length;
            state.browsers[b.app] = (state.browsers[b.app] ?? []).filter((x) => !tabs.some((t) => t.window === x.window && t.tab === x.tab));
            return { ok: true, closed: before - state.browsers[b.app]!.length };
        }
    };
    return { hands, state };
}
