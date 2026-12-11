// The workshop's 3D view: an ordinary (not see-through) scene with a camera you can orbit, pan and zoom without
// limit, the lights from the 灯光 tab (main light with shadows, ambient, a rim light from behind), a floor with a grid,
// post effects, and the MMD runtime with physics. Up to four models stand on it at once; each gets a physics world of
// its own (babylon-mmd's default), so one's hair never catches on another's. Unlike the pet, Babylon keeps its own
// pointer input here: the camera needs it.
import { installBodyContact } from "../bodyContact";
import "@babylonjs/core/Loading/loadingScreen";
import "@babylonjs/core/Culling/ray"; // scene.createPickingRay (posing, zoom toward the mouse)
import "@babylonjs/core/Rendering/depthRendererSceneComponent";
import "@babylonjs/core/Lights/Shadows/shadowGeneratorSceneComponent";
import "@babylonjs/core/PostProcesses/RenderPipeline/postProcessRenderPipelineManagerSceneComponent";
import "@babylonjs/core/Rendering/prePassRendererSceneComponent"; // ambient occlusion reads depth and normals from the pre-pass

import { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import type { Camera } from "@babylonjs/core/Cameras/camera";
import { Engine } from "@babylonjs/core/Engines/engine";
import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import { HemisphericLight } from "@babylonjs/core/Lights/hemisphericLight";
import { ShadowGenerator } from "@babylonjs/core/Lights/Shadows/shadowGenerator";
import { LoadAssetContainerAsync } from "@babylonjs/core/Loading/sceneLoader";
import type { AssetContainer } from "@babylonjs/core/assetContainer";
import { ColorCurves } from "@babylonjs/core/Materials/colorCurves";
import { ImageProcessingConfiguration } from "@babylonjs/core/Materials/imageProcessingConfiguration";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Color3, Color4 } from "@babylonjs/core/Maths/math.color";
import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { CreateGround } from "@babylonjs/core/Meshes/Builders/groundBuilder";
import { CreateLineSystem } from "@babylonjs/core/Meshes/Builders/linesBuilder";
import type { LinesMesh } from "@babylonjs/core/Meshes/linesMesh";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { DefaultRenderingPipeline } from "@babylonjs/core/PostProcesses/RenderPipeline/Pipelines/defaultRenderingPipeline";
import { SSAO2RenderingPipeline } from "@babylonjs/core/PostProcesses/RenderPipeline/Pipelines/ssao2RenderingPipeline";
import { Scene } from "@babylonjs/core/scene";

import { RegisterMmdOutlineRenderer } from "babylon-mmd/esm/Loader/mmdOutlineRenderer";
import type { MmdStandardMaterial } from "babylon-mmd/esm/Loader/mmdStandardMaterial";
import { MmdStandardMaterialBuilder } from "babylon-mmd/esm/Loader/mmdStandardMaterialBuilder";
import { RegisterPmxLoader } from "babylon-mmd/esm/Loader/pmxLoader";
import "babylon-mmd/esm/Runtime/Animation/mmdRuntimeModelAnimation";
import type { MmdMesh } from "babylon-mmd/esm/Runtime/mmdMesh";
import type { MmdModel } from "babylon-mmd/esm/Runtime/mmdModel";
import { MmdRuntime } from "babylon-mmd/esm/Runtime/mmdRuntime";
import { MmdStandardMaterialProxy } from "babylon-mmd/esm/Runtime/mmdStandardMaterialProxy";
import { MmdWasmInstanceTypeSPR } from "babylon-mmd/esm/Runtime/Optimized/InstanceType/singlePhysicsRelease";
import { GetMmdWasmInstance } from "babylon-mmd/esm/Runtime/Optimized/mmdWasmInstance";
import { MultiPhysicsRuntime } from "babylon-mmd/esm/Runtime/Optimized/Physics/Bind/Impl/multiPhysicsRuntime";
import { MmdBulletPhysics } from "babylon-mmd/esm/Runtime/Optimized/Physics/mmdBulletPhysics";

import type { Placement } from "../../../shared/cast";
import type { ModelParts } from "../../../shared/parts";
import type { ChestMode, ChestStrength } from "../../../shared/chest";
import { describeRepair, repairPhysics } from "../../../shared/physicsRepair";
import { type ChestSetup, prepareChest, useMmdChestJoints } from "../chest";
import type { LightSettings, RenderSettings } from "../../../shared/workshop";
import { applySnowbreakStyle, defaultTuning, type StyleHandle, type StyleTuning } from "../renderStyle";
import { partsOf, toLocalUrl } from "../stage";
import { PMX_CAST_SELF_SHADOW, PMX_GROUND_SHADOW, PMX_RECEIVE_SELF_SHADOW } from "../../../shared/shading";
import { FollowBounds } from "./bounds";
import { SoftShading } from "./shading";
import { useFacingNormalsForAo } from "./aoNormals";

RegisterPmxLoader();
RegisterMmdOutlineRenderer();

