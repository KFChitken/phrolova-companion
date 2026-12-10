// Her reflection in a mirror of the room (the dressing table's): the room's own picture already shows what the
// mirror reflects of the room; she is drawn live, so her reflection is too. Each mirror is a stand-in named 镜面
// (or mirror…), the shape of its glass: she is drawn a second time, seen from behind the glass (a mirror texture,
// only her and her things), and laid over the picture there where she is in it. Only while the mirror is in view.
import { Color4 } from "@babylonjs/core/Maths/math.color";
import { Frustum } from "@babylonjs/core/Maths/math.frustum";
import { Plane } from "@babylonjs/core/Maths/math.plane";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Effect } from "@babylonjs/core/Materials/effect";
import { ShaderMaterial } from "@babylonjs/core/Materials/shaderMaterial";
import { MirrorTexture } from "@babylonjs/core/Materials/Textures/mirrorTexture";
import type { Camera } from "@babylonjs/core/Cameras/camera";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import type { Scene } from "@babylonjs/core/scene";

export const isMirror = (m: AbstractMesh): boolean => /^(镜面|mirror)/i.test(m.name) || /^(镜面|mirror)/i.test(m.parent?.name ?? "");

Effect.ShadersStore["studyMirrorVertexShader"] = `
precision highp float;
attribute vec3 position;
uniform mat4 world;
uniform mat4 viewProjection;
varying vec4 vClip;
void main(void) {
    vClip = viewProjection * world * vec4(position, 1.0);
    gl_Position = vClip;
}`;
Effect.ShadersStore["studyMirrorFragmentShader"] = `
precision highp float;
varying vec4 vClip;
uniform sampler2D mirror;
uniform float strength;
void main(void) {
    // the mirror texture is drawn with the camera's own projection: the glass's place on screen is its place in it
    vec2 uv = vClip.xy / vClip.w * 0.5 + 0.5;
    vec4 c = texture2D(mirror, uv);
    gl_FragColor = vec4(c.rgb * strength, c.a);
}`;

export interface Mirrors {
    readonly count: number;
    /** Call each frame before rendering: a mirror out of view is not drawn into */
    update(): void;
    /** Her reflection on or off (asleep in bed far from the mirror it does not matter, but it costs a second her) */
    setEnabled(on: boolean): void;
}

/** A plane through the glass, its normal into the mirror (away from the room, where the camera is) */
function planeOf(mesh: AbstractMesh, toward: Vector3): { plane: Plane; center: Vector3 } | null {
    const pos = mesh.getVerticesData(VertexBuffer.PositionKind);
    if (!pos || pos.length < 9) return null;
    const w = mesh.computeWorldMatrix(true);
    const pts: Vector3[] = [];
    for (let i = 0; i < pos.length; i += 3) pts.push(Vector3.TransformCoordinates(new Vector3(pos[i]!, pos[i + 1]!, pos[i + 2]!), w));
    const center = pts.reduce((a, p) => a.addInPlace(p), Vector3.Zero()).scale(1 / pts.length);
    // the normal: the way the glass is thinnest (its two widest ways, by their spread, crossed)
    const C = [0, 0, 0, 0, 0, 0, 0, 0, 0];
    for (const p of pts) {
        const d = [p.x - center.x, p.y - center.y, p.z - center.z];
        for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) C[i * 3 + j]! += d[i]! * d[j]!;
    }
    const widest = (M: number[], start: Vector3): { v: Vector3; l: number } => {
        let v = start.normalize();
        for (let k = 0; k < 60; k++) {
            const w = new Vector3(M[0]! * v.x + M[1]! * v.y + M[2]! * v.z, M[3]! * v.x + M[4]! * v.y + M[5]! * v.z, M[6]! * v.x + M[7]! * v.y + M[8]! * v.z);
            if (w.lengthSquared() < 1e-20) break;
            v = w.normalize();
        }
        const Mv = new Vector3(M[0]! * v.x + M[1]! * v.y + M[2]! * v.z, M[3]! * v.x + M[4]! * v.y + M[5]! * v.z, M[6]! * v.x + M[7]! * v.y + M[8]! * v.z);
        return { v, l: Vector3.Dot(v, Mv) };
    };
    const a = widest(C, new Vector3(0.6, 0.5, 0.62));
    const C2 = C.map((c, k) => c - a.l * a.v.asArray()[Math.floor(k / 3)]! * a.v.asArray()[k % 3]!);
    const b = widest(C2, Vector3.Cross(a.v, new Vector3(0.3, 0.9, 0.2)));
    const n = Vector3.Cross(a.v, b.v);
    if (n.lengthSquared() < 1e-12) return null;
    n.normalize();
    // into the mirror: away from the room
    if (Vector3.Dot(n, toward.subtract(center)) > 0) n.scaleInPlace(-1);
    return { plane: Plane.FromPositionAndNormal(center, n), center };
}

export function setupMirrors(scene: Scene, meshes: AbstractMesh[], her: () => AbstractMesh[], camera: Camera): Mirrors {
    const items: { mesh: AbstractMesh; texture: MirrorTexture }[] = [];
    let enabled = true;
    for (const mesh of meshes) {
        const at = planeOf(mesh, camera.position);
        if (!at) continue;
        const texture = new MirrorTexture(`study-mirror-${items.length}`, { ratio: 1 }, scene, true);
        texture.mirrorPlane = at.plane;
        texture.clearColor = new Color4(0, 0, 0, 0);
        texture.renderList = her();
        texture.refreshRate = 1;
        // smooth edges, like her own picture (WebGL 2: multisampled)
        texture.samples = 4;
        const mat = new ShaderMaterial(
            `study-mirror-${items.length}`,
            scene,
            { vertex: "studyMirror", fragment: "studyMirror" },
            { attributes: ["position"], uniforms: ["world", "viewProjection", "strength"], samplers: ["mirror"], needAlphaBlending: true }
        );
        mat.setTexture("mirror", texture);
        // a mirror gives back a little less light than comes in
        mat.setFloat("strength", 0.88);
        mat.backFaceCulling = false;
        mesh.material = mat;
        mesh.isPickable = false;
        mesh.isVisible = true;
        mesh.receiveShadows = false;
        // with her (her body in front of the glass hides her reflection), after her (it is see-through where she is not)
        mesh.renderingGroupId = 1;
        mesh.alphaIndex = 1000;
        items.push({ mesh, texture });
    }
    const showing = new Set<MirrorTexture>();
    return {
        count: items.length,
        update() {
            if (!items.length) return;
            const planes = Frustum.GetPlanes(scene.getTransformMatrix());
            for (const { mesh, texture } of items) {
                const on = enabled && mesh.isInFrustum(planes);
                mesh.setEnabled(on);
                if (on && !showing.has(texture)) {
                    texture.renderList = her();
                    scene.customRenderTargets.push(texture);
                    showing.add(texture);
                } else if (!on && showing.has(texture)) {
                    const i = scene.customRenderTargets.indexOf(texture);
                    if (i >= 0) scene.customRenderTargets.splice(i, 1);
                    showing.delete(texture);
                }
            }
        },
        setEnabled(on) {
            enabled = on;
        }
    };
}
