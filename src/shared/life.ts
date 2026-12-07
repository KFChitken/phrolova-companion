// Her life beside you, part 1: the rights she has (bedtime, reminders she keeps, breaks) and how freely she
// teases you. Plain data shared by the main process, the settings window and the tests.

/** The steps of a night: half an hour before, at bedtime, 20 minutes past (notification, dimming), an hour past */
export type BedtimeStep = "soon" | "now" | "late" | "last";

/** How hard she pushes at bedtime: gentle = only talks; serious = also a notification and a dimmer screen;
 *  strict = also turns the display off once (moving the mouse wakes it) */
export type BedtimeLevel = "gentle" | "serious" | "strict";
export const BEDTIME_LEVELS: { id: BedtimeLevel; label: string; note: string }[] = [
    { id: "gentle", label: "温柔", note: "只说话：睡觉时间前 30 分钟和到点各一句" },
    { id: "serious", label: "认真（推荐）", note: "再加：过点 20 分钟发通知、屏幕慢慢变暗，可以推迟两次；过点 1 小时最后说一句" },
    { id: "strict", label: "严格", note: "再加：过点 1 小时关掉显示器（动一下鼠标就亮，不锁屏、不睡眠、不关 App）" }
];

/** gradual = teasing opens up as you get closer; open = she may tease from the start */
export type TeasingMode = "gradual" | "open";

export interface LifeSettings {
    bedtime: {
        enabled: boolean;
        level: BedtimeLevel;
        /** "HH:MM"; times before noon are after midnight. Sunday to Thursday nights */
        weekday: string;
        /** Friday and Saturday nights */
        weekend: string;
        /** Apps (names as macOS shows them) that mean you are in a meeting: she doesn't interrupt then */
        quietApps: string[];
    };
    /** She keeps the reminders you ask for, and things she means to ask you about later */
    reminders: boolean;
    /** After this long at the computer without a break she tells you to get up (0 = off) */
    sitMinutes: number;
    teasing: TeasingMode;
}

export const DEFAULT_QUIET_APPS = ["zoom.us", "Microsoft Teams", "FaceTime", "腾讯会议", "TencentMeeting", "Webex", "飞书会议"];

export const DEFAULT_LIFE: LifeSettings = {
    bedtime: { enabled: false, level: "serious", weekday: "00:30", weekend: "01:30", quietApps: [...DEFAULT_QUIET_APPS] },
    reminders: true,
    sitMinutes: 90,
    teasing: "gradual"
};

export const SIT_CHOICES = [0, 60, 90, 120];

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** "0:30" / "00:30" / "24:30" → "00:30"; null when it is not a time */
export function cleanTime(v: unknown): string | null {
    if (typeof v !== "string") return null;
    const m = v.trim().match(/^(\d{1,2})[:：](\d{2})$/);
    if (!m) return null;
    const h = Number(m[1]) % 24;
    const min = Number(m[2]);
    if (min > 59) return null;
    return `${String(h).padStart(2, "0")}:${String(min).padStart(2, "0")}`;
}

/** Fills in missing settings and drops values that are not allowed */
export function normalizeLife(raw: unknown): LifeSettings {
    const r = isObj(raw) ? raw : {};
    const b = isObj(r["bedtime"]) ? r["bedtime"] : {};
    const level = b["level"];
    const quiet = Array.isArray(b["quietApps"])
        ? [...new Set(b["quietApps"].filter((a): a is string => typeof a === "string").map((a) => a.trim()).filter(Boolean))]
        : [...DEFAULT_QUIET_APPS];
    const sit = Number(r["sitMinutes"]);
    return {
        bedtime: {
            enabled: b["enabled"] === true,
            level: level === "gentle" || level === "strict" ? level : "serious",
            weekday: cleanTime(b["weekday"]) ?? DEFAULT_LIFE.bedtime.weekday,
            weekend: cleanTime(b["weekend"]) ?? DEFAULT_LIFE.bedtime.weekend,
            quietApps: quiet
        },
        reminders: r["reminders"] !== false,
        sitMinutes: Number.isFinite(sit) ? Math.max(0, Math.min(240, Math.round(sit))) : DEFAULT_LIFE.sitMinutes,
        teasing: r["teasing"] === "open" ? "open" : "gradual"
    };
}

