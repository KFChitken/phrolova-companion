// Her reflection in a mirror of the room (the dressing table's): the room's own picture already shows what the
// mirror reflects of the room; she is drawn live, so her reflection is too. Each mirror is a stand-in named 镜面
// (or mirror…), the shape of its glass: she is drawn a second time, seen from behind the glass (a mirror texture,
// only her and her things), and laid over the picture there where she is in it. Only while the mirror is in view.
// A washroom's mirror mists over when the room steams up (the steamy picture shows it misted): her reflection goes
// soft and faint in the mist, and where the mist is wiped off (by you with the mouse, or by her hand) the plain
// picture's clear mirror shows through; the mist comes back slowly while the room is still steamy.
import { Color4 } from "@babylonjs/core/Maths/math.color";
import { Frustum } from "@babylonjs/core/Maths/math.frustum";
import { Plane } from "@babylonjs/core/Maths/math.plane";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Effect } from "@babylonjs/core/Materials/effect";
import { ShaderMaterial } from "@babylonjs/core/Materials/shaderMaterial";
import { MirrorTexture } from "@babylonjs/core/Materials/Textures/mirrorTexture";
import { DynamicTexture } from "@babylonjs/core/Materials/Textures/dynamicTexture";
import type { Texture } from "@babylonjs/core/Materials/Textures/texture";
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
uniform vec3 center;
uniform vec3 axisU;
uniform vec3 axisV;
uniform vec2 size;
varying vec4 vClip;
varying vec2 vMir;
void main(void) {
    vec4 w = world * vec4(position, 1.0);
    vClip = viewProjection * w;
    vec3 d = w.xyz - center;
    vMir = vec2(dot(d, axisU) / size.x, dot(d, axisV) / size.y) + 0.5;
    gl_Position = vClip;
}`;
Effect.ShadersStore["studyMirrorFragmentShader"] = `
precision highp float;
varying vec4 vClip;
varying vec2 vMir;
uniform sampler2D mirror;
uniform sampler2D mask;
uniform sampler2D plate;
uniform float strength;
uniform float fog;
uniform float her;
uniform float hasPlate;
uniform mat4 plateMatrix;
void main(void) {
    // the mirror texture is drawn with the camera's own projection: the glass's place on screen is its place in it
    vec2 uv = vClip.xy / vClip.w * 0.5 + 0.5;
    float clear = fog > 0.001 ? texture2D(mask, vMir).r : 1.0;
    float f = fog * (1.0 - clear);
    // misted: her reflection soft and faint
    vec4 c = mix(texture2D(mirror, uv), texture2DLodEXT(mirror, uv, 4.0), clamp(f * 1.6, 0.0, 1.0));
    float a = c.a * her * (1.0 - 0.75 * f);
    vec3 P = vec3(0.0);
    float A = 0.0;
    // wiped clear: the plain picture's mirror over the misted one
    if (hasPlate > 0.5 && fog > 0.001) {
        float ra = fog * clear;
        P = texture2D(plate, (plateMatrix * vec4(uv, 1.0, 0.0)).xy).rgb * ra;
        A = ra;
    }
    P = c.rgb * strength * a + P * (1.0 - a);
    A = a + A * (1.0 - a);
    gl_FragColor = A > 0.0001 ? vec4(P / A, A) : vec4(0.0);
}`;

export interface Mirrors {
    readonly count: number;
    /** Call each frame before rendering: a mirror out of view is not drawn into. `dt` (s) brings the mist back */
    update(dt?: number): void;
    /** Her reflection on or off (asleep in bed far from the mirror it does not matter, but it costs a second her) */
    setEnabled(on: boolean): void;
    /** Her in the mirrors or not (out of it while she is behind the shower's glass), the mirrors still drawn */
    setHer(on: boolean): void;
    /**
     * Misted over as much as `level` (the steamy picture's share on screen), with the plain picture under it (its
     * texture and the matrix it is sampled through: wiped patches show it); `back` = how fast the mist returns (/s)
     */
    setFog(level: number, plate: Texture | null, back: number): void;
    /** Wipes the mist off round a point of the glass (world), `radius` world units; `soft` 0..1 a lighter touch */
    wipe(at: Vector3, radius: number, soft?: number): void;
    /** Wipes along a line from where the last stroke ended (a finger drawing), or starts one; null ends it */
    stroke(at: Vector3 | null, radius: number): void;
    /** The glass nearest a point of the screen (pixels), and the point on it (world), or null */
    glassAt(x: number, y: number): Vector3 | null;
    /** All misted again */
    resetFog(): void;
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

const MASK = 256;

export function setupMirrors(scene: Scene, meshes: AbstractMesh[], her: () => AbstractMesh[], camera: Camera): Mirrors {
    interface Item {
        mesh: AbstractMesh;
        texture: MirrorTexture;
        mat: ShaderMaterial;
        center: Vector3;
        u: Vector3;
        v: Vector3;
        size: [number, number];
        normal: Vector3;
        mask: DynamicTexture;
        dirty: boolean;
    }
    const items: Item[] = [];
    let enabled = true;
    let herOn = true;
    let fogLevel = 0;
    let fogBack = 0;
    let lastStroke: { item: Item; x: number; y: number } | null = null;
    let sinceUpload = 0;
    for (const mesh of meshes) {
        const at = planeOf(mesh, camera.position);
        if (!at) continue;
        // the glass's own frame (across it level, up it) and size, for the mist's mask
        const normal = at.plane.normal.clone();
        let u = Vector3.Cross(new Vector3(0, 1, 0), normal);
        if (u.lengthSquared() < 1e-6) u = new Vector3(1, 0, 0);
        u.normalize();
        const v = Vector3.Cross(normal, u).normalize();
        const pos = mesh.getVerticesData(VertexBuffer.PositionKind) ?? [];
        const w = mesh.computeWorldMatrix(true);
        let su = 1e-3;
        let sv = 1e-3;
        for (let i = 0; i < pos.length; i += 3) {
            const p = Vector3.TransformCoordinates(new Vector3(pos[i]!, pos[i + 1]!, pos[i + 2]!), w).subtract(at.center);
            su = Math.max(su, Math.abs(Vector3.Dot(p, u)) * 2);
            sv = Math.max(sv, Math.abs(Vector3.Dot(p, v)) * 2);
        }
        const mask = new DynamicTexture(`study-mirror-mist-${items.length}`, { width: MASK, height: MASK }, scene, false);
        const g = mask.getContext();
        g.fillStyle = "#000";
        g.fillRect(0, 0, MASK, MASK);
        mask.update();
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
            {
                attributes: ["position"],
                uniforms: ["world", "viewProjection", "strength", "center", "axisU", "axisV", "size", "fog", "her", "hasPlate", "plateMatrix"],
                samplers: ["mirror", "mask", "plate"],
                needAlphaBlending: true
            }
        );
        mat.setTexture("mirror", texture);
        mat.setTexture("mask", mask);
        mat.setTexture("plate", mask);
        mat.setVector3("center", at.center);
        mat.setVector3("axisU", u);
        mat.setVector3("axisV", v);
        mat.setVector2("size", { x: su, y: sv } as never);
        mat.setFloat("fog", 0);
        mat.setFloat("her", 1);
        mat.setFloat("hasPlate", 0);
        mat.setMatrix("plateMatrix", Matrix.Identity());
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
        items.push({ mesh, texture, mat, center: at.center, u, v, size: [su, sv], normal, mask, dirty: false });
    }
    const showing = new Set<MirrorTexture>();
    /** A point of the glass (world) as a place on its mask (pixels), if it is on that glass */
    const onMask = (it: Item, p: Vector3): { x: number; y: number } | null => {
        const d = p.subtract(it.center);
        const a = Vector3.Dot(d, it.u) / it.size[0] + 0.5;
        const b = Vector3.Dot(d, it.v) / it.size[1] + 0.5;
        if (a < -0.2 || a > 1.2 || b < -0.2 || b > 1.2 || Math.abs(Vector3.Dot(d, it.normal)) > Math.max(it.size[0], it.size[1])) return null;
        // the mask is drawn upside down from the texture (a canvas's top row is the texture's top)
        return { x: a * MASK, y: (1 - b) * MASK };
    };
    const dab = (it: Item, x: number, y: number, r: number, soft: number): void => {
        const g = it.mask.getContext();
        const grad = g.createRadialGradient(x, y, 0, x, y, r);
        grad.addColorStop(0, `rgba(255,255,255,${0.9 * (1 - soft * 0.6)})`);
        grad.addColorStop(0.6, `rgba(255,255,255,${0.6 * (1 - soft * 0.6)})`);
        grad.addColorStop(1, "rgba(255,255,255,0)");
        g.fillStyle = grad;
        g.beginPath();
        g.arc(x, y, r, 0, Math.PI * 2);
        g.fill();
        it.dirty = true;
    };
    const radiusPx = (it: Item, radius: number): number => Math.max(2, (radius / Math.max(it.size[0], it.size[1])) * MASK);
    return {
        count: items.length,
        update(dt = 0) {
            if (!items.length) return;
            // the mist comes back over the wiped patches while the room is steamy
            sinceUpload += dt;
            if (fogLevel > 0.001 && fogBack > 0 && dt > 0) {
                for (const it of items) {
                    const g = it.mask.getContext();
                    g.fillStyle = `rgba(0,0,0,${Math.min(1, fogBack * dt)})`;
                    g.fillRect(0, 0, MASK, MASK);
                    it.dirty = true;
                }
            }
            if (sinceUpload >= 0.08) {
                sinceUpload = 0;
                for (const it of items) {
                    if (!it.dirty) continue;
                    it.mask.update();
                    it.dirty = false;
                }
            }
            const planes = Frustum.GetPlanes(scene.getTransformMatrix());
            for (const { mesh, texture } of items) {
                const on = enabled && mesh.isInFrustum(planes);
                mesh.setEnabled(on);
                if (on && !showing.has(texture)) {
                    texture.renderList = herOn ? her() : [];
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
        },
        setHer(on) {
            if (on === herOn) return;
            herOn = on;
            for (const it of items) {
                it.mat.setFloat("her", on ? 1 : 0);
                it.texture.renderList = on ? her() : [];
            }
        },
        setFog(level, plate, back) {
            fogLevel = Math.max(0, Math.min(1, level));
            fogBack = back;
            for (const it of items) {
                it.mat.setFloat("fog", fogLevel);
                it.mat.setFloat("hasPlate", plate ? 1 : 0);
                if (plate) {
                    it.mat.setTexture("plate", plate);
                    it.mat.setMatrix("plateMatrix", plate.getTextureMatrix());
                }
            }
        },
        wipe(at, radius, soft = 0) {
            for (const it of items) {
                const m = onMask(it, at);
                if (m) dab(it, m.x, m.y, radiusPx(it, radius), soft);
            }
        },
        stroke(at, radius) {
            if (!at) {
                lastStroke = null;
                return;
            }
            for (const it of items) {
                const m = onMask(it, at);
                if (!m) continue;
                const r = radiusPx(it, radius);
                const from = lastStroke && lastStroke.item === it ? lastStroke : m;
                const n = Math.max(1, Math.ceil(Math.hypot(m.x - from.x, m.y - from.y) / (r * 0.4)));
                for (let k = 1; k <= n; k++) dab(it, from.x + ((m.x - from.x) * k) / n, from.y + ((m.y - from.y) * k) / n, r, 0);
                lastStroke = { item: it, x: m.x, y: m.y };
            }
        },
        glassAt(x, y) {
            const ray = scene.createPickingRay(x, y, Matrix.Identity(), camera);
            let best: Vector3 | null = null;
            let bestT = Infinity;
            for (const it of items) {
                const den = Vector3.Dot(ray.direction, it.normal);
                if (Math.abs(den) < 1e-6) continue;
                const t = Vector3.Dot(it.center.subtract(ray.origin), it.normal) / den;
                if (t <= 0 || t >= bestT) continue;
                const p = ray.origin.add(ray.direction.scale(t));
                const d = p.subtract(it.center);
                if (Math.abs(Vector3.Dot(d, it.u)) > it.size[0] / 2 || Math.abs(Vector3.Dot(d, it.v)) > it.size[1] / 2) continue;
                best = p;
                bestT = t;
            }
            return best;
        },
        resetFog() {
            for (const it of items) {
                const g = it.mask.getContext();
                g.fillStyle = "#000";
                g.fillRect(0, 0, MASK, MASK);
                it.dirty = true;
            }
        }
    };
}
