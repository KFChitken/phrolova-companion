import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { stamp, startRunLog } from "../src/main/runLog.ts";

const settle = (): Promise<void> => new Promise((r) => setTimeout(r, 100));

test("the run log keeps what the console says, with the local time, and starts over when it gets big", async () => {
    const dir = join(mkdtempSync(join(tmpdir(), "runlog-")), "logs");
    // a big log left from last time is kept as main.log.1 and a new one begins
    const quiet = { log: console.log, info: console.info, warn: console.warn, error: console.error };
    const big = "x".repeat(3 * 1024 * 1024);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "main.log"), big);
    // the console itself stays quiet in this test
    console.log = console.info = console.warn = console.error = (): void => undefined;
    try {
        const log = startRunLog(dir);
        assert.equal(log.path, join(dir, "main.log"));
        console.log("[drop] falling from feet y=%d", 900);
        console.warn("careful");
        console.error(new Error("broken"));
        log.write("[pet:warning] something");
        await settle();
        const text = readFileSync(log.path, "utf8");
        assert.ok(existsSync(`${log.path}.1`) && readFileSync(`${log.path}.1`, "utf8") === big, "the old big log is kept as main.log.1");
        assert.match(text, /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d\.\d{3} ---- started/m);
        assert.match(text, /\d\d:\d\d:\d\d\.\d{3} \[drop\] falling from feet y=900\n/);
        assert.match(text, /WARN careful\n/);
        assert.match(text, /ERROR Error: broken/);
        assert.match(text, /\[pet:warning\] something\n/);
    } finally {
        Object.assign(console, quiet);
    }
});

test("local time stamps", () => {
    assert.equal(stamp(new Date(2026, 11, 10, 2, 4, 5, 7)), "2026-12-10 02:04:05.007");
});
