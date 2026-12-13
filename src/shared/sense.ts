// What she may know about what you are doing on the Mac (「她能看到的」): which app is in front, what Spotify or
// any other player is playing, the browser's current tab, what is being said in a video (the sound of browsers and
// CapCut, turned into text on the Mac), and a picture of a window when you ask her to look. Every layer is off until
// you turn it on, and what she sees goes to Claude only inside the message of a turn, as it is at that moment.

export type SenseLayer = "app" | "spotify" | "nowPlaying" | "browser" | "hear" | "look";
export const SENSE_LAYERS: SenseLayer[] = ["app", "spotify", "nowPlaying", "browser", "hear", "look"];

export interface SenseSettings {
    /** Layer 1: the app in front, and for how long */
    app: boolean;
    /** Layer 2: Spotify's current track (asked through AppleScript) */
    spotify: boolean;
    /** Spotify's lyrics from LRCLIB, so she knows which line you are at (sends the song's title and artist there) */
    lyrics: boolean;
    /** Layer 3: the system's 「正在播放」 (any player, videos in the browser); unofficial, may stop working */
    nowPlaying: boolean;
    /** Layer 4: the browser's current tab (Chrome, Edge, Brave, Arc) */
    browser: boolean;
    /** Safari too: its private windows can't be told apart, so it is separate */
    safari: boolean;
    /** Layer 5: what is said in videos (the sound browsers and CapCut play, turned into text on this Mac) */
    hear: boolean;
    /** Layer 6: a picture of the window in front, when you ask her to look (or while 陪你看 is on) */
    look: boolean;
    /** 陪你看: minutes of video in one stretch of notes (she may say something after each) */
    watchMinutes: number;
    /** The shortcut for 「让她看一眼」 (an Electron accelerator; empty = none) */
    lookHotkey: string;
    /** USD a day for pictures she looks at herself (让她看一眼, 你看这个) */
    visionCapUsd: number;
    /** USD a day for the notes of the videos she watches (陪你看 and the files you give her); counted in the day's cap too */
    videoCapUsd: number;
    /** She may bring it up herself after a new song or video: at most once an hour, counted in her daily openings */
    proactive: boolean;
    /** Keep the songs you played today for her to remember when she writes her diary */
    rememberMusic: boolean;
    /** Apps she never looks at (names as macOS shows them, or bundle ids) */
    neverApps: string[];
    /** Sites she never looks at (example.com covers its subdomains; * matches anything, as in *bank*) */
    neverSites: string[];
    /** Layers whose first-time note you have read */
    introduced: SenseLayer[];
}

export const DEFAULT_NEVER_APPS = [
    "1Password",
    "Bitwarden",
    "Dashlane",
    "LastPass",
    "KeePassXC",
    "Enpass",
    "Keeper Password Manager",
    "钥匙串访问",
    "Keychain Access",
    "密码",
    "Passwords"
];

export const DEFAULT_NEVER_SITES = [
    "*bank*",
    "paypal.com",
    "venmo.com",
    "cash.app",
    "stripe.com",
    "alipay.com",
    "pay.weixin.qq.com",
    "chase.com",
    "wellsfargo.com",
    "citi.com",
    "capitalone.com",
    "americanexpress.com",
    "discover.com",
    "schwab.com",
    "fidelity.com",
    "vanguard.com",
    "robinhood.com",
    "coinbase.com",
    "icbc.com.cn",
    "ccb.com",
    "boc.cn",
    "abchina.com",
    "cmbchina.com",
    "1password.com",
    "bitwarden.com",
    "lastpass.com",
    "accounts.google.com",
    "appleid.apple.com",
    "account.apple.com"
];

/** Sites where people talk to you (calls and meetings): she never listens to them or looks at them */
export const MEETING_SITES = ["meet.google.com", "zoom.us", "*.zoom.us", "teams.microsoft.com", "teams.live.com", "webex.com", "whereby.com", "meeting.tencent.com", "voovmeeting.com", "discord.com", "app.slack.com", "facetime.apple.com"];

