import assert from "node:assert/strict";
import { test } from "node:test";

import { DEFAULT_CONFIG } from "../src/shared/config.ts";
import {
    CARRIED_AFTER_SEC,
    CARRIED_END_SEC,
    CARRIED_SPEED,
    CATCH_RISE_SEC,
    caughtSeatLift,
    CHANGE_AFTER_MIN,
    changeDelay,
    DOCK_MIN_PX,
    EDGE_POSES,
    fitFor,
    FLING_SPEED,
    GRIP_HOLD_SEC,
    GROUND_ID,
    GROUND_SIT_AFTER_MIN,
    groundDelay,
    isLedgePose,
    LEDGE_ANSWER_MS,
    LEDGE_GRIP,
    LEDGE_HALF,
    LEDGE_POSE_LABELS,
    LEDGE_POSES,
    LEDGE_SPECS,
    type LedgeEnv,
    ledgeFit,
    LedgeMind,
    type LedgePose,
    LedgeRide,
    type LedgeRoom,
    nextPose,
    normalizeOnGround,
    normalizeOnWindow,
    ON_GROUND,
    ON_GROUND_LABELS,
    ON_WINDOW,
    ON_WINDOW_LABELS,
    overDock,
    placeOf,
    posesAt,
    RESIT_AFTER_MS,
    RIDE_FULL_SPEED,
    RISE_FROM,
    seatLift,
    SIT_AFTER_MS,
    SIT_RETRY_MS,
    sitDelay,
    toBodyFrame,
    TOP_AFTER_MIN,
    TOP_POSES,
    TOP_STAY_MIN,
    TOP_TUCK,
    topDelay,
    topStay,
    WAND_POSES,
    waysToSit
} from "../src/shared/ledge.ts";

/** A fixed sequence of "random" numbers, repeating */
const seq = (...xs: number[]) => {
    let i = 0;
    return () => xs[i++ % xs.length]!;
};

// a window 600 px wide whose top is at y = 300; the bottom of the screen (above the Dock) at 825
const room = (patch: Partial<LedgeRoom> = {}): LedgeRoom => ({ left: 200, right: 800, top: 300, mid: 500, half: 60, legs: 140, ground: 825, ...patch });
const env = (patch: Partial<LedgeEnv> = {}): LedgeEnv => ({ mode: "auto", able: true, free: true, visiting: false, on: { id: 7, room: room() }, ...patch });
// the window's top each way of sitting on top of it needs to each side of her middle (px), as the main process tells it
const halves: LedgeRoom["halves"] = { kneel: 70, duck: 90, squat: 75, profile: 150 };
const MIN = 60_000;

/** She came to stand on the window, sat down by herself and her page says she is seated (at 3000 ms) */
function seated(e: LedgeEnv = env(), random: () => number = seq(0)): LedgeMind {
    const m = new LedgeMind(random);
    m.tick(0, e);
    const cmd = m.tick(SIT_AFTER_MS[1], e);
    assert.equal(cmd?.do, "sit");
    const pose: LedgePose | null = cmd?.do === "sit" ? cmd.pose : null;
    m.report({ phase: "sitting", pose, id: 1 }, 2500);
    m.report({ phase: "seated", pose, id: 1 }, 3000);
    return m;
}

/** Asked to get up at `t`, her page says she is getting up, and is on her feet 0.9 s later: when that is */
function gotUp(m: LedgeMind, t: number): number {
    m.report({ phase: "rising", pose: m.pose, id: 9 }, t + 50);
    m.report({ phase: "off", pose: null, id: 9 }, t + 950);
    return t + 950;
}

/** …and she sat down again the way she was asked to: seated at `t` */
function satDown(m: LedgeMind, pose: LedgePose, t: number): void {
    m.report({ phase: "sitting", pose, id: 10 }, t - 1200);
    m.report({ phase: "seated", pose, id: 10 }, t);
}

test("the setting: as she likes by default, anything unknown is that too", () => {
    assert.equal(DEFAULT_CONFIG.onWindow, "auto");
    assert.equal(normalizeOnWindow("edge"), "edge");
    assert.equal(normalizeOnWindow("top"), "top");
    assert.equal(normalizeOnWindow("stand"), "stand");
    assert.equal(normalizeOnWindow("lap"), "auto");
    assert.equal(normalizeOnWindow(undefined), "auto");
    assert.deepEqual(ON_WINDOW.map((m) => ON_WINDOW_LABELS[m]), ["随她", "坐窗沿", "在顶上", "站着"]);
});

test("at the bottom of the screen: a setting of its own, as she likes by default, the same four choices", () => {
    assert.equal(DEFAULT_CONFIG.onGround, "auto");
    for (const m of ["auto", "edge", "top", "stand"] as const) assert.equal(normalizeOnGround(m), m);
    assert.equal(normalizeOnGround("lap"), "auto");
    assert.equal(normalizeOnGround(null), "auto");
    assert.deepEqual(ON_GROUND.map((m) => ON_GROUND_LABELS[m]), ["随她", "坐边上", "在地上", "站着"]);
});

test("sitting at the bottom of the screen her window goes above the Dock, only while she sits there and only over a Dock", () => {
    assert.equal(overDock(true, 70), true, "her legs hang in front of the Dock");
    assert.equal(overDock(true, DOCK_MIN_PX), true);
    // the Dock hidden (a few px of it, or none) or at a side of the screen: her legs go off the screen, the level stays
    assert.equal(overDock(true, DOCK_MIN_PX - 1), false);
    assert.equal(overDock(true, 0), false);
    // standing there, or sitting somewhere else
    assert.equal(overDock(false, 70), false);
});

