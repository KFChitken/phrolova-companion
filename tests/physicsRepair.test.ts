import assert from "node:assert/strict";
import { test } from "node:test";

import { describeRepair, MAX_BODY_MASS, repairPhysics, type RepairBody, type RepairBone, type RepairJoint } from "../src/shared/physicsRepair.ts";

/**
 * A head with a twin tail: 頭 (body that follows it) → tail1 → tail2 → tail3 (simulated), each joined to the one
 * above. Options break it the ways the broken models in the wild are broken.
 */
function twinTail(opts: { masses?: number[]; missing?: "A" | "B" | "tail"; noHeadBody?: boolean } = {}) {
    const bones: RepairBone[] = [
        { parentBoneIndex: -1 }, // 0 センター
        { parentBoneIndex: 0 }, // 1 頭
        { parentBoneIndex: 1 }, // 2 tail1
        { parentBoneIndex: 2 }, // 3 tail2
        { parentBoneIndex: 3 } // 4 tail3
    ];
    const masses = opts.masses ?? [1, 0.8, 0.6];
    const bodies: RepairBody[] = [
        { name: "頭", boneIndex: 1, physicsMode: opts.noHeadBody ? 1 : 0, mass: 1 },
        { name: "tail1", boneIndex: 2, physicsMode: 1, mass: masses[0]! },
        { name: "tail2", boneIndex: 3, physicsMode: 1, mass: masses[1]! },
        { name: "tail3", boneIndex: 4, physicsMode: 2, mass: masses[2]! }
    ];
    const joints: RepairJoint[] = [
        // the joint that holds the tail to the head; the broken models lose one of its two bodies
        opts.missing === "A"
            ? { name: "tail1", rigidbodyIndexA: -1, rigidbodyIndexB: 1 }
            : opts.missing === "B"
              ? { name: "tail1", rigidbodyIndexA: 1, rigidbodyIndexB: 99 }
              : opts.missing === "tail"
                ? { name: "tail1", rigidbodyIndexA: 0, rigidbodyIndexB: -1 }
                : { name: "tail1", rigidbodyIndexA: 0, rigidbodyIndexB: 1 },
        { name: "tail2", rigidbodyIndexA: 1, rigidbodyIndexB: 2 },
        { name: "tail3", rigidbodyIndexA: 2, rigidbodyIndexB: 3 }
    ];
    return { bones, rigidBodies: bodies, joints };
}

test("a model with sound physics is left exactly as it was", () => {
    const model = twinTail();
    const before = structuredClone(model);
    const r = repairPhysics(model);
    assert.deepEqual(r, { masses: 0, rejoined: [], pinned: [] });
    assert.deepEqual(model, before);
    assert.equal(describeRepair(r), "");
});

test("absurd masses (each link 4x the next, 1e21 at the root) are brought down; normal ones are kept", () => {
    const model = twinTail({ masses: [7.6e21, 1.9e21, 0.8] });
    const r = repairPhysics(model);
    assert.equal(r.masses, 2);
    assert.deepEqual(
        model.rigidBodies.map((b) => b.mass),
        [1, MAX_BODY_MASS, MAX_BODY_MASS, 0.8]
    );
    assert.match(describeRepair(r), /2 个太重的物理块/);
});

test("a mass that is not a number becomes 1; a heavy body that follows its bone is not touched", () => {
    const model = twinTail({ masses: [Number.NaN, Number.POSITIVE_INFINITY, 1] });
    (model.rigidBodies[0] as { mass: number }).mass = 1e30; // follows 頭: the engine treats it as fixed anyway
    const r = repairPhysics(model);
    assert.equal(r.masses, 2);
    assert.deepEqual(
        model.rigidBodies.map((b) => b.mass),
        [1e30, 1, 1, 1]
    );
});

