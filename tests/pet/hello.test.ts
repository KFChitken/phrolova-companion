// The hand she says hello with when she walks up to greet you (renderer hello.ts), and her hands behind her back as
// she walks up and back (behindBack.ts), on her own skeleton's rest positions. The first hello held the hand at her
// chest with the forearm pointing at you, so you saw the back of her hand and her fingernails, and it never found her
// fingers at all (her model counts finger joints 右人指１).
import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { IMmdRuntimeBone } from "babylon-mmd/esm/Runtime/IMmdRuntimeBone";
import { describe, expect, it } from "vitest";

import { behindBack } from "../../src/renderer/src/behindBack";
import { findArm } from "../../src/renderer/src/conduct";
import { helloHand } from "../../src/renderer/src/hello";

type P = [number, number, number];
/** Her right arm and hand at rest (弗洛洛, LUNA conversion; the same skeleton as the official model) */
const HER: Record<string, P> = {
    右腕: [-1.321, 17.113, 0.789],
    右ひじ: [-3.637, 15.562, 0.738],
    右手首: [-5.969, 13.977, 0.72],
    右人指１: [-6.648, 13.645, 0.476],
    右中指１: [-6.652, 13.646, 0.673],
    右小指１: [-6.539, 13.581, 1.007],
    左腕: [1.321, 17.113, 0.789],
    左ひじ: [3.637, 15.562, 0.738],
    左手首: [5.969, 13.977, 0.72],
    左人指１: [6.648, 13.645, 0.476],
    左中指１: [6.652, 13.646, 0.673],
    左小指１: [6.539, 13.581, 1.007]
};
/** Where her legs start (足): the top of her bottom */
const HIPS_Y = 11.8;
const HEAD_X = 0.9;

function bones(at: Record<string, P>): IMmdRuntimeBone[] {
    return Object.entries(at).map(([name, p]) => ({ name, linkedBone: { getAbsoluteInverseBindMatrix: () => Matrix.Translation(-p[0], -p[1], -p[2]) } }) as unknown as IMmdRuntimeBone);
}
const v = (p: P): Vector3 => new Vector3(...p);
const turned = (u: Vector3, q: Quaternion): Vector3 => u.rotateByQuaternionToRef(q, new Vector3());

function held(at: Record<string, P>) {
    const arm = findArm(bones(at), "右")!;
    const pose = helloHand(arm, { wrist: v(at.右手首!), index: v(at.右人指１!), little: v(at.右小指１!), middle: v(at.右中指１!) });
    // her arm's bones turn in her rest frame, each after its parent's: upper arm, forearm, its twist, the wrist
    const fore = pose.arm.multiply(pose.elbow);
    const hand = fore.multiply(pose.twist).multiply(pose.wrist);
    const elbowAt = arm.S.add(turned(arm.x0, pose.arm).scale(arm.a));
    const forearm = turned(arm.f0, fore);
    const wristAt = elbowAt.add(forearm.scale(arm.b));
    const fingers0 = v(at.右中指１!).subtract(v(at.右手首!));
    return { arm, pose, palm: turned(pose.palm!, hand).normalize(), fingers: turned(fingers0, hand).normalize(), forearm, wristAt };
}

describe("her hello hand", () => {
    it("shows you her palm, square on", () => {
        const h = held(HER);
        expect(h.pose.palm).not.toBeNull();
        expect(-h.palm.z).toBeGreaterThan(0.95);
    });

    it("holds the forearm up and the fingers up, leaning neither in nor out much", () => {
        const h = held(HER);
        expect(h.forearm.y).toBeGreaterThan(0.85);
        expect(h.fingers.y).toBeGreaterThan(0.9);
        expect(Math.abs(h.fingers.x)).toBeLessThan(0.3);
    });

    it("keeps the hand beside her face, not in front of it, and out in front of her shoulder", () => {
        const h = held(HER);
        expect(h.wristAt.x).toBeLessThan(-HEAD_X - 0.3);
        expect(h.wristAt.x).toBeLessThan(h.arm.S.x);
        expect(h.wristAt.y).toBeGreaterThan(h.arm.S.y - 0.5);
        expect(h.wristAt.z).toBeLessThan(h.arm.S.z - 0.5);
    });

    it("bends the wrist back only a little, and never forward", () => {
        const h = held(HER);
        const angle = 2 * Math.acos(Math.min(1, Math.abs(h.pose.wrist.w)));
        expect(angle).toBeLessThan((35 * Math.PI) / 180 + 1e-6);
    });

    it("still raises the arm when the model has no fingers to tell the palm by", () => {
        const arm = findArm(bones(HER), "右")!;
        const pose = helloHand(arm, null);
        expect(pose.palm).toBeNull();
        expect(pose.twist.equalsWithEpsilon(Quaternion.Identity())).toBe(true);
        expect(turned(arm.f0, pose.arm.multiply(pose.elbow)).y).toBeGreaterThan(0.85);
    });

    it("finds the palm the same way on a hand laid flat the other way round (the test model's)", () => {
        // fingers spread in the arm's plane: index above, little below
        const c = Math.cos((35 * Math.PI) / 180);
        const s = Math.sin((35 * Math.PI) / 180);
        const sh: P = [-1.5, 14, 0];
        const el: P = [sh[0] - 4 * c, sh[1] - 4 * s, 0];
        const wr: P = [el[0] - 4 * c, el[1] - 4 * s, 0];
        const off = (o: number): P => [wr[0] + s * o * 0.6, wr[1] - c * o * 0.6, 0];
        const h = held({ 右腕: sh, 右ひじ: el, 右手首: wr, 右人指１: off(-0.25), 右中指１: off(0), 右小指１: off(0.5) });
        expect(-h.palm.z).toBeGreaterThan(0.95);
        expect(h.forearm.y).toBeGreaterThan(0.85);
    });
});