test("the four ways of sitting on the edge are all there, each with both legs and both arms", () => {
    assert.deepEqual([...EDGE_POSES], ["side", "lean", "front", "knee"]);
    for (const p of EDGE_POSES) {
        const s = LEDGE_SPECS[p];
        const seat = s.seat;
        assert.ok(seat, `${p}: her clothes have a seat to lie on`);
        assert.equal(placeOf(p), "edge");
        assert.ok(s.hip.up > 0.5 && s.hip.up < 1.2, `${p}: her hips rest on the line, no gap under them`);
        assert.ok(s.hip.back > 0.5 && s.hip.back < seat.depth, `${p}: her hips are over the seat`);
        for (const side of ["L", "R"] as const) {
            assert.ok(s.legs[side] && s.arms[side], `${p}: ${side}`);
            assert.ok(s.arms[side].curl >= 0 && s.arms[side].curl <= 1);
            assert.ok(LEDGE_GRIP[side].wrist.of === "edge", "holding on, both hands are on the edge");
        }
        assert.deepEqual([...s.order].sort(), ["L", "R"]);
        assert.deepEqual([...s.armOrder].sort(), ["L", "R"]);
        assert.ok(seat.lead > 0, `${p}: the seat comes down with her`);
    }
    // a hand on the window's edge is right above its front, so the fingers hang in front of the window and are not cut off by it
    for (const p of EDGE_POSES) for (const side of ["L", "R"] as const) if (LEDGE_SPECS[p].arms[side].wrist.of === "edge") assert.equal(LEDGE_SPECS[p].arms[side].wrist.add[2], 0, `${p} ${side}`);
    assert.equal(isLedgePose("knee"), true);
    assert.equal(isLedgePose("kneel"), true);
    assert.equal(isLedgePose("lotus"), false);
});

test("the four ways of sitting on top of a window: all of her on it, nothing for her clothes to sit on, each says how wide it is", () => {
    assert.deepEqual([...TOP_POSES], ["kneel", "duck", "squat", "profile"]);
    assert.deepEqual([...LEDGE_POSES], [...EDGE_POSES, ...TOP_POSES, ...WAND_POSES]);
    assert.deepEqual([...posesAt("edge")], [...EDGE_POSES]);
    assert.deepEqual([...posesAt("top")], [...TOP_POSES]);
    for (const p of LEDGE_POSES) assert.ok(LEDGE_POSE_LABELS[p], `${p} has a name`);
    for (const p of TOP_POSES) {
        const s = LEDGE_SPECS[p];
        assert.equal(placeOf(p), "top");
        assert.equal(s.seat, undefined, `${p}: nothing of her is drawn below the window's line, so nothing has to hold her clothes up`);
        assert.ok(s.half !== undefined && s.half > LEDGE_HALF, `${p}: wider than her hips and a hand beside them`);
        assert.ok(s.hip.back > 1.5, `${p}: her hips are well behind the window's front edge`);
        for (const side of ["L", "R"] as const) {
            assert.ok(s.legs[side] && s.arms[side], `${p}: ${side}`);
            assert.notEqual(s.arms[side].wrist.of, "edge", `${p} ${side}: her hands are on herself, not on the window's edge`);
            assert.ok(!s.legs[side].swing, `${p} ${side}: her legs rest on the window`);
            assert.ok(s.arms[side].curl >= 0 && s.arms[side].curl <= 1);
        }
        assert.deepEqual([...s.order].sort(), ["L", "R"]);
        assert.deepEqual([...s.armOrder].sort(), ["L", "R"]);
    }
    // what is put away while she sits there: chains by bone name, each with the way it is laid
    assert.ok(TOP_TUCK.length > 0);
    for (const t of TOP_TUCK) {
        assert.doesNotThrow(() => new RegExp(t.bones));
        assert.ok(Math.hypot(...t.dir) > 0.5, t.bones);
    }
});

test("a direction as you see it, in her body's frame when she is turned on the edge", () => {
    const near = (a: number[], b: number[]) => a.every((v, i) => Math.abs(v - b[i]!) < 1e-9);
    assert.ok(near(toBodyFrame([0, -1, 0], 45), [0, -1, 0]), "straight down stays straight down");
    assert.ok(near(toBodyFrame([0, 0, -1], 0), [0, 0, -1]));
    // turned 90° toward her left (+X): what you see as toward you (-Z) is toward her own right (-X)
    assert.ok(near(toBodyFrame([0, 0, -1], 90), [-1, 0, 0]));
    assert.ok(near(toBodyFrame([1, 0, 0], 90), [0, 0, -1]));
});

test("she fits on a window that is wide enough and high enough above the bottom of the screen", () => {
    assert.deepEqual(ledgeFit(room()), { ok: true, shift: 0 });
    // near its left corner: a little along the edge, to where her hips and the hand beside them fit
    assert.deepEqual(ledgeFit(room({ mid: 215 })), { ok: true, shift: 45 });
    assert.deepEqual(ledgeFit(room({ mid: 790 })), { ok: true, shift: -50 });
    assert.deepEqual(ledgeFit(room({ left: 450, right: 560 })), { ok: false, why: "narrow" });
    assert.deepEqual(ledgeFit(room({ left: 440, right: 560 })), { ok: true, shift: 0 }, "just wide enough");
    assert.deepEqual(ledgeFit(room({ top: 700 })), { ok: false, why: "low" }, "her legs would hang past the bottom of the screen");
    assert.deepEqual(ledgeFit(room({ top: 685 })), { ok: true, shift: 0 });
});

test("on top of a window each way of sitting needs its own width of it, and the same height above the screen's bottom", () => {
    const r = room({ halves });
    assert.deepEqual(fitFor(r, "front"), { ok: true, shift: 0 }, "on the edge: as before");
    assert.deepEqual(fitFor(r, "profile"), { ok: true, shift: 0 });
    // near the window's left corner she moves further along for a way of sitting that lies wider
    assert.deepEqual(fitFor(room({ mid: 215, halves }), "side"), { ok: true, shift: 45 });
    assert.deepEqual(fitFor(room({ mid: 215, halves }), "kneel"), { ok: true, shift: 55 });
    assert.deepEqual(fitFor(room({ mid: 215, halves }), "profile"), { ok: true, shift: 135 });
    // a window 200 px wide: kneeling, sitting between her feet and squatting fit there, sitting sideways does not
    const narrow = room({ left: 400, right: 600, halves });
    assert.deepEqual(fitFor(narrow, "profile"), { ok: false, why: "narrow" });
    assert.deepEqual(waysToSit("top", narrow), {
        ways: [
            { pose: "kneel", shift: 0 },
            { pose: "duck", shift: 0 },
            { pose: "squat", shift: 0 }
        ],
        why: ""
    });
    assert.deepEqual(
        waysToSit("edge", narrow).ways.map((w) => w.pose),
        [...EDGE_POSES]
    );
    // 130 px wide: its edge holds her, its top does not
    const slim = room({ left: 435, right: 565, halves });
    assert.deepEqual(waysToSit("top", slim), { ways: [], why: "narrow" });
    assert.equal(waysToSit("edge", slim).ways.length, 4);
    // too low for her own window (the same one for the edge and the top): neither
    assert.deepEqual(waysToSit("top", room({ top: 700, halves })), { ways: [], why: "low" });
    assert.deepEqual(waysToSit("edge", room({ top: 700, halves })), { ways: [], why: "low" });
    // nothing told about a way of sitting: the edge's own width
    assert.deepEqual(fitFor(room({ left: 440, right: 560 }), "duck"), { ok: true, shift: 0 });
});

