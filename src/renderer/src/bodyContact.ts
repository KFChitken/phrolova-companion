// VMD places an arm by its angles. Contact needs the proportions of the character wearing that motion.
import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { IMmdRuntimeBone } from "babylon-mmd/esm/Runtime/IMmdRuntimeBone";
import type { MmdRuntimeBone } from "babylon-mmd/esm/Runtime/mmdRuntimeBone";
import type { MmdModel } from "babylon-mmd/esm/Runtime/mmdModel";

import { StrandContact } from "./strandContact";
import { solveTwoBone, turnBetween, turnLocal } from "./workshop/poseMath";

type Bone = IMmdRuntimeBone;
const position = (b: Bone): Vector3 => b.getWorldTranslationToRef(new Vector3());
const rest = (b: Bone): Vector3 => b.linkedBone.getAbsoluteInverseBindMatrix().clone().invert().getTranslation();
const worldTurn = (b: Bone | null): Quaternion => {
    const q = Quaternion.Identity();
    b?.getWorldMatrixToRef(new Matrix()).decompose(undefined, q);
    return q;
};

interface Shell {
    anchor: Bone;
    offset: Vector3;
    radii: Vector3;
    center: Vector3;
    rotation: Quaternion;
    inverse: Quaternion;
}
interface Arm {
    upper: Bone;
    elbow: Bone;
    wrist: Bone;
    fingers: Bone[];
    width: number;
    sign: number;
    foreRadii: number[];
    chain: MmdRuntimeBone[];
}

/** Signed radial correction for a small sphere intersecting a rotating ellipsoid. */
export function contactPush(
    point: Vector3,
    radius: number,
    center: Vector3,
    axes: Vector3,
    rotation: Quaternion,
    inverse: Quaternion,
): Vector3 | null {
    if (Vector3.DistanceSquared(point, center) > (Math.max(axes.x, axes.y, axes.z) + radius) ** 2) return null;
    const local = point.subtract(center).applyRotationQuaternion(inverse);
    const x = axes.x + radius,
        y = axes.y + radius,
        z = axes.z + radius;
    const k = Math.sqrt((local.x / x) ** 2 + (local.y / y) ** 2 + (local.z / z) ** 2);
    if (k >= 1) return null;
    if (k < 0.001) return new Vector3(0, 0, -z).applyRotationQuaternion(rotation);
    // Project along the surface normal. Radial projection near a long ellipsoid's poles can push a hand up the torso.
    const normal = new Vector3(local.x / (x * x), local.y / (y * y), local.z / (z * z)).normalize();
    const a = (normal.x / x) ** 2 + (normal.y / y) ** 2 + (normal.z / z) ** 2;
    const b = (local.x * normal.x) / (x * x) + (local.y * normal.y) / (y * y) + (local.z * normal.z) / (z * z);
    const distance = (1 - k * k) / (Math.sqrt(b * b + a * (1 - k * k)) + b);
    return normal.scale(distance).applyRotationQuaternion(rotation);
}

export class BodyContact {
    private readonly shells: Shell[] = [];
    private readonly arms: Arm[] = [];
    private readonly probeBones: MmdRuntimeBone[];
    private readonly saved = new Map<Bone, Quaternion>();
    private readonly mask = new Map<string, Bone>();
    readonly scale: number;
    private frontClearance = 0;

