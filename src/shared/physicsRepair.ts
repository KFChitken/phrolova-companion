// Some models carry physics values the physics engine cannot simulate. They are repaired in memory when a model
// loads, before its physics is built; the model file is never changed.
//
// - Absurd masses: some auto-physics tools give each body of a hair or ribbon chain 4-5x the mass of the next one,
//   so a long chain reaches 1e8 .. 1e36 at its root. Bullet overflows, the bones turn NaN and that part of the mesh
//   disappears (a twin tail cut off halfway), or the chain flies away and never comes back.
// - A joint that lost one of its bodies (index -1 or past the end) can leave a chain of simulated bodies tied to
//   nothing that follows a bone, so the whole chain falls off her (rabbit ears dropping to the floor).
// - A joint mirrored from one side to the other that still names the first side's body: a pouch on her left hip
//   hung from the flap on her right, a hand's width across her. The pouch swings round her and drags the flap and the
//   belts tied to it, which never come to rest (her official model: Bag_1 on 右DressC_0_1, not 左DressC_0_1).
// - Two simulated bodies set to collide that already overlap where the model puts them: they push each other apart
//   for ever and both shake, however still she stands (her pouch, Bag_3, sunk 1-2 cm into the ring of her skirt's
//   waist). The overlapping body stops colliding with the other's group, the way the auto physics here builds them.
//
// Pure functions only (no Electron / Babylon), so the Node test runner can load this file directly.

/** The parts of a PMX this needs (babylon-mmd's metadata has this shape) */
export interface RepairBone {
    readonly parentBoneIndex: number;
}
export interface RepairBody {
    readonly name: string;
    readonly boneIndex: number;
    /** 0 = follows its bone, 1 / 2 = simulated */
    readonly physicsMode: number;
    readonly mass: number;
    /** Where the body is, in the model's rest pose (left out: the checks that need it are skipped) */
    readonly shapePosition?: ArrayLike<number>;
    /** 0 sphere (radius), 1 box (half sizes), 2 capsule (radius, height) */
    readonly shapeType?: number;
    readonly shapeSize?: ArrayLike<number>;
    /** Euler angles (x, y, z) as babylon-mmd reads them */
    readonly shapeRotation?: ArrayLike<number>;
    /** Its collision group (0-15) and the groups it collides with (a bit each) */
    readonly collisionGroup?: number;
    readonly collisionMask?: number;
}
export interface RepairJoint {
    readonly name: string;
    readonly rigidbodyIndexA: number;
    readonly rigidbodyIndexB: number;
    /** Where the joint is, in the model's rest pose */
    readonly position?: ArrayLike<number>;
}

/**
 * Heaviest a simulated body may be. Normal models stay far below it (the heaviest seen in about 80 models that work
 * was 5e4); 1e3, 1e4 and 1e5 all fix the broken ones, and 1e5 touches the fewest models.
 */
export const MAX_BODY_MASS = 1e5;

export interface PhysicsRepair {
    /** Simulated bodies whose mass was brought down to MAX_BODY_MASS (or was not a number at all) */
    masses: number;
    /** Joints whose missing body was replaced by a body that follows a bone */
    rejoined: string[];
    /** Bodies made to follow their bone, so the loose chain under them hangs from it */
    pinned: string[];
    /** Joints that named the left / right twin of the body they sit on, now tied to that body */
    twins: string[];
    /** Simulated bodies that no longer collide with a group whose simulated body they overlap at rest ("Bag_3 ↛ 8") */
    unstuck: string[];
}

type Mutable<T> = { -readonly [K in keyof T]: T[K] };

