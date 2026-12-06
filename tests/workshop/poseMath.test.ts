// The maths behind posing with the mouse: quaternion order, turning a bone in model space, two-bone reach (hands),
// dragging on the view plane, free turns, twist angles and sharing a look between neck, head and eyes.
import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { describe, expect, test } from "vitest";

import { angleAround, onViewPlane, shareTurn, solveTwoBone, trackball, turnBetween, turnChain, turnLocal } from "../../src/renderer/src/workshop/poseMath";

const deg = (d: number): number => (d * Math.PI) / 180;
const close = (a: Vector3, b: Vector3, eps = 1e-4): void => {
    expect(Vector3.Distance(a, b)).toBeLessThan(eps);
};
const sameTurn = (a: Quaternion, b: Quaternion, eps = 1e-5): void => {
    // q and -q are the same turn
    expect(1 - Math.abs(Quaternion.Dot(a, b))).toBeLessThan(eps);
};
const turn = (q: Quaternion, v: Vector3): Vector3 => v.applyRotationQuaternion(q);

describe("conventions", () => {
    test("a.multiply(b) turns by b first, then by a", () => {
        const a = Quaternion.RotationAxis(Vector3.Up(), deg(90));
        const b = Quaternion.RotationAxis(Vector3.Right(), deg(90));
        const v = new Vector3(0, 0, 1);
        close(turn(a.multiply(b), v), turn(a, turn(b, v)));
    });
    test("a bone's model-space rotation is parentWorld * local (matches Babylon matrices)", () => {
        const parent = Quaternion.RotationYawPitchRoll(0.3, -0.2, 0.5);
        const local = Quaternion.RotationYawPitchRoll(-0.4, 0.7, 0.1);
        const m = new Matrix();
        local.toRotationMatrix(m);
        const pm = new Matrix();
        parent.toRotationMatrix(pm);
        // Babylon multiplies row vectors: child world = local matrix * parent matrix
        const world = m.multiply(pm);
        const fromMatrix = Quaternion.FromRotationMatrix(world);
        sameTurn(fromMatrix, parent.multiply(local));
    });
});

describe("turning a bone in model space", () => {
    test("the new local rotation makes the bone's world rotation delta * old world", () => {
        const parent = Quaternion.RotationYawPitchRoll(0.6, 0.2, -0.3);
        const local = Quaternion.RotationYawPitchRoll(0.1, -0.5, 0.4);
        const delta = Quaternion.RotationAxis(new Vector3(1, 2, 3).normalize(), 0.8);
        const next = turnLocal(parent, local, delta);
        sameTurn(parent.multiply(next), delta.multiply(parent.multiply(local)));
    });
    test("with an unturned parent it is just delta * local", () => {
        const local = Quaternion.RotationAxis(Vector3.Forward(), 0.4);
        const delta = Quaternion.RotationAxis(Vector3.Up(), 0.2);
        sameTurn(turnLocal(Quaternion.Identity(), local, delta), delta.multiply(local));
    });
});

describe("shortest turn between two directions", () => {
    test("points one direction along the other", () => {
        const from = new Vector3(1, 0.2, -0.4);
        const to = new Vector3(-0.3, 1, 0.5);
        close(turn(turnBetween(from, to), from.normalizeToNew()), to.normalizeToNew());
    });
    test("same direction is no turn", () => {
        sameTurn(turnBetween(new Vector3(0, 2, 0), new Vector3(0, 5, 0)), Quaternion.Identity());
    });
    test("opposite directions turn half way round", () => {
        for (const from of [new Vector3(1, 0, 0), new Vector3(0, 1, 0), new Vector3(0.3, -0.2, 0.9)]) {
            const q = turnBetween(from, from.scale(-1));
            close(turn(q, from.normalizeToNew()), from.normalizeToNew().scale(-1));
        }
    });
});

