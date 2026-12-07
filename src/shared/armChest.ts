// Arms that push the chest aside. Some models (most of the Snowbreak ones) let the rigid bodies on the arms collide
// with the chest's rigid bodies: when a motion squeezes the chest, the arm shoves it aside instead of sinking into it.
// Others leave that pair out, usually because the upper arm's capsule already touches the chest while the arm hangs
// at her side, and a pair that touches at rest pushes the chest all the time (it sits crooked and shakes).
//
// When the model's own physics moves the chest, this turns that collision on for every arm body that stays clear of
// the chest in the poses she stands in (the bind pose and arms hanging down at her sides, elbows straight or a little
// bent); a body that touches it there (typically the upper arm) is left as the model has it. Nothing else changes:
// the chest and those arm bodies move to collision groups of their own, and every other body's mask gets the same
// bits for the new groups as it had for the old ones, so every other pair collides exactly as before.
//
// Only the in-memory metadata changes, before the physics is built; the model file is never touched.
// Pure functions and numbers only (no Electron / Babylon), so the Node test runner can load this file directly.

export type Vec3 = readonly [number, number, number];

/** The parts of a PMX rigid body this needs (babylon-mmd's metadata has this shape) */
export interface ContactBody {
    readonly name: string;
    readonly boneIndex: number;
    /** 0 = follows its bone, 1 / 2 = simulated */
    readonly physicsMode: number;
    collisionGroup: number;
    /** Bit g set = collides with group g (both bodies' masks must allow the pair) */
    collisionMask: number;
    /** 0 sphere, 1 box, 2 capsule */
    readonly shapeType: number;
    /** sphere: radius; box: half extents; capsule: radius, height (between the two end centres, along local Y) */
    readonly shapeSize: ArrayLike<number>;
    readonly shapePosition: ArrayLike<number>;
    /** Euler angles as babylon-mmd reads them (yaw = y, pitch = x, roll = z) */
    readonly shapeRotation: ArrayLike<number>;
}
export interface ContactBone {
    readonly name: string;
    readonly parentBoneIndex: number;
}

export interface ArmChestContact {
    /** Arm bodies that now push the chest (they did not before) */
    added: string[];
    /** Arm bodies left as they were because they touch the chest while she stands */
    touching: string[];
    /** Arm bodies that already pushed the chest */
    already: string[];
    /** Why nothing was done, when nothing was ("" otherwise) */
    skipped: string;
}

const UPPER = /^(左|右)(腕|腕捩)$/;
const LOWER = /^(左|右)(ひじ|肘|手捩|手首|手腕)$/;

/** Collision filtering as Bullet does it: each body's mask must contain the other's group */
export const collides = (a: Pick<ContactBody, "collisionGroup" | "collisionMask">, b: Pick<ContactBody, "collisionGroup" | "collisionMask">): boolean =>
    ((a.collisionMask >> b.collisionGroup) & 1) === 1 && ((b.collisionMask >> a.collisionGroup) & 1) === 1;

// ---------- a little vector math ----------

type V = [number, number, number];
type Q = [number, number, number, number]; // x, y, z, w
const add = (a: Vec3, b: Vec3): V => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a: Vec3, b: Vec3): V => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const scale = (a: Vec3, k: number): V => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): V => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a: Vec3): V => {
    const l = Math.hypot(a[0], a[1], a[2]);
    return l > 1e-12 ? scale(a, 1 / l) : [0, 0, 0];
};
const axisAngle = (axis: Vec3, angle: number): Q => {
    const n = norm(axis);
    const s = Math.sin(angle / 2);
    return [n[0] * s, n[1] * s, n[2] * s, Math.cos(angle / 2)];
};
const mul = (a: Q, b: Q): Q => [
    a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
    a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
    a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
    a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]
];
const rotate = (q: Q, v: Vec3): V => {
    const u: V = [q[0], q[1], q[2]];
    const t = scale(cross(u, v), 2);
    return add(add(v, scale(t, q[3])), cross(u, t));
};
const IDENTITY: Q = [0, 0, 0, 1];
/** Babylon's Quaternion.FromEulerAngles(x, y, z) = RotationYawPitchRoll(y, x, z): roll about Z, then pitch about X, then yaw about Y */
export const eulerToQuaternion = (x: number, y: number, z: number): Q =>
    mul(mul(axisAngle([0, 1, 0], y), axisAngle([1, 0, 0], x)), axisAngle([0, 0, 1], z));