export const WATCH_MINUTES = [2, 5, 10, 15, 30];
export const DEFAULT_LOOK_HOTKEY = "Alt+Shift+L";

export const DEFAULT_SENSE: SenseSettings = {
    app: false,
    spotify: false,
    lyrics: true,
    nowPlaying: false,
    browser: false,
    safari: false,
    hear: false,
    look: false,
    watchMinutes: 5,
    lookHotkey: DEFAULT_LOOK_HOTKEY,
    visionCapUsd: 1,
    videoCapUsd: 1,
    proactive: false,
    rememberMusic: false,
    neverApps: [...DEFAULT_NEVER_APPS],
    neverSites: [...DEFAULT_NEVER_SITES],
    introduced: []
};

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

function cleanList(v: unknown, fallback: string[], max: number): string[] {
    if (!Array.isArray(v)) return [...fallback];
    const out = v
        .filter((a): a is string => typeof a === "string")
        .map((a) => a.trim().slice(0, 80))
        .filter(Boolean);
    return [...new Set(out)].slice(0, max);
}

export function normalizeSense(raw: unknown): SenseSettings {
    const r = isObj(raw) ? raw : {};
    const introduced = Array.isArray(r["introduced"]) ? r["introduced"].filter((l): l is SenseLayer => SENSE_LAYERS.includes(l as SenseLayer)) : [];
    return {
        app: r["app"] === true,
        spotify: r["spotify"] === true,
        lyrics: r["lyrics"] !== false,
        nowPlaying: r["nowPlaying"] === true,
        browser: r["browser"] === true,
        safari: r["safari"] === true,
        hear: r["hear"] === true,
        look: r["look"] === true,
        watchMinutes: WATCH_MINUTES.includes(Number(r["watchMinutes"])) ? Number(r["watchMinutes"]) : DEFAULT_SENSE.watchMinutes,
        lookHotkey: typeof r["lookHotkey"] === "string" ? r["lookHotkey"].trim().slice(0, 60) : DEFAULT_LOOK_HOTKEY,
        visionCapUsd: typeof r["visionCapUsd"] === "number" && r["visionCapUsd"] >= 0.1 && r["visionCapUsd"] <= 5 ? Math.round(r["visionCapUsd"] * 100) / 100 : DEFAULT_SENSE.visionCapUsd,
        videoCapUsd: typeof r["videoCapUsd"] === "number" && r["videoCapUsd"] >= 0.1 && r["videoCapUsd"] <= 5 ? Math.round(r["videoCapUsd"] * 100) / 100 : DEFAULT_SENSE.videoCapUsd,
        proactive: r["proactive"] === true,
        rememberMusic: r["rememberMusic"] === true,
        neverApps: cleanList(r["neverApps"], DEFAULT_NEVER_APPS, 100),
        neverSites: cleanList(r["neverSites"], DEFAULT_NEVER_SITES, 200),
        introduced: [...new Set(introduced)]
    };
}

/** The layers that are on */
export const activeLayers = (s: SenseSettings): SenseLayer[] => SENSE_LAYERS.filter((l) => s[l]);