describe("two-bone reach (dragging a hand)", () => {
    // A left arm hanging down and slightly bent, like the rest pose: shoulder → elbow → wrist
    const shoulder = new Vector3(1.5, 15, 0);
    const elbow = new Vector3(3.5, 11.5, 0.4);
    const wrist = new Vector3(4.5, 8, -0.2);
    const pole = new Vector3(0, 0, 1);
    const l1 = Vector3.Distance(shoulder, elbow);
    const l2 = Vector3.Distance(elbow, wrist);

    const apply = (r: ReturnType<typeof solveTwoBone>): { joint: Vector3; end: Vector3 } => {
        // turn the upper arm about the shoulder (it carries the forearm), then the forearm about the new elbow
        const joint = shoulder.add(turn(r.upper, elbow.subtract(shoulder)));
        const forearm = turn(r.upper, wrist.subtract(elbow));
        const end = joint.add(turn(r.lower, forearm));
        return { joint, end };
    };

    test("a reachable target is reached and the bones keep their lengths", () => {
        for (const target of [new Vector3(6, 13, 3), new Vector3(1, 12, 5), new Vector3(5, 18, -1), new Vector3(2, 9, 2)]) {
            const r = solveTwoBone(shoulder, elbow, wrist, target, pole);
            expect(r.stretched).toBe(false);
            const got = apply(r);
            close(got.end, target, 1e-3);
            close(got.joint, r.joint, 1e-3);
            close(got.end, r.end, 1e-3);
            expect(Math.abs(Vector3.Distance(shoulder, got.joint) - l1)).toBeLessThan(1e-3);
            expect(Math.abs(Vector3.Distance(got.joint, got.end) - l2)).toBeLessThan(1e-3);
        }
    });
    test("an out-of-reach target stretches the arm toward it", () => {
        const target = new Vector3(20, 20, 0);
        const r = solveTwoBone(shoulder, elbow, wrist, target, pole);
        expect(r.stretched).toBe(true);
        const got = apply(r);
        const dir = target.subtract(shoulder).normalize();
        close(got.end.subtract(shoulder).normalize(), dir, 1e-3);
        expect(Vector3.Distance(shoulder, got.end)).toBeGreaterThan((l1 + l2) * 0.999);
    });
    test("the elbow keeps bending the way it bends now", () => {
        const target = new Vector3(4, 10, 1);
        const r = solveTwoBone(shoulder, elbow, wrist, target, pole);
        const u = target.subtract(shoulder).normalize();
        const side = (p: Vector3): Vector3 => {
            const rel = p.subtract(shoulder);
            return rel.subtract(u.scale(Vector3.Dot(rel, u)));
        };
        expect(Vector3.Dot(side(r.joint), side(elbow))).toBeGreaterThan(0);
    });
    test("a straight arm bends toward the pole", () => {
        const straightWrist = shoulder.add(elbow.subtract(shoulder).scale((l1 + l2) / l1));
        const r = solveTwoBone(shoulder, elbow, straightWrist, shoulder.add(new Vector3(2, -4, 0)), pole);
        expect(r.joint.z - shoulder.z).toBeGreaterThan(0.1);
    });
});

describe("dragging on the plane facing the camera", () => {
    test("the ray meets the plane through the grabbed point", () => {
        const origin = new Vector3(0, 10, -30);
        const viewDir = new Vector3(0, 0, 1);
        const point = new Vector3(2, 12, 0);
        const hit = onViewPlane(origin, new Vector3(0.1, 0.05, 1).normalize(), point, viewDir);
        expect(hit).not.toBeNull();
        expect(Math.abs(hit!.z - point.z)).toBeLessThan(1e-9);
        close(hit!, new Vector3(3, 11.5, 0), 1e-9);
    });
    test("a ray along the plane or behind the camera misses", () => {
        expect(onViewPlane(Vector3.Zero(), new Vector3(1, 0, 0), new Vector3(0, 0, 5), new Vector3(0, 0, 1))).toBeNull();
        expect(onViewPlane(Vector3.Zero(), new Vector3(0, 0, -1), new Vector3(0, 0, 5), new Vector3(0, 0, 1))).toBeNull();
    });
});

