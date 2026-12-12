// What she gets up from her desk in the study for, on her feet (stand.ts) once she has walked there (walk.ts): at
// the window, her hands on the sill, looking out; at the gramophone, lifting the needle, winding it, setting the
// needle down on the record (the music goes on to its next piece then). Everyday movements, written here like the
// washroom's (wash.ts) and the terrace's (rail.ts).
//
// Places are in each spot's space (her space where she was put: the floor at y = 0, she faces -Z, her left is +X;
// MMD units).
import { Vector3 } from "@babylonjs/core/Maths/math.vector";

import type { UpActivity } from "../../../shared/study";
import { type Curl, SHAPE } from "./desk";
import { clamp, lerp, seg, span, type StandActivity, type StandKit, type StandPose, V } from "./stand";

export interface UpPlaces {
    /** At the window: the middle of the sill's front edge, and a point far out through the window */
    sill: Vector3 | null;
    outside: Vector3 | null;
    /** At the gramophone: its tone arm's head (on the record's edge), the knob of its crank, the record's middle */
    toneArm: Vector3 | null;
    crank: Vector3 | null;
    record: Vector3 | null;
    /** The top of what the gramophone stands on, at its front edge, on her left of it: her other hand rests there */
    edge: Vector3 | null;
}

/** Her hand flat on a surface, the fingers only a little bent (a loose curl would push her fingertips into it) */
const FLAT: Curl = [0.12, 0.05, 0.06, 0.08, 0.1];

