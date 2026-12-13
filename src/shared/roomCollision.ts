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
