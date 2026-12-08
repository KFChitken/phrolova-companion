// The nights behind you, as facts for her: when you went to bed last night compared with the time you set, whether
// you asked her not to nag, and how many of the last seven nights ran late. The program draws no conclusion from
// them; whether she minds, and how much, is hers to decide.
import type { LifeSettings } from "../../shared/life";
import { nightPlan, type NightSummary, WINDOW_END_MS } from "./bedtime";

const MIN = 60_000;
/** Nights kept for the counting */
export const KEEP_NIGHTS = 14;
/** Past bedtime by less than this, you went to bed on time */
const ON_TIME_MS = 5 * MIN;
/** Past bedtime by this much, a night counts as a late one */
export const LATE_NIGHT_MS = 30 * MIN;

/** How long after bedtime you were last at the computer (≤ 0 = before it); null when you weren't seen that night */
export function lateBy(n: NightSummary): number | null {
    return n.lastActive === null ? null : n.lastActive - n.bedAt;
}

/** Adds (or replaces) a night, keeping the latest `KEEP_NIGHTS` in order */
export function addNight(history: NightSummary[], n: NightSummary): NightSummary[] {
    return [...history.filter((h) => h.night !== n.night), n].sort((a, b) => a.night.localeCompare(b.night)).slice(-KEEP_NIGHTS);
}

/** The evening before `night` (YYYY-MM-DD) */
export function dayBefore(night: string): string {
    const [y, m, d] = night.split("-").map(Number);
    const t = new Date(Date.UTC(y!, m! - 1, d! - 1));
    return t.toISOString().slice(0, 10);
}

/**
 * Last night, once it is over: from the end of its bedtime window (4 hours past bedtime) until an hour before
 * tonight's. `live` is the night the planner is still keeping (it hands it over at noon).
 */
export function previousNight(now: Date, s: LifeSettings["bedtime"], history: NightSummary[], live: NightSummary | null): NightSummary | null {
    if (!s.enabled) return null;
    const plan = nightPlan(now, s);
    const t = now.getTime() - plan.bedAt;
    // the morning after: the planner's night is over but not yet handed over
    if (t >= WINDOW_END_MS) return live && live.night === plan.night ? live : null;
    // the afternoon and evening: the night before tonight's
    if (t < -60 * MIN) return history.find((n) => n.night === dayBefore(plan.night)) ?? null;
    return null;
}

const hhmm = (t: number): string => {
    const d = new Date(t);
    return `${d.getHours()}:${String(d.getMinutes()).padStart(2, "0")}`;
};
const shortTime = (t: string): string => t.replace(/^0(\d)/, "$1");

function howLong(ms: number): string {
    const min = Math.round(ms / MIN);
    if (min < 60) return `约 ${min} 分钟`;
    const h = Math.floor(min / 60);
    const rest = min % 60;
    return rest >= 10 ? `约 ${h} 小时 ${rest} 分钟` : `约 ${h} 小时`;
}

/** The night in a few facts for the <context> block (`history` holds the nights before it) */
export function describePreviousNight(n: NightSummary, history: NightSummary[]): string {
    const [, m, d] = n.night.split("-").map(Number);
    const late = lateBy(n);
    const parts: string[] = [];
    if (late === null) {
        parts.push(`昨晚（${m}月${d}日）对方定的睡觉时间是 ${shortTime(n.time)}，从睡前一小时起就没再看到对方用电脑`);
    } else if (late <= ON_TIME_MS) {
        parts.push(`昨晚（${m}月${d}日）对方按时离开了电脑（定的 ${shortTime(n.time)}，最后一次是 ${hhmm(n.lastActive!)}）`);
    } else {
        const last = late >= WINDOW_END_MS - 2 * MIN ? `到 ${hhmm(n.bedAt + WINDOW_END_MS)} 都还在用电脑（程序只记到这时候）` : `最后一次用电脑是 ${hhmm(n.lastActive!)}`;
        parts.push(`昨晚（${m}月${d}日）对方定的睡觉时间是 ${shortTime(n.time)}，${last}，比定的晚了${howLong(late)}`);
    }
    if (n.skip) parts.push("那晚对方让你别催，你答应了");
    if (n.snoozes) parts.push(`对方推迟了 ${n.snoozes} 次`);
    if (n.nudges) parts.push(`你那晚开口催了 ${n.nudges} 次`);
    let text = `${parts.join("；")}。`;

    // the last seven nights, this one included
    const week = [...history.filter((h) => h.night < n.night && h.night >= weekBefore(n.night)), n];
    const lateNights = week.filter((h) => (lateBy(h) ?? 0) >= LATE_NIGHT_MS).length;
    if (late !== null && late >= LATE_NIGHT_MS && lateNights >= 2) text += `最近 7 晚里有 ${lateNights} 晚过了点半小时还在用电脑。`;
    if (late !== null && late <= ON_TIME_MS) {
        const streak = onTimeStreak([...history.filter((h) => h.night < n.night), n]);
        if (streak >= 2) text += `已经连着 ${streak} 晚按时睡了。`;
    }
    return `${text}这只是程序记下的事实：要不要提、怎么想、在不在意，都由你。`;
}

/** Nights on time in a row, counting back from the last one (a night with no record breaks it) */
function onTimeStreak(nights: NightSummary[]): number {
    let streak = 0;
    let expect: string | null = null;
    for (const n of [...nights].sort((a, b) => b.night.localeCompare(a.night))) {
        if (expect !== null && n.night !== expect) break;
        const late = lateBy(n);
        if (late === null || late > ON_TIME_MS) break;
        streak++;
        expect = dayBefore(n.night);
    }
    return streak;
}

/** The first evening of the seven that end with `night` */
function weekBefore(night: string): string {
    let d = night;
    for (let i = 0; i < 6; i++) d = dayBefore(d);
    return d;
}
