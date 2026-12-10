// Her mouse and keyboard for level 3: a small helper built from tools/mac-hands/hands.swift on the Mac the first
// time she needs it (Xcode's command line tools, nothing downloaded), talking one JSON line per request. It runs only
// while a task you asked for or allowed is going, and it needs the Accessibility permission (辅助功能).
import { type ChildProcess, execFile, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";

export type MouseButton = "left" | "right" | "middle";

/** One request (coordinates in points, from the top left of the main display) */
export type MouseOp =
    | { op: "trusted"; prompt?: boolean }
    | { op: "screen" }
    | { op: "cursor" }
    | { op: "front" }
    /** The app whose ordinary window is on top there (the cursor when no point): where a click would land */
    | { op: "at"; x?: number; y?: number }
    | { op: "move"; x: number; y: number }
    | { op: "click"; x?: number; y?: number; button: MouseButton; count: number; mods?: string }
    | { op: "down" }
    | { op: "up" }
    | { op: "drag"; x: number; y: number; x2: number; y2: number; mods?: string }
    | { op: "scroll"; x?: number; y?: number; dx: number; dy: number; mods?: string }
    | { op: "type"; text: string }
    | { op: "key"; combo: string; repeat?: number }
    | { op: "hold"; combo: string; seconds: number };

export type MouseReply = ({ ok: true } & Record<string, unknown>) | { ok: false; error: string };

/** What is in front: the app, and the kind of thing that has the keyboard (AXSecureTextField = a password box) */
export interface FrontInfo {
    bundle: string;
    app: string;
    role: string;
    subrole: string;
}

export interface MouseHands {
    /** Built and ready (or why not) */
    ensure: () => Promise<{ ok: true } | { ok: false; why: string }>;
    send: (op: MouseOp) => Promise<MouseReply>;
    /** Stops the helper (it starts again with the next request) */
    close: () => void;
}

function run(cmd: string, args: string[], timeoutMs: number): Promise<{ code: number | null; out: string; err: string }> {
    return new Promise((resolve) => {
        execFile(cmd, args, { timeout: timeoutMs, maxBuffer: 4 * 1024 * 1024 }, (error, stdout, stderr) => {
            const raw = (error as { code?: unknown } | null)?.code;
            resolve({ code: !error ? 0 : typeof raw === "number" ? raw : -1, out: String(stdout), err: String(stderr) });
        });
    });
}

export function frontOf(r: MouseReply): FrontInfo | null {
    if (!r.ok) return null;
    const s = (k: string): string => (typeof r[k] === "string" ? (r[k] as string) : "");
    return { bundle: s("bundle"), app: s("app"), role: s("role"), subrole: s("subrole") };
}

export function macMouse(opts: { source: string; dir: string; log?: (m: string) => void }): MouseHands {
    let binary: string | null = null;
    let building: Promise<{ ok: true } | { ok: false; why: string }> | null = null;
    let child: ChildProcess | null = null;
    let waiting: { resolve: (r: MouseReply) => void; timer: ReturnType<typeof setTimeout> }[] = [];
    let chain: Promise<unknown> = Promise.resolve();

    async function build(): Promise<{ ok: true } | { ok: false; why: string }> {
        if (!existsSync(opts.source)) return { ok: false, why: `找不到 ${opts.source}` };
        const hash = createHash("sha256").update(readFileSync(opts.source)).digest("hex").slice(0, 12);
        const out = join(opts.dir, `hands-${hash}`);
        if (existsSync(out)) {
            binary = out;
            return { ok: true };
        }
        // without the command line tools, swiftc would pop up an install dialog: ask quietly first
        if ((await run("/usr/bin/xcode-select", ["-p"], 10_000)).code !== 0) return { ok: false, why: "要先装 Xcode 命令行工具（终端里运行 xcode-select --install）" };
        mkdirSync(opts.dir, { recursive: true });
        const tmp = `${out}.building`;
        opts.log?.("[动手] 正在编译鼠标键盘小工具…");
        const r = await run("/usr/bin/xcrun", ["swiftc", "-O", "-o", tmp, opts.source], 300_000);
        if (r.code !== 0 || !existsSync(tmp)) {
            rmSync(tmp, { force: true });
            return { ok: false, why: `编译鼠标键盘小工具失败：${(r.err || r.out).trim().split("\n").slice(-2).join(" ")}` };
        }
        renameSync(tmp, out);
        binary = out;
        return { ok: true };
    }

    function start(): ChildProcess {
        const c = spawn(binary!, [], { stdio: ["pipe", "pipe", "pipe"] });
        createInterface({ input: c.stdout! }).on("line", (line) => {
            const w = waiting.shift();
            if (!w) return;
            clearTimeout(w.timer);
            try {
                w.resolve(JSON.parse(line) as MouseReply);
            } catch {
                w.resolve({ ok: false, error: `看不懂的回答：${line.slice(0, 80)}` });
            }
        });
        c.stderr!.on("data", (d: Buffer) => opts.log?.(`[动手] ${String(d).trim()}`));
        c.on("exit", () => {
            if (child === c) child = null;
            for (const w of waiting.splice(0)) {
                clearTimeout(w.timer);
                w.resolve({ ok: false, error: "鼠标键盘小工具退出了" });
            }
        });
        return c;
    }

    function sendNow(op: MouseOp): Promise<MouseReply> {
        if (!binary) return Promise.resolve({ ok: false, error: "鼠标键盘小工具还没准备好" });
        child ??= start();
        const c = child;
        const ms = op.op === "hold" ? op.seconds * 1000 + 10_000 : 20_000;
        return new Promise((resolve) => {
            const timer = setTimeout(() => {
                waiting = waiting.filter((w) => w.timer !== timer);
                resolve({ ok: false, error: "鼠标键盘小工具没回应" });
                c.kill();
            }, ms);
            waiting.push({ resolve, timer });
            c.stdin!.write(`${JSON.stringify(op)}\n`);
        });
    }

    return {
        ensure: () => {
            if (binary && existsSync(binary)) return Promise.resolve({ ok: true });
            building ??= build().finally(() => {
                building = null;
            });
            return building;
        },
        // one request at a time, in order
        send: (op) => {
            const p = chain.then(() => sendNow(op));
            chain = p.catch(() => undefined);
            return p;
        },
        close: () => {
            child?.stdin?.end();
            child?.kill();
            child = null;
        }
    };
}

/** Tests: records what she did; the screen is 1440×900 points */
export function fakeMouse(): MouseHands & { calls: MouseOp[]; trusted: boolean; front: FrontInfo; at: { bundle: string; app: string } | null; fail: string | null } {
    const state = {
        calls: [] as MouseOp[],
        trusted: true,
        front: { bundle: "com.apple.Safari", app: "Safari", role: "AXTextField", subrole: "" } as FrontInfo,
        /** The app under any point (null: the one in front) */
        at: null as { bundle: string; app: string } | null,
        fail: null as string | null
    };
    let cursor = { x: 0, y: 0 };
    return Object.assign(state, {
        ensure: async () => ({ ok: true }) as const,
        send: async (op: MouseOp): Promise<MouseReply> => {
            if (op.op === "trusted") return { ok: true, trusted: state.trusted };
            if (op.op === "screen") return { ok: true, w: 1440, h: 900 };
            if (op.op === "cursor") return { ok: true, ...cursor };
            if (op.op === "front") return { ok: true, ...state.front };
            if (op.op === "at") return { ok: true, ...(state.at ?? { bundle: state.front.bundle, app: state.front.app }) };
            state.calls.push(op);
            if (state.fail && op.op === state.fail) return { ok: false, error: "测试：这一步失败" };
            if ("x" in op && typeof op.x === "number" && typeof op.y === "number") cursor = { x: op.x, y: op.y };
            if (op.op === "drag") cursor = { x: op.x2, y: op.y2 };
            return { ok: true };
        },
        close: () => undefined
    });
}
