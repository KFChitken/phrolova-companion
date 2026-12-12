import assert from "node:assert/strict";
import { test } from "node:test";

import { keepInPlace, pinFollowers } from "../src/shared/idle.ts";
import { fitStride, footHeights, KEYED_KNEES_REACH, type LegRest, WALK_PACE, walkCycle, type WalkTrack } from "../src/shared/walk.ts";
import { compose, GAME_WALK, makeWalk, type MadeWalk, ROOM_WALK, turn, type WalkBody, type WalkLeg, walkBodyOf } from "../src/shared/walkMaker.ts";

type V = [number, number, number];
// her body as measured on her model: hip joints, knees a little forward, ankles behind and below them in high heels
// (legs nearly straight standing), toes far in front and below; the pivot her hips turn about, her height, her arms
const herLegs: WalkLeg[] = (["左", "右"] as const).map((side) => {
    const s = side === "左" ? 1 : -1;
    return { side, hip: [0.958 * s, 11.804, 0.114], knee: [1.004 * s, 6.639, 0.398], ankle: [1.191 * s, 1.774, 0.989], toe: [1.191 * s, 0.104, -0.842], leg: 10.077 };
});
const her: WalkBody = {
    legs: herLegs,
    pelvis: [0, 12.578, -0.045],
    height: 20.9,
    arms: (["左", "右"] as const).map((side) => {
        const s = side === "左" ? 1 : -1;
        return { side, arm: [1.321 * s, 17.113, 0.789] as V, elbow: [3.637 * s, 15.562, 0.738] as V, wrist: [5.969 * s, 13.977, 0.72] as V };
    }),
    bones: new Set([
        ...["センター", "下半身", "上半身", "上半身2", "首", "頭"],
        ...(["左", "右"] as const).flatMap((side) => [
            ...["足ＩＫ", "足", "ひざ", "足首", "肩", "腕", "ひじ", "手首"].map((b) => side + b),
            ...["人指", "中指", "薬指", "小指"].flatMap((finger) => ["１", "２", "３"].map((j) => side + finger + j))
        ])
    ])
};
// more of her upper body, for following her arms down from her waist: 上半身, the shoulder (肩) joint, the middle
// finger's knuckle and tip (on her left; mirrored on her right)
const upperBody: V = [0, 12.665, -0.048];
const shoulder: V = [0.168, 17.113, 0.789];
const knuckle: V = [6.652, 13.646, 0.673];
const fingerTip: V = [7.524, 13.017, 0.685];
// a flat-footed model (the test model's shape): ankle under the hip, toe straight in front on the floor; no knees
// given, so her legs are left to her IK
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
    for (const bone of ["左足ＩＫ", "センター", "下半身", "上半身", "左足", "左ひざ", "左足首", "左腕"]) {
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
    // (the pet sees that it keys her knees, from the 左ひざ/右ひざ tracks)
    const fit = fitStride(tracks, herLegs, cycle, { kneesKeyed: true });
    assert.ok(fit, "fitted");
    assert.ok(fit.before <= KEYED_KNEES_REACH, `asks ${fit.before} of her legs`);
    assert.equal(fit.scale, 1);
    assert.equal(fit.drop, 0);
    // her feet where they were made (only frames' keys copied, nothing moved)
    const foot = fit.legs["左"]!.foot;
    for (let i = 0; i < foot.frameNumbers.length; i++) {
        const f = foot.frameNumbers[i]!;
        const j = frames.indexOf(f);
        for (let a = 0; a < 3; a++) assert.ok(Math.abs(foot.positions[i * 3 + a]! - before[j * 3 + a]!) < 1e-4, `frame ${f} axis ${a}`);
    }
    // the study asks for smaller steps on purpose (its stroll): her own walk gets them there too
    const small = fitStride(tracks, herLegs, cycle, { cap: 0.8, kneesKeyed: true });
    assert.ok(small && small.scale <= 0.8 + 1e-9 && small.after <= small.before + 1e-9, `steps at most 0.8 (${small?.scale})`);
});

