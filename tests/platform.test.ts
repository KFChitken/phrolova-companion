import assert from "node:assert/strict";
import { test } from "node:test";

import { DEFAULT_CONFIG } from "../src/shared/config.ts";
import { findLanding, type ScreenWindow, updatePerch } from "../src/shared/geometry.ts";
import {
    BACK_UP_AFTER_MS,
    DEFAULT_PLATFORM,
    firstSpot,
    isPlatformId,
    LIFT_HOVER_PX,
    liftAt,
    liftMs,
    liftTarget,
    normalizePlatform,
    placePlatform,
    PLATFORM_ID,
    PLATFORM_LOOK_LABELS,
    PLATFORM_LOOKS,
    PLATFORM_NAMES,
    platformBounds,
    platformOnScreens,
    platformSize,
    SHADOW_PX,
    slabOf,
    UP_SOON_MS,
    UpClock,
    type UpEnv,
    withPlatform
} from "../src/shared/platform.ts";

const area = { x: 0, y: 25, width: 1710, height: 1000 }; // the Dock's top at y = 1025
const room = { above: 420, below: 150 };

test("her platform's settings: put away until you take it out, and anything odd in config.json is the default", () => {
    assert.deepEqual(DEFAULT_PLATFORM, { look: null, at: null, width: 0, home: true, kit: null, wandTurn: 0, whim: true });
    assert.deepEqual(DEFAULT_CONFIG.platform, DEFAULT_PLATFORM);
    assert.notEqual(DEFAULT_CONFIG.platform, DEFAULT_PLATFORM, "a copy: changing the config does not change the default");
    assert.deepEqual(normalizePlatform(undefined), DEFAULT_PLATFORM);
    assert.deepEqual(normalizePlatform("glass"), DEFAULT_PLATFORM);
    assert.deepEqual(normalizePlatform({ look: "marble", at: { x: "a", y: 3 }, width: -5, home: "no" }), { ...DEFAULT_PLATFORM, home: true });
    assert.deepEqual(normalizePlatform({ look: "glass", at: { x: 400.4, y: 700.6 }, width: 391.7, home: false }), {
        look: "glass",
        at: { x: 400, y: 701 },
        width: 392,
        home: false,
        kit: null,
        wandTurn: 0,
        whim: true
    });
    // every look has a label for the menu and a name for her
    for (const look of PLATFORM_LOOKS) assert.ok(PLATFORM_LOOK_LABELS[look] && PLATFORM_NAMES[look], look);
    assert.equal(PLATFORM_NAMES.glass, "小玻璃台");
    assert.ok(isPlatformId(PLATFORM_ID) && PLATFORM_ID < 1, "never the number of a real window (macOS numbers them from 1)");
    assert.ok(!isPlatformId(7));
});

test("it is as wide as the widest way she sits on it needs, a little more, never narrower than her", () => {
    // measured: 173 px to each side of her middle (sitting sideways on top, at S)
    const s = platformSize("S", 260, 173);
    assert.equal(s.width, Math.round(2 * 173 * 1.08));
    assert.ok(s.width >= 2 * 173, "every way of sitting fits on it");
    assert.deepEqual([s.front, s.top], [12, 7]);
    // a model that sits in little room: still wider than she is standing
    assert.equal(platformSize("M", 340, 60).width, Math.round(340 * 1.1));
    // not measured yet: as wide as last time, else half as wide again as her
    assert.equal(platformSize("M", 340, 0, 480).width, 480);
    assert.equal(platformSize("M", 340, 0).width, Math.round(340 * 1.1 * 1.5));
    // thicker for a bigger her
    assert.ok(platformSize("L", 440, 200).front > platformSize("M", 340, 150).front);
    assert.ok(platformSize("M", 340, 150).front > platformSize("S", 260, 110).front);
});

test("it goes where you put it, as long as she fits on the screen with it: her height above, her legs below", () => {
    const size = platformSize("S", 260, 173);
    const half = size.width / 2;
    // in the middle of the screen: where you put it
    assert.deepEqual(placePlatform({ x: 800, y: 600 }, size, area, room), { x: 800, y: 600 });
    // past the sides: all of it on the screen
    assert.deepEqual(placePlatform({ x: -50, y: 600 }, size, area, room), { x: Math.round(half), y: 600 });
    assert.deepEqual(placePlatform({ x: 5000, y: 600 }, size, area, room), { x: Math.round(1710 - half), y: 600 });
    // too high: her head would be off the top of the screen
    assert.equal(placePlatform({ x: 800, y: 100 }, size, area, room).y, 25 + 420);
    // too low: her legs would go into the Dock
    assert.equal(placePlatform({ x: 800, y: 990 }, size, area, room).y, 1025 - 150);
    // a model that can't sit: only its own front and shadow above the Dock
    assert.equal(placePlatform({ x: 800, y: 1100 }, size, area, { above: 420, below: 0 }).y, 1025 - size.front - SHADOW_PX);
    // wider than the screen: in its middle; no room either way: halfway
    assert.equal(placePlatform({ x: 0, y: 600 }, { ...size, width: 2000 }, area, room).x, 855);
    assert.equal(placePlatform({ x: 800, y: 600 }, size, { ...area, height: 400 }, room).y, Math.round((25 + 420 + 25 + 400 - 150) / 2));
    // the first time: over her, a little under the middle of the screen
    assert.deepEqual(firstSpot(area, 1200), { x: 1200, y: 25 + 550 });
});

