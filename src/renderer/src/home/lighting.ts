// The room's light: a main light and ambient light for the room, her own pair (so her face stays clear however
// dark the room is; can be turned off so she blends into the room), exposure and tone mapping, glow around bright
// lamps and windows, fog, and her shadow. Driven by the per-room settings (presets + sliders).
import { DefaultRenderingPipeline } from "@babylonjs/core/PostProcesses/RenderPipeline/Pipelines/defaultRenderingPipeline";
import { ImageProcessingConfiguration } from "@babylonjs/core/Materials/imageProcessingConfiguration";
import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import { HemisphericLight } from "@babylonjs/core/Lights/hemisphericLight";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { Camera } from "@babylonjs/core/Cameras/camera";
import { Scene } from "@babylonjs/core/scene";

import type { Lighting } from "../../../shared/home";
import type { Stage } from "../stage";

const DEG = Math.PI / 180;
const WARM = new Color3(1.0, 0.76, 0.52);
const COOL = new Color3(0.6, 0.73, 1.0);
const WHITE = new Color3(1, 1, 1);

/** Light colour for a warmth between -1 (cool) and 1 (warm) */
export function tint(warmth: number): Color3 {
    return warmth >= 0 ? Color3.Lerp(WHITE, WARM, warmth) : Color3.Lerp(WHITE, COOL, -warmth);
}

export interface HomeLighting {
    apply(l: Lighting): void;
    readonly pipeline: DefaultRenderingPipeline;
}

export function setupLighting(stage: Stage, camera: Camera, herMeshes: AbstractMesh[]): HomeLighting {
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
    pipeline.bloomKernel = 48;
    pipeline.bloomScale = 0.5;

    return {
        pipeline,
        apply(l) {
            const color = tint(l.warmth);
            // main light: from the chosen side, at the chosen height
            const a = l.sunAngle * DEG;
            const h = l.sunHeight * DEG;
            roomSun.direction = new Vector3(-Math.sin(a) * Math.cos(h), -Math.sin(h), Math.cos(a) * Math.cos(h));
            roomSun.diffuse = color;
            roomSun.intensity = 0.55 + 0.35 * (1 - l.ambient * 0.5);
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

            pipeline.imageProcessing.exposure = l.brightness;
            pipeline.bloomEnabled = l.glow > 0.02;
            pipeline.bloomWeight = 0.15 + 0.55 * l.glow;
            pipeline.bloomThreshold = 0.85 - 0.45 * l.glow;

            scene.fogMode = l.fog > 0.005 ? Scene.FOGMODE_EXP2 : Scene.FOGMODE_NONE;
            scene.fogDensity = 0.0025 * l.fog;
            scene.fogColor = color.scale(0.12 + 0.2 * l.ambient);
            scene.clearColor.set(scene.fogColor.r, scene.fogColor.g, scene.fogColor.b, 1);

            const shadow = scene.getMaterialByName("her-shadow");
            if (shadow) shadow.alpha = l.shadow;
        }
    };
}
