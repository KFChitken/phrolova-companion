// 场景：透明背景 + 灯光 + 相机 + 加载 PMX/VMD + MMD 运行时（含物理）
import { installBodyContact } from "./bodyContact";
import { type PhysicsSmoothing, physicsBodies, smoothPhysics } from "./physicsSmooth";
import "@babylonjs/core/Loading/loadingScreen";
import "@babylonjs/core/Rendering/depthRendererSceneComponent";

import { Engine } from "@babylonjs/core/Engines/engine";
import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import { HemisphericLight } from "@babylonjs/core/Lights/hemisphericLight";
import { LoadAssetContainerAsync } from "@babylonjs/core/Loading/sceneLoader";
import { Color3, Color4 } from "@babylonjs/core/Maths/math.color";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { Scene } from "@babylonjs/core/scene";

import { RegisterMmdOutlineRenderer } from "babylon-mmd/esm/Loader/mmdOutlineRenderer";
import type { MmdModelSerializationMetadata } from "babylon-mmd/esm/Loader/mmdModelMetadata";
import { MmdStandardMaterialBuilder } from "babylon-mmd/esm/Loader/mmdStandardMaterialBuilder";
import { OUTFIT_FRAME, readOutfitWardrobe } from "../../shared/outfits";
import { PmxObject } from "babylon-mmd/esm/Loader/Parser/pmxObject";
import { RegisterPmxLoader } from "babylon-mmd/esm/Loader/pmxLoader";
import "babylon-mmd/esm/Runtime/Animation/mmdRuntimeModelAnimation";
import { VmdLoader } from "babylon-mmd/esm/Loader/vmdLoader";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { MmdMesh } from "babylon-mmd/esm/Runtime/mmdMesh";
import type { MmdModel } from "babylon-mmd/esm/Runtime/mmdModel";
import { MmdRuntime } from "babylon-mmd/esm/Runtime/mmdRuntime";
import { MmdStandardMaterialProxy } from "babylon-mmd/esm/Runtime/mmdStandardMaterialProxy";
import { MmdWasmInstanceTypeSPR } from "babylon-mmd/esm/Runtime/Optimized/InstanceType/singlePhysicsRelease";
import { GetMmdWasmInstance } from "babylon-mmd/esm/Runtime/Optimized/mmdWasmInstance";
import { MultiPhysicsRuntime } from "babylon-mmd/esm/Runtime/Optimized/Physics/Bind/Impl/multiPhysicsRuntime";
import { MmdBulletPhysics } from "babylon-mmd/esm/Runtime/Optimized/Physics/mmdBulletPhysics";

import type { ChestMode, ChestStrength } from "../../shared/chest";
import type { PetFrame } from "../../shared/fit";
import { isFaceOverlayMaterial } from "../../shared/faceOverlay";
import { findPartSwitches, type ModelParts, partKeys } from "../../shared/parts";
import { describeRepair, repairPhysics } from "../../shared/physicsRepair";
import { pinSideLocks } from "../../shared/sideLocks";
import { looseCollisionGroup } from "../../shared/roomCollision";
import { type ChestSetup, NO_CHEST, prepareChest, useMmdChestJoints } from "./chest";
import { classifyMaterial, PART_LABEL } from "./renderStyle";

RegisterPmxLoader();
RegisterMmdOutlineRenderer();

/** 本地文件路径 → 主进程开放的 mmd-local:// 地址 */
export function toLocalUrl(path: string): string {
    const normalized = path.replace(/\\/g, "/");
    const withSlash = normalized.startsWith("/") ? normalized : "/" + normalized;
    return "mmd-local://file" + withSlash.split("/").map(encodeURIComponent).join("/");
}