const DEG = Math.PI / 180;
/** The floor's side, and the grid: lines every unit out to GRID_INNER, every 5 fading out by GRID_OUTER */
const FLOOR_SIZE = 600;
const GRID_INNER = 30;
const GRID_OUTER = 80;

export interface BoneMeta {
    name: string;
    parent: number;
    flag: number;
    /** IK bone: the bone it pulls and the bones it turns */
    ik: { target: number; links: number[] } | null;
    /** Takes (some of) another bone's rotation: eyes from 両目, D bones, twist helpers */
    appendFrom: number | null;
    /** Moved by a physics rigid body (hair, skirt, chest...) */
    physics: boolean;
}

export interface MorphMeta {
    name: string;
    category: number;
    type: number;
}

export interface ModelInfo {
    name: string;
    comment: string;
    vertices: number;
    faces: number;
    materials: string[];
    bones: number;
    morphs: number;
    rigidBodies: number;
    textures: string[];
    /** Broken physics values repaired when the model loaded, in words ("" = none) */
    physicsFix: string;
}

export interface LoadedModel {
    path: string;
    mesh: MmdMesh;
    model: MmdModel;
    bones: BoneMeta[];
    morphs: MorphMeta[];
    parts: ModelParts;
    partMeshes: Map<string, AbstractMesh[]>;
    info: ModelInfo;
    /** Every material, with the outline it came with */
    materials: { material: MmdStandardMaterial; color: Color3; width: number; outline: boolean; flag: number }[];
    container: AssetContainer;
    /** Her height at rest (from the vertices: bounding boxes of skinned meshes can be far too big) */
    height: number;
    /** What moves her chest: her own physics, the simulated spring (driven by the rig), or nothing */
    chest: ChestSetup;
    /** Her bounding boxes, kept around her wherever a dance takes her (else she is not drawn out there) */
    bounds: FollowBounds;
}

const hex = (c: string): Color3 => Color3.FromHexString(c);

/** Direction a light shines, from where it comes: azimuth 0 = from the camera side, positive = from screen right */
export function lightDirection(azimuthDeg: number, elevationDeg: number): Vector3 {
    const az = azimuthDeg * DEG;
    const el = elevationDeg * DEG;
    const from = new Vector3(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el));
    return from.scale(-1);
}

export class WorkshopScene {
    readonly engine: Engine;
    readonly scene: Scene;
    readonly camera: ArcRotateCamera;
    readonly sun: DirectionalLight;
    readonly hemi: HemisphericLight;
    readonly rimLight: DirectionalLight;
    readonly shadows: ShadowGenerator;
    readonly pipeline: DefaultRenderingPipeline;
    readonly ground: Mesh;
    readonly grid: LinesMesh;
    runtime!: MmdRuntime;
    /** Everyone on the stage */
    readonly models: LoadedModel[] = [];
    private styles = new Map<LoadedModel, StyleHandle>();
    readonly tuning: StyleTuning = defaultTuning();
    private renderSettings: RenderSettings | null = null;
    /** A copy of the render settings last applied: the panels change the settings object in place */
    private appliedRender: RenderSettings | null = null;
    private lightSettings: LightSettings | null = null;
    /** Soft shading swaps each model's toon textures: kept per model, so taking one off gives hers back */
    private shadings = new Map<LoadedModel, SoftShading>();
    /** Ambient occlusion (缝隙暗影), made when first wanted and thrown away when turned off */
    private ssao: SSAO2RenderingPipeline | null = null;
    /** Physics: rigid bodies move the bones (true) or follow them (false) */
    physicsOn = true;
    /** Arms kept out of the body (render settings → 手臂不穿进身体) */
    bodyContactOn = true;
    private rendering = true;
    /** 场景道具 on the stage: scenes take the shadows (all of them, when the floor shows shadows), props also cast */
    private readonly setMeshes = new Set<AbstractMesh>();
    /** A scene shows: its floor is the floor, the workshop's own floor and grid go */
    private stageFloor = true;

