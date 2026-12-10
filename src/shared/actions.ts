// 「她能动手的」: the small things she may do on your Mac (levels 1 and 2 of the plan): play music on Spotify, set a
// volume, open a web page or one of the apps you listed, run your Do Not Disturb shortcut, add to Reminders and
// Calendar; pause or play a video in your browser and close tabs (only when you ask).
// Each is a named action with its own switch; she never runs anything else.

/** When she wants to play something on her own (not because you asked) */
export type OwnMusic = "ask" | "play" | "off";
export const OWN_MUSIC: { id: OwnMusic; label: string; note: string }[] = [
    { id: "ask", label: "先问你（推荐）", note: "她会先问一句「要不要听……」，你答应了才放" },
    { id: "play", label: "直接放", note: "她想放就放，每天最多 2 次；你在开会、通话或已经在听歌时不放" },
    { id: "off", label: "不主动放", note: "只在你让她放时放" }
];

/** One of your playlists, with the mood it is for */
export interface MoodPlaylist {
    /** 安静、学习、睡前…… */
    mood: string;
    /** spotify:playlist:… (or an album) */
    uri: string;
}

export interface ActionSettings {
    /** Spotify on this Mac: she plays, pauses, skips and sets the volume when you ask */
    music: boolean;
    ownMusic: OwnMusic;
    /** The highest Spotify volume she sets (0–100) */
    maxVolume: number;
    /** A song you never played here: look it up (iTunes Search + song.link) */
    findNew: boolean;
    playlists: MoodPlaylist[];
    /** Remember the songs played on Spotify here (while she may see Spotify, and the ones she plays) */
    library: boolean;
    /** The Mac's own volume, up to `maxSystemVolume` */
    systemVolume: boolean;
    maxSystemVolume: number;
    /** Web pages, in your browser */
    openLinks: boolean;
    /** Pause and play again the videos in your browser's pages (needs 「允许 Apple 事件中的 JavaScript」 there) */
    webMedia: boolean;
    /** Close browser tabs */
    closeTabs: boolean;
    /** The apps in `apps`; for any other she asks you */
    openApps: boolean;
    apps: string[];
    /** Names of your Shortcuts that turn Do Not Disturb on / off ("" = not set up) */
    dndOn: string;
    dndOff: string;
    /** The reminders she keeps also go into the Reminders app (your iPhone sees them) */
    remindersApp: boolean;
    /** She may add an event to Calendar */
    calendar: boolean;
    /** Which calendar ("" = the first one she may write to) */
    calendarName: string;
}

export const DEFAULT_APPS = ["Spotify", "音乐", "备忘录", "日历", "提醒事项", "天气", "计算器", "照片", "地图"];

export const DEFAULT_ACTIONS: ActionSettings = {
    music: true,
    ownMusic: "ask",
    maxVolume: 60,
    findNew: true,
    playlists: [],
    library: true,
    systemVolume: true,
    maxSystemVolume: 50,
    openLinks: true,
    webMedia: true,
    closeTabs: true,
    openApps: true,
    apps: [...DEFAULT_APPS],
    dndOn: "",
    dndOff: "",
    remindersApp: false,
    calendar: false,
    calendarName: ""
};

export const VOLUME_CHOICES = [30, 40, 50, 60, 70, 80, 100];

/** Apps she never opens, whatever the list says: they hold passwords, settings or a shell */
export const NEVER_OPEN = [
    "终端",
    "Terminal",
    "iTerm",
    "iTerm2",
    "Warp",
    "Ghostty",
    "系统设置",
    "System Settings",
    "系统偏好设置",
    "System Preferences",
    "钥匙串访问",
    "Keychain Access",
    "密码",
    "Passwords",
    "磁盘工具",
    "Disk Utility",
    "脚本编辑器",
    "Script Editor",
    "自动操作",
    "Automator",
    "1Password",
    "Bitwarden"
];