test("her own walk keys her legs: hip, knee and ankle turned to put her foot where its IK wants it, knees straight on the floor", () => {
    const made = makeWalk(her);
    const pelvis = her.pelvis as V;
    const bendOf = (leg: WalkLeg, knee: readonly number[]): number => {
        const a = leg.knee!.map((v, i) => v - leg.hip[i]!) as V;
        const b = turn(knee as [number, number, number, number], leg.ankle.map((v, i) => v - leg.knee![i]!) as V);
        return (Math.acos((a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) / (Math.hypot(...a) * Math.hypot(...b))) * 180) / Math.PI;
    };
    const midStance: number[] = [];
    for (let f = made.cycle; f < 2 * made.cycle; f++) {
        const c = key(made, "センター", f).pos!;
        const p = key(made, "下半身", f).rot!;
        for (const [i, leg] of herLegs.entries()) {
            const ik = key(made, `${leg.side}足ＩＫ`, f);
            const thigh = key(made, `${leg.side}足`, f).rot!;
            const knee = key(made, `${leg.side}ひざ`, f).rot!;
            const foot = key(made, `${leg.side}足首`, f).rot!;
            // down the leg from her centre: 下半身 → 足 → ひざ → 足首 (each turn on top of its parent's)
            const hip = turn(p, leg.hip.map((v, k) => v - pelvis[k]!) as V).map((v, k) => v + pelvis[k]! + c[k]!) as V;
            const w1 = compose(thigh, p);
            const w2 = compose(knee, w1);
            const w3 = compose(foot, w2);
            const kneeAt = turn(w1, leg.knee!.map((v, k) => v - leg.hip[k]!) as V).map((v, k) => v + hip[k]!) as V;
            const ankleAt = turn(w2, leg.ankle.map((v, k) => v - leg.knee![k]!) as V).map((v, k) => v + kneeAt[k]!) as V;
            const toeAt = turn(w3, leg.toe!.map((v, k) => v - leg.ankle[k]!) as V).map((v, k) => v + ankleAt[k]!) as V;
            const target = leg.ankle.map((v, k) => v + ik.pos![k]!) as V;
            const toeTarget = turn(ik.rot!, leg.toe!.map((v, k) => v - leg.ankle[k]!) as V).map((v, k) => v + target[k]!) as V;
            assert.ok(Math.hypot(...ankleAt.map((v, k) => v - target[k]!)) < 1e-6, `${leg.side} frame ${f}: ankle off its IK`);
            assert.ok(Math.hypot(...toeAt.map((v, k) => v - toeTarget[k]!)) < 1e-6, `${leg.side} frame ${f}: toes off their IK`);
            // the knee turns about its own x only and bends the right way, at least as much as its IK limit keeps it
            assert.ok(Math.abs(knee[1]!) < 1e-9 && Math.abs(knee[2]!) < 1e-9, `${leg.side} frame ${f}: knee twisted`);
            assert.ok((-2 * Math.asin(knee[0]!) * 180) / Math.PI >= 0.5 - 1e-6, `${leg.side} frame ${f}: knee bent back`);
            const u = (((f / made.cycle + i * 0.5) % 1) + 1) % 1;
            if (u > 0.12 && u < 0.45) midStance.push(bendOf(leg, knee));
        }
    }
    // as she rides over a foot her leg is about as straight as she stands (4°); a little bend as a heel takes her weight
    assert.ok(Math.max(...midStance) < 12, `knee bent up to ${Math.max(...midStance).toFixed(1)}° over her foot`);
    assert.ok(made.report.stanceKnee < 20, `knee bent up to ${made.report.stanceKnee.toFixed(1)}° on the floor`);
    // with no knees to go by, her legs are left to her IK
    const flatMade = makeWalk(flat, { ...GAME_WALK, step: 0.38 });
    assert.ok(Number.isNaN(flatMade.report.stanceKnee));
    assert.ok(!flatMade.keys.some((k) => k.bone.endsWith("ひざ")));
});

