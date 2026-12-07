// Her life beside you: the rights she has (bedtime, reminders she keeps, breaks), how freely she teases you,
// her outings on the web and the avatar and signature she picks for herself. Plain data shared by the main
// process, the settings window and the tests.

import { DEFAULT_SENSE, normalizeSense, type SenseSettings } from "./sense.ts";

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
    /** Her outings on the web */
    outings: OutingSettings;
    /** You locked her avatar: she doesn't change it */
    avatarLocked: boolean;
    /** What she may see of what you are doing (「她能看到的」) */
    sense: SenseSettings;
}

/** Models she can browse with (her thoughts on what she read always use the chat model) */
export type OutingModel = "claude-sonnet-5-5" | "claude-haiku-5-5";
export const OUTING_MODELS: { id: OutingModel; label: string; note: string }[] = [
    { id: "claude-sonnet-5-5", label: "Sonnet 5.5（推荐）", note: "挑得细，一次约 0.25–0.45 美元" },
    { id: "claude-haiku-5-5", label: "Haiku 5.5", note: "便宜，一次约 0.07 美元，挑得粗一些" }
];

export interface OutingSettings {
    /** Outings a day; 0 = paused */
    perDay: 0 | 1 | 2;
    /** away = during the day when you have been away from the computer for a while (the evening at the latest);
     *  fixed = at set times */
    when: "away" | "fixed";
    /** The set times ("HH:MM"), for `when: "fixed"`; the first `perDay` of them are used */
    times: string[];
    model: OutingModel;
    /** Outings stop for the day once they have cost this much (USD) */
    dailyCapUsd: number;
    /** Things you allow her to look out for on your behalf (your city, your hobbies); empty = only her own hobbies */
    forYou: string;
}

export const OUTING_CAPS = [0.3, 0.6, 1, 1.5];

export const DEFAULT_QUIET_APPS = ["zoom.us", "Microsoft Teams", "FaceTime", "腾讯会议", "TencentMeeting", "Webex", "飞书会议"];

export const DEFAULT_LIFE: LifeSettings = {
    bedtime: { enabled: false, level: "serious", weekday: "00:30", weekend: "01:30", quietApps: [...DEFAULT_QUIET_APPS] },
    reminders: true,
    sitMinutes: 90,
    teasing: "gradual",
    outings: { perDay: 1, when: "away", times: ["18:00", "12:00"], model: "claude-sonnet-5-5", dailyCapUsd: 0.6, forYou: "" },
    avatarLocked: false,
    sense: DEFAULT_SENSE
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
    const o = isObj(r["outings"]) ? r["outings"] : {};
    const per = Number(o["perDay"]);
    const times = Array.isArray(o["times"]) ? o["times"].map(cleanTime).filter((t): t is string => !!t) : [];
    const cap = Number(o["dailyCapUsd"]);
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
        teasing: r["teasing"] === "open" ? "open" : "gradual",
        outings: {
            perDay: per === 0 || per === 2 ? per : 1,
            when: o["when"] === "fixed" ? "fixed" : "away",
            times: [times[0] ?? DEFAULT_LIFE.outings.times[0]!, times[1] ?? DEFAULT_LIFE.outings.times[1]!],
            model: o["model"] === "claude-haiku-5-5" ? "claude-haiku-5-5" : "claude-sonnet-5-5",
            dailyCapUsd: Number.isFinite(cap) && cap > 0 ? Math.min(5, Math.round(cap * 100) / 100) : DEFAULT_LIFE.outings.dailyCapUsd,
            forYou: typeof o["forYou"] === "string" ? o["forYou"].trim().slice(0, 200) : ""
        },
        avatarLocked: r["avatarLocked"] === true,
        sense: normalizeSense(r["sense"])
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
    outings: OutingStatus;
}

/** Something she read on an outing, with where it came from */
export interface SeenLink {
    title: string;
    url: string;
    /** The site or publication, as she noted it */
    source: string;
}

export interface OutingStatus {
    /** An outing is running right now */
    running: boolean;
    /** Outings today (days start at 4 AM) */
    today: number;
    /** What today's outings cost (USD) */
    spentToday: number;
    /** When the last outing ended (ISO), and what came of it */
    last: { at: string; items: number; costUsd: number; error: string | null } | null;
    /** What she means to tell you about, until she does */
    share: SeenLink | null;
    /** Her memory folder's 我的爱好.md and 她看到的/ (to open them) */
    hobbiesFile: string;
    seenDir: string;
}

/** The avatar she picked: the file in her memory folder's 头像/ and where the picture came from */
export interface AvatarInfo {
    /** File name in 头像/ */
    file: string;
    title: string;
    /** official = an official picture of her (the game's wiki); commons = Wikimedia Commons */
    pool: "official" | "commons";
    /** The picture's page */
    page: string;
    author: string;
    license: string;
    /** Why she picked it, in her words */
    reason: string;
    /** ISO time */
    at: string;
}

/** Her avatar and signature, for the chat windows (and later the phone) */
export interface ProfileView {
    /** data: URL of the current avatar, or null (the 「弗」 placeholder) */
    avatar: string | null;
    info: AvatarInfo | null;
    signature: string | null;
    /** Earlier avatars, newest first, as small data: URLs */
    previous: { file: string; src: string; title: string; at: string }[];
    locked: boolean;
    /** She is looking at pictures right now */
    picking: boolean;
}

/** Commands she can put in a reply's tags (see prompt.ts); the program carries them out */
export type LifeCommand =
    | { kind: "remind"; at: string; text: string }
    | { kind: "ask"; at: string; text: string }
    | { kind: "bedtime"; weekday: string | null; weekend: string | null }
    | { kind: "focus"; minutes: number }
    | { kind: "skip_tonight" }
    /** You asked her to pick a new avatar */
    | { kind: "new_avatar" };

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