export interface Stage {
    engine: Engine;
    scene: Scene;
    camera: FreeCamera;
    /** 主光（方向光）和环境光，渲染风格会用到 */
    sun: DirectionalLight;
    hemi: HemisphericLight;
    runtime: MmdRuntime;
    model: MmdModel | null;
    mesh: MmdMesh | null;
    hasIdleMotion: boolean;
    /** 模型里所有表情名（createMmdModel 会裁掉元数据，所以先记下来） */
    morphNames: string[];
    /** What moves her chest: the model's own physics, the simulated spring, or nothing */
    chest: ChestSetup;
    /** Broken physics values of the model that were repaired when it loaded, in words ("" = none) */
    physicsFix: string;
    /** Bones the physics moves are drawn without the step-to-step buzz, and settle while she keeps still (null without physics) */
    physicsSmooth?: PhysicsSmoothing | null;
    /** How the camera frames her: visible scene height at her depth, its centre, the camera position and target */
    view: { height: number; centerY: number; position: Vector3; target: Vector3 } | null;
    /** Parts that can be hidden (one per material) and the model's own hide/show switches */
    parts: ModelParts;
    /** The meshes that draw each part */
    partMeshes: Map<string, AbstractMesh[]>;
    /** The physics (null without): a room adds its furniture to it for her hair and clothes to rest on */
    physicsRuntime: MultiPhysicsRuntime | null;
    /** The collision group most of her hair and clothes collide with (-1: none), for those room bodies */
    looseGroup: number;
    /** Each of her materials' PMX flags (which shadows it takes part in, its edge), as the model was loaded */
    materialFlags: Map<unknown, number>;
    /** How thick her forearms' rigid bodies are (null: none), read before createMmdModel trims the metadata */
    forearmBodies?: Record<"R" | "L", number | null>;
    /** Each rigid body's physicsMode as the physics is built (0 = it follows its bone), read before that too */
    bodyModes?: readonly number[];
    /**
     * How much a pose made in code holds her arms now (0..1, e.g. 托腮): it keeps them off her own skin itself, so keeping
     * her arms out of her body (right-click → 手臂不穿进身体, rough shells round her body) gives way to it this much
     */
    armsPosed?: () => number;
}

export interface StageOptions {
    physics: boolean;
    /** The home is an opaque full-screen room; the pet is transparent */
    opaque?: boolean;
    /** Render resolution as a multiple of CSS pixels (default: the screen's, at most 2) */
    resolution?: number;
    /** The home draws its own frames (frame rate cap, pausing) */
    manualLoop?: boolean;
}

export async function createStage(canvas: HTMLCanvasElement, opts: StageOptions): Promise<Stage> {
    const engine = new Engine(canvas, true, {
        preserveDrawingBuffer: !opts.opaque, // 需要逐像素读透明度来判断鼠标是否在她身上
        stencil: true,
        alpha: !opts.opaque,
        premultipliedAlpha: false,
        antialias: true
    });
    engine.setHardwareScalingLevel(1 / (opts.resolution ?? Math.min(window.devicePixelRatio, 2)));

    const scene = new Scene(engine);
    // The app handles the mouse itself (main.ts). Babylon's own pointer input calls preventDefault() on every
    // pointerdown, which stops the browser from sending mousedown / mouseup: clicking and dragging her did nothing.
    // It would also pick meshes on every mouse move, which nothing here uses. (The home turns it back on for its
    // layout gizmos; it listens to pointer events, which preventDefault does not stop.)
    scene.detachControl();
    scene.clearColor = opts.opaque ? new Color4(0.05, 0.045, 0.06, 1) : new Color4(0, 0, 0, 0);

    const camera = new FreeCamera("camera", new Vector3(0, 10, -40), scene);
    camera.fov = 0.5;
    camera.minZ = 0.5;
    camera.setTarget(new Vector3(0, 10, 0));

    // 环境光：上下一样亮（groundColor = 白），低头时脸不会因为“朝下”而变暗
    const hemi = new HemisphericLight("hemi", new Vector3(0, 1, 0), scene);
    hemi.intensity = 0.35;
    hemi.groundColor = new Color3(1, 1, 1);
    hemi.specular = new Color3(0, 0, 0);
    // 主光：从正前方略偏上打过来。MMD 默认光从侧上方来，桌宠总是正面看，
    // 低头或转头时脸会掉进卡通阴影里（一半亮一半暗），正面光可以避免
    const sun = new DirectionalLight("sun", new Vector3(0.15, -0.5, 1), scene);
    sun.intensity = 0.75;
    // 「尘白禁区游戏风」会在模型加载后改灯光（见 renderStyle.ts）

    let runtime: MmdRuntime;
    let physicsRuntime: MultiPhysicsRuntime | null = null;
    if (opts.physics) {
        const wasm = await GetMmdWasmInstance(new MmdWasmInstanceTypeSPR());
        physicsRuntime = new MultiPhysicsRuntime(wasm);
        physicsRuntime.setGravity(new Vector3(0, -98, 0));
        physicsRuntime.register(scene);
        runtime = new MmdRuntime(scene, new MmdBulletPhysics(physicsRuntime));
    } else {
        runtime = new MmdRuntime(scene);
    }
    runtime.loggingEnabled = true;
    runtime.register(scene);

    window.addEventListener("resize", () => engine.resize());
    if (!opts.manualLoop) engine.runRenderLoop(() => scene.render());

    return {
        engine,
        scene,
        camera,
        sun,
        hemi,
        runtime,
        model: null,
        mesh: null,
        hasIdleMotion: false,
        morphNames: [],
        chest: NO_CHEST,
        physicsFix: "",
        view: null,
        parts: { parts: [], kinds: [], switches: [], unseen: [] },
        partMeshes: new Map(),
        physicsRuntime,
        looseGroup: -1,
        materialFlags: new Map()
    };
}

