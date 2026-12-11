// The study's room: a picture rendered in Blender (still or a looping video) behind everything, a camera that
// matches the one it was rendered with, the furniture's stand-ins (invisible: they hide whatever of her is behind
// the desk and the chair, and catch her shadow), and her lights, taken from the scene's own lamps so she is lit
// like the room. A film layer (grain, vignette) goes over the whole picture so she and the room look like one image.
import "@babylonjs/core/Lights/Shadows/shadowGeneratorSceneComponent";
import "@babylonjs/core/Layers/layerSceneComponent";

import { Camera } from "@babylonjs/core/Cameras/camera";
import type { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import type { AbstractEngine } from "@babylonjs/core/Engines/abstractEngine";
import type { Engine } from "@babylonjs/core/Engines/engine";
import { Layer } from "@babylonjs/core/Layers/layer";
import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import type { Light } from "@babylonjs/core/Lights/light";
import { PointLight } from "@babylonjs/core/Lights/pointLight";
import { ShadowGenerator } from "@babylonjs/core/Lights/Shadows/shadowGenerator";
import { SpotLight } from "@babylonjs/core/Lights/spotLight";
import { Material } from "@babylonjs/core/Materials/material";
import type { MaterialDefines } from "@babylonjs/core/Materials/materialDefines";
import { MaterialPluginBase } from "@babylonjs/core/Materials/materialPluginBase";
import { ShaderLanguage } from "@babylonjs/core/Materials/shaderLanguage";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import type { UniformBuffer } from "@babylonjs/core/Materials/uniformBuffer";
import { Effect } from "@babylonjs/core/Materials/effect";
import type { BaseTexture } from "@babylonjs/core/Materials/Textures/baseTexture";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import { VideoTexture } from "@babylonjs/core/Materials/Textures/videoTexture";
import { Color3, Color4 } from "@babylonjs/core/Maths/math.color";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { PostProcess } from "@babylonjs/core/PostProcesses/postProcess";
import type { Scene } from "@babylonjs/core/scene";

import {
    blenderDir,
    blenderPoint,
    cameraPose,
    coverFit,
    cropFit,
    keyLight,
    lightAt,
    lightPose,
    LOOK_DAY,
    lightsFor,
    type LookTuning,
    type StudyLight,
    type StudyPrefs,
    type StudyScene,
    type StudyVariant,
    type StudyView,
    type V3,
    verticalFov
} from "../../../shared/study";
import { toLocalUrl } from "../stage";

const VIDEO = /\.(mp4|m4v|mov|webm)$/i;

// ---------- the camera ----------

/**
 * Puts the camera where the picture was rendered from; returns the part of the picture this window shows. With
 * `crop` (the corner window) it shows just that part of the picture round her: the camera keeps the picture's own
 * field of view and its view is squeezed onto the window the same way.
 */
export function placeCamera(
    camera: FreeCamera,
    view: StudyView,
    plateW: number,
    plateH: number,
    viewW: number,
    viewH: number,
    crop?: { center: [number, number]; height: number } | null
): ReturnType<typeof coverFit> {
    const pose = cameraPose(view.camera);
    camera.position.set(...pose.pos);
    camera.upVector = new Vector3(...pose.up);
    camera.setTarget(new Vector3(pose.pos[0] + pose.forward[0] * 10, pose.pos[1] + pose.forward[1] * 10, pose.pos[2] + pose.forward[2] * 10));
    const vfov = verticalFov(view.camera, view.width, view.height);
    camera.fovMode = Camera.FOVMODE_VERTICAL_FIXED;
    camera.minZ = 0.5;
    camera.maxZ = 4000;
    if (!crop) {
        camera.unfreezeProjectionMatrix();
        const fit = coverFit(plateW, plateH, viewW, viewH, vfov);
        camera.fov = fit.fov;
        return fit;
    }
    const fit = cropFit(plateW, plateH, viewW, viewH, vfov, crop.center, crop.height);
    camera.fov = vfov;
    const engine = camera.getEngine();
    const reverse = engine.useReverseDepthBuffer;
    const full = new Matrix();
    const perspective = camera.getScene().useRightHandedSystem ? Matrix.PerspectiveFovRHToRef : Matrix.PerspectiveFovLHToRef;
    perspective(vfov, plateW / plateH, reverse ? camera.maxZ : camera.minZ, reverse ? camera.minZ : camera.maxZ, full, true, engine.isNDCHalfZRange, 0, reverse);
    const [sx, sy, tx, ty] = fit.clip;
    camera.freezeProjectionMatrix(full.multiply(Matrix.FromValues(sx, 0, 0, 0, 0, sy, 0, 0, 0, 0, 1, 0, tx, ty, 0, 1)));
    return fit;
}

// ---------- the picture behind ----------

export interface Backdrop {
    /** Shows a plate (fades from the one before); resolves once it is loaded */
    show(file: string, ms?: number): Promise<void>;
    /** Matches the picture to the window (cover: fills it, cropping the sides or the top and bottom) */
    fit(scale: [number, number], offset: [number, number]): void;
    /** Size of the current picture (pixels) */
    readonly size: [number, number];
    /** Pause / resume a video (away from the window: no decoding) */
    setPlaying(on: boolean): void;
    /** The current picture's average colour (for her ambient light), linear 0..1 */
    readonly average: Color3;
    readonly current: string | null;
    /** The picture on top now (a washroom's mirror shows it where its mist is wiped off) */
    readonly texture: Texture | null;
    /** The picture on top now as an image or a video, to draw from (the room's light round her) */
    readonly source: CanvasImageSource | null;
}

/**
 * The room's picture behind her. `make` may give the layer a still picture is drawn with (a roof terrace's, whose
 * sea moves: deck.ts); a plain one otherwise
 */
export function createBackdrop(scene: Scene, dir: string, make?: (name: string, file: string) => Layer | null): Backdrop {
    const layers: Layer[] = [];
    let size: [number, number] = [1920, 1080];
    let scale: [number, number] = [1, 1];
    let offset: [number, number] = [0, 0];
    let current: string | null = null;
    let average = new Color3(0.2, 0.2, 0.2);
    const sources = new Map<Layer, CanvasImageSource>();
    const url = (file: string): string => toLocalUrl(dir.replace(/[\\/]+$/, "") + "/" + file);

    // The layer stays over the whole window: its own scale and offset move the quad on the screen (the picture is
    // still sampled at the screen's place, so a narrower window got black bars), the texture's crop the picture
    const applyFit = (l: Layer): void => {
        l.scale.set(1, 1);
        l.offset.set(0, 0);
        const t = l.texture;
        if (!(t instanceof Texture)) return;
        t.uScale = scale[0];
        t.vScale = scale[1];
        t.uOffset = offset[0];
        t.vOffset = offset[1];
    };

    /** Average colour of an image or a video frame (a 16×9 copy) */
    const averageOf = (src: CanvasImageSource): Color3 => {
        const c = document.createElement("canvas");
        c.width = 16;
        c.height = 9;
        const g = c.getContext("2d");
        if (!g) return average;
        try {
            g.drawImage(src, 0, 0, 16, 9);
            const d = g.getImageData(0, 0, 16, 9).data;
            let r = 0;
            let gg = 0;
            let b = 0;
            for (let i = 0; i < d.length; i += 4) {
                r += d[i]!;
                gg += d[i + 1]!;
                b += d[i + 2]!;
            }
            const n = d.length / 4;
            return new Color3(r / n / 255, gg / n / 255, b / n / 255).toLinearSpace();
        } catch {
            return average;
        }
    };

    return {
        get size() {
            return size;
        },
        get average() {
            return average;
        },
        get current() {
            return current;
        },
        get texture() {
            const t = layers[layers.length - 1]?.texture;
            return t instanceof Texture ? t : null;
        },
        get source() {
            const l = layers[layers.length - 1];
            return (l && sources.get(l)) ?? null;
        },
        async show(file, ms = 2500) {
            if (file === current) return;
            current = file;
            const name = `plate-${layers.length}`;
            const layer = (VIDEO.test(file) ? null : make?.(name, file)) ?? new Layer(name, null, scene, true);
            layer.color = new Color4(1, 1, 1, layers.length ? 0 : 1);
            if (VIDEO.test(file)) {
                const tex = new VideoTexture(`plate-video`, url(file), scene, false, false, Texture.TRILINEAR_SAMPLINGMODE, { autoPlay: true, loop: true, muted: true, autoUpdateTexture: true });
                layer.texture = tex;
                await new Promise<void>((resolve) => {
                    const v = tex.video;
                    if (v.readyState >= 2) return resolve();
                    v.addEventListener("loadeddata", () => resolve(), { once: true });
                    v.addEventListener("error", () => resolve(), { once: true });
                });
                size = [tex.video.videoWidth || size[0], tex.video.videoHeight || size[1]];
                average = averageOf(tex.video);
                sources.set(layer, tex.video);
            } else {
                const tex = await new Promise<Texture>((resolve, reject) => {
                    const t: Texture = new Texture(url(file), scene, { noMipmap: false, invertY: true, onLoad: () => resolve(t), onError: (m) => reject(new Error(m ?? file)) });
                });
                layer.texture = tex;
                size = [tex.getSize().width || size[0], tex.getSize().height || size[1]];
                const img = new Image();
                // (served with CORS: a canvas can read it back, for its average and the light round her)
                img.crossOrigin = "anonymous";
                img.src = url(file);
                await img.decode().catch(() => undefined);
                if (img.naturalWidth) {
                    average = averageOf(img);
                    sources.set(layer, img);
                }
            }
            // a newer picture was asked for while this one loaded (a cut right after a change of light): that one wins
            if (current !== file) {
                const t = layer.texture;
                if (t instanceof VideoTexture) t.video.pause();
                t?.dispose();
                layer.dispose();
                return;
            }
            applyFit(layer);
            layers.push(layer);
            if (layers.length === 1) return;
            // cross-fade, then drop the old one
            const old = layers.slice(0, -1);
            const start = performance.now();
            await new Promise<void>((resolve) => {
                const step = (): void => {
                    const k = ms <= 0 ? 1 : Math.min(1, (performance.now() - start) / ms);
                    layer.color.a = k;
                    if (k < 1) requestAnimationFrame(step);
                    else resolve();
                };
                step();
            });
            for (const l of old) {
                const t = l.texture;
                if (t instanceof VideoTexture) t.video.pause();
                t?.dispose();
                l.dispose();
                sources.delete(l);
                layers.splice(layers.indexOf(l), 1);
            }
        },
        fit(s, o) {
            scale = s;
            offset = o;
            for (const l of layers) applyFit(l);
        },
        setPlaying(on) {
            for (const l of layers) {
                const t = l.texture;
                if (t instanceof VideoTexture) {
                    if (on) void t.video.play().catch(() => undefined);
                    else t.video.pause();
                }
            }
        }
    };
}

// ---------- the furniture's stand-ins ----------

/**
 * The lamp her shadow comes from, for the stand-ins to work out how much of the light at each spot of the room
 * is that lamp's (the room's picture already has all the light in it: her shadow can only take away that part).
 */
export interface ShadowLamp {
    /** 0 spot, 1 point, 2 area, 3 sun */
    kind: number;
    /** app space */
    pos: Vector3;
    /** the way it shines (app space); for a sun, the way its light travels */
    dir: Vector3;
    /** cos of half the spot's cone */
    cosHalf: number;
    /** how far (in cos) inside the cone's edge the spot reaches full strength (Blender's spot blend) */
    soft: number;
    /** watts (W/m² for a sun) */
    energy: number;
    /** how much light the other lamps give, near her (same units as the lamp's, W/m²) */
    other: number;
}

const CATCHER_KIND: Record<StudyLight["type"], number> = { SPOT: 0, POINT: 1, AREA: 2, SUN: 3 };

/** The lamp as the stand-ins need it, and how much the other lamps give at `at` (Blender space) */
export function shadowLamp(key: StudyLight, others: StudyLight[], at: V3): ShadowLamp {
    const { pos, dir } = lightPose(key);
    const cosHalf = Math.cos(key.spotSize / 2);
    const keyE = lightAt(key, at);
    const other = others.reduce((sum, l) => sum + lightAt(l, at), 0);
    return {
        kind: CATCHER_KIND[key.type],
        pos: new Vector3(...blenderPoint(pos)),
        dir: new Vector3(...blenderDir(dir)).normalize(),
        cosHalf,
        soft: (1 - cosHalf) * Math.max(0, Math.min(1, key.spotBlend)),
        energy: key.energy,
        // never nothing: there is always some light bounced round the room
        other: Math.max(other, keyE * 0.04, 1e-4)
    };
}

/**
 * Turns a stand-in into a shadow catcher: it draws nothing but a darkening where her shadow falls, as dark as
 * the lamp's share of the light there (her shadow on the desk under the lamp is deep; on the floor far from it,
 * where the other lamps and the bounced light do most of the lighting, it all but goes).
 */
/** The most body parts (capsules) the stand-ins darken under her */
export const MAX_CAPSULES = 20;

class ShadowCatcherPlugin extends MaterialPluginBase {
    lamp: ShadowLamp | null = null;
    strength = 0.6;
    /** how dark her body makes what it nearly touches (the light bounced round the room that she keeps off) */
    contact = 0.75;
    tint = new Color3(0.035, 0.022, 0.02);
    /** per capsule: (end a, radius), (end b, 0), in app space */
    capsules = new Float32Array(MAX_CAPSULES * 8);
    capsuleCount = 0;
    /** The room's share map for the key lamp (see `setShareMap`), and the picture's fit to the window */
    shareMap: Texture | null = null;
    fit: [number, number, number, number] = [1, 1, 0, 0];

    constructor(material: Material) {
        super(material, "StudyShadowCatcher", 300, { CUSTOMUSERLIGHTING: false, SC_SHAREMAP: false }, true, true);
    }

    setShareMap(t: Texture | null): void {
        const had = !!this.shareMap;
        this.shareMap = t;
        if (had !== !!t) this.markAllDefinesAsDirty();
    }

    override getClassName(): string {
        return "StudyShadowCatcherPlugin";
    }

    override isCompatible(shaderLanguage: ShaderLanguage): boolean {
        return shaderLanguage === ShaderLanguage.GLSL;
    }

    override prepareDefines(defines: MaterialDefines): void {
        defines["CUSTOMUSERLIGHTING"] = true;
        defines["SC_SHAREMAP"] = !!this.shareMap;
    }

    override isReadyForSubMesh(): boolean {
        return !this.shareMap || this.shareMap.isReady();
    }

    override getSamplers(samplers: string[]): void {
        samplers.push("scShareMap");
    }

    override getActiveTextures(active: BaseTexture[]): void {
        if (this.shareMap) active.push(this.shareMap);
    }

    override hasTexture(t: BaseTexture): boolean {
        return t === this.shareMap;
    }

    override getUniforms(): { ubo: { name: string; size: number; type: string; arraySize?: number }[]; fragment: string } {
        return {
            ubo: [
                { name: "scLamp", size: 4, type: "vec4" }, // xyz position, w kind
                { name: "scDir", size: 4, type: "vec4" }, // xyz direction, w cos(half cone)
                { name: "scLight", size: 4, type: "vec4" }, // x soft edge, y energy, z the other lamps, w strength
                { name: "scTint", size: 4, type: "vec4" }, // rgb the shadow's colour, w how many capsules
                { name: "scContact", size: 4, type: "vec4" }, // x how dark her contact shadow is
                { name: "scMap", size: 4, type: "vec4" }, // the picture's fit: xy scale, zw offset
                { name: "scView", size: 4, type: "vec4" }, // xy 1 / the drawing size in pixels
                { name: "scCaps", size: 4, type: "vec4", arraySize: MAX_CAPSULES * 2 }
            ],
            fragment: `uniform vec4 scLamp;\nuniform vec4 scDir;\nuniform vec4 scLight;\nuniform vec4 scTint;\nuniform vec4 scContact;\nuniform vec4 scMap;\nuniform vec4 scView;\nuniform vec4 scCaps[${MAX_CAPSULES * 2}];\n`
        };
    }

    override bindForSubMesh(uniformBuffer: UniformBuffer, _scene: Scene, engine: AbstractEngine): void {
        const l = this.lamp;
        // no lamp: nothing to darken
        const strength = l ? this.strength : 0;
        const pos = l?.pos ?? Vector3.Zero();
        const dir = l?.dir ?? new Vector3(0, -1, 0);
        uniformBuffer.updateFloat4("scLamp", pos.x, pos.y, pos.z, l?.kind ?? 1);
        uniformBuffer.updateFloat4("scDir", dir.x, dir.y, dir.z, l?.cosHalf ?? -1);
        uniformBuffer.updateFloat4("scLight", l?.soft ?? 0, l?.energy ?? 1, l?.other ?? 1, strength);
        uniformBuffer.updateFloat4("scTint", this.tint.r, this.tint.g, this.tint.b, this.capsuleCount);
        uniformBuffer.updateFloat4("scContact", this.contact * (this.strength > 0 || l ? 1 : 0), 0, 0, 0);
        uniformBuffer.updateFloatArray("scCaps", this.capsules);
        uniformBuffer.updateFloat4("scMap", this.fit[0], this.fit[1], this.fit[2], this.fit[3]);
        uniformBuffer.updateFloat4("scView", 1 / Math.max(1, engine.getRenderWidth()), 1 / Math.max(1, engine.getRenderHeight()), 0, 0);
        if (this.shareMap) uniformBuffer.setTexture("scShareMap", this.shareMap);
    }

    // called from the base constructor (before the fields are set): fixed code only
    override getCustomCode(shaderType: string): { [pointName: string]: string } | null {
        if (shaderType !== "fragment") return null;
        return {
            // every light's shadow passes through here: keep the darkest (only the key lamp casts one)
            CUSTOM_FRAGMENT_DEFINITIONS: `
#ifdef SC_SHAREMAP
uniform sampler2D scShareMap;
#endif
float scShadow = 1.0;
vec3 computeCustomDiffuseLighting(lightingInfo info, vec3 diffuseBase, float shadow) {
    scShadow = min(scShadow, shadow);
    return info.diffuse * shadow;
}
#ifdef SPECULARTERM
vec3 computeCustomSpecularLighting(lightingInfo info, vec3 specularBase, float shadow) {
    return info.specular * shadow;
}
#endif
// the lamp's share of the light at p (Blender's falloffs, metres: the app's units are 8 cm)
float scLampShare(vec3 p, vec3 n) {
    vec3 toP = p - scLamp.xyz;
    float d2 = max(0.01, dot(toP, toP) / 156.25);
    vec3 l = normalize(toP);
    float e;
    if (scLamp.w > 2.5) {
        e = scLight.y * abs(dot(n, scDir.xyz));
    } else {
        float facing = abs(dot(n, l));
        float along = dot(l, scDir.xyz);
        if (scLamp.w > 1.5) e = along <= 0.0 ? 0.0 : scLight.y * along / (3.14159 * d2);
        else e = scLight.y / (12.56637 * d2);
        if (scLamp.w < 0.5) e *= along <= scDir.w ? 0.0 : (scLight.x > 0.0 ? smoothstep(0.0, 1.0, (along - scDir.w) / scLight.x) : 1.0);
        e *= facing;
    }
    return e / (e + scLight.z);
}
// how much of the sky (the light bounced round the room) her body hides from p: each part a capsule, each
// hiding as much as a ball would (its solid angle times the cosine), multiplied together
float scContactShadow(vec3 p, vec3 n) {
    float open = 1.0;
    for (int i = 0; i < ${MAX_CAPSULES}; i++) {
        if (float(i) >= scTint.w) break;
        vec4 a = scCaps[2 * i];
        vec3 ab = scCaps[2 * i + 1].xyz - a.xyz;
        float t = clamp(dot(p - a.xyz, ab) / max(dot(ab, ab), 1e-4), 0.0, 1.0);
        vec3 di = a.xyz + ab * t - p;
        float l = max(length(di), 1e-3);
        float h = l / a.w;
        open *= 1.0 - clamp(max(dot(n, di) / l, 0.0) / (h * h), 0.0, 1.0);
    }
    return 1.0 - open;
}
`,
            CUSTOM_FRAGMENT_BEFORE_FRAGCOLOR: `
#ifdef SC_SHAREMAP
// the room's own answer, rendered with it: this pixel of the picture, how much of its light the lamp gave directly
float scShare = texture2D(scShareMap, gl_FragCoord.xy * scView.xy * scMap.xy + scMap.zw).r;
#else
float scShare = scLampShare(vPositionW, normalW);
#endif
float scDirect = scLight.w * (1.0 - clamp(scShadow, 0.0, 1.0)) * scShare;
// the contact shadow takes away bounced light: less of it where the lamp does most of the lighting
float scNear = scContact.x * scContactShadow(vPositionW, normalW) * (1.0 - 0.5 * scShare);
float scDark = 1.0 - (1.0 - scDirect) * (1.0 - scNear);
color = vec4(scTint.rgb, clamp(scDark, 0.0, 0.95));
`
        };
    }
}

export interface ShadowCatchers {
    setStrength(v: number): void;
    setLamp(lamp: ShadowLamp | null): void;
    /** her body parts as capsules (see `herCapsules`), each frame */
    setCapsules(data: Float32Array, count: number): void;
    /**
     * The room's share map for the lamp her shadow comes from (a picture the size of the room's, from
     * study_export.py), or null to work it out from the lamp's distance instead
     */
    setShareMap(url: string | null): void;
    /** How the room's picture is fitted to the window (as the backdrop is) */
    setFit(scale: [number, number], offset: [number, number]): void;
    readonly material: StandardMaterial;
}

/**
 * Makes the stand-ins invisible occluders that take her shadow: drawn first (rendering group 0) into the depth
 * buffer, and only as dark where her shadow falls. She is drawn after them (group 1) without clearing depth.
 */
export function setupProxies(scene: Scene, meshes: AbstractMesh[], shadowStrength: number): ShadowCatchers {
    const mat = new StandardMaterial("study-shadow-catcher", scene);
    const plugin = new ShadowCatcherPlugin(mat);
    plugin.strength = shadowStrength;
    mat.disableLighting = false;
    mat.specularColor = Color3.Black();
    mat.transparencyMode = Material.MATERIAL_ALPHABLEND;
    mat.forceDepthWrite = true;
    mat.backFaceCulling = false;
    // the normal facing the camera, so the desk's top faces up however the stand-in was modelled
    mat.twoSidedLighting = true;
    mat.fogEnabled = false;
    // the key lamp has to be among the lights the stand-ins take, however many the room has
    mat.maxSimultaneousLights = 12;
    for (const m of meshes) {
        m.material = mat;
        m.receiveShadows = true;
        m.isPickable = false;
        m.renderingGroupId = 0;
        // drawn before her even when they are farther away (alpha-blended meshes are sorted back to front)
        m.alphaIndex = 0;
    }
    scene.setRenderingAutoClearDepthStencil(1, false, false, false);
    return {
        material: mat,
        setStrength(v) {
            plugin.strength = v;
        },
        setLamp(lamp) {
            plugin.lamp = lamp;
        },
        setCapsules(data, count) {
            plugin.capsules.set(data.subarray(0, MAX_CAPSULES * 8));
            plugin.capsuleCount = Math.min(count, MAX_CAPSULES);
        },
        setShareMap(url) {
            if ((plugin.shareMap?.url ?? null) === url) return;
            const old = plugin.shareMap;
            if (!url) {
                plugin.setShareMap(null);
                old?.dispose();
                return;
            }
            // keep the old one until the new one is there
            const t: Texture = new Texture(url, scene, {
                noMipmap: true,
                invertY: true,
                samplingMode: Texture.BILINEAR_SAMPLINGMODE,
                onLoad: () => {
                    plugin.setShareMap(t);
                    old?.dispose();
                },
                onError: () => {
                    t.dispose();
                    plugin.setShareMap(null);
                    old?.dispose();
                }
            });
            t.wrapU = Texture.CLAMP_ADDRESSMODE;
            t.wrapV = Texture.CLAMP_ADDRESSMODE;
        },
        setFit(scale, offset) {
            plugin.fit = [scale[0], scale[1], offset[0], offset[1]];
        }
    };
}

/** Her body as capsules: [from bone, to bone (null: a ball over the head), radius as a share of her leg length] */
const CAPSULES: [string, string | null, number][] = [
    ["上半身", "首", 0.16],
    ["左足", "右足", 0.17],
    ["左足", "左ひざ", 0.1],
    ["右足", "右ひざ", 0.1],
    ["左ひざ", "左足首", 0.07],
    ["右ひざ", "右足首", 0.07],
    ["左足首", "左つま先", 0.05],
    ["右足首", "右つま先", 0.05],
    ["左腕", "左ひじ", 0.055],
    ["右腕", "右ひじ", 0.055],
    ["左ひじ", "左手首", 0.045],
    ["右ひじ", "右手首", 0.045],
    ["左手首", "左中指１", 0.045],
    ["右手首", "右中指１", 0.045],
    ["頭", null, 0.13]
];

interface CapsuleBone {
    getWorldTranslationToRef(v: Vector3): unknown;
    linkedBone: { getAbsoluteInverseBindMatrix(): { clone(): { invert(): { getTranslation(): Vector3 } } } };
    name: string;
}

/**
 * Her body as capsules, for the contact shadow: `update` writes them (app space) into `out` and returns how many.
 * Parts whose bones the model lacks are left out.
 */
export function herCapsules(bones: readonly CapsuleBone[], meshWorld: () => Matrix): { update(out: Float32Array): number } {
    const find = (name: string): CapsuleBone | null => bones.find((b) => b.name === name) ?? null;
    const rest = (b: CapsuleBone): Vector3 => b.linkedBone.getAbsoluteInverseBindMatrix().clone().invert().getTranslation();
    const hip = find("左足");
    const ankle = find("左足首");
    const leg = hip && ankle ? Vector3.Distance(rest(hip), rest(ankle)) : 8;
    const parts = CAPSULES.map(([a, b, r]) => ({ a: find(a), b: b ? find(b) : null, head: b === null, r: r * leg })).filter(
        (p) => p.a && (p.head || p.b)
    );
    const neck = find("首");
    const pa = new Vector3();
    const pb = new Vector3();
    return {
        update(out) {
            const w = meshWorld();
            let n = 0;
            for (const p of parts) {
                if (n >= MAX_CAPSULES) break;
                p.a!.getWorldTranslationToRef(pa);
                if (p.head) {
                    // a ball a little above the head bone, along the neck
                    if (neck) neck.getWorldTranslationToRef(pb);
                    else pb.copyFrom(pa).addInPlaceFromFloats(0, -1, 0);
                    const up = pa.subtract(pb).normalize();
                    pa.addInPlaceFromFloats(up.x * p.r * 0.7, up.y * p.r * 0.7, up.z * p.r * 0.7);
                    pb.copyFrom(pa).addInPlaceFromFloats(up.x * p.r * 0.6, up.y * p.r * 0.6, up.z * p.r * 0.6);
                } else p.b!.getWorldTranslationToRef(pb);
                const A = Vector3.TransformCoordinates(pa, w);
                const B = Vector3.TransformCoordinates(pb, w);
                out.set([A.x, A.y, A.z, p.r, B.x, B.y, B.z, 0], n * 8);
                n++;
            }
            return n;
        }
    };
}

// ---------- her light ----------

export interface HerLights {
    /**
     * Turns on the lights of a lighting (variant), bright as `prefs` says, at her chest (app space). `exposure`:
     * how bright her lit side should be there (herExposure, from the room's grey ball); with it and `prefs.blend`
     * her lamps are set to give just that, and the room's picture (look.ts) lights the rest of her in place of the
     * ambient light (`tuning`: how much of it the lamps give, how much of their colour is taken off). null: as before
     * (the brightest lighting at full strength, the rest as much darker as their ball).
     */
    apply(variant: StudyVariant | null, prefs: StudyPrefs, chest: Vector3, average: Color3, exposure?: number | null, tuning?: Pick<LookTuning, "keyShare" | "adapt">): void;
    readonly shadow: ShadowGenerator | null;
    readonly key: string | null;
    /** the lamp that casts her shadow, for the stand-ins (null when none does) */
    readonly lamp: ShadowLamp | null;
    readonly lights: Light[];
}

const WARM = new Color3(1.0, 0.8, 0.6);
const COOL = new Color3(0.72, 0.82, 1.0);
const tint = (w: number): Color3 => (w >= 0 ? Color3.Lerp(Color3.White(), WARM, w) : Color3.Lerp(Color3.White(), COOL, -w));

/**
 * Lights made from the scene's lamps: each one as bright on her as it is in the room (relative to the brightest,
 * the key light, which also casts her shadow), with the room's colours. The ambient light takes the picture's own
 * average colour (light bounced round the room), above a floor of the world colour.
 */
export function setupHerLights(scene: Scene, stage: { hemi: { intensity: number; diffuse: Color3; groundColor: Color3 }; sun: { setEnabled(on: boolean): void } }, all: StudyLight[], casters: () => AbstractMesh[]): HerLights {
    stage.sun.setEnabled(false);
    let made: Light[] = [];
    let shadow: ShadowGenerator | null = null;
    let key: string | null = null;
    let lamp: ShadowLamp | null = null;
    // her chest in Blender space, for which lamp reaches her most
    const toBlender = (v: Vector3): V3 => {
        const u = 12.5;
        return [-v.x / u, -v.z / u, v.y / u];
    };
    const make = (l: StudyLight, i: number): Light => {
        const { pos, dir } = lightPose(l);
        const p = new Vector3(...blenderPoint(pos));
        const d = new Vector3(...blenderDir(dir)).normalize();
        let light: Light;
        if (l.type === "SUN") light = new DirectionalLight(`study-${i}`, d, scene);
        else if (l.type === "SPOT") light = new SpotLight(`study-${i}`, p, d, Math.min(Math.PI * 0.95, Math.max(0.2, l.spotSize)), 1 + 4 * (1 - l.spotBlend), scene);
        // an area light (a window, a soft box) shines like a wide spot from its middle
        else if (l.type === "AREA") light = new SpotLight(`study-${i}`, p, d, Math.PI * 0.9, 1, scene);
        else light = new PointLight(`study-${i}`, p, scene);
        light.specular = new Color3(0.15, 0.15, 0.15);
        return light;
    };
    return {
        get shadow() {
            return shadow;
        },
        get key() {
            return key;
        },
        get lamp() {
            return lamp;
        },
        get lights() {
            return made;
        },
        apply(variant, prefs, chest, average, exposure = null, tuning = LOOK_DAY) {
            const matched = prefs.blend && exposure !== null;
            for (const l of made) l.dispose();
            shadow?.dispose();
            shadow = null;
            lamp = null;
            made = [];
            const on = lightsFor(all, variant?.id ?? null);
            const at = toBlender(chest);
            const k = keyLight(on, at);
            key = k?.name ?? null;
            const keyE = k ? lightAt(k, at) : 1;
            const warm = tint(prefs.warmth);
            // matched: each lamp as much weaker than the key as it is, as the screen shows it; together about as
            // bright as the grey ball says (several lamps light different sides of her, so they share it only in part)
            const weight = (l: StudyLight): number => (l === k ? 1 : Math.pow(Math.min(1, lightAt(l, at) / keyE), 1 / 2.2));
            const shared = Math.sqrt(on.reduce((s, l) => s + (lightAt(l, at) > keyE * 0.02 ? weight(l) : 0), 0) || 1);
            on.forEach((l, i) => {
                const e = lightAt(l, at);
                if (e <= keyE * 0.02) return;
                const light = make(l, i);
                const rel = Math.min(1, e / keyE);
                if (matched) {
                    // (the room's own picture lights the rest of her)
                    light.intensity = (exposure * tuning.keyShare * weight(l) * prefs.brightness) / shared;
                } else {
                    // the key at full strength, the rest as much weaker as they are in the room (but never lost)
                    light.intensity = (l === k ? 1.05 : 0.18 + 0.6 * Math.sqrt(rel)) * prefs.brightness;
                }
                const c = new Color3(...l.color).toGammaSpace();
                // matched: a little of the lamp's colour taken off, as eyes used to a warm room see it (her mint
                // hair stays hers under an orange lamp, not grey)
                light.diffuse = (matched ? Color3.Lerp(c, new Color3(1, 1, 1).scale(Math.max(c.r, c.g, c.b)), tuning.adapt) : c).multiply(warm);
                if (light instanceof PointLight || light instanceof SpotLight) light.range = 4000;
                made.push(light);
                if (l === k && !(light instanceof PointLight)) {
                    // the depth range of her shadow: the room, not the camera's 4000 units (or distant floor goes dark)
                    if (light instanceof SpotLight) {
                        light.shadowMinZ = 1;
                        light.shadowMaxZ = 90;
                    } else if (light instanceof DirectionalLight) light.autoCalcShadowZBounds = true;
                    shadow = new ShadowGenerator(2048, light as SpotLight | DirectionalLight);
                    shadow.usePercentageCloserFiltering = true;
                    shadow.filteringQuality = ShadowGenerator.QUALITY_HIGH;
                    shadow.bias = 0.002;
                    shadow.normalBias = 0.03;
                    if (light instanceof SpotLight) shadow.getShadowMap()!.refreshRate = 1;
                    for (const m of casters()) shadow.addShadowCaster(m, false);
                    lamp = shadowLamp(l, on.filter((o) => o !== l), at);
                }
            });
            // light bounced round the room: the picture's own colour, a little brighter on top
            const world = variant ? new Color3(...variant.ambient) : new Color3(0.02, 0.02, 0.03);
            const bounce = average.add(world).toGammaSpace();
            const peak = Math.max(0.05, bounce.r, bounce.g, bounce.b);
            stage.hemi.diffuse = bounce.scale(1 / peak).multiply(warm);
            stage.hemi.groundColor = bounce.scale(0.7 / peak);
            stage.hemi.intensity = Math.min(0.55, 0.16 + peak * 0.9) * prefs.brightness;
        }
    };
}

// ---------- film over everything ----------

const FILM_SHADER = `
precision highp float;
varying vec2 vUV;
uniform sampler2D textureSampler;
uniform float time;
uniform float grain;
uniform float vignette;
uniform vec2 aspect;
float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
void main(void) {
    vec4 c = texture2D(textureSampler, vUV);
    vec2 q = (vUV - 0.5) * aspect;
    float v = 1.0 - vignette * smoothstep(0.35, 0.95, length(q));
    float n = hash(vUV * vec2(1931.0, 1171.0) + fract(time * 7.13)) - 0.5;
    float lum = dot(c.rgb, vec3(0.299, 0.587, 0.114));
    // grain shows most in the mid tones, like film
    vec3 rgb = c.rgb * v + n * grain * (0.35 + 0.65 * (1.0 - abs(lum - 0.45) * 1.6));
    gl_FragColor = vec4(rgb, c.a);
}`;

export interface Film {
    setOn(on: boolean): void;
    readonly post: PostProcess;
}

export function setupFilm(camera: Camera, engine: Engine): Film {
    Effect.ShadersStore["studyFilmFragmentShader"] = FILM_SHADER;
    const post = new PostProcess("study-film", "studyFilm", ["time", "grain", "vignette", "aspect"], null, 1, camera, Texture.BILINEAR_SAMPLINGMODE, engine);
    post.samples = 4; // keep the edges smooth (the post process would drop the canvas's antialiasing)
    let on = true;
    const start = performance.now();
    post.onApply = (e) => {
        const w = engine.getRenderWidth();
        const h = engine.getRenderHeight();
        e.setFloat("time", (performance.now() - start) / 1000);
        e.setFloat("grain", on ? 0.045 : 0);
        e.setFloat("vignette", on ? 0.32 : 0);
        e.setFloat2("aspect", w >= h ? w / h : 1, w >= h ? 1 : h / w);
    };
    return {
        post,
        setOn(v) {
            on = v;
        }
    };
}
