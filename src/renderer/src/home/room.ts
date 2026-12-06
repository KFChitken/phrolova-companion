// Loads a room or a piece of furniture: PMX (like her model, already in MMD units) or glTF / GLB (metres, scaled
// to MMD units). Rooms are static: no skeleton, no morphs, no physics.
import "@babylonjs/loaders/glTF/2.0";

import { LoadAssetContainerAsync } from "@babylonjs/core/Loading/sceneLoader";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { Scene } from "@babylonjs/core/scene";
import { MmdStandardMaterialBuilder } from "babylon-mmd/esm/Loader/mmdStandardMaterialBuilder";

import { METERS_TO_MMD } from "../../../shared/home";
import { toLocalUrl } from "../stage";

export interface LoadedObject {
    /** Move / turn / scale this */
    root: TransformNode;
    meshes: AbstractMesh[];
    /** Triangles drawn, for the "too heavy" warning */
    triangles: number;
}

export async function loadObject(scene: Scene, path: string, name: string): Promise<LoadedObject> {
    const isPmx = /\.pmx$/i.test(path);
    const url = toLocalUrl(path);
    const container = await LoadAssetContainerAsync(url, scene, {
        pluginExtension: isPmx ? ".pmx" : /\.gltf$/i.test(path) ? ".gltf" : ".glb",
        pluginOptions: isPmx
            ? {
                  mmdmodel: {
                      materialBuilder: new MmdStandardMaterialBuilder(),
                      buildSkeleton: false,
                      buildMorph: false,
                      useSdef: false,
                      boundingBoxMargin: 0,
                      loggingEnabled: false
                  }
              }
            : undefined
    });
    // glTF brings its own lights and cameras: the home has its own
    for (const l of [...container.lights]) l.dispose();
    for (const c of [...container.cameras]) c.dispose();
    container.addAllToScene();

    const root = new TransformNode(name, scene);
    const top = container.rootNodes.length ? container.rootNodes : container.meshes.filter((m) => !m.parent);
    for (const node of top) node.parent = root;
    if (!isPmx) root.scaling = new Vector3(METERS_TO_MMD, METERS_TO_MMD, METERS_TO_MMD);

    const meshes = container.meshes.filter((m) => m.getTotalVertices() > 0);
    let triangles = 0;
    for (const m of meshes) {
        m.isPickable = true;
        m.receiveShadows = false;
        triangles += Math.floor((m.getTotalIndices() || m.getTotalVertices()) / 3);
        // static: no need to recompute the world matrix every frame once placed
        m.alwaysSelectAsActiveMesh = false;
    }
    return { root, meshes, triangles };
}

/** Bounds of a set of meshes in world space */
export function boundsOf(meshes: AbstractMesh[]): { min: Vector3; max: Vector3 } {
    const min = new Vector3(Infinity, Infinity, Infinity);
    const max = new Vector3(-Infinity, -Infinity, -Infinity);
    for (const m of meshes) {
        m.computeWorldMatrix(true);
        const b = m.getBoundingInfo().boundingBox;
        min.minimizeInPlace(b.minimumWorld);
        max.maximizeInPlace(b.maximumWorld);
    }
    if (!Number.isFinite(min.x)) return { min: Vector3.Zero(), max: Vector3.Zero() };
    return { min, max };
}