    private constructor(readonly canvas: HTMLCanvasElement) {
        this.engine = new Engine(canvas, false, {
            preserveDrawingBuffer: true, // screenshots read the finished frame
            stencil: true,
            alpha: true,
            premultipliedAlpha: false
        });
        this.scene = new Scene(this.engine);
        const scene = this.scene;
        scene.clearColor = new Color4(0.17, 0.18, 0.2, 1);
        scene.ambientColor = new Color3(0, 0, 0);

        this.camera = new ArcRotateCamera("camera", -Math.PI / 2, Math.PI / 2.15, 32, new Vector3(0, 10, 0), scene);
        const cam = this.camera;
        cam.lowerRadiusLimit = 1e-4;
        cam.upperRadiusLimit = 400;
        cam.lowerBetaLimit = 0.01;
        cam.upperBetaLimit = Math.PI - 0.01;
        cam.inertia = 0.55;
        cam.panningInertia = 0.55;
        cam.angularSensibilityX = 500;
        cam.angularSensibilityY = 500;
        cam.attachControl(canvas, true);
        // the wheel is handled by the workshop itself (zoom toward the mouse, trackpad panning)
        cam.inputs.removeByType("ArcRotateCameraMouseWheelInput");
        scene.onBeforeRenderObservable.add(() => {
            // close up: the near plane shrinks with the distance, so nothing gets cut away even at the eyelashes
            cam.minZ = Math.min(1, Math.max(1e-4, cam.radius * 0.01));
            cam.maxZ = Math.min(2000, Math.max(60, cam.radius * 4000));
            // panning follows the mouse one to one at the target's distance
            const viewHeight = 2 * cam.radius * Math.tan(cam.fov / 2);
            cam.panningSensibility = Math.max(1e-3, this.engine.getRenderHeight() / Math.max(1e-6, viewHeight));
        });

        this.hemi = new HemisphericLight("ambient", new Vector3(0, 1, 0), scene);
        this.hemi.specular = new Color3(0, 0, 0);
        this.sun = new DirectionalLight("sun", lightDirection(-8.5, 26.3), scene);
        this.sun.position = new Vector3(0, 40, -40);
        this.rimLight = new DirectionalLight("rim", new Vector3(0, -0.35, -1).normalize(), scene);
        this.rimLight.specular = new Color3(0, 0, 0);

        this.shadows = new ShadowGenerator(2048, this.sun);
        this.shadows.usePercentageCloserFiltering = true;
        this.shadows.filteringQuality = ShadowGenerator.QUALITY_HIGH;
        this.shadows.bias = 0.002;
        this.shadows.normalBias = 0.02;
        this.sun.autoUpdateExtends = true;
        this.sun.shadowMinZ = 0.1;
        this.sun.shadowMaxZ = 200;

        // dances walk far (50 units and more): the floor reaches well past the grid
        this.ground = CreateGround("floor", { width: FLOOR_SIZE, height: FLOOR_SIZE }, scene);
        const floorMaterial = new StandardMaterial("floor", scene);
        floorMaterial.specularColor = new Color3(0, 0, 0);
        this.ground.material = floorMaterial;
        this.ground.receiveShadows = true;
        this.ground.isPickable = false;
        this.grid = this.makeGrid();

        this.pipeline = new DefaultRenderingPipeline("post", true, scene, [cam]);
        this.viewCameras.push(cam);
        this.pipeline.imageProcessingEnabled = true;
        this.pipeline.imageProcessing.toneMappingEnabled = false;
        this.pipeline.imageProcessing.colorCurvesEnabled = true;
        this.pipeline.imageProcessing.colorCurves = new ColorCurves();
        this.pipeline.bloomThreshold = 0.75;
        this.pipeline.bloomKernel = 64;
    }

    /** The camera the view is seen through: the orbiting one, or a dance's camera while it is followed */
    get view(): Camera {
        return this.scene.activeCamera ?? this.camera;
    }

    /** Every camera the view can be seen through, all with the same post effects */
    private readonly viewCameras: Camera[] = [];

    /** Another camera the view can be seen through (a dance's camera): it gets the post effects too */
    addViewCamera(cam: Camera): void {
        this.viewCameras.push(cam);
        this.pipeline.addCamera(cam);
        // ambient occlusion has to come before the others: made again with every camera
        if (this.ssao && this.renderSettings) {
            this.ssao.dispose();
            this.ssao = null;
            this.applyAo(this.renderSettings);
        }
    }

    static async create(canvas: HTMLCanvasElement): Promise<WorkshopScene> {
        const ws = new WorkshopScene(canvas);
        try {
            const wasm = await GetMmdWasmInstance(new MmdWasmInstanceTypeSPR());
            const physics = new MultiPhysicsRuntime(wasm);
            physics.setGravity(new Vector3(0, -98, 0));
            physics.register(ws.scene);
            ws.runtime = new MmdRuntime(ws.scene, new MmdBulletPhysics(physics));
        } catch (e) {
            console.warn("[工坊] 物理引擎没加载上，先不用物理:", e);
            ws.runtime = new MmdRuntime(ws.scene);
        }
        ws.runtime.loggingEnabled = true;
        ws.runtime.register(ws.scene);
        // after the runtime moved the bones (and physics moved hair and skirts), before Babylon picks what to draw
        ws.scene.onBeforeRenderObservable.add(() => {
            for (const m of ws.models) m.bounds.update();
        });
        ws.engine.runRenderLoop(() => {
            if (ws.rendering) ws.scene.render();
        });
        window.addEventListener("resize", () => ws.engine.resize());
        // nothing to draw while the window is hidden or minimised
        document.addEventListener("visibilitychange", () => {
            ws.rendering = document.visibilityState === "visible";
        });
        return ws;
    }