/** What each layer lets her know, and what goes to the cloud: shown before you turn it on the first time */
export const LAYER_INFO: Record<SenseLayer, { title: string; note: string; intro: string }> = {
    app: {
        title: "你在用哪个 App",
        note: "App 的名字和用了多久，例如「CapCut，两小时了」。不用任何权限。",
        intro: "她会知道你最前面的是哪个 App、用了多久。只有她开口时，App 名和时长才随那句话发给 Claude。「永远不看」里的 App 她不会知道。"
    },
    spotify: {
        title: "Spotify 在放的歌",
        note: "歌名、歌手、专辑、放到哪、暂停没有，还有最近两小时放过哪几首、每首听完没有。第一次会弹「允许控制 Spotify」。",
        intro: "她会知道 Spotify 在放哪首、放到哪，还有最近两小时放过哪几首、每首大概听了多少、听完没有（这份只在内存里，不存盘；她挑给你的歌你完整听完一遍时，她会知道，也会记进日记）。系统会问一次能不能控制 Spotify，点允许就行（这一层她只读；放歌、切歌是「她的权利」→「她能动手的」里另一个开关）。你在这台 Mac 上听过的歌会记进她记忆文件夹的「听过的歌.json」（那边可以关掉、清空）。开着歌词时，歌名和歌手会发给免费的歌词库 LRCLIB 去查歌词。她开口时，歌名、歌手、正唱到的几句歌词和最近放过的几首随那句话发给 Claude。"
    },
    nowPlaying: {
        title: "别的播放器在放什么",
        note: "系统「正在播放」里的标题和作者：Apple Music、B 站客户端、浏览器里的视频都算。这是非官方做法，macOS 升级后可能失效，失效时这里会写明。",
        intro: "她会知道系统「正在播放」里的标题和作者（任何播放器，包括浏览器里的 B 站、YouTube 视频）。不用权限，但用的是苹果没公开的办法，以后的 macOS 可能不让读，那时这一层会自己停下。她开口时，标题和作者随那句话发给 Claude。"
    },
    browser: {
        title: "浏览器当前标签",
        note: "Chrome、Edge、Brave、Arc 当前标签的标题和网站；B 站和 YouTube 再加网址。无痕窗口不看。每个浏览器第一次会弹一次「允许控制」。Firefox 没有这个接口。",
        intro: "她会知道你最近用的浏览器当前标签的标题和网站名，B 站、YouTube 还有视频网址。无痕窗口和「永远不看」里的网站不看。系统会为每个浏览器问一次能不能控制它，点允许就行（她只读）。她开口时，这些随那句话发给 Claude。"
    },
    hear: {
        title: "视频里在说什么",
        note: "只录浏览器和 CapCut 发出的声音（不录麦克风，不录她自己，也不录别的 App），在你 Mac 上转成文字，只留最近两分钟。浏览器要同时开着「浏览器当前标签」，无痕窗口、通话和会议网站不听。要开着她的声音（转文字用它的识别模型）。",
        intro: "她会知道视频里最近两分钟在说什么。程序只录浏览器和 CapCut 这几个 App 发出的声音，不碰麦克风；声音在你 Mac 上转成文字，录音马上丢掉，文字也只在内存里放两分钟。只有她开口时，这几句文字才随那句话发给 Claude。第一次打开要在 Mac 上编译一个录音小工具（要装苹果的命令行工具），系统会问一次能不能「录制系统音频」，点允许。浏览器的声音要同时开着「浏览器当前标签」，这样无痕窗口、通话和会议网站、「永远不看」里的网站会自动停听。"
    },
    look: {
        title: "看一眼屏幕",
        note: "你按「让她看一眼」（快捷键或右键菜单）或说「你看这个」时，截一张你在用的那个窗口给她看；开着「陪你看」时，约每 10 秒和换镜头时截一张，给便宜的模型记笔记。截图只在内存里，用完就丢，不存盘。系统会问一次「屏幕录制」。",
        intro: "打开后，你按「让她看一眼」或在输入框里说「你看这个」时，程序会截一张你正在用的那个窗口（不是整个屏幕），缩到大约 1280 宽，随那句话发给 Claude。截图只在内存里，这一句说完就丢，不存盘。截之前她头上会闪一下小眼睛。开着「陪你看」时，约每 10 秒和换镜头时截一张小图（768 宽），连同听到的台词每几分钟交给便宜的模型记成文字笔记，她自己只读笔记；截图和台词写完笔记就丢，只留笔记。「永远不看」里的 App 和网站、无痕窗口、通话和会议网站不截；浏览器要同时开着「浏览器当前标签」才截。系统会问一次「屏幕录制」，点允许。看一眼连她回话约 0.01 美元；陪你看记笔记一小时约几美分，加上她插话。两样每天各有单独的上限。"
    }
};

/** How a layer is doing right now, for the panel */
export type LayerState = "off" | "ok" | "idle" | "hidden" | "no_permission" | "broken" | "paused" | "unsupported";

