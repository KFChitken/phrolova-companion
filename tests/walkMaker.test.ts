import assert from "node:assert/strict";
import { test } from "node:test";

import { keepInPlace, pinFollowers } from "../src/shared/idle.ts";
import { AS_MADE_REACH, fitStride, footHeights, type LegRest, WALK_PACE, walkCycle, type WalkTrack } from "../src/shared/walk.ts";
import { GAME_WALK, makeWalk, type MadeWalk, turn, type WalkBody } from "../src/shared/walkMaker.ts";

type V = [number, number, number];
// her body as measured on her model: hip joints, ankles behind and below them in high heels (legs nearly straight
// standing), toes far in front and below; the pivot her hips turn about, her height, her arms
const herLegs: LegRest[] = (["左", "右"] as const).map((side) => {
    const s = side === "左" ? 1 : -1;
    return { side, hip: [0.958 * s, 11.804, 0.114], ankle: [1.191 * s, 1.774, 0.989], toe: [1.191 * s, 0.104, -0.842], leg: 10.077 };
});
const her: WalkBody = {
    legs: herLegs,
    pelvis: [0, 12.578, -0.045],
    height: 20.9,
    arms: (["左", "右"] as const).map((side) => {
        const s = side === "左" ? 1 : -1;
        return { side, arm: [1.321 * s, 17.113, 0.789] as V, elbow: [3.637 * s, 15.562, 0.738] as V, wrist: [5.969 * s, 13.977, 0.72] as V };
    }),
    bones: new Set(["センター", "下半身", "上半身", "上半身2", "首", "頭", "左足ＩＫ", "右足ＩＫ", "左腕", "右腕", "左ひじ", "右ひじ"])
};
// a flat-footed model (the test model's shape): ankle under the hip, toe straight in front on the floor
const flatLegs: LegRest[] = (["左", "右"] as const).map((side) => {
    const s = side === "左" ? 1 : -1;
    return { side, hip: [1 * s, 6, 0], ankle: [1 * s, 0.8, 0], toe: [1 * s, 0, -1.5], leg: 5.2 };
});
const flat: WalkBody = { legs: flatLegs, pelvis: [0, 6.5, 0], height: 12, arms: [], bones: new Set(["センター", "下半身", "左足ＩＫ", "右足ＩＫ"]) };

/** The made walk as tracks, the way babylon-mmd hands a VMD to the pet (one key a frame) */
function tracksOf(made: MadeWalk): WalkTrack[] {
    const byBone = new Map<string, { f: number[]; p: number[]; r: number[] }>();
    for (const k of made.keys) {
        const t = byBone.get(k.bone) ?? { f: [], p: [], r: [] };
        t.f.push(k.frame);
        t.p.push(...(k.pos ?? [0, 0, 0]));
        t.r.push(...(k.rot ?? [0, 0, 0, 1]));
        byBone.set(k.bone, t);
    }
    return [...byBone].map(([name, t]) => ({ name, frameNumbers: t.f, positions: Float32Array.from(t.p), rotations: Float32Array.from(t.r) }));
}
const key = (made: MadeWalk, bone: string, frame: number) => made.keys.find((k) => k.bone === bone && k.frame === frame)!;

test("her own walk: a step as long as asked, at the pace asked once the pet slows it, looping stride after stride", () => {
    const made = makeWalk(her);
    const stepFrames = made.cycle / 2;
    assert.ok(Math.abs(made.report.step - GAME_WALK.step * her.height) < 1e-9);
    // a step takes stepSec as she walks (the pet plays walks at WALK_PACE of their pace)
    assert.ok(Math.abs(stepFrames / 30 / WALK_PACE - GAME_WALK.stepSec) < 1 / 30, `${stepFrames} frames a step`);
    assert.ok(Math.abs(made.speed - (made.report.step / stepFrames) * 30) < 1e-9);
    // every stride the same, only further along
    for (const bone of ["左足ＩＫ", "センター", "下半身", "上半身", "左腕"]) {
        const a = key(made, bone, made.cycle);
        const b = key(made, bone, 2 * made.cycle);
        const travel = bone === "左足ＩＫ" || bone === "センター" ? -made.speed / 30 * made.cycle : 0;
        if (a.pos) a.pos.forEach((v, i) => assert.ok(Math.abs(b.pos![i]! - v - (i === 2 ? travel : 0)) < 1e-6, `${bone} pos ${i}`));
        if (a.rot) a.rot.forEach((v, i) => assert.ok(Math.abs(b.rot![i]! - v) < 1e-6, `${bone} rot ${i}`));
    }
    // the pet finds a stride in it, at the pace it was made
    const cycle = walkCycle(tracksOf(made));
    assert.ok(cycle, "a stride is found");
    assert.equal(cycle.to - cycle.from, made.cycle);
    assert.ok(Math.abs(cycle.unitsPerSec - made.speed) < 0.05, `${cycle.unitsPerSec} vs ${made.speed}`);
});