/** A shape as a segment with a radius (a sphere is a segment of length 0) */
interface Capsule {
    a: V;
    b: V;
    r: number;
}
function capsuleOf(body: ContactBody): Capsule {
    const s = body.shapeSize;
    const p: V = [body.shapePosition[0]!, body.shapePosition[1]!, body.shapePosition[2]!];
    const q = eulerToQuaternion(body.shapeRotation[0]!, body.shapeRotation[1]!, body.shapeRotation[2]!);
    if (body.shapeType === 0) return { a: p, b: p, r: s[0]! };
    if (body.shapeType === 2) {
        const half = rotate(q, [0, s[1]! / 2, 0]);
        return { a: sub(p, half), b: add(p, half), r: s[0]! };
    }
    // a box: along its longest half extent, as thick as the next one (a little fat, which only errs toward leaving it alone)
    const ext = [s[0]!, s[1]!, s[2]!];
    const long = ext.indexOf(Math.max(...ext));
    const others = ext.filter((_, i) => i !== long);
    const axis: V = [0, 0, 0];
    axis[long] = ext[long]! - Math.max(...others);
    const half = rotate(q, axis);
    return { a: sub(p, half), b: add(p, half), r: Math.hypot(others[0]!, others[1]!) };
}

/** Closest distance between two segments */
export function segmentDistance(p1: Vec3, q1: Vec3, p2: Vec3, q2: Vec3): number {
    const d1 = sub(q1, p1), d2 = sub(q2, p2), r = sub(p1, p2);
    const a = dot(d1, d1), e = dot(d2, d2), f = dot(d2, r);
    let s = 0, t = 0;
    if (a <= 1e-12 && e <= 1e-12) return Math.hypot(...r);
    if (a <= 1e-12) t = Math.min(1, Math.max(0, f / e));
    else {
        const c = dot(d1, r);
        if (e <= 1e-12) s = Math.min(1, Math.max(0, -c / a));
        else {
            const b = dot(d1, d2), den = a * e - b * b;
            s = den > 1e-12 ? Math.min(1, Math.max(0, (b * f - c * e) / den)) : 0;
            t = (b * s + f) / e;
            if (t < 0) { t = 0; s = Math.min(1, Math.max(0, -c / a)); }
            else if (t > 1) { t = 1; s = Math.min(1, Math.max(0, (b - c) / a)); }
        }
    }
    const c1 = add(p1, scale(d1, s)), c2 = add(p2, scale(d2, t));
    return Math.hypot(...sub(c1, c2));
}
const gap = (x: Capsule, y: Capsule): number => segmentDistance(x.a, x.b, y.a, y.b) - x.r - y.r;

const DEG = Math.PI / 180;
/** Clearance an arm body must keep from the chest in every standing pose, as a share of the chest body's radius */
const CLEARANCE = 0.15;

/**
 * The standing poses: the bind pose, then each arm lowered from there to hanging straight down (as the pet's arm
 * pose does it: about her front-back axis, then swung forward about her left-right axis), elbow straight or bent.
 */
function standingPoses(sign: number, shoulder: Vec3, elbow: Vec3 | null, wrist: Vec3 | null): { upper: Q; lower: Q }[] {
    const restDown = elbow ? Math.atan2(shoulder[1] - elbow[1], sign * (elbow[0] - shoulder[0])) / DEG : 0;
    const forearm = elbow && wrist ? norm(sub(wrist, elbow)) : ([sign, 0, 0] as V);
    const bendAxis = cross(forearm, [0, 0, -1]);
    const out: { upper: Q; lower: Q }[] = [{ upper: IDENTITY, lower: IDENTITY }];
    for (let down = Math.max(restDown, 0); down <= 90.01; down += 6) {
        for (const forward of [0, 12]) {
            const upper = mul(axisAngle([1, 0, 0], forward * DEG), axisAngle([0, 0, 1], -sign * (down - restDown) * DEG));
            for (const bend of [0, 25]) out.push({ upper, lower: bend ? axisAngle(bendAxis, bend * DEG) : IDENTITY });
        }
    }
    return out;
}

/**
 * Let the arms push the chest aside where the model does not. `chest` are the simulated chest bodies (only call this
 * when the model's own physics moves the chest), `restPositions` the bones' bind positions by bone index. Changes
 * the bodies' collisionGroup / collisionMask in place.
 */
