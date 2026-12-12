import assert from "node:assert/strict";
import { test } from "node:test";

import { DEFAULT_LIFE, normalizeLife } from "../src/shared/life.ts";
import {
    ACTIVE_IDLE_SEC,
    ASIDE_COOLDOWN_MS,
    ASIDE_DWELL_MS,
    AsideWatch,
    asideFrom,
    AttentionClock,
    awayFrom,
    besideCursor,
    DEFAULT_WALK,
    laneOn,
    moodWalk,
    nextSpeed,
    normalizeWalk,
    offEdge,
    otherSide,
    SEEK_EVERY_MS,
    stepAwayFrom,
    STROLL_EVERY,
    StrollClock,
    dropCentre,
    fitStride,
    STRIDE_REACH,
    walkCycle,
    walkFiles,
    walkStyleFor,
    walkStyleOfName,
    type StrollEnv,
    strollTarget,
    WALK_SPEED,
    walkPace
} from "../src/shared/walk.ts";

test("walk settings: defaults, bad values dropped, kept in her life settings", () => {
    assert.deepEqual(normalizeWalk(undefined), DEFAULT_WALK);
    assert.deepEqual(normalizeWalk({ enabled: false, stroll: "often", stepAside: false, seekAfterMin: 45, moodAway: "far" }), {
        enabled: false,
        stroll: "often",
        stepAside: false,
        seekAfterMin: 45,
        moodAway: "far"
    });
    assert.deepEqual(normalizeWalk({ stroll: "always", enabled: "no", seekAfterMin: 30, moodAway: "home" }), { ...DEFAULT_WALK, enabled: true });
    assert.equal(normalizeWalk({ seekAfterMin: 0 }).seekAfterMin, 0);
    assert.equal(DEFAULT_WALK.seekAfterMin, 90);
    assert.equal(DEFAULT_WALK.moodAway, "off");
    assert.deepEqual(DEFAULT_LIFE.walk, DEFAULT_WALK);
    assert.equal(normalizeLife({}).walk.stroll, "sometimes");
    assert.equal(normalizeLife({ walk: { stroll: "off" } }).walk.stroll, "off");
});

test("her pace: a little slower than the motion's own, the motion slowed to match, kept in range", () => {
    const own = walkPace(15);
    assert.equal(own.unitsPerSec, 12);
    assert.ok(Math.abs(own.rate - 0.8) < 1e-9);
    // a very fast motion is slowed more; a very slow one sped up
    assert.equal(walkPace(40).unitsPerSec, WALK_SPEED.max);
    assert.equal(walkPace(5).unitsPerSec, WALK_SPEED.min);
    assert.ok(walkPace(5).rate > 1);
    // the motion can't tell: the usual pace, played as it is
    assert.deepEqual(walkPace(null), { unitsPerSec: WALK_SPEED.fallback, rate: 1 });
    assert.deepEqual(walkPace(0), { unitsPerSec: WALK_SPEED.fallback, rate: 1 });
});

test("the window speeds up, keeps its pace, slows before the end and never crawls", () => {
    const full = 100;
    let v = 0;
    v = nextSpeed(v, 500, full, 0.016);
    assert.ok(v > 0 && v < full / 2, `starts slowly (${v})`);
    for (let i = 0; i < 40; i++) v = nextSpeed(v, 500, full, 0.016);
    assert.equal(v, full);
    // near the end it brakes
    assert.ok(nextSpeed(full, 3, full, 0.016) < full / 2);
    // but not below 15 % of its pace
    assert.equal(nextSpeed(full, 0, full, 0.016), full * 0.15);
    // walks a whole way in a sensible time
    let x = 0;
    let t = 0;
    v = 0;
    while (x < 300 && t < 10) {
        v = nextSpeed(v, 300 - x, full, 0.016);
        x += v * 0.016;
        t += 0.016;
    }
    assert.ok(t > 3 && t < 3.6, `300 px at 100 px/s with easing: ${t.toFixed(2)} s`);
});