export async function loadModel(
    stage: Stage,
    pmxPath: string,
    physics: boolean,
    chest: { mode: ChestMode; strength: ChestStrength } = { mode: "auto", strength: "mid" },
    /** Keep her forearms and hands out of her body (right-click → 手臂不穿进身体) */
    bodyContact = true
): Promise<void> {
    const materialBuilder = new MmdStandardMaterialBuilder();
    const flags = new Map<unknown, number>();
    materialBuilder.afterBuildSingleMaterial = (material, _index, info) => {
        flags.set(material, info.flag);
    };
    const container = await LoadAssetContainerAsync(toLocalUrl(pmxPath), stage.scene, {
        pluginOptions: { mmdmodel: { materialBuilder, loggingEnabled: true, preserveSerializationData: true } }
    });
    container.addAllToScene();
    const mesh = container.meshes[0] as MmdMesh;
    stage.morphNames = mesh.metadata.morphs.map((m) => m.name);
    // before the physics is built: values the engine cannot simulate (hair that vanishes or falls off) are repaired
    stage.physicsFix = describeRepair(repairPhysics(mesh.metadata));
    if (stage.physicsFix) console.info(`[弗洛洛] 物理：${stage.physicsFix}`);
    // her side locks keep the fan of strands they were modelled with (the physics folds it into one edge across her cheek)
    const sideLocks = physics ? pinSideLocks(mesh.metadata) : 0;
    if (sideLocks) console.info(`[弗洛洛] 物理：鬓发跟着头走（${sideLocks} 块）`);
    // before the physics is built: a chest that is not left to the model's own physics follows its bones
    stage.chest = prepareChest(mesh.metadata, chest, physics);
    console.info(`[弗洛洛] 胸部：${stage.chest.why}`);
    recordParts(stage, mesh);
    stage.bodyModes = mesh.metadata.rigidBodies.map((b) => b.physicsMode);
    stage.looseGroup = looseCollisionGroup(mesh.metadata.rigidBodies);
    stage.forearmBodies = forearmBodies(mesh.metadata);
    const needsStrands = mesh.metadata.rigidBodies.length === 0;
    const bodies = physicsBodies(mesh.metadata);
    const model = stage.runtime.createMmdModel(mesh, {
        materialProxyConstructor: MmdStandardMaterialProxy,
        buildPhysics: physics
    });
    installBodyContact(model, () => physics, needsStrands, () => (bodyContact ? 1 - Math.min(1, Math.max(0, stage.armsPosed?.() ?? 0)) : 0));
    // (a wind is gravity turned sideways, see study/wind.ts: cloth sways then, and is left to)
    const gravity = new Vector3();
    const windy = (): boolean => {
        stage.physicsRuntime?.getGravityToRef(gravity);
        return Math.hypot(gravity.x, gravity.z) > 0.02 * Math.abs(gravity.y);
    };
    stage.physicsSmooth = physics ? smoothPhysics(model, stage.scene, bodies, windy) : null;
    const legIk = steadyLegIk(model);
    if (legIk) console.info(`[弗洛洛] 腿的 IK：每帧算 ${LEG_IK_ITERATIONS} 次（模型自己设的是 ${legIk} 次）`);
    // the chest's own physics, built MMD's way (otherwise a wide chest rig sits lifted while she stands still)
    if (useMmdChestJoints(model, stage.chest) > 0) console.info(`[弗洛洛] 胸部：${stage.chest.mmdJoints} 个胸部关节按 MMD 原版方式算`);
    stage.mesh = mesh;
    stage.model = model;
    stage.materialFlags = flags;
    frameCamera(stage);

    // 方便在开发者工具里查看这个模型实际用的骨骼和表情名
    console.info("[弗洛洛] 骨骼:", model.runtimeBones.map((b) => b.name).join(", "));
    console.info("[弗洛洛] 表情:", stage.morphNames.join(", "));
}

