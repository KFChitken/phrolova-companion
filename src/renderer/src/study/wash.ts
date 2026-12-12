// What she does in her washroom, on her feet (stand.ts): at the basin, facing its mirror — brushing her teeth,
// washing her face, tidying her hair, hand cream, a look at herself, and after a shower wiping the mist off the
// mirror (sometimes drawing on it); and the shower itself, which nobody sees except as a blur through frosted glass
// (main.ts never draws her there sharp). Everyday movements only, all of them written here.
//
// Places are in the spot's space (her space where she was put: the floor at y = 0, she faces -Z, her left is +X;
// MMD units): the basin's ones from where she stands at it, the shower's from where she stands under it.
import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";

import type { WashActivity } from "../../../shared/study";
import type { Stage } from "../stage";
import { type Curl, frameRotation, type HandPose, SHAPE } from "./desk";
import type { Prop } from "./props";
import { clamp, ease, type HandInfo, lerp, seg, span, type StandActivity, type StandKit, type StandPose, type StandPoser, V } from "./stand";

export interface WashPlaces {
    /** The middle of the bowl at its rim, where the water comes out of the tap, the top of the tap's handle on her right */
    basin: Vector3;
    spout: Vector3;
    valve: Vector3;
    /** The middle of the mirror's glass over the basin, and the way it faces (toward her) */
    mirror: Vector3 | null;
    mirrorNormal: Vector3;
    /** Half the glass's width and height */
    mirrorHalf: [number, number] | null;
    /** Her toothbrush (its middle) and how long it is; her hand cream */
    brush: Vector3 | null;
    brushLength: number;
    cream: Vector3 | null;
    /** In the shower (its own spot's space): the shower head, the mixer on the wall */
    showerHead: Vector3 | null;
    showerValve: Vector3 | null;
}

/** The sounds what she does here makes (0..1 each): the tap running, the shower running, a splash, the brush */
export const WASH_SOUNDS = ["tap", "shower", "splash", "brush"] as const;

/**
 * Her toothbrush in her right fist (her hand's rest space): the handle across her palm, its head out past her thumb
 * and index finger. Where its middle is and the way to its head (the same for placing her hand and drawing it)
 */
export function brushGrip(info: HandInfo, wrist: Vector3, length: number): { centre: Vector3; dir: Vector3; head: Vector3 } {
    const L = info.length;
    const dir = info.across.scale(0.92).add(info.along.scale(0.3)).normalize();
    const grip = wrist.add(info.along.scale(0.62 * L)).add(info.palm.scale(0.32 * L));
    const centre = grip.add(dir.scale(0.2 * length));
    return { centre, dir, head: centre.add(dir.scale(0.45 * length)) };
}