    /**
     * Lines every unit over the middle of the stage, every 5 units around it, fading out toward the edge (so a dance
     * that walks far still has the floor marked under her, and the stage has no hard border)
     */
    private makeGrid(): LinesMesh {
        const lines: Vector3[][] = [];
        const colors: Color4[][] = [];
        const inner = GRID_INNER;
        const outer = GRID_OUTER;
        const fade = (d: number): number => (d <= inner ? 1 : Math.max(0, 1 - (d - inner) / (outer - inner)));
        const along = (i: number, alpha: number, far: boolean): void => {
            const stops = far ? [-outer, -inner, inner, outer] : [-inner, inner];
            const color = (t: number): Color4 => new Color4(1, 1, 1, alpha * fade(Math.max(Math.abs(i), Math.abs(t))));
            lines.push(stops.map((t) => new Vector3(i, 0.003, t)));
            lines.push(stops.map((t) => new Vector3(t, 0.003, i)));
            colors.push(stops.map(color), stops.map(color));
        };
        for (let i = -outer; i <= outer; i++) {
            const major = i % 5 === 0;
            if (!major && Math.abs(i) > inner) continue;
            along(i, i === 0 ? 0.32 : major ? 0.18 : 0.08, major);
        }
        const grid = CreateLineSystem("grid", { lines, colors, useVertexAlpha: true }, this.scene);
        grid.isPickable = false;
        return grid;
    }

    // ---------- model ----------

    /** One more model on the stage (the others stay) */
    async addModel(path: string, chestChoice: { mode: ChestMode; strength: ChestStrength } = { mode: "auto", strength: "mid" }): Promise<LoadedModel> {
        // the PMX material flags say which shadows each part takes part in (eyes and faces are often kept out)
        const builder = new MmdStandardMaterialBuilder();
        const flags = new Map<unknown, number>();
        builder.afterBuildSingleMaterial = (material, _index, info) => flags.set(material, info.flag);
        const container = await LoadAssetContainerAsync(toLocalUrl(path), this.scene, {
            pluginOptions: { mmdmodel: { materialBuilder: builder, loggingEnabled: true, preserveSerializationData: true } }
        });
        container.addAllToScene();
        const mesh = container.meshes[0] as MmdMesh;
        const meta = mesh.metadata;
        // before anything reads the physics: values the engine cannot simulate (hair that vanishes or falls off)
        const physicsFix = describeRepair(repairPhysics(meta));
        if (physicsFix) console.info(`[工坊] 物理：${physicsFix}`);

        const physicsBones = new Set<number>();
        for (const body of meta.rigidBodies) if (body.physicsMode !== 0 && body.boneIndex >= 0) physicsBones.add(body.boneIndex);
        const bones: BoneMeta[] = meta.bones.map((b, i) => ({
            name: b.name,
            parent: b.parentBoneIndex,
            flag: b.flag,
            ik: b.ik ? { target: b.ik.target, links: b.ik.links.map((l) => l.target) } : null,
            appendFrom: b.appendTransform && (b.flag & 0x0100) !== 0 ? b.appendTransform.parentIndex : null,
            physics: physicsBones.has(i)
        }));
        const morphs: MorphMeta[] = meta.morphs.map((m) => ({ name: m.name, category: m.category, type: m.type }));
        const { parts, partMeshes } = partsOf(mesh);
        // the chest, as on the pet (same setting): a rig that rattles gets the spring instead of its own physics. The
        // chest bones stay marked as physics bones above, so poses never hold them and the spring is never saved.
        const chest = prepareChest(meta, chestChoice, true);
        console.info(`[工坊] 胸部：${chest.why}`);

        const allMeshes = [mesh, ...mesh.getChildMeshes(false)];
        const geometries = new Set<unknown>();
        let vertices = 0;
        let faces = 0;
        const textures = new Set<string>();
        const materials: LoadedModel["materials"] = [];
        const seen = new Set<unknown>();
        for (const m of allMeshes) {
            const g = (m as Mesh).geometry;
            if (g && !geometries.has(g)) {
                geometries.add(g);
                vertices += g.getTotalVertices();
            }
            faces += m.getTotalIndices() / 3;
            const mat = m.material as MmdStandardMaterial | null;
            if (mat && !seen.has(mat)) {
                seen.add(mat);
                for (const t of mat.getActiveTextures()) if (t.name) textures.add(t.name.split(/[\\/]/).pop()!.split("?")[0]!);
                if ("outlineColor" in mat) {
                    const flag = flags.get(mat) ?? PMX_GROUND_SHADOW | PMX_CAST_SELF_SHADOW | PMX_RECEIVE_SELF_SHADOW;
                    materials.push({ material: mat, color: mat.outlineColor.clone(), width: mat.outlineWidth, outline: mat.renderOutline, flag });
                    useFacingNormalsForAo(mat);
                }
            }
            // a part casts a shadow if its author let it cast one, on the floor or on the model
            const flag = mat ? flags.get(mat) : undefined;
            if (flag === undefined || (flag & (PMX_GROUND_SHADOW | PMX_CAST_SELF_SHADOW)) !== 0) this.shadows.addShadowCaster(m, false);
        }
        const info: ModelInfo = {
            name: meta.header.modelName || path.split(/[\\/]/).pop()!,
            comment: meta.header.comment ?? "",
            vertices,
            faces: Math.round(faces),
            materials: meta.materials.map((m) => m.name),
            bones: meta.bones.length,
            morphs: meta.morphs.length,
            rigidBodies: meta.rigidBodies.length,
            textures: [...textures].sort(),
            physicsFix
        };

        const needsStrands = meta.rigidBodies.length === 0;
        const model = this.runtime.createMmdModel(mesh, {
            materialProxyConstructor: MmdStandardMaterialProxy,
            buildPhysics: true
        });
        installBodyContact(model, () => this.physicsOn, needsStrands, () => this.bodyContactOn);
        // the chest's own physics, built MMD's way, as on the pet
        if (useMmdChestJoints(model, chest) > 0) console.info(`[工坊] 胸部：${chest.mmdJoints} 个胸部关节按 MMD 原版方式算`);
        // her height at rest, from the vertices themselves (bounding boxes of skinned meshes can be far too big)
        let minY = Number.POSITIVE_INFINITY;
        let maxY = Number.NEGATIVE_INFINITY;
        for (const g of geometries) {
            const pos = (g as Mesh["geometry"])?.getVerticesData("position");
            if (!pos) continue;
            for (let i = 1; i < pos.length; i += 3) {
                if (pos[i]! < minY) minY = pos[i]!;
                if (pos[i]! > maxY) maxY = pos[i]!;
            }
        }
        const height = maxY > minY ? maxY - minY : 20;
        const bounds = new FollowBounds(model, mesh, height, () => this.physicsOn);
        const loaded: LoadedModel = { path, mesh, model, bones, morphs, parts, partMeshes, info, materials, container, height, chest, bounds };
        this.models.push(loaded);
        this.physicsOf(loaded, this.physicsOn);
        if (this.renderSettings) this.applyRender(this.renderSettings, true);
        return loaded;
    }