test("her own walk: her legs reach no further than asked, no foot goes into the floor, a foot on the floor stays put", () => {
    for (const [body, name] of [
        [her, "in heels"],
        [flat, "flat feet"]
    ] as const) {
        const made = makeWalk(body, { ...GAME_WALK, step: body === flat ? 0.38 : GAME_WALK.step });
        assert.ok(made.report.reach <= GAME_WALK.reach + 1e-6, `${name}: reach ${made.report.reach}`);
        assert.ok(made.report.intoFloor < 0.005, `${name}: into the floor ${made.report.intoFloor}`);
        // her toes or her heel on the floor: where they touch doesn't slide while they are down
        for (const leg of body.legs) {
            const touch: { f: number; at: V }[] = [];
            for (let f = made.cycle; f <= 2 * made.cycle; f++) {
                const k = key(made, `${leg.side}足ＩＫ`, f);
                const ankle: V = [leg.ankle[0] + k.pos![0], leg.ankle[1] + k.pos![1], leg.ankle[2] + k.pos![2]];
                const toe = [ankle[0], ...turn(k.rot!, [0, leg.toe![1] - leg.ankle[1], leg.toe![2] - leg.ankle[2]]).slice(1)].map((v, i) => (i ? v + ankle[i]! : v)) as V;
                const heel = [ankle[0], ...turn(k.rot!, [0, leg.toe![1] - leg.ankle[1], 0]).slice(1)].map((v, i) => (i ? v + ankle[i]! : v)) as V;
                const h = footHeights(leg, k.pos![1], k.rot!);
                if (h.toe < 1e-4) touch.push({ f, at: toe });
                else if (h.heel < 1e-4) touch.push({ f, at: heel });
            }
            assert.ok(touch.length >= made.cycle * 0.4, `${name} ${leg.side}: on the floor ${touch.length} frames`);
            for (let i = 1; i < touch.length; i++) {
                if (touch[i]!.f !== touch[i - 1]!.f + 1) continue;
                const moved = Math.hypot(touch[i]!.at[0] - touch[i - 1]!.at[0], touch[i]!.at[2] - touch[i - 1]!.at[2]);
                // (where the foot rolls from heel to sole, the touching point moves along the sole: allow that)
                assert.ok(moved < 0.02 || moved > 0.5, `${name} ${leg.side} frame ${touch[i]!.f}: slid ${moved.toFixed(3)}`);
            }
        }
    }
});

test("her own walk: hips riding up and down with each step, heel high at the push-off, the foot flicking up behind", () => {
    const made = makeWalk(her);
    // a visible rise and fall (the game: about 2.7% of her height; ours before: about 1.5%)
    assert.ok(made.report.bobShare > 0.02 && made.report.bobShare <= GAME_WALK.bob + 1e-9, `bob ${made.report.bobShare}`);
    const ys = Array.from({ length: made.cycle }, (_, f) => key(made, "センター", f).pos![1]);
    // twice a stride: highest once a step, lowest once a step
    let turns = 0;
    for (let f = 0; f < made.cycle; f++) {
        const a = ys[(f + made.cycle - 1) % made.cycle]!;
        const b = ys[f]!;
        const c = ys[(f + 1) % made.cycle]!;
        if ((b > a && b >= c) || (b < a && b <= c)) turns++;
    }
    assert.equal(turns, 4, ys.map((y) => y.toFixed(2)).join(" "));
    // the push-off: her heel lifts as far as designed; then her ankle rises well up behind her
    const pitches = Array.from({ length: made.cycle }, (_, f) => (2 * Math.asin(key(made, "左足ＩＫ", f).rot![0]!) * 180) / Math.PI);
    assert.ok(Math.min(...pitches) <= -GAME_WALK.heelLift + 0.5, `heel up to ${-Math.min(...pitches)}°`);
    assert.ok(made.report.flick > 0.2 * herLegs[0]!.leg, `ankle up ${made.report.flick}`);
    // feet land near one line (catwalk), each on its own side
    const landed = key(made, "左足ＩＫ", made.cycle).pos![0]! + herLegs[0]!.ankle[0];
    assert.ok(landed > 0 && landed < 0.5, `left foot lands at x ${landed}`);
});

test("her own walk plays as made: the pet's stride fitting leaves her steps and her hips as they are", () => {
    const made = makeWalk(her);
    const tracks = tracksOf(made);
    const cycle = walkCycle(tracks)!;
    const skeleton = [
        { name: "全ての親", parent: null },
        { name: "センター", parent: "全ての親" },
        { name: "下半身", parent: "センター" },
        { name: "上半身", parent: "センター" },
        { name: "左足ＩＫ", parent: "全ての親" },
        { name: "右足ＩＫ", parent: "全ての親" }
    ];
    keepInPlace(tracks, pinFollowers(skeleton, new Set(tracks.map((t) => t.name))));
    const leftFoot = tracks.find((t) => t.name === "左足ＩＫ")!;
    const before = Array.from(leftFoot.positions);
    const frames = Array.from(leftFoot.frameNumbers);
    const fit = fitStride(tracks, herLegs, cycle);
    assert.ok(fit, "fitted");
    assert.ok(fit.before <= AS_MADE_REACH, `asks ${fit.before} of her legs`);
    assert.equal(fit.scale, 1);
    assert.equal(fit.drop, 0);
    // her feet where they were made (only frames' keys copied, nothing moved)
    const foot = fit.legs["左"]!.foot;
    for (let i = 0; i < foot.frameNumbers.length; i++) {
        const f = foot.frameNumbers[i]!;
        const j = frames.indexOf(f);
        for (let a = 0; a < 3; a++) assert.ok(Math.abs(foot.positions[i * 3 + a]! - before[j * 3 + a]!) < 1e-4, `frame ${f} axis ${a}`);
    }
});
