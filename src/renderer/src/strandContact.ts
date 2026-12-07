// Many Blender exports have weighted hair and skirt bones but no PMX physics bodies. Keep their authored
// motion as the equilibrium; delayed strand tips add a bounded swing, and the original bone lengths are preserved.
import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { IMmdRuntimeBone } from "babylon-mmd/esm/Runtime/IMmdRuntimeBone";
import type { MmdModel } from "babylon-mmd/esm/Runtime/mmdModel";

import { turnBetween } from "./workshop/poseMath";
import type { BodyContact } from "./bodyContact";

type Bone = IMmdRuntimeBone;
type Kind = "hair" | "skirt";
const kindOf = (name: string): Kind | undefined => {
    if (/pin|clip|ornament|hairband|髪飾|发饰/i.test(name)) return;
    if (/hair|髪|頭髮|头发|发尾/i.test(name)) return "hair";
    if (/skirt|スカート|裙|dress(?:front|back)|cloth(?:front|back)/i.test(name)) return "skirt";
};
const rest = (b: Bone) => b.linkedBone.getAbsoluteInverseBindMatrix().clone().invert().getTranslation();
interface Segment {
    tip: Bone;
    kind: Kind;
    smooth: Vector3 | null;
    restInset: number;
}
interface Branch {
    bone: Bone;
    parent: Branch | null;
    segment: Segment | undefined;
    delta: Matrix;
    changed: boolean;
}
const limitTurn = (q: Quaternion, limit: number): Quaternion => {
    const angle = 2 * Math.acos(Math.min(1, Math.abs(q.w)));
    return angle > limit ? Quaternion.Slerp(Quaternion.Identity(), q, limit / angle) : q;
};

