// Where the people on the workshop's stage stand: a spot on the floor and the way each one faces, and the quick
// line-ups (side by side, face to face, in a circle, where their motions put them). Plain numbers, no Babylon, so the
// tests can check them.
//
// The floor is MMD's: x to the right as seen from the front, z away from the front; a model faces -z when she is not
// turned. `yaw` is in degrees: 0 = facing the front, 90 = facing +x (screen right from the front), -90 = facing -x.

export interface Placement {
    x: number;
    z: number;
    yaw: number;
}

export const HOME_PLACE: Placement = { x: 0, z: 0, yaw: 0 };

/** Up to this many people on the stage at once */
export const MAX_CAST = 4;

export type LineUp = "row" | "face" | "circle" | "motion";

/** Degrees folded into (-180, 180] */
export function wrapYaw(deg: number): number {
    if (!Number.isFinite(deg)) return 0;
    let d = deg % 360;
    if (d <= -180) d += 360;
    if (d > 180) d -= 360;
    return Object.is(d, -0) ? 0 : d;
}

/** The way someone with this yaw faces, on the floor (unit length) */
export function facing(yawDeg: number): { x: number; z: number } {
    const a = (yawDeg * Math.PI) / 180;
    return { x: Math.sin(a), z: -Math.cos(a) };
}

/** The yaw that faces from one spot toward another (0 when they are the same spot) */
export function yawToward(from: { x: number; z: number }, to: { x: number; z: number }): number {
    const dx = to.x - from.x;
    const dz = to.z - from.z;
    if (Math.hypot(dx, dz) < 1e-9) return 0;
    return wrapYaw((Math.atan2(dx, -dz) * 180) / Math.PI);
}

const round = (v: number): number => Math.round(v * 100) / 100;
const spot = (x: number, z: number, yaw: number): Placement => ({ x: round(x), z: round(z), yaw: round(wrapYaw(yaw)) });

/**
 * Spots for `n` people of about `height` (the head's height): side by side facing the front, face to face (two) or
 * all facing the middle, in a circle facing the middle, or everyone on the stage's centre so the motions' own moves
 * put them where their author meant (a dance for two moves each dancer to her side).
 */
export function lineUp(kind: LineUp, n: number, height: number): Placement[] {
    const h = Number.isFinite(height) && height > 0 ? height : 18;
    if (n <= 0) return [];
    if (kind === "motion") return Array.from({ length: n }, () => ({ ...HOME_PLACE }));
    const gap = 0.42 * h;
    if (kind === "row" || n === 1) {
        return Array.from({ length: n }, (_, i) => spot((i - (n - 1) / 2) * gap, 0, 0));
    }
    // a circle around the centre, everyone facing the middle; face to face for two is a small one
    const r = kind === "face" && n === 2 ? 0.24 * h : Math.max(0.34 * h, (gap * n) / (2 * Math.PI));
    // the first one at the back facing the front (odd numbers), or the circle turned half a step (even numbers), so
    // nobody stands with her back right at the camera
    const start = 180 + (n % 2 === 0 ? 180 / n : 0);
    return Array.from({ length: n }, (_, i) => {
        const a = ((start + (i * 360) / n) * Math.PI) / 180;
        const x = r * Math.sin(a);
        const z = -r * Math.cos(a);
        return spot(x, z, yawToward({ x, z }, { x: 0, z: 0 }));
    });
}

/** A spot for someone joining: to the right of everyone already there, facing the front */
export function nextSpot(others: readonly Placement[], height: number): Placement {
    if (!others.length) return { ...HOME_PLACE };
    const h = Number.isFinite(height) && height > 0 ? height : 18;
    const right = Math.max(...others.map((p) => p.x));
    const z = others.reduce((s, p) => s + p.z, 0) / others.length;
    return spot(right + 0.42 * h, z, 0);
}

export function normalizePlacement(raw: unknown): Placement {
    const r = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
    const num = (v: unknown, lim: number): number => (typeof v === "number" && Number.isFinite(v) ? Math.max(-lim, Math.min(lim, v)) : 0);
    return { x: num(r["x"], 500), z: num(r["z"], 500), yaw: wrapYaw(num(r["yaw"], 1e6)) };
}
