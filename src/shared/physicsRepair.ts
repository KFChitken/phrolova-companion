// Some models carry physics values the physics engine cannot simulate. They are repaired in memory when a model
// loads, before its physics is built; the model file is never changed.
//
// - Absurd masses: some auto-physics tools give each body of a hair or ribbon chain 4-5x the mass of the next one,
//   so a long chain reaches 1e8 .. 1e36 at its root. Bullet overflows, the bones turn NaN and that part of the mesh
//   disappears (a twin tail cut off halfway), or the chain flies away and never comes back.
// - A joint that lost one of its bodies (index -1 or past the end) can leave a chain of simulated bodies tied to
//   nothing that follows a bone, so the whole chain falls off her (rabbit ears dropping to the floor).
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
}
export interface RepairJoint {
    readonly name: string;
    readonly rigidbodyIndexA: number;
    readonly rigidbodyIndexB: number;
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
    const report: PhysicsRepair = { masses: 0, rejoined: [], pinned: [] };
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

    // 3. masses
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

/** What was repaired, in words for the panel ("" when the model needed nothing) */
export function describeRepair(r: PhysicsRepair): string {
    const parts: string[] = [];
    if (r.masses) parts.push(`${r.masses} 个太重的物理块`);
    if (r.rejoined.length) parts.push(`${r.rejoined.length} 个断开的关节`);
    if (r.pinned.length) parts.push(`${r.pinned.length} 串没挂住的物理`);
    return parts.length ? `修正了模型里的 ${parts.join("、")}（只在程序里改，模型文件没动）` : "";
}