/** What she does at her spots; `sound.needle` is 1 the moment the needle goes down on the record */
export function upActivities(kit: StandKit, at: { sill: UpPlaces; gramophone: UpPlaces }): Record<UpActivity, StandActivity> {
    const { s } = kit;

    // ---------- at the window: her hands on the sill, looking out ----------
    const lookout = (t: number, T: number): StandPose => {
        const P = at.sill;
        const p = kit.base();
        const sill = P.sill ?? V(0, 10 * s, -5.6 * s);
        const outside = P.outside ?? V(0, 22 * s, -400 * s);
        // a step up to it, her hands onto the sill, then off again and back at the end
        const come = span(t, 0.2, 1.6, T - 1.8, T - 0.3);
        const hands = span(t, 0.9, 2.2, T - 2.4, T - 1.0);
        // she stands close (her toes near the wall under the sill), her hands on it: a hand on each side of her,
        // fingers to the glass, palms down just in from the sill's edge
        const step = V(0, 0, Math.min(0, sill.z + 2.4 * s));
        const handOn = (q: StandPose, side: "R" | "L") => {
            const sign = side === "R" ? -1 : 1;
            const along = V(sign * 0.12, -0.02, -1).normalize();
            const palm = kit.flatten(V(0, -1, 0), along);
            const contact = kit.local(q, sill.add(V(sign * 2.0 * s, 0.1 * s, -0.3 * s)));
            return { at: kit.wristAt(side, contact, along, palm), along, palm };
        };
        // she bends from the waist as far as it takes her hands down onto it, her hips going back a little the more
        // she bends; a low sill (it is at her hips in her heels), and her knees give a little too rather than her
        // bowing her head down to it
        const bent = (lean: number, drop: number): StandPose => ({ ...p, step, lean, lean2: lean * 0.35, hips: V(0, -drop, (0.25 + 1.2 * Math.abs(lean)) * s) });
        const worst = (q: StandPose): number => Math.max(kit.reachOf("R", handOn(q, "R").at, q), kit.reachOf("L", handOn(q, "L").at, q));
        let lean = -0.14;
        while (lean > -0.42 && worst(bent(lean, 0)) > 0.96) lean -= 0.02;
        let drop = 0;
        while (drop < 1.2 * s && worst(bent(lean, drop)) > 0.96) drop += 0.05 * s;
        const full = bent(lean, drop);
        p.step = step.scale(come);
        p.lean = lerp(p.lean, full.lean, hands);
        p.lean2 = lerp(p.lean2, full.lean2, hands);
        p.hips = full.hips.scale(hands);
        p.sway = lerp(1, 0.6, hands);
        for (const side of ["R", "L"] as const) {
            const h = handOn(p, side);
            kit.place(p, side, kit.hand_(side, h.at, h.along, h.palm, FLAT, V(side === "R" ? -1 : 1, -0.6, 0.6)), hands);
        }
        // looking out: slowly from one thing out there to another, now and then a little up at the sky
        const sweep = Math.sin(t * 0.21) * 0.9 + Math.sin(t * 0.083 + 1.3) * 0.6;
        const far = outside.add(V(sweep * 120 * s, (Math.sin(t * 0.13) * 0.5 + 0.2) * 40 * s, 0));
        kit.lookAt(p, kit.local(p, far), seg(t, 0.4, 1.8), V(0, 0, 0.04 * Math.sin(t * 0.17)));
        return p;
    };

    // ---------- at the gramophone: the needle up, a few turns of the crank, the needle down ----------
    const record = (t: number, T: number): StandPose => {
        const P = at.gramophone;
        const p = kit.base();
        const arm = P.toneArm ?? V(-1.0 * s, 17 * s, -5.8 * s);
        const knob = P.crank ?? V(-3.4 * s, 16 * s, -5.9 * s);
        const disc = P.record ?? V(0, 16.9 * s, -6.4 * s);
        const ARM_UP = [1.0, 2.6, 3.4, 4.2] as const; // reach, hold, (lifted) … let go
        const WIND = [4.6, 5.4, 9.4, 10.0] as const;
        const DOWN = [10.2, 11.0, 12.0, 12.8] as const;
        const lift = span(t, ARM_UP[0], ARM_UP[1], ARM_UP[2], ARM_UP[3]);
        const wind = span(t, WIND[0], WIND[1], WIND[2], WIND[3]);
        const down = span(t, DOWN[0], DOWN[1], DOWN[2], DOWN[3]);
        const near = span(t, 0.3, 1.2, T - 1.6, T - 0.4);
        // a little closer, leaning to it
        p.step = V(0, 0, Math.min(0, arm.z + 4.4 * s) * near);
        p.lean = lerp(p.lean, -0.12, near);
        p.lean2 = lerp(p.lean2, -0.05, near);
        // her right hand: thumb and finger on the tone arm (it rises a little as she lifts it off the record, goes
        // down again at the end); then her hand on the crank's knob going round
        const along = V(-0.1, -0.35, -1).normalize();
        const pinch = (point: Vector3, k: number): void => {
            const c = kit.local(p, point);
            const palm = kit.flatten(V(0.6, -0.8, 0), along);
            // a pinch's fingertips are curled in, about 1.5 hand-lengths out from the wrist (not the 1.85 of a straight
            // hand: measured on her, it fell some 8 cm short of the arm); and they curl over to the thumb's side, so
            // with the wrist straight behind the point they met some 5 cm to her left of it, a little low and near
            const wrist = c.add(V(-0.6 * s, 0.3 * s, -0.25 * s)).subtract(along.scale(1.5 * kit.handLength("R")));
            kit.place(p, "R", kit.hand_("R", wrist, along, palm, SHAPE.pinch, V(-1, -0.6, 0.5)), k);
        };
        const raised = arm.add(V(0, 0.35 * s * seg(t, ARM_UP[1], ARM_UP[2]), 0));
        if (lift > 0) pinch(raised, lift);
        if (down > 0) pinch(arm.add(V(0, 0.35 * s * (1 - seg(t, DOWN[1] + 0.2, DOWN[2])), 0)), down);
        if (wind > 0) {
            // round the crank's axle (it runs across, her left to right), three turns
            const turns = clamp((t - WIND[1]) / (WIND[2] - WIND[1]), 0, 1) * 3 * 2 * Math.PI;
            const axle = knob.add(V(0, 0, 0.9 * s));
            const round = axle.add(V(0, Math.sin(turns) * 0.9 * s, -Math.cos(turns) * 0.9 * s));
            const c = kit.local(p, round);
            const a2 = V(0.3, -0.3, -1).normalize();
            const palm = kit.flatten(V(1, -0.2, 0), a2);
            kit.place(p, "R", kit.hand_("R", kit.wristAt("R", c, a2, palm), a2, palm, SHAPE.fist, V(-1, -0.8, 0.3)), wind);
        }
        // her other hand on the cabinet's edge beside it while she leans in: palm down on its top, a little in from the
        // edge (the room's mark; without one, about where it would be)
        const rest = span(t, 1.4, 2.4, T - 2.4, T - 1.2);
        const edge = kit.local(p, (P.edge ?? V(arm.x + 4.2 * s, Math.min(disc.y, arm.y) - 2.0 * s, arm.z + 3.0 * s)).add(V(0, 0.1 * s, -0.5 * s)));
        const aL = V(0.2, -0.02, -1).normalize();
        kit.place(p, "L", kit.hand_("L", kit.wristAt("L", edge, aL, kit.flatten(V(0, -1, 0), aL)), aL, kit.flatten(V(0, -1, 0), aL), FLAT, V(1, -0.6, 0.6)), rest);
        // she watches her hands, then the record turning, listening (head a little on one side)
        const watch = wind > 0.3 ? knob : disc;
        kit.lookAt(p, kit.local(p, watch), near, V(0, 0, 0.08 * seg(t, DOWN[3], DOWN[3] + 1.2)));
        p.sound["needle"] = t >= DOWN[2] - 0.1 && t < DOWN[2] + 0.4 ? 1 : 0;
        return p;
    };

    // ---------- her violin: played with her own motion files (main.ts); here only standing, if she has none ----------
    const violin = (t: number, T: number): StandPose => {
        const p = kit.base();
        p.sway = lerp(1, 0.5, span(t, 0, 1, T - 1, T));
        return p;
    };

    return {
        lookout: { timeline: lookout, min: 8, ending: 2.4 },
        record: { timeline: record, min: 13.5, ending: 1.6 },
        violin: { timeline: violin, min: 6, ending: 4 }
    };
}
