// Where on her a click landed: the shapes of shared/touchZone.ts placed on her bones as they are this frame, and the
// click's ray from the camera turned into her model's own space. The shell sizes follow renderer/bodyContact.ts
// (the shells that keep her arms out of her body), so the two agree on where her body is.
import "@babylonjs/core/Culling/ray"; // scene.createPickingRay
import type { Camera } from "@babylonjs/core/Cameras/camera";
import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { IMmdRuntimeBone } from "babylon-mmd/esm/Runtime/IMmdRuntimeBone";
import type { MmdModel } from "babylon-mmd/esm/Runtime/mmdModel";

import type { TouchZone } from "../../shared/presets";
import { type BodyNow, type LimbNow, type ShellNow, touchZone, type V3 } from "../../shared/touchZone";
import type { Stage } from "./stage";

type Bone = IMmdRuntimeBone;

interface ShellSpec {
    kind: ShellNow["kind"];
    t?: number;
    anchor: Bone;
    /** From the bone to the shell's centre, in the bind pose (MMD bones have no turn of their own at rest) */
    offset: Vector3;
    radii: V3;
}

interface LimbSpec {
    kind: LimbNow["kind"];
    a: Bone;
    /** The far end: a bone, or the near bone pushed on by `extend` (a hand without finger bones) */
    b: Bone | null;
    extend?: Vector3;
    r: number;
}

const rest = (b: Bone): Vector3 => b.linkedBone.getAbsoluteInverseBindMatrix().clone().invert().getTranslation();
const v3 = (v: Vector3): V3 => [v.x, v.y, v.z];

/** Her body's shapes, built once per model from its bones; null when the model lacks the usual bones */
export class TouchBody {
    private readonly shells: ShellSpec[] = [];
    private readonly limbs: LimbSpec[] = [];
    private readonly feet: [Bone, Bone] | null;

    private constructor(model: MmdModel) {
        const byName = new Map<string, Bone>();
        for (const b of model.runtimeBones) byName.set(b.name, b);
        const bone = (n: string): Bone | undefined => byName.get(n);
        const left = bone("左腕"),
            right = bone("右腕"),
            head = bone("頭"),
            neck = bone("首"),
            chest = bone("上半身2") ?? bone("上半身"),
            waist = bone("上半身"),
            // a model without a lower body bone: the hips hang on センター (or move with the waist)
            hip = bone("下半身") ?? bone("センター") ?? waist,
            lf = bone("左足"),
            rf = bone("右足");
        this.feet = lf && rf ? [lf, rf] : null;
        if (!head || !neck || !chest || !waist || !hip || !left || !right) return;
        const width = Vector3.Distance(rest(left), rest(right)) / 2;
        if (width < 0.001) return;
        const H = rest(head),
            N = rest(neck),
            C = rest(chest),
            S = rest(left).add(rest(right)).scale(0.5),
            pelvis = lf && rf ? rest(lf).add(rest(rf)).scale(0.5) : rest(hip);
        const shell = (kind: ShellSpec["kind"], anchor: Bone, center: Vector3, r: Vector3, t?: number): void => {
            this.shells.push({ kind, anchor, offset: center.subtract(rest(anchor)), radii: v3(r), ...(t !== undefined ? { t } : {}) });
        };
        const hr = width * 0.78;
        shell("head", head, H.add(new Vector3(0, hr * 0.69, -hr * 0.16)), new Vector3(hr, hr * 1.29, hr * 0.94));
        shell("chest", chest, new Vector3(C.x, (S.y + C.y) * 0.5, C.z - width * 0.18), new Vector3(width * 0.96, Math.max(width * 0.87, (N.y - C.y) * 0.67), width * 0.8));
        shell("waist", waist, Vector3.Lerp(C, pelvis, 0.52), new Vector3(width * 0.85, Math.max(width * 0.9, (C.y - pelvis.y) * 0.53), width * 0.64));
        shell("hip", hip, pelvis.add(new Vector3(0, width * 0.22, width * 0.03)), new Vector3(width * 0.97, width * 0.82, width * 0.72));
        for (const side of ["左", "右"]) {
            const thigh = bone(side + "足D") ?? bone(side + "足"),
                knee = bone(side + "ひざD") ?? bone(side + "ひざ"),
                ankle = bone(side + "足首D") ?? bone(side + "足首"),
                toe = bone(side + "つま先") ?? bone(side + "足先EX");
            if (thigh && knee) {
                const a = rest(thigh),
                    b = rest(knee);
                for (const t of [0.18, 0.44, 0.7]) shell("thigh", thigh, Vector3.Lerp(a, b, t), new Vector3(width * (0.48 - 0.1 * t), Vector3.Distance(a, b) * 0.23, width * (0.52 - 0.09 * t)), t);
                if (ankle) {
                    const shin = Vector3.Distance(b, rest(ankle));
                    this.limbs.push({ kind: "shin", a: knee, b: ankle, r: shin * 0.13 });
                    if (toe) this.limbs.push({ kind: "foot", a: ankle, b: toe, r: shin * 0.1 });
                }
            }
            const upper = bone(side + "腕"),
                elbow = bone(side + "ひじ") ?? bone(side + "肘"),
                wrist = bone(side + "手首"),
                finger = bone(side + "中指１") ?? bone(side + "中指1");
            if (!upper || !elbow || !wrist) continue;
            const fore = Vector3.Distance(rest(elbow), rest(wrist));
            this.limbs.push({ kind: "upperArm", a: upper, b: elbow, r: fore * 0.16 });
            this.limbs.push({ kind: "foreArm", a: elbow, b: wrist, r: fore * 0.13 });
            const reach = rest(wrist).subtract(rest(elbow)).scale(0.42);
            if (finger) this.limbs.push({ kind: "hand", a: wrist, b: null, extend: rest(finger).subtract(rest(wrist)).scale(1.9), r: fore * 0.15 });
            else this.limbs.push({ kind: "hand", a: wrist, b: null, extend: reach, r: fore * 0.15 });
        }
    }

