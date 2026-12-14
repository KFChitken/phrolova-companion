import assert from "node:assert/strict";
import { test } from "node:test";

import { carriedByHand, defaultPetPosition, findLanding, HAND_MIN_PX, HAND_SLACK_PX, isOnSomeDisplay, updatePerch, type ScreenWindow } from "../src/shared/geometry.ts";

const workArea = { x: 0, y: 25, width: 1440, height: 800 }; // ground (above the Dock) at y = 825
const base = { centerX: 500, footOffset: 580, workArea, screenTop: 0 };

test("default position is the bottom-right corner of the work area", () => {
    assert.deepEqual(defaultPetPosition({ width: 340, height: 600 }, workArea), { x: 1440 - 340 - 40, y: 825 - 600 });
});

test("a window counts as on screen when its middle is on some display", () => {
    const displays = [{ x: 0, y: 0, width: 1440, height: 900 }];
    assert.equal(isOnSomeDisplay({ x: 1000, y: 300, width: 340, height: 600 }, displays), true);
    // was on an external display to the right that has been unplugged
    assert.equal(isOnSomeDisplay({ x: 2000, y: 300, width: 340, height: 600 }, displays), false);
    // two displays side by side
    displays.push({ x: 1440, y: 0, width: 1920, height: 1080 });
    assert.equal(isOnSomeDisplay({ x: 2000, y: 300, width: 340, height: 600 }, displays), true);
});

test("with no windows she lands on the bottom of the work area", () => {
    assert.equal(findLanding({ ...base, fromFootY: 300, toFootY: 400, windows: [] }), null);
    assert.deepEqual(findLanding({ ...base, fromFootY: 800, toFootY: 840, windows: [] }), { footY: 825, perch: { kind: "ground" } });
});

test("she lands on the top edge of the window under her", () => {
    const windows: ScreenWindow[] = [{ id: 7, x: 300, y: 600, width: 600, height: 300 }];
    const landing = findLanding({ ...base, fromFootY: 590, toFootY: 620, windows });
    assert.equal(landing?.footY, 600);
    assert.deepEqual(landing?.perch, { kind: "window", id: 7, bounds: windows[0] });
});

test("windows not under her, above her feet, or too high are ignored", () => {
    const windows: ScreenWindow[] = [
        { id: 1, x: 600, y: 650, width: 400, height: 200 }, // not under her (starts right of x = 500)
        { id: 2, x: 0, y: 500, width: 1440, height: 300 }, // top edge is above her feet already
        { id: 3, x: 0, y: 30, width: 1440, height: 790 } // maximised: standing on it would put her head off screen
    ];
    assert.equal(findLanding({ ...base, fromFootY: 520, toFootY: 700, windows }), null);
});

test("the nearest surface wins, and a covered top edge does not count", () => {
    const lower: ScreenWindow = { id: 1, x: 200, y: 700, width: 600, height: 100 };
    const upper: ScreenWindow = { id: 2, x: 400, y: 650, width: 300, height: 40 };
    assert.equal(findLanding({ ...base, fromFootY: 600, toFootY: 720, windows: [upper, lower] })?.footY, 650);
    // a window in front covers the upper window's top edge where she would stand
    const cover: ScreenWindow = { id: 3, x: 450, y: 580, width: 200, height: 100 }; // its own top is above her feet
    assert.equal(findLanding({ ...base, fromFootY: 600, toFootY: 720, windows: [cover, upper, lower] })?.footY, 700);
});

test("dragged below the ground she snaps back up onto it", () => {
    assert.deepEqual(findLanding({ ...base, fromFootY: 870, toFootY: 880, windows: [] }), { footY: 825, perch: { kind: "ground" } });
});

test("standing on a window: follow it when it moves, fall when it goes away", () => {
    const perch = { kind: "window" as const, id: 9, bounds: { x: 300, y: 600, width: 600, height: 300 } };
    const moved = updatePerch(perch, [{ id: 9, x: 340, y: 580, width: 600, height: 300 }], 500);
    assert.equal(moved.kind, "stay");
    if (moved.kind === "stay") {
        assert.equal(moved.dx, 40);
        assert.equal(moved.dy, -20);
    }
    assert.deepEqual(updatePerch(perch, [], 500), { kind: "fall" }); // closed or minimised
    const cover: ScreenWindow = { id: 4, x: 0, y: 500, width: 1440, height: 200 };
    assert.deepEqual(updatePerch(perch, [cover, { id: 9, ...perch.bounds }], 500), { kind: "fall" }); // covered
    assert.deepEqual(updatePerch({ kind: "ground" }, [], 500), { kind: "stay", dx: 0, dy: 0, perch: { kind: "ground" } });
});