test("the next way of sitting is never the one she sits in", () => {
    for (const last of LEDGE_POSES) {
        for (const r of [0, 0.3, 0.6, 0.999]) {
            assert.notEqual(nextPose(last, () => r), last);
            assert.equal(placeOf(nextPose(last, () => r)), "edge", "on the edge, unless told otherwise");
            assert.notEqual(nextPose(last, () => r, TOP_POSES), last);
            assert.equal(placeOf(nextPose(last, () => r, TOP_POSES)), "top");
        }
    }
    assert.equal(nextPose(null, () => 0), "side");
    assert.equal(nextPose(null, () => 0.999), "knee");
    assert.equal(nextPose(null, () => 0, TOP_POSES), "kneel");
    assert.equal(nextPose(null, () => 0.999, TOP_POSES), "profile");
    assert.equal(nextPose("front", () => 0.5, ["front"]), "front", "only one to choose from");
    assert.ok(sitDelay(() => 0) === SIT_AFTER_MS[0] && sitDelay(() => 1) === SIT_AFTER_MS[1]);
    assert.ok(changeDelay(() => 0) === CHANGE_AFTER_MIN[0] * 60_000 && changeDelay(() => 1) === CHANGE_AFTER_MIN[1] * 60_000);
    assert.ok(topDelay(() => 0) === TOP_AFTER_MIN[0] * 60_000 && topDelay(() => 1) === TOP_AFTER_MIN[1] * 60_000);
    assert.ok(topStay(() => 0) === TOP_STAY_MIN[0] * 60_000 && topStay(() => 1) === TOP_STAY_MIN[1] * 60_000);
});

test("the seat under her clothes comes down with her; let go onto the edge, it comes up under her from below", () => {
    const seat = LEDGE_SPECS.front.seat;
    assert.ok(seat);
    assert.equal(seatLift(seat, 0), seat.lead, "standing: that far above where it ends up, under her skirt");
    assert.equal(seatLift(seat, 0.5), seat.lead / 2);
    assert.equal(seatLift(seat, 1), 0);
    assert.equal(seatLift(seat, 1.2), 0);
    // let go onto the edge: from well below, counted from when she was let go
    assert.equal(caughtSeatLift(0), -RISE_FROM);
    assert.equal(caughtSeatLift(-1), -RISE_FROM);
    assert.equal(caughtSeatLift(CATCH_RISE_SEC / 2), -RISE_FROM / 8, "fast at first: most of the way up at half time");
    assert.ok(caughtSeatLift(CATCH_RISE_SEC * 0.9) > -RISE_FROM / 500, "and slow as it arrives");
    assert.equal(caughtSeatLift(CATCH_RISE_SEC), 0);
    assert.equal(caughtSeatLift(CATCH_RISE_SEC + 1), 0);
});

test("every way of sitting on the edge is at its front, on a seat that comes down with her", () => {
    // what hangs from her hips hangs in front of the window and never has to get behind its face: sat down into,
    // changed into, or let go back onto the edge (she sits again the way she sat)
    for (const p of EDGE_POSES) {
        const seat = LEDGE_SPECS[p].seat;
        assert.ok(seat && seat.lead > 0, `${p}: its seat comes down with her`);
        assert.ok(LEDGE_SPECS[p].hip.back < 1.5 && LEDGE_SPECS[p].hip.back < seat.depth, `${p}: at the front of the edge, over the seat`);
    }
});

test("riding a window that moves: she leans against it, and holds on when it is flung", () => {
    const ride = new LedgeRide();
    const dt = 1 / 60;
    let r = ride.feed(dt, 0, 0);
    assert.deepEqual(r, { lean: 0, grip: false, startled: false, flung: false, carried: false, pace: 0 });
    // carried slowly to the right for a second: she leans to the left (against the movement), no grabbing
    for (let i = 0; i < 60; i++) r = ride.feed(dt, RIDE_FULL_SPEED / 2, 0);
    assert.ok(r.lean < -0.3 && r.lean > -0.7, `leans left: ${r.lean}`);
    assert.equal(r.grip, false);
    // it stops: she sways back upright
    for (let i = 0; i < 180; i++) r = ride.feed(dt, 0, 0);
    assert.ok(Math.abs(r.lean) < 0.02, `upright again: ${r.lean}`);
    // one short hop of the window (a look at the window list, 240 px in a tenth of a second for a girl 400 px tall) is no fling
    const hop = new LedgeRide();
    let grabbed = false;
    for (let i = 0; i < 6; i++) grabbed ||= hop.feed(dt, 6, 0).grip;
    for (let i = 0; i < 60; i++) grabbed ||= hop.feed(dt, 0, 0).grip;
    assert.equal(grabbed, false);
    // flung: fast for a third of a second
    const flung = new LedgeRide();
    let flings = 0;
    let last = flung.feed(dt, 0, 0);
    for (let i = 0; i < 20; i++) {
        last = flung.feed(dt, FLING_SPEED * 2.5, 0);
        if (last.flung) flings++;
    }
    assert.equal(flings, 1, "told once");
    assert.ok(last.grip && last.startled);
    // she holds on a moment after it stops, then lets go
    for (let i = 0; i < 30; i++) last = flung.feed(dt, 0, 0);
    assert.equal(last.grip, true);
    for (let i = 0; i < Math.ceil((GRIP_HOLD_SEC + 1) * 60); i++) last = flung.feed(dt, 0, 0);
    assert.deepEqual([last.grip, last.startled], [false, false]);
    // up and down counts too
    const up = new LedgeRide();
    let g = false;
    for (let i = 0; i < 20; i++) g ||= up.feed(dt, 0, -FLING_SPEED * 2.5).grip;
    assert.equal(g, true);
    // shaken left and right: it gets nowhere, but it is fast, and she holds on (and hardly leans either way)
    const shaken = new LedgeRide();
    let held = false;
    let leant = 0;
    for (let i = 0; i < 90; i++) {
        const out = shaken.feed(dt, Math.floor(i / 6) % 2 ? -FLING_SPEED * 2 : FLING_SPEED * 2, 0);
        held ||= out.grip;
        leant = Math.max(leant, Math.abs(out.lean));
    }
    assert.equal(held, true);
    assert.ok(leant < 1.3);
    // dragged briskly but steadily (1.8 of her heights a second, seen as a burst for each look at the windows): no fling
    const brisk = new LedgeRide();
    let most = 0;
    for (let i = 0; i < 240; i++) most = Math.max(most, brisk.feed(dt, i % 15 < 6 ? 4.5 : 0, 0).pace);
    assert.ok(most > 1.6 && most < FLING_SPEED, `a brisk drag reads as about its speed: ${most.toFixed(2)}`);
});

