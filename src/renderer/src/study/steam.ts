// The washroom's shower, as you see it from outside: frosted glass, and her behind it only as a soft blur. She is
// never drawn sharp while she is in there: main.ts takes her out of the camera's sight (her layer mask) and out of
// the mirror and the shadows; here she is drawn alone into a small picture of her own, and the glass's stand-ins
// (磨砂…) lay that picture over the room's, blurred a long way (never less than a set minimum, whatever the window
// size), its colours muted toward the glass's own milky light. On the glass too: the water falling behind it, drops
// on it, and the mist that comes up on it as the room steams up (with clear runs where drops slid down).
// The room's steamed-up pictures (a lighting's steam twin, see study.ts) are laid over the plain ones by how steamy
// the room is, on a layer of their own: the steam comes up over a couple of minutes and clears slowly.
import { Color4 } from "@babylonjs/core/Maths/math.color";
import { Frustum } from "@babylonjs/core/Maths/math.frustum";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Effect } from "@babylonjs/core/Materials/effect";
import { ShaderMaterial } from "@babylonjs/core/Materials/shaderMaterial";
import { RenderTargetTexture } from "@babylonjs/core/Materials/Textures/renderTargetTexture";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import { Layer } from "@babylonjs/core/Layers/layer";
import type { Camera } from "@babylonjs/core/Cameras/camera";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { Scene } from "@babylonjs/core/scene";

import { toLocalUrl } from "../stage";

export const isFrosted = (m: AbstractMesh): boolean => /^(磨砂|frosted)/i.test(m.name) || /^(磨砂|frosted)/i.test(m.parent?.name ?? "");

/** Her layer while she is behind the glass: no camera draws it (the cameras see 0x0FFFFFFF) */
export const HIDDEN_LAYER = 0x10000000;

/** The blur's radius on screen (a fraction of the window's height) and the coarsest detail she can show */
const BLUR = 0.045;
const MIN_LOD = 3.5;

Effect.ShadersStore["studyFrostedVertexShader"] = `
precision highp float;
attribute vec3 position;
uniform mat4 world;
uniform mat4 viewProjection;
uniform vec3 origin;
uniform vec3 axisU;
uniform vec3 axisV;
uniform vec2 size;
varying vec4 vClip;
varying vec2 vPane;
void main(void) {
    vec4 w = world * vec4(position, 1.0);
    vClip = viewProjection * w;
    vec3 d = w.xyz - origin;
    vPane = vec2(dot(d, axisU) / size.x, dot(d, axisV) / size.y);
    gl_Position = vClip;
}`;
Effect.ShadersStore["studyFrostedFragmentShader"] = `
precision highp float;
varying vec4 vClip;
varying vec2 vPane;
uniform sampler2D her;
uniform float aspect;
uniform float lod;
uniform float blur;
uniform float show;
uniform float time;
uniform float water;
uniform float steam;
uniform float wet;
uniform float headU;
uniform vec2 size;
uniform vec3 tint;

float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
}
// premultiplied "over"
void over(inout vec3 P, inout float A, vec3 c, float a) {
    P = c * a + P * (1.0 - a);
    A = a + A * (1.0 - a);
}
void main(void) {
    vec2 uv = vClip.xy / vClip.w * 0.5 + 0.5;
    vec3 P = vec3(0.0);
    float A = 0.0;

    // her, far out of focus: a wide ring of samples over a coarse level of her picture
    if (show > 0.001) {
        vec4 acc = vec4(0.0);
        for (int i = 0; i < 16; i++) {
            float fi = float(i);
            float r = sqrt((fi + 0.5) / 16.0) * blur;
            float a = fi * 2.39996;
            vec2 o = vec2(cos(a) * r / aspect, sin(a) * r);
            acc += texture2DLodEXT(her, uv + o, lod);
        }
        acc /= 16.0;
        float a = acc.a;
        vec3 c = a > 0.002 ? acc.rgb / a : tint;
        float l = dot(c, vec3(0.299, 0.587, 0.114));
        // muted, and a little darker than the milky glass round her, so her shape reads through it even steamed up
        c = mix(c, vec3(l), 0.5);
        c = mix(c, tint * (0.38 + 0.5 * l), 0.45);
        float shape = smoothstep(0.02, 0.6, a);
        over(P, A, c, shape * show * mix(0.78, 0.6, steam));
    }

    // the water falling behind the glass, under the shower head: faint bright streaks running down
    if (water > 0.001 && headU > -0.5) {
        float dx = (vPane.x - headU) * size.x / 2.2;
        float band = exp(-dx * dx);
        float n = noise(vec2(vPane.x * size.x * 4.0, vPane.y * size.y * 0.35 + time * 14.0));
        float n2 = noise(vec2(vPane.x * size.x * 7.0 + 3.0, vPane.y * size.y * 0.5 + time * 19.0));
        float streak = band * (smoothstep(0.62, 0.95, n) * 0.6 + smoothstep(0.7, 0.98, n2) * 0.4) * water * smoothstep(0.0, 0.25, vPane.y);
        over(P, A, vec3(0.97, 0.98, 1.0), streak * 0.4);
    }

    // mist on the glass as the room steams up, cleared in runs where drops have slid down
    vec2 q = vPane * size;
    float run = smoothstep(0.82, 0.97, noise(vec2(q.x * 3.2, q.y * 0.08 + floor(q.x * 3.2) * 7.0)));
    float film = steam * (0.22 + 0.06 * noise(q * 0.9)) * (1.0 - 0.85 * run);
    over(P, A, vec3(0.93, 0.94, 0.94), film);

    // drops on the glass: little bright beads (a cell of ~3 cm each, one bead in some), now and then one running
    if (wet > 0.001) {
        vec2 cell = q / 0.4;
        vec2 id = floor(cell);
        float h = hash(id);
        if (h > 0.55) {
            vec2 c = vec2(0.5 + 0.35 * (hash(id + 3.1) - 0.5), fract(0.5 + 0.35 * (hash(id + 7.7) - 0.5) - (h > 0.93 ? time * 0.25 * (h - 0.9) * 10.0 : 0.0)));
            vec2 d = fract(cell) - c;
            float r = 0.12 + 0.12 * hash(id + 1.3);
            float bead = smoothstep(r, r * 0.5, length(d * vec2(1.0, 0.8)));
            float glint = smoothstep(r * 0.45, 0.0, length(d - vec2(-0.25, 0.25) * r));
            over(P, A, vec3(0.45, 0.47, 0.48), bead * 0.35 * wet);
            over(P, A, vec3(1.0), glint * 0.8 * wet);
        }
    }
    gl_FragColor = A > 0.0001 ? vec4(P / A, A) : vec4(0.0);
}`;