test("lanes: on the ground her middle stays inside the screen; on a window her feet stay on it", () => {
    const ground = laneOn({ x: 0, width: 1440 }, 400, "ground");
    assert.deepEqual(ground, { min: -100, max: 1140 });
    const win = laneOn({ x: 300, width: 600 }, 400, "window");
    // middle at least 48 px from either end of the window's top
    assert.deepEqual(win, { min: 148, max: 652 });
    // a window narrower than she needs: she stays in its middle
    const narrow = laneOn({ x: 300, width: 60 }, 400, "window");
    assert.equal(narrow.min, narrow.max);
    assert.equal(narrow.min + 200, 330);
});

test("beside the mouse: half her window away, on the side she comes from", () => {
    const lane = { min: -100, max: 1140 };
    // she is left of the mouse: she stops left of it
    const fromLeft = besideCursor(1000, 100, 400, lane);
    assert.equal(fromLeft + 200, 1000 - 180);
    // from the right: right of it
    const fromRight = besideCursor(300, 900, 400, lane);
    assert.equal(fromRight + 200, 300 + 180);
    // never past the lane
    assert.equal(besideCursor(1430, 0, 400, { min: -100, max: 1000 }), 1000);
});

test("the other side, and out of the mouse's way", () => {
    const lane = { min: 0, max: 1000 };
    assert.equal(otherSide(100, lane), 1000);
    assert.equal(otherSide(900, lane), 0);
    // the mouse right behind her middle: the nearer side, far enough that it no longer is behind her
    const w = 400;
    const t = asideFrom(700, 500, w, lane);
    assert.ok(t !== null);
    assert.ok(Math.abs(t + w / 2 - 700) >= 0.55 * w - 1, `clear of the mouse (${t})`);
    assert.equal(t, 700 - 0.55 * w - w / 2);
    // no room on either side: stays put
    assert.equal(asideFrom(500, 300, 400, { min: 280, max: 320 }), null);
});

test("stroll targets: mostly back to her spot when away, else somewhere near it but a real walk", () => {
    const lane = { min: 0, max: 1600 };
    const base = { lane, winWidth: 400, screenWidth: 2000, far: false };
    // away from her spot, and the dice say go home
    assert.equal(strollTarget({ ...base, x: 1200, home: 400, random: () => 0.1 }), 400);
    // at her spot: somewhere within a quarter screen, at least 0.6 of a window away from her
    const seq = (...v: number[]): (() => number) => {
        let i = 0;
        return () => v[i++ % v.length]!;
    };
    for (const r of [0.05, 0.3, 0.7, 0.95]) {
        const t = strollTarget({ ...base, x: 400, home: 400, random: seq(r, 0.5, 0.02, 0.98) });
        assert.ok(t !== null);
        assert.ok(Math.abs(t - 400) <= 500, `near her spot (${t})`);
        if (t !== 400) assert.ok(Math.abs(t - 400) >= 240, `a real walk (${t})`);
    }
    // far after you have been away: may go up to half a screen
    let farthest = 0;
    for (let i = 0; i <= 20; i++) {
        const r = i / 20;
        const t = strollTarget({ ...base, far: true, x: 800, home: 800, random: () => r });
        if (t !== null) farthest = Math.max(farthest, Math.abs(t - 800));
    }
    assert.ok(farthest > 500 && farthest <= 1000, `far strolls reach further (${farthest})`);
    // at her spot in a corner (only one side has room): always somewhere, whatever the dice say
    for (let i = 0; i <= 20; i++) {
        const t = strollTarget({ ...base, lane: { min: -85, max: 1025 }, screenWidth: 1280, x: 900, home: 900, random: () => i / 20 });
        assert.ok(t !== null && t >= 580 && t <= 900 - 240, `from the corner (${i / 20} → ${t})`);
    }
    // a lane with no room: nowhere to go
    assert.equal(strollTarget({ ...base, lane: { min: 400, max: 450 }, x: 420, home: 420, random: () => 0.5 }), null);
});

