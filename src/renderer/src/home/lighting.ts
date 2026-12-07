// The room's light: a main light and ambient light for the room, her own pair (so her face stays clear however
// dark the room is; can be turned off so she blends into the room), exposure and tone mapping, glow around bright
// lamps and windows, fog, and her shadow. Driven by the per-room settings (presets + sliders).
//
// The atmosphere settings add what makes a room feel lived in rather than lit: the shadow she casts in the main
// light (onto the floor, the sofa, the bed), darker corners and creases (ambient occlusion), windows / screens /
// a fireplace that give off their own light, a soft background behind her (depth of field), darker picture edges,
// film grain, a film colour grade (teal shadows, warm highlights) and specks of dust floating in the air.
// Each is off at 0 and costs nothing then; the plain presets leave them all off.
import "@babylonjs/core/Lights/Shadows/shadowGeneratorSceneComponent";
import "@babylonjs/core/PostProcesses/RenderPipeline/postProcessRenderPipelineManagerSceneComponent";
import "@babylonjs/core/Rendering/geometryBufferRendererSceneComponent"; // ambient occlusion reads depth and normals
import "@babylonjs/core/Particles/particleSystemComponent";

import { DefaultRenderingPipeline } from "@babylonjs/core/PostProcesses/RenderPipeline/Pipelines/defaultRenderingPipeline";
import { SSAO2RenderingPipeline } from "@babylonjs/core/PostProcesses/RenderPipeline/Pipelines/ssao2RenderingPipeline";
import { ColorCurves } from "@babylonjs/core/Materials/colorCurves";
import { ImageProcessingConfiguration } from "@babylonjs/core/Materials/imageProcessingConfiguration";
import type { Material } from "@babylonjs/core/Materials/material";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import type { BaseTexture } from "@babylonjs/core/Materials/Textures/baseTexture";
import { DynamicTexture } from "@babylonjs/core/Materials/Textures/dynamicTexture";
import { RawTexture } from "@babylonjs/core/Materials/Textures/rawTexture";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import { HemisphericLight } from "@babylonjs/core/Lights/hemisphericLight";
import { PointLight } from "@babylonjs/core/Lights/pointLight";
import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import { ShadowGenerator } from "@babylonjs/core/Lights/Shadows/shadowGenerator";
import { Color3, Color4 } from "@babylonjs/core/Maths/math.color";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { Camera } from "@babylonjs/core/Cameras/camera";
import { ParticleSystem } from "@babylonjs/core/Particles/particleSystem";
import { Scene } from "@babylonjs/core/scene";

import type { MmdStandardMaterial } from "babylon-mmd/esm/Loader/mmdStandardMaterial";

import type { Lighting } from "../../../shared/home";
import { RAMP_SIZE, rampPixels } from "../../../shared/shading";
import type { Stage } from "../stage";

const DEG = Math.PI / 180;
const WARM = new Color3(1.0, 0.76, 0.52);
const COOL = new Color3(0.6, 0.73, 1.0);
const WHITE = new Color3(1, 1, 1);

/** Light colour for a warmth between -1 (cool) and 1 (warm) */
export function tint(warmth: number): Color3 {
    return warmth >= 0 ? Color3.Lerp(WHITE, WARM, warmth) : Color3.Lerp(WHITE, COOL, -warmth);
}

export interface LightingHost {
    /** The room and its furniture: they take her shadow, and the ones named in `glowing` give off light */
    surfaces: () => AbstractMesh[];
    /** Furniture that casts shadows with her (the violin in her hands, the piano she plays) */
    casters: () => AbstractMesh[];
    /** Names of the materials that glow (RoomLayout.glowing) */
    glowing: () => string[];
    /** Her chest in world space: the shadow, the focus and the dust follow her */
    chest: (out: Vector3) => Vector3;
    /** Her height (units) */
    height: number;
}

export interface HomeLighting {
    apply(l: Lighting): void;
    /** The furniture or the glowing list changed */
    refresh(): void;
    readonly pipeline: DefaultRenderingPipeline;
    /** Tests: which effects are running */
    readonly active: { shadows: boolean; ao: boolean; glowing: number; glowLights: number; dof: boolean; dust: boolean };
}

/** What a glowing material had before it was made to glow */
interface GlowSaved {
    emissiveTexture: BaseTexture | null;
    /** The copy of the picture made to glow with, disposed when it stops */
    copy?: BaseTexture | null;
    emissiveColor: Color3;
    asIllumination?: boolean;
    intensity?: number;
}

