import assert from "node:assert/strict";
import { test } from "node:test";

import { describeRepair, MAX_BODY_MASS, mirrorName, repairPhysics, type RepairBody, type RepairBone, type RepairJoint } from "../src/shared/physicsRepair.ts";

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
    assert.deepEqual(r, { masses: 0, rejoined: [], pinned: [], twins: [], unstuck: [] });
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
    assert.deepEqual(r, { masses: 0, rejoined: [], pinned: [], twins: [], unstuck: [] });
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
    assert.deepEqual(repairPhysics(model), { masses: 0, rejoined: [], pinned: [], twins: [], unstuck: [] });
});

test("a bone loop or a bad bone index does not hang the repair", () => {
    const model = twinTail({ missing: "A" });
    model.bones[0] = { parentBoneIndex: 4 }; // センター's parent is the tail tip: a loop
    model.rigidBodies[0] = { ...model.rigidBodies[0]!, boneIndex: 77 };
    const r = repairPhysics(model);
    assert.deepEqual(r.rejoined, []);
    assert.equal(r.pinned.length, 1);
});

/**
 * Her skirt's two front flaps (one each side, following 上半身) and a pouch on her left hip whose bone hangs under the
 * left flap's. `slip`: the pouch's joint names the right flap, across her, as her official model does (Bag_1).
 */
function pouch(opts: { slip?: boolean; twinAtJoint?: boolean } = {}) {
    const bones: RepairBone[] = [
        { parentBoneIndex: -1 }, // 0 上半身
        { parentBoneIndex: 0 }, // 1 右DressC_0_1
        { parentBoneIndex: 0 }, // 2 左DressC_0_1
        { parentBoneIndex: 2 } // 3 Bag_1
    ];
    const rigidBodies: RepairBody[] = [
        { name: "上半身", boneIndex: 0, physicsMode: 0, mass: 1, shapePosition: [0, 13, 0] },
        { name: "右DressC_0_1", boneIndex: 1, physicsMode: 1, mass: 8.8, shapePosition: opts.twinAtJoint ? [1.1, 12.6, -1.1] : [-0.96, 12.65, -0.78] },
        { name: "左DressC_0_1", boneIndex: 2, physicsMode: 1, mass: 6.7, shapePosition: [1.01, 12.55, -0.85] },
        { name: "Bag_1", boneIndex: 3, physicsMode: 1, mass: 1, shapePosition: [1.35, 12.06, -1.29] }
    ];
    const joints: RepairJoint[] = [
        { name: "右DressC_0_1", rigidbodyIndexA: 0, rigidbodyIndexB: 1, position: [-0.9, 13, -0.8] },
        { name: "左DressC_0_1", rigidbodyIndexA: 0, rigidbodyIndexB: 2, position: [0.9, 13, -0.8] },
        { name: "Bag_1", rigidbodyIndexA: opts.slip ? 1 : 2, rigidbodyIndexB: 3, position: [1.15, 12.71, -1.15] }
    ];
    return { bones, rigidBodies, joints };
}

test("a joint that names the body on her other side, across her, is tied to the one it sits on", () => {
    const model = pouch({ slip: true });
    const r = repairPhysics(model);
    assert.deepEqual(r.twins, ["Bag_1"]);
    assert.equal(model.joints[2]!.rigidbodyIndexA, 2);
    assert.equal(model.joints[2]!.rigidbodyIndexB, 3);
    assert.match(describeRepair(r), /1 个左右接反的关节/);
});

test("a pouch tied the right way, or to a twin that is right at the joint, is left alone", () => {
    for (const model of [pouch(), pouch({ slip: true, twinAtJoint: true })]) {
        const before = structuredClone(model);
        assert.deepEqual(repairPhysics(model).twins, []);
        assert.deepEqual(model.joints, before.joints);
    }
});

test("a twin on her other side that is not on the pouch's parent bone is not taken for it", () => {
    const model = pouch({ slip: true });
    model.bones[3] = { parentBoneIndex: 0 }; // the pouch's bone hangs from 上半身, not from the left flap
    assert.deepEqual(repairPhysics(model).twins, []);
    assert.equal(model.joints[2]!.rigidbodyIndexA, 1);
});

test("models without positions (older callers) skip the twin check", () => {
    const model = pouch({ slip: true });
    for (const j of model.joints) delete (j as { position?: unknown }).position;
    assert.deepEqual(repairPhysics(model).twins, []);
});

test("the other side's name: 左/右, Left/Right, a lone L/R; none for names without a side", () => {
    assert.equal(mirrorName("右DressC_0_1"), "左DressC_0_1");
    assert.equal(mirrorName("左胸_前"), "右胸_前");
    assert.equal(mirrorName("LeftSkirt2"), "RightSkirt2");
    assert.equal(mirrorName("skirt_right_3"), "skirt_left_3");
    assert.equal(mirrorName("Bag_L"), "Bag_R");
    assert.equal(mirrorName("R_hair.1"), "L_hair.1");
    assert.equal(mirrorName("Bag_1"), null);
    assert.equal(mirrorName("BAR"), null);
    assert.equal(mirrorName("Bright"), null);
});

/**
 * Her pouch (a capsule, group 10) and two boxes of her skirt's waist ring (group 8), all simulated and set to collide.
 * `sunk`: the pouch already sits 0.07 deep in the first box, as Bag_3 does in her official model.
 */
