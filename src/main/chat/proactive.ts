// When she may speak first: once at startup, when the user comes back after 30+ minutes away, and once
// after 1 AM if they are still up (unless bedtime is on: then the bedtime steps speak for her at night).
// There is no daily limit (Breeze asked for none, 2026-12-07); she never speaks twice within 20 minutes,
// never while a reply is running or you are focusing, and not at all when the user turned it off.
// When she has something from her outing to tell you and none of those lets her speak, coming back after
// 20+ minutes is enough for that alone; her outings have their own switch.
import { dayKey } from "./memory";
import type { ProactiveCue } from "./prompt";

const AWAY_MS = 30 * 60_000;
/** Back after this long, she may tell you what she saw on the web */
const SHARE_AWAY_MS = 20 * 60_000;
const ACTIVE_IDLE_SEC = 60;
const MIN_SPACING_MS = 20 * 60_000;
const LATE_QUIET_MS = 20 * 60_000;

export interface ProactiveInput {
    now: Date;
    /** Seconds since the last keyboard / mouse input anywhere on the computer */
    idleSec: number;
    enabled: boolean;
    /** A reply is being written or spoken */
    busy: boolean;
    lastChatAt: Date | null;
    /** The 1 AM line; off when bedtime is on (it does that job, better) */
    lateNight?: boolean;
    /** Focus time: she keeps quiet */
    quiet?: boolean;
    /** She has something from today's outing to tell you */
    shareReady?: boolean;
    /** A new song or video has been on for a while, and you let her bring such things up (「她能看到的」) */
    sense?: { what: string } | null;
    /**
     * You are in her home with her (its desktop in front of you, the screen not locked): time there is time with her,
     * however still you sit (reading, studying on paper, watching her), so neither it nor going out of it is coming back
     */
    withHer?: boolean;
}

/** Ticks further apart than this: the computer slept in between (or the app was stopped), so that was no time with her */
const TICK_GAP_MS = 3 * 60_000;

export type ProactiveDecision = Extract<ProactiveCue, { reason: "startup" | "return" | "late_night" | "share" | "sense" }>;

export class ProactiveScheduler {
    private startupDone = false;
    private lastInputAt: number | null = null;
    private lateNightDay: string | null = null;
    private lastFiredAt = -Infinity;
    private returned: number | null = null;
    /** When the last tick saw you in her home with her (null: it did not) */
    private withHerAt: number | null = null;

    private allowed(i: ProactiveInput): boolean {
        return i.enabled && !i.busy && !i.quiet && i.now.getTime() - this.lastFiredAt >= MIN_SPACING_MS;
    }

    /** Telling you about her outing: not limited by the 主动说话 switch, only by timing */
    private shareAllowed(i: ProactiveInput): boolean {
        return !!i.shareReady && !i.busy && !i.quiet && i.now.getTime() - this.lastFiredAt >= MIN_SPACING_MS;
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

    /**
     * You came back after 20+ minutes away (noticed by the last tick, whether she may speak or not): how long you were
     * away, once; null otherwise. Her pre-made lines greet you when her live voice didn't
     */
    takeReturn(): number | null {
        const r = this.returned;
        this.returned = null;
        return r;
    }

    /** Called every 30 seconds or so */
    tick(i: ProactiveInput): ProactiveDecision | null {
        const now = i.now.getTime();
        const inputAt = now - i.idleSec * 1000;
        const prev = this.lastInputAt;
        this.lastInputAt = inputAt;
        const active = i.idleSec < ACTIVE_IDLE_SEC;
        // in her home with her since the last tick (not just come back to it, the computer not asleep in between):
        // you were with her all along, so the time counts as yours with her, not as time away
        const stayed = !!i.withHer && this.withHerAt !== null && now - this.withHerAt < TICK_GAP_MS;
        this.withHerAt = i.withHer ? now : null;
        if (stayed) this.lastInputAt = Math.max(inputAt, now);

        // Back after a long break (also covers the computer sleeping, when no ticks ran)
        if (!stayed && active && prev !== null && inputAt - prev >= SHARE_AWAY_MS) {
            const awayMs = inputAt - prev;
            this.returned = awayMs;
            if (awayMs >= AWAY_MS && this.allowed(i)) return this.fire(i, { reason: "return", awayMs });
            if (this.shareAllowed(i)) return this.fire(i, { reason: "share", awayMs });
            if (awayMs >= AWAY_MS) return null;
        }

        // Still up after 1 AM: once per night, when nothing was said for a while
        const hour = i.now.getHours();
        const day = dayKey(i.now);
        if (i.lateNight !== false && hour >= 1 && hour < 4 && active && this.lateNightDay !== day) {
            const quiet = !i.lastChatAt || now - i.lastChatAt.getTime() >= LATE_QUIET_MS;
            if (quiet && this.allowed(i)) {
                this.lateNightDay = day;
                return this.fire(i, { reason: "late_night" });
            }
        }

        // Something new on (a song, a video) that she may remark on
        if (i.sense && active && this.allowed(i)) return this.fire(i, { reason: "sense", what: i.sense.what });
        return null;
    }
}
