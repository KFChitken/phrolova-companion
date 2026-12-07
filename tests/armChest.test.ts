import assert from "node:assert/strict";
import { test } from "node:test";

import { addArmChestContact, collides, type ContactBody, type ContactBone, describeArmChest, eulerToQuaternion, segmentDistance, type Vec3 } from "../src/shared/armChest.ts";

const DEG = Math.PI / 180;

/**
 * A small figure: 上半身, arms in an A pose (35° below horizontal, like the test model), chest spheres in front of the
 * upper body. Upper arm capsules hang right beside the chest when the arms come down; forearms and hands are far below.
 */
function figure(opts: { armMask?: number; chestMask?: number; usedGroups?: number } = {}) {
    const bones: ContactBone[] = [];
    const rest: Vec3[] = [];
    const bone = (name: string, parent: number, at: Vec3): number => {
        bones.push({ name, parentBoneIndex: parent });
        rest.push(at);
        return bones.length - 1;
    };
    const c35 = Math.cos(35 * DEG), s35 = Math.sin(35 * DEG);
    const upper = bone("上半身", -1, [0, 11, 0]);
    const bodies: ContactBody[] = [];
    const body = (name: string, boneIndex: number, mode: number, group: number, mask: number, type: number, size: number[], at: Vec3, rot: Vec3 = [0, 0, 0]) => {
        bodies.push({ name, boneIndex, physicsMode: mode, collisionGroup: group, collisionMask: mask, shapeType: type, shapeSize: size, shapePosition: at, shapeRotation: rot });
        return bodies.length - 1;
    };
    // the torso (group 0) and some hair (group 2) that the chest and the arms must keep ignoring or touching as before
    body("上半身", upper, 0, 0, 0xffff & ~(1 << 1), 0, [1.0], [0, 13, 0.2]);
    body("髪", upper, 1, 2, 0xffff, 2, [0.3, 3], [0, 13, 1.2]);
    const chest: number[] = [];
    for (const [side, sg] of [["左", 1], ["右", -1]] as const) {
        const b = bone(side + "胸", upper, [0.6 * sg, 13, -0.6]);
        // chest: group 1, ignores the torso (group 0) and itself; the arms' mask leaves group 1 out
        chest.push(body(side + "胸", b, 1, 1, opts.chestMask ?? 0xffff & ~0b11, 0, [0.55], [0.65 * sg, 13, -0.75]));
    }
    for (const [side, sg] of [["左", 1], ["右", -1]] as const) {
        const sh: Vec3 = [1.5 * sg, 14, 0];
        const el: Vec3 = [sh[0] + 4 * c35 * sg, sh[1] - 4 * s35, 0];
        const wr: Vec3 = [el[0] + 4 * c35 * sg, el[1] - 4 * s35, 0];
        const arm = bone(side + "腕", upper, sh);
        const elbow = bone(side + "ひじ", arm, el);
        const wrist = bone(side + "手首", elbow, wr);
        const mid = (a: Vec3, b: Vec3): Vec3 => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
        // capsules along the limb: local Y turned onto (±cos35, -sin35, 0)
        const roll = -sg * 125 * DEG;
        const mask = opts.armMask ?? 0xffff & ~(1 << 1);
        body(side + "腕", arm, 0, 0, mask, 2, [0.6, 2.6], mid(sh, el), [0, 0, roll]);
        body(side + "ひじ", elbow, 0, 0, mask, 2, [0.4, 2.6], mid(el, wr), [0, 0, roll]);
        body(side + "手", wrist, 0, 0, mask, 1, [0.4, 0.2, 0.35], wr);
    }
    // groups taken by other parts of a busy model
    for (let g = 3; g < 3 + (opts.usedGroups ?? 0); g++) body("飾り" + g, upper, 1, g, 0xffff, 0, [0.1], [0, 18 + g, 0]);
    return { bones, bodies, chest, rest };
}

const pairs = (bodies: readonly ContactBody[]) => bodies.map((a) => bodies.map((b) => collides(a, b)));

