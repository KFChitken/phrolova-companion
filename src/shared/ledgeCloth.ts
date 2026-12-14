// Her clothes while she sits on a window's edge, as they are drawn. The physics is left alone: nothing here goes back
// into it. Two things, both seen on 弗洛洛 on a real window (2026-12-13):
//
// - Seated and still, her long ribbon and her straps never come to rest: the ribbon is a stiff plank hinged at her
//   waist that rocks on her raised thigh and on its joints' limits (its outer edge 18–34 px to and fro, about 2.5
//   times a second), the straps tremble against each other. The same clothes hang still while she stands. Damping
//   cannot help (the ribbon's is already as high as it goes) and what a body collides with cannot be changed once the
//   physics is built. So once she has sat still for a moment, each piece is drawn where it has been on average lately,
//   and where the physics has it again as soon as anything moves (the window, her pose, your hand).
//
// - Her five straps are tied to each other all the way down, and their upper ends hang from either side of the
//   window's face. One of them may hang behind the face while its lower end is held in front of it by the others:
//   its middle is not drawn (the window is in front of it) and its end shows as a loose piece under the window's top.
//   And her ribbon may be swinging behind the face at the moment she is let go onto the edge: its end stays there,
//   cut off. So under the window's top a chain is drawn on the side of the face where it came down, all of it: a
//   strap that went over the edge behind the window is gone, a ribbon that hangs in front of it is whole.

/** x y z and a quaternion (x y z w) */
export const CLOTH_SAMPLE = 7;

/** Seated and still for this long (s), her clothes start coming to rest; that takes this long, and ends this fast */
export const REST_AFTER_SEC = 1.2;
export const REST_IN_SEC = 1.0;
export const REST_OUT_SEC = 0.15;
/** The window under her moving slower than this (her own heights a second) is a window at rest */
export const REST_PACE = 0.05;
/**
 * At rest a piece is drawn at its average of lately: two averages in a row, each over about this long (s). What rocks
 * 2.5 times a second is left with a fiftieth of its swing; what changes over seconds (her breathing, a leg that
 * swings) comes through.
 */
export const REST_TAU_SEC = 0.45;

const smooth = (t: number): number => t * t * (3 - 2 * t);

/** How far her clothes are at rest (0 = drawn where the physics has them .. 1), told every step whether she sits still */
export class RestWeight {
    private stillFor = 0;
    private k = 0;

    step(dt: number, still: boolean): number {
        if (!still) {
            this.stillFor = 0;
            this.k = Math.max(0, this.k - dt / REST_OUT_SEC);
        } else {
            this.stillFor += dt;
            if (this.stillFor >= REST_AFTER_SEC) this.k = Math.min(1, this.k + dt / REST_IN_SEC);
        }
        return smooth(this.k);
    }

    reset(): void {
        this.stillFor = 0;
        this.k = 0;
    }
}

const dot4 = (a: ArrayLike<number>, b: ArrayLike<number>): number => a[3]! * b[3]! + a[4]! * b[4]! + a[5]! * b[5]! + a[6]! * b[6]!;
const unit4 = (a: Float64Array): void => {
    const n = Math.hypot(a[3]!, a[4]!, a[5]!, a[6]!) || 1;
    for (let i = 3; i < 7; i++) a[i]! /= n;
};

/** One piece of her clothes: where it has been on average lately, in the space of the part of her it hangs from */
export class Calm {
    private readonly a = new Float64Array(CLOTH_SAMPLE);
    private readonly b = new Float64Array(CLOTH_SAMPLE);
    private live = false;