test("stroll clock: waits its time, then for a pause; never at night, while quiet or busy; resets after sleep", () => {
    const clock = new StrollClock(() => 0);
    const s = { ...DEFAULT_WALK };
    const env = (now: number, o: Partial<StrollEnv> = {}): StrollEnv => ({ now, hour: 15, userIdleSec: 30, quiet: false, busy: false, ...o });
    const t0 = 1_000_000;
    assert.equal(clock.tick(s, env(t0)), null);
    assert.equal(clock.due, t0 + STROLL_EVERY.sometimes[0] * 1000);
    let t = t0;
    const until = (to: number, o: Partial<StrollEnv> = {}): ("near" | "far" | null)[] => {
        const out: ("near" | "far" | null)[] = [];
        while (t < to) {
            t += 1000;
            out.push(clock.tick(s, env(t, o)));
        }
        return out;
    };
    assert.ok(until(t0 + 179_000).every((r) => r === null));
    // due, but you are typing / it is night / a meeting / she is busy: it waits
    assert.equal(until(t0 + 181_000, { userIdleSec: 1 }).filter(Boolean).length, 0);
    assert.equal(until(t0 + 183_000, { hour: 23 }).filter(Boolean).length, 0);
    assert.equal(until(t0 + 185_000, { quiet: true }).filter(Boolean).length, 0);
    assert.equal(until(t0 + 187_000, { busy: true }).filter(Boolean).length, 0);
    // a pause: she goes, a short one
    assert.deepEqual(until(t0 + 188_000), ["near"]);
    // the next one is scheduled from now
    assert.equal(clock.due, t + STROLL_EVERY.sometimes[0] * 1000);
    // after a minute away from the keyboard: a longer one
    const went = until(clock.due!, { userIdleSec: 120 });
    assert.deepEqual(went.filter(Boolean), ["far"]);
    assert.equal(went.at(-1), "far");
    // asleep for an hour: starts counting again instead of setting off at once
    const before = clock.due!;
    t = before + 3_600_000;
    assert.equal(clock.tick(s, env(t)), null);
    assert.ok(clock.due! > t);
    // turned off: nothing is due
    assert.equal(clock.tick({ ...s, stroll: "off" }, env(t + 1000)), null);
    assert.equal(clock.due, null);
    assert.equal(clock.tick({ ...s, enabled: false }, env(t + 2000)), null);
    // often: sooner
    const often = new StrollClock(() => 0);
    often.tick({ ...s, stroll: "often" }, env(0));
    assert.equal(often.due, STROLL_EVERY.often[0] * 1000);
    // couldn't go: tries again later
    often.later(5000, 30);
    assert.equal(often.due, 35_000);
});

test("step aside: the mouse busy behind her for 2 s (not on her, not at the edges), then not again for a while", () => {
    const w = new AsideWatch();
    const win = { width: 400, height: 600 };
    let t = 0;
    let fired = 0;
    const run = (ms: number, at: (i: number) => { x: number; y: number }, onHer = false): void => {
        for (let i = 0; i * 33 < ms; i++) {
            t += 33;
            if (w.feed(t, at(i), win, onHer)) fired++;
        }
    };
    // on her: never
    run(3000, (i) => ({ x: 200 + (i % 5), y: 300 }), true);
    assert.equal(fired, 0);
    // at the very edge of her window: never
    run(3000, (i) => ({ x: 20 + (i % 5), y: 300 }));
    assert.equal(fired, 0);
    // lying still in the middle: not busy
    run(3000, () => ({ x: 150, y: 300 }));
    assert.equal(fired, 0);
    // nudged now and then, with long stills between: not busy either
    for (let k = 0; k < 4; k++) {
        run(1700, () => ({ x: 150 + k, y: 300 }));
        assert.equal(fired, 0);
    }
    // moving there: after about 2 s
    const start = t;
    let at = -1;
    for (let i = 0; i < 100 && at < 0; i++) {
        t += 33;
        if (w.feed(t, { x: 150 + (i % 7), y: 300 }, win, false)) at = t - start;
    }
    assert.ok(at >= ASIDE_DWELL_MS && at < ASIDE_DWELL_MS + 200, `stepped aside after ${at} ms`);
    // still there: not again until the cooldown is over
    run(ASIDE_COOLDOWN_MS - 3000, (i) => ({ x: 150 + (i % 7), y: 300 }));
    assert.equal(fired, 0);
    run(6000, (i) => ({ x: 150 + (i % 7), y: 300 }));
    assert.equal(fired, 1);
});

