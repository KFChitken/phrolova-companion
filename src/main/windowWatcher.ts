// Reads where other apps' windows are, so she can land on top of them.
// macOS only: a small JavaScript-for-Automation script (run by the built-in `osascript`, nothing to install) calls
// CGWindowListCopyWindowInfo in a loop and prints one JSON line per snapshot. Window bounds, owner and layer do not
// need the Screen Recording permission (only window titles would, and we do not read them).
// The helper exits after a fixed number of snapshots and is restarted, so memory the bridge may leak never builds up.
// On other systems, or if the helper fails, the list stays empty and she simply lands on the bottom of the screen.
import { type ChildProcess, spawn } from "node:child_process";

import type { ScreenWindow } from "../shared/geometry";

const SCRIPT = `
function run(argv) {
    ObjC.import("CoreGraphics");
    ObjC.import("Foundation");
    var interval = parseFloat(argv[0]) || 0.3;
    var count = parseInt(argv[1], 10) || 200;
    var out = $.NSFileHandle.fileHandleWithStandardOutput;
    for (var n = 0; n < count; n++) {
        // 1 = on-screen windows only, 16 = leave out desktop elements; 0 = no relative window
        var list = ObjC.deepUnwrap(ObjC.castRefToObject($.CGWindowListCopyWindowInfo(1 | 16, 0))) || [];
        var rows = [];
        for (var i = 0; i < list.length; i++) {
            var w = list[i];
            var b = w.kCGWindowBounds || {};
            rows.push([w.kCGWindowNumber, w.kCGWindowOwnerPID, w.kCGWindowLayer, w.kCGWindowAlpha, b.X, b.Y, b.Width, b.Height]);
        }
        out.writeData($(JSON.stringify(rows) + "\\n").dataUsingEncoding($.NSUTF8StringEncoding));
        delay(interval);
    }
}
`;

/** Windows smaller than this are tooltips, badges and the like */
const MIN_SIZE = 60;

export class WindowWatcher {
    private child: ChildProcess | null = null;
    private intervalMs = 0;
    private buffer = "";
    private failures = 0;
    private fake: ScreenWindow[] | null = null;
    private waiters: (() => void)[] = [];
    /** Latest snapshot, front-to-back, without our own windows; null until the first one arrives */
    latest: ScreenWindow[] | null = null;
    /** Called with every new snapshot */
    onUpdate: (windows: ScreenWindow[]) => void = () => {};

    constructor(private readonly ownPid: number) {}

    /** Start (or change the rate of) polling */
    start(intervalMs: number): void {
        if (this.fake) return;
        if (process.platform !== "darwin" || this.failures >= 3) {
            this.publish([]);
            return;
        }
        if (this.child && this.intervalMs === intervalMs) return;
        this.stop();
        this.intervalMs = intervalMs;
        this.spawnHelper();
    }

    stop(): void {
        this.intervalMs = 0;
        const child = this.child;
        this.child = null;
        child?.kill();
    }

    /** Resolve once a snapshot newer than this call has arrived (or after `timeoutMs`) */
    fresh(timeoutMs: number): Promise<void> {
        if (this.fake || process.platform !== "darwin" || this.failures >= 3) return Promise.resolve();
        return new Promise((resolve) => {
            const timer = setTimeout(done, timeoutMs);
            function done(): void {
                clearTimeout(timer);
                resolve();
            }
            this.waiters.push(done);
        });
    }

    /** Tests: replace the real window list (null = back to the real one) */
    setFake(windows: ScreenWindow[] | null): void {
        this.fake = windows;
        if (windows) {
            this.stop();
            this.publish(windows);
        }
    }

    private spawnHelper(): void {
        const child = spawn("osascript", ["-l", "JavaScript", "-e", SCRIPT, String(this.intervalMs / 1000), "200"], {
            stdio: ["ignore", "pipe", "pipe"]
        });
        this.child = child;
        this.buffer = "";
        child.stdout?.setEncoding("utf8");
        child.stdout?.on("data", (chunk: string) => {
            this.buffer += chunk;
            let nl: number;
            while ((nl = this.buffer.indexOf("\n")) >= 0) {
                const line = this.buffer.slice(0, nl);
                this.buffer = this.buffer.slice(nl + 1);
                this.parse(line);
            }
        });
        let stderr = "";
        child.stderr?.setEncoding("utf8");
        child.stderr?.on("data", (chunk: string) => (stderr += chunk));
        child.on("exit", (code) => {
            if (this.child !== child) return; // stopped on purpose
            this.child = null;
            if (code !== 0) {
                this.failures++;
                console.warn(`[windows] window list helper exited (${code}): ${stderr.trim().slice(0, 300)}`);
                if (this.failures >= 3) {
                    console.warn("[windows] giving up; she will only land on the bottom of the screen");
                    this.publish([]);
                    return;
                }
            }
            // finished its run of snapshots (or failed once): start a fresh one
            if (this.intervalMs > 0) this.spawnHelper();
        });
        child.on("error", (err) => {
            console.warn("[windows] cannot run osascript:", err.message);
            this.failures = 3;
            this.publish([]);
        });
    }

    private parse(line: string): void {
        let rows: unknown;
        try {
            rows = JSON.parse(line);
        } catch {
            return;
        }
        if (!Array.isArray(rows)) return;
        const windows: ScreenWindow[] = [];
        for (const row of rows) {
            if (!Array.isArray(row)) continue;
            const [id, pid, layer, alpha, x, y, width, height] = row.map(Number) as number[];
            // layer 0 = ordinary app windows (the Dock, menu bar and floating panels are on higher layers)
            if (layer !== 0 || pid === this.ownPid || !(alpha! > 0)) continue;
            if (!(width! >= MIN_SIZE && height! >= MIN_SIZE)) continue;
            windows.push({ id: id!, x: x!, y: y!, width: width!, height: height! });
        }
        this.failures = 0;
        this.publish(windows);
    }

    private publish(windows: ScreenWindow[]): void {
        this.latest = windows;
        const waiters = this.waiters;
        this.waiters = [];
        for (const w of waiters) w();
        this.onUpdate(windows);
    }
}
