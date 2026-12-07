import assert from "node:assert/strict";
import { test } from "node:test";

import { analyzeChestRig, ChestSpring, chestGain, chestJoints, type RigBody, type RigBone, type RigJoint, resolveChestMode } from "../src/shared/chest.ts";
import { chestFor, DEFAULT_CONFIG } from "../src/shared/config.ts";

const DEG = Math.PI / 180;

/**
 * A chest rig shaped like the official Snowbreak / Wuthering Waves PMX ones: per side a body that follows 胸変形, the
 * chest body on the bone that carries the mesh, helper bodies without bones, and one joint locking left to right.
 */
function rig(opts: { turn: number; spring?: number; chestBone?: string; helperToHair?: boolean }) {
    const chestBone = opts.chestBone ?? "胸上2";
    const bones: RigBone[] = [{ name: "上半身2", parentBoneIndex: -1 }];
    const bodies: RigBody[] = [];
    const joints: RigJoint[] = [];
    const joint = (a: number, b: number, turn: number, spring = 0): void => {
        joints.push({
            rigidbodyIndexA: a,
            rigidbodyIndexB: b,
            rotationMin: [-turn, -turn, -turn],
            rotationMax: [turn, turn, turn],
            springPosition: [0, 0, 0],
            springRotation: [spring, spring, spring]
        });
    };
    const chest: number[] = [];
    for (const side of ["左", "右"]) {
        bones.push({ name: side + chestBone, parentBoneIndex: 0 }, { name: side + "胸変形", parentBoneIndex: 0 });
        // the plain 左胸 / 右胸 bones exist too, but carry nothing (as in the Snowbreak model)
        if (chestBone !== "胸") bones.push({ name: side + "胸", parentBoneIndex: 0 });
        const mesh = bones.findIndex((b) => b.name === side + chestBone);
        const deform = bones.findIndex((b) => b.name === side + "胸変形");
        bodies.push({ name: side + "胸変形", boneIndex: deform, physicsMode: 0 });
        const base = bodies.length - 1;
        bodies.push({ name: side + "胸", boneIndex: mesh, physicsMode: 1 });
        const body = bodies.length - 1;
        chest.push(body);
        joint(base, body, opts.turn, opts.spring);
        for (const helper of ["_後", "_回転", "_前"]) {
            bodies.push({ name: side + "胸" + helper, boneIndex: -1, physicsMode: 1 });
            const h = bodies.length - 1;
            joint(base, h, 0);
            joint(h, body, 0);
        }
    }
    joint(chest[0]!, chest[1]!, 0); // 奶子 / 固定
    if (opts.helperToHair) {
        bones.push({ name: "前髪", parentBoneIndex: 0 });
        bodies.push({ name: "前髪", boneIndex: bones.length - 1, physicsMode: 1 });
        joint(2, bodies.length - 1, 0.5); // 左胸_後 holds a lock of hair
    }
    return { bones, bodies, joints };
}

test("a Snowbreak-style chest rig is found and judged too tight", () => {
    const m = rig({ turn: 7 * DEG });
    const r = analyzeChestRig(m.bones, m.bodies, m.joints);
    assert.equal(r.left, "左胸上2");
    assert.equal(r.right, "右胸上2");
    assert.equal(r.bodies.length, 2);
    assert.equal(r.helpers.length, 6);
    assert.equal(r.anchored.length, 6, "helpers only touch the chest and bodies that follow bones");
    assert.equal(r.hasSprings, false);
    assert.ok(Math.abs(r.maxTurn - 14 * DEG) < 1e-9);
    const auto = resolveChestMode("auto", r, true);
    assert.equal(auto.mode, "spring");
    assert.match(auto.why, /太紧/);
    assert.equal(resolveChestMode("model", r, true).mode, "model", "the user can still pick the model's own physics");
    assert.equal(resolveChestMode("off", r, true).mode, "off");
});

test("a chest rig with room to move (Phrolova) keeps its own physics", () => {
    const m = rig({ turn: 45 * DEG, chestBone: "胸" });
    const r = analyzeChestRig(m.bones, m.bodies, m.joints);
    assert.equal(r.left, "左胸");
    assert.equal(r.right, "右胸");
    assert.equal(resolveChestMode("auto", r, true).mode, "model");
    assert.equal(resolveChestMode("spring", r, true).mode, "spring");
    // with physics switched off the spring takes over even when the model's own would be picked
    assert.equal(resolveChestMode("auto", r, false).mode, "spring");
    assert.equal(resolveChestMode("model", r, false).mode, "spring");
});

