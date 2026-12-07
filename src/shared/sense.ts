// What she may know about what you are doing on the Mac (「她能看到的」): which app is in front, what Spotify or
// any other player is playing, and the browser's current tab. Every layer is off until you turn it on, and what
// she sees goes to Claude only inside the message of a turn, as it is at that moment.

export type SenseLayer = "app" | "spotify" | "nowPlaying" | "browser";
export const SENSE_LAYERS: SenseLayer[] = ["app", "spotify", "nowPlaying", "browser"];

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

export const DEFAULT_SENSE: SenseSettings = {
    app: false,
    spotify: false,
    lyrics: true,
    nowPlaying: false,
    browser: false,
    safari: false,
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
        note: "歌名、歌手、专辑、放到哪、暂停没有。第一次会弹「允许控制 Spotify」。",
        intro: "她会知道 Spotify 在放哪首、放到哪。系统会问一次能不能控制 Spotify，点允许就行（她只读，不切歌）。开着歌词时，歌名和歌手会发给免费的歌词库 LRCLIB 去查歌词。她开口时，歌名、歌手和正唱到的几句歌词随那句话发给 Claude。"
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
}