/** The radius of each forearm's own rigid body (a sphere or capsule that follows the elbow bone), null where it has none */
function forearmBodies(metadata: MmdMesh["metadata"]): Record<"R" | "L", number | null> {
    const radius = (side: "左" | "右"): number | null => {
        const i = metadata.bones.findIndex((b) => b.name === side + "ひじ" || b.name === side + "肘");
        if (i < 0) return null;
        const body = metadata.rigidBodies.find((b) => b.boneIndex === i && b.physicsMode === 0 && (b.shapeType === 0 || b.shapeType === 2));
        return body ? body.shapeSize[0]! : null;
    };
    return { R: radius("右"), L: radius("左") };
}

/**
 * How many times a frame her leg IK solves, at least. MMD's IK closes in on a target slowly when the leg is near
 * straight (as when walking: a foot right under her, or pushing off behind): babylon-mmd's own solver on a leg like
 * hers ends 0.2 short at 15 times, 0.05–0.08 at 40 (what models usually ask), under 0.01 from 128 up to 0.99 of the
 * leg. Costs about 0.1 ms a leg a frame while a leg is near straight; it stops as soon as the foot is on its target
 */
export const LEG_IK_ITERATIONS = 128;

/** Her leg IK solves at least LEG_IK_ITERATIONS times a frame. Returns what her model asked when that was fewer, else 0 */
function steadyLegIk(model: MmdModel): number {
    let was = 0;
    for (const bone of model.runtimeBones) {
        if (bone.name !== "左足ＩＫ" && bone.name !== "右足ＩＫ") continue;
        const solver = (bone as unknown as { ikSolver?: { iteration: number } | null }).ikSolver;
        if (!solver || solver.iteration >= LEG_IK_ITERATIONS) continue;
        was = Math.max(was, solver.iteration);
        solver.iteration = LEG_IK_ITERATIONS;
    }
    return was;
}

/**
 * Every material is a part that can be hidden: the loader gives each material its own mesh. Recorded before
 * createMmdModel, which strips the metadata. A model with a single material has nothing to hide separately.
 */
function recordParts(stage: Stage, mesh: MmdMesh): void {
    const found = partsOf(mesh);
    stage.partMeshes = found.partMeshes;
    stage.parts = found.parts;
}

/** The parts of a freshly loaded model (call before createMmdModel) and the meshes that draw each one */
export function partsOf(mesh: MmdMesh): { parts: ModelParts; partMeshes: Map<string, AbstractMesh[]> } {
    const { materials, meshes, morphs } = mesh.metadata;
    const meta = mesh.metadata as Partial<MmdModelSerializationMetadata>;
    const wardrobe = meta.displayFrames?.find((frame) => frame.name === "换装" || frame.englishName === "Wardrobe");
    const wardrobeMorphs = wardrobe?.frames.filter((frame) => frame.type === PmxObject.DisplayFrame.FrameData.FrameType.Morph)
        .map((frame) => frame.index);
    const variantGroups = meta.displayFrames?.filter((frame) => frame.englishName.startsWith("Wardrobe alternatives/"))
        .map((frame) => frame.frames.filter((entry) => entry.type === PmxObject.DisplayFrame.FrameData.FrameType.Morph)
            .map((entry) => morphs[entry.index]?.name).filter((name): name is string => !!name));
    const recipeFrame = meta.displayFrames?.find(f => f.englishName.startsWith(OUTFIT_FRAME));
    const outfitWardrobe = readOutfitWardrobe(recipeFrame?.englishName, new Set(morphs.map(m => m.name)));
    const ruleNames = new Set(outfitWardrobe?.rules.map(r => r.morph));
    const switchIndices = [...new Set([...(wardrobeMorphs ?? []), ...morphs.flatMap((m, i) => ruleNames.has(m.name) ? [i] : [])])];
    const keys = partKeys(materials.map((m) => m.name));
    const partMeshes = new Map<string, AbstractMesh[]>();
    if (materials.length > 1) {
        for (const m of meshes) {
            const index = m.material ? materials.indexOf(m.material) : -1;
            if (index < 0) continue;
            const list = partMeshes.get(keys[index]!) ?? [];
            list.push(m);
            partMeshes.set(keys[index]!, list);
        }
    }
    // the blush and tears laid over her face (shared/blushAdapt.ts) are expressions, not parts to hide
    const parts = keys.filter((k, i) => partMeshes.has(k) && !isFaceOverlayMaterial(materials[i]!.name));
    return {
        partMeshes,
        parts: {
            parts,
            kinds: parts.map((k) => PART_LABEL[classifyMaterial(k)]),
            switches: findPartSwitches(morphs, keys, switchIndices),
            outfitWardrobe,
            variantGroups,
            unseen: keys.filter((k, i) => parts.includes(k) && materials[i]!.alpha === 0)
        }
    };
}

