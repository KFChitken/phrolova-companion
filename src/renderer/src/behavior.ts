// 让她“活着”：眨眼、呼吸、没有待机动作时放下手臂、视线跟随鼠标、被点击时的小反应。
// 这些改动插在“动画求值之后、骨骼世界矩阵计算之前”，所以能叠加在 VMD 动作上。
import { Quaternion, Vector3, Matrix } from "@babylonjs/core/Maths/math.vector";
import type { IMmdRuntimeBone } from "babylon-mmd/esm/Runtime/IMmdRuntimeBone";

import type { ArmPose } from "../../shared/config";
import { createArmPoser } from "./armPose";
import type { Stage } from "./stage";

/** 常见的骨骼/表情名（日文标准名优先，带几个中文/英文备选） */
const BONE_NAMES = {
    head: ["頭", "头", "head", "Head"],
    neck: ["首", "颈", "neck", "Neck"],
    upper: ["上半身", "upper body"],
    upper2: ["上半身2", "上半身２"],
    eyes: ["両目", "双眼", "eyes"]
};
/** How a missing bone / morph is named in the tuning panel and the console */
const MISSING_LABELS: Record<string, string> = {
    head: "骨骼「頭」",
    neck: "骨骼「首」",
    upper: "骨骼「上半身」",
    upper2: "骨骼「上半身2」",
    eyes: "骨骼「両目」",
    blink: "表情「まばたき」（眨眼）",
    smile: "表情「にこり」（微笑）",
    mouthA: "表情「あ」（张嘴）"
};
const MORPH_NAMES = {
    blink: ["まばたき", "眨眼", "blink", "Blink", "闭眼"],
    smile: ["にこり", "笑い", "微笑", "笑", "smile"],
    mouthA: ["あ", "a", "A"]
};

function findBone(stage: Stage, names: string[]): IMmdRuntimeBone | null {
    const bones = stage.model?.runtimeBones ?? [];
    for (const n of names) {
        const b = bones.find((x) => x.name === n);
        if (b) return b;
    }
    return null;
}

function findMorph(stage: Stage, names: string[]): string | null {
    const all = stage.morphNames;
    for (const n of names) if (all.includes(n)) return n;
    return null;
}

const clamp = (v: number, a: number, b: number): number => Math.min(b, Math.max(a, v));

export interface Behavior {
    /** 被点击时调用：歪头 + 微笑 */
    poke(): void;
    /** 嘴巴张开程度 0..1，后面接语音时用 */
    setMouthOpen(v: number): void;
    /** Called live while the tuning panel's sliders move */
    setArmPose(pose: ArmPose): void;
    /** Shown in the tuning panel: bones used for the arm pose, bones/morphs not found */
    readonly armBones: number;
    readonly missing: string[];
}