/** Repair the physics of a freshly loaded model in place (call before the physics is built) */
export function repairPhysics(
    model: { readonly bones: readonly RepairBone[]; readonly rigidBodies: readonly RepairBody[]; readonly joints: readonly RepairJoint[] },
    maxMass = MAX_BODY_MASS
): PhysicsRepair {
    const bones = model.bones;
    const bodies = model.rigidBodies as readonly Mutable<RepairBody>[];
    const joints = model.joints as readonly Mutable<RepairJoint>[];
    const report: PhysicsRepair = { masses: 0, rejoined: [], pinned: [], twins: [], unstuck: [] };
    const valid = (i: number): boolean => Number.isInteger(i) && i >= 0 && i < bodies.length;
    const validBone = (b: number): boolean => Number.isInteger(b) && b >= 0 && b < bones.length;
    const simulated = (i: number): boolean => bodies[i]!.physicsMode !== 0;

    // groups of bodies held together by the joints the engine will actually build
    const parent = bodies.map((_, i) => i);
    const find = (x: number): number => {
        while (parent[x] !== x) {
            parent[x] = parent[parent[x]!]!;
            x = parent[x]!;
        }
        return x;
    };
    const unite = (a: number, b: number): void => {
        parent[find(a)] = find(b);
    };
    for (const j of joints) if (valid(j.rigidbodyIndexA) && valid(j.rigidbodyIndexB)) unite(j.rigidbodyIndexA, j.rigidbodyIndexB);
    /** Is this body's group held by at least one body that follows a bone? */
    const held = (i: number): boolean => {
        const root = find(i);
        return bodies.some((b, k) => b.physicsMode === 0 && find(k) === root);
    };

    // the first body that follows each bone
    const followerOf = new Map<number, number>();
    bodies.forEach((b, i) => {
        if (b.physicsMode === 0 && validBone(b.boneIndex) && !followerOf.has(b.boneIndex)) followerOf.set(b.boneIndex, i);
    });
    /** A body that follows this bone or its nearest ancestor that has one */
    const followerNear = (bone: number): number => {
        for (let b = bone, guard = 0; validBone(b) && guard < 512; b = bones[b]!.parentBoneIndex, guard++) {
            const k = followerOf.get(b);
            if (k !== undefined) return k;
        }
        return -1;
    };
    const depth = (bone: number): number => {
        let d = 0;
        for (let b = bone; validBone(b) && d < 512; b = bones[b]!.parentBoneIndex) d++;
        return d;
    };

    // 1. a loose chain whose joint lost a body: tie that side to the body that follows the chain's bone (or above)
    for (const j of joints) {
        const a = valid(j.rigidbodyIndexA);
        const b = valid(j.rigidbodyIndexB);
        if (a === b) continue;
        const x = a ? j.rigidbodyIndexA : j.rigidbodyIndexB;
        if (!simulated(x) || !validBone(bodies[x]!.boneIndex) || held(x)) continue;
        const k = followerNear(bodies[x]!.boneIndex);
        if (k < 0) continue;
        if (a) j.rigidbodyIndexB = k;
        else j.rigidbodyIndexA = k;
        unite(x, k);
        report.rejoined.push(j.name);
    }

    // 2. any chain still held by nothing hangs from its topmost body, which now follows its bone
    const loose = new Map<number, number[]>();
    bodies.forEach((_, i) => {
        if (!simulated(i) || held(i)) return;
        const root = find(i);
        loose.set(root, [...(loose.get(root) ?? []), i]);
    });
    for (const members of loose.values()) {
        const withBone = members.filter((i) => validBone(bodies[i]!.boneIndex));
        if (withBone.length === 0) continue; // nothing of her moves with it
        const top = withBone.reduce((p, i) => (depth(bodies[i]!.boneIndex) < depth(bodies[p]!.boneIndex) ? i : p));
        bodies[top]!.physicsMode = 0;
        report.pinned.push(bodies[top]!.name);
    }

    // 3. a joint that names the far-off left / right twin of the body it sits on
    report.twins = retieTwins(bones, bodies, joints);

    // 4. simulated bodies stuck in each other where the model puts them
    report.unstuck = unstick(bodies, joints);

    // 5. masses
    for (const body of bodies) {
        if (body.physicsMode === 0) continue;
        const mass = Number.isFinite(body.mass) ? Math.min(body.mass, maxMass) : 1;
        if (mass !== body.mass) {
            body.mass = mass;
            report.masses++;
        }
    }
    return report;
}