describe("free turn from a drag", () => {
    const up = Vector3.Up();
    const right = Vector3.Right();
    test("no drag, no turn", () => {
        sameTurn(trackball(0, 0, up, right), Quaternion.Identity());
    });
    test("left / right turns around the screen's up axis, by the drag length", () => {
        const q = trackball(30, 0, up, right, 0.01);
        expect(Math.abs(angleAround(q, up))).toBeCloseTo(0.3, 6);
        expect(Math.abs(angleAround(q, right))).toBeLessThan(1e-6);
    });
    test("up / down turns around the screen's right axis", () => {
        const q = trackball(0, -20, up, right, 0.01);
        expect(Math.abs(angleAround(q, right))).toBeCloseTo(0.2, 6);
    });
    test("opposite drags turn opposite ways", () => {
        expect(angleAround(trackball(10, 0, up, right), up)).toBeCloseTo(-angleAround(trackball(-10, 0, up, right), up), 9);
    });
});

describe("twist angle around an axis", () => {
    test("reads back the angle and its sign", () => {
        const axis = new Vector3(0.2, 1, -0.3).normalize();
        for (const a of [-2.5, -0.7, 0, 0.4, 1.9]) {
            expect(angleAround(Quaternion.RotationAxis(axis, a), axis)).toBeCloseTo(a, 6);
        }
    });
    test("ignores turns around other axes", () => {
        const q = Quaternion.RotationAxis(Vector3.Right(), 0.5).multiply(Quaternion.RotationAxis(Vector3.Up(), 0.3));
        expect(angleAround(q, Vector3.Up())).toBeCloseTo(0.3, 1);
    });
});

describe("sharing a look between neck, head and eyes", () => {
    const angleOf = (q: Quaternion): number => (2 * Math.acos(Math.min(1, Math.abs(q.w))) * 180) / Math.PI;
    const around = (d: number): Quaternion => Quaternion.RotationAxis(Vector3.Up(), deg(d));

    test("a small look is mostly the eyes", () => {
        const s = shareTurn(around(20));
        expect(angleOf(s.eyes)).toBeCloseTo(12, 5);
        expect(angleOf(s.head)).toBeCloseTo(4.8, 5);
        expect(angleOf(s.neck)).toBeCloseTo(3.2, 5);
        expect(angleOf(s.eyes)).toBeGreaterThan(angleOf(s.head));
    });
    test("eyes stop at 20°, the head and neck take the rest", () => {
        const s = shareTurn(around(60));
        expect(angleOf(s.eyes)).toBeCloseTo(20, 5);
        expect(angleOf(s.head)).toBeCloseTo(24, 5);
        expect(angleOf(s.neck)).toBeCloseTo(16, 5);
    });
    test("together they make the whole turn, capped at 80°", () => {
        const full = Quaternion.RotationAxis(new Vector3(0.3, 1, 0.2).normalize(), deg(50));
        const s = shareTurn(full);
        sameTurn(s.eyes.multiply(s.head).multiply(s.neck), full);
        const big = shareTurn(around(150));
        expect(angleOf(big.eyes.multiply(big.head).multiply(big.neck))).toBeCloseTo(80, 4);
    });

    // a neck bent forward, a head turned, eyes straight: the chain must end up facing where it was told
    const parent = Quaternion.RotationAxis(Vector3.Right(), deg(10));
    const neck = Quaternion.RotationAxis(Vector3.Right(), deg(15));
    const head = Quaternion.RotationAxis(Vector3.Up(), deg(-20));
    const eyes = Quaternion.Identity();
    const forward = new Vector3(0, 0, -1);

    test("turning the chain turns its end by all the shares, in the body's frame", () => {
        const full = Quaternion.RotationAxis(new Vector3(0.2, 1, 0).normalize(), deg(40));
        const s = shareTurn(full);
        const [n, h, e] = turnChain(parent, [neck, head, eyes], [s.neck, s.head, s.eyes]);
        const before = parent.multiply(neck).multiply(head).multiply(eyes);
        const after = parent.multiply(n!).multiply(h!).multiply(e!);
        sameTurn(after, full.multiply(before));
        // the neck alone turned by its share only
        sameTurn(parent.multiply(n!), s.neck.multiply(parent.multiply(neck)));
        close(turn(after, forward), turn(full, turn(before, forward)), 1e-6);
    });
    test("a missing bone passes its share on", () => {
        const full = around(30);
        const s = shareTurn(full);
        const [n, h, e] = turnChain(parent, [null, head, null], [s.neck, s.head, s.eyes]);
        expect(n).toBeNull();
        expect(e).toBeNull();
        sameTurn(parent.multiply(h!), full.multiply(parent.multiply(head)));
    });
});
