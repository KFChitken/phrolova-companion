// In bed she has her shoes off (shared/shoes.ts says which parts those are). Her parts' own visibility belongs to
// the 隐藏部件 window (modelParts.ts sets it every frame), so shoes are hidden by drawing none of their triangles:
// a trim material is split once into the triangles that stay and those on her feet, a sub-mesh each.
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { SubMesh } from "@babylonjs/core/Meshes/subMesh";
import { isFootBone, isShoeMaterial, isTrimMaterial, splitFeet } from "../../../shared/shoes";

export interface Shoes {
    /** Her shoes off (true) or on */
    off(on: boolean): void;
    /** How many pieces were found (whole materials and split ones) */
    readonly count: number;
}

export function attachShoes(meshes: readonly AbstractMesh[]): Shoes {
    /** The sub-meshes that are shoe, with how many indices each draws when shown */
    const pieces: { sub: SubMesh; count: number }[] = [];
    for (const mesh of meshes) {
        if (!(mesh instanceof Mesh) || !mesh.subMeshes?.length) continue;
        const name = mesh.material?.name ?? "";
        if (isShoeMaterial(name)) {
            for (const sub of mesh.subMeshes) pieces.push({ sub, count: sub.indexCount });
            continue;
        }
        if (!isTrimMaterial(name) || mesh.subMeshes.length !== 1 || !mesh.skeleton) continue;
        const indices = mesh.getIndices();
        const joints = mesh.getVerticesData("matricesIndices");
        const weights = mesh.getVerticesData("matricesWeights");
        if (!indices || !joints || !weights) continue;
        const foot = mesh.skeleton.bones.map((b) => isFootBone(b.name));
        const onFoot = (v: number): boolean => {
            let best = -1;
            let w = 0;
            for (let k = 0; k < 4; k++) {
                if (weights[v * 4 + k]! > w) {
                    w = weights[v * 4 + k]!;
                    best = joints[v * 4 + k]!;
                }
            }
            return best >= 0 && !!foot[best];
        };
        const sub = mesh.subMeshes[0]!;
        const range = Array.from(indices).slice(sub.indexStart, sub.indexStart + sub.indexCount);
        const { keep, feet } = splitFeet(range, onFoot);
        if (!feet.length) continue;
        const all = Array.from(indices);
        all.splice(sub.indexStart, range.length, ...keep, ...feet);
        mesh.setIndices(all, null, true);
        mesh.subMeshes = [];
        new SubMesh(sub.materialIndex, sub.verticesStart, sub.verticesCount, sub.indexStart, keep.length, mesh);
        const shoe = new SubMesh(sub.materialIndex, sub.verticesStart, sub.verticesCount, sub.indexStart + keep.length, feet.length, mesh);
        pieces.push({ sub: shoe, count: feet.length });
    }
    return {
        off(on: boolean): void {
            for (const p of pieces) p.sub.indexCount = on ? 0 : p.count;
        },
        count: pieces.length
    };
}