test("tight limits with springs on the joints count as a working rig", () => {
    const m = rig({ turn: 5 * DEG, spring: 100 });
    const r = analyzeChestRig(m.bones, m.bodies, m.joints);
    assert.equal(r.hasSprings, true);
    assert.equal(resolveChestMode("auto", r, true).mode, "model");
});

test("lower limit above the upper one means a free axis, not a tight one", () => {
    const m = rig({ turn: 5 * DEG });
    m.joints[0] = { ...m.joints[0]!, rotationMin: [0.01, 0, 0], rotationMax: [0, 0, 0] };
    const r = analyzeChestRig(m.bones, m.bodies, m.joints);
    assert.equal(r.maxTurn, Math.PI);
    assert.equal(resolveChestMode("auto", r, true).mode, "model");
});

test("a helper joined to something else that moves (hair) is not frozen", () => {
    const m = rig({ turn: 7 * DEG, helperToHair: true });
    const r = analyzeChestRig(m.bones, m.bodies, m.joints);
    assert.ok(r.helpers.includes(2));
    assert.ok(!r.anchored.includes(2));
    assert.equal(r.anchored.length, 5);
});

test("the chest's own joints are the ones touching a chest body or a helper, not hair elsewhere", () => {
    const m = rig({ turn: 60 * DEG, helperToHair: true });
    // a lock of back hair hanging from the head, joined to nothing of the chest
    m.bones.push({ name: "頭", parentBoneIndex: 0 }, { name: "後髪", parentBoneIndex: m.bones.length });
    m.bodies.push({ name: "頭", boneIndex: m.bones.length - 2, physicsMode: 0 }, { name: "後髪", boneIndex: m.bones.length - 1, physicsMode: 1 });
    m.joints.push({ ...m.joints[0]!, rigidbodyIndexA: m.bodies.length - 2, rigidbodyIndexB: m.bodies.length - 1 });
    const r = analyzeChestRig(m.bones, m.bodies, m.joints);
    const own = chestJoints(r, m.joints);
    // per side: chest to body, three helpers joined twice; the left-right lock; the hair held by 左胸_後
    assert.equal(own.length, 2 * 7 + 1 + 1);
    assert.ok(!own.includes(m.joints.length - 1), "the back hair's joint is left alone");
    assert.deepEqual(chestJoints(analyzeChestRig(m.bones, [], []), m.joints), [], "no chest physics, no joints");
});

test("models without chest physics get the spring on 左胸 / 右胸; models without chest bones get nothing", () => {
    const bones: RigBone[] = [{ name: "上半身2", parentBoneIndex: -1 }, { name: "左胸", parentBoneIndex: 0 }, { name: "右胸", parentBoneIndex: 0 }];
    const r = analyzeChestRig(bones, [], []);
    assert.equal(r.left, "左胸");
    assert.equal(r.bodies.length, 0);
    assert.equal(resolveChestMode("auto", r, true).mode, "spring");
    assert.equal(resolveChestMode("model", r, true).mode, "spring");

    const none = analyzeChestRig([{ name: "上半身2", parentBoneIndex: -1 }], [], []);
    assert.equal(resolveChestMode("auto", none, true).mode, "off");
    assert.equal(resolveChestMode("spring", none, true).mode, "off");
});

/** Run the spring at a frame rate through an acceleration profile; returns the lift at each sample time */
function drive(fps: number, seconds: number, accel: (t: number) => [number, number, number], strength = 1) {
    const s = new ChestSpring(strength);
    const out: { t: number; lift: number; sway: number }[] = [];
    const dt = 1 / fps;
    for (let t = dt; t <= seconds + 1e-9; t += dt) {
        const turn = s.step(dt, accel(t));
        out.push({ t, ...turn });
    }
    return out;
}
const at = (series: { t: number; lift: number }[], t: number): number => series.reduce((a, b) => (Math.abs(b.t - t) < Math.abs(a.t - t) ? b : a)).lift;

