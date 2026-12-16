// When she says something about sitting on a window's edge (her pre-made lines of the 「坐在窗口上」 kind): she has
// just sat down there, she sits some other way, the window was flung, it is being carried somewhere with her on it,
// she was picked up and put back. On her lycoris wand besides: she calls it up, she is happy and sits her happy way,
// she sends it away by herself, you had her come down. Most of the time she says nothing: each has a share, and gaps
// keep her from going on about it. Plain rules with no timers of their own; the main process asks (main/ledge.ts) and
// has the line said.
import type { PerchZone } from "./presets.ts";

/** How often she says something when it happens (the rest of the time: nothing) */
export const PERCH_SHARE: Record<PerchZone, number> = { sit: 0.4, shift: 0.25, fling: 1, ride: 0.5, back: 0.6, call: 0.5, charm: 0.5, close: 0.6, down: 0.7 };
/** Not again within this long of the last line of the same kind (ms) */
export const PERCH_GAP_MS: Record<PerchZone, number> = {
    sit: 60_000,
    shift: 60_000,
    fling: 10_000,
    ride: 30_000,
    back: 20_000,
    call: 60_000,
    // (happy on and off within a few minutes: one word about it)
    charm: 5 * 60_000,
    close: 60_000,
    down: 20_000
};
/**
 * Sitting down and sitting some other way are her own doing (on her wand: calling it up, sitting her happy way, sending
 * it away): no word about them within this long of any line about sitting here
 */
export const PERCH_OWN_GAP_MS = 60_000;
/**
 * … nor within this long of any pre-made line at all: put down on a window by hand she has just said something about
 * being up there (「在这上面，风景不一样。」), and sits down a moment later
 */
export const PERCH_OWN_QUIET_MS = 20_000;
/** A window that is carried gets no word within this long of one that was flung (that drag has had its line) */
export const PERCH_AFTER_FLING_MS = 10_000;
/** A line she started this long ago has been said: the next one does not cut it off (ms) */
export const PERCH_LET_FINISH_MS = 3500;

export type PerchAnswer =
    /** She says a line now */
    | { say: true }
    /** Nothing; or (put back on the edge while she is still saying something) ask again in `retryIn` ms, with `again` */
    | { say: false; retryIn?: number };

/** Decides whether she says something each time one of those things happens; told when she did */
export class PerchTalk {
    private readonly last = new Map<PerchZone, number>();
    private lastAny = -Infinity;
    private readonly random: () => number;

    constructor(random: () => number = Math.random) {
        this.random = random;
    }

    /**
     * `sinceLine`: how long ago she started her last pre-made line of any kind (ms; Infinity: none yet). `again`: this
     * was asked before and put off (see `retryIn`): the share is not drawn a second time.
     */
    ask(zone: PerchZone, now: number, sinceLine: number, again = false): PerchAnswer {
        const no: PerchAnswer = { say: false };
        if (now - (this.last.get(zone) ?? -Infinity) < PERCH_GAP_MS[zone]) return no;
        const talking = sinceLine < PERCH_LET_FINISH_MS;
        switch (zone) {
            case "sit":
            case "shift":
            case "call":
            case "charm":
            case "close":
                if (now - this.lastAny < PERCH_OWN_GAP_MS || sinceLine < PERCH_OWN_QUIET_MS) return no;
                break;
            case "down":
                // an answer to you: once she has finished what she was saying, or not at all
                if (talking) return no;
                break;
            case "fling":
                // a cry: it cuts off whatever she was saying
                break;
            case "ride":
                if (talking || now - (this.last.get("fling") ?? -Infinity) < PERCH_AFTER_FLING_MS) return no;
                break;
            case "back":
                break;
        }
        if (!again && this.random() >= PERCH_SHARE[zone]) return no;
        // put back while she is still complaining about being picked up: once she has finished
        if (zone === "back" && talking) return again ? no : { say: false, retryIn: PERCH_LET_FINISH_MS - sinceLine };
        return { say: true };
    }

    /** She did say a line about it */
    said(zone: PerchZone, now: number): void {
        this.last.set(zone, now);
        this.lastAny = now;
    }
}
