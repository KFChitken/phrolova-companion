// Reads where other apps' windows are, so she can land on top of them.
// macOS only: a small JavaScript-for-Automation script (run by the built-in `osascript`, nothing to install) calls
// CGWindowListCopyWindowInfo in a loop and prints one JSON line per snapshot. Window bounds, owner (pid and app name)
// and layer do not need the Screen Recording permission (only window titles would, and we do not read them).
// The helper exits after a fixed number of snapshots and is restarted, so memory the bridge may leak never builds up.
// On other systems, or if the helper fails, the list stays empty and she simply lands on the bottom of the screen.
import { type ChildProcess, spawn } from "node:child_process";

import type { ScreenWindow } from "../shared/geometry";

/**
 * Snapshots come every QUICK_MS for QUICK_FOR_MS after the window she is on was seen to move. (One look at the window
 * list takes about a millisecond: measured on a MacBook Air with 29 windows on screen, 2026-12.) At 40 ms, and with her
 * gliding after each look, she trailed a window shaken on the Mac by up to about her own height.
 */
export const QUICK_MS = 20;
/**
 * Sitting on a window's edge, the list is read this often (ms) while the window she is on stays where it is: a window
 * that starts to move is seen to move soon after, and so is a window in your hand (see carriedByHand in geometry.ts).
 */
export const SEATED_LOOK_MS = 60;
const QUICK_FOR_MS = 1500;
/** A helper lives for about this long at its ordinary pace (ms), then a fresh one takes over */
const HELPER_LIFE_MS = 60_000;

/**
 * The helper's script. `argv`: seconds between snapshots, how many snapshots it lives for, and (optional) the number
 * of one window that is looked at more closely, with the seconds between snapshots for a while after that window was
 * seen to move: she is on it and is carried along, and at a few looks a second a window that is shaken to and fro is
 * back where it was by the next look.
 */
export const WATCHER_SCRIPT = `
function run(argv) {
    ObjC.import("CoreGraphics");
    ObjC.import("Foundation");
    var interval = parseFloat(argv[0]) || 0.3;
    var count = parseInt(argv[1], 10) || 200;
    var riding = parseInt(argv[2], 10) || 0;
    var quick = parseFloat(argv[3]) || 0;
    var was = null;
    var quickUntil = 0;
    var out = $.NSFileHandle.fileHandleWithStandardOutput;
    // (a quick snapshot uses up a quarter of a slow one: a long drag does not end the helper in the middle of it)
    for (var n = 0; n < count; n += Date.now() < quickUntil ? 0.25 : 1) {
        // 1 = on-screen windows only, 16 = leave out desktop elements; 0 = no relative window
        var list = ObjC.deepUnwrap(ObjC.castRefToObject($.CGWindowListCopyWindowInfo(1 | 16, 0))) || [];
        var rows = [];
        var at = "";
        for (var i = 0; i < list.length; i++) {
            var w = list[i];
            var b = w.kCGWindowBounds || {};
            rows.push([w.kCGWindowNumber, w.kCGWindowOwnerPID, w.kCGWindowLayer, w.kCGWindowAlpha, b.X, b.Y, b.Width, b.Height, w.kCGWindowOwnerName || ""]);
            if (riding && w.kCGWindowNumber === riding) at = [b.X, b.Y, b.Width, b.Height].join(",");
        }
        if (riding && quick > 0 && was !== null && at !== was) quickUntil = Date.now() + ${QUICK_FOR_MS};
        was = at;
        // whether the left mouse button is down right now (0 = combined session state, 0 = left button)
        var button = -1;
        try {
            button = $.CGEventSourceButtonState(0, 0) ? 1 : 0;
        } catch (e) {}
        out.writeData($(JSON.stringify({ b: button, w: rows }) + "\\n").dataUsingEncoding($.NSUTF8StringEncoding));
        delay(Date.now() < quickUntil ? quick : interval);
    }
}
`;

/** Windows smaller than this are tooltips, badges and the like */
const MIN_SIZE = 60;

/**
 * One line from the helper: `{"b": 0|1|-1, "w": [[id, pid, layer, alpha, x, y, width, height, app], ...]}` (an
 * older helper printed just the list, without the app name). Returns the ordinary windows of other apps, front to back, and whether the left
 * mouse button is down (null when unknown), or null for a line that is not a snapshot.
 */