    constructor(model: MmdModel) {
        for (const bone of model.runtimeBones) this.mask.set(bone.name, bone);
        const bone = (s: string) => this.mask.get(s);
        const left = bone("左腕"),
            right = bone("右腕"),
            head = bone("頭"),
            neck = bone("首");
        const chest = bone("上半身2") ?? bone("上半身"),
            waist = bone("上半身"),
            hip = bone("下半身");
        const width = left && right ? Vector3.Distance(rest(left), rest(right)) / 2 : 0;
        this.scale = head && hip ? Vector3.Distance(rest(head), rest(hip)) : 0;
        const needed = new Set<Bone>();
        const include = (b: Bone | null): void => {
            for (; b && !needed.has(b); b = b.parentBone) needed.add(b);
        };
        const add = (a: Bone | undefined, c: Vector3, r: Vector3) => {
            if (!a || Math.min(r.x, r.y, r.z) <= 0) return;
            this.shells.push({
                anchor: a,
                offset: c.subtract(rest(a)),
                radii: r,
                center: Vector3.Zero(),
                rotation: Quaternion.Identity(),
                inverse: Quaternion.Identity(),
            });
            include(a);
        };
        if (head && neck && chest && waist && hip && left && right && width > 0.001 && this.scale > 0) {
            const H = rest(head),
                N = rest(neck),
                C = rest(chest),
                P = rest(hip),
                S = rest(left).add(rest(right)).scale(0.5);
            const L = bone("左足"),
                R = bone("右足"),
                pelvis = L && R ? rest(L).add(rest(R)).scale(0.5) : P;
            const headRadius = width * 0.78;
            // The head pivot is near the chin. The front of the face is toward model -Z.
            add(
                head,
                H.add(new Vector3(0, headRadius * 0.69, -headRadius * 0.16)),
                new Vector3(headRadius, headRadius * 1.29, headRadius * 0.94),
            );
            add(
                chest,
                new Vector3(C.x, (S.y + C.y) * 0.5, C.z - width * 0.18),
                new Vector3(width * 0.96, Math.max(width * 0.87, (N.y - C.y) * 0.67), width * 0.8),
            );
            add(
                waist,
                Vector3.Lerp(C, pelvis, 0.52),
                new Vector3(width * 0.85, Math.max(width * 0.9, (C.y - pelvis.y) * 0.53), width * 0.64),
            );
            add(hip, pelvis.add(new Vector3(0, width * 0.22, width * 0.03)), new Vector3(width * 0.97, width * 0.82, width * 0.72));
            for (const side of ["左", "右"]) {
                const thigh = bone(side + "足D") ?? bone(side + "足"),
                    knee = bone(side + "ひざD") ?? bone(side + "ひざ");
                if (thigh && knee) {
                    const a = rest(thigh),
                        b = rest(knee);
                    // Several short sections follow the angled thigh without putting a barrier between the legs.
                    for (const t of [0.18, 0.44, 0.7])
                        add(
                            thigh,
                            Vector3.Lerp(a, b, t),
                            new Vector3(width * (0.48 - 0.1 * t), Vector3.Distance(a, b) * 0.23, width * (0.52 - 0.09 * t)),
                        );
                }
                const upper = bone(side + "腕"),
                    elbow = bone(side + "ひじ") ?? bone(side + "肘"),
                    wrist = bone(side + "手首");
                if (!upper || !elbow || !wrist) continue;
                const fingers = model.runtimeBones.filter(
                    (b) => b.name.startsWith(side) && /^(親指|人指|中指|薬指|小指)[１-３1-3]$/.test(b.name.slice(1)),
                );
                const chain = new Set<Bone>();
                for (const b of [upper, elbow, wrist, ...fingers]) {
                    include(b);
                    for (let n: Bone | null = b; n && !chain.has(n); n = n.parentBone) {
                        chain.add(n);
                        if (n === upper) break;
                    }
                }
                this.arms.push({
                    upper,
                    elbow,
                    wrist,
                    fingers,
                    width: Vector3.Distance(rest(elbow), rest(wrist)) * 0.087,
                    sign: side === "左" ? 1 : -1,
                    foreRadii: [],
                    chain: model.sortedRuntimeBones.filter((b) => chain.has(b)) as MmdRuntimeBone[],
                });
            }
        }
        // Explicit append sources such as 肩P precede the shoulder on the same hierarchy.
        this.probeBones = model.sortedRuntimeBones.filter((b) => needed.has(b)) as MmdRuntimeBone[];
        for (const s of this.shells) s.center.copyFrom(rest(s.anchor)).addInPlace(s.offset);
        this.fitSurface(model);
    }