test("what she stands on is its top edge and front; its window has its top over that and its shadow under it", () => {
    const size = platformSize("M", 340, 200);
    const at = { x: 900, y: 640 };
    const slab = slabOf(at, size);
    assert.deepEqual(slab, { x: Math.round(900 - size.width / 2), y: 640, width: size.width, height: size.front });
    const b = platformBounds(at, size);
    assert.deepEqual(b, { x: slab.x, y: 640 - size.top, width: size.width, height: size.top + size.front + SHADOW_PX });
    assert.ok(platformOnScreens(slab, [{ x: 0, y: 0, width: 1710, height: 1107 }]));
    // its screen was unplugged
    assert.ok(!platformOnScreens(slabOf({ x: 2500, y: 640 }, size), [{ x: 0, y: 0, width: 1710, height: 1107 }]));
});

test("in the window list it is in front of every other window: she lands on it, and it covers what is behind it", () => {
    const slab = { x: 600, y: 600, width: 400, height: 15 };
    const app: ScreenWindow = { id: 7, x: 300, y: 605, width: 900, height: 400 };
    const windows = withPlatform([app], slab);
    assert.deepEqual(windows[0], { id: PLATFORM_ID, ...slab });
    assert.equal(windows.length, 2);
    // again: the old place is replaced, not added to
    assert.deepEqual(withPlatform(windows, { ...slab, x: 650 }).map((w) => [w.id, w.x]), [[PLATFORM_ID, 650], [7, 300]]);
    // put away
    assert.deepEqual(withPlatform(windows, null), [app]);
    const base = { footOffset: 580, workArea: { x: 0, y: 25, width: 1710, height: 1000 }, screenTop: 0 };
    // falling over it: she lands on its top, not on the window behind it whose top edge it covers
    const on = findLanding({ ...base, centerX: 800, fromFootY: 590, toFootY: 620, windows });
    assert.deepEqual(on, { footY: 600, perch: { kind: "window", id: PLATFORM_ID, bounds: { id: PLATFORM_ID, ...slab } } });
    // beside it: the window behind it as always
    assert.equal(findLanding({ ...base, centerX: 400, fromFootY: 590, toFootY: 620, windows })?.perch.kind, "window");
    // hopping down off it (in front of it): past the window behind, whose top it covers there, to the bottom of the screen
    assert.deepEqual(findLanding({ ...base, centerX: 800, fromFootY: 600, toFootY: 1100, windows, skip: PLATFORM_ID }), { footY: 1025, perch: { kind: "ground" } });
    // standing on it: other windows coming and going behind it change nothing; it moved (dragged): she goes along
    const perch = { kind: "window" as const, id: PLATFORM_ID, bounds: { ...slab } };
    assert.deepEqual(updatePerch(perch, withPlatform([{ id: 9, x: 0, y: 0, width: 1710, height: 1000 }], slab), 800), { kind: "stay", dx: 0, dy: 0, perch: { kind: "window", id: PLATFORM_ID, bounds: { id: PLATFORM_ID, ...slab } } });
    const moved = updatePerch(perch, withPlatform([app], { ...slab, x: 700, y: 500 }), 800);
    assert.equal(moved.kind, "stay");
    assert.deepEqual(moved.kind === "stay" ? [moved.dx, moved.dy] : null, [100, -100]);
    // put away under her: she falls
    assert.deepEqual(updatePerch(perch, [app], 800), { kind: "fall" });
    // standing on another window, the platform dragged over where she stands: that window's top is covered there
    const onApp = { kind: "window" as const, id: 7, bounds: { ...app } };
    assert.deepEqual(updatePerch(onApp, withPlatform([app], { x: 300, y: 600, width: 400, height: 15 }), 500), { kind: "fall" });
});

