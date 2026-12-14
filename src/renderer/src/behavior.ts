// 让她“活着”：眨眼、呼吸、没有待机动作时放下手臂、视线跟随鼠标、被点击时的小反应。
// 这些改动插在“动画求值之后、骨骼世界矩阵计算之前”，所以能叠加在 VMD 动作上。
import { Quaternion, Vector3, Matrix } from "@babylonjs/core/Maths/math.vector";
import { PmxObject } from "babylon-mmd/esm/Loader/Parser/pmxObject";
import type { IMmdRuntimeBone } from "babylon-mmd/esm/Runtime/IMmdRuntimeBone";

import type { Action, Emotion, HeadAnchor } from "../../shared/chat";
import type { ArmPose } from "../../shared/config";
import { EMOTION_FACES, faceWeights as weightsOf, resolveMorph, SMILE_SHUT } from "../../shared/emotionFaces";
import { createArmPoser } from "./armPose";
import { ChestDriver } from "./chest";
import type { Motion } from "./motion";
import type { Stage } from "./stage";

/** 常见的骨骼/表情名（日文标准名优先，带几个中文/英文备选） */
const BONE_NAMES = {
    head: ["頭", "头", "head", "Head"],
    neck: ["首", "颈", "neck", "Neck"],
    upper: ["上半身", "upper body"],
    upper2: ["上半身2", "上半身２"],
    eyes: ["両目", "双眼", "eyes"],
    center: ["センター", "center"],
    armL: ["左腕"],
    armR: ["右腕"],
    elbowL: ["左ひじ", "左肘"],
    elbowR: ["右ひじ", "右肘"],
    legIkL: ["左足ＩＫ", "左足IK"],
    legIkR: ["右足ＩＫ", "右足IK"]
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
    mouthA: ["あ", "a", "A"],
    surprised: ["びっくり", "驚き", "惊讶", "惊", "surprised"]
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
/** The most her eyes turn on top of their usual share while her head rests on her hand (radians) */
const HELD_EYES = 0.15;

export interface Behavior {
    /** 被点击时调用：歪头 + 微笑 */
    poke(): void;
    /** Blend her face to an emotion from a reply (平静 = neutral) */
    setEmotion(e: Emotion): void;
    /** Nod, shake, tilt or turn her head away; whole-body actions go to `bodyAction` */
    doAction(a: Action): void;
    /** 嘴巴张开程度 0..1，后面接语音时用 */
    setMouthOpen(v: number): void;
    /** Where her mouth is in the window right now (CSS pixels), and how far beside it the speech bubble's tail stops */
    speechAnchor(): HeadAnchor | null;
    /** Called live while the tuning panel's sliders move */
    setArmPose(pose: ArmPose): void;
    /** Eyes closed (asleep), blended in and out */
    setEyesClosed(on: boolean): void;
    /** Shown in the tuning panel: bones used for the arm pose, bones/morphs not found */
    readonly armBones: number;
    readonly missing: string[];
}

/** Adds rotations / offsets on top of this frame's pose (they combine with every other change to the same bone) */
export interface PoseContext {
    dt: number;
    /** Extra rotation in the bone's own rest frame (before its current rotation) */
    rotate(bone: IMmdRuntimeBone | null, extra: Quaternion): void;
    /** Extra rotation in the parent's frame, after the bone's current rotation (swing a hanging arm forward) */
    rotateAfter(bone: IMmdRuntimeBone | null, extra: Quaternion): void;
    move(bone: IMmdRuntimeBone | null, extra: Vector3): void;
    /** Sets a rotation outright (an arm placed by IK), blended with what is there by `weight` (0..1) */
    set(bone: IMmdRuntimeBone | null, rotation: Quaternion, weight?: number): void;
    /**
     * Sets a rotation UNDER what this frame has already added to the bone (her look at the mouse, her breathing):
     * the motion's own rotation gives way to it by `weight`, and those small movements stay on top. For a pose of
     * her spine and head that she should still look about and breathe in (sitting on a window's edge).
     */
    under(bone: IMmdRuntimeBone | null, rotation: Quaternion, weight?: number): void;
}

/** Morphs set outright on top of her own face for a while (each name: at least this weight) */
export interface FaceOverride {
    weights: ReadonlyMap<string, number>;
    /** Her own blinking waits meanwhile (a stare) */
    holdBlink: boolean;
}

export interface BehaviorOptions {
    armPose: ArmPose;
    motion?: Motion;
    /**
     * Where she looks, in world space (the home: the camera). Without it she follows the mouse cursor the main
     * process reports (the pet). Returning null = look straight ahead.
     */
    lookAt?: () => Vector3 | null;
    /** Extra poses (the home: walking, sitting, lying), applied after her own each frame */
    poseLayer?: (ctx: PoseContext) => void;
    /** A face played on top of hers (the pet walking up to you): morph weights, and whether her own blinking waits */
    faceLayer?: () => FaceOverride | null;
    /** How much she follows the mouse right now, 0..1 (the pet: only when it comes near; default always) */
    lookWeight?: () => number;
    /** 抬手指挥 / 抱臂 / 行礼 in a reply: motions of her whole body (the pet plays them, see idle.ts) */
    bodyAction?: (a: Action) => void;
    /**
     * How much her head rests on something right now, 0..1 (the pet: her chin on her hand, 托腮): her neck and head
     * don't turn to look (her hand would be left behind), her eyes do a little more of it
     */
    headHeld?: () => number;
    /**
     * Her clock in milliseconds (default: the wall clock). The home's recorder draws frames slower than they play,
     * so her breathing and blinking have to run on the frames' own time, not on the wall clock
     */
    clock?: () => number;
}

export function attachBehavior(stage: Stage, opts: BehaviorOptions): Behavior {
    const motion = opts.motion;
    const clock = opts.clock ?? ((): number => performance.now());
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
    // Bones for being carried / falling / landing (optional: whatever is missing is just skipped)
    const body = {
        center: findBone(stage, BONE_NAMES.center),
        armL: findBone(stage, BONE_NAMES.armL),
        armR: findBone(stage, BONE_NAMES.armR),
        elbowL: findBone(stage, BONE_NAMES.elbowL),
        elbowR: findBone(stage, BONE_NAMES.elbowR),
        legIkL: findBone(stage, BONE_NAMES.legIkL),
        legIkR: findBone(stage, BONE_NAMES.legIkR)
    };
    const surprised = findMorph(stage, MORPH_NAMES.surprised);
    // Poses below are tuned for a model whose head bone sits about 18 units up; scale them for bigger / smaller models
    const headBone = bones.head;
    const modelScale = headBone ? headBone.linkedBone.getAbsoluteInverseBindMatrix().clone().invert().getTranslation().y / 18 : 1;
    // Chest: the simulated spring, unless the model's own physics moves it (or it is set not to move; see chest.ts)
    const chestBones = stage.chest.mode === "spring" ? [stage.chest.left, stage.chest.right].map((n) => (n ? findBone(stage, [n]) : null)) : [];
    const chest = chestBones.length === 2 && chestBones.every((b) => b) ? new ChestDriver(stage.mesh!, chestBones as IMmdRuntimeBone[], stage.chest.gain, 20 * modelScale) : null;
    const missing = [...Object.entries(bones), ...Object.entries(morphs)].filter(([, v]) => !v).map(([k]) => MISSING_LABELS[k] ?? k);

    // Emotion morphs this model has: name -> current weight, and the weights to blend towards
    const emotionMorphs = new Map<Emotion, { name: string; weight: number }[]>();
    const faceWeights = new Map<string, number>();
    const hasMorph = (name: string): boolean => stage.morphNames.includes(name);
    // a blush made as a material morph fades in by weight (her fixed models); one that moves a little picture into
    // place (her original) shows only at full weight
    const marksFade = (stage.mesh?.metadata.morphs ?? []).some((m) => (m.name === "照れ" || m.name === "FaceRed") && m.type === PmxObject.Morph.Type.MaterialMorph);
    for (const [emotion, face] of Object.entries(EMOTION_FACES) as [Emotion, (typeof EMOTION_FACES)[Emotion]][]) {
        // blinking is driven separately; don't fight over it (a left / right pair stands in for a morph it lacks whole)
        const found = [...weightsOf(face, hasMorph, (name) => name === morphs.blink, marksFade)].map(([name, weight]) => ({ name, weight }));
        emotionMorphs.set(emotion, found);
        for (const f of found) faceWeights.set(f.name, 0);
    }
    let faceTarget = new Map<string, number>();
    // eyes shut in a smile (眯眼笑, 轻笑): no blinking over them
    const smileShut = resolveMorph(SMILE_SHUT, hasMorph).filter((n) => n !== morphs.blink);
    // where her eyes go for an emotion (thinking: up and aside; a hard blush: away), blended in and out
    const glance = { yaw: 0, pitch: 0 };
    let glanceTarget = { yaw: 0, pitch: 0 };
    if (window.companion.debug) {
        const summary = [...emotionMorphs].map(([e, f]) => `${e}=${f.map((x) => x.name).join("+") || "（无）"}`).join("  ");
        console.info("[表情] 情绪对应的表情：", summary);
    }

    // Head actions from replies: nod / shake / tilt / turn away (别过脸)
    let actionKind: "nod" | "shake" | "tilt" | "away" | null = null;
    /** Which way she turns her face away: away from where you are looking from (the mouse), +1 = her left */
    let awaySide = 1;
    let actionT = -1;
    if (missing.length) console.warn("[弗洛洛] 没找到:", missing.join("、"), "（打开开发者工具看实际名字后改 behavior.ts）");

    // ---- 视线目标：主进程推来的鼠标位置（窗口坐标） ----
    let cursor = { x: window.innerWidth / 2, y: window.innerHeight * 0.2 };
    window.companion.onCursor((p) => {
        cursor = p;
    });

    const look = { yaw: 0, pitch: 0 };
    let blinkT = -1;
    let nextBlink = clock() + 2000;
    let pokeT = -1;
    let mouthOpen = 0;
    const start = clock();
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
    // A second change to the same bone in one frame goes on top of the first one
    let frameNo = 0;
    const written = new Map<IMmdRuntimeBone, { base: Quaternion; out: Quaternion; frame: number }>();
    function apply(bone: IMmdRuntimeBone | null, extra: Quaternion, after: boolean | "set" | "under" = false, weight = 1): void {
        if (!bone) return;
        const cur = bone.linkedBone.rotationQuaternion.clone();
        const prev = written.get(bone);
        const sameFrame = prev?.frame === frameNo;
        const base = sameFrame ? prev!.base : prev && cur.equalsWithEpsilon(prev.out, 1e-6) ? prev.base : cur;
        const from = sameFrame ? cur : base;
        let out: Quaternion;
        if (after === "set") out = Quaternion.Slerp(from, extra, clamp(weight, 0, 1));
        else if (after === "under") {
            // what this frame added so far (in the bone's own frame) goes on top of the new rotation
            out = Quaternion.Slerp(base, extra, clamp(weight, 0, 1));
            if (sameFrame) out = out.multiply(Quaternion.Inverse(base)).multiply(cur);
        } else out = after ? extra.multiply(from) : from.multiply(extra);
        bone.linkedBone.rotationQuaternion = out;
        written.set(bone, { base, out: out.clone(), frame: frameNo });
    }

    /** Like apply(), for bone positions (IK targets, センター) */
    const movedTo = new Map<IMmdRuntimeBone, { base: Vector3; out: Vector3; frame: number }>();
    function applyPosition(bone: IMmdRuntimeBone | null, extra: Vector3): void {
        if (!bone) return;
        const cur = bone.linkedBone.position.clone();
        const prev = movedTo.get(bone);
        const sameFrame = prev?.frame === frameNo;
        const base = sameFrame ? prev!.base : prev && cur.equalsWithEpsilon(prev.out, 1e-6) ? prev.base : cur;
        const out = (sameFrame ? cur : base).add(extra);
        bone.linkedBone.position = out;
        movedTo.set(bone, { base, out: out.clone(), frame: frameNo });
    }
    /**
     * A bone nothing changed this frame goes back to what it was under our changes (unless something else, an
     * animation, has set it since): a pose that ends leaves nothing behind (her hips lowered onto her seat stay
     * lowered when she lies down in bed otherwise)
     */
    function releaseUntouched(): void {
        for (const [bone, w] of written) {
            if (w.frame === frameNo) continue;
            if (bone.linkedBone.rotationQuaternion.equalsWithEpsilon(w.out, 1e-6)) bone.linkedBone.rotationQuaternion = w.base.clone();
            written.delete(bone);
        }
        for (const [bone, m] of movedTo) {
            if (m.frame === frameNo) continue;
            if (bone.linkedBone.position.equalsWithEpsilon(m.out, 1e-6)) bone.linkedBone.position = m.base.clone();
            movedTo.delete(bone);
        }
    }
    const poseContext: PoseContext = {
        dt: 0,
        rotate: (bone, extra) => apply(bone, extra),
        rotateAfter: (bone, extra) => apply(bone, extra, true),
        move: applyPosition,
        set: (bone, rotation, weight = 1) => apply(bone, rotation, "set", weight),
        under: (bone, rotation, weight = 1) => apply(bone, rotation, "under", weight)
    };
    let eyesClosed = false;
    let closedAmount = 0;
    const lookPos = new Vector3();
    const lookInv = new Matrix();
    // Her head and eyes on what she looks at. The turn worked out below is as if she stood straight; bent over (her
    // forearms on a balustrade, her chin in her hand) her neck and head turn about tilted axes and land well off it
    // (about 17° above you, leaning on the terrace's coping). So, each frame, where her head really points (as last
    // drawn) is measured and its miss taken up a little at a time (`aim`). Her eyes are put right the same way, by what
    // you see: her irises (the vertices her eye bones carry) against where they sit in her eyes looking straight ahead,
    // as seen from where she looks (`eyeAim`, on her eyes only). Turning her eye bones by the turn that should be enough
    // leaves her irises up and aside in her eyes on her own model (the bones' pivots are not where her eyeballs are)
    const aim = { yaw: 0, pitch: 0 };
    const eyeAim = { yaw: 0, pitch: 0 };
    /** How much of her head's miss her look takes up each frame */
    const AIM_GAIN = 0.03;
    /** How much of her eyes' miss is taken up each frame */
    const EYE_GAIN = 0.08;
    const HEAD_AHEAD = new Vector3(0, 0, -1);
    const aimMat = new Matrix();
    const aimTmp = new Vector3();
    /** Where her head points, measured: yaw (her left negative) and pitch (up positive), in her body's frame */
    const headPoints = (): { yaw: number; pitch: number } | null => {
        if (!bones.head) return null;
        bones.head.getWorldMatrixToRef(aimMat);
        Vector3.TransformNormalToRef(HEAD_AHEAD, aimMat, aimTmp);
        return { yaw: -Math.atan2(aimTmp.x, -aimTmp.z), pitch: Math.atan2(aimTmp.y, Math.hypot(aimTmp.x, aimTmp.z)) };
    };
    // each eye: the middle of what its bone carries (iris, pupil, highlight) at rest, how far that is from the bone, and
    // the middle of its white (a material named for it, when the model has one: seen from the side, an iris centred in
    // the white is one looking at you; without it, where the iris sits at rest)
    const WHITE = /白目|白眼|eye ?white|sclera/i;
    const whites = ((): Vector3[] => {
        const out: Vector3[] = [];
        for (const mesh of stage.mesh ? [stage.mesh, ...stage.mesh.getChildMeshes()] : []) {
            if (!WHITE.test(mesh.name) && !WHITE.test(mesh.material?.name ?? "")) continue;
            const pos = mesh.getVerticesData("position");
            if (!pos) continue;
            for (let v = 0; v < pos.length / 3; v++) out.push(new Vector3(pos[v * 3]!, pos[v * 3 + 1]!, pos[v * 3 + 2]!));
        }
        return out;
    })();
    const irises = ((): { eye: IMmdRuntimeBone; rest: Vector3; reach: number; white: Vector3 }[] => {
        const head = bones.head;
        if (!head || !stage.mesh) return [];
        const out: { eye: IMmdRuntimeBone; rest: Vector3; reach: number; white: Vector3 }[] = [];
        const midX = head.linkedBone.getAbsoluteInverseBindMatrix().clone().invert().getTranslation().x;
        for (const name of ["左目", "右目"]) {
            const eye = model.runtimeBones.find((b) => b.name === name);
            if (!eye) continue;
            const sum = new Vector3();
            let n = 0;
            for (const mesh of [stage.mesh, ...stage.mesh.getChildMeshes()]) {
                const sk = mesh.skeleton;
                const pos = mesh.getVerticesData("position");
                const idx = mesh.getVerticesData("matricesIndices");
                const wt = mesh.getVerticesData("matricesWeights");
                if (!sk || !pos || !idx || !wt) continue;
                const at = sk.bones.findIndex((b) => b === eye.linkedBone);
                if (at < 0) continue;
                for (let v = 0; v < pos.length / 3; v++) {
                    for (let j = 0; j < 4; j++) {
                        if (idx[v * 4 + j] === at && wt[v * 4 + j]! >= 0.9) {
                            sum.addInPlaceFromFloats(pos[v * 3]!, pos[v * 3 + 1]!, pos[v * 3 + 2]!);
                            n++;
                        }
                    }
                }
            }
            if (n < 8) continue;
            const rest = sum.scale(1 / n);
            const pivot = eye.linkedBone.getAbsoluteInverseBindMatrix().clone().invert().getTranslation();
            const reach = Vector3.Distance(rest, pivot);
            // its white: the white's vertices on its side of her face, near it
            const near = whites.filter((w) => Math.sign(w.x - midX) === Math.sign(rest.x - midX) && Vector3.Distance(w, rest) < Math.max(reach * 6, 1.2 * modelScale));
            const white = near.length >= 4 ? near.reduce((a, w) => a.addInPlace(w), new Vector3()).scaleInPlace(1 / near.length) : rest;
            if (reach > 1e-3) out.push({ eye, rest, reach, white });
        }
        return out;
    })();
    const skinMat = new Matrix();
    const irisNow = new Vector3();
    const irisHome = new Vector3();
    const toIris = new Vector3();
    const miss = new Vector3();
    const side = new Vector3();
    const upward = new Vector3();
    /** Where `rest` goes carried by `bone` alone, in her body's frame */
    const carried = (bone: IMmdRuntimeBone, rest: Vector3, out: Vector3): void => {
        bone.getWorldMatrixToRef(aimMat);
        bone.linkedBone.getAbsoluteInverseBindMatrix().multiplyToRef(aimMat, skinMat);
        Vector3.TransformCoordinatesToRef(rest, skinMat, out);
    };
    /**
     * Her eyes' miss, seen from `from` (her body's frame): the turn of her eyes (yaw toward her right, pitch up) that
     * would bring her irises to the middle of her eyes as seen from there; null without irises
     */
    const eyesMiss = (from: Vector3): { yaw: number; pitch: number } | null => {
        if (!irises.length || !bones.head) return null;
        let yaw = 0;
        let pitch = 0;
        for (const i of irises) {
            carried(i.eye, i.rest, irisNow);
            carried(bones.head, i.white, irisHome);
            irisNow.subtractToRef(from, toIris).normalize();
            // what is off, square to your line of sight; her eyes turned right / up move it along `side` / `upward`
            irisHome.subtractToRef(irisNow, miss);
            miss.subtractInPlace(toIris.scale(Vector3.Dot(miss, toIris)));
            Vector3.CrossToRef(Vector3.UpReadOnly, toIris.negate(), side).normalize();
            Vector3.CrossToRef(toIris.negate(), side, upward).normalize();
            side.subtractInPlace(toIris.scale(Vector3.Dot(side, toIris)));
            upward.subtractInPlace(toIris.scale(Vector3.Dot(upward, toIris)));
            const ss = Vector3.Dot(side, side);
            const su = Vector3.Dot(side, upward);
            const uu = Vector3.Dot(upward, upward);
            const det = ss * uu - su * su;
            if (det < 1e-6) return null;
            const bs = Vector3.Dot(side, miss) / i.reach;
            const bu = Vector3.Dot(upward, miss) / i.reach;
            yaw += (uu * bs - su * bu) / det;
            pitch += (ss * bu - su * bs) / det;
        }
        return { yaw: yaw / irises.length, pitch: pitch / irises.length };
    };

    /** Carried, falling and landing: arms lift, knees bend */
    function motionPose(): void {
        if (!motion) return;
        const held = motion.held;
        const air = motion.air;
        const squat = motion.squat;
        // arms: lift outward a little when carried, more while falling; elbows bend
        const lift = (12 * held + 32 * air) * (Math.PI / 180);
        const bend = (6 * held + 22 * air) * (Math.PI / 180);
        apply(body.armL, Quaternion.RotationAxis(Vector3.Forward(), lift));
        apply(body.armR, Quaternion.RotationAxis(Vector3.Forward(), -lift));
        // same bend axes as armPose.ts (forearm × forward: +Y on the left, -Y on the right)
        apply(body.elbowL, Quaternion.RotationAxis(Vector3.Up(), bend));
        apply(body.elbowR, Quaternion.RotationAxis(Vector3.Up(), -bend));
        // legs: feet drawn up a little (knees bend through the leg IK), one foot a bit ahead of the other
        const s = modelScale;
        applyPosition(body.legIkL, new Vector3(0, (0.35 * held + 1.1 * air) * s, -(0.15 * held + 0.5 * air) * s));
        applyPosition(body.legIkR, new Vector3(0, (0.25 * held + 0.7 * air) * s, (0.1 * held + 0.3 * air) * s));
        // landing: lower the body while the feet stay on the ground, upper body leans forward a little
        applyPosition(body.center, new Vector3(0, -1.6 * squat * s, 0));
        apply(bones.upper, Quaternion.RotationAxis(Vector3.Right(), -0.12 * squat)); // she faces -Z: negative = forward
    }

    let lastTick = clock();
    function tick(): void {
        const now = clock();
        const elapsed = (now - lastTick) / 1000;
        const dt = Math.min(0.05, elapsed) || 1 / 60;
        lastTick = now;
        frameNo++;
        const t = (now - start) / 1000;
        const engine = stage.engine;

        // ---- 视线：算出头在屏幕上的位置，再看向鼠标 ----
        let targetYaw = 0;
        let targetPitch = 0;
        if (opts.lookAt) {
            // the home: look at a point in the room, relative to the way her body faces
            const target = opts.lookAt();
            if (target && bones.head) {
                bones.head.getWorldTranslationToRef(headPos);
                stage.mesh!.getWorldMatrix().invertToRef(lookInv);
                Vector3.TransformCoordinatesToRef(target, lookInv, lookPos);
                const dx = lookPos.x - headPos.x;
                const dy = lookPos.y - headPos.y;
                const dz = lookPos.z - headPos.z;
                // she faces -Z: a target on +X (her left) = negative yaw, above = positive pitch
                const rel = -Math.atan2(dx, -dz);
                const away = Math.abs(rel) > 1.9;
                const wantYaw = clamp(rel, -0.7, 0.7);
                const wantPitch = clamp(Math.atan2(dy, Math.hypot(dx, dz)) * 0.8, -0.35, 0.4);
                // the misses, taken up (not while a nod, a shake or a tilt moves her head on purpose); what an emotion
                // does with her eyes (looking aside, down) stays
                const settled = !away && actionT < 0 && pokeT < 0;
                const head = settled ? headPoints() : null;
                if (head) {
                    const missYaw = wantYaw - head.yaw;
                    aim.yaw = clamp(aim.yaw + Math.atan2(Math.sin(missYaw), Math.cos(missYaw)) * AIM_GAIN, -0.5, 0.5);
                    aim.pitch = clamp(aim.pitch + (wantPitch - head.pitch) * AIM_GAIN, -0.5, 0.5);
                } else if (away) {
                    aim.yaw *= 0.95;
                    aim.pitch *= 0.95;
                }
                const eyes = settled ? eyesMiss(lookPos) : null;
                if (eyes) {
                    eyeAim.yaw = clamp(eyeAim.yaw + (eyes.yaw + glance.yaw) * EYE_GAIN, -0.35, 0.35);
                    eyeAim.pitch = clamp(eyeAim.pitch + (eyes.pitch + glance.pitch) * EYE_GAIN, -0.35, 0.35);
                } else if (away) {
                    eyeAim.yaw *= 0.9;
                    eyeAim.pitch *= 0.9;
                }
                targetYaw = away ? 0 : clamp(wantYaw + aim.yaw, -0.95, 0.95);
                targetPitch = away ? 0 : clamp(wantPitch + aim.pitch, -0.6, 0.6);
            } else {
                aim.yaw *= 0.95;
                aim.pitch *= 0.95;
                eyeAim.yaw *= 0.9;
                eyeAim.pitch *= 0.9;
            }
        } else if (bones.head) {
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
            // relative to the way her body faces: turned sideways she looks back over her shoulder (up to the same
            // limit), facing away she does not turn her head at all
            let rel = -Math.atan2(dx, reach) - (motion?.yaw ?? 0);
            rel = Math.atan2(Math.sin(rel), Math.cos(rel));
            const away = Math.abs(rel) > 1.9;
            targetYaw = away ? 0 : clamp(rel, -0.7, 0.7);
            targetPitch = away ? 0 : clamp(-Math.atan2(dy, reach) * 0.8, -0.35, 0.4);
            // she keeps to herself unless the mouse comes near her or you talk to her
            const weight = opts.lookWeight ? clamp(opts.lookWeight(), 0, 1) : 1;
            targetYaw *= weight;
            targetPitch *= weight;
        }
        look.yaw += (targetYaw - look.yaw) * 0.08;
        look.pitch += (targetPitch - look.pitch) * 0.08;
        glance.yaw += (glanceTarget.yaw - glance.yaw) * 0.06;
        glance.pitch += (glanceTarget.pitch - glance.pitch) * 0.06;

        // ---- 被点击：歪头，慢慢回正 ----
        let tilt = 0;
        if (pokeT >= 0) {
            const k = (now - pokeT) / 1600;
            if (k >= 1) pokeT = -1;
            else tilt = Math.sin(Math.min(1, k * 3) * Math.PI * 0.5) * (1 - k) * 0.18;
        }

        // ---- 回复里的动作：点头、摇头、歪头、别过脸 ----
        let nod = 0;
        let shake = 0;
        let away = 0;
        if (actionT >= 0 && actionKind) {
            const dur = actionKind === "tilt" ? 1600 : actionKind === "away" ? 2200 : 900;
            const k = (now - actionT) / dur;
            if (k >= 1) {
                actionT = -1;
                actionKind = null;
            } else if (actionKind === "nod") {
                // Two dips, the second smaller (positive pitch = looking down)
                nod = Math.sin(k * Math.PI * 2) ** 2 * (1 - k * 0.5) * 0.16;
            } else if (actionKind === "shake") {
                shake = Math.sin(k * Math.PI * 4) * (1 - k) * 0.16;
            } else if (actionKind === "away") {
                // Turn the face aside and a little down, hold it, then come back slowly
                const env = k < 0.18 ? Math.sin((k / 0.18) * Math.PI * 0.5) : k < 0.6 ? 1 : 0.5 + 0.5 * Math.cos(((k - 0.6) / 0.4) * Math.PI);
                away = env;
            } else {
                tilt += Math.sin(Math.min(1, k * 3) * Math.PI * 0.5) * (1 - k) * 0.16;
            }
        }

        // Turning away takes over from looking at the mouse while it lasts
        const lookYaw = look.yaw * (1 - away);
        const lookPitch = look.pitch * (1 - away);
        const awayYaw = away * awaySide * 0.55;
        const awayPitch = away * 0.08;
        // her head resting on her hand (托腮): it stays where it rests, and her eyes take up a little more of the look
        const held = clamp(opts.headHeld?.() ?? 0, 0, 1);
        const free = 1 - held;
        const heldYaw = held * clamp(lookYaw * 0.45, -HELD_EYES, HELD_EYES);
        const heldPitch = held * clamp(lookPitch * 0.45, -HELD_EYES, HELD_EYES);
        apply(bones.neck, Quaternion.RotationYawPitchRollToRef((lookYaw * 0.4 + shake * 0.3 + awayYaw * 0.4) * free, (lookPitch * 0.4 + nod * 0.3 + awayPitch * 0.4) * free, 0, tmpQ).clone());
        apply(
            bones.head,
            Quaternion.RotationYawPitchRollToRef((lookYaw * 0.6 + shake * 0.7 + awayYaw * 0.6) * free, (lookPitch * 0.6 + nod * 0.7 + awayPitch * 0.6) * free, (tilt - away * awaySide * 0.05) * free, tmpQ).clone()
        );
        apply(bones.eyes, Quaternion.RotationYawPitchRollToRef(lookYaw * 0.35 + awayYaw * 0.3 + glance.yaw + eyeAim.yaw + heldYaw, lookPitch * 0.35 + glance.pitch + eyeAim.pitch + heldPitch, 0, tmpQ).clone());

        // ---- 呼吸和轻微摇摆 ----
        const breath = Math.sin(t * 1.6) * 0.012;
        const sway = Math.sin(t * 0.45) * 0.015;
        apply(bones.upper, Quaternion.RotationYawPitchRollToRef(0, breath, sway, tmpQ).clone());
        apply(bones.upper2, Quaternion.RotationYawPitchRollToRef(0, breath * 0.6, 0, tmpQ).clone());

        // ---- 没有待机动作时摆好手臂（保持静止，避免手臂的碰撞体一直碰到胸部和头发的物理） ----
        if (!stage.hasIdleMotion) arms.apply();
        motionPose();
        if (opts.poseLayer) {
            poseContext.dt = dt;
            opts.poseLayer(poseContext);
        }
        // ---- 胸部：跟着身体的加速度晃，然后回到原来的形状 ----
        // (the real time since the last frame: after being hidden the spring starts again from rest)
        if (chest) for (const c of chest.update(elapsed > 0 ? elapsed : 1 / 60)) apply(c.bone, c.turn);
        releaseUntouched();

        // ---- 眨眼 ----
        const over = opts.faceLayer?.() ?? null;
        if (over?.holdBlink) {
            // a held stare: no blink of her own now, the next one a little after it ends
            blinkT = -1;
            nextBlink = Math.max(nextBlink, now + 600);
        }
        const shutInSmile = smileShut.some((n) => (faceWeights.get(n) ?? 0) > 0.05);
        if (blinkT < 0 && now > nextBlink && !shutInSmile) blinkT = now;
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
        closedAmount += ((eyesClosed ? 1 : 0) - closedAmount) * Math.min(1, dt * 2.5);
        if (morphs.blink) model.morph.setMorphWeight(morphs.blink, clamp(Math.max(blink, closedAmount, over?.weights.get(morphs.blink) ?? 0), 0, 1));

        // ---- 表情：慢慢过渡到回复里的情绪 ----
        for (const [name, w] of faceWeights) {
            let next = w + ((faceTarget.get(name) ?? 0) - w) * 0.1;
            if (Math.abs(next) < 1e-3) next = 0;
            faceWeights.set(name, next);
            // Only touch a morph while we use it, so an idle VMD can still animate it otherwise
            if (name !== morphs.smile && (next !== 0 || w !== 0)) model.morph.setMorphWeight(name, next);
        }
        if (morphs.smile) model.morph.setMorphWeight(morphs.smile, Math.max(pokeT >= 0 ? 0.7 : 0, faceWeights.get(morphs.smile) ?? 0));
        if (morphs.mouthA) model.morph.setMorphWeight(morphs.mouthA, mouthOpen);
        if (surprised && motion) model.morph.setMorphWeight(surprised, clamp(Math.max(0.35 * motion.held + 0.6 * motion.air, faceWeights.get(surprised) ?? 0), 0, 1));
        // ---- a face on top (walking up to you): each morph at least as much as her own face has it ----
        if (over) {
            for (const [name, w] of over.weights) {
                if (name === morphs.blink) continue;
                const own = name === morphs.smile ? Math.max(pokeT >= 0 ? 0.7 : 0, faceWeights.get(name) ?? 0) : (faceWeights.get(name) ?? 0);
                model.morph.setMorphWeight(name, clamp(Math.max(w, own), 0, 1));
            }
        }
    }

    // Once the sliders stop moving, re-initialise physics so hair / chest / skirt settle around the new pose
    let physicsTimer: number | undefined;

    // The speech bubble's anchor. The 頭 bone sits about at the jaw hinge, so her mouth is a little above it;
    // the tail stops far enough to the side to clear her face and the hair beside it. Both scale with her height.
    const headRestY = bones.head ? bones.head.linkedBone.getAbsoluteInverseBindMatrix().clone().invert().getTranslation().y : 0;
    const MOUTH_ABOVE_HEAD_BONE = 0.025;
    const TAIL_GAP = 0.11;
    const mouthPos = new Vector3();

    return {
        poke(): void {
            pokeT = clock();
        },
        setEmotion(e: Emotion): void {
            faceTarget = new Map((emotionMorphs.get(e) ?? []).map((f) => [f.name, f.weight]));
            glanceTarget = EMOTION_FACES[e]?.glance ?? { yaw: 0, pitch: 0 };
        },
        doAction(a: Action): void {
            const kind = a === "点头" ? "nod" : a === "摇头" ? "shake" : a === "歪头" ? "tilt" : a === "别过脸" ? "away" : null;
            if (!kind) {
                opts.bodyAction?.(a); // 抬手指挥 / 抱臂 / 托腮 / 行礼 / 跳舞: motions of her whole body
                return;
            }
            // away from the side she is looking at now (the mouse), or to her left when she looks straight ahead
            if (kind === "away") awaySide = look.yaw > 0.05 ? -1 : 1;
            actionKind = kind;
            actionT = clock();
        },
        setMouthOpen(v: number): void {
            mouthOpen = clamp(v, 0, 1);
        },
        speechAnchor(): HeadAnchor | null {
            if (!bones.head || !stage.mesh || !stage.view || headRestY <= 0) return null;
            bones.head.getWorldTranslationToRef(mouthPos);
            mouthPos.y += headRestY * MOUTH_ABOVE_HEAD_BONE;
            const engine = stage.engine;
            const p = Vector3.Project(
                Vector3.TransformCoordinates(mouthPos, stage.mesh.getWorldMatrix()),
                Matrix.Identity(),
                stage.scene.getTransformMatrix(),
                stage.camera.viewport.toGlobal(engine.getRenderWidth(), engine.getRenderHeight())
            );
            const scale = window.innerWidth / engine.getRenderWidth();
            const pxPerUnit = window.innerHeight / stage.view.height;
            return { x: p.x * scale, y: p.y * scale, r: headRestY * TAIL_GAP * pxPerUnit };
        },
        setEyesClosed(on: boolean): void {
            eyesClosed = on;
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
