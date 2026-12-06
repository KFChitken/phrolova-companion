// The maths behind posing with the mouse. Pure functions on Babylon's vectors and quaternions (no scene), so they
// can be unit-tested.
//
// Conventions (checked in tests/workshop/poseMath.test.ts): `a.multiply(b)` rotates by b first, then a. A bone's
// rotation in the model is parentWorld * local, so a turn `delta` applied on top of the bone's current orientation
// (in model space) changes its local rotation to parentWorld⁻¹ * delta * parentWorld * local.
import { Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";

/** The bone's new local rotation after turning it by `delta` in model space */
export function turnLocal(parentWorld: Quaternion, local: Quaternion, delta: Quaternion): Quaternion {
    const inv = Quaternion.Inverse(parentWorld);
    return inv.multiply(delta).multiply(parentWorld).multiply(local).normalize();
}

/** The shortest turn that points direction `from` along `to` */
export function turnBetween(from: Vector3, to: Vector3): Quaternion {
    const a = from.normalizeToNew();
    const b = to.normalizeToNew();
    const dot = Vector3.Dot(a, b);
    if (dot > 1 - 1e-9) return Quaternion.Identity();
    if (dot < -1 + 1e-9) {
        // opposite: turn half way round any axis at right angles to `from`
        let axis = Vector3.Cross(a, Vector3.Right());
        if (axis.lengthSquared() < 1e-6) axis = Vector3.Cross(a, Vector3.Up());
        return Quaternion.RotationAxis(axis.normalize(), Math.PI);
    }
    const axis = Vector3.Cross(a, b);
    return new Quaternion(axis.x, axis.y, axis.z, 1 + dot).normalize();
}

export interface TwoBoneResult {
    /** Turn for the upper bone (model space, applied on top of its current orientation) */
    upper: Quaternion;
    /** Turn for the lower bone, applied after `upper` has moved it */
    lower: Quaternion;
    /** Where the joint (elbow) and the end (wrist) end up */
    joint: Vector3;
    end: Vector3;
    /** The target was out of reach: the limb is stretched toward it */
    stretched: boolean;
}

/**
 * Two-bone reach (shoulder → elbow → wrist): turns the upper arm and the forearm so the wrist lands on `target`.
 * The elbow keeps bending the way it bends now (its side of the shoulder–wrist line); a straight arm bends toward
 * `pole`. Bone lengths never change.
 */
export function solveTwoBone(root: Vector3, joint: Vector3, end: Vector3, target: Vector3, pole: Vector3): TwoBoneResult {
    const l1 = Vector3.Distance(root, joint);
    const l2 = Vector3.Distance(joint, end);
    const toTarget = target.subtract(root);
    const reach = toTarget.length();
    const min = Math.abs(l1 - l2) + 1e-4;
    const max = (l1 + l2) * 0.9999;
    const d = Math.min(max, Math.max(min, reach));
    const u = reach > 1e-6 ? toTarget.scale(1 / reach) : end.subtract(root).normalize();

    // which way the elbow points: away from the shoulder–target line, as it does now
    const rel = joint.subtract(root);
    let bend = rel.subtract(u.scale(Vector3.Dot(rel, u)));
    if (bend.length() < l1 * 0.02) bend = pole.subtract(u.scale(Vector3.Dot(pole, u)));
    if (bend.length() < 1e-6) bend = Vector3.Cross(u, Vector3.Right());
    bend.normalize();

    const a = (l1 * l1 - l2 * l2 + d * d) / (2 * d);
    const h = Math.sqrt(Math.max(0, l1 * l1 - a * a));
    const newJoint = root.add(u.scale(a)).add(bend.scale(h));
    const newEnd = root.add(u.scale(d));

    const upper = turnBetween(joint.subtract(root), newJoint.subtract(root));
    const forearmAfterUpper = end.subtract(joint).applyRotationQuaternion(upper);
    const lower = turnBetween(forearmAfterUpper, newEnd.subtract(newJoint));
    return { upper, lower, joint: newJoint, end: newEnd, stretched: reach > max || reach < min };
}

/** Where a ray from the camera meets the plane through `point` facing the camera; null when it never does */
export function onViewPlane(rayOrigin: Vector3, rayDir: Vector3, point: Vector3, viewDir: Vector3): Vector3 | null {
    const denom = Vector3.Dot(rayDir, viewDir);
    if (Math.abs(denom) < 1e-9) return null;
    const t = Vector3.Dot(point.subtract(rayOrigin), viewDir) / denom;
    if (t < 0) return null;
    return rayOrigin.add(rayDir.scale(t));
}

/** Free turn from a mouse drag: left / right turns around the screen's up axis, up / down around its right axis */
export function trackball(dx: number, dy: number, camUp: Vector3, camRight: Vector3, radiansPerPx = 0.01): Quaternion {
    const yaw = Quaternion.RotationAxis(camUp, -dx * radiansPerPx);
    const pitch = Quaternion.RotationAxis(camRight, -dy * radiansPerPx);
    return pitch.multiply(yaw).normalize();
}

/** Signed angle (radians) of the turn `q` around `axis` (its twist part) */
export function angleAround(q: Quaternion, axis: Vector3): number {
    const a = axis.normalizeToNew();
    const proj = a.scale(q.x * a.x + q.y * a.y + q.z * a.z);
    const twist = new Quaternion(proj.x, proj.y, proj.z, q.w);
    const len = Math.hypot(twist.x, twist.y, twist.z, twist.w);
    if (len < 1e-9) return 0;
    const s = Vector3.Dot(new Vector3(twist.x, twist.y, twist.z).scale(1 / len), a);
    return 2 * Math.atan2(s, twist.w / len);
}

/** How much of a look the eyes take before the head and neck help: at most this many degrees */
const EYES_MAX = 20;
const LOOK_MAX = 80;

/**
 * Sharing a look between neck, head and eyes: the eyes take most of a small turn (up to 60% of it, at most 20°),
 * the head and neck turn the rest 60 / 40. The whole turn is capped at 80°. Shares are turns about the same axis
 * (in the body's frame), so together they make the whole turn.
 */
export function shareTurn(full: Quaternion): { neck: Quaternion; head: Quaternion; eyes: Quaternion } {
    const deg = (q: Quaternion): number => (2 * Math.acos(Math.min(1, Math.abs(q.w))) * 180) / Math.PI;
    let total = full.w < 0 ? full.scale(-1) : full.clone();
    const angle = deg(total);
    if (angle < 1e-6) return { neck: Quaternion.Identity(), head: Quaternion.Identity(), eyes: Quaternion.Identity() };
    let used = angle;
    if (angle > LOOK_MAX) {
        total = Quaternion.Slerp(Quaternion.Identity(), total, LOOK_MAX / angle);
        used = LOOK_MAX;
    }
    const eyes = Math.min(used * 0.6, EYES_MAX);
    const rest = used - eyes;
    const part = (d: number): Quaternion => Quaternion.Slerp(Quaternion.Identity(), total, d / used);
    return { neck: part(rest * 0.4), head: part(rest * 0.6), eyes: part(eyes) };
}

/**
 * New local rotations for a chain (neck → head → eyes) so that, on top of its current locals, the chain turns by
 * each share in the body's frame. `parent` is the neck's parent rotation in that frame (identity when the turn was
 * worked out in the neck parent's own frame). Missing links (null) pass their share on to the next one.
 */
export function turnChain(
    parent: Quaternion,
    locals: (Quaternion | null)[],
    shares: Quaternion[]
): (Quaternion | null)[] {
    const eff = locals.map((_, i) => shares[i] ?? Quaternion.Identity());
    // shares of missing bones at the end of the chain go to the last bone there is
    let last = locals.length - 1;
    while (last >= 0 && !locals[last]) last--;
    for (let i = last + 1; i < locals.length && last >= 0; i++) eff[last] = eff[last]!.multiply(eff[i]!);
    const out: (Quaternion | null)[] = [];
    let world = parent.clone();
    let carried = Quaternion.Identity();
    let applied = Quaternion.Identity();
    locals.forEach((local, i) => {
        const share = carried.multiply(eff[i]!);
        if (!local) {
            carried = share;
            out.push(null);
            return;
        }
        carried = Quaternion.Identity();
        // the bone's current world rotation already includes the shares applied above it
        const parentNow = applied.multiply(world);
        const next = turnLocal(parentNow, local, share);
        out.push(next);
        applied = share.multiply(applied);
        world = world.multiply(local);
    });
    return out;
}
