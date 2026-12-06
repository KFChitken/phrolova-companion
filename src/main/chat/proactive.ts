// When she may speak first: once at startup, when the user comes back after 30+ minutes away, and once
// after 1 AM if they are still up. At most 5 times a day, never twice within 20 minutes, never while a
// reply is running, and not at all when the user turned it off.
import { dayKey } from "./memory";
import type { ProactiveReason } from "./prompt";

export const MAX_PER_DAY = 5;
const AWAY_MS = 30 * 60_000;
const ACTIVE_IDLE_SEC = 60;
const MIN_SPACING_MS = 20 * 60_000;
const LATE_QUIET_MS = 20 * 60_000;

export interface ProactiveInput {
    now: Date;
    /** Seconds since the last keyboard / mouse input anywhere on the computer */
    idleSec: number;
    enabled: boolean;
    countToday: number;
    /** A reply is being written or spoken */
    busy: boolean;
    lastChatAt: Date | null;
}

export interface ProactiveDecision {
    reason: ProactiveReason;
    awayMs?: number;
}

export class ProactiveScheduler {
    private startupDone = false;
    private lastInputAt: number | null = null;
    private lateNightDay: string | null = null;
    private lastFiredAt = -Infinity;

    private allowed(i: ProactiveInput): boolean {
        return i.enabled && !i.busy && i.countToday < MAX_PER_DAY && i.now.getTime() - this.lastFiredAt >= MIN_SPACING_MS;
    }

    private fire(i: ProactiveInput, d: ProactiveDecision): ProactiveDecision {
        this.lastFiredAt = i.now.getTime();
        return d;
    }

    /** Called once when the pet has loaded */
    startup(i: ProactiveInput): ProactiveDecision | null {
        if (this.startupDone) return null;
        this.startupDone = true;
        this.lastInputAt = i.now.getTime() - i.idleSec * 1000;
        return this.allowed(i) ? this.fire(i, { reason: "startup" }) : null;
    }

    /** Called every 30 seconds or so */
    tick(i: ProactiveInput): ProactiveDecision | null {
        const now = i.now.getTime();
        const inputAt = now - i.idleSec * 1000;
        const prev = this.lastInputAt;
        this.lastInputAt = inputAt;
        const active = i.idleSec < ACTIVE_IDLE_SEC;

        // Back after a long break (also covers the computer sleeping, when no ticks ran)
        if (active && prev !== null && inputAt - prev >= AWAY_MS) {
            if (this.allowed(i)) return this.fire(i, { reason: "return", awayMs: inputAt - prev });
            return null;
        }

        // Still up after 1 AM: once per night, when nothing was said for a while
        const hour = i.now.getHours();
        const day = dayKey(i.now);
        if (hour >= 1 && hour < 4 && active && this.lateNightDay !== day) {
            const quiet = !i.lastChatAt || now - i.lastChatAt.getTime() >= LATE_QUIET_MS;
            if (quiet && this.allowed(i)) {
                this.lateNightDay = day;
                return this.fire(i, { reason: "late_night" });
            }
        }
        return null;
    }
}
