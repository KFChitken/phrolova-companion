// An MMD accessory (.x) made into Babylon meshes: one mesh per material, under a node of its own. Textures are read
// from beside the file; their UVs are DirectX's (v down), so they are not flipped. Both sides are drawn, as MMD does
// for accessories.
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";

import type { XModel } from "../../../shared/xfile";
import { toLocalUrl } from "../stage";

/** The folder a path is in, with its "/" */
const folderOf = (path: string): string => path.replace(/\\/g, "/").replace(/[^/]*$/, "");

/** A texture's path from where the .x is ("tex\\a.png" → "<folder>/tex/a.png"), never above that folder's top */
export function texturePath(xPath: string, written: string): string {
    const parts = (folderOf(xPath) + written.replace(/\\/g, "/")).split("/");
    const out: string[] = [];
    for (const p of parts) {
        if (p === "..") out.pop();
        else if (p !== ".") out.push(p);
    }
    return out.join("/");
}

export function buildXModel(scene: Scene, model: XModel, path: string, name: string): { root: TransformNode; meshes: Mesh[] } {
    const root = new TransformNode(name, scene);
    const meshes: Mesh[] = [];
    const textures = new Map<string, Texture>();
    model.parts.forEach((part, i) => {
        const mesh = new Mesh(`${name}-${i}`, scene);
        const data = new VertexData();
        data.positions = part.positions;
        const indices = new Uint32Array(part.positions.length / 3);
        for (let k = 0; k < indices.length; k++) indices[k] = k;
        data.indices = indices;
        if (part.uvs) data.uvs = part.uvs;
        let normals = part.normals;
        if (!normals) {
            const computed = new Float32Array(part.positions.length);
            VertexData.ComputeNormals(part.positions, indices, computed);
            normals = computed;
        }
        data.normals = normals;
        data.applyToMesh(mesh);
        const m = part.material;
        const mat = new StandardMaterial(`${name}-mat-${i}`, scene);
        mat.diffuseColor = new Color3(m.diffuse[0], m.diffuse[1], m.diffuse[2]);
        mat.alpha = m.diffuse[3];
        mat.specularColor = new Color3(m.specular[0], m.specular[1], m.specular[2]);
        mat.specularPower = Math.max(1, m.power);
        // MMD lights an accessory's 「emissive」 like its ambient part: a floor of brightness, not a glow
        mat.emissiveColor = new Color3(m.emissive[0], m.emissive[1], m.emissive[2]).scale(0.6);
        mat.backFaceCulling = false;
        if (m.texture && part.uvs) {
            const file = texturePath(path, m.texture);
            let tex = textures.get(file);
            if (!tex) {
                tex = new Texture(toLocalUrl(file), scene, false, false);
                tex.hasAlpha = /\.(png|tga|dds)$/i.test(file);
                textures.set(file, tex);
            }
            mat.diffuseTexture = tex;
            // MMD multiplies the picture by the colour; a white colour shows the picture as it is
        }
        mesh.material = mat;
        mesh.parent = root;
        meshes.push(mesh);
    });
    return { root, meshes };
}