export interface Frosted {
    readonly count: number;
    /**
     * Each frame: whether she is behind the glass (her picture drawn and laid over it), how hard the water runs
     * (0..1), how steamy it is (0..1), how wet the glass is (0..1), where the shower head is (world), her clock (s)
     */
    update(state: { her: boolean; water: number; steam: number; wet: number; head: Vector3 | null; time: number }): void;
    /** The window's size changed: her small picture follows it */
    resize(): void;
}

export function setupFrosted(scene: Scene, panes: AbstractMesh[], her: () => AbstractMesh[], camera: Camera): Frosted {
    const engine = scene.getEngine();
    const make = (): RenderTargetTexture => {
        const w = Math.max(64, Math.round(engine.getRenderWidth() / 2));
        const h = Math.max(64, Math.round(engine.getRenderHeight() / 2));
        const t = new RenderTargetTexture("study-behind-glass", { width: w, height: h }, scene, true);
        t.clearColor = new Color4(0, 0, 0, 0);
        t.activeCamera = camera;
        t.refreshRate = 1;
        t.updateSamplingMode(Texture.TRILINEAR_SAMPLINGMODE);
        return t;
    };
    let rtt = make();
    let rendering = false;
    const items: { mesh: AbstractMesh; mat: ShaderMaterial; origin: Vector3; u: Vector3; v: Vector3; size: [number, number] }[] = [];
    for (const mesh of panes) {
        const pos = mesh.getVerticesData(VertexBuffer.PositionKind);
        if (!pos || pos.length < 9) continue;
        const w = mesh.computeWorldMatrix(true);
        const pts: Vector3[] = [];
        for (let i = 0; i < pos.length; i += 3) pts.push(Vector3.TransformCoordinates(new Vector3(pos[i]!, pos[i + 1]!, pos[i + 2]!), w));
        // the pane's own frame: up, and across it (level)
        const lo = pts.reduce((a, p) => Vector3.Minimize(a, p), pts[0]!.clone());
        const hi = pts.reduce((a, p) => Vector3.Maximize(a, p), pts[0]!.clone());
        const ext = hi.subtract(lo);
        const u = ext.x >= ext.z ? new Vector3(1, 0, 0) : new Vector3(0, 0, 1);
        const v = new Vector3(0, 1, 0);
        const origin = new Vector3(lo.x, lo.y, lo.z);
        const size: [number, number] = [Math.max(1e-3, ext.x >= ext.z ? ext.x : ext.z), Math.max(1e-3, ext.y)];
        const mat = new ShaderMaterial(
            `study-frosted-${items.length}`,
            scene,
            { vertex: "studyFrosted", fragment: "studyFrosted" },
            {
                attributes: ["position"],
                uniforms: ["world", "viewProjection", "origin", "axisU", "axisV", "size", "aspect", "lod", "blur", "show", "time", "water", "steam", "wet", "headU", "tint"],
                samplers: ["her"],
                needAlphaBlending: true
            }
        );
        mat.setVector3("origin", origin);
        mat.setVector3("axisU", u);
        mat.setVector3("axisV", v);
        mat.setVector2("size", { x: size[0], y: size[1] } as never);
        mat.setVector3("tint", new Vector3(0.86, 0.8, 0.72));
        mat.setTexture("her", rtt);
        mat.backFaceCulling = false;
        mat.disableDepthWrite = true;
        mesh.material = mat;
        mesh.isPickable = false;
        mesh.isVisible = true;
        mesh.receiveShadows = false;
        mesh.renderingGroupId = 1;
        mesh.alphaIndex = 900;
        items.push({ mesh, mat, origin, u, v, size });
    }
    const start = (on: boolean): void => {
        if (on === rendering) return;
        rendering = on;
        if (on) {
            rtt.renderList = her();
            scene.customRenderTargets.push(rtt);
        } else {
            const i = scene.customRenderTargets.indexOf(rtt);
            if (i >= 0) scene.customRenderTargets.splice(i, 1);
        }
    };
    return {
        count: items.length,
        update(st) {
            if (!items.length) return;
            const planes = Frustum.GetPlanes(scene.getTransformMatrix());
            const seen = items.some((it) => it.mesh.isInFrustum(planes));
            start(st.her && seen);
            const h = engine.getRenderHeight() || 1;
            const aspect = (engine.getRenderWidth() || 1) / h;
            // a coarse enough level of her picture that her outline is all there is, at any window size
            const lod = Math.max(MIN_LOD, Math.log2(Math.max(1, rtt.getSize().height) / 90));
            for (const it of items) {
                const m = it.mat;
                m.setFloat("aspect", aspect);
                m.setFloat("lod", lod);
                m.setFloat("blur", BLUR);
                m.setFloat("show", rendering ? 1 : 0);
                m.setFloat("time", st.time);
                m.setFloat("water", st.water);
                m.setFloat("steam", st.steam);
                m.setFloat("wet", st.wet);
                // where along this pane the water falls (the shower head's place across it), or none
                let headU = -1;
                if (st.head) {
                    const d = st.head.subtract(it.origin);
                    const along = Vector3.Dot(d, it.u) / it.size[0];
                    const n = Vector3.Cross(it.u, it.v);
                    // only the panes that are in front of it (the side one sees it from the side: no column)
                    if (along > -0.2 && along < 1.2 && Math.abs(Vector3.Dot(d, n)) < it.size[0] * 1.2) headU = along;
                }
                m.setFloat("headU", headU);
                it.mesh.setEnabled(rendering || st.water > 0.001 || st.steam > 0.001 || st.wet > 0.001);
            }
        },
        resize() {
            const was = rendering;
            start(false);
            rtt.dispose();
            rtt = make();
            for (const it of items) it.mat.setTexture("her", rtt);
            start(was);
        }
    };
}

