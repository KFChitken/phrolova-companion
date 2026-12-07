// The arithmetic of bounding boxes that follow a skinned model (see renderer/workshop/bounds.ts): each bone's reach
// at rest, and the box around the bones where they are now.

export interface Box {
    min: [number, number, number];
    max: [number, number, number];
}

/**
 * Grows `radii[b]` to the distance from bone b's rest position to the farthest vertex it moves. `pos`: x y z per
 * vertex; `idx` / `wgt`: four bone indices and weights per vertex (Babylon's matricesIndices / matricesWeights, or
 * the extra four); `rest`: x y z per bone.
 */
export function bonesRadii(pos: ArrayLike<number>, idx: ArrayLike<number>, wgt: ArrayLike<number>, rest: ArrayLike<number>, radii: Float32Array): void {
    const vertices = Math.min(Math.floor(pos.length / 3), Math.floor(idx.length / 4), Math.floor(wgt.length / 4));
    const bones = radii.length;
    for (let v = 0; v < vertices; v++) {
        const x = pos[v * 3]!;
        const y = pos[v * 3 + 1]!;
        const z = pos[v * 3 + 2]!;
        for (let k = 0; k < 4; k++) {
            if (!(wgt[v * 4 + k]! > 0)) continue;
            const b = Math.round(idx[v * 4 + k]!);
            if (b < 0 || b >= bones) continue;
            const d = Math.hypot(x - rest[b * 3]!, y - rest[b * 3 + 1]!, z - rest[b * 3 + 2]!);
            if (d > radii[b]!) radii[b] = d;
        }
    }
}

/**
 * The box around `count` spheres (x y z r, four numbers each), grown by `margin`, into `out`. False (and `out` left
 * as it was) when there is nothing to go by: every centre still at 0 (bones not worked out yet) or not a number.
 */
export function boxAround(spheres: ArrayLike<number>, count: number, margin: number, out: Box): boolean {
    let minX = Infinity;
    let minY = Infinity;
    let minZ = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    let maxZ = -Infinity;
    let placed = false;
    for (let k = 0; k < count; k++) {
        const x = spheres[k * 4]!;
        const y = spheres[k * 4 + 1]!;
        const z = spheres[k * 4 + 2]!;
        const r = spheres[k * 4 + 3]! + margin;
        // physics gone wrong can leave a bone nowhere: it does not stretch the box to infinity
        if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) continue;
        if (x !== 0 || y !== 0 || z !== 0) placed = true;
        if (x - r < minX) minX = x - r;
        if (y - r < minY) minY = y - r;
        if (z - r < minZ) minZ = z - r;
        if (x + r > maxX) maxX = x + r;
        if (y + r > maxY) maxY = y + r;
        if (z + r > maxZ) maxZ = z + r;
    }
    if (!placed || !(maxX >= minX)) return false;
    out.min[0] = minX;
    out.min[1] = minY;
    out.min[2] = minZ;
    out.max[0] = maxX;
    out.max[1] = maxY;
    out.max[2] = maxZ;
    return true;
}