    /** Take a model off the stage */
    removeModel(loaded: LoadedModel): void {
        const i = this.models.indexOf(loaded);
        if (i < 0) return;
        this.models.splice(i, 1);
        this.styles.get(loaded)?.dispose();
        this.styles.delete(loaded);
        this.shadings.get(loaded)?.reset();
        this.shadings.delete(loaded);
        for (const m of [loaded.mesh, ...loaded.mesh.getChildMeshes(false)]) this.shadows.removeShadowCaster(m, false);
        this.runtime.destroyMmdModel(loaded.model);
        loaded.container.dispose();
    }

    /** Her spot on the floor: the whole model moves and turns (her pose and motion stay her own) */
    place(loaded: LoadedModel, p: Placement): void {
        const mesh = loaded.mesh;
        mesh.position.set(p.x, 0, p.z);
        // a model faces -z; turning by -yaw around y makes her face (sin yaw, 0, -cos yaw)
        mesh.rotationQuaternion = Quaternion.RotationAxis(Vector3.Up(), (-p.yaw * Math.PI) / 180);
        mesh.computeWorldMatrix(true);
    }

    setPhysics(on: boolean): void {
        this.physicsOn = on;
        for (const m of this.models) this.physicsOf(m, on);
    }

    private physicsOf(loaded: LoadedModel, on: boolean): void {
        loaded.model.rigidBodyStates.fill(on ? 1 : 0);
        if (on) loaded.model.initializePhysics();
    }

    /** Hair and skirts back to hanging naturally: one model (after she was moved) or everyone */
    resetPhysics(loaded?: LoadedModel): void {
        if (!this.physicsOn) return;
        for (const m of loaded ? [loaded] : this.models) m.model.initializePhysics();
    }

    // ---------- lights ----------

    applyLight(l: LightSettings): void {
        this.lightSettings = l;
        this.sun.direction = lightDirection(l.sunAzimuth, l.sunElevation);
        this.sun.position = this.sun.direction.scale(-40).add(new Vector3(0, 10, 0));
        this.sun.diffuse = hex(l.sunColor);
        this.sun.specular = hex(l.sunColor);
        this.sun.intensity = l.sunIntensity;
        this.hemi.diffuse = hex(l.ambientColor);
        this.hemi.groundColor = hex(l.ambientColor).scale(1 - l.ambientFalloff);
        this.hemi.intensity = l.ambientIntensity;
        this.rimLight.setEnabled(l.rim);
        this.rimLight.diffuse = hex(l.rimColor);
        this.rimLight.intensity = l.rimIntensity;
        this.syncShadows();
        const transparent = l.background === "transparent";
        const bg = hex(l.backgroundColor);
        // the post effects turn the frame from linear to screen colours, the clear colour included: give it linear,
        // so the background shows the colour that was picked (it used to come out much lighter)
        const lin = bg.toLinearSpace();
        this.scene.clearColor = transparent ? new Color4(0, 0, 0, 0) : new Color4(lin.r, lin.g, lin.b, 1);
        this.syncFloor();
        // the floor: a touch lighter than the background, so the shadow shows on it
        const lum = 0.299 * bg.r + 0.587 * bg.g + 0.114 * bg.b;
        (this.ground.material as StandardMaterial).diffuseColor = Color3.Lerp(bg, lum < 0.5 ? Color3.White() : Color3.Black(), 0.08);
        (this.ground.material as StandardMaterial).emissiveColor = bg.scale(0.6);
        this.grid.color = lum < 0.5 ? Color3.White() : Color3.Black();
    }

