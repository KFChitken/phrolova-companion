import assert from "node:assert/strict";
import { test } from "node:test";
import vm from "node:vm";

import { parseSnapshot, QUICK_MS, WATCHER_SCRIPT } from "../src/main/windowWatcher.ts";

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

/**
 * The helper's own script, run here with made-up windows in place of the Mac's (`lists(n)`: what the n-th look sees).
 * A look takes 20 ms. Gives the pauses it took between looks (s) and the lines it printed.
 */
function runHelper(args: string[], lists: (n: number) => unknown[]): { delays: number[]; lines: string[] } {
    let now = 1_000_000;
    let looks = 0;
    const delays: number[] = [];
    const lines: string[] = [];
    const dollar = Object.assign((text: string) => ({ dataUsingEncoding: () => text }), {
        NSFileHandle: { fileHandleWithStandardOutput: { writeData: (line: string) => lines.push(line) } },
        NSUTF8StringEncoding: 4,
        CGWindowListCopyWindowInfo: () => lists(looks++),
        CGEventSourceButtonState: () => 0
    });
    const sandbox = {
        ObjC: { import: () => {}, deepUnwrap: (x: unknown) => x, castRefToObject: (x: unknown) => x },
        $: dollar,
        delay: (seconds: number) => {
            delays.push(seconds);
            now += seconds * 1000 + 20;
        },
        Date: { now: () => now }
    };
    vm.runInNewContext(`${WATCHER_SCRIPT}\nrun(${JSON.stringify(args)});`, sandbox);
    return { delays, lines };
}
const cgWindow = (id: number, x: number) => ({
    kCGWindowNumber: id,
    kCGWindowOwnerPID: 50,
    kCGWindowLayer: 0,
    kCGWindowAlpha: 1,
    kCGWindowBounds: { X: x, Y: 300, Width: 800, Height: 500 },
    kCGWindowOwnerName: "Notes"
});

test("the helper looks many times a second while the window she is on moves, and only then", () => {
    const quick = 0.06;
    assert.ok(QUICK_MS >= 20 && QUICK_MS <= 100, "many looks a second, not hundreds");
    // the window she is on (7) is still for three looks, is dragged until the 9th and then left alone; another
    // window (8) never stops moving
    const x7 = (n: number): number => (n < 3 ? 100 : n < 9 ? 100 + (n - 2) * 40 : 340);
    const { delays, lines } = runHelper(["0.25", "30", "7", String(quick)], (n) => [cgWindow(8, n * 5), cgWindow(7, x7(n))]);
    assert.deepEqual(delays.slice(0, 3), [0.25, 0.25, 0.25], "nothing she is on has moved yet: a few looks a second");
    // from the look that saw it move, and for a second and a half after the last move (seen by the 9th look; a
    // quick look and its pause take 80 ms here)
    assert.ok(delays.slice(3, 27).every((d) => d === quick), `quick looks while it moves and just after: ${delays.slice(3, 28).join(" ")}`);
    assert.ok(delays.slice(27).every((d) => d === 0.25), "then a few looks a second again");
    assert.ok(delays.length > 30, `a quick look uses up less of the helper's life than a slow one (${delays.length} looks)`);
    assert.equal(lines.length, delays.length);
    assert.deepEqual(parseSnapshot(lines[5]!, 99)?.windows.map((w) => [w.id, w.x]), [[8, 25], [7, 220]], "every look is a snapshot like any other");
});

test("the helper keeps its pace when she is on no window, whatever moves", () => {
    const { delays } = runHelper(["0.4", "5"], (n) => [cgWindow(7, n * 30), cgWindow(8, n * 5)]);
    assert.deepEqual(delays, [0.4, 0.4, 0.4, 0.4, 0.4]);
    const zero = runHelper(["0.4", "5", "0", "0.06"], (n) => [cgWindow(7, n * 30)]);
    assert.deepEqual(zero.delays, [0.4, 0.4, 0.4, 0.4, 0.4]);
});
