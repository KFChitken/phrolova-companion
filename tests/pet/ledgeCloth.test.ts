// Her clothes as they are drawn while she sits on a window's edge (renderer ledgeCloth.ts), on a small made-up
// skeleton: a strap of four links hanging from her waist, and a lock of hair that is none of its business. The physics
// is played by the test: every frame it writes where each link is, then the layer has its say (afterPhysics).
import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { Scene } from "@babylonjs/core/scene";
import type { MmdModel } from "babylon-mmd/esm/Runtime/mmdModel";
import { describe, expect, it } from "vitest";

import { attachLedgeCloth, type LedgeCloth } from "../../src/renderer/src/ledgeCloth";
import { REST_AFTER_SEC, REST_IN_SEC, REST_OUT_SEC, SHOW_TO, TUCK_SEC, TUCK_TO } from "../../src/shared/ledgeCloth";

/** Her scale, and where the window's line is in her model's own space */
const SCALE = 2;
const LINE = 3;
/** One frame (the layer reads the scene's constant step) */
const DT = 0.016;

interface FakeBone {
    name: string;
    parentBone: FakeBone | null;
    rigidBodyIndices: number[];
    worldMatrix: Float32Array;
    getWorldMatrixToRef(m: Matrix): Matrix;
}
function bone(name: string, parentBone: FakeBone | null, bodies: number[]): FakeBone {
    const worldMatrix = new Float32Array(16);
    Matrix.Identity().copyToArray(worldMatrix);
    return { name, parentBone, rigidBodyIndices: bodies, worldMatrix, getWorldMatrixToRef: (m) => Matrix.FromArrayToRef(worldMatrix, 0, m) };
}

/** `[x, y above the line, z behind the face]` in her scale units, written as the physics would */
type At = readonly [number, number, number];
function put(b: FakeBone, [x, y, z]: At, turn = Quaternion.Identity()): void {
    Matrix.Compose(Vector3.One(), turn, new Vector3(x * SCALE, LINE + y * SCALE, z * SCALE)).copyToArray(b.worldMatrix);
}
/** Where a bone is drawn, in the same units */
const drawn = (b: FakeBone): [number, number, number] => [b.worldMatrix[12]! / SCALE, (b.worldMatrix[13]! - LINE) / SCALE, b.worldMatrix[14]! / SCALE];

function her() {
    const centre = bone("センター", null, []);
    // (her waist has a body of its own that follows the bone: it is not simulated, it is what the strap hangs from)
    const waist = bone("上半身", centre, [4]);
    const strap: FakeBone[] = [];
    for (let i = 0; i < 4; i++) strap.push(bone(`Belt_A_${i}_1`, strap[i - 1] ?? waist, [i]));
    const neck = bone("首", waist, []);
    const head = bone("頭", neck, []);
    const hair = bone("Hair_0", head, [5]);
    const modes = [1, 1, 1, 1, 0, 1];
    const calls = { init: 0, after: 0 };
    const model = {
        runtimeBones: [centre, waist, ...strap, neck, head, hair],
        rigidBodyStates: new Uint8Array(modes.length).fill(1),
        initializePhysics: () => void calls.init++,
        afterPhysics: () => void calls.after++
    };
    const scene = { useConstantAnimationDeltaTime: true, getEngine: () => ({ getDeltaTime: () => 16 }) };
    put(waist, [0, 1, 0]);
    const cloth: LedgeCloth = attachLedgeCloth(model as unknown as MmdModel, scene as unknown as Scene, modes, SCALE);
    /** One frame: the physics puts the links where `links` says, then the layer */
    const frame = (links: readonly At[]): void => {
        links.forEach((p, i) => put(strap[i]!, p));
        model.afterPhysics();
    };
    return { model, cloth, waist, strap, hair, calls, frame };
}

/** A strap that came down over the front, its lower half pulled behind the window's face */
const THREADED: At[] = [
    [1, 0.5, -0.4],
    [1, -0.8, -0.4],
    [1, -1.8, 0.6],
    [1, -2.8, 0.7]
];
/** A strap that went over the edge behind the window, its end held in front */
const BEHIND: At[] = [
    [1, 0.3, 0.2],
    [1, -0.7, 0.6],
    [1, -1.7, 0.2],
    [1, -2.7, -0.5]
];
const frames = (sec: number): number => Math.ceil(sec / DT);
/** (bones' matrices are float32) */
const isAt = (b: FakeBone, want: At | undefined): void => drawn(b).forEach((got, i) => expect(got).toBeCloseTo(want![i]!, 5));