    /** The workshop's floor and grid: as 灯光 says, gone while a scene of 场景道具 stands there */
    private syncFloor(): void {
        const l = this.lightSettings;
        const floor = (l?.floor ?? true) && this.stageFloor;
        this.ground.setEnabled(floor && l?.background !== "transparent");
        this.grid.setEnabled(floor);
    }

    setStageFloor(show: boolean): void {
        this.stageFloor = show;
        this.syncFloor();
    }

    /** A scene or prop went on the stage: it takes shadows like the floor, a prop (`cast`) throws one too */
    addSetMeshes(meshes: readonly AbstractMesh[], cast: boolean): void {
        for (const m of meshes) {
            this.setMeshes.add(m);
            if (cast) this.shadows.addShadowCaster(m, false);
            if (m.material) useFacingNormalsForAo(m.material);
            m.receiveShadows = !!this.lightSettings?.shadow;
        }
    }

    removeSetMeshes(meshes: readonly AbstractMesh[]): void {
        for (const m of meshes) {
            this.setMeshes.delete(m);
            this.shadows.removeShadowCaster(m, false);
        }
    }

    /**
     * The main light casts shadows when the floor shows them (灯光 → 影子) or her body does (渲染 → 明暗 → 身上的影子).
     * A shadow on her own curved body needs its own bias (and a depth range fitted to her), or it speckles where the
     * light grazes the skin. Each part follows its PMX flags, as in MMD.
     */
    private syncShadows(): void {
        const l = this.lightSettings;
        const r = this.renderSettings;
        const floor = !!l?.shadow;
        const self = !!r?.selfShadow;
        this.sun.shadowEnabled = floor || self;
        this.ground.receiveShadows = floor;
        const softness = l?.shadowSoftness ?? 0.4;
        // soft (contact hardening) shadows are grainy on her own curved body, so with self-shadow it is plain PCF
        this.shadows.useContactHardeningShadow = this.sun.shadowEnabled && softness > 0.05 && !self;
        this.shadows.usePercentageCloserFiltering = !this.shadows.useContactHardeningShadow;
        this.shadows.contactHardeningLightSizeUVRatio = 0.01 + 0.25 * softness;
        this.sun.autoCalcShadowZBounds = self;
        if (!self) {
            this.sun.shadowMinZ = 0.1;
            this.sun.shadowMaxZ = 200;
        }
        this.shadows.bias = self ? 0.006 : 0.002;
        this.shadows.normalBias = self ? 0.05 : 0.02;
        for (const m of this.setMeshes) m.receiveShadows = floor;
        // only the parts the model's author lets receive them (faces and eyes usually do not)
        for (const cur of this.models) {
            const flags = new Map<unknown, number>(cur.materials.map((m) => [m.material, m.flag]));
            for (const m of [cur.mesh, ...cur.mesh.getChildMeshes(false)]) {
                const flag = flags.get(m.material) ?? PMX_RECEIVE_SELF_SHADOW;
                m.receiveShadows = self && (flag & PMX_RECEIVE_SELF_SHADOW) !== 0;
            }
        }
    }

    // ---------- rendering ----------

