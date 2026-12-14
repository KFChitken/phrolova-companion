// What she does at the balustrade of her roof terrace, on her feet (stand.ts): leaning on its top looking out
// to sea (two ways: just looking, and bent low studying something far off), her chin in her hand, pointing something
// out to you across the bay, her eyes closed in the wind, her head back under the stars. Everyday movements, all of
// them written here, like the washroom's (wash.ts).
//
// Places are in the spot's space (her space where she was put: the floor at y = 0, she faces -Z out over the
// balustrade, her left is +X; MMD units).
import { Vector3 } from "@babylonjs/core/Maths/math.vector";

import type { RailActivity } from "../../../shared/study";
import { type Curl, type HandPose, SHAPE } from "./desk";
import { clamp, lerp, NECK_LIFT, seg, span, type StandActivity, type StandKit, type StandPose, V } from "./stand";

export interface RailSight {
    name: string;
    /** Where it is (spot space) */
    at: Vector3;
}

/**
 * The two ways she leans on the balustrade to look out: `easy`, just looking; `intent`, bent low over its coping,
 * studying something far off (see INTENT)
 */
export type GazeForm = "easy" | "intent";

export interface RailPlaces {
    /** The top of the balustrade straight in front of her (the middle of its coping), spot space */
    top: Vector3;
    /** How deep its coping is, front to back (MMD units) */
    depth: number;
    /** What can be seen from here (the lighthouse, the bell tower, the sea …) */
    sights: RailSight[];
    /** What she points at the next time she points (set before it starts); null = whatever she picks */
    target: RailSight | null;
    /**
     * The way she leans looking out, when it is to be one way only (a picture, a test); null = she goes from one to
     * the other on her own
     */
    gazing: GazeForm | null;
}

/**
 * How far she bends at her waist to lean on the balustrade (radians), at most, the way she usually leans on it
 * (`easy` when she looks out). Its coping is at a person's elbow height, but her upper arms are short for her
 * height: her forearms would lie on it only with her bent nearly double, and bent that far she has to throw her head
 * back by as much to look out, which reads as a long thin neck. So she leans this far and no further, and where her
 * elbows do not reach, her hands lie on the coping (forearmOn).
 */
const DEEPEST = 0.6;
/** How much of that bend her upper back adds: she hinges low, her chest stays up */
const UPPER_BACK = 0.12;
/** Her head lifted against her bend, this much of it: level and a little over, her face to the horizon */
const HEAD_UP = 1.08;
/** Her shoulders pushed up by her weight on her arms (radians at the shoulder joint): they sit closer to her ears */
const SHRUG = 0.18;
/** Her arm reaching for the coping, her elbow still bent: this much of its length */
const BENT = 0.9;
/**
 * Looking out, she has a second way of leaning on it: bent low over its coping, studying something far off. (It is
 * how she always leaned on it at first. Her neck shows long this way, see DEEPEST, and it reads as peering into the
 * distance: both ways are hers now, and she goes from one to the other on her own.) As far as `deepest` at her waist
 * (lower than her usual lean by `deeper` at least, whatever her arms), her upper back rounded into it (`upperBack` of
 * that bend more), her shoulders loose, her head thrown back by `headUp` of her bend to see out over the coping, less
 * of that in her neck (`neck`) than in her head.
 */
const INTENT = { deepest: 0.73, deeper: 0.08, upperBack: 0.3, headUp: 1.15, neck: 0.4 };
/** How long she keeps to one way of looking out before she changes to the other: [least, most], seconds */
const KEEPS: Record<GazeForm, [number, number]> = { easy: [18, 38], intent: [14, 28] };
/** How quickly she goes from one way to the other (1/s; all but done in 6 / this seconds): on her own, and coming up for you */
const SHIFTS = { own: 1.3, yours: 2.4 };
/**
 * Talked with while she is bent low, she comes up from it, and stays up this long after the last word (seconds: as
 * long as the room keeps the view on her face). A look your way alone does not bring her up: her head turns.
 */
const STAYS_UP = 25;

/** Her hand pointing: thumb tucked, index straight, the rest curled */
const POINTING: Curl = [0.55, 0.03, 0.86, 0.9, 0.92];
/** Her fingers hanging over something, lying loose */
const LOOSE: Curl = [0.18, 0.2, 0.26, 0.3, 0.36];