test("her own walk swings her arms loosely: by her hips, the elbow bending more in front, the hand hanging and dragging after", () => {
    const made = makeWalk(her);
    const N = made.cycle;
    const mirror = (v: V, side: "左" | "右"): V => (side === "左" ? v : [-v[0], v[1], v[2]]);
    const sub = (a: V, b: V): V => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
    const add = (a: V, b: V): V => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
    const angle = (a: V, b: V): number => (Math.acos((a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) / (Math.hypot(...a) * Math.hypot(...b))) * 180) / Math.PI;
    /** degrees a segment points forward (-z) of straight down */
    const pitch = (a: V): number => (Math.atan2(-a[2], -a[1]) * 180) / Math.PI;
    for (const arm of her.arms) {
        const side = arm.side;
        const rows: { f: number; ahead: number; upper: number; fore: number; hand: number; bend: number }[] = [];
        for (let f = N; f < 2 * N; f++) {
            // down her arm from her waist: 上半身 → 上半身2 → 肩 → 腕 → ひじ → 手首 (each turn on top of its parent's)
            const qu = compose(key(made, "上半身2", f).rot!, key(made, "上半身", f).rot!);
            const qs = compose(key(made, side + "肩", f).rot!, qu);
            const qa = compose(key(made, side + "腕", f).rot!, qs);
            const qe = compose(key(made, side + "ひじ", f).rot!, qa);
            const qw = compose(key(made, side + "手首", f).rot!, qe);
            const sh = mirror(shoulder, side);
            const S = add(add(upperBody, turn(qu, sub(sh, upperBody))), turn(qs, sub(arm.arm, sh)));
            const E = add(S, turn(qa, sub(arm.elbow, arm.arm)));
            const W = add(E, turn(qe, sub(arm.wrist!, arm.elbow)));
            const K = add(W, turn(qw, sub(mirror(knuckle, side), arm.wrist!)));
            const T = add(W, turn(qw, sub(mirror(fingerTip, side), arm.wrist!)));
            rows.push({ f, ahead: (S[2] - K[2]) / her.height, upper: pitch(sub(E, S)), fore: pitch(sub(W, E)), hand: pitch(sub(T, W)), bend: angle(sub(E, S), sub(W, E)) });
        }
        // her hand swings from behind her shoulder to in front of it (in her game about 5% of her height behind, 7.5% in front)
        const back = rows.reduce((a, b) => (b.ahead < a.ahead ? b : a));
        const front = rows.reduce((a, b) => (b.ahead > a.ahead ? b : a));
        assert.ok(back.ahead < -0.03 && back.ahead > -0.08, `${side} hand ${(back.ahead * 100).toFixed(1)}% behind at the back`);
        assert.ok(front.ahead > 0.05 && front.ahead < 0.11, `${side} hand ${(front.ahead * 100).toFixed(1)}% ahead at the front`);
        // against her legs: as her left foot lands (the stride's start) her left hand is behind, her right in front
        assert.ok(side === "左" ? rows[0]!.ahead < 0 : rows[0]!.ahead > 0, `${side} hand on the wrong side as her left foot lands`);
        // her elbow nearly straight at the back, bent in front; it bends most a little after her upper arm is furthest forward
        assert.ok(back.bend < 12 && front.bend > back.bend + 10, `${side} elbow ${back.bend.toFixed(1)}° at the back, ${front.bend.toFixed(1)}° in front`);
        const upperMost = rows.reduce((a, b) => (b.upper > a.upper ? b : a));
        const bendMost = rows.reduce((a, b) => (b.bend > a.bend ? b : a));
        const late = (((bendMost.f - upperMost.f) % N) + N) % N;
        assert.ok(late >= 2 && late <= 5, `${side} elbow bends most ${late} frames after the upper arm is furthest forward`);
        // her hand hangs: it swings less than her forearm, pointing down more than it at the front and less at the back
        assert.ok(front.hand < front.fore - 3 && back.hand > back.fore + 3, `${side} hand ${front.hand.toFixed(1)}°/${back.hand.toFixed(1)}° against forearm ${front.fore.toFixed(1)}°/${back.fore.toFixed(1)}°`);
        // her fingers curled toward her palm (the middle finger's middle joint as much as asked), the same all the way
        for (const finger of ["人指", "中指", "薬指", "小指"])
            for (const j of ["１", "２", "３"]) {
                const a = key(made, side + finger + j, N).rot!;
                assert.deepEqual(key(made, side + finger + j, N + 7).rot, a);
                const down = turn(a, mirror([0.872, -0.629, 0.012], side));
                assert.ok(down[1] < -0.629, `${side}${finger}${j} curls up`);
            }
        const curl = (2 * Math.acos(key(made, side + "中指２", N).rot![3]) * 180) / Math.PI;
        assert.ok(Math.abs(curl - GAME_WALK.fingers) < 1e-6, `${side} middle finger curled ${curl.toFixed(1)}°`);
    }
    // a body without arms gets none
    assert.ok(!makeWalk(flat, { ...GAME_WALK, step: 0.38 }).keys.some((k) => /腕|ひじ|手首|指|肩/.test(k.bone)));
});

