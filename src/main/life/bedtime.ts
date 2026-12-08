// When and how hard she tells you to go to bed. Pure logic: the caller ticks it every 30 seconds with the time,
// how long the computer has been idle and whether you are in a meeting, and carries out what it says
// (she speaks, a notification, the screen dims, the display turns off once).
import type { BedtimeLevel, BedtimeStep, LifeSettings } from "../../shared/life";

export type { BedtimeStep };

const MIN = 60_000;
/** The first reminder comes this long before bedtime */
const SOON_MS = 30 * MIN;
/** Past bedtime by this much: a notification, and the screen starts to dim */
const LATE_MS = 20 * MIN;
/** Past bedtime by this much: the last reminder (and in strict mode the display goes off) */
const LAST_MS = 60 * MIN;
/** No reminders this long after bedtime (still up at 4:30 means you decided to stay up) */
export const WINDOW_END_MS = 4 * 60 * MIN;
/** Steps never come closer together than this */
const SPACING_MS = 10 * MIN;
export const SNOOZE_MS = 15 * MIN;
export const MAX_SNOOZES = 2;
/** You count as at the computer when you touched it this recently */
const PRESENT_SEC = 120;
/** Away this long and the screen stops being dimmed (you went to bed, or stepped away) */
const AWAY_SEC = 5 * 60;
const DIM_FROM = 0.15;
const DIM_TO = 0.4;
const DIM_RAMP_MS = 20 * MIN;

export interface NightPlan {
    /** The evening the night belongs to, YYYY-MM-DD (local) */
    night: string;
    /** "HH:MM" */
    time: string;
    /** When bedtime is, epoch ms */
    bedAt: number;
    /** Friday and Saturday nights use the weekend time */
    weekend: boolean;
}

const pad = (n: number): string => String(n).padStart(2, "0");
const dateKey = (d: Date): string => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/** Tonight's bedtime: before noon you are still in last night */
export function nightPlan(now: Date, s: LifeSettings["bedtime"]): NightPlan {
    const evening = new Date(now.getFullYear(), now.getMonth(), now.getDate() - (now.getHours() < 12 ? 1 : 0));
    const weekend = evening.getDay() === 5 || evening.getDay() === 6;
    const time = weekend ? s.weekend : s.weekday;
    const [h, m] = time.split(":").map(Number);
    // a time before noon is after midnight
    const bed = new Date(evening.getFullYear(), evening.getMonth(), evening.getDate() + (h! < 12 ? 1 : 0), h!, m!);
    return { night: dateKey(evening), time, bedAt: bed.getTime(), weekend };
}

export interface NightState {
    night: string;
    fired: BedtimeStep[];
    lastStepAt: number | null;
    snoozes: number;
    snoozedUntil: number;
    skip: boolean;
    /** Latest moment you were seen at the computer from an hour before bedtime on */
    lastActive: number | null;
    /** When the "late" step started the dimming */
    dimFrom: number | null;
}

export interface BedtimeInput {
    now: Date;
    idleSec: number;
    /** A meeting app is in front: she waits */
    meeting: boolean;
    /** A reply is being written or spoken: she waits */
    busy: boolean;
}

export interface BedtimeTick {
    /** She should say something for this step */
    step: BedtimeStep | null;
    notify: boolean;
    /** Move over to the middle of the screen */
    comeOver: boolean;
    /** Turn the display off once */
    screenOff: boolean;
    /** How dark the screen should be, 0 = not dimmed */
    dim: number;
    /** A night that just ended, to note in her memory */
    ended: NightSummary | null;
}

export interface NightSummary {
    night: string;
    time: string;
    /** Bedtime that night, epoch ms */
    bedAt: number;
    /** Last seen at the computer (epoch ms), or null if you were not up past an hour before bedtime */
    lastActive: number | null;
    nudges: number;
    snoozes: number;
    skip: boolean;
}

const fresh = (night: string): NightState => ({
    night,
    fired: [],
    lastStepAt: null,
    snoozes: 0,
    snoozedUntil: 0,
    skip: false,
    lastActive: null,
    dimFrom: null
});

/** Which steps a level uses */
export function stepsFor(level: BedtimeLevel): BedtimeStep[] {
    return level === "gentle" ? ["soon", "now"] : ["soon", "now", "late", "last"];
}

export class BedtimePlanner {
    state: NightState | null;

    constructor(saved: NightState | null = null) {
        this.state = saved;
    }

    private plan(now: Date, s: LifeSettings["bedtime"]): { plan: NightPlan; state: NightState; ended: NightSummary | null } {
        const plan = nightPlan(now, s);
        let ended: NightSummary | null = null;
        if (!this.state || this.state.night !== plan.night) {
            if (this.state) ended = this.summary(this.state, s);
            this.state = fresh(plan.night);
        }
        return { plan, state: this.state, ended };
    }

    private summary(st: NightState, s: LifeSettings["bedtime"]): NightSummary | null {
        // A night with nothing to say about it (she wasn't on, or you were never up late) isn't noted
        if (st.fired.length === 0 && !st.skip && st.lastActive === null) return null;
        const [y, m, d] = st.night.split("-").map(Number);
        // noon of that evening: nightPlan gives that night's bedtime
        const plan = nightPlan(new Date(y!, m! - 1, d!, 12), s);
        return { night: st.night, time: plan.time, bedAt: plan.bedAt, lastActive: st.lastActive, nudges: st.fired.length, snoozes: st.snoozes, skip: st.skip };
    }

