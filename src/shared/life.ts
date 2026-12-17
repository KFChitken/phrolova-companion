// Her life beside you: the rights she has (bedtime, reminders she keeps, breaks), how freely she teases you,
// her outings on the web and the avatar and signature she picks for herself. Plain data shared by the main
// process, the settings window and the tests.

import { type ActionSettings, type ActionsStatus, DEFAULT_ACTIONS, normalizeActions } from "./actions.ts";
import type { Emotion } from "./chat.ts";
import { DEFAULT_SENSE, normalizeSense, type SenseSettings } from "./sense.ts";
import { DEFAULT_WALK, normalizeWalk, type WalkSettings } from "./walk.ts";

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

/** How far her moods go: free = as far as she likes (strength up to 3, fades after two days she leaves it alone);
 *  normal = up to 2, fades after a day; mild = up to 1, fades after half a day, and she doesn't freeze you out */
export type TemperMode = "free" | "normal" | "mild";
export const TEMPERS: { id: TemperMode; label: string; note: string }[] = [
    { id: "free", label: "由着她（推荐）", note: "生不生气、气多久都由她；她两天不提，心情才会自己慢慢淡" },
    { id: "normal", label: "正常", note: "心情最多到「挺明显」，一天不提就慢慢淡" },
    { id: "mild", label: "温和", note: "心情只是淡淡的，半天不提就淡；不高兴也不晾着你" }
];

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
    /** How far her moods go (「她的脾气」) */
    temper: TemperMode;
    /** Her outings on the web */
    outings: OutingSettings;
    /** You locked her avatar: she doesn't change it */
    avatarLocked: boolean;
    /** What she may see of what you are doing (「她能看到的」) */
    sense: SenseSettings;
    /** What she may do on your Mac (「她能动手的」) */
    actions: ActionSettings;
    /** Walking about on the desktop by herself (「她会走动」) */
    walk: WalkSettings;
    /**
     * She may sing in the chat (〔唱歌〕): one of the songs in her songbook (home settings), in her own voice. Off by
     * default while singing is still being worked out
     */
    sing: boolean;
}

/** Models she can browse with on Claude (her thoughts on what she read always use the chat model) */
export type ClaudeOutingModel = "claude-sonnet-5-5" | "claude-haiku-5-5";
/** …and on 阿里云百炼 (kept in the chat settings, with the other 百炼 models) */
export type BailianOutingModel = "qwen3.7-plus" | "qwen3.7-flash";
export type OutingModel = ClaudeOutingModel | BailianOutingModel;
export const OUTING_MODELS: { id: ClaudeOutingModel; label: string; note: string }[] = [
    { id: "claude-sonnet-5-5", label: "Sonnet 5.5（推荐）", note: "挑得细，一次约 0.25–0.45 美元" },
    { id: "claude-haiku-5-5", label: "Haiku 5.5", note: "便宜，一次约 0.07 美元，挑得粗一些" }
];
export const BAILIAN_OUTING_MODELS: { id: BailianOutingModel; label: string; note: string }[] = [
    { id: "qwen3.7-plus", label: "Qwen3.7-Plus（推荐）", note: "一次约 0.05–0.1 美元（大半是搜索费）" },
    { id: "qwen3.7-flash", label: "Qwen3.7-Flash", note: "更便宜，一次约 0.05 美元，挑得粗一些" }
];

export interface OutingSettings {
    /** Outings a day; 0 = paused */
    perDay: 0 | 1 | 2;
    /** away = during the day when you have been away from the computer for a while (the evening at the latest);
     *  fixed = at set times */
    when: "away" | "fixed";
    /** The set times ("HH:MM"), for `when: "fixed"`; the first `perDay` of them are used */
    times: string[];
    /** On Claude (on 百炼 the chat settings' `bailian.outingModel` is used instead) */
    model: OutingModel;
    /** Outings stop for the day once they have cost this much (USD) */
    dailyCapUsd: number;
    /** Things you allow her to look out for on your behalf (your city, your hobbies); empty = only her own hobbies */
    forYou: string;
    /** In the chat she may go and look something up herself (「去查=…」), a few times a day */
    lookUps: boolean;
}

/** Look-ups from the chat: at most this many a day, and this much money a day (USD) */
export const LOOKUPS_PER_DAY = 3;
export const LOOKUP_CAP_USD = 0.5;

export const OUTING_CAPS = [0.3, 0.6, 1, 1.5];

export const DEFAULT_QUIET_APPS = ["zoom.us", "Microsoft Teams", "FaceTime", "腾讯会议", "TencentMeeting", "Webex", "飞书会议"];