test("the spring stays still at rest", () => {
    const s = drive(60, 2, () => [0, 0, 0]);
    assert.ok(s.every((x) => x.lift === 0 && x.sway === 0));
});

test("a landing makes the chest bounce a few times and settle back to its shape", () => {
    // falling (weightless), then a hard stop over 0.1 s, then standing
    const accel = (t: number): [number, number, number] => (t < 0.6 ? [0, -98, 0] : t < 0.7 ? [0, 1200, 0] : [0, 0, 0]);
    const s = drive(60, 2.5, accel);
    assert.ok(at(s, 0.55) > 2 * DEG, `floats up while falling (${(at(s, 0.55) / DEG).toFixed(1)}°)`);
    const after = s.filter((x) => x.t > 0.6);
    const low = Math.min(...after.map((x) => x.lift));
    assert.ok(low < -5 * DEG && low > -18 * DEG, `drops on landing (${(low / DEG).toFixed(1)}°)`);
    // count the bounces: sign changes while it is still visibly moving
    let crossings = 0;
    for (let i = 1; i < after.length; i++) if (Math.sign(after[i]!.lift) !== Math.sign(after[i - 1]!.lift) && Math.abs(after[i]!.lift) > 0.2 * DEG) crossings++;
    assert.ok(crossings >= 2 && crossings <= 8, `bounces a few times (${crossings})`);
    assert.ok(Math.abs(at(s, 2.5)) < 0.3 * DEG, `settles back (${(at(s, 2.5) / DEG).toFixed(2)}°)`);
});

test("the frame rate does not change how she moves", () => {
    const accel = (t: number): [number, number, number] => (t < 0.3 ? [600, 0, 0] : t < 0.4 ? [0, 1500, 0] : [0, 0, 0]);
    const a = drive(30, 1.5, accel);
    const b = drive(144, 1.5, accel);
    for (const t of [0.35, 0.5, 0.7, 1.0]) {
        assert.ok(Math.abs(at(a, t) - at(b, t)) < 2 * DEG, `t=${t}: ${(at(a, t) / DEG).toFixed(1)}° at 30 fps vs ${(at(b, t) / DEG).toFixed(1)}° at 144 fps`);
    }
});

test("speeding up to her left swings the chest toward her right; going up pushes it down", () => {
    const side = drive(60, 0.2, () => [400, 0, 0]);
    assert.ok(side.at(-1)!.sway > 0);
    const up = drive(60, 0.2, () => [0, 400, 0]);
    assert.ok(up.at(-1)!.lift < 0);
});

test("wild or broken input never throws it past its limit", () => {
    let i = 0;
    const s = drive(60, 3, () => [i++ % 2 ? 1e9 : -1e9, Number.NaN, Infinity], 1.6);
    for (const x of s) {
        assert.ok(Number.isFinite(x.lift) && Number.isFinite(x.sway));
        assert.ok(Math.abs(x.lift) <= 0.3 * 1.6 + 1e-9 && Math.abs(x.sway) <= 0.3 * 1.6 + 1e-9);
    }
});

test("strength scales the swing; a long gap does not blow up", () => {
    const accel = (t: number): [number, number, number] => (t < 0.1 ? [0, 800, 0] : [0, 0, 0]);
    const low = Math.min(...drive(60, 1, accel, chestGain("low")).map((x) => x.lift));
    const high = Math.min(...drive(60, 1, accel, chestGain("high")).map((x) => x.lift));
    assert.ok(high < low && low < 0);
    const s = new ChestSpring();
    const turn = s.step(5, [0, 800, 0]);
    assert.ok(Number.isFinite(turn.lift) && Math.abs(turn.lift) <= 0.3);
});

test("chest settings: auto and mid unless the model has its own", () => {
    const config = { ...DEFAULT_CONFIG, modelSettings: { "/a.pmx": { chest: "spring" as const, chestStrength: "low" as const }, "/b.pmx": { chest: "nonsense" as never } } };
    assert.deepEqual(chestFor(config, "/a.pmx"), { mode: "spring", strength: "low" });
    assert.deepEqual(chestFor(config, "/b.pmx"), { mode: "auto", strength: "mid" });
    assert.deepEqual(chestFor(config, null), { mode: "auto", strength: "mid" });
});