export interface LayerView {
    state: LayerState;
    /** What she sees right now, e.g. "CapCut · 2 小时 10 分" */
    value: string | null;
    /** Why there is nothing (no permission, not running, broken) */
    note: string | null;
}

export interface SenseStatus {
    /** macOS only (or the test fakes) */
    supported: boolean;
    settings: SenseSettings;
    /** ISO time the pause ends, or null */
    pausedUntil: string | null;
    layers: Record<SenseLayer, LayerView>;
    /** The lyric line Spotify is at (when lyrics are on) */
    lyric: string | null;
    /** What went to Claude today, newest first: time + the lines */
    sentToday: { t: string; text: string }[];
    /** Songs kept for her diary today (when 「记住我常听的歌」 is on) */
    listened: string[];
    /** Who macOS asks about permissions: the app you started her from (终端 while she runs from npm) */
    launcher: string | null;
    /** 陪你看 (on only while you leave it on; off when the Mac locks or sleeps) */
    watch: WatchView;
    /** A video file you gave her, while she watches it (or the last one, once over) */
    file: FileWatchView | null;
    /** The notes of videos today: spent, the cap */
    video: { spentUsd: number; capUsd: number };
    /** Pictures today: spent, the cap, how many */
    vision: { spentUsd: number; capUsd: number; looks: number };
    /** The 「让她看一眼」 shortcut: whether it could be registered */
    lookHotkey: { accel: string; ok: boolean };
    /** 「屏幕录制」 for the app she runs under (granted / denied / not-determined / …) */
    screen: string;
}

/** 陪你看 as the panel shows it */
export interface WatchView {
    on: boolean;
    minutes: number;
    /** What she is watching with you, while on */
    title: string | null;
    /** Stretches of notes written so far */
    notes: number;
    /** Why she can't see it right now (a private window, a meeting…), or null */
    blocked: string | null;
}

/** A video file you gave her */
export interface FileWatchView {
    name: string;
    state: "starting" | "watching" | "writing" | "done" | "failed" | "stopped";
    /** Seconds watched, of the whole */
    at: number;
    duration: number | null;
    notes: number;
    /** Why it failed or stopped */
    note: string | null;
}

/** Video files she can watch (what Chromium plays) */
export const VIDEO_EXTENSIONS = ["mp4", "m4v", "mov", "webm", "mkv", "ogv"];

/** Pictures she can look at (the page shrinks what Chromium decodes; macOS reads the rest, HEIC included) */
export const IMAGE_EXTENSIONS = ["png", "jpg", "jpeg", "gif", "webp", "bmp", "avif", "heic", "heif", "tif", "tiff"];

/** The longest side of a picture you give her, in pixels (about 1,600 tokens at most) */
export const PICTURE_SIDE = 1280;
/** A picture's bytes, after shrinking, at most */
export const PICTURE_MAX_BYTES = 4 * 1024 * 1024;
/** A video sent from the phone, at most */
export const VIDEO_UPLOAD_MAX_BYTES = 2 * 1024 * 1024 * 1024;

/** What a file is to her, by its name */
export function fileKind(name: string): "picture" | "video" | null {
    const ext = /\.([^./\\]+)$/.exec(name)?.[1]?.toLowerCase() ?? "";
    if (IMAGE_EXTENSIONS.includes(ext)) return "picture";
    if (VIDEO_EXTENSIONS.includes(ext)) return "video";
    return null;
}

/** Something you hand her from a window: a file (its path) or a picture's bytes, and what you wrote with it */
export interface GiveInput {
    path?: string;
    /** A picture already shrunk by the page (JPEG or PNG) */
    data?: Uint8Array;
    name?: string;
    text?: string;
}

/** What came of it: she looks at a picture (her reply's turn) or starts on a video (about how long it takes her) */
export type GiveResult = { ok: true; kind: "picture"; turnId: number | null } | { ok: true; kind: "video"; minutes: number } | { ok: false; why: string };