    /** Sample the loaded skin/clothes once in bind pose. Cuffs are often substantially wider than the wrist. */
    private fitSurface(model: MmdModel): void {
        if (!this.arms.length) return;
        const chest = this.shells[1]!,
            depths: number[] = [];
        const cloud = this.arms.map((a) => ({ arm: a, start: rest(a.elbow), end: rest(a.wrist), bins: [[], [], []] as number[][] }));
        for (const mesh of model.mesh.metadata.meshes) {
            if ((mesh.material?.alpha ?? 1) < 0.5 || /hair|bangs|髪|头发|发饰|skirt|裙|ribbon|shadow/i.test(mesh.material?.name ?? ""))
                continue;
            const pos = mesh.getVerticesData("position"),
                ids = mesh.getIndices();
            if (!pos || !ids) continue;
            const by = Math.max(1, Math.ceil(ids.length / 1200));
            for (let i = 0; i < ids.length; i += by) {
                const v = Vector3.FromArray(pos, ids[i]! * 3);
                if (Math.abs(v.x - chest.center.x) < chest.radii.x * 0.9 && Math.abs(v.y - chest.center.y) < chest.radii.y * 0.73)
                    depths.push(chest.center.z - v.z);
                for (const c of cloud) {
                    const line = c.end.subtract(c.start),
                        rel = v.subtract(c.start),
                        t = Vector3.Dot(rel, line) / line.lengthSquared();
                    if (t < 0.1 || t > 1.14) continue;
                    const d = rel.subtract(line.scale(t)).length();
                    if (d < line.length() * 0.31) c.bins[Math.min(2, Math.floor(t * 3))]!.push(d);
                }
            }
        }
        const percentile = (a: number[], frac: number) => {
            a.sort((x, y) => x - y);
            return a[Math.floor((a.length - 1) * frac)] ?? 0;
        };
        this.frontClearance = Math.max(chest.radii.z, Math.min(chest.radii.z * 2.4, percentile(depths, 0.97)));
        for (const c of cloud) c.arm.foreRadii = c.bins.map((a) => Math.max(c.arm.width, percentile(a, 0.85)));
    }
    private refreshShells(): void {
        for (const s of this.shells) {
            const m = s.anchor.getWorldMatrixToRef(new Matrix());
            Vector3.TransformCoordinatesToRef(s.offset, m, s.center);
            m.decompose(undefined, s.rotation);
            Quaternion.InverseToRef(s.rotation, s.inverse);
        }
    }

    /** Deepest overlapping surface. Positions, radii and the result are in the model's coordinate system. */
    push(p: Vector3, r: number): Vector3 | null {
        let best: Vector3 | null = null,
            depth = 0;
        for (const s of this.shells) {
            const d = contactPush(p, r, s.center, s.radii, s.rotation, s.inverse);
            if (d && d.lengthSquared() > depth) {
                depth = d.lengthSquared();
                best = d;
            }
        }
        return best;
    }

