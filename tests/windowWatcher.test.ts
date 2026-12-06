import assert from "node:assert/strict";
import { test } from "node:test";

import { parseSnapshot } from "../src/main/windowWatcher.ts";

const row = (id: number, pid: number, layer = 0, alpha = 1, x = 0, y = 0, w = 400, h = 300) => [id, pid, layer, alpha, x, y, w, h];

test("a snapshot gives other apps' ordinary windows and the mouse button", () => {
    const line = JSON.stringify({
        b: 1,
        w: [row(1, 50), row(2, 99), row(3, 50, 25), row(4, 50, 0, 0), row(5, 50, 0, 1, 0, 0, 30, 30), row(6, 51, 0, 1, 10, 20, 800, 600)]
    });
    const s = parseSnapshot(line, 99);
    assert.deepEqual(
        s?.windows.map((w) => w.id),
        [1, 6] // own window, menu-bar layer, invisible and tiny windows left out
    );
    assert.deepEqual(s?.windows[1], { id: 6, x: 10, y: 20, width: 800, height: 600 });
    assert.equal(s?.leftButtonDown, true);
});

test("button up, unknown, and the older list-only format", () => {
    assert.equal(parseSnapshot(JSON.stringify({ b: 0, w: [] }), 1)?.leftButtonDown, false);
    assert.equal(parseSnapshot(JSON.stringify({ b: -1, w: [] }), 1)?.leftButtonDown, null);
    const old = parseSnapshot(JSON.stringify([row(7, 2)]), 1);
    assert.deepEqual(old?.windows.map((w) => w.id), [7]);
    assert.equal(old?.leftButtonDown, null);
    assert.equal(parseSnapshot("not json", 1), null);
    assert.equal(parseSnapshot(JSON.stringify({ b: 1 }), 1), null);
});

test("the owning app's name is kept for the log", () => {
    const s = parseSnapshot(JSON.stringify({ b: 0, w: [[8, 3, 0, 1, 5, 6, 400, 300, "Finder"], [9, 3, 0, 1, 5, 6, 400, 300, ""]] }), 1);
    assert.deepEqual(s?.windows[0], { id: 8, x: 5, y: 6, width: 400, height: 300, app: "Finder" });
    assert.equal(s?.windows[1]?.app, undefined);
});
