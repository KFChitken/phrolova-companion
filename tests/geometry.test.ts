import assert from "node:assert/strict";
import { test } from "node:test";

import { defaultPetPosition, findLanding, isOnSomeDisplay, updatePerch, type ScreenWindow } from "../src/shared/geometry.ts";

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
