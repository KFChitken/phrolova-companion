// Focus time and getting up from the computer. Pure logic: ticked every 30 seconds with how long the computer has
// been idle. Focus = you said you need to work for a while: she keeps quiet and calls you when the time is up.
// Sitting = at the computer this long without a five-minute break: she tells you to get up and walk a little.

const MIN = 60_000;
/** Away this long counts as a break */
export const BREAK_MS = 5 * MIN;
/** You count as at the computer when you touched it this recently */
const PRESENT_SEC = 120;
/** A focus end that has to wait (she is mid-reply, a meeting) is dropped after this long */
const FOCUS_END_WAIT_MS = 10 * MIN;

export interface Focus {
    startedAt: number;
    until: number;
    /** How long it is, to the second (minutes with a fraction); counting up: the most it can run */
    minutes: number;
    /** Paused at (ms): the time left stays as it was until it goes on */
    pausedAt?: number | null;
    /** Counting up: no set length, you end it when you are done (it stops itself after MAX_FOCUS_MINUTES) */
    open?: boolean;
}

/** The longest focus time, and how long one counting up can run */
export const MAX_FOCUS_MINUTES = 240;

/** How long a focus has run so far (ms), pauses left out */
export function focusedMs(f: Focus, now: number): number {
    const left = Math.max(0, f.until - (f.pausedAt ?? now));
    return Math.max(0, f.minutes * MIN - left);
}

/** What you can do with focus time while it runs */
export type FocusAction = "pause" | "resume" | "restart" | "extend";

export interface BreakState {
    focus: Focus | null;
    /** A focus that ended and is still to be announced */
    focusEnded: Focus | null;
    /** When this stretch at the computer began (epoch ms), null while away */
    sessionStart: number | null;
    /** When she last told you to get up (or a focus ended) during this stretch */
    nudgedAt: number | null;
}

export interface BreakInput {
    now: Date;
    idleSec: number;
    /** Nudge every this many minutes of sitting (0 = off) */
    sitMinutes: number;
    meeting: boolean;
    busy: boolean;
    /** The bedtime steps are running: they speak for her at night */
    night: boolean;
}

export interface BreakTick {
    focusEnded: Focus | null;
    /** Minutes you have been sitting, when she should say so */
    sit: number | null;
}

export class BreakPlanner {
    state: BreakState;
    private lastInputAt: number | null = null;

    constructor(saved: Partial<BreakState> | null = null) {
        this.state = { focus: saved?.focus ?? null, focusEnded: saved?.focusEnded ?? null, sessionStart: null, nudgedAt: null };
    }

    focusing(now: Date): Focus | null {
        const f = this.state.focus;
        return f && (f.pausedAt != null || now.getTime() < f.until) ? f : null;
    }

    /** How long is left of the focus time (ms), paused or not */
    focusLeft(now: Date): number {
        const f = this.focusing(now);
        return f ? Math.max(0, f.until - (f.pausedAt ?? now.getTime())) : 0;
    }

    /** Pause, go on, start the round again from its full length, or give it more minutes; false = nothing to do */
    controlFocus(action: FocusAction, now: Date, minutes = 5): boolean {
        const f = this.focusing(now);
        if (!f) return false;
        const t = now.getTime();
        switch (action) {
            case "pause":
                if (f.pausedAt != null) return false;
                f.pausedAt = t;
                return true;
            case "resume":
                if (f.pausedAt == null) return false;
                f.until += t - f.pausedAt;
                f.pausedAt = null;
                return true;
            case "restart":
                f.startedAt = t;
                f.until = t + f.minutes * MIN;
                f.pausedAt = null;
                return true;
            case "extend": {
                const m = Math.max(1, Math.min(60, Math.round(minutes)));
                if (f.open || f.minutes + m > MAX_FOCUS_MINUTES) return false;
                f.until += m * MIN;
                f.minutes += m;
                return true;
            }
        }
    }

    /** For this many minutes (to the second), or counting up (`open`) */
    startFocus(minutes: number, now: Date, open = false): Focus {
        minutes = open ? MAX_FOCUS_MINUTES : Math.max(1, Math.min(MAX_FOCUS_MINUTES, Math.round(minutes * 60) / 60));
        const t = now.getTime();
        this.state.focus = open ? { startedAt: t, until: t + minutes * MIN, minutes, open: true } : { startedAt: t, until: t + minutes * MIN, minutes };
        this.state.focusEnded = null;
        return this.state.focus;
    }

    /** Ended by hand: nothing to announce */
    endFocus(): boolean {
        const had = !!this.state.focus;
        this.state.focus = null;
        this.state.focusEnded = null;
        return had;
    }

    tick(i: BreakInput): BreakTick {
        const now = i.now.getTime();
        const out: BreakTick = { focusEnded: null, sit: null };
        const inputAt = now - i.idleSec * 1000;
        const prev = this.lastInputAt;
        this.lastInputAt = inputAt;

        // the stretch at the computer: a five-minute break (or the Mac asleep between ticks) starts a new one
        if (i.idleSec * 1000 >= BREAK_MS || (prev !== null && inputAt - prev >= BREAK_MS)) {
            this.state.sessionStart = null;
            this.state.nudgedAt = null;
        }
        if (this.state.sessionStart === null && i.idleSec * 1000 < BREAK_MS) this.state.sessionStart = inputAt;

        const present = i.idleSec < PRESENT_SEC;
        const f = this.state.focus;
        if (f && f.pausedAt == null && now >= f.until) {
            this.state.focus = null;
            this.state.focusEnded = f;
        }
        const ended = this.state.focusEnded;
        if (ended) {
            if (now - ended.until > FOCUS_END_WAIT_MS || i.idleSec * 1000 >= BREAK_MS) {
                // you had already stepped away: the break is taken, nothing to say
                this.state.focusEnded = null;
            } else if (present && !i.busy && !i.meeting) {
                this.state.focusEnded = null;
                out.focusEnded = ended;
                // she just told you to rest: the sitting reminder counts from here
                this.state.nudgedAt = now;
                return out;
            }
        }
        if (this.state.focus || ended) return out;

        const start = this.state.sessionStart;
        if (i.sitMinutes > 0 && start !== null && present && !i.busy && !i.meeting && !i.night) {
            // ignored: she says it again after another stretch, not every tick
            const since = Math.max(start, this.state.nudgedAt ?? start);
            if (now - since >= i.sitMinutes * MIN) {
                out.sit = Math.round((now - start) / MIN);
                this.state.nudgedAt = now;
            }
        }
        return out;
    }
}
