// Talking with her from the phone: what the Mac's phone service and the phone page say to each other,
// and the phone settings kept in config.json. Plain data only (it crosses HTTP and IPC).
import type { ChatEvent, LogEntry } from "./chat.ts";
import type { LifeNotice } from "./life.ts";
import type { CallRoomOption } from "./call.ts";
import { DEFAULT_OFFLINE_DAILY, OFFLINE_DAILY } from "./offline.ts";
import type { CallHome } from "./callHome.ts";

/** Port the phone service listens on, on this Mac only (127.0.0.1); Tailscale Serve passes the phone's requests to it */
export const DEFAULT_PHONE_PORT = 47615;

export interface PhoneSettings {
    /** 「手机能找到她」: the phone service runs, Tailscale Serve points at it, and the Mac doesn't fall asleep when idle */
    enabled: boolean;
    port: number;
    /** HTTPS port on the tailnet name (443 unless Serve already uses it for something else) */
    httpsPort: number;
    /** While enabled, keep the Mac from falling asleep when idle (closing the lid still sleeps it) */
    keepAwake: boolean;
    /**
     * Talking on the phone while the Mac is away: which key the phone uses ("own": one pasted for the phone,
     * kept apart from the Mac's; "mac": the Mac's own), or null: off. And the most it spends a day (USD).
     */
    offlineKey: "own" | "mac" | null;
    offlineDailyUsd: number;
}

export const DEFAULT_PHONE: PhoneSettings = { enabled: false, port: DEFAULT_PHONE_PORT, httpsPort: 443, keepAwake: true, offlineKey: null, offlineDailyUsd: DEFAULT_OFFLINE_DAILY };

export function normalizePhone(raw: unknown): PhoneSettings {
    const r = (raw && typeof raw === "object" ? raw : {}) as Partial<PhoneSettings>;
    const port = Number(r.port);
    const httpsPort = Number(r.httpsPort);
    return {
        enabled: r.enabled === true,
        port: Number.isInteger(port) && port >= 1024 && port <= 65535 ? port : DEFAULT_PHONE_PORT,
        httpsPort: Number.isInteger(httpsPort) && httpsPort > 0 && httpsPort <= 65535 ? httpsPort : 443,
        keepAwake: r.keepAwake !== false,
        offlineKey: r.offlineKey === "own" || r.offlineKey === "mac" ? r.offlineKey : null,
        offlineDailyUsd: (OFFLINE_DAILY as readonly number[]).includes(Number(r.offlineDailyUsd)) ? Number(r.offlineDailyUsd) : DEFAULT_OFFLINE_DAILY
    };
}

/** Answer to GET /api/status (and the first message on the event stream) */
export interface PhoneStatus {
    /** The Mac has an API key: she can answer */
    hasKey: boolean;
    todayUsd: number;
    dailyBudgetUsd: number;
    /** Her voice on the Mac is ready: the speaker buttons work */
    voice: boolean;
    /** Listening on the Mac is ready: voice messages work */
    stt: boolean;
    /** This phone's name as the Mac knows it */
    device: string;
    /** Her avatar's version (changes when she picks a new one; the picture is /avatar.png), or null: the 「弗」 placeholder */
    avatar: string | null;
    /** A video call can start (the Mac has a model of her to draw) */
    canCall: boolean;
    /** A video call is on right now */
    inCall: boolean;
    /** The Mac takes pictures and videos from the phone (older Macs don't: the page hides the button) */
    canGive?: boolean;
    /** The Mac can send notifications to the phone (GET /api/push) */
    canPush?: boolean;
    /** 「再给我 15 分钟」 works from the phone (POST /api/life/snooze) */
    canSnooze?: boolean;
    /** The rooms of her home a call can show behind her (absent: an older Mac, none) */
    callRooms?: CallRoomOption[];
    /** The phone may talk to her on its own while the Mac is away (GET /api/offline/pack gives what it needs) */
    canOffline?: boolean;
}

/** What /api/send and /api/video answer when a picture or a video couldn't be given to her */
export interface GiveRefusal {
    ok: false;
    why: string;
}

/** One message on the event stream: what the Mac says about itself, a chat event, or something she tells you outside the chat (bedtime, a reminder, a link) */
export type PhoneEvent = { type: "status"; status: PhoneStatus } | { type: "chat"; event: ChatEvent } | { type: "notice"; notice: LifeNotice };

// ---------- notifications on the phone (Web Push from the Mac) ----------

/** What she can tell you on the phone's lock screen while you are away from the Mac */
export type PushKind = "bedtime" | "reminder" | "share" | "chat";
export const PUSH_KINDS: readonly { id: PushKind; label: string }[] = [
    { id: "bedtime", label: "催你睡觉" },
    { id: "reminder", label: "约好的提醒" },
    { id: "share", label: "她分享的东西" },
    { id: "chat", label: "她主动说的其他话" }
];
export type PushKinds = Record<PushKind, boolean>;
export const DEFAULT_PUSH_KINDS: PushKinds = { bedtime: true, reminder: true, share: true, chat: true };