    /** Strands can rest against a limb. Skirt panels wrap the thighs; hair also meets the upper torso and forearms. */
    strandPush(p: Vector3, hair: boolean, r: number, atRest = false): Vector3 | null {
        let best: Vector3 | null = null,
            max = 0;
        const take = (push: Vector3 | null) => {
            if (push && push.lengthSquared() > max) {
                best = push;
                max = push.lengthSquared();
            }
        };
        for (let i = hair ? 1 : 4; i < this.shells.length; i++) {
            const s = this.shells[i]!;
            take(contactPush(p, r, s.center, s.radii, s.rotation, s.inverse));
        }
        for (const a of this.arms) {
            const e = atRest ? rest(a.elbow) : position(a.elbow),
                w = atRest ? rest(a.wrist) : position(a.wrist),
                line = w.subtract(e);
            const along = Math.min(1, Math.max(0, Vector3.Dot(p.subtract(e), line) / Math.max(1e-9, line.lengthSquared())));
            const away = p.subtract(e.add(line.scale(along))),
                distance = away.length(),
                pad = a.width + r;
            if (distance < pad && distance > 0.0001) take(away.scale((pad - distance) / distance));
        }
        return best;
    }
    private armPush(arm: Arm, elbow: Vector3, wrist: Vector3): Vector3 | null {
        let largest: Vector3 | null = null,
            depth = 0;
        const test = (p: Vector3, r: number) => {
            const d = this.push(p, r);
            if (d && d.lengthSquared() > depth) {
                depth = d.lengthSquared();
                largest = d;
            }
        };
        for (const [i, t] of [0.32, 0.64, 1].entries()) test(Vector3.Lerp(elbow, wrist, t), arm.foreRadii[i] ?? arm.width);
        for (const f of arm.fingers) test(position(f), arm.width * 0.43);
        return largest;
    }
    private rotate(b: Bone, d: Quaternion): void {
        if (!this.saved.has(b)) this.saved.set(b, b.linkedBone.rotationQuaternion.clone());
        b.linkedBone.rotationQuaternion = turnLocal(worldTurn(b.parentBone), b.linkedBone.rotationQuaternion, d);
    }

    /** When a crossed forearm has gone through the rib cage, place the elbow on the approach side.
     * Projecting a deeply buried elbow to the nearest surface by itself can put the entire arm behind the back. */
    private uncrossTorso(arm: Arm): void {
        const chest = this.shells[1]!;
        const root = position(arm.upper),
            elbow = position(arm.elbow),
            wrist = position(arm.wrist);
        const local = (p: Vector3) => p.subtract(chest.center).applyRotationQuaternion(chest.inverse);
        const E = local(elbow),
            W = local(wrist),
            S = local(root);
        const smooth = (t: number) => {
            const x = Math.min(1, Math.max(0, t));
            return x * x * (3 - 2 * x);
        };
        let blend = smooth((0.78 - (arm.sign * E.x) / chest.radii.x) / 0.32) * smooth((-arm.sign * W.x) / (chest.radii.x * 0.42));
        blend *= smooth((W.y - S.y + chest.radii.y * 1.04) / (chest.radii.y * 0.37));
        blend *= smooth((S.y + arm.width * 1.75 - E.y) / (arm.width * 2));
        blend *= smooth((1.55 - W.z / chest.radii.z) / 0.48);
        if (!blend) return;
        // Only a segment actually traversing the torso qualifies. Crossed arms already in front of her are kept.
        const crossing = Math.max(
            ...[0.42, 0.65, 0.86, 1].map((t) => this.push(Vector3.Lerp(root, elbow, t), arm.width * 1.35)?.length() ?? 0),
        );
        blend *= smooth((crossing - arm.width * 0.3) / (arm.width * 1.5));
        if (!blend) return;
        W.x = arm.sign * Math.max(arm.sign * W.x, chest.radii.x * 0.76);
        W.z = Math.min(W.z, -Math.max(chest.radii.z * 1.5, this.frontClearance) - (arm.foreRadii[2] ?? arm.width) * 1.36);
        const target = W.applyRotationQuaternion(chest.rotation).add(chest.center);
        const l1 = Vector3.Distance(root, elbow),
            l2 = Vector3.Distance(elbow, wrist);
        const ray = target.subtract(root),
            d = Math.max(Math.abs(l1 - l2) + 0.0001, Math.min(ray.length(), l1 + l2 - 0.0001)),
            axis = ray.normalize();
        const pole = new Vector3(arm.sign * 1.04, -1, -1.2).applyRotationQuaternion(chest.rotation);
        pole.subtractInPlace(axis.scale(Vector3.Dot(pole, axis))).normalize();
        const along = (l1 * l1 - l2 * l2 + d * d) / (2 * d);
        const joint = root.add(axis.scale(along)).add(pole.scale(Math.sqrt(Math.max(0, l1 * l1 - along * along))));
        const end = root.add(axis.scale(d));
        const u = turnBetween(elbow.subtract(root), joint.subtract(root));
        const down = turnBetween(wrist.subtract(elbow).applyRotationQuaternion(u), end.subtract(joint));
        this.rotate(arm.upper, Quaternion.Slerp(Quaternion.Identity(), u, blend));
        for (const b of arm.chain) b.updateWorldMatrix(false, false);
        this.rotate(arm.elbow, Quaternion.Slerp(Quaternion.Identity(), down, blend));
        for (const b of arm.chain) b.updateWorldMatrix(false, false);
    }