/** The most her swinging knee bends and her thighs come forward over a stride (degrees, from the walk's keys) */
function swingOf(walk: MadeWalk): { knee: number; thigh: number } {
    let knee = 0;
    let thigh = 0;
    for (const k of walk.keys) {
        if (!k.rot) continue;
        const [x, y, z, w] = k.rot;
        if (k.bone.endsWith("ひざ")) knee = Math.max(knee, (2 * Math.acos(Math.min(1, Math.abs(w))) * 180) / Math.PI);
        if (k.bone === "左足" || k.bone === "右足") thigh = Math.max(thigh, (Math.atan2(2 * (w * x + y * z), 1 - 2 * (x * x + y * y)) * 180) / Math.PI);
    }
    return { knee, thigh };
}

test("her walk in her rooms: an indoor step, the leg kept low, her legs as straight as on the desktop, played as made", () => {
    const desk = makeWalk(her);
    const room = makeWalk(her, ROOM_WALK);
    // an indoor step (Breeze, 2026-12-12: not the desktop's stride outdoors), a little slower
    assert.ok(Math.abs(room.report.step - ROOM_WALK.step * her.height) < 1e-9, `step ${room.report.step}`);
    assert.ok(room.report.step < 0.65 * desk.report.step, `step ${room.report.step.toFixed(2)} against ${desk.report.step.toFixed(2)}`);
    assert.ok(room.cycle > desk.cycle, `a stride ${room.cycle} frames against ${desk.cycle}`);
    // the leg kept low: the heel hardly flicks up behind her, the knee comes forward and up and bends much less
    assert.ok(room.report.flick < 0.4 * desk.report.flick, `ankle up ${room.report.flick.toFixed(2)} against ${desk.report.flick.toFixed(2)}`);
    const [inRoom, onDesk] = [swingOf(room), swingOf(desk)];
    assert.ok(inRoom.knee < onDesk.knee - 25 && inRoom.knee < 60, `swinging knee ${inRoom.knee.toFixed(1)}° against ${onDesk.knee.toFixed(1)}°`);
    assert.ok(inRoom.thigh < onDesk.thigh - 10 && inRoom.thigh < 30, `thigh forward ${inRoom.thigh.toFixed(1)}° against ${onDesk.thigh.toFixed(1)}°`);
    // made for those steps: her legs about as straight on the floor as in her long ones, her hips riding up and down less
    assert.ok(room.report.stanceKnee < desk.report.stanceKnee + 1, `knees bent up to ${room.report.stanceKnee.toFixed(1)}° (desktop ${desk.report.stanceKnee.toFixed(1)}°)`);
    assert.ok(room.report.bob < desk.report.bob, `hips ${room.report.bob.toFixed(2)} against ${desk.report.bob.toFixed(2)}`);
    assert.ok(room.report.reach <= ROOM_WALK.reach + 1e-6 && room.report.intoFloor < 1e-6);
    // the same heel at the push-off would bend her knee over a foot that much nearer under her
    const sameHeel = makeWalk(her, { ...ROOM_WALK, heelLift: GAME_WALK.heelLift });
    assert.ok(sameHeel.report.stanceKnee > room.report.stanceKnee + 5, `${sameHeel.report.stanceKnee.toFixed(1)}° with the desktop's heel`);
    // kept in place and fitted as the rooms fit it (no shortening on top): her steps and hips as made
    const tracks = tracksOf(room);
    const cycle = walkCycle(tracks)!;
    assert.equal(cycle.to - cycle.from, room.cycle);
    keepInPlace(tracks, pinFollowers([{ name: "全ての親", parent: null }, { name: "センター", parent: "全ての親" }, { name: "左足ＩＫ", parent: "全ての親" }, { name: "右足ＩＫ", parent: "全ての親" }], new Set(tracks.map((t) => t.name))));
    const fit = fitStride(tracks, herLegs, cycle, { cap: 1, kneesKeyed: true });
    assert.ok(fit && fit.scale === 1 && fit.drop === 0, `fitted ×${fit?.scale}, hips lower ${fit?.drop}`);
});