export function normalizePushKinds(raw: unknown): PushKinds {
    const r = (raw && typeof raw === "object" ? raw : {}) as Partial<Record<PushKind, unknown>>;
    const out = { ...DEFAULT_PUSH_KINDS };
    for (const k of PUSH_KINDS) if (typeof r[k.id] === "boolean") out[k.id] = r[k.id] as boolean;
    return out;
}

/** GET /api/push: the Mac's key to subscribe with, and whether this phone gets notifications */
export interface PushState {
    key: string;
    subscribed: boolean;
    kinds: PushKinds;
}

/** What one notification carries (encrypted for the phone; Apple takes 4 KB at most) */
export interface PushPayload {
    kind: PushKind;
    title: string;
    body: string;
    /** Notifications with the same tag replace each other on the phone */
    tag: string;
}

export interface PairRequest {
    code: string;
    /** How the Mac lists this phone, e.g. "iPhone" */
    name: string;
}

export interface PairResponse {
    token: string;
    device: string;
}

/** What the call window gets when it opens */
export interface CallSetup {
    /** Codecs the phone can decode, best first */
    codecs: string[];
    background: string;
    /** Index into CALL_QUALITY */
    quality: number;
    /** The picture's size (the phone's screen shape) */
    width: number;
    height: number;
    /** How near the camera is (CALL_DISTANCES) */
    distance: number;
    /** The room of her home shown behind her, when the background is one (null: none to show) */
    home?: CallHome | null;
}

/** The pictures the Mac makes from her avatar: the in-app avatar, and the home-screen icons (/icons/icon-SIZE.png) */
export const ICON_SIZES = [180, 192, 512] as const;

/** "/avatar.png" → "avatar"; "/icons/icon-180.png" → 180; anything else → null */
export function pictureFor(path: string): "avatar" | (typeof ICON_SIZES)[number] | null {
    if (path === "/avatar.png") return "avatar";
    const m = path.match(/^\/icons\/icon-(\d+)\.png$/);
    const size = m ? Number(m[1]) : NaN;
    return (ICON_SIZES as readonly number[]).includes(size) ? (size as (typeof ICON_SIZES)[number]) : null;
}

export type HistoryResponse = { days: string[]; today: string };
export type HistoryDayResponse = { day: string; entries: LogEntry[] };

/**
 * Cuts a text/event-stream buffer into the `data` of each complete event; `rest` is the unfinished tail.
 * Comment lines (": ping") count as events with no data and are left out.
 */
export function splitSse(buffer: string): { data: string[]; rest: string } {
    const data: string[] = [];
    const blocks = buffer.replace(/\r\n?/g, "\n").split("\n\n");
    const rest = blocks.pop() ?? "";
    for (const block of blocks) {
        const lines = block.split("\n").filter((l) => l.startsWith("data:"));
        if (lines.length) data.push(lines.map((l) => l.slice(5).replace(/^ /, "")).join("\n"));
    }
    return { data, rest };
}

/** How the Mac lists a newly paired phone */
export function deviceNameFrom(userAgent: string): string {
    if (/iPhone/.test(userAgent)) return "iPhone";
    if (/iPad/.test(userAgent) || (/Macintosh/.test(userAgent) && /Mobile\//.test(userAgent))) return "iPad";
    if (/Android/.test(userAgent)) return /Mobile/.test(userAgent) ? "Android 手机" : "Android 平板";
    return "手机";
}

/** Tailscale on the Mac, as the phone window shows it */
export type TailscaleState =
    /** No Tailscale app or command found */
    | "missing"
    /** Installed but not running or not logged in */
    | "stopped"
    /** Logged in, but HTTPS certificates are not turned on for the tailnet */
    | "no-https"
    /** Serve is set up: the phone can open `url` */
    | "ready"
    /** Something went wrong running the command; see message */
    | "error";

/** What the Mac's phone window shows */
export interface PhoneLinkStatus {
    settings: PhoneSettings;
    /** The phone service is listening */
    serving: boolean;
    tailscale: TailscaleState;
    /** e.g. https://breezes-macbook-air.tail1234.ts.net */
    url: string | null;
    /** Where to turn HTTPS on, when Tailscale gave one */
    enableUrl: string | null;
    message: string | null;
    /** The command to run by hand when Serve could not be set up automatically */
    manualCommand: string | null;
    pairing: { code: string; expiresAt: number } | null;
    /** Paired phones; `online` = its page is open right now */
    devices: { id: string; name: string; createdAt: string; lastSeenAt: string | null; online: boolean }[];
    /** The Mac is being kept from idle sleep right now */
    keepingAwake: boolean;
    /** Talking on the phone while the Mac is away: whether a key of its own is saved, and why it can't now (null: it can) */
    offline: { ownKey: boolean; blocked: string | null };
}