    /**
     * `at`: where the physics has it now. Written to `out`: where it is drawn, `k` of the way (0..1) from there to
     * its average. With `k` 0 the average starts over from where it is.
     */
    push(dt: number, at: ArrayLike<number>, k: number, out: Float64Array): void {
        if (!(k > 0) || !this.live) {
            for (let i = 0; i < CLOTH_SAMPLE; i++) this.a[i] = this.b[i] = out[i] = at[i]!;
            this.live = k > 0;
            return;
        }
        const f = 1 - Math.exp(-Math.max(0, dt) / REST_TAU_SEC);
        for (let i = 0; i < 3; i++) {
            this.a[i]! += (at[i]! - this.a[i]!) * f;
            this.b[i]! += (this.a[i]! - this.b[i]!) * f;
            out[i] = at[i]! + (this.b[i]! - at[i]!) * k;
        }
        // (a quaternion and its negative are the same turn: each is taken on the side of the one it is averaged with)
        let sign = dot4(this.a, at) < 0 ? -1 : 1;
        for (let i = 3; i < 7; i++) this.a[i]! += (sign * at[i]! - this.a[i]!) * f;
        unit4(this.a);
        sign = dot4(this.b, this.a) < 0 ? -1 : 1;
        for (let i = 3; i < 7; i++) this.b[i]! += (sign * this.a[i]! - this.b[i]!) * f;
        unit4(this.b);
        sign = dot4(this.b, at) < 0 ? -1 : 1;
        for (let i = 3; i < 7; i++) out[i] = sign * at[i]! + (this.b[i]! - sign * at[i]!) * k;
        unit4(out);
    }

    reset(): void {
        this.live = false;
    }
}

/**
 * Which side of the window's face a chain hangs on is settled where it passes this far under the window's line (her
 * scale units; the wall for her clothes ends a little under the line, and above this a chain may still come over the
 * window's edge). A link counts as behind the face from TUCK_BEHIND on; a chain that is on one side stays there until
 * it is SIDE_SLACK past that.
 */
export const SIDE_AT = 0.5;
export const TUCK_BEHIND = 0.1;
export const SIDE_SLACK = 0.1;
/**
 * Under there, what hangs behind the face is drawn at least TUCK_TO behind it, and what hangs in front at least
 * SHOW_TO in front of it, getting there (and back) this fast (s)
 */
export const TUCK_TO = 0.5;
export const SHOW_TO = 0.3;
export const TUCK_SEC = 0.2;

/** Not that far down yet, in front of the window's face, behind it */
export type ClothSide = 0 | -1 | 1;

/**
 * The side of the window's face a link of a chain belongs on. `above`: the link it hangs from (null: it hangs from
 * her), `y` above the window's line, `z` behind its face; `was`: its side a moment ago. Under SIDE_AT a chain is on
 * the side where it came down past that height, all the way to its end: the thin wall the physics has for the face
 * lets a link through now and then (her straps pull each other across it; her ribbon may be swinging behind it at the
 * moment the wall appears), and the chain would be drawn with a stretch missing or its end cut off.
 */
export function sideOf(above: { y: number; z: number; side: ClothSide } | null, y: number, z: number, was: ClothSide = 0): ClothSide {
    if (above && above.side !== 0) return above.side;
    if (y > -SIDE_AT) return 0;
    const at = above && above.y > -SIDE_AT ? above.z + ((z - above.z) * (above.y + SIDE_AT)) / (above.y - y) : z;
    return at > TUCK_BEHIND - was * SIDE_SLACK ? 1 : -1;
}

/** Where a link is drawn (behind the face): `t` = how far it has been taken to its side, -1 (in front) .. 1 (behind) */
export function drawnAt(z: number, t: number): number {
    if (t > 0) return z + smooth(Math.min(1, t)) * Math.max(0, TUCK_TO - z);
    if (t < 0) return z - smooth(Math.min(1, -t)) * Math.max(0, z + SHOW_TO);
    return z;
}

/** The parts of her that hair, a bow at her neck or a sleeve hang from: what hangs from there is left as it is */
const UPPER = /^(上半身[1-9１-９]|首|頭|.*肩.*|.*腕.*|.*ひじ.*|.*手首.*)$/;

/**
 * Does a piece of her clothes hang from her upper body (her chest or above, an arm)? `chain`: the names of the bone
 * it hangs from and that bone's ancestors. Only what hangs from her hips and waist lies on the window and against her
 * legs while she sits.
 */
export const hangsFromUpperBody = (chain: readonly string[]): boolean => chain.some((n) => UPPER.test(n));