    /** Snooze lengthens every step after it */
    private shift(st: NightState): number {
        return st.snoozes * SNOOZE_MS;
    }

    tick(i: BedtimeInput, s: LifeSettings["bedtime"]): BedtimeTick {
        const none: BedtimeTick = { step: null, notify: false, comeOver: false, screenOff: false, dim: 0, ended: null };
        if (!s.enabled) {
            // turning it off mid-night forgets the night
            this.state = null;
            return none;
        }
        const now = i.now.getTime();
        const { plan, state: st, ended } = this.plan(i.now, s);
        const out: BedtimeTick = { ...none, ended };

        const inputAt = now - i.idleSec * 1000;
        if (inputAt >= plan.bedAt - 2 * SOON_MS && inputAt < plan.bedAt + WINDOW_END_MS) st.lastActive = Math.max(st.lastActive ?? 0, inputAt);

        if (st.skip || now < plan.bedAt - SOON_MS || now >= plan.bedAt + WINDOW_END_MS) return out;
        const present = i.idleSec < PRESENT_SEC;
        const steps = stepsFor(s.level);
        const shift = this.shift(st);

        // the dimming: from the "late" step on, while you are here and not snoozing or in a meeting
        if (st.fired.includes("late") && steps.includes("late") && i.idleSec < AWAY_SEC && !i.meeting && now >= st.snoozedUntil) {
            const from = Math.max(st.dimFrom ?? now, st.snoozedUntil);
            out.dim = DIM_FROM + (DIM_TO - DIM_FROM) * Math.min(1, Math.max(0, (now - from) / DIM_RAMP_MS));
        }

        if (!present || i.meeting || i.busy || now < st.snoozedUntil) return out;
        if (st.lastStepAt !== null && now - st.lastStepAt < SPACING_MS) return out;

        // the step whose time it is now; ones you were away for are skipped, not made up
        const t = now - plan.bedAt;
        const current: BedtimeStep = t < 0 ? "soon" : t < LATE_MS + shift ? "now" : t < LAST_MS + shift ? "late" : "last";
        if (!steps.includes(current) || st.fired.includes(current)) return out;
        // the last step only follows a "late" one (it ends the dimming): back an hour past bedtime, start with "late"
        if (current === "last" && !st.fired.includes("late")) return this.fire(st, "late", now, out, s.level);
        return this.fire(st, current, now, out, s.level);
    }

    private fire(st: NightState, step: BedtimeStep, now: number, out: BedtimeTick, level: BedtimeLevel): BedtimeTick {
        st.fired.push(step);
        st.lastStepAt = now;
        out.step = step;
        out.comeOver = step === "now";
        out.notify = step === "late" || step === "last";
        out.screenOff = step === "last" && level === "strict";
        if (step === "late") {
            st.dimFrom = now;
            out.dim = DIM_FROM;
        }
        if (step === "last") out.dim = Math.max(out.dim, DIM_TO);
        return out;
    }

    /** "再给我 15 分钟": false when no snoozes are left or there is nothing to snooze */
    snooze(now: Date, s: LifeSettings["bedtime"]): boolean {
        if (!s.enabled) return false;
        const { state: st } = this.plan(now, s);
        if (st.snoozes >= MAX_SNOOZES || !st.fired.includes("late")) return false;
        st.snoozes++;
        st.snoozedUntil = now.getTime() + SNOOZE_MS;
        return true;
    }

    /** "今晚别管我" (or back on) */
    setSkip(now: Date, s: LifeSettings["bedtime"], skip: boolean): void {
        const { state: st } = this.plan(now, s);
        st.skip = skip;
    }

    skipped(now: Date, s: LifeSettings["bedtime"]): boolean {
        if (!s.enabled) return false;
        return this.state?.night === nightPlan(now, s).night && this.state.skip;
    }

    snoozesLeft(now: Date, s: LifeSettings["bedtime"]): number {
        if (!s.enabled || this.state?.night !== nightPlan(now, s).night) return MAX_SNOOZES;
        return Math.max(0, MAX_SNOOZES - this.state.snoozes);
    }

    /** The night the planner is keeping, as it stands (null when it is not `now`'s night, or there is nothing to say) */
    current(now: Date, s: LifeSettings["bedtime"]): NightSummary | null {
        if (!s.enabled || !this.state || this.state.night !== nightPlan(now, s).night) return null;
        return this.summary(this.state, s);
    }

    /** Steps said so far tonight */
    nudges(now: Date, s: LifeSettings["bedtime"]): number {
        return this.state?.night === nightPlan(now, s).night ? this.state.fired.length : 0;
    }

    /** Within the hour before bedtime and the hours after it (breaks don't nag then) */
    inWindow(now: Date, s: LifeSettings["bedtime"]): boolean {
        if (!s.enabled) return false;
        const plan = nightPlan(now, s);
        const t = now.getTime() - plan.bedAt;
        return t >= -2 * SOON_MS && t < WINDOW_END_MS;
    }
}