test("the euler angles turn a shape the way babylon-mmd does (roll Z, then pitch X, then yaw Y)", () => {
    const turn = (q: number[], v: Vec3) => {
        // q v q*
        const [x, y, z, w] = q as [number, number, number, number];
        const ix = w * v[0] + y * v[2] - z * v[1], iy = w * v[1] + z * v[0] - x * v[2], iz = w * v[2] + x * v[1] - y * v[0], iw = -x * v[0] - y * v[1] - z * v[2];
        return [ix * w + iw * -x + iy * -z - iz * -y, iy * w + iw * -y + iz * -x - ix * -z, iz * w + iw * -z + ix * -y - iy * -x].map((n) => Math.round(n * 1e6) / 1e6 + 0);
    };
    assert.deepEqual(turn(eulerToQuaternion(0, 0, 90 * DEG), [0, 1, 0]), [-1, 0, 0]);
    assert.deepEqual(turn(eulerToQuaternion(90 * DEG, 0, 0), [0, 1, 0]), [0, 0, 1]);
    assert.deepEqual(turn(eulerToQuaternion(0, 90 * DEG, 0), [1, 0, 0]), [0, 0, -1]);
});

test("segment distance", () => {
    assert.equal(segmentDistance([0, 0, 0], [0, 2, 0], [1, 1, 0], [3, 1, 0]), 1);
    assert.equal(segmentDistance([0, 0, 0], [0, 0, 0], [0, 3, 4], [0, 3, 4]), 5);
    assert.ok(Math.abs(segmentDistance([0, 0, 0], [2, 0, 0], [1, 1, -1], [1, 1, 1]) - 1) < 1e-9);
});

test("arms that clear the chest while she stands get to push it; the upper arm beside it is left out", () => {
    const m = figure();
    const before = pairs(m.bodies);
    const r = addArmChestContact(m.bones, m.bodies, m.chest, m.rest);
    assert.equal(r.skipped, "");
    assert.deepEqual(r.touching.sort(), ["右腕", "左腕"], "hanging down, the upper arm touches the chest");
    assert.deepEqual(r.added.sort(), ["右ひじ", "右手", "左ひじ", "左手"].sort());
    assert.match(describeArmChest(r), /补了 4 个/);
    const after = pairs(m.bodies);
    const name = (i: number) => m.bodies[i]!.name;
    for (let i = 0; i < m.bodies.length; i++)
        for (let j = 0; j < m.bodies.length; j++) {
            const newPair = (r.added.includes(name(i)) && m.chest.includes(j)) || (r.added.includes(name(j)) && m.chest.includes(i));
            if (newPair) assert.equal(after[i]![j], true, `${name(i)} pushes ${name(j)}`);
            else assert.equal(after[i]![j], before[i]![j], `${name(i)} / ${name(j)} unchanged`);
        }
});

test("a model whose arms already push the chest is left exactly as it is", () => {
    const m = figure({ armMask: 0xffff, chestMask: 0xffff & ~0b10 });
    const groups = m.bodies.map((b) => [b.collisionGroup, b.collisionMask]);
    const r = addArmChestContact(m.bones, m.bodies, m.chest, m.rest);
    assert.deepEqual(r.added, []);
    assert.equal(r.already.length, 6);
    assert.deepEqual(m.bodies.map((b) => [b.collisionGroup, b.collisionMask]), groups);
    assert.equal(describeArmChest(r), "");
});

test("no free collision group: nothing changes", () => {
    const m = figure({ usedGroups: 13 });
    const groups = m.bodies.map((b) => [b.collisionGroup, b.collisionMask]);
    const r = addArmChestContact(m.bones, m.bodies, m.chest, m.rest);
    assert.equal(r.skipped, "碰撞分组不够用");
    assert.deepEqual(m.bodies.map((b) => [b.collisionGroup, b.collisionMask]), groups);
});

test("no chest physics or no arm bodies: nothing to do", () => {
    const m = figure();
    assert.equal(addArmChestContact(m.bones, m.bodies, [], m.rest).skipped, "没有胸部物理");
    const noArms = m.bodies.filter((b) => !/腕|ひじ|手/.test(b.name));
    assert.equal(addArmChestContact(m.bones, noArms, [2, 3], m.rest).skipped, "模型手臂上没有碰撞体");
});
