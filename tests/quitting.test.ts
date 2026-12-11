import assert from "node:assert/strict";
import { test } from "node:test";

import { QUIT_CLOSE_MS, QUIT_EXIT_MS, QUIT_SAVE_MS, QuitGuard, type QuitWindow } from "../src/main/quitting.ts";

/** A guard on a hand-driven clock, with windows and an exit that only record what happened */
function rig(windows: string[] = []) {
    let now = 0;
    const timers: { at: number; fn: () => void; id: number }[] = [];
    let nextId = 1;
    const events: string[] = [];
    const open = new Set(windows);
    const guard = new QuitGuard({
        windows: (): QuitWindow[] => [...open].map((name) => ({ name, destroy: () => (open.delete(name), events.push(`destroy ${name}`)) })),
        release: () => events.push("release"),
        hardExit: () => events.push("exit"),
        log: (m) => events.push(m),
        setTimer: (fn, ms) => {
            const t = { at: now + ms, fn, id: nextId++ };
            timers.push(t);
            return t.id;
        },
        clearTimer: (id) => {
            const i = timers.findIndex((t) => t.id === id);
            if (i >= 0) timers.splice(i, 1);
        }
    });
    const advance = (ms: number): void => {
        const end = now + ms;
        for (;;) {
            timers.sort((a, b) => a.at - b.at);
            const t = timers[0];
            if (!t || t.at > end) break;
            timers.shift();
            now = t.at;
            t.fn();
        }
        now = end;
    };
    return { guard, events, open, advance, pending: () => timers.length };
}

test("a quit that finishes by itself is left alone", () => {
    const { guard, events, advance, pending } = rig(["弗洛洛"]);
    assert.equal(guard.begin(), true);
    assert.equal(guard.begin(), false, "only the first 「退出」 starts it");
    assert.equal(guard.started, true);
    guard.closingWindows();
    guard.done();
    assert.equal(pending(), 0, "no timer is left behind");
    advance(QUIT_SAVE_MS * 2);
    assert.ok(!events.includes("exit") && !events.some((e) => e.startsWith("destroy")));
    assert.ok(events.includes("[退出] 开始退出") && events.includes("[退出] 窗口都关了，收尾"));
});

test("windows still open after the closing began are destroyed, and Electron may then finish", () => {
    const { guard, events, advance, open } = rig(["弗洛洛", "常开耳朵 · 弗洛洛"]);
    guard.begin();
    advance(2000);
    guard.closingWindows();
    advance(QUIT_CLOSE_MS - 1);
    assert.equal(open.size, 2, "not before the grace time");
    advance(1);
    assert.equal(open.size, 0, "what was left is destroyed");
    assert.ok(events.some((e) => e.includes("还开着的窗口：弗洛洛、常开耳朵 · 弗洛洛")), "and named in the log");
    // destroying them let Electron finish: no hard exit
    guard.done();
    advance(QUIT_EXIT_MS * 2);
    assert.ok(!events.includes("exit"));
});

test("if even that does not end it, the process ends anyway, after letting go of the voice service", () => {
    const { guard, events, advance } = rig(["常开耳朵 · 弗洛洛"]);
    guard.begin();
    guard.closingWindows();
    advance(QUIT_CLOSE_MS + QUIT_EXIT_MS);
    const release = events.indexOf("release");
    assert.ok(release >= 0 && events.indexOf("exit") > release, events.join(" | "));
    assert.equal(events.filter((e) => e === "exit").length, 1);
    advance(QUIT_SAVE_MS);
    assert.equal(events.filter((e) => e === "exit").length, 1, "only once");
});

test("a quit that never gets to closing the windows is capped too", () => {
    const { guard, events, advance } = rig(["弗洛洛"]);
    guard.begin();
    advance(QUIT_SAVE_MS - 1);
    assert.ok(!events.some((e) => e.startsWith("destroy")), "the chat gets its time to put the conversation away");
    advance(1 + QUIT_EXIT_MS);
    assert.ok(events.includes("destroy 弗洛洛") && events.includes("exit"));
});

test("a window that will not be destroyed or listed does not stop the exit", () => {
    const events: string[] = [];
    const guard = new QuitGuard({
        windows: () => [{ name: "坏窗口", destroy: () => { throw new Error("Object has been destroyed"); } }],
        release: () => {
            throw new Error("voice service gone");
        },
        hardExit: () => events.push("exit"),
        log: (m) => events.push(m),
        setTimer: (fn) => (fn(), 0)
    });
    guard.begin();
    assert.ok(events.includes("exit"), events.join(" | "));
});