export const DEFAULT_LIFE: LifeSettings = {
    bedtime: { enabled: false, level: "serious", weekday: "00:30", weekend: "01:30", quietApps: [...DEFAULT_QUIET_APPS] },
    reminders: true,
    sitMinutes: 90,
    teasing: "gradual",
    temper: "free",
    outings: { perDay: 1, when: "away", times: ["18:00", "12:00"], model: "claude-sonnet-5-5", dailyCapUsd: 0.6, forYou: "", lookUps: true },
    avatarLocked: false,
    sense: DEFAULT_SENSE,
    actions: DEFAULT_ACTIONS,
    walk: DEFAULT_WALK,
    sing: false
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
        temper: r["temper"] === "normal" || r["temper"] === "mild" ? r["temper"] : "free",
        outings: {
            perDay: per === 0 || per === 2 ? per : 1,
            when: o["when"] === "fixed" ? "fixed" : "away",
            times: [times[0] ?? DEFAULT_LIFE.outings.times[0]!, times[1] ?? DEFAULT_LIFE.outings.times[1]!],
            model: o["model"] === "claude-haiku-5-5" ? "claude-haiku-5-5" : "claude-sonnet-5-5",
            dailyCapUsd: Number.isFinite(cap) && cap > 0 ? Math.min(5, Math.round(cap * 100) / 100) : DEFAULT_LIFE.outings.dailyCapUsd,
            forYou: typeof o["forYou"] === "string" ? o["forYou"].trim().slice(0, 200) : "",
            lookUps: o["lookUps"] !== false
        },
        avatarLocked: r["avatarLocked"] === true,
        sense: normalizeSense(r["sense"]),
        actions: normalizeActions(r["actions"]),
        walk: normalizeWalk(r["walk"]),
        sing: r["sing"] === true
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
    /** Focus time running until (ISO), or null; paused, as long from now as is left */
    focusUntil: string | null;
    /** Focus time paused: how much is left (ms); null when it runs or there is none */
    focusPausedLeft: number | null;
    /** How long the focus time is (ms; counting up: the most it can run), or null */
    focusTotal: number | null;
    /** The focus time counts up: no set length, you end it when you are done */
    focusOpen: boolean;
    /** The time you have studied (focus time, pauses left out) */
    studied: StudyRecord;
    /** "今晚别管我" is on for tonight */
    skipTonight: boolean;
    /** Tonight's bedtime ("HH:MM") when bedtime is on */
    tonight: string | null;
    /** Snoozes left tonight */
    snoozesLeft: number;
    /** The screen is being dimmed right now */
    dimming: boolean;
    /** Her mood right now, or null when she is just herself */
    mood: MoodView | null;
    outings: OutingStatus;
    actions: ActionsStatus;
}