test("riding with long frames (a page that is slow to draw): her lean stays a number, as wide as with short ones", () => {
    // carried hard to the right for a second, then left alone for two: once at 60 frames a second, once at 4
    const widest = (dt: number): { most: number; end: number } => {
        const ride = new LedgeRide();
        let most = 0;
        let end = 0;
        for (let t = 0; t < 1; t += dt) most = Math.max(most, Math.abs(ride.feed(dt, RIDE_FULL_SPEED * 2, 0).lean));
        for (let t = 0; t < 2; t += dt) {
            end = ride.feed(dt, 0, 0).lean;
            assert.ok(Number.isFinite(end), `a number at ${dt} s a frame`);
            most = Math.max(most, Math.abs(end));
        }
        return { most, end };
    };
    const short = widest(1 / 60);
    const long = widest(0.25);
    assert.ok(long.most <= short.most + 0.05, `no wider swing with long frames: ${long.most.toFixed(3)} vs ${short.most.toFixed(3)}`);
    assert.ok(Math.abs(long.end) < 0.02 && Math.abs(short.end) < 0.02, `upright again: ${long.end.toFixed(3)}, ${short.end.toFixed(3)}`);
});

test("a window carried somewhere with her on it is told once a drag, a little after it set off; flung, it is no ride", () => {
    const dt = 1 / 60;
    const frames = (sec: number): number => Math.round(sec * 60);
    /** Feeds `sec` of the window going at `v` (her heights a second); how many frames said "carried" */
    const go = (ride: LedgeRide, sec: number, v: number): number => {
        let told = 0;
        for (let i = 0; i < frames(sec); i++) if (ride.feed(dt, v, 0).carried) told++;
        return told;
    };
    // a steady drag at a third of her height a second: nothing for the first moments, then told once, however long it goes on
    const ride = new LedgeRide();
    assert.equal(go(ride, CARRIED_AFTER_SEC * 0.8, 0.35), 0, "not at once");
    assert.equal(go(ride, 1, 0.35), 1, "once it has gone on for a moment");
    assert.equal(go(ride, 5, 0.35), 0, "and not again in the same drag");
    // a pause shorter than the drag's end is the same drag; a longer one ends it, and the next drag is told again
    assert.equal(go(ride, CARRIED_END_SEC * 0.5, 0), 0);
    assert.equal(go(ride, 2, 0.35), 0, "the same drag after a short pause");
    assert.equal(go(ride, CARRIED_END_SEC + 1, 0), 0);
    assert.equal(go(ride, 2, 0.35), 1, "another drag");
    // a nudge (the window moved for a quarter of a second) is not a ride; nor is a window that creeps
    const nudged = new LedgeRide();
    assert.equal(go(nudged, 0.25, 0.8) + go(nudged, 2, 0), 0);
    const creeping = new LedgeRide();
    assert.equal(go(creeping, 5, CARRIED_SPEED * 0.6), 0);
    // up and down counts as much as sideways
    const lifted = new LedgeRide();
    let told = 0;
    for (let i = 0; i < frames(2); i++) if (lifted.feed(dt, 0, 0.4).carried) told++;
    assert.equal(told, 1);
    // flung at the start of a drag: she holds on, and the rest of that drag is not told as a ride
    const flung = new LedgeRide();
    let flings = 0;
    let rides = 0;
    for (let i = 0; i < frames(0.4); i++) {
        const r = flung.feed(dt, FLING_SPEED * 2.5, 0);
        if (r.flung) flings++;
        if (r.carried) rides++;
    }
    rides += go(flung, 3, 0.5);
    assert.deepEqual([flings, rides], [1, 0]);
    // … but the next drag, after it has come to rest, is
    assert.equal(go(flung, CARRIED_END_SEC + 2, 0), 0);
    assert.equal(go(flung, 2, 0.5), 1);
    // forgotten with everything else when she gets up
    const again = new LedgeRide();
    assert.equal(go(again, 2, 0.35), 1);
    again.reset();
    assert.equal(go(again, 2, 0.35), 1);
});

test("she sits down a moment after she came to stand still on a window", () => {
    const mind = new LedgeMind(seq(0.5));
    const delay = sitDelay(() => 0.5);
    assert.equal(mind.tick(0, env()), null, "just got there");
    assert.equal(mind.tick(delay - 1, env()), null);
    const cmd = mind.tick(delay, env());
    assert.deepEqual(cmd, { do: "sit", pose: nextPose(null, () => 0.5), shift: 0 });
    assert.equal(mind.state, "asked");
    assert.equal(mind.busy, true);
    assert.equal(mind.tick(delay + 250, env()), null, "waiting for her page");
    mind.report({ phase: "sitting", pose: "front", id: 1 }, delay + 300);
    assert.deepEqual([mind.state, mind.down, mind.busy], ["sitting", true, true]);
    mind.report({ phase: "seated", pose: "front", id: 1 }, delay + 1500);
    assert.deepEqual([mind.state, mind.down, mind.busy], ["seated", true, false]);
});