test("masses up to the limit (5e4 seen on a model that works) are kept", () => {
    const model = twinTail({ masses: [5.2e4, 1e5, 3] });
    assert.equal(repairPhysics(model).masses, 0);
    assert.equal(model.rigidBodies[1]!.mass, 5.2e4);
});

for (const side of ["A", "B"] as const) {
    test(`a joint that lost its body ${side} is tied back to the body that follows the head`, () => {
        const model = twinTail({ missing: side });
        const r = repairPhysics(model);
        assert.deepEqual(r.rejoined, ["tail1"]);
        assert.deepEqual(r.pinned, []);
        const j = model.joints[0]!;
        assert.deepEqual([j.rigidbodyIndexA, j.rigidbodyIndexB].sort(), [0, 1]);
        // the tail itself still swings
        assert.deepEqual(
            model.rigidBodies.map((b) => b.physicsMode),
            [0, 1, 1, 2]
        );
        assert.match(describeRepair(r), /1 个断开的关节/);
    });
}

test("the replacement can come from an ancestor bone when the chain's own bone has no body", () => {
    const model = twinTail({ missing: "A" });
    // the head body moves to センター, two bones above tail1
    model.rigidBodies[0] = { ...model.rigidBodies[0]!, boneIndex: 0 };
    const r = repairPhysics(model);
    assert.deepEqual(r.rejoined, ["tail1"]);
    assert.equal(model.joints[0]!.rigidbodyIndexA, 0);
});

test("a joint missing a body is left alone when the chain is still held some other way", () => {
    const model = twinTail();
    // an extra cross joint (tail3 ↔ nothing) as on 57 joints of one Phrolova model that works fine
    const joints = [...model.joints, { name: "cross", rigidbodyIndexA: 3, rigidbodyIndexB: -1 }];
    const r = repairPhysics({ ...model, joints });
    assert.deepEqual(r, { masses: 0, rejoined: [], pinned: [] });
    assert.equal(joints[3]!.rigidbodyIndexB, -1);
});

test("a chain whose own side of the joint was lost hangs from its topmost body", () => {
    const model = twinTail({ missing: "tail" });
    const r = repairPhysics(model);
    assert.deepEqual(r.rejoined, []);
    assert.deepEqual(r.pinned, ["tail1"]);
    assert.deepEqual(
        model.rigidBodies.map((b) => b.physicsMode),
        [0, 0, 1, 2]
    );
    assert.match(describeRepair(r), /1 串没挂住的物理/);
});

test("with no body that follows a bone to tie to, each loose group hangs from its topmost body", () => {
    const model = twinTail({ missing: "A", noHeadBody: true });
    const r = repairPhysics(model);
    assert.deepEqual(r.rejoined, []);
    // the lone 頭 body would fall off too
    assert.deepEqual(r.pinned, ["頭", "tail1"]);
    assert.deepEqual(
        model.rigidBodies.map((b) => b.physicsMode),
        [0, 0, 1, 2]
    );
});

test("loose bodies with no bone at all are left alone (nothing of her moves with them)", () => {
    const model = {
        bones: [{ parentBoneIndex: -1 }],
        rigidBodies: [
            { name: "helper", boneIndex: -1, physicsMode: 1, mass: 1 },
            { name: "helper2", boneIndex: -1, physicsMode: 1, mass: 1 }
        ],
        joints: [{ name: "j", rigidbodyIndexA: 0, rigidbodyIndexB: 1 }]
    };
    assert.deepEqual(repairPhysics(model), { masses: 0, rejoined: [], pinned: [] });
});

test("a bone loop or a bad bone index does not hang the repair", () => {
    const model = twinTail({ missing: "A" });
    model.bones[0] = { parentBoneIndex: 4 }; // センター's parent is the tail tip: a loop
    model.rigidBodies[0] = { ...model.rigidBodies[0]!, boneIndex: 77 };
    const r = repairPhysics(model);
    assert.deepEqual(r.rejoined, []);
    assert.equal(r.pinned.length, 1);
});
