// Her hands held behind her back, made from her own skeleton (the same two-bone IK as the hello hand, conduct.ts): the
// arms let down nearly straight and the hands resting behind her bottom, the backs of her hands against her and the
// palms out. (The first one had the wrists at the small of her back and the elbows out: Breeze found it stiff.)
// For walking up to you and back (approach.ts), and for any walk that wants it: call behindBack once per arm, keep
// the result, and blend it in on top of the walk with the pose layer (PoseContext.set on each bone, by one weight).
// The twist bone between shoulder and elbow (腕捩) should be set straight too: the IK counts on it.
import { Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";

import { type Arm, reach } from "./conduct";
import type { HandRest } from "./hello";

/**
 * Where her wrist goes, in shares of her arm's length from the shoulder: in toward the middle of her back, down to
 * the top of her bottom (the elbow bends about 40°), and back behind her past her skirt. The left hand a little
 * further back, so it rests over the right. On her model: wrists at y 12.2 (hips 11.8), 2.2 behind her middle.
 */
export const BEHIND_AT = { inward: 0.18, down: 0.88, back: 0.25 };
const LEFT_OVER = 0.02;
/**
 * …the elbow out to the side more than back, so the upper arm hangs near her side (on her: 19° back, 10° out) and the
 * forearm does the reaching: her shoulders aren't drawn back (Breeze: the shoulders went back too far)
 */
const POLE_OUT = 1;
const POLE_DOWN = -0.1;
const POLE_BACK = 0.2;
const AWAY = new Vector3(0, 0, 1);
const DEG = Math.PI / 180;

export interface BehindBack {
    arm: Quaternion;
    elbow: Quaternion;
    /** The forearm's turn (for its twist bone, or the wrist when there is none) */
    twist: Quaternion;
    /** The wrist bent so her fingers lie along her back instead of pointing into it */
    wrist: Quaternion;
}

/** The most the wrist bends toward the palm to lay the fingers along her back */
const MAX_FLEX = 45 * DEG;

/** One arm's pose; `hand` (that side's finger bones at rest) turns the palm out, without it the forearm stays as it is */
export function behindBack(arm: Arm, hand: HandRest | null): BehindBack {
    const L = arm.a + arm.b;
    // arm.side: +1 her left (on +X), -1 her right; inward is toward the middle of her back
    const back = BEHIND_AT.back + (arm.side > 0 ? LEFT_OVER : 0);
    const target = arm.S.add(new Vector3(-arm.side * BEHIND_AT.inward * L, -BEHIND_AT.down * L, back * L));
    const solved = reach(arm, target, new Vector3(arm.side * POLE_OUT, POLE_DOWN, POLE_BACK).normalize());
    let twist = Quaternion.Identity();
    let wrist = Quaternion.Identity();
    if (hand) {
        // the palm's side at rest: −(fingers × index→little) for a right hand, the other way round for a left
        const palm0 = Vector3.Cross(arm.f0, hand.little.subtract(hand.index)).scale(arm.side > 0 ? 1 : -1);
        if (palm0.lengthSquared() > 1e-10) {
            palm0.normalize();
            const fore = solved.arm.multiply(solved.elbow);
            const f1 = arm.f0.rotateByQuaternionToRef(fore, new Vector3()).normalize();
            const palm1 = palm0.rotateByQuaternionToRef(fore, new Vector3());
            const want = AWAY.subtract(f1.scale(Vector3.Dot(AWAY, f1)));
            if (want.lengthSquared() > 1e-8) {
                want.normalize();
                twist = Quaternion.RotationAxis(arm.f0, Math.atan2(Vector3.Dot(Vector3.Cross(palm1, want), f1), Vector3.Dot(palm1, want)));
            }
            // the fingers: bend toward the palm until they run along her back (no nearer to her than the wrist)
            let fingers0 = (hand.middle ?? hand.index).subtract(hand.wrist);
            if (fingers0.lengthSquared() < 1e-6) fingers0 = arm.f0.clone();
            const fingers = fingers0.subtract(palm0.scale(Vector3.Dot(fingers0, palm0)));
            if (fingers.lengthSquared() > 1e-10) {
                fingers.normalize();
                const held = fore.multiply(twist);
                const fW = fingers.rotateByQuaternionToRef(held, new Vector3());
                const pW = palm0.rotateByQuaternionToRef(held, new Vector3());
                const flex = Math.min(MAX_FLEX, Math.max(0, Math.atan2(-fW.z, pW.z)));
                // turning around fingers × palm takes the fingers toward the palm
                wrist = Quaternion.RotationAxis(Vector3.Cross(fingers, palm0).normalize(), flex);
            }
        }
    }
    return { arm: solved.arm, elbow: solved.elbow, twist, wrist };
}