describe("her clothes as they are drawn while she sits on a window's edge", () => {
    it("looks after what hangs from her hips and waist only", () => {
        const h = her();
        expect(h.cloth.bones).toBe(4);
        // her hair is where the physics has it, whatever it does
        put(h.hair, [0, -3, 2]);
        h.cloth.sitting(true, LINE);
        for (let i = 0; i < frames(4); i++) h.frame(THREADED);
        isAt(h.hair, [0, -3, 2]);
    });

    it("leaves everything alone while she is not on a window", () => {
        const h = her();
        for (let i = 0; i < 30; i++) h.frame(THREADED);
        h.strap.forEach((b, i) => isAt(b, THREADED[i]));
        expect(h.calls.after).toBe(30);
        expect(h.cloth.tucked).toBe(0);
    });

    it("draws a strap that came down in front of the window in front of it all the way down", () => {
        const h = her();
        h.cloth.sitting(false, LINE);
        // it gets there within TUCK_SEC, a little further every frame
        let last = 0.6;
        for (let i = 0; i < frames(TUCK_SEC); i++) {
            h.frame(THREADED);
            const z = drawn(h.strap[2]!)[2];
            expect(z).toBeLessThan(last);
            last = z;
        }
        h.frame(THREADED);
        const got = h.strap.map(drawn);
        // the links that are in front already are where they are
        isAt(h.strap[0]!, THREADED[0]);
        isAt(h.strap[1]!, THREADED[1]);
        // the two behind the face: brought in front of it, nothing else about them changed
        for (const i of [2, 3]) {
            expect(got[i]![0]).toBeCloseTo(THREADED[i]![0], 5);
            expect(got[i]![1]).toBeCloseTo(THREADED[i]![1], 5);
            expect(got[i]![2]).toBeCloseTo(-SHOW_TO, 5);
        }
        expect(h.cloth.tucked).toBe(2);
    });

    it("draws a strap that went over the edge behind the window behind it all the way down: no loose end under the window's top", () => {
        const h = her();
        h.cloth.sitting(false, LINE);
        for (let i = 0; i < frames(TUCK_SEC) + 1; i++) h.frame(BEHIND);
        const got = h.strap.map(drawn);
        isAt(h.strap[0]!, BEHIND[0]);
        // (far enough behind already)
        isAt(h.strap[1]!, BEHIND[1]);
        expect(got[2]![2]).toBeCloseTo(TUCK_TO, 5);
        expect(got[3]![2]).toBeCloseTo(TUCK_TO, 5);
        expect(got[3]![1]).toBeCloseTo(BEHIND[3]![1], 5);
        expect(h.cloth.tucked).toBe(2);
    });

    it("measures from the window's line, wherever that is in her model's space", () => {
        const h = her();
        // her model lowered by 4 of her units (picked up, her legs hanging): the line is that much higher in her space
        const up = 4;
        h.cloth.sitting(false, LINE + up * SCALE);
        const lifted = THREADED.map(([x, y, z]): At => [x, y + up, z]);
        for (let i = 0; i < frames(TUCK_SEC) + 1; i++) h.frame(lifted);
        expect(drawn(h.strap[2]!)[2]).toBeCloseTo(-SHOW_TO, 5);
        isAt(h.strap[1]!, lifted[1]);
    });

    it("once she sits still, what rocks to and fro is drawn at rest; anything moves and it is the physics' again", () => {
        const h = her();
        const swing = (t: number): At[] => [0, 1, 2, 3].map((i): At => [1 + 0.1 * (i + 1) * Math.sin(2 * Math.PI * 2.5 * t), 0.5 - i, -1]);
        let t = 0;
        h.cloth.sitting(true, LINE);
        // not yet: she has only just sat still
        for (; t < REST_AFTER_SEC - 0.1; t += DT) h.frame(swing(t));
        expect(h.cloth.rest).toBe(0);
        expect(drawn(h.strap[3]!)[0]).toBeCloseTo(swing(t - DT)[3]![0], 5);
        for (; t < REST_AFTER_SEC + REST_IN_SEC + 3; t += DT) h.frame(swing(t));
        expect(h.cloth.rest).toBe(1);
        const worst = [0, 0, 0, 0];
        for (const end = t + 1; t < end; t += DT) {
            h.frame(swing(t));
            h.strap.forEach((b, i) => (worst[i] = Math.max(worst[i]!, Math.abs(drawn(b)[0] - 1))));
        }
        // each link swings 0.1 .. 0.4 either way in the physics; drawn, a twentieth of that at most
        worst.forEach((w, i) => expect(w).toBeLessThan(0.05 * 0.1 * (i + 1)));
        // the window moves (she is not sitting still): back to the physics within REST_OUT_SEC, without a jump
        h.cloth.sitting(false, LINE);
        h.frame(swing(t));
        expect(h.cloth.rest).toBeGreaterThan(0.8);
        t += DT;
        for (const end = t + REST_OUT_SEC + DT; t < end; t += DT) h.frame(swing(t));
        expect(h.cloth.rest).toBe(0);
        h.strap.forEach((b, i) => expect(drawn(b)[0]).toBeCloseTo(swing(t - DT)[i]![0], 5));
    });

    it("at rest her clothes still go with the part of her they hang from, at once", () => {
        const h = her();
        const hang: At[] = [0, 1, 2, 3].map((i): At => [1, 0.5 - i, -1]);
        h.cloth.sitting(true, LINE);
        for (let t = 0; t < REST_AFTER_SEC + REST_IN_SEC + 1; t += DT) h.frame(hang);
        expect(h.cloth.rest).toBe(1);
        // she breathes in: her waist and all that hangs from it are 0.2 higher from one frame to the next
        put(h.waist, [0, 1.2, 0]);
        h.frame(hang.map(([x, y, z]): At => [x, y + 0.2, z]));
        h.strap.forEach((b, i) => expect(drawn(b)[1]).toBeCloseTo(hang[i]![1] + 0.2, 5));
    });

    it("lets go of everything when she is off the window, when it is switched off, and when the physics starts over", () => {
        const h = her();
        h.cloth.sitting(true, LINE);
        for (let t = 0; t < REST_AFTER_SEC + REST_IN_SEC + 1; t += DT) h.frame(THREADED);
        expect(h.cloth.rest).toBe(1);
        expect(h.cloth.tucked).toBe(2);
        // the physics is started over (she was moved somewhere else): nothing of the old average is left
        h.model.initializePhysics();
        expect(h.calls.init).toBe(1);
        expect(h.cloth.rest).toBe(0);
        h.frame(THREADED);
        expect(h.cloth.rest).toBe(0);
        expect(drawn(h.strap[2]!)[2]).toBeGreaterThan(0.4);
        // switched off (the debug hook): where the physics has them
        for (let i = 0; i < 20; i++) h.frame(THREADED);
        expect(h.cloth.tucked).toBe(2);
        h.cloth.enabled = false;
        h.frame(THREADED);
        h.strap.forEach((b, i) => isAt(b, THREADED[i]));
        expect(h.cloth.tucked).toBe(0);
        h.cloth.enabled = true;
        for (let i = 0; i < 20; i++) h.frame(THREADED);
        expect(h.cloth.tucked).toBe(2);
        // off the window
        h.cloth.off();
        h.frame(THREADED);
        h.strap.forEach((b, i) => isAt(b, THREADED[i]));
        expect(h.cloth.tucked).toBe(0);
        expect(h.cloth.rest).toBe(0);
    });

    it("leaves a link alone while its body follows its bone (physics switched off for it by a motion)", () => {
        const h = her();
        h.model.rigidBodyStates[2] = 0;
        h.cloth.sitting(false, LINE);
        for (let i = 0; i < frames(TUCK_SEC) + 1; i++) h.frame(THREADED);
        isAt(h.strap[2]!, THREADED[2]);
    });

    it("keeps a link's turn while it moves it", () => {
        const h = her();
        const turn = Quaternion.FromEulerAngles(0.3, -0.2, 0.5);
        h.cloth.sitting(false, LINE);
        for (let i = 0; i < frames(TUCK_SEC) + 1; i++) {
            THREADED.forEach((p, k) => put(h.strap[k]!, p, turn));
            h.model.afterPhysics();
        }
        const m = Matrix.FromArray(h.strap[3]!.worldMatrix);
        const got = new Quaternion();
        m.decompose(undefined, got, undefined);
        expect(Math.abs(Quaternion.Dot(got, turn))).toBeGreaterThan(0.99999);
        expect(drawn(h.strap[3]!)[2]).toBeCloseTo(-SHOW_TO, 5);
    });
});