/** The same name on her other side (左 ↔ 右, Left ↔ Right, L ↔ R as a word or suffix); null when it names no side */
export function mirrorName(name: string): string | null {
    if (/[左右]/.test(name)) return name.replace(/[左右]/g, (c) => (c === "左" ? "右" : "左"));
    const swap = (m: string): string => {
        const map: Record<string, string> = { Left: "Right", Right: "Left", left: "right", right: "left", LEFT: "RIGHT", RIGHT: "LEFT", L: "R", R: "L", l: "r", r: "l" };
        return map[m] ?? m;
    };
    const words = name.replace(/(?<![A-Za-z])(Left|Right|left|right|LEFT|RIGHT)(?![a-z])/g, swap);
    if (words !== name) return words;
    // L / R standing alone or as a suffix / prefix: Bag_L, L_Bag, Bag.R, BagR at the very end is too unsure (BAR)
    const letters = name.replace(/(?<=^|[_.\- ])([LRlr])(?=$|[_.\- ])/g, swap);
    return letters !== name ? letters : null;
}

/** How much farther the twin named by the joint must be than the body it sits on (and at least TWIN_GAP away) */
const TWIN_RATIO = 3;
/** In model units (8 cm): a body across her, not one beside the right one */
const TWIN_GAP = 1;

/**
 * Joints that hang a simulated body from the left / right twin of the body on its bone's parent, when that twin is
 * far off and the parent's own body sits right at the joint: a slip in mirroring the physics from one side to the
 * other. The joint is tied to the body on the parent bone instead. Returns the joints changed.
 */
function retieTwins(bones: readonly RepairBone[], bodies: readonly RepairBody[], joints: readonly Mutable<RepairJoint>[]): string[] {
    const changed: string[] = [];
    const valid = (i: number): boolean => Number.isInteger(i) && i >= 0 && i < bodies.length;
    const dist = (a: ArrayLike<number>, b: ArrayLike<number>): number => Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!, a[2]! - b[2]!);
    for (const j of joints) {
        if (!j.position || !valid(j.rigidbodyIndexA) || !valid(j.rigidbodyIndexB)) continue;
        const a = bodies[j.rigidbodyIndexA]!;
        const child = bodies[j.rigidbodyIndexB]!;
        if (child.physicsMode === 0 || !a.shapePosition) continue;
        const bone = child.boneIndex;
        if (!Number.isInteger(bone) || bone < 0 || bone >= bones.length) continue;
        const parentBone = bones[bone]!.parentBoneIndex;
        const twin = mirrorName(a.name);
        if (twin === null) continue;
        // the body on the parent bone that carries the twin's name
        const k = bodies.findIndex((b, i) => i !== j.rigidbodyIndexB && b.boneIndex === parentBone && b.name === twin && !!b.shapePosition);
        if (k < 0 || k === j.rigidbodyIndexA) continue;
        const far = dist(j.position, a.shapePosition);
        const near = dist(j.position, bodies[k]!.shapePosition!);
        if (far < TWIN_RATIO * near || far - near < TWIN_GAP) continue;
        j.rigidbodyIndexA = k;
        changed.push(j.name);
    }
    return changed;
}

/** How deep (model units) two bodies must overlap at rest to count as stuck: 0.8 mm, past rounding in the model file */
export const STUCK_DEPTH = 0.01;

/** A body as points with a radius round them (a sphere's centre, a capsule's axis, a box filled with points), at rest */
interface Solid {
    /** sample points (x, y, z, ...) */
    points: number[];
    radius: number;
    /** distance from a point to the solid's surface (negative inside) */
    distance(x: number, y: number, z: number): number;
}