test("she does not sit down while the window moves, while she is busy, or where she does not fit", () => {
    const mind = new LedgeMind(seq(0));
    const delay = SIT_AFTER_MS[0];
    mind.tick(0, env());
    // the window moves under her: the wait starts again each time
    assert.equal(mind.tick(900, env({ on: { id: 7, room: room({ left: 210, right: 810, mid: 510 }) } })), null);
    assert.equal(mind.tick(900 + delay - 1, env({ on: { id: 7, room: room({ left: 210, right: 810, mid: 510 }) } })), null);
    // carried, falling, walking; walking up to you; the setting; a model that cannot sit; the bottom of the screen
    for (const e of [env({ free: false }), env({ visiting: true }), env({ mode: "stand" }), env({ able: false }), env({ on: null })]) {
        const m = new LedgeMind(seq(0));
        m.tick(0, e);
        assert.equal(m.tick(60_000, e), null);
        assert.equal(m.state, "off");
    }
    // too narrow, too low: she stands there, and it says why
    for (const [r, why] of [[room({ left: 460, right: 540 }), "narrow"], [room({ top: 760 }), "low"]] as const) {
        const m = new LedgeMind(seq(0));
        const e = env({ on: { id: 7, room: r } });
        m.tick(0, e);
        assert.equal(m.tick(delay, e), null);
        assert.deepEqual([m.state, m.why], ["off", why]);
    }
    // near a corner she sits a little further along
    const corner = new LedgeMind(seq(0));
    const e = env({ on: { id: 7, room: room({ mid: 220 }) } });
    corner.tick(0, e);
    assert.deepEqual(corner.tick(delay, e), { do: "sit", pose: "side", shift: 40 });
});

test("at the bottom of the screen she sits down only after standing still there a minute or two; a walk starts the wait again", () => {
    // the line her feet are on, the screen's width long; under it the Dock or nothing, never too low for her legs
    const ground = (patch: Partial<LedgeRoom> = {}) => ({ id: GROUND_ID, room: room({ left: 0, right: 1710, top: 1040, mid: 1500, ground: Infinity, ...patch }), ground: true });
    assert.deepEqual(GROUND_SIT_AFTER_MIN, [1, 2]);
    const delay = groundDelay(() => 0.5);
    assert.equal(delay, 1.5 * MIN);
    const mind = new LedgeMind(seq(0.5));
    assert.equal(mind.tick(0, env({ on: ground() })), null, "just got there");
    assert.equal(mind.tick(SIT_AFTER_MS[1], env({ on: ground() })), null, "not as soon as on a window");
    // she walked a little: the wait starts again from there
    assert.equal(mind.tick(MIN, env({ on: ground({ mid: 1300 }) })), null);
    assert.equal(mind.tick(MIN + delay - 1, env({ on: ground({ mid: 1300 }) })), null);
    const cmd = mind.tick(MIN + delay, env({ on: ground({ mid: 1300 }) }));
    assert.deepEqual(cmd, { do: "sit", pose: nextPose(null, () => 0.5), shift: 0 });
    assert.equal(mind.why, "");
    // 「在屏幕底」站着 (the main process gives that setting there): she never sits down there
    const stands = new LedgeMind(seq(0.5));
    stands.tick(0, env({ mode: "stand", on: ground() }));
    assert.equal(stands.tick(10 * MIN, env({ mode: "stand", on: ground() })), null);
    assert.equal(stands.state, "off");
    // in a corner of the screen she sits a little further in, as on a window
    const corner = new LedgeMind(seq(0));
    corner.tick(0, env({ on: ground({ mid: 1690 }) }));
    const moved = corner.tick(GROUND_SIT_AFTER_MIN[0] * MIN, env({ on: ground({ mid: 1690 }) }));
    assert.ok(moved?.do === "sit" && moved.shift < 0, JSON.stringify(moved));
    // a test can make the wait short
    const quick = new LedgeMind(seq(0.5));
    quick.groundWait = 500;
    quick.tick(0, env({ on: ground() }));
    assert.equal(quick.tick(499, env({ on: ground() })), null);
    assert.equal(quick.tick(500, env({ on: ground() }))?.do, "sit");
});

test("refused (the input bar is open, no room yet): she tries again a little later", () => {
    const mind = new LedgeMind(seq(0));
    const delay = SIT_AFTER_MS[0];
    mind.tick(0, env());
    assert.equal(mind.tick(delay, env())?.do, "sit");
    mind.report({ phase: "off", pose: null, id: 1, refused: "输入栏开着" }, delay + 50);
    assert.equal(mind.state, "off");
    // the wait for standing still starts again, and the retry time has to pass too
    assert.equal(mind.tick(delay + 100, env()), null);
    assert.equal(mind.tick(delay + 100 + delay, env()), null, "still too soon after the refusal");
    assert.equal(mind.tick(delay + 50 + SIT_RETRY_MS, env())?.do, "sit");
});

test("seated, she sits some other way every few minutes, but not while she is walking up to you", () => {
    const mind = new LedgeMind(seq(0));
    mind.tick(0, env());
    mind.tick(SIT_AFTER_MS[0], env());
    mind.report({ phase: "sitting", pose: "side", id: 1 }, 2000);
    mind.report({ phase: "seated", pose: "side", id: 1 }, 3000);
    const due = 3000 + CHANGE_AFTER_MIN[0] * 60_000;
    assert.equal(mind.tick(due - 1, env()), null);
    assert.equal(mind.tick(due, env({ visiting: true })), null);
    const cmd = mind.tick(due, env());
    assert.equal(cmd?.do, "pose");
    assert.notEqual(cmd?.do === "pose" && cmd.pose, "side");
    assert.equal(mind.tick(due + 1000, env()), null, "then not again for a while");
    assert.equal(mind.state, "seated");
});