export function washActivities(kit: StandKit, P: WashPlaces): Record<WashActivity, StandActivity> {
    const { s, UP } = kit;
    const flatten = kit.flatten;
    const mirror = P.mirror ?? P.basin.add(V(0, 7 * s, -1.5 * s));
    // where her reflection's eyes are: as far behind the glass as hers are in front (what she looks at in a mirror)
    const reflectionOf = (p: StandPose): Vector3 => {
        const eye = kit.posed(kit.rest.eyes, kit.bendOf(p), true);
        const n = P.mirrorNormal;
        const d = Vector3.Dot(eye.subtract(mirror), n);
        return eye.subtract(n.scale(2 * d));
    };
    /** Facing the mirror, looking at herself in it (a little of `extra` on her head) */
    const atMirror = (p: StandPose, k: number, extra = V(0, 0, 0)): void => kit.lookAt(p, reflectionOf(p), k, extra);
    /** Bent over the basin: her upper body forward, hips back, knees a little bent */
    const overBasin = (p: StandPose, k: number, deep = 1): void => {
        p.lean = lerp(p.lean, -0.42 * deep, k);
        p.lean2 = lerp(p.lean2, -0.16 * deep, k);
        p.hips = Vector3.Lerp(p.hips, V(0, -0.25 * s * deep, 0.75 * s * deep), k);
        p.sway = lerp(p.sway, 0.2, k);
    };
    const R = (at: Vector3, along: Vector3, palm: Vector3, curl: Curl, pole?: Vector3): HandPose => kit.hand_("R", at, along, palm, curl, pole);
    const L_ = (at: Vector3, along: Vector3, palm: Vector3, curl: Curl, pole?: Vector3): HandPose => kit.hand_("L", at, along, palm, curl, pole);
    const LR = kit.handLength("R");

    // ---------- her toothbrush ----------
    const infoR = kit.hand.R;
    const brushLen = P.brushLength || 2.2 * s;
    /** Her right hand placing the brush's head at `head`, the brush pointing `dir` (handle to head), her palm toward `palm` */
    const brushHand = (head: Vector3, dir: Vector3, palm: Vector3): HandPose => {
        if (!infoR) return R(head.add(V(-1.5 * s, -0.5 * s, -1 * s)), V(0.6, 0.3, 0.6).normalize(), V(0, -0.4, 0.9).normalize(), SHAPE.fist);
        const wristRest = V(0, 0, 0);
        const g = brushGrip(infoR, wristRest, brushLen);
        const q = frameRotation(g.dir, dir.normalize(), infoR.palm, flatten(palm, dir.normalize()));
        const turn = (v: Vector3): Vector3 => v.rotateByQuaternionToRef(q, new Vector3());
        return { at: head.subtract(turn(g.head)), pole: V(-1, -0.9, 0.1), wrist: V(0, 0, 0), curl: [0.55, 0.72, 0.8, 0.85, 0.9], aim: { along: turn(infoR.along), palm: turn(infoR.palm), w: 1 } };
    };
    const brushHome = P.brush ?? P.basin.add(V(3.5 * s, 0.9 * s, -1.2 * s));
    /** Her hand over something on the counter, fingers down to it */
    const pickAt = (side: "R" | "L", at: Vector3, curl: Curl = SHAPE.pinch): HandPose => {
        const along = V(side === "R" ? 0.1 : -0.1, -0.55, -0.83).normalize();
        const palm = flatten(V(side === "R" ? 0.6 : -0.6, -0.6, 0.2), along);
        return kit.hand_(side, kit.wristForTip(side, at, along).add(V(0, 0.15 * s, 0)), along, palm, curl);
    };
    /** Her hands' resting place on the counter's front edge (leaning a little on it) */
    const onEdge = (side: "R" | "L"): HandPose => {
        const sign = side === "R" ? -1 : 1;
        const edge = V(P.basin.x + sign * 3.4 * s, P.basin.y - 1.4 * s, P.basin.z + 2.6 * s);
        const along = V(sign * 0.15, -0.2, -0.97).normalize();
        const palm = V(0, -1, 0.1).normalize();
        return kit.hand_(side, kit.wristAt(side, edge, along, flatten(palm, along)), along, flatten(palm, along), SHAPE.relaxed, V(sign, -0.4, 0.8));
    };

    const brush = (t: number, T: number): StandPose => {
        const p = kit.base();
        const take = span(t, 0, 1.2, T - 3.2, T - 2.2);
        const up = span(t, 1.4, 2.6, T - 6.5, T - 5.3);
        const bend = span(t, T - 6.3, T - 5.3, T - 1.4, T - 0.2);
        const hold = t > 1.1 && t < T - 2.4;
        p.hold = hold ? { brush: 1 } : {};
        atMirror(p, 1 - bend * 0.8, V(-0.06, 0, 0));
        const b = kit.bendOf(p);
        const mouth = kit.posed(kit.rest.mouth, b, true);
        // where she scrubs: the front, her right side, her left side, in turns (about six seconds each)
        const ph = Math.max(0, t - 2.6);
        const area = Math.floor(ph / 6) % 3;
        const sw = Math.sin(ph * 2 * Math.PI * 3.2);
        const sideX = area === 1 ? -0.45 * s : area === 2 ? 0.4 * s : 0;
        const head = mouth.add(V(sideX + 0.18 * s * sw, -0.05 * s, -0.12 * s));
        const dir = area === 1 ? V(0.95, 0.05, 0.3) : area === 2 ? V(0.55, 0.0, 0.83) : V(0.75, 0.05, 0.65);
        const brushing = brushHand(head, dir, V(-0.3, -0.5, 0.8));
        kit.place(p, "R", pickAt("R", brushHome, take > 0.8 ? [0.5, 0.65, 0.75, 0.8, 0.85] : SHAPE.pinch), take);
        kit.place(p, "R", brushing, up);
        // her left hand on the counter's edge only once she leans over it (standing up, it is below her reach)
        kit.place(p, "L", onEdge("L"), bend * (1 - span(t, T - 4.8, T - 4.1, T - 2.6, T - 1.9)) * 0.9);
        p.head = p.head.add(V(-0.05 * up, 0, 0.04 * Math.sin(ph * 0.5) * up));
        p.sound = { brush: up > 0.9 ? 0.6 + 0.4 * Math.abs(sw) : 0 };
        // at the end: bent over the bowl, a rinse from her cupped hand
        if (bend > 0) {
            overBasin(p, bend, 0.8);
            const cup = span(t, T - 4.8, T - 4.1, T - 2.6, T - 1.9);
            const bb = kit.bendOf(p);
            const m2 = kit.posed(kit.rest.mouth, bb, true);
            const under = P.spout.add(V(0, -0.6 * s, 0.25 * s));
            const lift = seg(t, T - 3.9, T - 3.3) * (1 - seg(t, T - 2.8, T - 2.3));
            const at = Vector3.Lerp(under, m2.add(V(0, -0.3 * s, -0.35 * s)), lift);
            const along = V(0.25, 0.2, -0.95).normalize();
            kit.place(p, "L", L_(kit.wristAt("L", at, along, V(-0.2, 1, 0.1).normalize()), along, V(-0.2, 1, 0.1).normalize(), [0.2, 0.25, 0.3, 0.35, 0.4]), cup);
            p.sound = { ...p.sound, tap: span(t, T - 5, T - 4.6, T - 1.8, T - 1.4) };
        }
        return p;
    };

    // ---------- washing her face ----------
    /** Her right hand on the tap's cross handle, turning it by `turn` (radians round the way her hand points) */
    const valveHand = (k: number, turn: number): HandPose => {
        const along = V(0.15, -0.5, -0.85).normalize();
        const palm = flatten(V(0.7, -0.6, 0.1), along).rotateByQuaternionToRef(Quaternion.RotationAxis(along, turn), new Vector3());
        const at = kit.wristForTip("R", P.valve.add(V(0, 0.25 * s, 0.1 * s)), along).add(V(0, 0.4 * s * (1 - k), 0));
        return R(at, along, palm, [0.45, 0.5, 0.55, 0.6, 0.6], V(-1, -0.4, 0.5));
    };
    /** Both hands cupped together under the tap / at her face */
    const cupped = (p: StandPose, at: Vector3, k: number): void => {
        for (const side of ["R", "L"] as const) {
            const sign = side === "R" ? -1 : 1;
            const along = V(-sign * 0.35, 0.15, -0.92).normalize();
            const palm = flatten(V(-sign * 0.45, 0.9, 0.1), along);
            kit.place(p, side, kit.hand_(side, kit.wristAt(side, at.add(V(sign * 0.35 * s, 0, 0)), along, palm), along, palm, [0.25, 0.18, 0.2, 0.22, 0.26], V(sign, -1, 0.2)), k);
        }
    };
    /** Her palms on her face, rubbing up and down (u 0..1) */
    const onFace = (p: StandPose, k: number, u: number): void => {
        const b = kit.bendOf(p);
        const eyes = kit.posed(kit.rest.eyes, b, true);
        const chin = kit.posed(kit.rest.chin, b, true);
        for (const side of ["R", "L"] as const) {
            const sign = side === "R" ? -1 : 1;
            const cheek = Vector3.Lerp(chin, eyes, 0.35 + 0.5 * u).add(V(sign * 0.55 * s, 0, -0.55 * s));
            const along = V(-sign * 0.15, 0.95, -0.15).normalize();
            const palm = flatten(V(-sign * 0.85, 0, 0.45), along);
            kit.place(p, side, kit.hand_(side, kit.wristAt(side, cheek, along, palm), along, palm, SHAPE.flat, V(sign, -1, 0.5)), k);
        }
    };
    const wash = (t: number, T: number): StandPose => {
        const p = kit.base();
        const tapOn = span(t, 0.2, 1.2, 1.8, 2.6);
        const tapOff = span(t, T - 5.6, T - 4.8, T - 4.0, T - 3.4);
        const bend = span(t, 2.2, 3.4, T - 4.2, T - 2.8);
        const water = span(t, 1.2, 1.4, T - 4.6, T - 4.4);
        overBasin(p, bend);
        // cupping water up to her face again and again (3.6 s each), then rubbing it over her face
        const ph = Math.max(0, t - 3.4);
        const n = ph % 3.6;
        const rounds = t > 3.4 && t < T - 5.6;
        const scoop = rounds ? 1 - seg(n, 0.9, 1.5) : 0;
        const face = rounds ? seg(n, 1.0, 1.5) * (1 - seg(n, 3.2, 3.6)) : 0;
        const under = P.spout.add(V(0, -0.75 * s, 0.35 * s));
        cupped(p, under, Math.max(scoop, 0) * bend);
        onFace(p, face * bend, 0.5 + 0.5 * Math.sin(n * 2.6));
        kit.place(p, "R", valveHand(tapOn, tapOn * 0.6), tapOn);
        kit.place(p, "R", valveHand(tapOff, (1 - tapOff) * 0.6), tapOff);
        // eyes shut while the water is on her face; straight up after, a wipe down her face, a look at herself
        p.eyes = Math.max(face, bend * 0.6, span(t, T - 3, T - 2.6, T - 1.4, T - 0.8));
        const wipe = span(t, T - 3.2, T - 2.7, T - 1.5, T - 1);
        onFace(p, wipe, 1 - seg(t, T - 2.7, T - 1.6));
        atMirror(p, 1 - bend, V(0, 0, 0));
        p.head = p.head.add(V(-0.35 * bend, 0, 0));
        p.sound = { tap: water, splash: rounds && n > 1.0 && n < 1.25 ? 1 : 0 };
        return p;
    };

    // ---------- tidying her hair at the mirror ----------
    const tidy = (t: number, T: number): StandPose => {
        const p = kit.base();
        const k = span(t, 0, 1.5, T - 1.5, T);
        p.lean = lerp(p.lean, -0.08, k);
        atMirror(p, 1, V(0.02, 0.12 * k, -0.07 * k));
        const b = kit.bendOf(p);
        const brow = kit.posed(kit.rest.eyes, b, true);
        const ph = Math.max(0, t - 1.5);
        // her fringe over her right eye stroked into place, out toward her temple, three times; then a tuck
        const stroke = ph < 7.5 ? (1 - Math.cos(((ph % 2.5) / 2.5) * 2 * Math.PI)) / 2 : 0;
        const tuck = seg(ph, 7.5, 9) * (1 - seg(t, T - 3, T - 1.5));
        const sweep = Vector3.Lerp(V(-0.2 * s, 1.3 * s, -0.6 * s), V(-1.0 * s, 0.55 * s, -0.4 * s), stroke);
        const tips = brow.add(Vector3.Lerp(sweep, V(-1.25 * s, 0.45 * s, 0.1 * s), tuck));
        const along = V(0.35, 0.85, 0.2).normalize();
        const palm = flatten(V(0.75, -0.1, 0.65), along);
        kit.place(p, "R", R(tips.subtract(along.scale(1.2 * LR)), along, palm, [0.3, 0.22, 0.28, 0.4, 0.5], V(-1, -0.6, 0.3)), k);
        // her left hand smoothing the hair on the left side of her head, once she is done with her fringe: palm flat on
        // it at her temple, back over her ear and down behind it to her nape, fingers pointing back the way it goes (as
        // a hand goes over the side and back of one's head: elbow out to the side and forward, the wrist nearly
        // straight); then off her hair and back up to her temple for the next stroke
        const sm = span(t, 4, 5, T - 3.5, T - 2.5);
        const c = Math.max(0, t - 5) % 3;
        const stroking = c < 2.2;
        const u = stroking ? ease(c / 2.2) : 1 - ease((c - 2.2) / 0.8);
        const head = kit.posed(kit.rest.head, b, true);
        const temple = head.add(V(1.15 * s, 1.75 * s, -0.25 * s));
        const ear = head.add(V(1.3 * s, 0.7 * s, 0.45 * s));
        const nape = head.add(V(1.0 * s, -0.55 * s, 1.05 * s));
        const hair = temple
            .scale((1 - u) ** 2)
            .add(ear.scale(2 * u * (1 - u)))
            .add(nape.scale(u * u))
            // on the way back up, off her hair
            .add(V(stroking ? 0 : 0.6 * s * Math.sin(Math.PI * u), 0, 0));
        const lAlong = Vector3.Lerp(V(-0.2, 0.15, 1), V(-0.25, -0.6, 0.75), u).normalize();
        const lPalm = flatten(V(-1, 0, 0.15), lAlong);
        kit.place(p, "L", L_(kit.wristAt("L", hair, lAlong, lPalm), lAlong, lPalm, [0.15, 0.12, 0.15, 0.2, 0.26], V(1, -0.1, -0.6)), sm);
        return p;
    };

    // ---------- hand cream ----------
    const cream = (t: number, T: number): StandPose => {
        const p = kit.base();
        const jar = P.cream ?? P.basin.add(V(-3.8 * s, -1.0 * s, -1.2 * s));
        const dab = span(t, 0, 1.0, 1.8, 2.6);
        const rub = span(t, 2.4, 3.2, T - 1.6, T - 0.4);
        // her index finger to the jar
        const along = V(-0.1, -0.6, -0.8).normalize();
        kit.place(p, "R", R(kit.wristForTip("R", jar.add(V(0, 0.15 * s, 0)), along), along, flatten(V(0.5, -0.8, 0.2), along), [0.5, 0.05, 0.7, 0.8, 0.85]), dab);
        // her hands together in front of her, rubbing: palms, then the back of one hand and the other
        const ph = Math.max(0, t - 3.2);
        const which = Math.floor(ph / 3) % 3;
        const w = Math.sin(ph * 2 * Math.PI * 1.4);
        const b = kit.bendOf(p);
        const at = kit.posed(kit.rest.chest, b).add(V(0, -2.2 * s, -2.2 * s));
        for (const side of ["R", "L"] as const) {
            const sign = side === "R" ? -1 : 1;
            const top = (which === 1 && side === "R") || (which === 2 && side === "L");
            const a = V(-sign * 0.75, 0.15, -0.65).normalize();
            const palm = which === 0 ? flatten(V(-sign, 0, 0), a) : top ? V(0, -1, 0) : V(0, 1, 0);
            const off = V(sign * (which === 0 ? 0.28 : 0.1) * s + (side === "R" ? 1 : -1) * 0.12 * s * w * (top || which === 0 ? 1 : 0), top ? 0.3 * s : 0, 0.1 * s * w);
            kit.place(p, side, kit.hand_(side, kit.wristAt(side, at.add(off), a, flatten(palm, a)), a, flatten(palm, a), [0.15, 0.1, 0.12, 0.15, 0.2], V(sign, -1, 0.4)), rub);
        }
        const look = kit.lookToward(at);
        p.neck = p.neck.add(V(clamp(look.pitch, -0.7, 0) * 0.35 * rub, 0, 0));
        p.head = p.head.add(V(clamp(look.pitch, -0.7, 0) * 0.45 * rub, 0, 0.05 * rub));
        atMirror(p, 1 - rub);
        return p;
    };

    // ---------- a look at herself ----------
    const mirrorLook = (t: number, T: number): StandPose => {
        const p = kit.base();
        const k = span(t, 0, 1.4, T - 1.4, T);
        p.lean = lerp(p.lean, -0.12, k);
        p.lean2 = lerp(p.lean2, -0.05, k);
        const yaw = 0.18 * Math.sin(t * 0.7) * k;
        atMirror(p, 1, V(0.03, yaw, -0.08 * Math.sin(t * 0.45) * k));
        // a fingertip under her right eye, a moment
        const touch = span(t, 2.5, 3.5, Math.min(T - 1.6, 6), Math.min(T - 0.8, 7));
        const b = kit.bendOf(p);
        const eye = kit.posed(kit.rest.eyes, b, true).add(V(-0.45 * s, -0.35 * s, -0.5 * s));
        const along = V(0.3, 0.75, -0.6).normalize();
        kit.place(p, "R", R(kit.wristForTip("R", eye, along), along, flatten(V(0.8, -0.2, 0.55), along), [0.4, 0.15, 0.6, 0.7, 0.8], V(-1, -0.8, 0.3)), touch);
        return p;
    };

    // ---------- the mirror misted over (after her shower): a patch wiped clear, and sometimes a drawing ----------
    /** A point on the glass: `u` across (her left +), `v` up, from its middle (MMD units) */
    const onGlass = (u: number, v: number): Vector3 => {
        const n = P.mirrorNormal;
        const across = Vector3.Cross(UP, n).normalize(); // her left on the glass, seen from her
        return mirror.add(across.scale(-u)).add(UP.scale(v)).add(n.scale(0.05 * s));
    };
    /** A heart or a note, as a path on the glass (0..1 along it), in units of the drawing's size */
    const drawing = (kind: number, f: number): [number, number] => {
        if (kind === 0) {
            const a = f * 2 * Math.PI;
            return [0.16 * Math.sin(a) ** 3, 0.13 * Math.cos(a) - 0.05 * Math.cos(2 * a) - 0.02 * Math.cos(3 * a) - 0.01 * Math.cos(4 * a)];
        }
        // a quaver: its head, up its stem, its flag
        if (f < 0.45) {
            const a = (f / 0.45) * 2 * Math.PI;
            return [-0.05 + 0.05 * Math.cos(a), -0.15 + 0.035 * Math.sin(a)];
        }
        if (f < 0.75) return [0, lerp(-0.15, 0.17, (f - 0.45) / 0.3)];
        const g = (f - 0.75) / 0.25;
        return [0.09 * Math.sin(g * Math.PI * 0.9), 0.17 - 0.16 * g];
    };
    let drawKind = 0;
    let drawSeed = 0;
    const wipe = (t: number, T: number): StandPose => {
        const p = kit.base();
        if (t < 0.05) {
            drawSeed = Math.random();
            drawKind = drawSeed < 0.5 ? 0 : 1;
        }
        const reachIn = span(t, 0.2, 1.6, T - 2.0, T - 0.6);
        overBasin(p, reachIn, 0.55);
        atMirror(p, 1, V(0.05, 0, 0));
        const wiping = span(t, 1.2, 1.8, 7.2, 7.8);
        const drawingOn = drawSeed < 0.7 ? span(t, 8.2, 8.8, T - 2.4, T - 1.8) : 0;
        // her palm in slow circles over the glass at her face's height
        const ph = Math.max(0, t - 1.6);
        const r = 0.9 * s;
        // where her face is in the glass (a mirror hung high: as low on it as her hand can wipe)
        const half = P.mirrorHalf ?? [6 * s, 6 * s];
        const mid = clamp(kit.rest.eyes.y + 0.3 * s - mirror.y, -half[1] + r + 0.3 * s, half[1] - r - 2.2 * s);
        const c = onGlass(0.9 * s * Math.cos(ph * 2.4) * Math.min(1, ph / 2), mid + 0.55 * s * Math.sin(ph * 2.4));
        const n = P.mirrorNormal;
        const along = UP.add(n.scale(-0.1)).normalize();
        const palm = n.scale(-1);
        kit.place(p, "R", R(kit.wristAt("R", c, along, palm), along, palm, SHAPE.flat, V(-1, -0.9, 0.2)), wiping);
        // then her index fingertip drawing on the cleared glass's edge
        const f = clamp((t - 8.8) / Math.max(1, T - 11.4), 0, 1);
        const [du, dv] = drawing(drawKind, f);
        const tip = onGlass(1.6 * s + du * 6 * s, mid + 1.3 * s + dv * 6 * s);
        const dAlong = n.scale(-0.85).add(UP.scale(0.5)).normalize();
        kit.place(p, "R", R(kit.wristForTip("R", tip, dAlong).add(n.scale(0.1 * s)), dAlong, flatten(V(0.6, -0.5, 0), dAlong), [0.6, 0.0, 0.75, 0.85, 0.9], V(-1, -0.9, 0.2)), drawingOn);
        p.marks = {
            wipe: wiping > 0.85 ? c : null,
            wipeRadius: wiping > 0.85 ? V(r, 0, 0) : null,
            draw: drawingOn > 0.9 && f > 0 && f < 1 ? tip : null
        };
        return p;
    };

    // ---------- the shower (only ever seen blurred through its frosted glass) ----------
    // in its own spot's space: the water from above; she stands in it, hair, face and arms under it, turns slowly
    const shower = (t: number, T: number): StandPose => {
        const p = kit.base();
        p.sway = 0.6;
        const on = span(t, 0.4, 1.6, 2.4, 3.2);
        const off = span(t, T - 9, T - 8, T - 7, T - 6.2);
        const valve = P.showerValve ?? V(-1.2 * s, 13 * s, 4 * s);
        // the water on from the mixer behind her: she turns to it
        p.turn = Math.PI * (seg(t, 0, 0.6) * (1 - seg(t, 3, 4)) + seg(t, T - 10, T - 9) * (1 - seg(t, T - 6.5, T - 5.5)));
        const vAlong = V(0, -0.2, -1).normalize();
        const valveLocal = kit.local(p, valve);
        kit.place(p, "R", R(kit.wristForTip("R", valveLocal, vAlong), vAlong, V(1, 0, 0), SHAPE.pinch), Math.max(on, off));
        // what she does in turn under it (each about 14–26 s), by a seed per round so it does not repeat exactly
        const body = t > 4 && t < T - 10;
        const ph = Math.max(0, t - 4);
        const ROUND = 20;
        const round = Math.floor(ph / ROUND);
        const u = (ph % ROUND) / ROUND;
        const k = body ? span(u, 0, 0.12, 0.88, 1) : 0;
        const what = (round * 7 + 3) % 5;
        // slowly turned one way or the other, round by round
        p.turn += body ? Math.sin(round * 1.7) * 0.9 * seg(u, 0, 0.3) + Math.sin((round - 1) * 1.7) * 0.9 * (1 - seg(u, 0, 0.3)) : 0;
        const b = kit.bendOf(p);
        const head = kit.posed(kit.rest.head, b, true);
        const hands = (fn: (side: "R" | "L", sign: number) => HandPose, w: number): void => {
            for (const side of ["R", "L"] as const) kit.place(p, side, fn(side, side === "R" ? -1 : 1), w);
        };
        if (what === 0 || what === 3) {
            // her face up into the water, both hands sliding back over her hair from her brow
            p.neck = p.neck.add(V(0.25 * k, 0, 0));
            p.head = p.head.add(V(0.35 * k, 0, 0));
            p.eyes = k;
            const c = (ph % 5) / 5;
            const back = ease(c < 0.7 ? c / 0.7 : 1 - (c - 0.7) / 0.3);
            hands((side, sign) => {
                const a = V(-sign * 0.2, 0.3, 0.95).normalize();
                const at = head.add(V(sign * 0.75 * s, 1.2 * s, lerp(-1.2, 0.9, back) * s));
                return kit.hand_(side, kit.wristAt(side, at, a, V(-sign * 0.7, -0.7, 0).normalize()), a, flatten(V(-sign * 0.7, -0.7, 0), a), SHAPE.relaxed, V(sign, 0.2, -0.4));
            }, k);
        } else if (what === 1) {
            // working her hair at the back of her head with both hands, small circles
            const c = ph * 2.2;
            hands((side, sign) => {
                const a = V(-sign * 0.3, 0.6, 0.75).normalize();
                const at = head.add(V(sign * (0.8 + 0.15 * Math.cos(c + sign)) * s, (0.9 + 0.15 * Math.sin(c + sign)) * s, 0.6 * s));
                return kit.hand_(side, kit.wristAt(side, at, a, V(-sign, 0, 0)), a, flatten(V(-sign, -0.2, -0.2), a), SHAPE.relaxed, V(sign, 0.3, -0.3));
            }, k);
            p.head = p.head.add(V(-0.15 * k, 0, 0));
        } else if (what === 2) {
            // the water down her long hair: both hands drawing it down at her sides, her head bowed a little
            const c = (ph % 4.5) / 4.5;
            const down = c < 0.75 ? ease(c / 0.75) : 1 - ease((c - 0.75) / 0.25);
            hands((side, sign) => {
                const a = V(-sign * 0.1, -0.95, -0.2).normalize();
                const at = Vector3.Lerp(head.add(V(sign * 1.1 * s, 0, -0.1 * s)), head.add(V(sign * 1.3 * s, -4.5 * s, -0.8 * s)), down);
                return kit.hand_(side, kit.wristAt(side, at, a, V(-sign, 0, 0)), a, flatten(V(-sign, 0, 0.2), a), [0.3, 0.45, 0.5, 0.55, 0.6], V(sign, -0.3, 0.6));
            }, k);
            p.head = p.head.add(V(-0.2 * k, 0, 0));
            p.lean = lerp(p.lean, -0.12, k);
        } else {
            // standing in the warm water, her arms folded loosely, her eyes closed
            const chest = kit.posed(kit.rest.chest, b);
            hands((side, sign) => {
                const a = V(-sign * 0.95, 0.05, -0.25).normalize();
                const at = chest.add(V(-sign * 0.6 * s, -1.1 * s + (side === "R" ? 0.25 * s : 0), -1.0 * s));
                return kit.hand_(side, kit.wristAt(side, at, a, V(0, 0, 1)), a, flatten(V(0, 0.2, 1), a), SHAPE.relaxed, V(sign, -1, 0.3));
            }, k);
            p.eyes = 0.8 * k;
            p.head = p.head.add(V(-0.12 * k, 0.1 * Math.sin(round) * k, 0));
        }
        // the end: wringing out her hair at her right side
        const wring = span(t, T - 6, T - 5, T - 1.6, T - 0.6);
        hands((side, sign) => {
            const tw = Math.sin(t * 3) * 0.3;
            const a = V(0.3, -0.85, -0.4).normalize();
            const at = head.add(V(-1.2 * s, (side === "R" ? -2.6 : -1.6) * s, -0.7 * s));
            return kit.hand_(side, kit.wristAt(side, at, a, V(sign * 0.2, 0, -1)), a, flatten(V(sign * 0.6 + tw, 0, -0.8), a), SHAPE.fist, V(sign, -0.6, 0.4));
        }, wring);
        p.sound = { shower: span(t, 1.4, 1.8, T - 7.6, T - 7.2) };
        return p;
    };

    return {
        brush: { timeline: brush, min: 14, ending: 6.6 },
        wash: { timeline: wash, min: 16, ending: 5.8 },
        tidy: { timeline: tidy, min: 12, ending: 3 },
        cream: { timeline: cream, min: 8, ending: 1.7 },
        mirror: { timeline: mirrorLook, min: 6, ending: 1.5 },
        wipe: { timeline: wipe, min: 14, ending: 2.1 },
        shower: { timeline: shower, min: 40, ending: 10.5 }
    };
}