test("down from it by herself, she goes back up after a while of being free; soon after it came out or you called her", () => {
    const clock = new UpClock();
    const env = (over: Partial<UpEnv> = {}): UpEnv => ({ out: true, home: true, onIt: false, free: true, ...over });
    let t = 1000;
    assert.equal(clock.tick(env(), t), false);
    assert.equal(clock.tick(env(), (t += BACK_UP_AFTER_MS - 1)), false);
    assert.equal(clock.tick(env(), (t += 1)), true, "free long enough");
    // busy in between (a walk, a dance, coming over to you): the wait starts again
    assert.equal(clock.tick(env(), (t += 1)), false);
    assert.equal(clock.tick(env(), (t += BACK_UP_AFTER_MS - 100)), false);
    assert.equal(clock.tick(env({ free: false }), (t += 50)), false);
    assert.equal(clock.tick(env(), (t += 100)), false);
    assert.equal(clock.tick(env(), (t += BACK_UP_AFTER_MS - 1)), false);
    assert.equal(clock.tick(env(), (t += 1)), true);
    // put down somewhere else by you (not her place now), on it already, or it is put away: never
    for (const over of [{ home: false }, { onIt: true }, { out: false }]) {
        const c = new UpClock();
        c.tick(env(over), (t += 1));
        assert.equal(c.tick(env(over), (t += 10 * BACK_UP_AFTER_MS)), false, JSON.stringify(over));
    }
    // it came out (its window still loading): as soon as it shows and she has been free a moment
    const soon = new UpClock();
    soon.soon();
    assert.equal(soon.tick(env({ out: false }), (t += 1)), false);
    assert.equal(soon.tick(env(), (t += 1)), false);
    assert.equal(soon.tick(env(), (t += UP_SOON_MS)), true);
    // …and only that once: the next time down she waits the usual time
    soon.tick(env(), (t += 1));
    assert.equal(soon.tick(env(), (t += UP_SOON_MS)), false);
    // called, and then you put her somewhere else yourself: not soon any more
    const off = new UpClock();
    off.soon();
    off.tick(env({ home: false }), (t += 1));
    off.tick(env(), (t += 1));
    assert.equal(off.tick(env(), (t += UP_SOON_MS)), false);
    // tests make the wait shorter
    const quick = new UpClock(500);
    quick.tick(env(), (t += 1));
    assert.equal(quick.tick(env(), (t += 500)), true);
});

test("floating up to it: eased, a little over its top, and softly down onto it", () => {
    const from = { x: 700, y: 600 };
    const to = { x: 760, y: 120 };
    assert.deepEqual(liftAt(from, to, 0), from);
    assert.deepEqual(liftAt(from, to, 1), to);
    assert.deepEqual(liftAt(from, to, 5), to);
    const path = Array.from({ length: 101 }, (_, i) => liftAt(from, to, i / 100));
    // up the whole way to a little over its top, then down onto it
    const highest = Math.min(...path.map((p) => p.y));
    assert.ok(Math.abs(highest - (to.y - LIFT_HOVER_PX)) < 0.5, `highest ${highest}`);
    const top = path.findIndex((p) => p.y === highest);
    assert.ok(top > 60 && top < 90, `over it at ${top}%`);
    for (let i = 1; i <= top; i++) assert.ok(path[i]!.y <= path[i - 1]!.y, `rising at ${i}%`);
    for (let i = top + 1; i < path.length; i++) assert.ok(path[i]!.y >= path[i - 1]!.y, `settling at ${i}%`);
    // sideways: steadily toward it, eased at both ends
    for (let i = 1; i < path.length; i++) assert.ok(path[i]!.x >= path[i - 1]!.x);
    assert.ok(path[5]!.x - path[0]!.x < path[55]!.x - path[50]!.x);
    // already above it (it was dragged under her): straight down, no hop over it
    const down = Array.from({ length: 21 }, (_, i) => liftAt({ x: 0, y: 100 }, { x: 0, y: 300 }, i / 20));
    for (let i = 1; i < down.length; i++) assert.ok(down[i]!.y >= down[i - 1]!.y);
    // about a second, longer the further it is, never long
    assert.equal(liftMs(100), 1000);
    assert.ok(liftMs(800) > 1500 && liftMs(800) <= 2400);
    assert.equal(liftMs(5000), 2400);
    // where she ends up: her feet on its top; straight above where she was when it is over her, else over its nearer half
    const slab = { x: 500, y: 300, width: 400, height: 15 };
    assert.deepEqual(liftTarget(slab, 700, 260, 400), { x: 700 - 130, y: 300 - 400 });
    assert.deepEqual(liftTarget(slab, 100, 260, 400), { x: 600 - 130, y: -100 });
    assert.deepEqual(liftTarget(slab, 1500, 260, 400), { x: 800 - 130, y: -100 });
});