export function attachBehavior(stage: Stage, opts: { armPose: ArmPose }): Behavior {
    const model = stage.model!;
    const bones = {
        head: findBone(stage, BONE_NAMES.head),
        neck: findBone(stage, BONE_NAMES.neck),
        upper: findBone(stage, BONE_NAMES.upper),
        upper2: findBone(stage, BONE_NAMES.upper2),
        eyes: findBone(stage, BONE_NAMES.eyes)
    };
    const arms = createArmPoser(stage, opts.armPose);
    const morphs = {
        blink: findMorph(stage, MORPH_NAMES.blink),
        smile: findMorph(stage, MORPH_NAMES.smile),
        mouthA: findMorph(stage, MORPH_NAMES.mouthA)
    };
    const missing = [...Object.entries(bones), ...Object.entries(morphs)].filter(([, v]) => !v).map(([k]) => MISSING_LABELS[k] ?? k);
    if (missing.length) console.warn("[弗洛洛] 没找到:", missing.join("、"), "（打开开发者工具看实际名字后改 behavior.ts）");

    // ---- 视线目标：主进程推来的鼠标位置（窗口坐标） ----
    let cursor = { x: window.innerWidth / 2, y: window.innerHeight * 0.2 };
    window.companion.onCursor((p) => {
        cursor = p;
    });

    const look = { yaw: 0, pitch: 0 };
    let blinkT = -1;
    let nextBlink = performance.now() + 2000;
    let pokeT = -1;
    let mouthOpen = 0;
    const start = performance.now();
    const tmpQ = new Quaternion();
    const headPos = new Vector3();

    // 物理在模型加载时按 T/A 字静止姿势初始化；等我们的姿势生效几帧后重新初始化，
    // 否则手臂“甩”下来那一下会把头发、胸部、裙摆的刚体撞乱
    let frames = 0;
    const reinit = stage.scene.onAfterRenderObservable.add(() => {
        if (++frames < 3) return;
        model.initializePhysics();
        stage.scene.onAfterRenderObservable.remove(reinit);
        if (window.companion.debug) logPose(stage);
    });

    // 在动画写完骨骼旋转、表情还没应用之前插入我们的逻辑
    const morph = model.morph;
    const originalUpdate = morph.update.bind(morph);
    morph.update = (): void => {
        tick();
        originalUpdate();
    };

    /**
     * 把额外旋转叠加到骨骼“这一帧动画给出的旋转”上。
     * 如果动画这一帧没有写这根骨骼（没有 VMD，或 VMD 里没有它），就沿用上一帧记下的基准，避免越叠越多。
     */
    const written = new Map<IMmdRuntimeBone, { base: Quaternion; out: Quaternion }>();
    function apply(bone: IMmdRuntimeBone | null, extra: Quaternion): void {
        if (!bone) return;
        const cur = bone.linkedBone.rotationQuaternion.clone();
        const prev = written.get(bone);
        const base = prev && cur.equalsWithEpsilon(prev.out, 1e-6) ? prev.base : cur;
        const out = base.multiply(extra);
        bone.linkedBone.rotationQuaternion = out;
        written.set(bone, { base, out: out.clone() });
    }

    function tick(): void {
        const now = performance.now();
        const t = (now - start) / 1000;
        const engine = stage.engine;

        // ---- 视线：算出头在屏幕上的位置，再看向鼠标 ----
        let targetYaw = 0;
        let targetPitch = 0;
        if (bones.head) {
            bones.head.getWorldTranslationToRef(headPos);
            const world = stage.mesh!.getWorldMatrix();
            const p = Vector3.Project(
                Vector3.TransformCoordinates(headPos, world),
                Matrix.Identity(),
                stage.scene.getTransformMatrix(),
                stage.camera.viewport.toGlobal(engine.getRenderWidth(), engine.getRenderHeight())
            );
            const scale = window.innerWidth / engine.getRenderWidth();
            const dx = cursor.x - p.x * scale;
            const dy = cursor.y - p.y * scale;
            const reach = window.innerWidth * 1.5;
            // 她面朝屏幕外：鼠标在屏幕右边 = 她的左边（-yaw），鼠标在上 = 抬头（+pitch）
            targetYaw = clamp(-Math.atan2(dx, reach), -0.7, 0.7);
            targetPitch = clamp(-Math.atan2(dy, reach) * 0.8, -0.35, 0.4);
        }
        look.yaw += (targetYaw - look.yaw) * 0.08;
        look.pitch += (targetPitch - look.pitch) * 0.08;

        // ---- 被点击：歪头，慢慢回正 ----
        let tilt = 0;
        if (pokeT >= 0) {
            const k = (now - pokeT) / 1600;
            if (k >= 1) pokeT = -1;
            else tilt = Math.sin(Math.min(1, k * 3) * Math.PI * 0.5) * (1 - k) * 0.18;
        }

        apply(bones.neck, Quaternion.RotationYawPitchRollToRef(look.yaw * 0.4, look.pitch * 0.4, 0, tmpQ).clone());
        apply(bones.head, Quaternion.RotationYawPitchRollToRef(look.yaw * 0.6, look.pitch * 0.6, tilt, tmpQ).clone());
        apply(bones.eyes, Quaternion.RotationYawPitchRollToRef(look.yaw * 0.35, look.pitch * 0.35, 0, tmpQ).clone());

        // ---- 呼吸和轻微摇摆 ----
        const breath = Math.sin(t * 1.6) * 0.012;
        const sway = Math.sin(t * 0.45) * 0.015;
        apply(bones.upper, Quaternion.RotationYawPitchRollToRef(0, breath, sway, tmpQ).clone());
        apply(bones.upper2, Quaternion.RotationYawPitchRollToRef(0, breath * 0.6, 0, tmpQ).clone());

        // ---- 没有待机动作时摆好手臂（保持静止，避免手臂的碰撞体一直碰到胸部和头发的物理） ----
        if (!stage.hasIdleMotion) arms.apply();

        // ---- 眨眼 ----
        if (blinkT < 0 && now > nextBlink) blinkT = now;
        let blink = 0;
        if (blinkT >= 0) {
            const k = (now - blinkT) / 160;
            blink = k < 0.5 ? k * 2 : 2 - k * 2;
            if (k >= 1) {
                blinkT = -1;
                blink = 0;
                nextBlink = now + 2200 + Math.random() * 4000;
            }
        }
        if (morphs.blink) model.morph.setMorphWeight(morphs.blink, clamp(blink, 0, 1));
        if (morphs.smile) model.morph.setMorphWeight(morphs.smile, pokeT >= 0 ? 0.7 : 0);
        if (morphs.mouthA) model.morph.setMorphWeight(morphs.mouthA, mouthOpen);
    }

    // Once the sliders stop moving, re-initialise physics so hair / chest / skirt settle around the new pose
    let physicsTimer: number | undefined;

    return {
        poke(): void {
            pokeT = performance.now();
        },
        setMouthOpen(v: number): void {
            mouthOpen = clamp(v, 0, 1);
        },
        setArmPose(pose: ArmPose): void {
            arms.setPose(pose);
            if (stage.hasIdleMotion) return;
            window.clearTimeout(physicsTimer);
            physicsTimer = window.setTimeout(() => model.initializePhysics(), 800);
        },
        get armBones(): number {
            return arms.count;
        },
        missing
    };
}

/** 调试：打印手腕相对手肘的位置，确认手臂往下、往前（z 为负 = 朝屏幕外） */
function logPose(stage: Stage): void {
    const p = new Vector3();
    const q = new Vector3();
    for (const side of ["左", "右"]) {
        const elbow = stage.model?.runtimeBones.find((b) => b.name === side + "ひじ");
        const wrist = stage.model?.runtimeBones.find((b) => b.name === side + "手首");
        const arm = stage.model?.runtimeBones.find((b) => b.name === side + "腕");
        if (!elbow || !wrist || !arm) continue;
        arm.getWorldTranslationToRef(p);
        elbow.getWorldTranslationToRef(q);
        console.info(`[姿势] ${side}上臂方向`, q.subtract(p).normalize().toString());
        wrist.getWorldTranslationToRef(p);
        console.info(`[姿势] ${side}前臂方向`, p.subtract(q).normalize().toString());
    }
}
