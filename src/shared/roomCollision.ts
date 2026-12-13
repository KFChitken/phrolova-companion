// Her hair and clothes against the room's furniture (her bed, the seat she sits on): the model's own physics knows
// only her body. A few boxes of the room are added to the physics as fixed bodies, in a collision group her loose
// parts collide with.

/** A rigid body of the model, as the PMX file has it */
export interface CollisionBody {
    /** 0: follows its bone (her body); 1 and 2: moved by the physics (hair, clothes, ribbons) */
    readonly physicsMode: number;
    /** Bit i set: collides with group i (0..15) */
    readonly collisionMask: number;
}

/**
 * The collision group (0..15) for the room's fixed bodies: the one the most of her loose parts collide with; of
 * equals, the highest (models tend to use the low groups for their own parts). -1: none of them collides with
 * anything (or she has no loose parts).
 */
export function looseCollisionGroup(bodies: readonly CollisionBody[]): number {
    const loose = bodies.filter((b) => b.physicsMode !== 0);
    let best = -1;
    let bestCount = 0;
    for (let g = 15; g >= 0; g--) {
        const n = loose.filter((b) => (b.collisionMask & (1 << g)) !== 0).length;
        if (n > bestCount) {
            best = g;
            bestCount = n;
        }
    }
    return best;
}

/** Names of a room's stand-ins that her hair and clothes rest on: the bed (mattress, head- and footboard) and its pillow */
export const isRestingProxy = (name: string): boolean => /^(bed|pillow)(_|\d|$)/i.test(name.replace(/\.\d+$/, ""));

/**
 * Names of the stand-ins of what she sits on: the study's chair (its seat and back), the terrace's bench, the dressing
 * table's stool. Her skirt and its sash rest on the seat (under her, or over its edge) instead of hanging through it
 */
export const isSeatProxy = (name: string): boolean => /^_?(chair_seat|chair_back|bench_seat|bench_back|stool|seat)(_?\d+)?$/i.test(name.replace(/\.\d+$/, ""));

type V3 = readonly [number, number, number];

/** A fixed box of the room in her physics */
export interface RoomBox {
    readonly centre: V3;
    /** Half its size along each of its own axes */
    readonly half: V3;
    /** Where its own x, y and z point in the room (unit, at right angles, right-handed); null: along the room's axes */
    readonly axes: readonly [V3, V3, V3] | null;
}

/**
 * The box of a stand-in. `lo`..`hi` are its bounds in its own space; `m` is its world matrix as Babylon has it (16
 * numbers; the first three rows are where its own x, y and z go, the fourth where its origin goes). A stand-in square
 * to the room gives the box of its bounds in the room, as before. One that is turned keeps its own axes (the back of a
 * chair leans: the box of its bounds in the room would reach as far forward at the seat as its top does behind).
 * `floorY`: the box reaches down to the floor (a seat; only a box square to the room). Null: nothing to it.
 */
export function roomBox(m: ArrayLike<number>, lo: V3, hi: V3, floorY?: number): RoomBox | null {
    const rows = [0, 4, 8].map((i) => [m[i], m[i + 1], m[i + 2]] as [number, number, number]);
    const len = rows.map((r) => Math.hypot(r[0], r[1], r[2]));
    if (len.some((l) => !(l > 1e-9))) return null;
    const unit = rows.map((r, i) => r.map((c) => c / len[i]) as [number, number, number]);
    const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    const at = (p: V3): [number, number, number] => [0, 1, 2].map((k) => p[0] * m[k] + p[1] * m[4 + k] + p[2] * m[8 + k] + m[12 + k]) as [number, number, number];
    const square = unit.every((u) => u.some((c) => Math.abs(c) > 0.9999));
    const sheared = Math.abs(dot(unit[0], unit[1])) > 1e-3 || Math.abs(dot(unit[1], unit[2])) > 1e-3 || Math.abs(dot(unit[0], unit[2])) > 1e-3;
    if (square || sheared || floorY !== undefined) {
        // the bounds of its eight corners in the room
        const min: [number, number, number] = [Infinity, Infinity, Infinity];
        const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
        for (let i = 0; i < 8; i++) {
            const p = at([i & 1 ? hi[0] : lo[0], i & 2 ? hi[1] : lo[1], i & 4 ? hi[2] : lo[2]]);
            for (let k = 0; k < 3; k++) {
                min[k] = Math.min(min[k], p[k]);
                max[k] = Math.max(max[k], p[k]);
            }
        }
        if (floorY !== undefined && floorY < min[1]) min[1] = floorY;
        const half: V3 = [(max[0] - min[0]) / 2, (max[1] - min[1]) / 2, (max[2] - min[2]) / 2];
        if (half.some((h) => !(h > 0))) return null;
        return { centre: [min[0] + half[0], min[1] + half[1], min[2] + half[2]], half, axes: null };
    }
    const half: V3 = [((hi[0] - lo[0]) / 2) * len[0], ((hi[1] - lo[1]) / 2) * len[1], ((hi[2] - lo[2]) / 2) * len[2]];
    if (half.some((h) => !(h > 0))) return null;
    // a mirrored stand-in (a glTF file's root turns its handedness): a box is the same with one of its axes the other way
    const [x, y, z] = unit;
    const det = x[0] * (y[1] * z[2] - y[2] * z[1]) - x[1] * (y[0] * z[2] - y[2] * z[0]) + x[2] * (y[0] * z[1] - y[1] * z[0]);
    const axes: [V3, V3, V3] = det < 0 ? [[-x[0], -x[1], -x[2]], y, z] : [x, y, z];
    return { centre: at([(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2]), half, axes };
}