export function addArmChestContact(
    bones: readonly ContactBone[],
    bodies: readonly ContactBody[],
    chest: readonly number[],
    restPositions: readonly Vec3[]
): ArmChestContact {
    const result: ArmChestContact = { added: [], touching: [], already: [], skipped: "" };
    if (chest.length === 0) return { ...result, skipped: "没有胸部物理" };
    const boneName = (i: number): string => bones[i]?.name ?? "";
    const find = (name: string): number => bones.findIndex((b) => b.name === name);
    const arms = bodies
        .map((b, i) => ({ b, i, name: boneName(b.boneIndex) }))
        .filter(({ b, name }) => b.physicsMode === 0 && (UPPER.test(name) || LOWER.test(name)));
    if (arms.length === 0) return { ...result, skipped: "模型手臂上没有碰撞体" };
    const chestShapes = chest.map((i) => capsuleOf(bodies[i]!));

    const fresh: number[] = [];
    for (const a of arms) {
        if (chest.every((c) => collides(a.b, bodies[c]!))) {
            result.already.push(a.b.name);
            continue;
        }
        const side = a.name[0]!;
        const sign = side === "左" ? 1 : -1;
        const shoulderI = find(side + "腕");
        const elbowI = [find(side + "ひじ"), find(side + "肘")].find((i) => i >= 0) ?? -1;
        const wristI = [find(side + "手首"), find(side + "手腕")].find((i) => i >= 0) ?? -1;
        const shoulder = restPositions[shoulderI];
        if (!shoulder) {
            result.touching.push(a.b.name);
            continue;
        }
        const elbow = restPositions[elbowI] ?? null;
        const wrist = restPositions[wristI] ?? null;
        const lowerArm = LOWER.test(a.name);
        const shape = capsuleOf(a.b);
        const clear = standingPoses(sign, shoulder, elbow, wrist).every(({ upper, lower }) => {
            const place = (p: Vec3): V => {
                let local = sub(p, shoulder);
                if (lowerArm && elbow) local = add(sub(elbow, shoulder), rotate(lower, sub(p, elbow)));
                return add(shoulder, rotate(upper, local));
            };
            const moved = { a: place(shape.a), b: place(shape.b), r: shape.r };
            return chestShapes.every((c) => gap(moved, c) > c.r * CLEARANCE);
        });
        if (clear) fresh.push(a.i);
        else result.touching.push(a.b.name);
    }
    if (fresh.length === 0) return result;

    // the chest and the new arm bodies each move to a group of their own (one per group they came from)
    const moved = [...new Set([...chest, ...fresh])];
    const used = new Set(bodies.map((b) => b.collisionGroup));
    const free = Array.from({ length: 16 }, (_, g) => g).filter((g) => !used.has(g));
    const key = (i: number): string => `${chest.includes(i) ? "c" : "a"}${bodies[i]!.collisionGroup}`;
    const keys = [...new Set(moved.map(key))];
    if (keys.length > free.length) return { ...result, skipped: "碰撞分组不够用" };
    const target = new Map(keys.map((k, n) => [k, free[n]!]));
    const oldMask = bodies.map((b) => b.collisionMask);
    const newGroup = bodies.map((b, i) => (moved.includes(i) ? target.get(key(i))! : b.collisionGroup));
    const bit = (mask: number, g: number): number => (mask >> g) & 1;
    // every body keeps, for each new group, the bit it had for the group those bodies came from
    bodies.forEach((b, i) => {
        let mask = oldMask[i]!;
        for (const [k, g] of target) mask = (mask & ~(1 << g)) | (bit(oldMask[i]!, Number(k.slice(1))) << g);
        b.collisionMask = mask;
    });
    for (const i of moved) (bodies[i] as ContactBody).collisionGroup = newGroup[i]!;
    // and the new pairs: each new arm body with every chest body
    for (const a of fresh) for (const c of chest) {
        bodies[a]!.collisionMask |= 1 << newGroup[c]!;
        bodies[c]!.collisionMask |= 1 << newGroup[a]!;
    }
    result.added = fresh.map((i) => bodies[i]!.name);
    return result;
}

/** One line for the tuning panels ("" when nothing changed) */
export function describeArmChest(r: ArmChestContact): string {
    return r.added.length ? `手臂能把胸部推开（程序补了 ${r.added.length} 个手臂碰撞体）` : "";
}