export class StrandContact {
    private readonly branches: Branch[] = [];
    private clock = 0;
    private lastWorld: Vector3 | null = null;
    private lastHead: Vector3 | null = null;
    private head?: Bone;
    private readonly height: number;
    readonly count = { hair: 0, skirt: 0 };
    constructor(
        private model: MmdModel,
        private contact: BodyContact,
    ) {
        this.head = model.runtimeBones.find((b) => b.name === "頭");
        const hip = model.runtimeBones.find((b) => b.name === "下半身");
        this.height = this.head && hip ? Vector3.Distance(rest(this.head), rest(hip)) * 2.7 : 0;
        if (this.height <= 0) return;
        // Some rigs call every dangling decoration "Piao". Only a joint that actually skins a skirt qualifies.
        const panelBones = new Set<Bone>();
        for (const mesh of model.mesh.metadata.meshes) {
            if (!/skirt|裙/i.test(mesh.material?.name ?? "")) continue;
            const weights = mesh.getVerticesData("matricesWeights"),
                joints = mesh.getVerticesData("matricesIndices"),
                indices = mesh.getIndices();
            if (!weights || !joints || !indices) continue;
            for (let i = 0; i < indices.length; i += 3) {
                const v = 4 * indices[i]!;
                for (let k = 0; k < 4; k++) {
                    let bone: Bone | null = model.runtimeBones[joints[v + k]!] ?? null;
                    if (weights[v + k]! < 0.025) continue;
                    while (bone && /^Bone_Piao/i.test(bone.name) && !panelBones.has(bone)) {
                        panelBones.add(bone);
                        bone = bone.parentBone;
                    }
                }
            }
        }
        const strandKind = (bone: Bone): Kind | undefined => (panelBones.has(bone) ? "skirt" : kindOf(bone.name));
        const visit = (b: Bone, parent: Branch | null): void => {
            const kind = strandKind(b);
            const children = kind ? b.childBones.filter((c) => strandKind(c) === kind) : [];
            let segment: Segment | undefined;
            // A fork has a fixed junction; its separate branches can bend below it.
            if (kind && children.length === 1) {
                const tip = children[0]!,
                    length = Vector3.Distance(rest(b), rest(tip));
                if (length > this.height * 0.012 && length < this.height * 0.35) {
                    const overlap = this.contact.strandPush(rest(tip), kind === "hair", this.height * 0.006, true);
                    segment = { tip, kind, smooth: null, restInset: overlap?.length() ?? 0 };
                    this.count[kind]++;
                }
            }
            let branch = parent;
            if (parent || segment) {
                branch = { bone: b, parent, segment, delta: Matrix.Identity(), changed: false };
                this.branches.push(branch);
            }
            for (const child of b.childBones) visit(child, branch);
        };
        for (const b of model.runtimeBones) if (!b.parentBone) visit(b, null);
    }
    reset(): void {
        this.clock = 0;
        this.lastWorld = null;
        this.lastHead = null;
        for (const b of this.branches) if (b.segment) b.segment.smooth = null;
    }
    update(now: number): void {
        if (!this.branches.length || !this.head) return;
        const root = this.model.mesh.getWorldMatrix(),
            origin = root.getTranslation(),
            head = this.head.getWorldTranslationToRef(new Vector3());
        const dt = (now - this.clock) / 1000;
        const reset =
            dt <= 0 ||
            dt > 0.17 ||
            !this.lastWorld ||
            !this.lastHead ||
            Vector3.DistanceSquared(origin, this.lastWorld) > this.height * this.height * 0.09 ||
            Vector3.DistanceSquared(head, this.lastHead) > this.height * this.height * 0.09;
        this.clock = now;
        this.lastWorld = origin;
        this.lastHead = head;
        const inverse = root.clone().invert();
        const read = new Matrix(),
            authored = new Matrix(),
            rotation = Quaternion.Identity();
        const stationaryCut = this.height * 0.00008;
        for (const branch of this.branches) {
            const { bone, parent, segment } = branch;
            bone.getWorldMatrixToRef(authored);
            if (parent?.changed) {
                branch.delta.copyFrom(parent.delta);
                authored.multiplyToRef(branch.delta, read);
            } else {
                Matrix.IdentityToRef(branch.delta);
                read.copyFrom(authored);
            }
            branch.changed = parent?.changed ?? false;
            if (segment) {
                const anchor = read.getTranslation();
                const rawTip = segment.tip.getWorldTranslationToRef(new Vector3());
                const target = Vector3.TransformCoordinates(rawTip, branch.delta);
                const worldTarget = Vector3.TransformCoordinates(target, root);
                if (reset || !segment.smooth) segment.smooth = worldTarget;
                else {
                    // A first-order lag is stable when the frame rate changes and settles exactly to an unmoving pose.
                    const follow = 1 - Math.exp(-dt * (segment.kind === "hair" ? 19 : 26));
                    Vector3.LerpToRef(segment.smooth, worldTarget, follow, segment.smooth);
                    const wanted = Vector3.TransformCoordinates(segment.smooth, inverse);
                    // The bases of bangs may lie within the head by design. Only tips below the scalp meet the body.
                    if (segment.kind === "skirt" || rawTip.y < head.y - this.height * 0.045) {
                        const hit = this.contact.strandPush(wanted, segment.kind === "hair", this.height * 0.006);
                        if (hit && hit.length() > segment.restInset) wanted.addInPlace(hit.scale(1 - segment.restInset / hit.length()));
                    }
                    if (Vector3.DistanceSquared(target, wanted) > stationaryCut * stationaryCut) {
                        const q = limitTurn(
                            turnBetween(target.subtract(anchor), wanted.subtract(anchor)),
                            segment.kind === "hair" ? 0.115 : 0.08,
                        );
                        // Bound the total bend across a long chain, in addition to the per-joint limit.
                        branch.delta.decompose(undefined, rotation);
                        const combined = q.multiply(rotation).normalize();
                        const total = limitTurn(combined, segment.kind === "hair" ? 0.39 : 0.27);
                        const step = total.multiply(Quaternion.Inverse(rotation));
                        const transform = Matrix.FromQuaternionToRef(step, new Matrix());
                        const rotated = Vector3.TransformCoordinates(anchor, transform);
                        transform.setTranslation(anchor.subtract(rotated));
                        branch.delta.multiplyToRef(transform, branch.delta);
                        authored.multiplyToRef(branch.delta, read);
                        branch.changed = true;
                    }
                }
            }
            if (branch.changed) read.copyToArray(bone.worldMatrix);
        }
    }
}
