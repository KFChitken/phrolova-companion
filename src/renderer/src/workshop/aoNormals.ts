// Ambient occlusion (缝隙暗影) reads each pixel's depth and normal from the pre-pass, written by the material's own shader.
// MMD models draw many parts double-sided (skirts, sleeves, frills, hair cards, wings) without separate normals for
// the back: where the inside of a skirt or the back of a fringe faces the camera, its normal still points away from
// the camera, so the occlusion samples go behind the surface, all count as hidden, and those triangles turn dark.
// This plugin turns such a normal round to the side the camera sees, for the pre-pass only: it runs after the lighting,
// so the colours stay exactly as they were, and without the pre-pass (MMD 原样, no ambient occlusion) the code is not
// even compiled in.
import type { Material } from "@babylonjs/core/Materials/material";
import { MaterialPluginBase } from "@babylonjs/core/Materials/materialPluginBase";
import { ShaderLanguage } from "@babylonjs/core/Materials/shaderLanguage";

class AoFacingNormalPlugin extends MaterialPluginBase {
    constructor(material: Material) {
        // after babylon-mmd's own plugin (100) and the game look (200): it only touches what the pre-pass writes
        super(material, "PhrolovaAoFacingNormal", 300, undefined, true, true);
    }

    override getClassName(): string {
        return "PhrolovaAoFacingNormalPlugin";
    }

    override isCompatible(shaderLanguage: ShaderLanguage): boolean {
        return shaderLanguage === ShaderLanguage.GLSL;
    }

    // the base constructor calls this before the subclass fields exist: fixed code only
    override getCustomCode(shaderType: string): { [pointName: string]: string } | null {
        if (shaderType !== "fragment") return null;
        return {
            // The triangle's own normal, turned to face the camera, tells which side of it is seen; a shading normal
            // on the other side belongs to the hidden face of a double-sided part. (Comparing the shading normal with
            // the view direction alone would also turn the slightly-away normals at the edges of smooth surfaces.)
            CUSTOM_FRAGMENT_BEFORE_FRAGCOLOR: `
#ifdef PREPASS
vec3 aoFace = cross(dFdx(vPositionW), dFdy(vPositionW));
if (dot(aoFace, viewDirectionW) < 0.0) aoFace = -aoFace;
if (dot(normalW, aoFace) < 0.0) normalW = -normalW;
#endif
`
        };
    }
}

const fitted = new WeakSet<Material>();

/** Gives the material the plugin (once); harmless where ambient occlusion is off */
export function useFacingNormalsForAo(material: Material): void {
    if (fitted.has(material)) return;
    fitted.add(material);
    new AoFacingNormalPlugin(material);
}