/** A mood she set for herself, as the rights page and the pet see it */
export interface MoodView {
    /** In her own words: 「懒得理他」「有点得意」 */
    word: string;
    /** 1 a little … 3 strong, after fading */
    strength: number;
    /** As strong as she set it (fading lowers `strength` below it) */
    setStrength: number;
    reason: string;
    /** Her face when she set it (the pet keeps it while resting) */
    face: Emotion | null;
    /** cold = put out / angry, low = down, warm = pleased, calm = anything else */
    tone: "cold" | "low" | "warm" | "calm";
    /** ISO: when the mood began, and when she last set it */
    since: string;
    touched: string;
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
    /** Look-ups from the chat today, and what she is looking up right now (null when nothing) */
    lookUps: { today: number; spentToday: number; running: string | null };
    /** What she said she wants to look at on her next outing, or null */
    wish: string | null;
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
    | { kind: "new_avatar" }
    /** Her mood changed (〔不悦·心情=懒得理他，2，又熬到三点〕); `face` is the emotion of the same tag */
    | { kind: "mood"; word: string; strength: number; reason: string; face: Emotion | null }
    /** Her mood passed (〔心情=平常〕) */
    | { kind: "mood_clear" }
    /** She goes to look something up on the web, from the chat (〔思考·去查=网上怎么说我的强度〕) */
    | { kind: "look_up"; topic: string }
    /** Play a song (「放歌=晴天 - 周杰伦」, or a Spotify link) */
    | { kind: "play"; what: string }
    /** Play one of your playlists, by its mood (「歌单=安静」) */
    | { kind: "playlist"; mood: string }
    /** Spotify's buttons (「暂停」「继续放」「下一首」「上一首」「随机=开」「循环=关」) */
    | { kind: "player"; op: PlayerOp }
    /** Jump to a point in the song (「跳到=1:30」) */
    | { kind: "seek"; sec: number }
    /** Spotify's volume or the Mac's (「音量=40」「音量=+10」「电脑音量=30」) */
    | { kind: "volume"; target: "spotify" | "system"; value: number; relative: boolean }
    /** Open a web page or an app (「打开=https://…」「打开=备忘录」) */
    | { kind: "open"; what: string }
    /** Do Not Disturb, through your shortcut (「勿扰」「勿扰=关」) */
    | { kind: "dnd"; on: boolean }
    /** An event in Calendar (「日历=2026-12-10 15:00 看牙」, an hour unless it says 「，90分钟」) */
    | { kind: "calendar"; at: string; minutes: number; text: string }
    /** Videos and sounds in your browser's pages (「网页视频=暂停」「网页视频=继续」) */
    | { kind: "web_media"; op: "pause" | "resume" }
    /** Close the tab in front (「关标签」) or the tabs whose title or address has these words (「关标签=B站」) */
    | { kind: "close_tab"; match: string | null }
    /** She sings one of the songs in her songbook (〔唱歌〕), when 「她会唱歌」 is on */
    | { kind: "sing" }
    /** She calls up her lycoris wand and sits on it (〔坐法杖〕), or sends it away (〔收起法杖〕), when it is her platform */
    | { kind: "wand"; up: boolean }
    /** Level 3: one task with the mouse and keyboard. 「动手=…」 when you asked for it; 「想动手=…」 (`ask`) when it
     *  is her idea, so you are asked first; 「借电脑=…」 (`own`, also `ask`) when it is something she wants for herself */
    | { kind: "computer"; task: string; ask: boolean; own?: boolean };

export type PlayerOp = "pause" | "resume" | "next" | "previous" | "shuffle_on" | "shuffle_off" | "repeat_on" | "repeat_off";

/** Words that mean her mood has passed */
const MOOD_GONE = /^(平常|平静|正常|没事了?|消气了?|气消了|好了|无)$/;

/**
 * 「懒得理他，2，又熬到三点」 / 「有点得意，因为他按时睡了」 / 「平常」 as a mood command; null when there is no word.
 * The strength (1–3) may be left out (2); the reason is whatever follows.
 */
export function readMoodValue(value: string, face: Emotion | null = null): LifeCommand | null {
    const parts = value.trim().split(/[,，;；]/).map((p) => p.trim());
    const word = Array.from(parts.shift() ?? "").slice(0, 12).join("").trim();
    if (!word) return null;
    if (MOOD_GONE.test(word)) return { kind: "mood_clear" };
    let strength = 2;
    const n = parts[0]?.match(/^(?:强弱|强度)?\s*([0-9０-９])(?:\s*\/\s*3)?$/);
    if (n) {
        const wide = "０１２３４５６７８９".indexOf(n[1]!);
        strength = wide >= 0 ? wide : Number(n[1]);
        parts.shift();
        if (strength <= 0) return { kind: "mood_clear" };
    }
    const reason = Array.from(parts.filter(Boolean).join("，").replace(/^(因为|原因[是:：]?)\s*/, "")).slice(0, 40).join("");
    return { kind: "mood", word, strength: Math.max(1, Math.min(3, strength)), reason, face };
}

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
export type NoticeKind = "bedtime" | "reminder" | "break" | "share" | "avatar" | "action" | "video";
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

// ---------- the time you study ----------

/** Seconds of focus time each day ("YYYY-MM-DD", your own time zone) */
export type StudyDays = Record<string, number>;

export interface StudyRecord {
    /** Seconds today */
    today: number;
    /** Seconds in the last seven days, today included */
    week: number;
    /** Days in a row with some focus time, up to today (or up to yesterday, when today has none yet) */
    streak: number;
    /** Seconds each of the last seven days, the oldest first, today last */
    days: number[];
}

/** "2026-12-09" for a date, in your own time zone */
export function dayKey(d: Date): string {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** The days kept: about a year and a month */
const KEEP_DAYS = 400;

/** Add focus time to a day (the record keeps the last KEEP_DAYS days) */
export function addStudied(days: StudyDays, at: Date, seconds: number): StudyDays {
    if (!(seconds > 0)) return days;
    const key = dayKey(at);
    const out: StudyDays = { ...days, [key]: Math.round((days[key] ?? 0) + seconds) };
    const keys = Object.keys(out).sort();
    for (const k of keys.slice(0, Math.max(0, keys.length - KEEP_DAYS))) delete out[k];
    return out;
}

export function studyRecord(days: StudyDays, now: Date): StudyRecord {
    const back = (n: number): Date => new Date(now.getFullYear(), now.getMonth(), now.getDate() - n, 12);
    const week = Array.from({ length: 7 }, (_, i) => days[dayKey(back(6 - i))] ?? 0);
    let streak = 0;
    // today not studied yet does not break the streak
    for (let i = (days[dayKey(now)] ?? 0) > 0 ? 0 : 1; i < KEEP_DAYS && (days[dayKey(back(i))] ?? 0) > 0; i++) streak++;
    return { today: week[6]!, week: week.reduce((a, b) => a + b, 0), streak, days: week };
}

export const EMPTY_STUDY_RECORD: StudyRecord = { today: 0, week: 0, streak: 0, days: [0, 0, 0, 0, 0, 0, 0] };

/** "25 分钟", "1 小时 5 分钟", "25 分 30 秒", "1 小时 5 分 30 秒" (from minutes with a fraction) */
export function durationText(minutes: number): string {
    const total = Math.max(0, Math.round(minutes * 60));
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const s = total % 60;
    if (s) return h ? `${h} 小时 ${m} 分 ${s} 秒` : m ? `${m} 分 ${s} 秒` : `${s} 秒`;
    if (h) return m ? `${h} 小时 ${m} 分钟` : `${h} 小时`;
    return `${m} 分钟`;
}

/** "1 小时 20 分钟", "45 分钟", "不到 1 分钟" (from seconds, to the minute: for what you studied) */
export function studiedText(seconds: number): string {
    const m = Math.floor(seconds / 60);
    return m < 1 ? "不到 1 分钟" : durationText(m);
}