test("a walk that walks off (MMD): one steady stride from its middle, looped in place, at the pace it travels", () => {
    const P = 32;
    const v = 0.4; // units a frame: 12 a second
    // setting off with a short stride, three steady ones, stopping with a short one
    const strikes = [0, 20, 20 + P, 20 + 2 * P, 20 + 3 * P, 20 + 3 * P + 24];
    const last = strikes[strikes.length - 1]!;
    const make = (travel: boolean) => {
        const frames: number[] = [];
        const foot: number[] = [];
        const centre: number[] = [];
        for (let f = 0; f <= last; f += 2) {
            frames.push(f);
            let k = 0;
            while (k + 2 < strikes.length && strikes[k + 1]! <= f) k++;
            const u = (f - strikes[k]!) / (strikes[k + 1]! - strikes[k]!);
            // on the floor the first half of the stride, lifted and swung forward the second
            const y = u < 0.5 ? 0 : Math.sin((u - 0.5) * 2 * Math.PI) * 2;
            foot.push(0, y, travel ? -v * strikes[k]! - (u < 0.5 ? 0 : (u - 0.5) * 2 * v * (strikes[k + 1]! - strikes[k]!)) : 0);
            centre.push(0, 0, travel ? -v * f : 0);
        }
        return [
            { name: "左足ＩＫ", frameNumbers: frames, positions: foot },
            { name: "センター", frameNumbers: frames, positions: centre }
        ];
    };
    const c = walkCycle(make(true));
    assert.ok(c, "a cycle is found");
    // the stride nearest the middle (52–84), give or take a key
    assert.ok(Math.abs(c.from - (20 + P)) <= 4 && Math.abs(c.to - (20 + 2 * P)) <= 4, `${c.from}–${c.to}`);
    assert.ok(Math.abs(c.unitsPerSec - 12) < 0.6, `${c.unitsPerSec}`);
    // a walk in place (it doesn't travel) and a motion without feet are not cut
    assert.equal(walkCycle(make(false)), null);
    assert.equal(walkCycle([{ name: "センター", frameNumbers: [0, 30], positions: [0, 0, 0, 0, 0, -10] }]), null);
});

test("coming to find you: only time at the computer counts, reset when you talk or touch her, at most every 2 hours", () => {
    const c = new AttentionClock();
    const s = DEFAULT_WALK;
    let now = 1_000_000;
    // a second at a time while you use the computer
    const use = (min: number, idleSec = 3): void => {
        for (let i = 0; i < min * 60; i++) {
            now += 1000;
            c.tick(now, idleSec);
        }
    };
    use(89);
    assert.equal(c.due(s, now), false);
    // away from the computer: doesn't count
    use(30, ACTIVE_IDLE_SEC + 5);
    assert.equal(c.due(s, now), false);
    use(2);
    assert.equal(c.due(s, now), true);
    // a jump of the clock (asleep) doesn't count either
    c.attended();
    now += 3 * 3600_000;
    c.tick(now, 0);
    assert.ok(c.activeMin < 0.01);
    // she went: not again for 2 hours, however long you go on
    use(95);
    c.sought(now);
    use(95);
    assert.equal(c.due(s, now), false);
    // 95 + 30 minutes since she went: past the 2 hours
    use(30);
    assert.ok(125 * 60_000 >= SEEK_EVERY_MS);
    assert.equal(c.due(s, now), true);
    // talking to her starts the count again; 45 minutes and 不来找 as set
    c.attended();
    use(46);
    assert.equal(c.due(s, now), false);
    assert.equal(c.due({ ...s, seekAfterMin: 45 }, now), true);
    assert.equal(c.due({ ...s, seekAfterMin: 0 }, now), false);
    assert.equal(c.due({ ...s, enabled: false, seekAfterMin: 45 }, now), false);
});