/**
 * Her toothbrush in her right hand while her pose says she holds it (else where it lies by the basin): moved by her
 * hand bone, the same grip her hand was placed for
 */
export function attachWashProps(stage: Stage, poser: () => StandPoser | null, brush: Prop | null): { update(dt: number): void } {
    const hand = stage.model?.runtimeBones.find((b) => b.name === "右手首" || b.name === "右手腕") ?? null;
    if (!brush || !hand) return { update: () => undefined };
    // which end is its head: its bristles put more of its points that way
    const pts = brush.meshes.flatMap((m) => {
        const pos = m.getVerticesData("position") ?? [];
        const out: Vector3[] = [];
        for (let i = 0; i < pos.length; i += 3) out.push(new Vector3(pos[i]!, pos[i + 1]!, pos[i + 2]!));
        return out;
    });
    const mean = pts.reduce((a, p) => a.addInPlace(p), new Vector3()).scaleInPlace(1 / Math.max(1, pts.length));
    const axis = Vector3.Dot(mean.subtract(brush.pivot), brush.axis) >= 0 ? brush.axis.clone() : brush.axis.scale(-1);
    const restPos = (): Vector3 => hand.linkedBone.getAbsoluteInverseBindMatrix().clone().invert().getTranslation();
    const wristRest = restPos();
    let held = 0;
    const tmp = { s: new Vector3(), q: new Quaternion(), t: new Vector3() };
    const place = (m: Matrix | null): void => {
        for (const mesh of brush.meshes) {
            if (!m) {
                mesh.position.setAll(0);
                mesh.rotationQuaternion = Quaternion.Identity();
                continue;
            }
            m.decompose(tmp.s, tmp.q, tmp.t);
            mesh.position.copyFrom(tmp.t);
            mesh.rotationQuaternion ??= new Quaternion();
            mesh.rotationQuaternion.copyFrom(tmp.q);
        }
    };
    return {
        update(dt) {
            const p = poser();
            const want = p && p.pose.hold["brush"] === 1 ? 1 : 0;
            const was = held;
            held += Math.sign(want - held) * Math.min(Math.abs(want - held), dt / 0.25);
            const info = p?.kit.hand.R;
            if (held <= 0 || !info) {
                if (was > 0 || held <= 0) place(null);
                return;
            }
            const g = brushGrip(info, wristRest, brush.length);
            const q = new Quaternion();
            Quaternion.FromUnitVectorsToRef(axis, g.dir, q);
            const r = Matrix.FromQuaternionToRef(q, new Matrix());
            const bone = Matrix.FromArray(hand.worldMatrix);
            const skin = Matrix.Translation(-wristRest.x, -wristRest.y, -wristRest.z).multiply(bone).multiply(stage.mesh!.getWorldMatrix());
            const m = Matrix.Translation(-brush.pivot.x, -brush.pivot.y, -brush.pivot.z).multiply(r).multiply(Matrix.Translation(g.centre.x, g.centre.y, g.centre.z)).multiply(skin);
            place(held >= 1 ? m : Matrix.DecomposeLerp(Matrix.Identity(), m, held));
        }
    };
}
