// What her hands do on the Mac: each action is a fixed AppleScript or a fixed command with her values quoted in,
// never a script or command she writes. Spotify through its own AppleScript (the same door 「她能看到的」 reads it
// through), the Mac's volume, `open` for apps, `shortcuts run` for Do Not Disturb, Reminders and Calendar.
// The tests and the smoke run use the fake hands at the bottom.
import { execFile } from "node:child_process";

import type { PlayerOp } from "../../shared/life";
import { SEP } from "../sense/probes";

export type Done = { ok: true; note?: string } | { ok: false; why: string; permission?: boolean };

export interface SpotifyNow {
    running: boolean;
    playing: boolean;
    /** 0–100, null when Spotify isn't running */
    volume: number | null;
    track: { id: string; title: string; artist: string } | null;
}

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
        addEvent: (text, at, minutes, calendar) => script(eventScript(text, at, minutes, calendar), "日历")
    };
}

// ---------- tests: hands that write down what they were asked to do ----------

export interface FakeHandsState {
    spotify: SpotifyNow;
    systemVolume: number;
    /** What was done, in order: "play spotify:track:…", "op pause", "open https://…" … */
    calls: string[];
    /** Make the next calls of this kind fail with this reason (e.g. { play: "没有权限" }) */
    fail: Partial<Record<"play" | "op" | "volume" | "open" | "app" | "shortcut" | "reminder" | "event" | "now", string>>;
    /** Apps that "exist" (any when empty) */
    apps: string[];
}

export function fakeHands(): { hands: MacHands; state: FakeHandsState } {
    const state: FakeHandsState = {
        spotify: { running: false, playing: false, volume: null, track: null },
        systemVolume: 30,
        calls: [],
        fail: {},
        apps: []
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
        }
    };
    return { hands, state };
}
