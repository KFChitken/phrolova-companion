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
    FLING_SPEED,
    GRIP_HOLD_SEC,
    isLedgePose,
    LEDGE_ANSWER_MS,
    LEDGE_GRIP,
    LEDGE_POSES,
    LEDGE_SPECS,
    type LedgeEnv,
    ledgeFit,
    LedgeMind,
    LedgeRide,
    type LedgeRoom,
    nextPose,
    normalizeOnWindow,
    ON_WINDOW,
    ON_WINDOW_LABELS,
    RIDE_FULL_SPEED,
    RISE_FROM,
    seatLift,
    SIT_AFTER_MS,
    SIT_RETRY_MS,
    sitDelay,
    toBodyFrame
} from "../src/shared/ledge.ts";

/** A fixed sequence of "random" numbers, repeating */
const seq = (...xs: number[]) => {
    let i = 0;
    return () => xs[i++ % xs.length]!;
};

// a window 600 px wide whose top is at y = 300; the bottom of the screen (above the Dock) at 825
const room = (patch: Partial<LedgeRoom> = {}): LedgeRoom => ({ left: 200, right: 800, top: 300, mid: 500, half: 60, legs: 140, ground: 825, ...patch });
const env = (patch: Partial<LedgeEnv> = {}): LedgeEnv => ({ mode: "auto", able: true, free: true, visiting: false, on: { id: 7, room: room() }, ...patch });

test("the setting: as she likes by default, anything unknown is that too", () => {
    assert.equal(DEFAULT_CONFIG.onWindow, "auto");
    assert.equal(normalizeOnWindow("edge"), "edge");
    assert.equal(normalizeOnWindow("stand"), "stand");
    assert.equal(normalizeOnWindow("top"), "auto", "on top of the window comes in a later step");
    assert.equal(normalizeOnWindow(undefined), "auto");
    assert.deepEqual(ON_WINDOW.map((m) => ON_WINDOW_LABELS[m]), ["随她", "坐窗沿", "站着"]);
});

test("the four ways of sitting are all there, each with both legs and both arms", () => {
    assert.deepEqual([...LEDGE_POSES], ["side", "lean", "front", "knee"]);
    for (const p of LEDGE_POSES) {
        const s = LEDGE_SPECS[p];
        assert.ok(s.hip.up > 0.5 && s.hip.up < 1.2, `${p}: her hips rest on the line, no gap under them`);
        assert.ok(s.hip.back > 0.5 && s.hip.back < s.seat.depth, `${p}: her hips are over the seat`);
        for (const side of ["L", "R"] as const) {
            assert.ok(s.legs[side] && s.arms[side], `${p}: ${side}`);
            assert.ok(s.arms[side].curl >= 0 && s.arms[side].curl <= 1);
            assert.ok(LEDGE_GRIP[side].wrist.of === "edge", "holding on, both hands are on the edge");
        }
        assert.deepEqual([...s.order].sort(), ["L", "R"]);
        assert.deepEqual([...s.armOrder].sort(), ["L", "R"]);
        assert.ok(s.seat.lead > 0, `${p}: the seat comes down with her`);
    }
    // a hand on the window's edge is right above its front, so the fingers hang in front of the window and are not cut off by it
    for (const p of LEDGE_POSES) for (const side of ["L", "R"] as const) if (LEDGE_SPECS[p].arms[side].wrist.of === "edge") assert.equal(LEDGE_SPECS[p].arms[side].wrist.add[2], 0, `${p} ${side}`);
    assert.equal(isLedgePose("knee"), true);
    assert.equal(isLedgePose("kneel"), false);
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

test("the next way of sitting is never the one she sits in", () => {
    for (const last of LEDGE_POSES) for (const r of [0, 0.3, 0.6, 0.999]) assert.notEqual(nextPose(last, () => r), last);
    assert.equal(nextPose(null, () => 0), "side");
    assert.equal(nextPose(null, () => 0.999), "knee");
    assert.equal(nextPose("front", () => 0.5, ["front"]), "front", "only one to choose from");
    assert.ok(sitDelay(() => 0) === SIT_AFTER_MS[0] && sitDelay(() => 1) === SIT_AFTER_MS[1]);
    assert.ok(changeDelay(() => 0) === CHANGE_AFTER_MIN[0] * 60_000 && changeDelay(() => 1) === CHANGE_AFTER_MIN[1] * 60_000);
});

test("the seat under her clothes comes down with her; let go onto the edge, it comes up under her from below", () => {
    const seat = LEDGE_SPECS.front.seat;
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

test("every way of sitting is at the front of the edge, on a seat that comes down with her", () => {
    // what hangs from her hips hangs in front of the window and never has to get behind its face: sat down into,
    // changed into, or let go back onto the edge (she sits again the way she sat)
    for (const p of LEDGE_POSES) {
        assert.ok(LEDGE_SPECS[p].seat.lead > 0, `${p}: its seat comes down with her`);
        assert.ok(LEDGE_SPECS[p].hip.back < 1.5 && LEDGE_SPECS[p].hip.back < LEDGE_SPECS[p].seat.depth, `${p}: at the front of the edge, over the seat`);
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
    const seated = (): LedgeMind => {
        const m = new LedgeMind(seq(0));
        m.tick(0, env());
        m.tick(SIT_AFTER_MS[0], env());
        m.report({ phase: "sitting", pose: "side", id: 1 }, 2000);
        m.report({ phase: "seated", pose: "side", id: 1 }, 3000);
        return m;
    };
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