test("her mood: only a put-out mood she set (strength 2+) walks her; 3 may take her off the screen as allowed", () => {
    const cold = (strength: number): { tone: string; strength: number } => ({ tone: "cold", strength });
    assert.equal(moodWalk(null, DEFAULT_WALK), "none");
    assert.equal(moodWalk(cold(1), DEFAULT_WALK), "none");
    assert.equal(moodWalk({ tone: "low", strength: 3 }, DEFAULT_WALK), "none");
    assert.equal(moodWalk({ tone: "warm", strength: 3 }, DEFAULT_WALK), "none");
    assert.equal(moodWalk(cold(2), DEFAULT_WALK), "far");
    assert.equal(moodWalk(cold(3), DEFAULT_WALK), "off");
    assert.equal(moodWalk(cold(3), { ...DEFAULT_WALK, moodAway: "far" }), "far");
    assert.equal(moodWalk(cold(3), { ...DEFAULT_WALK, moodAway: "none" }), "none");
    assert.equal(moodWalk(cold(3), { ...DEFAULT_WALK, enabled: false }), "none");
});

test("away from you: the far end of the lane, or off the screen's edge away from the mouse", () => {
    const lane = { min: 100, max: 1500 };
    assert.equal(awayFrom(1400, lane, 200), 100);
    assert.equal(awayFrom(200, lane, 200), 1500);
    const screen = { x: 0, width: 1800 };
    const left = offEdge(1500, screen, 200);
    assert.deepEqual(left, { x: -99, dir: -1 });
    const right = offEdge(300, screen, 200);
    assert.deepEqual(right, { x: 1699, dir: 1 });
    // a second screen to the right: its own edges
    assert.deepEqual(offEdge(1900, { x: 1800, width: 1000 }, 200), { x: 2699, dir: 1 });
});

test("poked until she turns away: a step and a half away from the mouse, the other way when there's no room", () => {
    const lane = { min: 0, max: 1000 };
    // mouse to her right: she steps left
    assert.equal(stepAwayFrom(560, 500, 100, lane), 350);
    // mouse to her left: right
    assert.equal(stepAwayFrom(400, 500, 100, lane), 650);
    // against the left end with the mouse to her right: no room that way, so the other way
    assert.equal(stepAwayFrom(60, 0, 100, lane), 150);
    assert.equal(stepAwayFrom(100, 10, 100, lane), 160);
});

test("her walks: each by its file's name in 走路, the usual one when one is missing; quick when put out or hurried, happy when pleased", () => {
    assert.equal(walkStyleOfName("快走.vmd"), "fast");
    assert.equal(walkStyleOfName("赌气"), "fast");
    assert.equal(walkStyleOfName(" 开心 "), "happy");
    assert.equal(walkStyleOfName("Near.VMD"), "near");
    assert.equal(walkStyleOfName("走路"), "default");
    assert.equal(walkStyleOfName("walking"), null);
    const f = (name: string) => ({ name, path: `/m/走路/${name}.vmd` });
    assert.deepEqual(walkFiles([f("开心"), f("走路"), f("快走")]), { happy: "/m/走路/开心.vmd", default: "/m/走路/走路.vmd", fast: "/m/走路/快走.vmd" });
    // no file named 走路: the first that names no other walk is the usual one
    assert.deepEqual(walkFiles([f("快走"), f("walking"), f("HOPHEAD")]), { fast: "/m/走路/快走.vmd", default: "/m/走路/walking.vmd" });
    assert.deepEqual(walkFiles([f("开心")]), { happy: "/m/走路/开心.vmd" });
    assert.deepEqual(walkFiles([]), {});
    assert.equal(walkStyleFor(null, false), "default");
    assert.equal(walkStyleFor({ tone: "cold" }, false), "fast");
    assert.equal(walkStyleFor({ tone: "warm" }, false), "happy");
    assert.equal(walkStyleFor({ tone: "warm" }, true), "fast");
    assert.equal(walkStyleFor({ tone: "low" }, false), "default");
    assert.equal(walkStyleFor({ tone: "calm" }, false), "default");
});