    applyRender(r: RenderSettings, modelChanged = false): void {
        const prev = this.appliedRender;
        this.renderSettings = r;
        this.appliedRender = { ...r, snowbreak: { ...r.snowbreak } };

        // style: the game look is added once per model and then only switched on and off
        const t = this.tuning;
        t.rim = r.snowbreak.rim;
        t.rimColor = hex(r.snowbreak.rimColor);
        t.rimPower = r.snowbreak.rimPower;
        t.faceFlatten = r.snowbreak.faceFlatten;
        t.hairShine = r.snowbreak.hairShine;
        t.saturation = r.snowbreak.saturation;
        for (const model of this.models) {
            const style = this.styles.get(model);
            if (r.style === "snowbreak" && !style) {
                t.enabled = true;
                const made = applySnowbreakStyle({ scene: this.scene, mesh: model.mesh, model: model.model, sun: this.sun, hemi: this.hemi }, { tuning: t, setLights: false });
                if (made) {
                    this.styles.set(model, made);
                    void made.ready.then(() => this.applyOutline());
                }
            } else if (style) {
                style.setEnabled(r.style === "snowbreak");
            }
        }
        if (modelChanged || !prev || prev.style !== r.style || prev.outline !== r.outline || prev.outlineScale !== r.outlineScale || prev.outlineColor !== r.outlineColor) {
            this.applyOutline();
        }

        // light and shade: the model's own toon steps or a smooth gradient; shadows on her body; creases
        for (const model of this.models) {
            let shading = this.shadings.get(model);
            if (!shading) {
                shading = new SoftShading(this.scene);
                this.shadings.set(model, shading);
            }
            shading.apply(model.materials, r.shading === "soft", r.softness, r.shadowDepth);
        }
        this.syncShadows();
        this.applyAo(r);

        const p = this.pipeline;
        p.samples = r.antialias === "msaa" ? 4 : 1;
        p.fxaaEnabled = r.antialias === "fxaa";
        p.bloomEnabled = r.bloom > 0;
        p.bloomWeight = r.bloom;
        p.imageProcessing.toneMappingEnabled = r.filmic;
        p.imageProcessing.toneMappingType = ImageProcessingConfiguration.TONEMAPPING_KHR_PBR_NEUTRAL;
        p.imageProcessing.exposure = r.exposure;
        p.imageProcessing.contrast = r.contrast;
        p.imageProcessing.colorCurves!.globalSaturation = (r.saturation - 1) * 100;
        p.imageProcessing.vignetteEnabled = r.vignette > 0;
        p.imageProcessing.vignetteWeight = r.vignette * 6;
        p.imageProcessing.vignetteStretch = 0.4;
        p.imageProcessing.vignetteColor = new Color4(0, 0, 0, 0);
        p.depthOfFieldEnabled = r.dof;
        if (r.dof) {
            p.depthOfField.focalLength = 50;
            p.depthOfField.fStop = 1.2 + (1 - r.dofStrength) * 10;
        }
        this.engine.setHardwareScalingLevel(1 / (Math.min(window.devicePixelRatio || 1, 2) * r.scale));
        this.scene.forceWireframe = r.wireframe;
        if (!prev || prev.physics !== r.physics || modelChanged) this.setPhysics(r.physics);
        this.bodyContactOn = r.bodyContact;
    }

    /**
     * Ambient occlusion: creases and the places where parts meet get darker (under the chin, between the legs, the
     * folds of clothes). It has to run before the other post effects (tone, bloom, depth of field), so the main
     * pipeline is taken off the camera and put back after it.
     */
    private applyAo(r: RenderSettings): void {
        const mgr = this.scene.postProcessRenderPipelineManager;
        if (r.ao > 0 && SSAO2RenderingPipeline.IsSupported) {
            if (!this.ssao) {
                const cams = this.viewCameras;
                mgr.detachCamerasFromRenderPipeline(this.pipeline.name, cams);
                // Depth and normals come from the pre-pass, written by each material's own shader: a see-through pixel
                // (alpha 0.4 or less) leaves them alone. The old geometry buffer wrote whole triangles of see-through
                // feathers, hair cards and lace, so their invisible parts cast triangle-shaped dark patches.
                this.ssao = new SSAO2RenderingPipeline("ao", this.scene, { ssaoRatio: 1, blurRatio: 1 }, cams);
                mgr.attachCamerasToRenderPipeline(this.pipeline.name, cams);
                this.ssao.samples = 16;
                this.ssao.expensiveBlur = true;
                this.ssao.base = 0.1;
            }
            this.ssao.totalStrength = r.ao;
            this.ssao.radius = Math.max(0, ...this.models.map((m) => m.height)) * 0.05 || 1;
            this.ssao.maxZ = 2000;
            this.ssao.textureSamples = r.antialias === "msaa" ? 4 : 1;
        } else if (this.ssao) {
            this.ssao.dispose();
            this.ssao = null;
        }
    }

    /** Outlines: on / off, width as a multiple of the model's (or the style's) own, one colour for all or their own */
    applyOutline(): void {
        const r = this.renderSettings;
        if (!r) return;
        for (const model of this.models) {
            const style = this.styles.get(model);
            for (const m of model.materials) {
                const base = style?.originalOutline(m.material) ?? { color: m.color, width: m.width };
                m.material.renderOutline = m.outline && r.outline;
                m.material.outlineWidth = base.width * r.outlineScale;
                m.material.outlineColor = r.outlineColor ? hex(r.outlineColor) : base.color.clone();
            }
        }
    }

    /**
     * The point of a body under the mouse (CSS pixels in the view), on the posed and skinned mesh as it is drawn
     * (hidden parts and hidden people left out), or null. For zooming toward what is under the mouse and double-click
     * centring.
     */
    surfaceAt(x: number, y: number): Vector3 | null {
        return this.pickAt(x, y)?.point ?? null;
    }