export function parseSnapshot(line: string, ownPid: number): { windows: ScreenWindow[]; leftButtonDown: boolean | null } | null {
    let data: unknown;
    try {
        data = JSON.parse(line);
    } catch {
        return null;
    }
    const snapshot = data as { b?: unknown; w?: unknown } | null;
    const rows = Array.isArray(data) ? data : snapshot?.w;
    if (!Array.isArray(rows)) return null;
    const windows: ScreenWindow[] = [];
    for (const row of rows) {
        if (!Array.isArray(row)) continue;
        const [id, pid, layer, alpha, x, y, width, height] = row.slice(0, 8).map(Number) as number[];
        const app = typeof row[8] === "string" && row[8] ? row[8] : undefined;
        // layer 0 = ordinary app windows (the Dock, menu bar and floating panels are on higher layers)
        if (layer !== 0 || pid === ownPid || !(alpha! > 0)) continue;
        if (!(width! >= MIN_SIZE && height! >= MIN_SIZE)) continue;
        windows.push({ id: id!, x: x!, y: y!, width: width!, height: height!, ...(app ? { app } : {}) });
    }
    const b = Array.isArray(data) ? undefined : snapshot?.b;
    return { windows, leftButtonDown: b === 1 ? true : b === 0 ? false : null };
}

export class WindowWatcher {
    private child: ChildProcess | null = null;
    private intervalMs = 0;
    /** The window that is looked at more closely while it moves (its number; 0 = none) */
    private riding = 0;
    private buffer = "";
    private failures = 0;
    private fake: ScreenWindow[] | null = null;
    private waiters: (() => void)[] = [];
    /** The first snapshot has been described in the log */
    private reported = false;
    /** Her own windows she stands on (her platform, main/platform.ts): in front of every other window */
    private own: ScreenWindow[] = [];
    /** The latest snapshot of other apps' windows alone; null until the first one arrives */
    private apps: ScreenWindow[] | null = null;
    /**
     * What she can stand on, front to back: her own platform first (it is always in front), then the latest
     * snapshot of other apps' windows; null until either is known
     */
    latest: ScreenWindow[] | null = null;
    /** Called with every new snapshot, and when her own windows change */
    onUpdate: (windows: ScreenWindow[]) => void = () => {};
    /** Called with every snapshot that says whether the left mouse button is down (macOS) */
    onButton: (down: boolean) => void = () => {};

    private readonly ownPid: number;

    constructor(ownPid: number) {
        this.ownPid = ownPid;
    }

    /**
     * Start (or change the rate of) polling. `riding`: the number of the window she is on (0 = none): while it moves
     * it is looked at every QUICK_MS, so she is carried along with it and not slid after it.
     */
    start(intervalMs: number, riding = 0): void {
        if (this.fake) return;
        if (process.platform !== "darwin" || this.failures >= 3) {
            this.publish([]);
            return;
        }
        if (this.child && this.intervalMs === intervalMs && this.riding === riding) return;
        this.stop();
        this.intervalMs = intervalMs;
        this.riding = riding;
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

    /** Other apps' windows alone, front to back (the latest snapshot, without her platform); null until it arrives */
    get others(): ScreenWindow[] | null {
        return this.apps;
    }

    /**
     * Her own windows to stand on, put in front of the others (her platform; empty: none). The list is told again at
     * once: what stands on a window that is now covered, or no longer there, finds out without waiting for a snapshot.
     */
    setOwn(windows: ScreenWindow[]): void {
        if (JSON.stringify(windows) === JSON.stringify(this.own)) return;
        this.own = windows.map((w) => ({ ...w }));
        this.tell();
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
        const looks = Math.min(600, Math.max(100, Math.round(HELPER_LIFE_MS / this.intervalMs)));
        const args = [String(this.intervalMs / 1000), String(looks), String(this.riding), String(Math.min(QUICK_MS, this.intervalMs) / 1000)];
        const child = spawn("osascript", ["-l", "JavaScript", "-e", WATCHER_SCRIPT, ...args], { stdio: ["ignore", "pipe", "pipe"] });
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
        const snapshot = parseSnapshot(line, this.ownPid);
        if (!snapshot) return;
        if (!this.reported) {
            this.reported = true;
            const button = snapshot.leftButtonDown === null ? "not available" : "available";
            console.log(`[windows] helper running: ${snapshot.windows.length} other windows; mouse button state ${button}`);
        }
        if (snapshot.leftButtonDown !== null) this.onButton(snapshot.leftButtonDown);
        this.failures = 0;
        this.publish(snapshot.windows);
    }

    private publish(windows: ScreenWindow[]): void {
        this.apps = windows;
        const waiters = this.waiters;
        this.waiters = [];
        for (const w of waiters) w();
        this.tell();
    }

    private tell(): void {
        this.latest = this.apps || this.own.length ? [...this.own, ...(this.apps ?? [])] : null;
        this.onUpdate(this.latest ?? []);
    }
}