export function railActivities(kit: StandKit, P: RailPlaces): Record<RailActivity, StandActivity> {
    const { s } = kit;
    // her side of the coping, and how close she stands to it (her feet a hand or two from the balusters)
    const inner = P.top.z + P.depth / 2;
    const step = V(0, 0, Math.min(0, inner + 1.6 * s));
    const capY = P.top.y;
    const seaward = V(0, kit.rest.eyes.y, -6000 * s);
    const sight = (name: string): Vector3 | null => P.sights.find((x) => x.name === name)?.at ?? null;
    /** The far things she looks at in turn while she looks out (the sea first) */
    const farOff = [sight("海") ?? seaward, ...P.sights.filter((x) => x.name !== "海" && x.name !== "小城").map((x) => x.at)];

    /** On her feet at the balustrade (no lean yet), her weight shifting */
    const atRail = (): StandPose => {
        const p = kit.base();
        p.step = step.clone();
        return p;
    };
    /**
     * Leaning on it: her upper body forward, her hips back (`k` how far, 1 = forearms on the coping); `weight` how
     * much of her weight is on her arms (1 = on her forearms: her shoulders are pushed up); `upperBack` how much of
     * the bend her upper back adds
     */
    const leanOn = (p: StandPose, k: number, amount: number, weight = 0, upperBack = UPPER_BACK): void => {
        p.lean = lerp(p.lean, amount, k);
        p.lean2 = lerp(p.lean2, amount * upperBack, k);
        p.shoulder = lerp(p.shoulder, SHRUG * weight, k);
        p.hips = Vector3.Lerp(p.hips, V(0, -0.1 * s, -1.6 * s * amount), k);
        p.sway = lerp(p.sway, 0.45, k);
    };
    /** Her side of the coping and its top, in her space */
    const capInner = (p: StandPose): number => kit.local(p, V(0, capY, inner)).z;

    /**
     * A forearm on the coping, her palm down. Where her elbow reaches it (her upper arm as long as it is), the elbow
     * lies on it: it slides along the coping to where it reaches, the forearm `dir` from there. Where it does not
     * (see DEEPEST), her hand and wrist lie on it and her elbow stays over it: the wrist as far in as her arm
     * reaches with her elbow still bent.
     */
    const forearmOn = (p: StandPose, side: "R" | "L", x: number, into: number, dir: Vector3, curl: Curl, lift = 0): HandPose => {
        const arm = kit.arm[side];
        const S0 = kit.rest.shoulder[side];
        const b = kit.bendOf(p);
        const cz = capInner(p);
        const y = capY + (0.3 + lift) * s;
        const d = dir.normalize();
        const palm = kit.flatten(V(0, -1, 0), d);
        const S = kit.shoulderAt(p, side);
        if (!arm || !S0 || !S) return kit.hand_(side, V(x, y, cz - into), d, palm, curl);
        const dx = x - S.x;
        const dy = y - S.y;
        const r = arm.a * arm.a - dx * dx - dy * dy;
        let E: Vector3;
        let W: Vector3;
        if (r > 0) {
            const z = clamp(S.z - Math.sqrt(r), cz - P.depth + 0.5 * s, cz - 0.35 * s);
            const rr = arm.a * arm.a - dx * dx - (z - S.z) ** 2;
            E = V(x, rr > 0 ? Math.max(y, S.y - Math.sqrt(rr)) : y, z);
            W = E.add(d.scale(arm.b));
        } else {
            // (the elbow's place on the coping all the same: her elbow points toward it)
            E = V(x, y, cz - into);
            const far = E.add(d.scale(arm.b));
            const within = (BENT * (arm.a + arm.b)) ** 2 - (far.x - S.x) ** 2 - (far.y - S.y) ** 2;
            // no further in than a forearm lying on it would have it, and her palm on the coping, not short of it
            W = V(far.x, far.y, within > 0 ? clamp(S.z - Math.sqrt(within), far.z, cz - 0.9 * s) : cz - 0.9 * s);
        }
        const pole = kit.unposed(E, b, side).subtract(S0);
        return kit.hand_(side, W, d, palm, curl, pole);
    };
    /**
     * How far she leans to rest her forearms on the coping (her proportions and the coping's height), no further
     * than `deepest`: tried every `by`, leaning as leanOn has her with this `weight` and `upperBack`
     */
    const leanFor = (deepest: number, by: number, weight: number, upperBack: number): number => {
        const arm = kit.arm.R;
        const S0 = kit.rest.shoulder.R;
        if (!arm || !S0) return -0.32;
        let best = -0.32;
        let bestErr = Infinity;
        for (let a = -0.05; a >= -deepest - 1e-6; a -= by) {
            const p = atRail();
            leanOn(p, 1, a, weight, upperBack);
            const S = kit.shoulderAt(p, "R")!;
            const cz = capInner(p);
            const want = cz - 0.14 * P.depth;
            const dy = capY + 0.3 * s - S.y;
            const dz = want - S.z;
            const err = Math.abs(Math.hypot(dy, dz, 0.4 * s) - arm.a);
            if (err < bestErr) {
                bestErr = err;
                best = a;
            }
        }
        return best;
    };
    /** Found once: the way she usually leans on it, and bent low over it */
    const restLean = leanFor(DEEPEST, 0.025, 1, UPPER_BACK);
    const lowLean = Math.min(leanFor(INTENT.deepest, 0.02, 0, INTENT.upperBack), restLean - INTENT.deeper);
    const forearms = (p: StandPose, k: number): void => {
        kit.place(p, "R", forearmOn(p, "R", -2.1 * s, 1.2 * s, V(0.55, -0.04, -0.83), LOOSE, 0.25), k);
        kit.place(p, "L", forearmOn(p, "L", 2.1 * s, 1.2 * s, V(-0.55, -0.04, -0.83), LOOSE), k);
    };
    /** Her hands on the coping (standing straighter), palms down, a shoulder's width apart */
    const handsOn = (p: StandPose, side: "R" | "L", k: number, spread = 1, into = 1.4): void => {
        const sign = side === "R" ? -1 : 1;
        const cz = capInner(p);
        const along = V(sign * -0.08, -0.12, -0.99).normalize();
        const palm = kit.flatten(V(0, -1, 0), along);
        const contact = V(sign * 2.5 * s * spread, capY + 0.1 * s, cz - into * s);
        kit.place(p, side, kit.hand_(side, kit.wristAt(side, contact, along, palm), along, palm, SHAPE.relaxed, V(sign, -0.3, 0.6)), k);
    };
    /** Her head lifted against her bend (StandPose.lift), so her face looks out and not down at the coping */
    const level = (p: StandPose): number => -(p.lean + p.lean2) * HEAD_UP;
    /**
     * Looking out: the sea straight ahead, now and then one of the far things, slowly; `intent` how much of her way
     * of holding her head when she is bent low (INTENT)
     */
    const lookOut = (p: StandPose, t: number, k: number, seed: number, intent = 0): void => {
        const n = farOff.length;
        const slot = Math.floor((t + seed * 7) / 11);
        // one look in four at something else (all of it lies to her right, along the bay): half turned toward it, her
        // eyes doing the rest, so from beside her (on her left) you do not see only the back of her head
        const i = n > 1 && slot % 4 === 3 ? 1 + ((slot + seed) % (n - 1)) : 0;
        const next = n > 1 && (slot + 1) % 4 === 3 ? 1 + ((slot + 1 + seed) % (n - 1)) : 0;
        const toward = (x: Vector3 | undefined, j: number): Vector3 => (j === 0 || !x ? seaward : Vector3.Lerp(seaward, x.normalizeToNew().scale(seaward.length()), 0.6));
        const blend = seg((t + seed * 7) % 11, 9.2, 11);
        const at = Vector3.Lerp(toward(farOff[i], i), toward(farOff[next], next), blend);
        const lift = level(p) * lerp(1, INTENT.headUp / HEAD_UP, intent);
        p.lift = lerp(p.lift, lift, k);
        kit.lookAt(p, kit.local(p, at), k, V(0.02 * Math.sin(t * 0.21), 0.04 * Math.sin(t * 0.13 + seed), 0.03 * Math.sin(t * 0.17)));
        // (bent low, less of that lift is in her neck: the difference goes from her neck to her head)
        const toHead = (NECK_LIFT - INTENT.neck) * lift * intent * k;
        p.neck = p.neck.add(V(-toHead, 0, 0));
        p.head = p.head.add(V(toHead, 0, 0));
    };
    let runs = 0;
    let lastT = Infinity;
    /** A new run of an activity (a different seed for where she looks) */
    const seedOf = (t: number): number => {
        if (t < lastT) runs++;
        lastT = t;
        return runs;
    };

    // ---------- her forearms on the coping, looking out ----------
    /** Which way she looks out `t` into a run: 0 easy, 1 intent. Each kept a while, a different while each time */
    const formAt = (t: number, seed: number): number => {
        let form = (seed + 1) % 2;
        let until = 0;
        for (let i = 0; i < 64; i++) {
            const [least, most] = KEEPS[form ? "intent" : "easy"];
            until += lerp(least, most, Math.abs(Math.sin(seed * 12.9898 + i * 78.233) * 43758.5453) % 1);
            if (t < until) break;
            form = 1 - form;
        }
        return form;
    };
    // how much of the intent way she has now (0 = easy … 1), how fast that is changing, and the run and time it is of
    let form = 0;
    let formSpeed = 0;
    let formRun = -1;
    let formT = 0;
    /** When you and she last talked (the run's time) */
    let withYou = -Infinity;
    const gaze = (t: number, T: number): StandPose => {
        const seed = seedOf(t);
        const own = P.gazing ? Number(P.gazing === "intent") : formAt(t, seed);
        if (seed !== formRun) {
            // a new run: she leans in the way she starts with
            formRun = seed;
            form = own;
            formSpeed = 0;
            formT = t;
            withYou = -Infinity;
        }
        // talked with while she is bent low, she comes up (and her head, turning to you, stays level: stand.ts)
        if (kit.talking()) withYou = t;
        const up = t - withYou < STAYS_UP;
        const want = up ? 0 : own;
        // toward it as a weight on a spring that does not swing past: no jolt where she changes her mind half way
        const w = up ? SHIFTS.yours : SHIFTS.own;
        const dt = Math.max(0, t - formT);
        formT = t;
        const off = form - want;
        const c = formSpeed + w * off;
        const fall = Math.exp(-w * dt);
        form = want + (off + c * dt) * fall;
        formSpeed = (formSpeed - w * c * dt) * fall;
        const intent = clamp(form, 0, 1);

        const p = atRail();
        const k = span(t, 0, 1.8, T - 1.6, T);
        leanOn(p, k, lerp(restLean, lowLean, intent), 1 - intent, lerp(UPPER_BACK, INTENT.upperBack, intent));
        // a deep breath now and then
        const breath = Math.max(0, Math.sin((t + seed) * 0.35)) ** 8;
        p.lean2 += 0.03 * breath;
        forearms(p, k);
        lookOut(p, t, 1, seed, intent);
        return p;
    };

    // ---------- her chin in her hand ----------
    const lean = (t: number, T: number): StandPose => {
        const seed = seedOf(t);
        const p = atRail();
        const k = span(t, 0, 2, T - 2, T);
        leanOn(p, k, restLean - 0.04, 1);
        lookOut(p, t * 0.6, 0.9, seed);
        p.head = p.head.add(V(0, 0, 0.12 * k));
        const b = kit.bendOf(p);
        const chin = kit.posed(kit.rest.chin, b, true);
        // her right hand under her chin, the elbow on the coping; her left forearm lying on it
        const L = kit.handLength("R");
        const along = V(0.25, 0.9, 0.15).normalize();
        const palm = kit.flatten(V(0.5, 0.1, -0.85), along);
        const under = chin.add(V(-0.1 * s, -0.12 * s, -0.15 * s));
        const wrist = under.subtract(along.scale(0.55 * L)).subtract(palm.scale(0.1 * L));
        const arm = kit.arm.R;
        const S0 = kit.rest.shoulder.R;
        const pole = arm && S0 ? kit.unposed(V(-1.6 * s, capY, capInner(p) - 1.2 * s), b, "R").subtract(S0) : V(-0.6, -1, -0.4);
        kit.place(p, "R", kit.hand_("R", wrist, along, palm, SHAPE.chin, pole), k);
        kit.place(p, "L", forearmOn(p, "L", 1.6 * s, 1.2 * s, V(-0.6, -0.04, -0.8), LOOSE), k);
        return p;
    };

    // ---------- pointing something out to you ----------
    let pointAt: RailSight | null = null;
    const point = (t: number, T: number): StandPose => {
        const seed = seedOf(t);
        if (t < 0.05 || !pointAt) pointAt = P.target ?? P.sights.find((x) => x.name !== "海") ?? null;
        const p = atRail();
        const rest = span(t, 0, 1.2, T - 1.4, T);
        leanOn(p, rest, restLean * 0.55, 0.5);
        const target = pointAt ? kit.local(p, pointAt.at) : kit.local(p, seaward);
        const up = span(t, 1.4, 2.6, T - 3.4, T - 2.2);
        // she turns a little toward it, and looks
        const yaw = Math.atan2(-target.x, -target.z);
        p.twist = clamp(yaw * 0.35, -0.3, 0.3) * up;
        p.lift = level(p);
        kit.lookAt(p, target, 1);
        handsOn(p, "L", rest);
        handsOn(p, "R", rest * (1 - up));
        const b = kit.bendOf(p);
        const arm = kit.arm.R;
        const S = kit.shoulderAt(p, "R");
        if (S && arm) {
            const eye = kit.posed(kit.rest.eyes, b, true);
            // along the line from her eye to it, her arm nearly straight
            const dir = target.subtract(eye).normalize();
            const reachTo = S.add(dir.scale((arm.a + arm.b) * 0.9)).add(V(0, -0.2 * s, 0));
            const palm = kit.flatten(V(0.35, -1, 0), dir);
            kit.place(p, "R", kit.hand_("R", reachTo, dir, palm, POINTING, V(-1, -0.4, 0.2)), up);
        }
        p.marks = { pointing: up > 0.6 ? target : null };
        p.sway = lerp(p.sway, 0.5, up);
        void seed;
        return p;
    };

    // ---------- eyes closed in the wind ----------
    const breeze = (t: number, T: number): StandPose => {
        seedOf(t);
        const p = atRail();
        const k = span(t, 0, 1.6, T - 1.6, T);
        leanOn(p, k, -0.05);
        handsOn(p, "R", k);
        handsOn(p, "L", k);
        kit.lookAt(p, kit.local(p, seaward), 1, V(0.14 * k, 0, 0));
        // a long slow breath in the wind
        const br = 0.5 + 0.5 * Math.sin(t * 0.7);
        p.lean2 += 0.035 * br * k;
        p.hips = p.hips.add(V(0, 0.05 * s * br * k, 0));
        p.eyes = span(t, 2, 3, T - 2.2, T - 1.4);
        p.sway = lerp(p.sway, 0.35, k);
        return p;
    };

    // ---------- her head back under the stars ----------
    const stars = (t: number, T: number): StandPose => {
        const seed = seedOf(t);
        const p = atRail();
        const k = span(t, 0, 2, T - 2, T);
        p.lean = lerp(p.lean, 0.06, k);
        p.hips = p.hips.add(V(0, 0, 0.08 * s * k));
        // her hands just over the coping's edge: she stands back a little, her head back
        handsOn(p, "R", k, 1.15, 0.4);
        handsOn(p, "L", k, 1.15, 0.4);
        const sky = V(18 * s * Math.sin(t * 0.05 + seed), 600 * s, -420 * s);
        kit.lookAt(p, kit.local(p, sky), k, V(0.28 * k, 0, 0));
        p.sway = lerp(p.sway, 0.4, k);
        return p;
    };

    return {
        gaze: { timeline: gaze, min: 8, ending: 1.6 },
        lean: { timeline: lean, min: 8, ending: 2 },
        point: { timeline: point, min: 7, ending: 3.4 },
        breeze: { timeline: breeze, min: 6, ending: 2.2 },
        stars: { timeline: stars, min: 8, ending: 2 }
    };
}