/** The rotation babylon-mmd gives a body (Quaternion.FromEulerAngles(x, y, z): yaw y, pitch x, roll z) as a 3x3 (columns = its axes) */
export function bodyAxes(r: ArrayLike<number>): number[] {
    const [hx, hy, hz] = [r[0]! / 2, r[1]! / 2, r[2]! / 2];
    const [sx, cx, sy, cy, sz, cz] = [Math.sin(hx), Math.cos(hx), Math.sin(hy), Math.cos(hy), Math.sin(hz), Math.cos(hz)];
    const x = cy * sx * cz + sy * cx * sz;
    const y = sy * cx * cz - cy * sx * sz;
    const z = cy * cx * sz - sy * sx * cz;
    const w = cy * cx * cz + sy * sx * sz;
    // column-major: axis X, axis Y, axis Z
    return [
        1 - 2 * (y * y + z * z), 2 * (x * y + z * w), 2 * (x * z - y * w),
        2 * (x * y - z * w), 1 - 2 * (x * x + z * z), 2 * (y * z + x * w),
        2 * (x * z + y * w), 2 * (y * z - x * w), 1 - 2 * (x * x + y * y)
    ];
}

function solidOf(b: RepairBody): Solid | null {
    const p = b.shapePosition;
    const size = b.shapeSize;
    if (!p || !size || b.shapeType === undefined) return null;
    const a = bodyAxes(b.shapeRotation ?? [0, 0, 0]);
    const toLocal = (x: number, y: number, z: number): [number, number, number] => {
        const dx = x - p[0]!, dy = y - p[1]!, dz = z - p[2]!;
        return [dx * a[0]! + dy * a[1]! + dz * a[2]!, dx * a[3]! + dy * a[4]! + dz * a[5]!, dx * a[6]! + dy * a[7]! + dz * a[8]!];
    };
    const toWorld = (u: number, v: number, w: number): number[] => [p[0]! + u * a[0]! + v * a[3]! + w * a[6]!, p[1]! + u * a[1]! + v * a[4]! + w * a[7]!, p[2]! + u * a[2]! + v * a[5]! + w * a[8]!];
    if (b.shapeType === 0) {
        const r = Math.abs(size[0]!);
        return { points: [p[0]!, p[1]!, p[2]!], radius: r, distance: (x, y, z) => Math.hypot(x - p[0]!, y - p[1]!, z - p[2]!) - r };
    }
    if (b.shapeType === 2) {
        const r = Math.abs(size[0]!);
        const h = Math.abs(size[1]!) / 2;
        const n = Math.max(1, Math.ceil((2 * h) / Math.max(0.02, r / 2)));
        const points: number[] = [];
        for (let i = 0; i <= n; i++) points.push(...toWorld(0, -h + (2 * h * i) / n, 0));
        return {
            points,
            radius: r,
            distance: (x, y, z) => {
                const [u, v, w] = toLocal(x, y, z);
                return Math.hypot(u, v - Math.max(-h, Math.min(h, v)), w) - r;
            }
        };
    }
    if (b.shapeType === 1) {
        const e = [Math.abs(size[0]!), Math.abs(size[1]!), Math.abs(size[2]!)];
        const step = Math.max(0.02, Math.min(0.1, Math.max(...e) / 8));
        const counts = e.map((x) => Math.max(1, Math.ceil((2 * x) / step)));
        const points: number[] = [];
        for (let i = 0; i <= counts[0]!; i++)
            for (let j = 0; j <= counts[1]!; j++)
                for (let k = 0; k <= counts[2]!; k++) points.push(...toWorld(-e[0]! + (2 * e[0]! * i) / counts[0]!, -e[1]! + (2 * e[1]! * j) / counts[1]!, -e[2]! + (2 * e[2]! * k) / counts[2]!));
        return {
            points,
            radius: 0,
            distance: (x, y, z) => {
                const l = toLocal(x, y, z);
                const q = l.map((c, i) => Math.abs(c) - e[i]!);
                const out = Math.hypot(Math.max(q[0]!, 0), Math.max(q[1]!, 0), Math.max(q[2]!, 0));
                return out + Math.min(Math.max(q[0]!, q[1]!, q[2]!), 0);
            }
        };
    }
    return null;
}