/** Apple's apps by the names a Chinese macOS shows: `open -b` finds them whatever the system language */
export const APP_BUNDLES: Record<string, string> = {
    音乐: "com.apple.Music",
    music: "com.apple.Music",
    备忘录: "com.apple.Notes",
    notes: "com.apple.Notes",
    日历: "com.apple.iCal",
    calendar: "com.apple.iCal",
    提醒事项: "com.apple.reminders",
    reminders: "com.apple.reminders",
    天气: "com.apple.weather",
    weather: "com.apple.weather",
    计算器: "com.apple.calculator",
    calculator: "com.apple.calculator",
    照片: "com.apple.Photos",
    photos: "com.apple.Photos",
    地图: "com.apple.Maps",
    maps: "com.apple.Maps",
    访达: "com.apple.finder",
    finder: "com.apple.finder",
    预览: "com.apple.Preview",
    preview: "com.apple.Preview",
    播客: "com.apple.podcasts",
    podcasts: "com.apple.podcasts",
    图书: "com.apple.iBooksX",
    books: "com.apple.iBooksX",
    时钟: "com.apple.clock",
    clock: "com.apple.clock",
    spotify: "com.spotify.client",
    safari: "com.apple.Safari",
    "safari 浏览器": "com.apple.Safari"
};

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** A Spotify link or URI as a URI: open.spotify.com/track/ID?si=… → spotify:track:ID; null when it isn't one */
export function spotifyUri(v: string): string | null {
    const s = v.trim();
    const uri = s.match(/^spotify:(track|album|playlist|artist|episode|show):([A-Za-z0-9]{8,40})$/);
    if (uri) return `spotify:${uri[1]}:${uri[2]}`;
    const url = s.match(/^https?:\/\/open\.spotify\.com\/(?:intl-[a-z-]+\/)?(?:embed\/)?(track|album|playlist|artist|episode|show)\/([A-Za-z0-9]{8,40})(?:[/?#].*)?$/i);
    if (url) return `spotify:${url[1]!.toLowerCase()}:${url[2]}`;
    return null;
}

const clamp = (v: unknown, lo: number, hi: number, fallback: number): number => {
    const n = Number(v);
    return Number.isFinite(n) ? Math.max(lo, Math.min(hi, Math.round(n))) : fallback;
};

const cleanName = (v: unknown, max = 60): string => (typeof v === "string" ? v.trim().slice(0, max) : "");

export function normalizeActions(raw: unknown): ActionSettings {
    const r = isObj(raw) ? raw : {};
    const own = r["ownMusic"];
    const playlists: MoodPlaylist[] = [];
    if (Array.isArray(r["playlists"])) {
        for (const p of r["playlists"]) {
            if (!isObj(p)) continue;
            const uri = typeof p["uri"] === "string" ? spotifyUri(p["uri"]) : null;
            const mood = cleanName(p["mood"], 20);
            if (uri && mood && !playlists.some((x) => x.uri === uri && x.mood === mood)) playlists.push({ mood, uri });
        }
    }
    const apps = Array.isArray(r["apps"])
        ? [...new Set(r["apps"].map((a) => cleanName(a, 60)).filter(Boolean))].slice(0, 40)
        : [...DEFAULT_APPS];
    return {
        music: r["music"] !== false,
        ownMusic: own === "play" || own === "off" ? own : "ask",
        maxVolume: clamp(r["maxVolume"], 0, 100, DEFAULT_ACTIONS.maxVolume),
        findNew: r["findNew"] !== false,
        playlists: playlists.slice(0, 20),
        library: r["library"] !== false,
        systemVolume: r["systemVolume"] !== false,
        maxSystemVolume: clamp(r["maxSystemVolume"], 0, 100, DEFAULT_ACTIONS.maxSystemVolume),
        openLinks: r["openLinks"] !== false,
        webMedia: r["webMedia"] !== false,
        closeTabs: r["closeTabs"] !== false,
        openApps: r["openApps"] !== false,
        apps,
        dndOn: cleanName(r["dndOn"], 80),
        dndOff: cleanName(r["dndOff"], 80),
        remindersApp: r["remindersApp"] === true,
        calendar: r["calendar"] === true,
        calendarName: cleanName(r["calendarName"], 80)
    };
}

/** Compares app names the way people type them: case, spaces and a trailing ".app" don't matter */
export const appKey = (name: string): string =>
    name
        .trim()
        .replace(/\.app$/i, "")
        .replace(/\s+/g, " ")
        .toLowerCase();

/** One thing she did (or tried to), for the rights page and the eyes panel */
export interface ActionLogEntry {
    /** ISO */
    at: string;
    /** 「放了《晴天》— 周杰伦」 */
    what: string;
    ok: boolean;
    /** Why not, or a detail */
    note?: string;
}

/** A song in 「我们听过的歌」, as the rights page shows it */
export interface SongView {
    title: string;
    artist: string;
    plays: number;
    /** Times she put it on herself */
    byHer: number;
    /** ISO */
    lastAt: string;
}

export interface ActionsStatus {
    /** What she did today, latest last */
    today: ActionLogEntry[];
    /** Songs remembered, and the most played few */
    songs: number;
    top: SongView[];
    /** Times today she put music on by herself */
    ownPlays: number;
    /** macOS only (or the test fakes) */
    supported: boolean;
}