type EmissiveMaterial = Material & { emissiveTexture: BaseTexture | null; emissiveColor: Color3 };
type PbrLike = EmissiveMaterial & { albedoTexture: BaseTexture | null; emissiveIntensity: number };

const isPbr = (m: Material): m is PbrLike => "albedoTexture" in m && "emissiveIntensity" in m;

/** Where a set of meshes is, how big, and which way it faces on average (world space) */
function surfaceOf(meshes: AbstractMesh[]): { centre: Vector3; normal: Vector3; area: number } {
    const centre = new Vector3();
    const normal = new Vector3();
    let area = 0;
    const a = new Vector3();
    const b = new Vector3();
    const c = new Vector3();
    for (const mesh of meshes) {
        const pos = mesh.getVerticesData(VertexBuffer.PositionKind);
        const idx = mesh.getIndices();
        if (!pos || !idx) continue;
        const w = mesh.computeWorldMatrix(true);
        // a big mesh: every few triangles is enough to find its middle and its facing
        const step = Math.max(1, Math.floor(idx.length / 3 / 4000)) * 3;
        for (let i = 0; i + 2 < idx.length; i += step) {
            Vector3.TransformCoordinatesFromFloatsToRef(pos[idx[i]! * 3]!, pos[idx[i]! * 3 + 1]!, pos[idx[i]! * 3 + 2]!, w, a);
            Vector3.TransformCoordinatesFromFloatsToRef(pos[idx[i + 1]! * 3]!, pos[idx[i + 1]! * 3 + 1]!, pos[idx[i + 1]! * 3 + 2]!, w, b);
            Vector3.TransformCoordinatesFromFloatsToRef(pos[idx[i + 2]! * 3]!, pos[idx[i + 2]! * 3 + 1]!, pos[idx[i + 2]! * 3 + 2]!, w, c);
            // Babylon's winding: the face normal of (a, b, c) is (c - a) × (b - a)
            const n = Vector3.Cross(c.subtract(a), b.subtract(a));
            const t = n.length() / 2;
            if (!(t > 0)) continue;
            area += t * (step / 3);
            centre.addInPlace(a.add(b).addInPlace(c).scaleInPlace((t * step) / 9));
            normal.addInPlace(n.scaleInPlace(step / 6));
        }
    }
    if (area <= 0) return { centre, normal: Vector3.Up(), area: 0 };
    centre.scaleInPlace(1 / area);
    const facing = normal.length() > area * 0.15 ? normal.normalize() : Vector3.Up();
    return { centre, normal: facing, area };
}

/** The average colour of a material's picture, made as bright as a light (white if it cannot be read) */
async function colorOfMaterial(mat: Material): Promise<Color3> {
    const tex = mat instanceof StandardMaterial ? mat.diffuseTexture : isPbr(mat) ? mat.albedoTexture : null;
    const fallback = new Color3(0.85, 0.85, 0.9);
    if (!tex) return fallback;
    try {
        const size = tex.getSize();
        const level = Math.max(0, Math.floor(Math.log2(Math.max(size.width, size.height) / 32)));
        const data = await tex.readPixels(0, level);
        if (!data) return fallback;
        const px = data as Uint8Array | Float32Array;
        const scale = px instanceof Float32Array ? 1 : 1 / 255;
        let r = 0;
        let g = 0;
        let bl = 0;
        let n = 0;
        for (let i = 0; i + 3 < px.length; i += 4) {
            r += px[i]! * scale;
            g += px[i + 1]! * scale;
            bl += px[i + 2]! * scale;
            n++;
        }
        if (!n) return fallback;
        const top = Math.max(r, g, bl) / n;
        if (top < 0.02) return fallback;
        const c = new Color3(r / n / top, g / n / top, bl / n / top);
        return Color3.Lerp(c, WHITE, 0.4);
    } catch {
        return fallback;
    }
}

