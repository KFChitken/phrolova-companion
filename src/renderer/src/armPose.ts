// 没有待机动作（VMD）时的手臂姿势：上臂下垂并略向前、手肘微弯、手指放松。
// 按模型自己的静止姿势（T 字或 A 字）计算，所以同一套参数对不同模型都适用。
import { Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { IMmdRuntimeBone } from "babylon-mmd/esm/Runtime/IMmdRuntimeBone";

import type { ArmPose } from "../../shared/config";
import type { Stage } from "./stage";

const DEG = Math.PI / 180;
const FORWARD = new Vector3(0, 0, -1); // 她面朝 -Z（朝向屏幕外）

interface BoneRotation {
    bone: IMmdRuntimeBone;
    rotation: Quaternion;
}

function restPosition(bone: IMmdRuntimeBone): Vector3 {
    return bone.linkedBone.getAbsoluteInverseBindMatrix().clone().invert().getTranslation();
}

function bone(stage: Stage, name: string): IMmdRuntimeBone | null {
    return stage.model?.runtimeBones.find((b) => b.name === name) ?? null;
}

/** 手指每节的弯曲比例：食指最直，小指最弯；第二节弯得最多 */
const FINGER_SCALE: Record<string, number> = { 人指: 0.75, 中指: 1.0, 薬指: 1.1, 小指: 1.25 };
const JOINT_SCALE = [0.45, 1.0, 0.75];

/** 计算一侧手臂各骨骼的目标旋转。side: 左 = +X 方向，右 = -X 方向 */
function solveSide(stage: Stage, side: "左" | "右", pose: ArmPose): BoneRotation[] {
    const sign = side === "左" ? 1 : -1;
    const arm = bone(stage, side + "腕");
    if (!arm) return [];
    const elbow = bone(stage, side + "ひじ") ?? bone(stage, side + "肘");
    const wrist = bone(stage, side + "手首") ?? bone(stage, side + "手腕");
    const out: BoneRotation[] = [];

    // 上臂：先按静止姿势算出还要放下多少，再向前摆
    const armPos = restPosition(arm);
    let restDown = 0;
    if (elbow) {
        const e = restPosition(elbow);
        restDown = Math.atan2(armPos.y - e.y, sign * (e.x - armPos.x)) / DEG;
    }
    const lower = Quaternion.RotationAxis(Vector3.Forward(), -sign * (pose.down - restDown) * DEG);
    // 放下之后再绕左右方向的轴（X）往前摆：手臂下垂时这样才是真的“往身前”
    const swing = Quaternion.RotationAxis(Vector3.Right(), pose.forward * DEG);
    out.push({ bone: arm, rotation: swing.multiply(lower) });

    // 手肘：绕“前臂方向 × 正前方”的轴弯曲，前臂朝身前收
    if (elbow) {
        let forearm = new Vector3(sign, 0, 0);
        if (wrist) forearm = restPosition(wrist).subtract(restPosition(elbow)).normalize();
        const axis = Vector3.Cross(forearm, FORWARD).normalize();
        const bend = pose.elbow + (side === "右" ? 4 : 0); // 左右稍微不对称，看起来不那么像假人
        out.push({ bone: elbow, rotation: Quaternion.RotationAxis(axis, bend * DEG) });
    }

    // 手指（不含拇指）：朝手心方向弯
    const fingerRe = new RegExp(`^${side}(人指|中指|薬指|小指)([1-3１-３])$`);
    for (const b of stage.model?.runtimeBones ?? []) {
        const m = fingerRe.exec(b.name);
        if (!m) continue;
        const joint = "1１".includes(m[2]!) ? 0 : "2２".includes(m[2]!) ? 1 : 2;
        const curl = pose.fingers * FINGER_SCALE[m[1]!]! * JOINT_SCALE[joint]!;
        out.push({ bone: b, rotation: Quaternion.RotationAxis(Vector3.Forward(), -sign * curl * DEG) });
    }
    return out;
}

/** The arm pose as plain bone rotations (the workshop's 「从桌宠的手臂开始」); `model` is enough of a stage */
export function armRotations(stage: Pick<Stage, "model">, pose: ArmPose): { name: string; rotation: Quaternion }[] {
    const s = stage as Stage;
    return [...solveSide(s, "左", pose), ...solveSide(s, "右", pose)].map((t) => ({ name: t.bone.name, rotation: t.rotation }));
}

export interface ArmPoser {
    /** 每帧调用：把姿势写到骨骼上 */
    apply(): void;
    /** Switch to another pose (called live from the tuning panel) */
    setPose(pose: ArmPose): void;
    /** 找到并设置了多少根骨骼（调试用） */
    readonly count: number;
}

export function createArmPoser(stage: Stage, pose: ArmPose): ArmPoser {
    const solve = (p: ArmPose): BoneRotation[] => [...solveSide(stage, "左", p), ...solveSide(stage, "右", p)];
    let targets = solve(pose);
    if (targets.length === 0) console.warn("[弗洛洛] 没找到手臂骨骼（左腕/右腕），手臂姿势不生效");
    return {
        get count(): number {
            return targets.length;
        },
        apply(): void {
            for (const t of targets) t.bone.linkedBone.rotationQuaternion = t.rotation;
        },
        setPose(p: ArmPose): void {
            targets = solve(p);
        }
    };
}