    /** `strength` below 1: the corrections are only that much of the way (a pose that keeps the arms off the body itself is taking over) */
    update(strength = 1): void {
        if (!this.arms.length) return;
        for (const b of this.probeBones) b.updateWorldMatrix(false, false);
        this.refreshShells();
        for (const arm of this.arms) {
            this.uncrossTorso(arm);
            const shoulder = position(arm.upper);
            for (let i = 0; i < 5; i++) {
                const elbow = position(arm.elbow),
                    wrist = position(arm.wrist);
                const elbowHit = this.push(elbow, arm.width * 1.2);
                if (elbowHit && elbowHit.length() > arm.width * 0.04) {
                    this.rotate(arm.upper, turnBetween(elbow.subtract(shoulder), elbow.add(elbowHit).subtract(shoulder)));
                    for (const b of arm.chain) b.updateWorldMatrix(false, false);
                }
                const E = position(arm.elbow),
                    W = position(arm.wrist),
                    hit = this.armPush(arm, E, W);
                if (!hit || hit.length() < arm.width * 0.035) break;
                const reach = solveTwoBone(shoulder, E, W, W.add(hit), new Vector3(arm.sign, 0, -0.5));
                this.rotate(arm.upper, reach.upper);
                for (const b of arm.chain) b.updateWorldMatrix(false, false);
                this.rotate(arm.elbow, reach.lower);
                for (const b of arm.chain) b.updateWorldMatrix(false, false);
            }
        }
        if (strength < 1) {
            for (const [b, q] of this.saved) b.linkedBone.rotationQuaternion = Quaternion.Slerp(q, b.linkedBone.rotationQuaternion, strength);
            for (const arm of this.arms) for (const b of arm.chain) b.updateWorldMatrix(false, false);
        }
    }
    restore(): void {
        for (const [b, q] of this.saved) b.linkedBone.rotationQuaternion = q;
        this.saved.clear();
    }
}

/**
 * Pose corrections last one evaluation. An unkeyed upper arm, a scrub or a saved pose never inherits the last correction.
 * `enabled` is the physics switch (arms and strands); `arms` is the user's own switch for keeping the arms out of the body
 * (or how strongly, 0..1, while a pose that keeps the arms off the body itself takes over).
 */
export function installBodyContact(
    model: MmdModel,
    enabled: () => boolean = () => true,
    secondary = false,
    arms: () => boolean | number = () => true
): BodyContact {
    const contacts = new BodyContact(model);
    const strands = secondary ? new StrandContact(model, contacts) : null;
    const init = model.initializePhysics.bind(model);
    model.initializePhysics = () => {
        strands?.reset();
        init();
    };
    const before = model.beforePhysics.bind(model),
        after = model.afterPhysics.bind(model),
        morph = model.morph.update.bind(model.morph);
    model.beforePhysics = (t) => {
        contacts.restore();
        before(t);
    };
    model.morph.update = () => {
        morph();
        const strength = Number(arms());
        if (enabled() && strength > 0) contacts.update(Math.min(1, strength));
    };
    model.afterPhysics = () => {
        after();
        contacts.restore();
        if (strands) {
            if (enabled()) strands.update(performance.now());
            else strands.reset();
        }
    };
    return contacts;
}