export function setupLighting(stage: Stage, camera: Camera, herMeshes: AbstractMesh[], host: LightingHost): HomeLighting {
    const scene = stage.scene;
    const roomHemi = new HemisphericLight("room-hemi", new Vector3(0, 1, 0), scene);
    roomHemi.specular = Color3.Black();
    const roomSun = new DirectionalLight("room-sun", new Vector3(0, -1, 1), scene);
    roomSun.specular = new Color3(0.15, 0.15, 0.15);
    // her own lights (made with the stage; a render style may already have changed them): only her
    const herHemiBase = stage.hemi.intensity;
    const herSunBase = stage.sun.intensity;
    stage.hemi.includedOnlyMeshes = herMeshes;
    stage.sun.includedOnlyMeshes = herMeshes;

    const pipeline = new DefaultRenderingPipeline("home", true, scene, [camera]);
    pipeline.fxaaEnabled = true;
    pipeline.imageProcessingEnabled = true;
    pipeline.imageProcessing.toneMappingEnabled = true;
    pipeline.imageProcessing.toneMappingType = ImageProcessingConfiguration.TONEMAPPING_ACES;
    pipeline.imageProcessing.contrast = 1.08;
    pipeline.imageProcessing.colorCurves = new ColorCurves();
    pipeline.bloomKernel = 48;
    pipeline.bloomScale = 0.5;

    let current: Lighting | null = null;
    const chest = new Vector3();

    // ---- the shadow she casts in the main light ----
    // The room itself does not cast (its walls and ceiling would put everything in shade): she and the placed
    // furniture do, onto the room. The shadow map is a fixed square around her, so it stays sharp wherever she is.
    let shadows: ShadowGenerator | null = null;
    const sunBack = host.height * 3;
    function syncShadows(l: Lighting): void {
        const on = l.castShadow > 0.01;
        if (on && !shadows) {
            shadows = new ShadowGenerator(2048, roomSun);
            shadows.usePercentageCloserFiltering = true;
            shadows.filteringQuality = ShadowGenerator.QUALITY_HIGH;
            shadows.bias = 0.002;
            shadows.normalBias = 0.03;
            roomSun.autoUpdateExtends = false;
            roomSun.shadowFrustumSize = host.height * 2.8;
            roomSun.shadowMinZ = 1;
            roomSun.shadowMaxZ = sunBack + host.height * 10;
        } else if (!on && shadows) {
            shadows.dispose();
            shadows = null;
        }
        roomSun.shadowEnabled = on;
        if (shadows) {
            // 0 is black: even full strength keeps a little of the light, as bounce light would
            shadows.darkness = 1 - 0.8 * l.castShadow;
            const list = shadows.getShadowMap()!.renderList!;
            list.length = 0;
            list.push(...herMeshes, ...host.casters());
        }
        for (const m of host.surfaces()) m.receiveShadows = on;
        syncShading(l, on);
    }

    // MMD draws a material without a toon texture flat: every light at full strength whichever way the surface
    // faces, and no shadow on it. Most rooms are like that, so with shadows on, those materials get a soft gradient
    // as their toon texture: surfaces turned away from the main light, and her shadow, come out somewhat darker
    // (not black: the room keeps most of its own brightness).
    let ramp: RawTexture | null = null;
    const toned = new Set<MmdStandardMaterial>();
    function syncShading(l: Lighting, on: boolean): void {
        if (on) {
            const px = rampPixels(1, 0.7 * l.castShadow, [1, 1, 1]);
            if (!ramp) {
                ramp = RawTexture.CreateRGBATexture(px, 1, RAMP_SIZE, scene, false, false, Texture.BILINEAR_SAMPLINGMODE);
                ramp.name = "home-shading";
                ramp.wrapU = Texture.CLAMP_ADDRESSMODE;
                ramp.wrapV = Texture.CLAMP_ADDRESSMODE;
            } else ramp.update(px);
        }
        for (const mesh of host.surfaces()) {
            const m = mesh.material as MmdStandardMaterial | null;
            if (!m || !("toonTexture" in m)) continue;
            if (on && !m.toonTexture) {
                m.toonTexture = ramp;
                toned.add(m);
            } else if (!on && toned.has(m)) {
                m.toonTexture = null;
                toned.delete(m);
            }
        }
    }

    // ---- darker corners and creases ----
    // It has to run before the other post effects (tone, bloom, depth of field), so the main pipeline is taken off
    // the camera and put back after it.
    let ssao: SSAO2RenderingPipeline | null = null;
    function syncAo(l: Lighting): void {
        const mgr = scene.postProcessRenderPipelineManager;
        if (l.ao > 0.01 && SSAO2RenderingPipeline.IsSupported) {
            if (!ssao) {
                mgr.detachCamerasFromRenderPipeline(pipeline.name, [camera]);
                ssao = new SSAO2RenderingPipeline("home-ao", scene, { ssaoRatio: 0.75, blurRatio: 1 }, [camera], true);
                mgr.attachCamerasToRenderPipeline(pipeline.name, [camera]);
                ssao.samples = 16;
                ssao.expensiveBlur = true;
                ssao.base = 0.15;
            }
            ssao.totalStrength = 1.4 * l.ao;
            ssao.radius = host.height * 0.1;
            ssao.maxZ = 1500;
        } else if (ssao) {
            ssao.dispose(true);
            ssao = null;
        }
    }

    // ---- windows, screens, a fireplace that give off light ----
    // The material's own picture is drawn again on top as light, bright enough to bloom.
    const glowSaved = new Map<Material, GlowSaved>();
    let glowingCount = 0;
    function syncGlow(l: Lighting): void {
        const names = new Set(host.glowing());
        const k = l.selfLit;
        const seen = new Set<Material>();
        glowingCount = 0;
        for (const mesh of host.surfaces()) {
            const mat = mesh.material;
            if (!mat || seen.has(mat)) continue;
            seen.add(mat);
            const on = k > 0.01 && names.has(mat.name);
            const saved = glowSaved.get(mat);
            if (!on) {
                if (saved) restoreGlow(mat as EmissiveMaterial, saved);
                continue;
            }
            const m = mat as EmissiveMaterial;
            if (isPbr(m)) {
                if (!saved) {
                    glowSaved.set(m, { emissiveTexture: m.emissiveTexture, emissiveColor: m.emissiveColor.clone(), intensity: m.emissiveIntensity });
                    if (m.albedoTexture) m.emissiveTexture = m.albedoTexture;
                }
                m.emissiveColor = new Color3(1, 1, 1);
                m.emissiveIntensity = 0.1 + 0.8 * k;
            } else if (m instanceof StandardMaterial) {
                if (!saved) {
                    // its own copy: the level below would otherwise brighten the picture it is drawn with too
                    const copy = m.diffuseTexture instanceof Texture ? m.diffuseTexture.clone() : null;
                    glowSaved.set(m, { emissiveTexture: m.emissiveTexture, copy, emissiveColor: m.emissiveColor.clone(), asIllumination: m.useEmissiveAsIllumination });
                    m.emissiveTexture = copy;
                    m.useEmissiveAsIllumination = true;
                }
                m.emissiveColor = new Color3(0, 0, 0);
                if (m.emissiveTexture) m.emissiveTexture.level = 0.1 + 0.8 * k;
                else m.emissiveColor = new Color3(0.1 + 0.6 * k, 0.1 + 0.6 * k, 0.1 + 0.6 * k);
            } else continue;
            glowingCount++;
        }
        syncSpill(l, names);
    }

    // The glowing surfaces light the room around them a little, in their own colour: blue city light on the sofa
    // from the window, orange from the fireplace. A soft point light in front of each of the biggest ones.
    const MAX_SPILL = 3;
    const glowLights = new Map<Material, PointLight>();
    const glowColors = new Map<Material, Color3>();
    function syncSpill(l: Lighting, names: Set<string>): void {
        const k = l.selfLit;
        const byMat = new Map<Material, AbstractMesh[]>();
        if (k > 0.01) {
            for (const mesh of host.surfaces()) {
                const mat = mesh.material;
                if (mat && names.has(mat.name)) byMat.set(mat, [...(byMat.get(mat) ?? []), mesh]);
            }
        }
        const spots = [...byMat].map(([mat, meshes]) => ({ mat, ...surfaceOf(meshes) })).filter((x) => x.area > 0);
        spots.sort((a, b) => b.area - a.area);
        const keep = spots.slice(0, MAX_SPILL);
        for (const [mat, light] of glowLights) {
            if (!keep.some((x) => x.mat === mat)) {
                light.dispose();
                glowLights.delete(mat);
            }
        }
        const lit = l.separate ? host.surfaces() : [...host.surfaces(), ...herMeshes];
        for (const spot of keep) {
            let light = glowLights.get(spot.mat);
            if (!light) {
                light = new PointLight(`glow-${spot.mat.name}`, Vector3.Zero(), scene);
                light.specular = Color3.Black();
                glowLights.set(spot.mat, light);
                void colorOfMaterial(spot.mat).then((c) => {
                    glowColors.set(spot.mat, c);
                    if (current) light!.diffuse = c;
                });
            }
            const size = Math.sqrt(spot.area);
            const out = Math.min(30, Math.max(3, size * 0.2));
            light.position.copyFrom(spot.centre.add(spot.normal.scale(out)));
            light.range = Math.min(160, Math.max(40, size * 1.5));
            light.intensity = 0.5 * k;
            light.diffuse = glowColors.get(spot.mat) ?? new Color3(0.85, 0.85, 0.9);
            light.includedOnlyMeshes = lit;
        }
        // a room material can take only a few lights: room light, main light and these
        for (const mesh of host.surfaces()) {
            const mat = mesh.material as StandardMaterial | null;
            if (mat && "maxSimultaneousLights" in mat && mat.maxSimultaneousLights < 2 + MAX_SPILL) mat.maxSimultaneousLights = 2 + MAX_SPILL;
        }
    }

    function restoreGlow(m: EmissiveMaterial, saved: GlowSaved): void {
        m.emissiveTexture = saved.emissiveTexture;
        saved.copy?.dispose();
        m.emissiveColor = saved.emissiveColor;
        if (saved.asIllumination !== undefined && m instanceof StandardMaterial) m.useEmissiveAsIllumination = saved.asIllumination;
        if (saved.intensity !== undefined && isPbr(m)) m.emissiveIntensity = saved.intensity;
        glowSaved.delete(m);
    }

    // ---- specks of dust ----
    let dust: ParticleSystem | null = null;
    let dustTexture: DynamicTexture | null = null;
    function syncDust(l: Lighting): void {
        if (l.dust <= 0.01) {
            dust?.dispose(false);
            dust = null;
            return;
        }
        const h = host.height;
        if (!dust) {
            if (!dustTexture) {
                dustTexture = new DynamicTexture("home-dust", { width: 64, height: 64 }, scene, false);
                const ctx = dustTexture.getContext() as CanvasRenderingContext2D;
                const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
                g.addColorStop(0, "rgba(255,255,255,1)");
                g.addColorStop(0.35, "rgba(255,255,255,0.55)");
                g.addColorStop(1, "rgba(255,255,255,0)");
                ctx.fillStyle = g;
                ctx.fillRect(0, 0, 64, 64);
                dustTexture.hasAlpha = true;
                dustTexture.update();
            }
            const ps = new ParticleSystem("home-dust", 900, scene);
            ps.particleTexture = dustTexture;
            ps.emitter = chest;
            ps.minEmitBox = new Vector3(-h * 1.3, -h * 0.75, -h * 1.3);
            ps.maxEmitBox = new Vector3(h * 1.3, h * 0.6, h * 1.3);
            ps.direction1 = new Vector3(-0.25, -0.12, -0.25);
            ps.direction2 = new Vector3(0.25, 0.15, 0.25);
            ps.minEmitPower = 0.2;
            ps.maxEmitPower = 0.7;
            ps.gravity = new Vector3(0, -0.02, 0);
            ps.minLifeTime = 4;
            ps.maxLifeTime = 9;
            ps.minSize = h * 0.005;
            ps.maxSize = h * 0.014;
            ps.minAngularSpeed = -0.5;
            ps.maxAngularSpeed = 0.5;
            ps.blendMode = ParticleSystem.BLENDMODE_ADD;
            ps.preWarmCycles = 400;
            ps.preWarmStepOffset = 4;
            ps.start();
            dust = ps;
        }
        const c = tint(l.warmth);
        const a = 0.2 + 0.3 * l.dust;
        dust.color1 = new Color4(c.r, c.g, c.b, a);
        dust.color2 = new Color4(1, 1, 1, a * 0.6);
        dust.colorDead = new Color4(c.r, c.g, c.b, 0);
        dust.emitRate = 15 + 70 * l.dust;
    }

    // ---- the picture: depth of field, edges, grain, film colour ----
    function syncPicture(l: Lighting): void {
        const ip = pipeline.imageProcessing;
        ip.exposure = l.brightness;
        pipeline.bloomEnabled = l.glow > 0.02 || (l.selfLit > 0.01 && glowingCount > 0);
        pipeline.bloomWeight = 0.15 + 0.55 * Math.max(l.glow, l.selfLit * 0.5);
        pipeline.bloomThreshold = 0.85 - 0.45 * l.glow;

        const dof = l.dof > 0.02;
        if (pipeline.depthOfFieldEnabled !== dof) pipeline.depthOfFieldEnabled = dof;
        if (dof) {
            pipeline.depthOfField.focalLength = 50;
            pipeline.depthOfField.fStop = 1.2 + (1 - l.dof) * 5;
        }

        ip.vignetteEnabled = l.vignette > 0.01;
        ip.vignetteWeight = l.vignette * 8;
        ip.vignetteStretch = 0.5;
        ip.vignetteColor = new Color4(0, 0, 0, 0);
        ip.vignetteBlendMode = ImageProcessingConfiguration.VIGNETTEMODE_MULTIPLY;

        const grain = l.grain > 0.01;
        if (pipeline.grainEnabled !== grain) pipeline.grainEnabled = grain;
        if (grain) {
            pipeline.grain.intensity = l.grain * 22;
            pipeline.grain.animated = true;
        }

        // film: teal in the shadows, warm in the highlights, a little less colour and a little more contrast
        const f = l.film;
        ip.colorCurvesEnabled = f > 0.01;
        const cc = ip.colorCurves!;
        cc.shadowsHue = 195;
        cc.shadowsDensity = 40 * f;
        cc.shadowsSaturation = 15 * f;
        cc.shadowsExposure = -12 * f;
        cc.highlightsHue = 35;
        cc.highlightsDensity = 30 * f;
        cc.highlightsSaturation = 10 * f;
        cc.highlightsExposure = 4 * f;
        cc.globalSaturation = -10 * f;
        ip.contrast = 1.08 + 0.14 * f;
    }

    // things that follow her every frame
    scene.onBeforeRenderObservable.add(() => {
        if (!current) return;
        host.chest(chest);
        if (shadows) {
            const d = roomSun.direction;
            roomSun.position.set(chest.x - d.x * sunBack, chest.y - d.y * sunBack, chest.z - d.z * sunBack);
        }
        if (pipeline.depthOfFieldEnabled) pipeline.depthOfField.focusDistance = Vector3.Distance(camera.globalPosition, chest) * 1000;
    });

    return {
        pipeline,
        get active() {
            return { shadows: !!shadows, ao: !!ssao, glowing: glowingCount, glowLights: glowLights.size, dof: pipeline.depthOfFieldEnabled, dust: !!dust };
        },
        refresh() {
            if (!current) return;
            syncShadows(current);
            syncGlow(current);
            syncPicture(current);
        },
        apply(l) {
            current = l;
            const color = tint(l.warmth);
            // main light: from the chosen side, at the chosen height
            const a = l.sunAngle * DEG;
            const h = l.sunHeight * DEG;
            roomSun.direction = new Vector3(-Math.sin(a) * Math.cos(h), -Math.sin(h), Math.cos(a) * Math.cos(h));
            roomSun.diffuse = color;
            // with real shadows the main light is the one that shapes the room: stronger, so they read
            roomSun.intensity = (0.55 + 0.35 * (1 - l.ambient * 0.5)) * (1 + 0.25 * l.castShadow);
            roomHemi.diffuse = Color3.Lerp(color, WHITE, 0.35);
            roomHemi.groundColor = color.scale(0.35);
            roomHemi.intensity = 0.15 + 0.85 * l.ambient;

            // her lights: on their own, or she shares the room's
            stage.hemi.setEnabled(l.separate);
            stage.sun.setEnabled(l.separate);
            roomHemi.excludedMeshes = l.separate ? herMeshes : [];
            roomSun.excludedMeshes = l.separate ? herMeshes : [];
            const herTint = Color3.Lerp(WHITE, color, 0.3);
            stage.hemi.diffuse = herTint;
            stage.sun.diffuse = herTint;
            stage.hemi.intensity = herHemiBase * (0.85 + 0.3 * l.ambient);
            stage.sun.intensity = herSunBase;

            scene.fogMode = l.fog > 0.005 ? Scene.FOGMODE_EXP2 : Scene.FOGMODE_NONE;
            scene.fogDensity = 0.0025 * l.fog;
            scene.fogColor = color.scale(0.12 + 0.2 * l.ambient);
            scene.clearColor.set(scene.fogColor.r, scene.fogColor.g, scene.fogColor.b, 1);

            const shadow = scene.getMaterialByName("her-shadow");
            if (shadow) shadow.alpha = l.shadow;

            syncShadows(l);
            syncAo(l);
            syncGlow(l);
            syncDust(l);
            syncPicture(l);
        }
    };
}