test("hopping down in front of the window she sat on: it is not landed on, and still hides what is behind it", () => {
    const sat: ScreenWindow = { id: 7, x: 300, y: 600, width: 600, height: 150 };
    const behind: ScreenWindow = { id: 8, x: 200, y: 650, width: 800, height: 100 };
    const under: ScreenWindow = { id: 9, x: 100, y: 770, width: 900, height: 40 };
    const windows = [sat, behind, under];
    // without skipping she lands straight back on it
    assert.equal(findLanding({ ...base, fromFootY: 599, toFootY: 610, windows })?.perch.kind, "window");
    assert.equal(findLanding({ ...base, fromFootY: 599, toFootY: 610, windows, skip: 7 }), null);
    // the window behind it has its top edge covered by the one she left: she passes in front of that too
    assert.equal(findLanding({ ...base, fromFootY: 610, toFootY: 660, windows, skip: 7 }), null);
    // and comes to rest on the one whose top edge shows below both
    const landing = findLanding({ ...base, fromFootY: 760, toFootY: 780, windows, skip: 7 });
    assert.deepEqual(landing, { footY: 770, perch: { kind: "window", id: 9, bounds: { ...under } } });
    // the ground is always there
    assert.deepEqual(findLanding({ ...base, fromFootY: 800, toFootY: 840, windows: [sat], skip: 7 }), { footY: 825, perch: { kind: "ground" } });
});

test("sitting on a window that gets narrower: she moves along to the part that is left, and falls only when it is too short for her", () => {
    const perch = { kind: "window" as const, id: 9, bounds: { x: 300, y: 600, width: 600, height: 300 } };
    // sitting 60 px from its right end, needing 100 px to each side; the right end comes in by 150 px
    const narrower = updatePerch(perch, [{ id: 9, x: 300, y: 600, width: 450, height: 300 }], 840, 100);
    assert.equal(narrower.kind, "stay");
    if (narrower.kind === "stay") {
        assert.equal(narrower.dx, 650 - 840, "to where there is room for her again");
        assert.equal(narrower.dy, 0);
        assert.equal(narrower.perch.kind === "window" && narrower.perch.bounds.width, 450);
    }
    // standing (no need) she would have fallen off its end
    assert.deepEqual(updatePerch(perch, [{ id: 9, x: 300, y: 600, width: 450, height: 300 }], 840), { kind: "fall" });
    // the left end comes in: as when she stands, she keeps her distance from that end (carried with it), then kept on it
    const left = updatePerch(perch, [{ id: 9, x: 500, y: 600, width: 400, height: 300 }], 420, 100);
    assert.ok(left.kind === "stay" && left.dx === 200, "620 is on what is left of it");
    const leftEnd = updatePerch(perch, [{ id: 9, x: 500, y: 600, width: 400, height: 300 }], 340, 100);
    assert.ok(leftEnd.kind === "stay" && leftEnd.dx === 600 - 340, "540 is too near its end: along to 600");
    // moved and resized together: carried with it, then kept on it
    const both = updatePerch(perch, [{ id: 9, x: 340, y: 580, width: 300, height: 300 }], 840, 100);
    assert.ok(both.kind === "stay" && both.dx === 540 - 840 && both.dy === -20);
    // with room to spare nothing changes
    const same = updatePerch(perch, [{ id: 9, x: 300, y: 600, width: 580, height: 300 }], 600, 100);
    assert.ok(same.kind === "stay" && same.dx === 0);
    // too short to sit on at all: she is not slid about; where she is decides (here, past its end: she falls)
    assert.deepEqual(updatePerch(perch, [{ id: 9, x: 300, y: 600, width: 150, height: 300 }], 840, 100), { kind: "fall" });
    const short = updatePerch(perch, [{ id: 9, x: 300, y: 600, width: 150, height: 300 }], 380, 100);
    assert.ok(short.kind === "stay" && short.dx === 0, "still on it: the page decides whether she stands up");
});

test("the window she is on, in your hand: it went as the pointer went, with the button down", () => {
    // dragged by its title bar: it goes exactly where the pointer goes (read a moment apart: a few points off)
    assert.equal(carriedByHand({ x: 40, y: -12 }, { x: 43, y: -10 }, true), true);
    // fast: read a moment apart, further off, and still the same drag
    assert.equal(carriedByHand({ x: 240, y: 0 }, { x: 280, y: 6 }, true), true);
    // the button is up, or not known (not a Mac): it moved by itself, or a script moved it
    assert.equal(carriedByHand({ x: 40, y: 0 }, { x: 40, y: 0 }, false), false);
    assert.equal(carriedByHand({ x: 40, y: 0 }, { x: 40, y: 0 }, null), false);
    // the pointer went elsewhere (dragging something else while the window moves by itself)
    assert.equal(carriedByHand({ x: 40, y: 0 }, { x: -60, y: 30 }, true), false);
    assert.equal(carriedByHand({ x: 0, y: 0 }, { x: 0, y: 0 }, true), false, "nothing moved: nothing to go by");
    assert.equal(carriedByHand({ x: HAND_MIN_PX - 1, y: 0 }, { x: HAND_MIN_PX - 1, y: 0 }, true), false, "a twitch is not a drag");
    // once in your hand, a window held still is still in your hand…
    assert.equal(carriedByHand({ x: 0, y: 0 }, { x: 1, y: 0 }, true, true), true);
    // …until the window stops where the pointer goes on (at the top of the screen), or you let go
    assert.equal(carriedByHand({ x: 0, y: 0 }, { x: 0, y: -(HAND_SLACK_PX + 30) }, true, true), false);
    assert.equal(carriedByHand({ x: 20, y: 0 }, { x: 20, y: 0 }, false, true), false);
});

