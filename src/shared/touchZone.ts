// Where on her a click landed. The window only knows a click was on her pixels; this follows a ray from the camera
// through the click into simple shapes that move with her bones: an ellipsoid each for her head, chest, waist and
// hips, three along each thigh (the same shells that keep her arms out of her body, see renderer/bodyContact.ts),
// and a capsule for each part of her arms and lower legs. The first shape the ray meets, and where on it, gives the
// zone. Hair, a skirt's flare or a wide sleeve stick out of the shapes: a click there is matched to the nearest one.
// Works for any MMD model with the usual bones (LUNA, 芬妮…). Pure math, in the model's own space; no Babylon here.
import type { TouchZone } from "./presets.ts";

export type V3 = [number, number, number];

export interface ShellNow {
    kind: "head" | "chest" | "waist" | "hip" | "thigh";
    /** Thigh shells: how far down the thigh (0.18, 0.44, 0.7) */
    t?: number;
    center: V3;
    radii: V3;
    /** The shell's own x, y, z directions in model space (unit length): +y up, -z out of her front */
    axes: [V3, V3, V3];
}

export interface LimbNow {
    kind: "upperArm" | "foreArm" | "hand" | "shin" | "foot";
    a: V3;
    b: V3;
    r: number;
}

export interface BodyNow {
    shells: ShellNow[];
    limbs: LimbNow[];
    /** The middle of her hips, and her left-right direction (for "the inside of the thigh") */
    pelvis: V3;
    right: V3;
}

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scale = (a: V3, k: number): V3 => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const len = (a: V3): number => Math.sqrt(dot(a, a));

/** Where in the shell a point is, each axis divided by its radius (the surface is at length 1) */
export function shellLocal(s: ShellNow, p: V3): V3 {
    const d = sub(p, s.center);
    return [dot(d, s.axes[0]) / s.radii[0], dot(d, s.axes[1]) / s.radii[1], dot(d, s.axes[2]) / s.radii[2]];
}

/** Distance along the ray (dir need not be unit) to where it enters the ellipsoid, or null */
export function rayShell(s: ShellNow, origin: V3, dir: V3): number | null {
    const o = shellLocal(s, origin);
    const d: V3 = [dot(dir, s.axes[0]) / s.radii[0], dot(dir, s.axes[1]) / s.radii[1], dot(dir, s.axes[2]) / s.radii[2]];
    const a = dot(d, d);
    const b = 2 * dot(o, d);
    const c = dot(o, o) - 1;
    const disc = b * b - 4 * a * c;
    if (a <= 0 || disc < 0) return null;
    const q = Math.sqrt(disc);
    const t0 = (-b - q) / (2 * a);
    const t1 = (-b + q) / (2 * a);
    if (t1 < 0) return null;
    return t0 >= 0 ? t0 : 0;
}

/** Closest approach between the ray and a segment: the ray's parameter there, the segment's (0..1), and the gap */
export function rayToSegment(origin: V3, dir: V3, a: V3, b: V3): { t: number; u: number; gap: number } {
    const d1 = dir;
    const d2 = sub(b, a);
    const r = sub(origin, a);
    const A = dot(d1, d1);
    const E = dot(d2, d2);
    const F = dot(d2, r);
    const C = dot(d1, r);
    const B = dot(d1, d2);
    const denom = A * E - B * B;
    let t = denom > 1e-12 ? (B * F - C * E) / denom : 0;
    t = Math.max(0, t);
    let u = E > 1e-12 ? (B * t + F) / E : 0;
    u = Math.min(1, Math.max(0, u));
    // with u clamped, find the best t again
    t = Math.max(0, A > 1e-12 ? dot(sub(add(a, scale(d2, u)), origin), d1) / A : 0);
    const p = add(origin, scale(d1, t));
    const q = add(a, scale(d2, u));
    return { t, u, gap: len(sub(p, q)) };
}

/** The zone of a point on a shell's surface */
export function shellZone(s: ShellNow, at: V3, body: BodyNow): TouchZone {
    const [x, y, z] = shellLocal(s, at);
    const front = z < 0;
    switch (s.kind) {
        case "head":
            // the top of her head and her hair; the lower front is her face
            if (y > 0.45) return "head";
            return z < -0.25 ? "face" : "head";
        case "chest":
            // the sides near the top and her collarbones are her shoulders; her back is a pat on the back
            if (!front) return "shoulder";
            if (Math.abs(x) > 0.62 || y > 0.45) return "shoulder";
            return y > -0.95 ? "sensitive" : "waist";
        case "waist":
            return "waist";
        case "hip":
            // front below the waistline and her backside
            return y > (front ? 0.35 : 0.45) ? "waist" : "sensitive";
        case "thigh": {
            // the inside of the thigh, near the top
            const side = dot(sub(at, body.pelvis), body.right);
            const own = dot(sub(s.center, body.pelvis), body.right);
            const inner = Math.abs(side) < Math.abs(own) * ((s.t ?? 1) < 0.3 ? 0.6 : 0.4);
            if (inner && (s.t ?? 1) < 0.5) return "sensitive";
            return "leg";
        }
    }
}

const limbZone = (l: LimbNow, u: number): TouchZone => {
    if (l.kind === "upperArm") return u < 0.3 ? "shoulder" : "hand";
    if (l.kind === "foreArm" || l.kind === "hand") return "hand";
    return "leg";
};

/** What a click near her but outside every shape is: hair, a hat, a skirt, a sleeve */
function nearZone(body: BodyNow, origin: V3, dir: V3): TouchZone {
    let best: { score: number; zone: TouchZone } = { score: Infinity, zone: "any" };
    const consider = (score: number, zone: TouchZone): void => {
        if (score < best.score) best = { score, zone };
    };
    for (const s of body.shells) {
        const c = rayToSegment(origin, dir, s.center, s.center);
        const size = Math.max(s.radii[0], s.radii[1]);
        const p = add(origin, scale(dir, c.t));
        const [, y] = shellLocal(s, p);
        let zone: TouchZone;
        if (s.kind === "head") zone = y > 1 ? "headpiece" : "head";
        else if (s.kind === "chest") zone = y > 0.3 ? "shoulder" : "any";
        else if (s.kind === "waist") zone = "any";
        else zone = "hem";
        consider(c.gap / size, zone);
    }
    for (const l of body.limbs) {
        const c = rayToSegment(origin, dir, l.a, l.b);
        consider(c.gap / (l.r * 2.2), l.kind === "shin" || l.kind === "foot" ? "hem" : limbZone(l, c.u));
    }
    return best.zone;
}

/** The zone a click lands on; "any" when she has none of the usual bones */
export function touchZone(body: BodyNow, origin: V3, dir: V3): TouchZone {
    let hit: { t: number; zone: TouchZone } | null = null;
    for (const s of body.shells) {
        const t = rayShell(s, origin, dir);
        if (t === null || (hit && t >= hit.t)) continue;
        hit = { t, zone: shellZone(s, add(origin, scale(dir, t)), body) };
    }
    for (const l of body.limbs) {
        const c = rayToSegment(origin, dir, l.a, l.b);
        if (c.gap > l.r) continue;
        // enter the capsule a little before the closest approach
        const t = Math.max(0, c.t - Math.sqrt(Math.max(0, l.r * l.r - c.gap * c.gap)) / Math.max(1e-9, len(dir)));
        if (hit && t >= hit.t) continue;
        hit = { t, zone: limbZone(l, c.u) };
    }
    if (hit) return hit.zone;
    if (!body.shells.length && !body.limbs.length) return "any";
    return nearZone(body, origin, dir);
}