test("her steps fitted to her legs: in heels the back foot no longer asks for more leg than she has", () => {
    // her legs (as measured on her model): ankle behind and below the hip joint, nearly straight standing; toe in front
    const legs = (["左", "右"] as const).map((side) => ({
        side,
        hip: [side === "左" ? 0.96 : -0.96, 11.8, 0.11] as [number, number, number],
        ankle: [side === "左" ? 1.19 : -1.19, 1.77, 0.99] as [number, number, number],
        toe: [side === "左" ? 1.19 : -1.19, 0.104, -0.842] as [number, number, number],
        leg: 10.08
    }));
    // a walk made for a flat-footed model: each foot sweeps 6 back on the floor, then swings forward lifted
    const make = (floorY = 0, sweep = 6) => {
        const frames: number[] = [];
        const ik: number[] = [];
        for (let f = 0; f <= 36; f++) {
            frames.push(f);
            const u = f / 36;
            const onFloor = u < 0.6;
            const z = onFloor ? -sweep / 2 + (u / 0.6) * sweep : sweep / 2 - ((u - 0.6) / 0.4) * sweep;
            ik.push(0, onFloor ? floorY : floorY + Math.sin(((u - 0.6) / 0.4) * Math.PI) * 1.5, z);
        }
        const shifted = (k: number) => ({ name: "右足ＩＫ", frameNumbers: frames, positions: ik.map((v, i) => (i % 3 === 2 ? ik[((Math.floor(i / 3) + k) % frames.length) * 3 + 2]! : v)) });
        return [
            { name: "左足ＩＫ", frameNumbers: frames, positions: [...ik] },
            shifted(18),
            { name: "センター", frameNumbers: [0, 36], positions: [0, -0.2, 0, 0, -0.2, 0] }
        ];
    };
    const tracks = make();
    const fit = fitStride(tracks, legs, null);
    assert.ok(fit);
    assert.ok(fit.before > 1, `as made her foot is out of reach (${fit.before})`);
    assert.ok(fit.after <= STRIDE_REACH + 1e-6, `fitted it isn't (${fit.after})`);
    // the sweep is the same in front and behind: its middle goes right under her hip (her ankle stands 0.88 behind it)
    assert.ok(Math.abs(fit.legs["左"]!.shift - (0.11 - 0.99)) < 0.02, `centred under her hip (${fit.legs["左"]!.shift})`);
    assert.ok(fit.scale < 1 && fit.scale >= 0.6, `shorter steps (${fit.scale})`);
    assert.ok(fit.drop < 0.1 * 10.08, `her hips no lower than she needs (${fit.drop})`);
    assert.ok(fit.sweep !== null && Math.abs(fit.sweep - 6 / (0.6 * 36) * 30) < 1, `the foot sweeps back at the walk's pace (${fit.sweep})`);
    const foot = fit.legs["左"]!.foot;
    assert.equal(foot.frameNumbers.length, 37, "a key on every frame");
    const madeZ = Array.from({ length: 37 }, (_, i) => tracks[0]!.positions[i * 3 + 2]!);
    const zs = Array.from({ length: 37 }, (_, i) => foot.positions[i * 3 + 2]!);
    const span = (a: number[]) => Math.max(...a) - Math.min(...a);
    assert.ok(Math.abs(span(zs) - span(madeZ) * fit.scale) < 1e-5, "the sweep shortened about its middle");
    assert.ok(Math.abs((Math.max(...zs) + Math.min(...zs)) / 2 - fit.legs["左"]!.shift - fit.scale * ((Math.max(...madeZ) + Math.min(...madeZ)) / 2 - fit.legs["左"]!.middle)) < 1e-5, "and moved forward");
    assert.equal(fit.legs["左"]!.lifted, 0, "a foot on the floor stays on it");
    dropCentre(tracks, fit);
    if (fit.drop > 0) assert.ok(Math.abs(tracks[2]!.positions[1]! - (-0.2 - fit.drop)) < 1e-6, "her hips lower by the drop");

    // a walk that keeps her hips higher than her legs reach, even with a foot right under them: lower hips fit it, and
    // its steps stay as they are; a walk with long steps and her hips where they stand: shorter steps, hips as they are
    const high = make(0, 1);
    high[2]!.positions = [0, 0.4, 0, 0, 0.4, 0];
    const highFit = fitStride(high, legs, null)!;
    assert.ok(highFit.scale > 0.95 && highFit.drop > 0.4, `hips lower, steps kept (${highFit.scale}, ${highFit.drop})`);
    const long = make(0, 9);
    long[2]!.positions = [0, -0.8, 0, 0, -0.8, 0];
    const longFit = fitStride(long, legs, null)!;
    assert.ok(longFit.scale < 0.95 && longFit.drop < 0.1, `steps shorter, hips kept (${longFit.scale}, ${longFit.drop})`);
    // smaller steps on purpose (the study's stroll): no longer than asked, however well longer ones would fit
    const small = fitStride(high, legs, null, { cap: 0.8 })!;
    assert.ok(Math.abs(small.scale - 0.8) < 1e-9, `steps at most 0.8 (${small.scale})`);
    assert.ok(fitStride(long, legs, null, { cap: 0.8 })!.scale <= Math.min(0.8, longFit.scale) + 1e-9, "and shorter still where they must be");

    // a walk that puts the feet below the floor: lifted just onto it where they would go in, nowhere else
    const sunk = fitStride(make(-0.5, 2), legs, null);
    assert.ok(sunk && Math.abs(sunk.legs["左"]!.lifted - 0.5) < 1e-6, JSON.stringify({ ...sunk, legs: null }));
    const sunkY = (i: number) => sunk.legs["左"]!.foot.positions[i * 3 + 1]!;
    assert.ok(Math.abs(sunkY(5)) < 1e-6, `on the floor, not in it (${sunkY(5)})`);
    assert.ok(Math.abs(sunkY(29) - (-0.5 + Math.sin(((29 / 36 - 0.6) / 0.4) * Math.PI) * 1.5)) < 1e-5, `a foot in the air is left as it is (${sunkY(29)})`);

    // pushing off, the foot turned toes down (its IK turned 35°): lifted till her toe is on the floor, not before
    const turn = -35 * (Math.PI / 180);
    const q = [Math.sin(turn / 2), 0, 0, Math.cos(turn / 2)];
    const pushing = make();
    const rotations: number[] = [];
    for (let f = 0; f <= 36; f++) rotations.push(...(f >= 18 && f <= 21 ? q : [0, 0, 0, 1]));
    Object.assign(pushing[0]!, { rotations });
    const pushed = fitStride(pushing, legs, null)!;
    const toe = [0, 0.104 - 1.77, -0.842 - 0.99];
    const toeY = toe[1]! * Math.cos(turn) - toe[2]! * Math.sin(turn);
    const expected = toe[1]! - toeY;
    assert.ok(Math.abs(pushed.legs["左"]!.lifted - expected) < 1e-4, `lifted ${pushed.legs["左"]!.lifted}, toe needs ${expected}`);
    assert.ok(Math.abs(pushed.legs["左"]!.foot.positions[19 * 3 + 1]! - expected) < 1e-4, "on that frame");
    assert.ok(Math.abs(pushed.legs["左"]!.foot.rotations[19 * 4]! - q[0]!) < 1e-6, "and keeps its turn");
    assert.ok(Math.abs(pushed.legs["左"]!.foot.positions[10 * 3 + 1]!) < 1e-6, "flat on the floor it isn't lifted");

    // the walk's curves count (a slow start between two keys), not straight lines
    // (curves are on the later key: x, then y with a slow start, then z; x1 x2 y1 y2 each)
    const eased = [{ name: "左足ＩＫ", frameNumbers: [0, 10], positions: [0, 1, 0, 0, 2, 0], positionInterpolations: [...new Array(12).fill(64), 20, 107, 20, 107, 76, 127, 0, 51, 20, 107, 20, 107] }];
    const easedFit = fitStride(eased, legs.slice(0, 1), null)!;
    const mid = easedFit.legs["左"]!.foot.positions[5 * 3 + 1]!;
    assert.ok(mid > 1.08 && mid < 1.15, `halfway in time, a slow start is only a little way up (${mid})`);

    // only the frames that play count
    const part = fitStride(make(), legs, { from: 0, to: 10 });
    assert.ok(part && part.before < fit.before + 1e-9);
    // no foot IK: nothing to fit
    assert.equal(fitStride([{ name: "センター", frameNumbers: [0, 30], positions: [0, 0, 0, 0, 0, 0] }], legs, null), null);
});