/** The room's steamed-up picture over the plain one, as steamy as the room is (its own layer, above the plates) */
export interface SteamLayer {
    /** The steamy picture for this view and hour (null: the room has none) */
    show(file: string | null): Promise<void>;
    setLevel(a: number): void;
    fit(scale: [number, number], offset: [number, number]): void;
    readonly level: number;
    /** Keeps it over the plates (a new plate is added after it): each frame */
    keepOnTop(): void;
}

export function createSteamLayer(scene: Scene, dir: string): SteamLayer {
    const layer = new Layer("study-steam", null, scene, true);
    layer.color = new Color4(1, 1, 1, 0);
    layer.isEnabled = false;
    let current: string | null = null;
    let level = 0;
    let scale: [number, number] = [1, 1];
    let offset: [number, number] = [0, 0];
    const applyFit = (): void => {
        const t = layer.texture;
        if (!(t instanceof Texture)) return;
        t.uScale = scale[0];
        t.vScale = scale[1];
        t.uOffset = offset[0];
        t.vOffset = offset[1];
    };
    return {
        get level() {
            return level;
        },
        async show(file) {
            if (file === current) return;
            current = file;
            if (!file) {
                layer.texture?.dispose();
                layer.texture = null;
                layer.isEnabled = false;
                return;
            }
            const url = toLocalUrl(dir.replace(/[\\/]+$/, "") + "/" + file);
            const tex = await new Promise<Texture | null>((resolve) => {
                const t: Texture = new Texture(url, scene, { noMipmap: false, invertY: true, onLoad: () => resolve(t), onError: () => resolve(null) });
            });
            if (current !== file) {
                tex?.dispose();
                return;
            }
            layer.texture?.dispose();
            layer.texture = tex;
            applyFit();
            layer.isEnabled = !!tex && level > 0.001;
        },
        setLevel(a) {
            level = Math.max(0, Math.min(1, a));
            layer.color.a = level;
            layer.isEnabled = !!layer.texture && level > 0.001;
        },
        fit(s, o) {
            scale = s;
            offset = o;
            applyFit();
        },
        keepOnTop() {
            const i = scene.layers.indexOf(layer);
            if (i >= 0 && i !== scene.layers.length - 1) {
                scene.layers.splice(i, 1);
                scene.layers.push(layer);
            }
        }
    };
}

/** The texture matrix a layer samples a plate through (screen 0..1 → picture), for shaders that sample the plate too */
export function plateMatrix(t: Texture | null): Matrix {
    return t ? t.getTextureMatrix() : Matrix.Identity();
}