function ring(opts: { sunk?: boolean } = {}) {
    const all = 0xffff;
    const bones: RepairBone[] = [{ parentBoneIndex: -1 }, { parentBoneIndex: 0 }, { parentBoneIndex: 0 }, { parentBoneIndex: 0 }];
    const rigidBodies: RepairBody[] = [
        { name: "下半身", boneIndex: 0, physicsMode: 0, mass: 1, shapePosition: [0, 11, 0], shapeType: 0, shapeSize: [1, 0, 0], collisionGroup: 0, collisionMask: all },
        {
            name: "Bag_3", boneIndex: 1, physicsMode: 1, mass: 1,
            shapePosition: [1.5, 11.5, opts.sunk ? -1.3 : -1.5], shapeType: 2, shapeSize: [0.42, 0.5, 0], shapeRotation: [0, 0, 0],
            collisionGroup: 10, collisionMask: all & ~(1 << 9) & ~(1 << 10)
        },
        { name: "Dress_0_1", boneIndex: 2, physicsMode: 1, mass: 1, shapePosition: [1.5, 11.5, -0.7], shapeType: 1, shapeSize: [0.5, 0.5, 0.25], shapeRotation: [0, 0, 0], collisionGroup: 8, collisionMask: all },
        { name: "Dress_1_1", boneIndex: 3, physicsMode: 1, mass: 1, shapePosition: [0.5, 11.5, -0.7], shapeType: 1, shapeSize: [0.5, 0.5, 0.25], shapeRotation: [0, 0, 0], collisionGroup: 8, collisionMask: all }
    ];
    const joints: RepairJoint[] = [
        { name: "Bag_3", rigidbodyIndexA: 0, rigidbodyIndexB: 1, position: [1.5, 12, -1.3] },
        { name: "Dress_0_1", rigidbodyIndexA: 0, rigidbodyIndexB: 2, position: [1.5, 12, -0.7] },
        { name: "Dress_1_1", rigidbodyIndexA: 0, rigidbodyIndexB: 3, position: [0.5, 12, -0.7] }
    ];
    return { bones, rigidBodies, joints };
}

test("a simulated body sunk into another group's at rest stops colliding with that group", () => {
    const model = ring({ sunk: true });
    const r = repairPhysics(model);
    assert.deepEqual(r.unstuck, ["Bag_3 ↛ 8"]); // group 10 has one body, group 8 two: the pouch lets go
    assert.equal(((model.rigidBodies[1]!.collisionMask! >> 8) & 1), 0);
    assert.equal(model.rigidBodies[2]!.collisionMask, 0xffff);
    assert.equal(((model.rigidBodies[1]!.collisionMask! >> 0) & 1), 1); // it still rests on her body
    assert.match(describeRepair(r), /1 处一开始就卡在一起的物理/);
});

test("bodies that only come near, are tied by a joint, share a group or follow a bone are left alone", () => {
    const apart = ring();
    assert.deepEqual(repairPhysics(apart).unstuck, []);

    const tied = ring({ sunk: true });
    (tied.joints as RepairJoint[]).push({ name: "Bag_3-Dress", rigidbodyIndexA: 1, rigidbodyIndexB: 2, position: [1.5, 11.5, -1] });
    assert.deepEqual(repairPhysics(tied).unstuck, []);

    const same = ring({ sunk: true });
    (same.rigidBodies[1] as { collisionGroup: number }).collisionGroup = 8;
    assert.deepEqual(repairPhysics(same).unstuck, []);

    const pinned = ring({ sunk: true });
    (pinned.rigidBodies[2] as { physicsMode: number }).physicsMode = 0;
    assert.deepEqual(repairPhysics(pinned).unstuck, []);

    const ignored = ring({ sunk: true }); // the author already keeps them apart
    (ignored.rigidBodies[1] as { collisionMask: number }).collisionMask &= ~(1 << 8);
    assert.deepEqual(repairPhysics(ignored).unstuck, []);
});

test("a box's rotation counts: turned a quarter about Y, a long box reaches a ball it missed", () => {
    const make = (turn: number) => ({
        bones: [{ parentBoneIndex: -1 }, { parentBoneIndex: 0 }, { parentBoneIndex: 0 }] as RepairBone[],
        rigidBodies: [
            { name: "root", boneIndex: 0, physicsMode: 0, mass: 1 },
            { name: "plank", boneIndex: 1, physicsMode: 1, mass: 1, shapePosition: [0, 0, 0], shapeType: 1, shapeSize: [1, 0.1, 0.1], shapeRotation: [0, turn, 0], collisionGroup: 1, collisionMask: 0xffff },
            { name: "ball", boneIndex: 2, physicsMode: 1, mass: 1, shapePosition: [0, 0, 0.8], shapeType: 0, shapeSize: [0.2, 0, 0], shapeRotation: [0, 0, 0], collisionGroup: 2, collisionMask: 0xffff }
        ] as RepairBody[],
        joints: [
            { name: "plank", rigidbodyIndexA: 0, rigidbodyIndexB: 1 },
            { name: "ball", rigidbodyIndexA: 0, rigidbodyIndexB: 2 }
        ] as RepairJoint[]
    });
    assert.deepEqual(repairPhysics(make(0)).unstuck, []);
    assert.deepEqual(repairPhysics(make(Math.PI / 2)).unstuck, ["plank ↛ 2"]);
});
