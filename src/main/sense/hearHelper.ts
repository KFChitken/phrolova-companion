// The recording helper as a child process: built from tools/mac-sense/hear.swift on the Mac the first time listening
// is turned on (it needs Xcode's command line tools; nothing is downloaded), then started with the apps to listen to.
// PCM comes on its stdout, status lines (JSON) on its stderr. Closing its stdin stops it.
import { type ChildProcess, execFile, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";

import type { BuildResult, HearHelper, TapEvent, TapHandlers, TapProcess } from "./hear";

function run(cmd: string, args: string[], timeoutMs: number): Promise<{ code: number | null; out: string; err: string }> {
    return new Promise((resolve) => {
        execFile(cmd, args, { timeout: timeoutMs, maxBuffer: 4 * 1024 * 1024 }, (error, stdout, stderr) => {
            const raw = (error as { code?: unknown } | null)?.code;
            const code = !error ? 0 : typeof raw === "number" ? raw : -1;
            resolve({ code, out: String(stdout), err: String(stderr) });
        });
    });
}

/** Parses the helper's stderr lines */
export function parseTapLine(line: string): TapEvent | null {
    try {
        const v = JSON.parse(line) as Record<string, unknown>;
        switch (v["event"]) {
            case "permission":
                return { event: "permission", state: v["state"] === "granted" || v["state"] === "denied" ? v["state"] : "unknown" };
            case "tapping":
                return {
                    event: "tapping",
                    pids: Array.isArray(v["pids"]) ? v["pids"].filter((p): p is number => typeof p === "number") : [],
                    bundles: Array.isArray(v["bundles"]) ? v["bundles"].filter((b): b is string => typeof b === "string") : []
                };
            case "waiting":
                return { event: "waiting" };
            case "error":
                return { event: "error", message: String(v["message"] ?? "") };
        }
    } catch {
        // not one of ours (a system log line)
    }
    return null;
}

/** macOS major.minor, e.g. 14.2 → 14.02 (null elsewhere) */
function macVersion(release: string): number | null {
    // Darwin 23.2 = macOS 14.2
    const m = release.match(/^(\d+)\.(\d+)/);
    if (!m) return null;
    return Number(m[1]) - 9 + Number(m[2]) / 100;
}

export function macHearHelper(opts: { source: string; dir: string; osRelease: string; log?: (m: string) => void }): HearHelper {
    let building: Promise<BuildResult> | null = null;
    let binary: string | null = null;

    async function build(): Promise<BuildResult> {
        const version = macVersion(opts.osRelease);
        if (version !== null && version < 14.02) return { ok: false, reason: "unsupported" };
        if (!existsSync(opts.source)) return { ok: false, reason: "failed", detail: `找不到 ${opts.source}` };
        const hash = createHash("sha256").update(readFileSync(opts.source)).digest("hex").slice(0, 12);
        const out = join(opts.dir, `hear-${hash}`);
        if (existsSync(out)) {
            binary = out;
            return { ok: true };
        }
        // `xcode-select -p` fails quietly without the tools; calling swiftc then would pop up an install dialog
        const tools = await run("/usr/bin/xcode-select", ["-p"], 10_000);
        if (tools.code !== 0) return { ok: false, reason: "no_tools" };
        mkdirSync(opts.dir, { recursive: true });
        const tmp = `${out}.building`;
        opts.log?.("[眼睛] 正在编译录音小工具…");
        const r = await run("/usr/bin/xcrun", ["swiftc", "-O", "-o", tmp, opts.source], 300_000);
        if (r.code !== 0 || !existsSync(tmp)) {
            rmSync(tmp, { force: true });
            return { ok: false, reason: "failed", detail: (r.err || r.out).trim().split("\n").slice(-3).join(" ") };
        }
        renameSync(tmp, out);
        binary = out;
        return { ok: true };
    }

    return {
        ensure: () => {
            if (binary && existsSync(binary)) return Promise.resolve({ ok: true });
            building ??= build().finally(() => {
                building = null;
            });
            return building;
        },
        tap: (bundles: string[], on: TapHandlers): TapProcess => {
            const args = ["tap", ...bundles.flatMap((b) => ["--bundle", b])];
            let child: ChildProcess | null = spawn(binary!, args, { stdio: ["pipe", "pipe", "pipe"] });
            let errBuf = "";
            child.stdout!.on("data", (chunk: Buffer) => on.audio(chunk));
            child.stderr!.on("data", (chunk: Buffer) => {
                errBuf += chunk.toString("utf8");
                let nl: number;
                while ((nl = errBuf.indexOf("\n")) >= 0) {
                    const line = errBuf.slice(0, nl).trim();
                    errBuf = errBuf.slice(nl + 1);
                    const e = line ? parseTapLine(line) : null;
                    if (e) on.event(e);
                }
            });
            child.on("error", (err) => opts.log?.(`[眼睛] 录音小工具启动失败：${err.message}`));
            child.on("exit", (code) => {
                child = null;
                on.exit(code);
            });
            return {
                stop: () => {
                    const c = child;
                    child = null;
                    if (!c) return;
                    c.removeAllListeners("exit");
                    c.stdin?.end();
                    const kill = setTimeout(() => c.exitCode === null && c.kill("SIGKILL"), 2000);
                    c.once("exit", () => clearTimeout(kill));
                }
            };
        }
    };
}

/** Tests: a helper that builds at once and never hears anything (lines are put in with Hearing.addHeard) */
export function fakeHearHelper(): HearHelper & { last: string[] | null } {
    const self = {
        last: null as string[] | null,
        ensure: async (): Promise<BuildResult> => ({ ok: true }),
        tap: (bundles: string[], on: TapHandlers): TapProcess => {
            self.last = bundles;
            setTimeout(() => {
                on.event({ event: "permission", state: "granted" });
                on.event({ event: "tapping", pids: [4242], bundles: bundles.map((b) => `${b}.helper`) });
            }, 10);
            return { stop: () => undefined };
        }
    };
    return self;
}