    /** Whose body is under the mouse, and where */
    pickAt(x: number, y: number): { point: Vector3; model: LoadedModel } | null {
        const ray = this.scene.createPickingRay(x, y, Matrix.Identity(), this.view);
        let best = Number.POSITIVE_INFINITY;
        let hit: Vector3 | null = null;
        let who: LoadedModel | null = null;
        const skinned = new Map<string, Float32Array | null>();
        const inv = new Matrix();
        for (const cur of this.models) {
            if (!cur.mesh.isEnabled()) continue;
            for (const node of [cur.mesh, ...cur.mesh.getChildMeshes(false)]) {
                const mesh = node as Mesh;
                if (!mesh.isEnabled() || !mesh.isVisible || !mesh.subMeshes?.length) continue;
                const indices = mesh.getIndices();
                if (!indices?.length) continue;
                // skinned positions, worked out once per geometry + skeleton + expression set (meshes may share them)
                const key = `${mesh.geometry?.uniqueId ?? mesh.uniqueId}:${mesh.skeleton?.uniqueId ?? -1}:${mesh.morphTargetManager?.uniqueId ?? -1}`;
                let pos = skinned.get(key);
                if (pos === undefined) {
                    pos = (mesh.getPositionData(true, true) as Float32Array | null) ?? null;
                    skinned.set(key, pos);
                }
                if (!pos) continue;
                const world = mesh.getWorldMatrix();
                world.invertToRef(inv);
                const o = Vector3.TransformCoordinates(ray.origin, inv);
                const d = Vector3.TransformNormal(ray.direction, inv);
                for (const sub of mesh.subMeshes) {
                    const end = sub.indexStart + sub.indexCount;
                    for (let i = sub.indexStart; i + 2 < end; i += 3) {
                        const t = rayTriangle(o, d, pos, indices[i]! * 3, indices[i + 1]! * 3, indices[i + 2]! * 3);
                        if (t > 0) {
                            const local = o.add(d.scale(t));
                            const p = Vector3.TransformCoordinates(local, world);
                            const dist = Vector3.Distance(p, ray.origin);
                            if (dist < best) {
                                best = dist;
                                hit = p;
                                who = cur;
                            }
                        }
                    }
                }
            }
        }
        return hit && who ? { point: hit, model: who } : null;
    }

    /** Depth of field focuses on what the camera looks at, `distance` away */
    updateFocus(distance = this.camera.radius): void {
        if (this.pipeline.depthOfFieldEnabled) this.pipeline.depthOfField.focusDistance = distance * 1000;
    }

    // ---------- screenshots ----------

    /**
     * A PNG of the 3D view at `scale` × the window's size (post effects included, the overlay not). With a transparent
     * background the PNG is see-through. `drawn` runs as soon as the picture is drawn, before the PNG is made (which
     * takes a while): a scene set up for the picture can be put back there, so nothing else sees it set up meanwhile.
     */
    async screenshot(scale: number, maxSide = 0, drawn?: () => void): Promise<Blob> {
        const engine = this.engine;
        const before = engine.getHardwareScalingLevel();
        this.rendering = false;
        try {
            let level = 1 / scale;
            if (maxSide > 0) level = Math.max(this.canvas.clientWidth, this.canvas.clientHeight) / maxSide;
            engine.setHardwareScalingLevel(level);
            this.scene.render();
            this.scene.render(); // the first frame after a resize can still be the old size in post effects
            const png = new Promise<Blob>((resolve, reject) => {
                this.canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("截图失败"))), "image/png");
            });
            // nothing is drawn again until the PNG is made (the loop is held above), so this leaves the picture as it is
            drawn?.();
            return await png;
        } finally {
            engine.setHardwareScalingLevel(before);
            this.rendering = document.visibilityState === "visible";
        }
    }
}

/** Möller–Trumbore: distance along the ray (in units of d) to the triangle a b c (offsets into pos), or -1 */
function rayTriangle(o: Vector3, d: Vector3, pos: Float32Array, a: number, b: number, c: number): number {
    const ax = pos[a]!, ay = pos[a + 1]!, az = pos[a + 2]!;
    const e1x = pos[b]! - ax, e1y = pos[b + 1]! - ay, e1z = pos[b + 2]! - az;
    const e2x = pos[c]! - ax, e2y = pos[c + 1]! - ay, e2z = pos[c + 2]! - az;
    const px = d.y * e2z - d.z * e2y, py = d.z * e2x - d.x * e2z, pz = d.x * e2y - d.y * e2x;
    const det = e1x * px + e1y * py + e1z * pz;
    if (Math.abs(det) < 1e-12) return -1;
    const inv = 1 / det;
    const tx = o.x - ax, ty = o.y - ay, tz = o.z - az;
    const u = (tx * px + ty * py + tz * pz) * inv;
    if (u < 0 || u > 1) return -1;
    const qx = ty * e1z - tz * e1y, qy = tz * e1x - tx * e1z, qz = tx * e1y - ty * e1x;
    const v = (d.x * qx + d.y * qy + d.z * qz) * inv;
    if (v < 0 || u + v > 1) return -1;
    return (e2x * qx + e2y * qy + e2z * qz) * inv;
}