test("she gets up when the setting says stand, the window gets too narrow or too low, or she is no longer on one", () => {
    assert.deepEqual(seated().tick(4000, env({ mode: "stand" })), { do: "stand", why: "setting" });
    assert.deepEqual(seated().tick(4000, env({ on: null })), { do: "stand", why: "nowhere" });
    assert.deepEqual(seated().tick(4000, env({ on: { id: 7, room: room({ left: 470, right: 530 }) } })), { do: "stand", why: "narrow" });
    assert.deepEqual(seated().tick(4000, env({ on: { id: 7, room: room({ top: 750 }) } })), { do: "stand", why: "low" });
    // the window moves, or narrows but still holds her: she stays (she is moved along it)
    assert.equal(seated().tick(4000, env({ on: { id: 7, room: room({ left: 380, right: 620, mid: 400 }) } })), null);
    // carried, falling, hidden: her page lets go of the pose by itself
    const carried = seated();
    assert.equal(carried.tick(4000, env({ free: false, on: null })), null);
    carried.report({ phase: "off", pose: null, id: 0 }, 4100);
    assert.equal(carried.state, "off");
    // told to get up, a "seated" that was still on its way does not undo it; "off" does end it
    const m = seated();
    assert.equal(m.tick(4000, env({ mode: "stand" }))?.do, "stand");
    m.report({ phase: "seated", pose: "side", id: 1 }, 4010);
    assert.equal(m.state, "rising");
    assert.equal(m.tick(4200, env({ mode: "stand" })), null);
    m.report({ phase: "rising", pose: "side", id: 2 }, 4300);
    m.report({ phase: "off", pose: null, id: 2 }, 5000);
    assert.equal(m.state, "off");
    assert.equal(m.tick(60_000, env({ mode: "stand" })), null, "and she stays standing");
});

test("got up for a walk or a motion: she sits down again afterwards, not before the hold is over", () => {
    const mind = new LedgeMind(seq(0));
    mind.tick(0, env());
    mind.tick(SIT_AFTER_MS[0], env());
    mind.report({ phase: "seated", pose: "side", id: 1 }, 3000);
    mind.standing(5000);
    assert.equal(mind.state, "rising");
    mind.hold(5000, 4000);
    mind.report({ phase: "off", pose: null, id: 2 }, 5900);
    // walking: not free
    assert.equal(mind.tick(6000, env({ free: false })), null);
    // back on the window, standing still: the hold first, then the usual moment
    assert.equal(mind.tick(7000, env()), null);
    assert.equal(mind.tick(7000 + SIT_AFTER_MS[0], env()), null, "the hold is not over");
    const cmd = mind.tick(9001, env());
    assert.equal(cmd?.do, "sit");
    assert.notEqual(cmd?.do === "sit" && cmd.pose, "side", "another way than last time");
});

test("her page never answers: everything off, and she starts over", () => {
    const mind = new LedgeMind(seq(0));
    mind.tick(0, env());
    mind.tick(SIT_AFTER_MS[0], env());
    assert.equal(mind.tick(SIT_AFTER_MS[0] + LEDGE_ANSWER_MS - 1, env()), null);
    assert.deepEqual(mind.tick(SIT_AFTER_MS[0] + LEDGE_ANSWER_MS, env()), { do: "reset" });
    assert.equal(mind.state, "off");
    // a page that starts again (another model) forgets where she was
    const m = new LedgeMind(seq(0));
    m.tick(0, env());
    m.tick(SIT_AFTER_MS[0], env());
    m.report({ phase: "seated", pose: "side", id: 1 }, 3000);
    m.forget();
    assert.deepEqual([m.state, m.down], ["off", false]);
    // a test asks her to sit now
    assert.deepEqual(m.ask(0, 12, "knee"), { do: "sit", pose: "knee", shift: 12 });
    assert.equal(m.state, "asked");
});

test("always on the edge she never climbs up; always on top she sits down there, and stands where it has no room for her", () => {
    // 坐窗沿: from one way of sitting on the edge straight to the next, however long she is left alone
    const e = env({ mode: "edge" });
    const edge = seated(e);
    let t = 3000;
    for (let i = 0; i < 20; i++) {
        t += CHANGE_AFTER_MIN[1] * MIN;
        const cmd = edge.tick(t, e);
        assert.equal(cmd?.do, "pose");
        assert.equal(cmd?.do === "pose" && placeOf(cmd.pose), "edge");
    }
    // 在顶上: she sits down on top of it
    const up = env({ mode: "top" });
    const top = new LedgeMind(seq(0));
    top.tick(0, up);
    assert.deepEqual(top.tick(SIT_AFTER_MS[0], up), { do: "sit", pose: "kneel", shift: 0 });
    // …near a corner, further along than she would for its edge
    const corner = new LedgeMind(seq(0.999));
    const at = env({ mode: "top", on: { id: 7, room: room({ mid: 220, halves }) } });
    corner.tick(0, at);
    assert.deepEqual(corner.tick(SIT_AFTER_MS[1], at), { do: "sit", pose: "profile", shift: 130 });
    // …on a window whose top is too narrow for any of the four, though its edge would hold her: she stands, and it says why
    const slim = env({ mode: "top", on: { id: 7, room: room({ left: 435, right: 565, halves }) } });
    const m = new LedgeMind(seq(0));
    m.tick(0, slim);
    assert.equal(m.tick(SIT_AFTER_MS[0], slim), null);
    assert.deepEqual([m.state, m.why], ["off", "narrow"]);
    // …where only some of them fit, one of those
    const some = env({ mode: "top", on: { id: 7, room: room({ left: 400, right: 600, halves }) } });
    for (const r of [0, 0.5, 0.999]) {
        const one = new LedgeMind(seq(r));
        one.tick(0, some);
        const cmd = one.tick(SIT_AFTER_MS[1], some);
        assert.ok(cmd?.do === "sit" && ["kneel", "duck", "squat"].includes(cmd.pose), `${r}: ${JSON.stringify(cmd)}`);
    }
    // a model that cannot sit on top of a window (her page says so): on its edge, whatever the setting
    const no = env({ mode: "top", top: false });
    const cannot = new LedgeMind(seq(0));
    cannot.tick(0, no);
    assert.deepEqual(cannot.tick(SIT_AFTER_MS[0], no), { do: "sit", pose: "side", shift: 0 });
    cannot.report({ phase: "seated", pose: "side", id: 1 }, 3000);
    assert.equal(cannot.tick(3000 + TOP_AFTER_MIN[1] * MIN, env({ top: false }))?.do, "pose", "and she stays there when left alone");
});

