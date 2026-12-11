// The hand that says hello when she walks up to greet you, made from her own skeleton (no published motion fits her):
// the upper arm down by her side, the forearm up, her right hand beside her face with the palm to you and the fingers
// up. The arm gets there by two-bone IK (conduct.ts), then the forearm turns and the wrist bends back a little until
// the palm faces you. All of it is worked out once, in her rest space (she faces -Z, her right arm is on -X).
import { Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";

import { type Arm, reach } from "./conduct";

const DEG = Math.PI / 180;
/** Her right wrist beside her right shoulder, at its height, a little in front (shares of her arm's length) */
export const HELLO_AT = { inward: -0.12, up: 0, forward: 0.16 };
/** …the elbow under it, a little back: the forearm stands up, so the fingers do too */
export const HELLO_POLE = new Vector3(0.3, -1, 0.6).normalize();
/** The most her wrist bends back to bring the palm round to you */
const MAX_EXTEND = 35 * DEG;
const TOWARD_YOU = new Vector3(0, 0, -1);

export interface HelloHand {
    arm: Quaternion;
    elbow: Quaternion;
    /** The forearm's turn (for its twist bone, or the wrist when there is none) */
    twist: Quaternion;
    /** The wrist bent back */
    wrist: Quaternion;
    /** Her palm's side at rest (the axis the hand waves around), or null when she has no fingers to tell it by */
    palm: Vector3 | null;
}

/** Where her right hand's fingers start, at rest: enough to tell which way her palm faces */
export interface HandRest {
    wrist: Vector3;
    index: Vector3;
    little: Vector3;
    /** The middle finger's first joint (the way her fingers point); the index finger's will do */
    middle: Vector3 | null;
}

export function helloHand(arm: Arm, hand: HandRest | null): HelloHand {
    const L = arm.a + arm.b;
    const target = arm.S.add(new Vector3(HELLO_AT.inward * L, HELLO_AT.up * L, -HELLO_AT.forward * L));
    const solved = reach(arm, target, HELLO_POLE);
    const none = { ...solved, twist: Quaternion.Identity(), wrist: Quaternion.Identity(), palm: null };
    if (!hand) return none;
    // the palm's side at rest: for a right hand, −(fingers × index→little); palm down when her arms hang in an A
    const across = hand.little.subtract(hand.index);
    const palm0 = Vector3.Cross(arm.f0, across).scale(-1);
    if (palm0.lengthSquared() < 1e-10) return none;
    palm0.normalize();
    const fore = solved.arm.multiply(solved.elbow);
    const f1 = arm.f0.rotateByQuaternionToRef(fore, new Vector3()).normalize();
    // turn the forearm until the palm is as near facing you as turning it can bring it
    const palm1 = palm0.rotateByQuaternionToRef(fore, new Vector3());
    const want = TOWARD_YOU.subtract(f1.scale(Vector3.Dot(TOWARD_YOU, f1)));
    let turn = 0;
    if (want.lengthSquared() > 1e-8) {
        want.normalize();
        // the signed angle from where the palm is to where we want it, around the forearm
        turn = Math.atan2(Vector3.Dot(Vector3.Cross(palm1, want), f1), Vector3.Dot(palm1, want));
    }
    const twist = Quaternion.RotationAxis(arm.f0, turn);
    // then bend the wrist back (fingers away from the palm) until the palm faces you square on
    let fingers0 = (hand.middle ?? hand.index).subtract(hand.wrist);
    if (fingers0.lengthSquared() < 1e-6) fingers0 = arm.f0.clone();
    const fingers = fingers0.subtract(palm0.scale(Vector3.Dot(fingers0, palm0)));
    let wrist = Quaternion.Identity();
    if (fingers.lengthSquared() > 1e-10) {
        fingers.normalize();
        const held = fore.multiply(twist);
        const palmW = palm0.rotateByQuaternionToRef(held, new Vector3());
        const fingersW = fingers.rotateByQuaternionToRef(held, new Vector3());
        const bend = Math.min(MAX_EXTEND, Math.max(0, Math.atan2(Vector3.Dot(fingersW, TOWARD_YOU), Vector3.Dot(palmW, TOWARD_YOU))));
        // turning around palm × fingers takes the palm toward where the fingers were: the fingers go back
        wrist = Quaternion.RotationAxis(Vector3.Cross(palm0, fingers).normalize(), bend);
    }
    return { arm: solved.arm, elbow: solved.elbow, twist, wrist, palm: palm0 };
}