describe("her hands behind her back", () => {
    const pose = (side: "左" | "右") => {
        const arm = findArm(bones(HER), side)!;
        const h = { wrist: v(HER[side + "手首"]!), index: v(HER[side + "人指１"]!), little: v(HER[side + "小指１"]!), middle: v(HER[side + "中指１"]!) };
        const p = behindBack(arm, h);
        const fore = p.arm.multiply(p.elbow);
        const hand = fore.multiply(p.twist).multiply(p.wrist);
        const elbowAt = arm.S.add(turned(arm.x0, p.arm).scale(arm.a));
        const wristAt = elbowAt.add(turned(arm.f0, fore).scale(arm.b));
        const across = h.little.subtract(h.index);
        const palm0 = Vector3.Cross(arm.f0, across).scale(side === "左" ? 1 : -1).normalize();
        const fingers0 = h.middle.subtract(h.wrist);
        return { arm, elbowAt, wristAt, palm: turned(palm0, hand).normalize(), fingers: turned(fingers0.subtract(palm0.scale(Vector3.Dot(fingers0, palm0))).normalize(), hand) };
    };

    it("rests both hands behind her bottom (Breeze: not up at her waist), well behind her, near the middle", () => {
        for (const side of ["左", "右"] as const) {
            const p = pose(side);
            expect(p.wristAt.z).toBeGreaterThan(p.arm.S.z + 1.2);
            expect(p.wristAt.y).toBeGreaterThan(HIPS_Y);
            expect(p.wristAt.y).toBeLessThan(HIPS_Y + 0.8);
            expect(Math.abs(p.wristAt.x)).toBeLessThan(0.5);
        }
    });

    it("turns the palms out and lays the fingers along her back, not into it", () => {
        for (const side of ["左", "右"] as const) {
            const p = pose(side);
            expect(p.palm.z).toBeGreaterThan(0.9);
            expect(p.fingers.z).toBeGreaterThan(-0.05);
        }
    });

    it("lets the arms down nearly straight, the elbows back and only a little out, mirrored, the left hand over the right", () => {
        const r = pose("右");
        const l = pose("左");
        for (const p of [r, l]) {
            const upper = p.elbowAt.subtract(p.arm.S).normalize();
            const fore = p.wristAt.subtract(p.elbowAt).normalize();
            const bend = (Math.acos(Vector3.Dot(upper, fore)) * 180) / Math.PI;
            expect(bend).toBeGreaterThan(25);
            expect(bend).toBeLessThan(60);
            // the upper arm hangs near her side: back from straight down no more than about 20°
            const upperBack = (Math.atan2(p.elbowAt.z - p.arm.S.z, p.arm.S.y - p.elbowAt.y) * 180) / Math.PI;
            expect(upperBack).toBeGreaterThan(5);
            expect(upperBack).toBeLessThan(22);
            expect(Math.abs(p.elbowAt.x)).toBeGreaterThan(Math.abs(p.arm.S.x));
            expect(Math.abs(p.elbowAt.x) - Math.abs(p.arm.S.x)).toBeLessThan(0.6);
        }
        expect(Math.abs(r.elbowAt.x + l.elbowAt.x)).toBeLessThan(0.05);
        expect(l.wristAt.z).toBeGreaterThan(r.wristAt.z);
    });
});