test("as she likes: left alone on the edge for a while she gets up and sits down again on top, and later back on the edge", () => {
    const e = env();
    const mind = seated(e);
    assert.equal(mind.pose, "side");
    const after = 3000 + TOP_AFTER_MIN[0] * MIN;
    // until then: some other way of sitting on the edge every few minutes, as before
    assert.deepEqual(mind.tick(after - 1, e), { do: "pose", pose: "lean" });
    assert.equal(mind.again, false);
    // then up onto the top: on her feet first (her legs would go through the window otherwise)
    assert.deepEqual(mind.tick(after, e), { do: "stand", why: "change" });
    assert.deepEqual([mind.state, mind.again], ["rising", true]);
    const stood = gotUp(mind, after);
    assert.deepEqual([mind.state, mind.again], ["off", true], "on her feet only to sit down again: her window keeps its room");
    assert.equal(mind.tick(stood + RESIT_AFTER_MS - 1, e), null);
    assert.deepEqual(mind.tick(stood + RESIT_AFTER_MS, e), { do: "sit", pose: "kneel", shift: 0 }, "without waiting for all to be still again");
    assert.deepEqual([mind.state, mind.again], ["asked", false]);
    const onTop = stood + 3000;
    satDown(mind, "kneel", onTop);
    assert.deepEqual([mind.state, mind.pose, mind.edgePose], ["seated", "kneel", "lean"]);
    // she stays up there for a while, the same way, whether or not anyone talks to her
    const back = onTop + TOP_STAY_MIN[0] * MIN;
    assert.equal(mind.tick(back - 1, env({ attendedAt: back - 2 })), null);
    assert.equal(mind.tick(back, env({ visiting: true })), null, "not while she is walking up to you");
    // and then back onto the edge, again by way of her feet
    assert.deepEqual(mind.tick(back, e), { do: "stand", why: "change" });
    const again = gotUp(mind, back);
    const cmd = mind.tick(again + RESIT_AFTER_MS, e);
    assert.deepEqual(cmd, { do: "sit", pose: "side", shift: 0 });
    satDown(mind, "side", again + 3000);
    // from there the whole wait starts over
    assert.equal(mind.tick(again + 3000 + TOP_AFTER_MIN[0] * MIN - 1, e)?.do, "pose");
    assert.deepEqual(mind.tick(again + 3000 + TOP_AFTER_MIN[0] * MIN, e), { do: "stand", why: "change" });
});

test("as she likes: talked to, touched or carried, the wait for climbing up starts again; no room up there, she stays on the edge", () => {
    const mind = seated();
    const noticed = 3000 + 10 * MIN;
    const e = env({ attendedAt: noticed });
    assert.equal(mind.tick(3000 + TOP_AFTER_MIN[0] * MIN, e)?.do, "pose", "not yet: she was talked to five minutes ago");
    assert.equal(mind.tick(noticed + TOP_AFTER_MIN[0] * MIN - 1, e)?.do, "pose");
    assert.deepEqual(mind.tick(noticed + TOP_AFTER_MIN[0] * MIN, e), { do: "stand", why: "change" });
    // (a test can have her left alone that long at once, whenever she was last noticed)
    const aged = seated();
    assert.equal(aged.tick(4000, env({ attendedAt: 3900 })), null);
    aged.age(TOP_AFTER_MIN[1] * MIN);
    assert.deepEqual(aged.tick(4000, env({ attendedAt: 3900 })), { do: "stand", why: "change" });
    // the window's top has no room for her: she stays where she is, and thinks of it again as long after
    const slim = env({ on: { id: 7, room: room({ left: 435, right: 565, halves }) } });
    const stay = seated(slim);
    const due = 3000 + TOP_AFTER_MIN[0] * MIN;
    assert.equal(stay.tick(due, slim), null);
    assert.deepEqual([stay.state, stay.again], ["seated", false]);
    assert.equal(stay.tick(due + 1000, slim)?.do, "pose", "on the edge as before");
    assert.equal(stay.tick(due + TOP_AFTER_MIN[0] * MIN - 1, slim)?.do, "pose");
    assert.equal(stay.tick(due + TOP_AFTER_MIN[0] * MIN, slim), null, "she looks again, and still not");
    // the window got narrower while she was getting up to climb onto it: she sits back down on its edge
    const shrunk = seated();
    assert.deepEqual(shrunk.tick(due, env()), { do: "stand", why: "change" });
    const stood = gotUp(shrunk, due);
    assert.equal(shrunk.tick(stood + RESIT_AFTER_MS, slim), null, "it moved under her: she waits for all to be still, as when she first came");
    assert.equal(shrunk.again, false);
    const cmd = shrunk.tick(stood + RESIT_AFTER_MS + SIT_AFTER_MS[1], slim);
    assert.ok(cmd?.do === "sit" && placeOf(cmd.pose) === "edge", JSON.stringify(cmd));
});

test("always on top: she sits some other way there now and then, getting up in between; one way only, she stays in it", () => {
    const e = env({ mode: "top" });
    const mind = seated(e);
    assert.equal(mind.pose, "kneel");
    const due = 3000 + TOP_STAY_MIN[0] * MIN;
    assert.equal(mind.tick(due - 1, e), null);
    assert.deepEqual(mind.tick(due, e), { do: "stand", why: "change" });
    assert.equal(mind.again, true);
    const stood = gotUp(mind, due);
    assert.equal(mind.tick(stood + RESIT_AFTER_MS - 1, e), null);
    assert.deepEqual(mind.tick(stood + RESIT_AFTER_MS, e), { do: "sit", pose: "duck", shift: 0 });
    satDown(mind, "duck", stood + 3000);
    // and so on, never down to the edge
    let t = stood + 3000;
    for (let i = 0; i < 6; i++) {
        t += TOP_STAY_MIN[1] * MIN;
        assert.deepEqual(mind.tick(t, e), { do: "stand", why: "change" });
        const up = gotUp(mind, t);
        const cmd = mind.tick(up + RESIT_AFTER_MS, e);
        assert.ok(cmd?.do === "sit" && placeOf(cmd.pose) === "top", JSON.stringify(cmd));
        t = up + 3000;
        satDown(mind, cmd.pose, t);
    }
    // only kneeling fits on this one (145 px wide): she stays as she is
    const tight = env({ mode: "top", on: { id: 7, room: room({ left: 428, right: 573, halves }) } });
    const only = seated(tight);
    assert.equal(only.pose, "kneel");
    assert.equal(only.tick(due, tight), null);
    assert.deepEqual([only.state, only.again], ["seated", false]);
});