/**
 * One standing motion on a loop, on its own (the phone call's window; the pet plays her idle motions through
 * renderer/src/idle.ts).
 */
export async function loadIdleMotion(stage: Stage, vmdPath: string): Promise<void> {
    if (!stage.model) return;
    const loader = new VmdLoader(stage.scene);
    const animation = await loader.loadAsync("idle", toLocalUrl(vmdPath));
    const handle = stage.model.createRuntimeAnimation(animation);
    stage.model.setRuntimeAnimation(handle);
    stage.hasIdleMotion = true;

    // 循环播放：运行时的时间一直往前走，只让这段动作按时长取余。
    // 不用“播完再跳回开头”，那样会触发物理重置，头发和裙摆每一轮都会抖一下
    const duration = animation.endFrame;
    const runtimeAnimation = stage.model.runtimeAnimations.get(handle);
    if (runtimeAnimation && duration > 0) {
        const animate = runtimeAnimation.animate.bind(runtimeAnimation);
        runtimeAnimation.animate = (frameTime: number): void => animate(frameTime % duration);
        stage.runtime.setManualAnimationDuration(Number.MAX_SAFE_INTEGER);
    }
    await stage.runtime.playAnimation();
}

/**
 * 把全身放进窗口。MMD 模型脚底在 y=0；用「頭」骨骼的静止位置估算身高
 * （skinned mesh 的包围盒通常被放大过，不准），找不到头骨骼才退回包围盒。
 */
function frameCamera(stage: Stage): void {
    if (!stage.mesh || !stage.model) return;
    let bottom = 0;
    let top: number;
    let halfWidth: number;
    const head = stage.model.runtimeBones.find((b) => b.name === "頭" || b.name === "头");
    if (head) {
        const bind = head.linkedBone.getAbsoluteInverseBindMatrix().clone().invert();
        const headY = bind.getTranslation().y;
        top = headY * 1.13;
        halfWidth = headY * 0.3;
    } else {
        const { min, max } = stage.mesh.getHierarchyBoundingVectors(true);
        bottom = min.y;
        top = max.y;
        halfWidth = (max.x - min.x) / 2;
    }
    if (head && window.companion.debugView === "face") {
        // 调试：只拍头部，方便对比脸部着色
        bottom = top * 0.8;
        halfWidth = top * 0.08;
    }
    const height = top - bottom;
    const centerY = bottom + height / 2;
    const aspect = stage.engine.getRenderWidth() / stage.engine.getRenderHeight();
    const tan = Math.tan(stage.camera.fov / 2);
    const dist = Math.max((height * 1.06) / 2 / tan, (halfWidth * 1.1) / (tan * aspect));
    lookAt(stage, centerY, dist);
}

function lookAt(stage: Stage, centerY: number, dist: number): void {
    const position = new Vector3(0, centerY, -dist);
    const target = new Vector3(0, centerY, 0);
    stage.camera.position.copyFrom(position);
    stage.camera.setTarget(target);
    stage.view = { height: 2 * dist * Math.tan(stage.camera.fov / 2), centerY, position, target };
}

/**
 * The pet: show exactly this part of the scene (see shared/fit.ts), or the plain framing for null. Call again after
 * the window changes size. The motion module moves the camera from here (see motion.ts reframe).
 */
export function framePet(stage: Stage, frame: PetFrame | null): void {
    if (!frame) {
        frameCamera(stage);
        return;
    }
    const height = frame.top - frame.bottom;
    const aspect = stage.engine.getRenderWidth() / Math.max(1, stage.engine.getRenderHeight());
    const tan = Math.tan(stage.camera.fov / 2);
    // the window has the frame's shape, give or take a pixel of rounding: fit both ways
    const dist = Math.max(height / 2 / tan, frame.half / (tan * aspect));
    lookAt(stage, frame.bottom + height / 2, dist);
}
