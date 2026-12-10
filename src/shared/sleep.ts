// Her asleep in her bed turns over now and then: on her back, on her right side, on her left. When, and onto
// what, is planned when she falls asleep (study/bed.ts poses her for each and blends between them).

const ease = (t: number): number => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));

/** How she lies: on her back, or on her right or left side */
export type Posture = "back" | "right" | "left";
/** Her turn round the length of her body for each (a little short of a quarter turn: she leans forward a bit) */
export const ROLL: Record<Posture, number> = { back: 0, right: 0.46 * Math.PI, left: -0.46 * Math.PI };
/** Seconds a turn from her back onto a side, or back, takes */
export const TURN_SECONDS = 2.8;

export interface Turn {
    /** Seconds into her sleep */
    at: number;
    to: Posture;
}
/**
 * When she turns over while asleep and onto what: first, after half a minute to a minute, onto her side (the one
 * that faces you, if `toward` says), then every one to four minutes onto her back or a side. From one side to the
 * other she rolls over her back. Turns end before `length`.
 */
export function sleepTurns(length: number, toward: Posture | null, random: () => number = Math.random): Turn[] {
    const other = (p: Posture): Posture => (p === "right" ? "left" : "right");
    const facing: Posture = toward && toward !== "back" ? toward : random() < 0.5 ? "right" : "left";
    const turns: Turn[] = [];
    let now: Posture = "back";
    let at = 25 + random() * 35;
    while (at + 2 * TURN_SECONDS < length) {
        let to: Posture;
        if (!turns.length) to = facing;
        else if (now === "back") to = random() < 0.6 ? facing : other(facing);
        else to = random() < 0.45 ? "back" : other(now);
        if (now !== "back" && to !== "back") {
            turns.push({ at, to: "back" });
            at += TURN_SECONDS;
        }
        turns.push({ at, to });
        now = to;
        at += TURN_SECONDS + 60 + random() * 180;
    }
    return turns;
}
/** Where she is in her turns at `t`: the posture she turns from, to, and how far (0..1, eased) */
export function turning(turns: readonly Turn[], t: number): { from: Posture; to: Posture; k: number } {
    let from: Posture = "back";
    let to: Posture = "back";
    let k = 1;
    for (const turn of turns) {
        if (t < turn.at) break;
        from = to;
        to = turn.to;
        k = ease((t - turn.at) / TURN_SECONDS);
    }
    return { from, to, k };
}