/** Something she promised to bring up at a set time */
export interface Reminder {
    id: string;
    /** Local time, "YYYY-MM-DDTHH:MM" */
    at: string;
    text: string;
    /** remind = you asked her to remind you; ask = she means to ask you how something went */
    kind: "remind" | "ask";
    /** ISO time it was made */
    createdAt: string;
    /** ISO time she brought it up */
    firedAt?: string;
}

/** A bedtime she suggested in the chat; it counts only after you confirm it */
export interface BedtimeProposal {
    weekday: string | null;
    weekend: string | null;
    /** ISO time she suggested it */
    at: string;
}

export interface LifeStatus {
    settings: LifeSettings;
    /** Reminders not yet brought up, soonest first (her "ask" ones included: they are hers, but you can see them) */
    reminders: Reminder[];
    proposal: BedtimeProposal | null;
    /** Focus time running until (ISO), or null */
    focusUntil: string | null;
    /** "今晚别管我" is on for tonight */
    skipTonight: boolean;
    /** Tonight's bedtime ("HH:MM") when bedtime is on */
    tonight: string | null;
    /** Snoozes left tonight */
    snoozesLeft: number;
    /** The screen is being dimmed right now */
    dimming: boolean;
}

/** Commands she can put in a reply's tags (see prompt.ts); the program carries them out */
export type LifeCommand =
    | { kind: "remind"; at: string; text: string }
    | { kind: "ask"; at: string; text: string }
    | { kind: "bedtime"; weekday: string | null; weekend: string | null }
    | { kind: "focus"; minutes: number }
    | { kind: "skip_tonight" };

/** "2026-12-08 15:00" / "2026-12-08T15:00" / "12-08 15:00" (this year) → "2026-12-08T15:00"; null if not a time */
export function cleanDateTime(v: string, now: Date): string | null {
    const m = v.trim().match(/^(?:(\d{4})[-/年.])?(\d{1,2})[-/月.](\d{1,2})日?(?:\s+|T)(\d{1,2})[:：](\d{2})$/);
    if (!m) return null;
    const year = m[1] ? Number(m[1]) : now.getFullYear();
    const d = new Date(year, Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]));
    if (Number.isNaN(d.getTime()) || d.getMonth() !== Number(m[2]) - 1 || d.getDate() !== Number(m[3])) return null;
    const p = (n: number): string => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** "2026-12-08T15:00" as a local Date */
export function localDate(at: string): Date {
    const [date, time] = at.split("T");
    const [y, mo, d] = date!.split("-").map(Number);
    const [h, mi] = (time ?? "00:00").split(":").map(Number);
    return new Date(y!, mo! - 1, d!, h!, mi!);
}

/** "12月8日 15:00" */
export function prettyAt(at: string): string {
    const d = localDate(at);
    return `${d.getMonth() + 1}月${d.getDate()}日 ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

/** Something she tells you outside the chat bubble. The desktop acts on the level (say = the bubble is enough,
 *  notify = a system notification too, dim / screen_off = the bedtime steps); the phone listens to the same stream */
export type NoticeKind = "bedtime" | "reminder" | "break" | "share" | "avatar";
export type NoticeLevel = "say" | "notify" | "dim" | "screen_off";
export interface LifeNotice {
    kind: NoticeKind;
    text: string;
    link?: string;
    level: NoticeLevel;
    /** The reply it came from, when she said it */
    turnId?: number;
    /** What clicking it opens: her rights page (to confirm a bedtime she suggested), or the snooze bar */
    action?: "rights" | "snooze";
}