test("her body for her walk, from a model's bones at rest: legs, arms, the pivot of her hips, her height", () => {
    const bones: { name: string; pos: number[] }[] = [
        { name: "センター", pos: [0, 10.565, 0.13] },
        { name: "下半身", pos: [...her.pelvis] },
        { name: "両目", pos: [0, 22, -1] },
        { name: "頭先", pos: [0, 20.9, 0] }
    ];
    for (const leg of herLegs) bones.push(...(["足", "ひざ", "足首", "つま先"] as const).map((b, i) => ({ name: leg.side + b, pos: [...[leg.hip, leg.knee!, leg.ankle, leg.toe!][i]!] })));
    for (const arm of her.arms) bones.push({ name: arm.side + "腕", pos: [...arm.arm] }, { name: arm.side + "ひじ", pos: [...arm.elbow] }, { name: arm.side + "手首", pos: [...arm.wrist!] });
    const body = walkBodyOf(bones)!;
    assert.ok(body, "a body");
    assert.equal(body.height, 20.9);
    assert.deepEqual(body.pelvis, her.pelvis);
    for (const leg of herLegs) {
        const got = body.legs.find((l) => l.side === leg.side)!;
        assert.deepEqual([got.hip, got.knee, got.ankle, got.toe], [leg.hip, leg.knee, leg.ankle, leg.toe]);
        assert.ok(Math.abs(got.leg - leg.leg) < 0.01, `${leg.side} leg ${got.leg}`);
    }
    assert.deepEqual(body.arms.map((a) => [a.side, a.arm, a.elbow, a.wrist]), her.arms.map((a) => [a.side, a.arm, a.elbow, a.wrist]));
    // made for it, the walk is the one made for her (her leg lengths above are rounded)
    const a = makeWalk(body, ROOM_WALK).report;
    const b = makeWalk({ ...her, bones: body.bones }, ROOM_WALK).report;
    for (const k of ["step", "reach", "bob", "flick", "stanceKnee"] as const) assert.ok(Math.abs(a[k] - b[k]) < 0.05, `${k}: ${a[k]} against ${b[k]}`);
    // no 頭先: the highest bone but the eyes'; one leg short: no body
    assert.equal(walkBodyOf(bones.filter((b) => b.name !== "頭先"))!.height, 17.113);
    assert.equal(walkBodyOf(bones.filter((b) => b.name !== "右ひざ")), null);
});