    static of(model: MmdModel | null): TouchBody | null {
        if (!model) return null;
        const body = new TouchBody(model);
        return body.shells.length ? body : null;
    }

    /** The shapes where her bones are now (her model's own space) */
    now(): BodyNow {
        const pos = (b: Bone): Vector3 => b.getWorldTranslationToRef(new Vector3());
        const turn = (b: Bone): Quaternion => {
            const q = Quaternion.Identity();
            b.getWorldMatrixToRef(new Matrix()).decompose(undefined, q);
            return q;
        };
        const shells: ShellNow[] = this.shells.map((s) => {
            const q = turn(s.anchor);
            const center = pos(s.anchor).add(s.offset.applyRotationQuaternion(q));
            const axes: [V3, V3, V3] = [v3(Vector3.Right().applyRotationQuaternion(q)), v3(Vector3.Up().applyRotationQuaternion(q)), v3(new Vector3(0, 0, 1).applyRotationQuaternion(q))];
            return { kind: s.kind, center: v3(center), radii: s.radii, axes, ...(s.t !== undefined ? { t: s.t } : {}) };
        });
        const limbs: LimbNow[] = this.limbs.map((l) => {
            const a = pos(l.a);
            const b = l.b ? pos(l.b) : a.add(l.extend!.applyRotationQuaternion(turn(l.a)));
            return { kind: l.kind, a: v3(a), b: v3(b), r: l.r };
        });
        let pelvis: V3 = shells.find((s) => s.kind === "hip")?.center ?? [0, 0, 0];
        let right: V3 = [1, 0, 0];
        if (this.feet) {
            const l = pos(this.feet[0]),
                r = pos(this.feet[1]);
            pelvis = v3(l.add(r).scale(0.5));
            const d = r.subtract(l);
            if (d.length() > 1e-6) right = v3(d.normalize());
        }
        return { shells, limbs, pelvis, right };
    }
}

/**
 * The zone under a point of the window (CSS pixels from the canvas' top left). "any" when the model has no usual
 * bones or there is no model.
 */
export function zoneAt(stage: Stage, body: TouchBody | null, x: number, y: number, camera: Camera = stage.camera): TouchZone {
    if (!body || !stage.mesh) return "any";
    try {
        const ray = stage.scene.createPickingRay(x, y, Matrix.Identity(), camera);
        const inv = stage.mesh.getWorldMatrix().clone().invert();
        const origin = Vector3.TransformCoordinates(ray.origin, inv);
        const dir = Vector3.TransformNormal(ray.direction, inv);
        return touchZone(body.now(), v3(origin), v3(dir));
    } catch (err) {
        console.warn("[点她] 判断部位出错：", err);
        return "any";
    }
}