test("the setting changes while she sits: she gets up and sits down again where it says", () => {
    // on the edge, told 在顶上: up onto the top at once
    const a = seated(env({ mode: "edge" }));
    assert.deepEqual(a.tick(4000, env({ mode: "top" })), { do: "stand", why: "change" });
    const up = gotUp(a, 4000);
    const cmd = a.tick(up + RESIT_AFTER_MS, env({ mode: "top" }));
    assert.ok(cmd?.do === "sit" && placeOf(cmd.pose) === "top", JSON.stringify(cmd));
    // on top, told 坐窗沿: down onto the edge at once
    const b = seated(env({ mode: "top" }));
    assert.deepEqual(b.tick(4000, env({ mode: "edge" })), { do: "stand", why: "change" });
    const down = gotUp(b, 4000);
    const back = b.tick(down + RESIT_AFTER_MS, env({ mode: "edge" }));
    assert.ok(back?.do === "sit" && placeOf(back.pose) === "edge", JSON.stringify(back));
    // on top, told 随她: she stays until her time up there is over
    const c = seated(env({ mode: "top" }));
    assert.equal(c.tick(4000, env()), null);
    assert.deepEqual(c.tick(3000 + TOP_STAY_MIN[0] * MIN, env()), { do: "stand", why: "change" });
    // on the edge of a window whose top has no room for her, told 在顶上: on her feet, and she stays standing
    const slim = (mode: LedgeEnv["mode"]) => env({ mode, on: { id: 7, room: room({ left: 435, right: 565, halves }) } });
    const d = seated(slim("edge"));
    assert.deepEqual(d.tick(4000, slim("top")), { do: "stand", why: "narrow" });
    assert.equal(d.again, false);
    const stood = gotUp(d, 4000);
    assert.equal(d.tick(stood + 100, slim("top")), null);
    assert.equal(d.tick(stood + 60_000, slim("top")), null);
    assert.deepEqual([d.state, d.why], ["off", "narrow"]);
    // on top, sitting sideways, and the window gets too narrow for that: up, and down again some way that fits
    const wide = env({ mode: "top", on: { id: 7, room: room({ halves }) } });
    const less = env({ mode: "top", on: { id: 7, room: room({ left: 400, right: 600, halves }) } });
    const f = seated(wide, seq(0.999));
    assert.equal(f.pose, "profile");
    assert.deepEqual(f.tick(4000, less), { do: "stand", why: "narrow" });
    const then = gotUp(f, 4000);
    assert.equal(f.tick(then + 100, less), null);
    const next = f.tick(then + 100 + SIT_AFTER_MS[1], less);
    assert.ok(next?.do === "sit" && next.pose === "squat", JSON.stringify(next));
});

test("getting up to sit down again is dropped when something else comes first", () => {
    const e = env({ mode: "top" });
    const due = 3000 + TOP_STAY_MIN[0] * MIN;
    // told to get up for a walk meanwhile: that comes first
    const walk = seated(e);
    assert.equal(walk.tick(due, e)?.do, "stand");
    walk.standing(due + 100);
    assert.equal(walk.again, false);
    // picked up while on her feet in between: nothing is left of it
    const carried = seated(e);
    assert.equal(carried.tick(due, e)?.do, "stand");
    const stood = gotUp(carried, due);
    assert.equal(carried.again, true);
    assert.equal(carried.tick(stood + 100, env({ mode: "top", free: false })), null);
    assert.equal(carried.again, false);
    // her page could not sit her down again just then: she tries again later, like any other time
    const refused = seated(e);
    assert.equal(refused.tick(due, e)?.do, "stand");
    const up = gotUp(refused, due);
    assert.equal(refused.tick(up + RESIT_AFTER_MS, e)?.do, "sit");
    refused.report({ phase: "off", pose: null, id: 3, refused: "输入栏开着" }, up + RESIT_AFTER_MS + 50);
    assert.deepEqual([refused.state, refused.again], ["off", false]);
    assert.equal(refused.tick(up + RESIT_AFTER_MS + 100, e), null);
    assert.equal(refused.tick(up + RESIT_AFTER_MS + 50 + SIT_RETRY_MS, e)?.do, "sit");
    // her page never says she is up: everything off, as for any other request
    const silent = seated(e);
    assert.equal(silent.tick(due, e)?.do, "stand");
    assert.deepEqual(silent.tick(due + LEDGE_ANSWER_MS, e), { do: "reset" });
    assert.deepEqual([silent.state, silent.again], ["off", false]);
});

test("let go in front of a window with her legs over its edge, she is caught the way she last sat on an edge", () => {
    const mind = new LedgeMind(seq(0));
    assert.equal(mind.edgePose, "side", "never sat on one: the first way");
    mind.ask(0, 0, "front");
    mind.report({ phase: "seated", pose: "front", id: 1 }, 1500);
    assert.deepEqual([mind.pose, mind.edgePose], ["front", "front"]);
    mind.report({ phase: "off", pose: null, id: 0 }, 2000);
    assert.equal(mind.edgePose, "front");
    // on top now: from below there is no top to land on, so it is the edge again, as she sat there
    mind.ask(3000, 0, "squat");
    mind.report({ phase: "seated", pose: "squat", id: 2 }, 4500);
    assert.deepEqual([mind.pose, mind.edgePose], ["squat", "front"]);
    mind.report({ phase: "off", pose: null, id: 0 }, 5000);
    assert.deepEqual(mind.ask(5200, 0, mind.edgePose), { do: "sit", pose: "front", shift: 0 });
    // a page that starts again forgets where she was, not how she likes to sit
    mind.forget();
    assert.equal(mind.edgePose, "front");
});
