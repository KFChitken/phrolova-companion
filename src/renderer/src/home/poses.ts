// Built-in poses for when her motion files are not there (yet): a simple walk, sitting on a sofa or a piano bench,
// and hands on the keys. They are offsets on top of whatever she is doing (her idle motion, or the arm pose),
// through the leg IK when the model has it. Lying down turns her whole body and is done in her.ts.
import { Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { IMmdRuntimeBone } from "babylon-mmd/esm/Runtime/IMmdRuntimeBone";

import type { ArmPose } from "../../../shared/config";
import type { PoseContext } from "../behavior";
import type { Stage } from "../stage";

export interface PoseAmounts {
    /** 0..1 */
    walk: number;
    /** Walk cycle, radians */
    walkPhase: number;
    /** 0..1 sitting (sofa or bench) */
    sit: number;
    /** 0..1 hands on the keys */
    piano: number;
    /** 0..1 lying on her back (her whole body is turned in her.ts; here the arms go flat beside her) */
    lie: number;
    /** Seconds, for the piano's moving hands */
    time: number;
    /** Units to lower her hips by (a seat lower than the one her sitting motion was made for); feet stay put */
    drop: number;
}

const find = (stage: Stage, ...names: string[]): IMmdRuntimeBone | null => {
    for (const n of names) {
        const b = stage.model?.runtimeBones.find((x) => x.name === n);
        if (b) return b;
    }
    return null;
};

const restPos = (b: IMmdRuntimeBone | null): Vector3 | null => (b ? b.linkedBone.getAbsoluteInverseBindMatrix().clone().invert().getTranslation() : null);

const X = Vector3.Right();
const DEG = Math.PI / 180;

export interface Poser {
    apply(ctx: PoseContext, a: PoseAmounts): void;
    /** Height of her hips above her feet when standing (units) */
    readonly hipHeight: number;
    /** What the model has: leg IK, FK legs, arms */
    readonly has: { legIk: boolean; legs: boolean; arms: boolean };
}

export function createPoser(stage: Stage, armPose: ArmPose): Poser {
    const b = {
        center: find(stage, "センター", "center"),
        upper: find(stage, "上半身", "upper body"),
        ikL: find(stage, "左足ＩＫ", "左足IK"),
        ikR: find(stage, "右足ＩＫ", "右足IK"),
        legL: find(stage, "左足"),
        legR: find(stage, "右足"),
        kneeL: find(stage, "左ひざ", "左膝"),
        kneeR: find(stage, "右ひざ", "右膝"),
        ankleL: find(stage, "左足首"),
        armL: find(stage, "左腕"),
        armR: find(stage, "右腕"),
        elbowL: find(stage, "左ひじ", "左肘"),
        elbowR: find(stage, "右ひじ", "右肘"),
        wristL: find(stage, "左手首"),
        wristR: find(stage, "右手首"),
        head: find(stage, "頭", "头")
    };
    const head = restPos(find(stage, "頭", "头"));
    const scale = head ? head.y / 18 : 1;
    const hip = restPos(b.legL);
    const knee = restPos(b.kneeL);
    const ankle = restPos(b.ankleL);
    // thigh and shin lengths; a guess from her height when the model has no legs
    const thigh = hip && knee ? Math.max(0.5, hip.y - knee.y) : 4.4 * scale;
    const shin = knee && ankle ? Math.max(0.5, knee.y - ankle.y) : 4.4 * scale;
    const hipHeight = hip ? hip.y : (thigh + shin) * 1.1;
    const legIk = !!(b.ikL && b.ikR);
    const legs = !!(b.legL && b.legR && b.kneeL && b.kneeR);

    const q = (angle: number): Quaternion => Quaternion.RotationAxis(X, angle);
    // elbows bend the way the arm pose bends them: about (forearm at rest × forward), so the forearm comes forward
    const FORWARD = new Vector3(0, 0, -1);
    const elbowAxis = (elbow: IMmdRuntimeBone | null, wrist: IMmdRuntimeBone | null, sign: number): Vector3 => {
        const e = restPos(elbow);
        const w = restPos(wrist);
        const forearm = e && w ? w.subtract(e).normalize() : new Vector3(sign, 0, 0);
        return Vector3.Cross(forearm, FORWARD).normalize();
    };
    const axisL = elbowAxis(b.elbowL, b.wristL, 1);
    const axisR = elbowAxis(b.elbowR, b.wristR, -1);

    return {
        hipHeight,
        has: { legIk, legs, arms: !!(b.armL && b.armR) },
        apply(ctx, a) {
            // Every bone is written every frame, also with nothing to add: without a motion file nothing else
            // resets them, and a pose that stopped (she got up) must not stay behind.
            const { walk, sit, piano, lie } = a;
            const s = Math.sin(a.walkPhase);
            const c = Math.cos(a.walkPhase);
            const stride = 0.38 * thigh * walk;
            const lift = 0.22 * thigh * walk;

            // hips: a little bob when walking; down to the seat and a little back when sitting
            ctx.move(b.center, new Vector3(0, -0.04 * thigh * walk * (1 - Math.cos(2 * a.walkPhase)) * 0.5 - thigh * 0.98 * sit - a.drop, 0.12 * thigh * sit));
            if (legIk) {
                // she faces -Z: a foot ahead of her is at -Z; sitting puts the feet forward so the thighs are level
                ctx.move(b.ikL, new Vector3(0, lift * Math.max(0, c), -stride * s - thigh * 0.95 * sit));
                ctx.move(b.ikR, new Vector3(0, lift * Math.max(0, -c), stride * s - thigh * 0.95 * sit));
            } else if (legs) {
                ctx.rotate(b.legL, q(0.35 * walk * s + (Math.PI / 2) * sit));
                ctx.rotate(b.legR, q(-0.35 * walk * s + (Math.PI / 2) * sit));
                ctx.rotate(b.kneeL, q((-Math.PI / 2) * sit));
                ctx.rotate(b.kneeR, q((-Math.PI / 2) * sit));
            }
            // leaning back into the sofa, or forward over the keys
            ctx.rotate(b.upper, q(0.06 * sit * (1 - piano) - 0.12 * piano));

            // arms: swing against the legs when walking (about her left-right axis, after the arm pose lowered them);
            // at the piano upper arms forward, forearms level over the keys, hands moving a little
            // lying down: undo the arm pose's forward swing and elbow bend, so the arms lie flat beside her
            const t = a.time;
            const flatArm = -armPose.forward * DEG * lie;
            ctx.rotateAfter(b.armL, q(-0.22 * walk * s + (0.62 + 0.05 * Math.sin(t * 2.1)) * piano + flatArm));
            ctx.rotateAfter(b.armR, q(0.22 * walk * s + (0.62 + 0.05 * Math.sin(t * 1.7 + 1)) * piano + flatArm));
            ctx.rotate(b.elbowL, Quaternion.RotationAxis(axisL, (1.05 + 0.06 * Math.sin(t * 2.6)) * piano - armPose.elbow * DEG * lie));
            ctx.rotate(b.elbowR, Quaternion.RotationAxis(axisR, (1.05 + 0.06 * Math.sin(t * 2.3 + 2)) * piano - (armPose.elbow + 4) * DEG * lie));
            ctx.rotateAfter(b.wristL, q(0.1 * Math.sin(t * 9) * piano));
            ctx.rotateAfter(b.wristR, q(0.1 * Math.sin(t * 8 + 2) * piano));
            // eyes on the keys (positive about X tips a bone back: she faces -Z)
            ctx.rotate(b.head, q(-0.28 * piano));
        }
    };
}