/** How far into each other two solids are (positive = overlapping), as near as the sample points tell */
function overlap(a: Solid, b: Solid): number {
    let worst = -Infinity;
    for (let i = 0; i < a.points.length; i += 3) worst = Math.max(worst, a.radius - b.distance(a.points[i]!, a.points[i + 1]!, a.points[i + 2]!));
    for (let i = 0; i < b.points.length; i += 3) worst = Math.max(worst, b.radius - a.distance(b.points[i]!, b.points[i + 1]!, b.points[i + 2]!));
    return worst;
}

/**
 * Simulated bodies that overlap, at rest, a simulated body they are set to collide with (and are not joined to): the
 * one in the smaller group stops colliding with the other's group (its bodies are alike: a ring of skirt, a strand).
 * Returns what changed, as "name ↛ group".
 */
function unstick(bodies: readonly Mutable<RepairBody>[], joints: readonly RepairJoint[]): string[] {
    const changed: string[] = [];
    const sim = bodies.map((b, i) => (b.physicsMode !== 0 && b.collisionGroup !== undefined && b.collisionMask !== undefined ? i : -1)).filter((i) => i >= 0);
    if (sim.length < 2) return changed;
    const joined = new Set<number>();
    const key = (a: number, b: number): number => Math.min(a, b) * 65536 + Math.max(a, b);
    for (const j of joints) joined.add(key(j.rigidbodyIndexA, j.rigidbodyIndexB));
    const groupSize = new Map<number, number>();
    for (const b of bodies) if (b.collisionGroup !== undefined) groupSize.set(b.collisionGroup, (groupSize.get(b.collisionGroup) ?? 0) + 1);
    const solids = new Map<number, Solid | null>();
    const solid = (i: number): Solid | null => {
        if (!solids.has(i)) solids.set(i, solidOf(bodies[i]!));
        return solids.get(i)!;
    };
    const collide = (a: RepairBody, b: RepairBody): boolean => ((a.collisionMask! >> b.collisionGroup!) & 1) === 1 && ((b.collisionMask! >> a.collisionGroup!) & 1) === 1;
    const reach = (i: number): number => {
        const s = bodies[i]!.shapeSize;
        return s ? Math.abs(s[0]!) + Math.abs(s[1]!) + Math.abs(s[2]!) : 0;
    };
    for (let x = 0; x < sim.length; x++) {
        for (let y = x + 1; y < sim.length; y++) {
            const i = sim[x]!, k = sim[y]!;
            const a = bodies[i]!, b = bodies[k]!;
            if (a.collisionGroup === b.collisionGroup || !collide(a, b) || joined.has(key(i, k))) continue;
            const pa = a.shapePosition, pb = b.shapePosition;
            if (!pa || !pb || Math.hypot(pa[0]! - pb[0]!, pa[1]! - pb[1]!, pa[2]! - pb[2]!) > reach(i) + reach(k)) continue;
            const sa = solid(i), sb = solid(k);
            if (!sa || !sb || overlap(sa, sb) < STUCK_DEPTH) continue;
            // the body in the smaller group lets go of the other group (a tie: the one listed first)
            const [lose, other] = groupSize.get(a.collisionGroup!)! <= groupSize.get(b.collisionGroup!)! ? [a, b] : [b, a];
            lose.collisionMask = lose.collisionMask! & ~(1 << other.collisionGroup!);
            changed.push(`${lose.name} ↛ ${other.collisionGroup}`);
        }
    }
    return changed;
}

/** What was repaired, in words for the panel ("" when the model needed nothing) */
export function describeRepair(r: PhysicsRepair): string {
    const parts: string[] = [];
    if (r.masses) parts.push(`${r.masses} 个太重的物理块`);
    if (r.rejoined.length) parts.push(`${r.rejoined.length} 个断开的关节`);
    if (r.pinned.length) parts.push(`${r.pinned.length} 串没挂住的物理`);
    if (r.twins.length) parts.push(`${r.twins.length} 个左右接反的关节`);
    if (r.unstuck.length) parts.push(`${r.unstuck.length} 处一开始就卡在一起的物理`);
    return parts.length ? `修正了模型里的 ${parts.join("、")}（只在程序里改，模型文件没动）` : "";
}
