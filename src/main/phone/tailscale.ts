// Tailscale on this Mac: finds its command line, reads whether it is logged in and what the Mac is called
// on the owner's tailnet, and points Tailscale Serve (HTTPS on the tailnet name, with a real certificate) at
// the phone service on 127.0.0.1. Serve only reaches devices on the owner's own tailnet; Funnel (the public
// internet) is never used.
//
// Everything that runs the command goes through a CliSpawner, so the tests can feed it recorded output.
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { delimiter, join } from "node:path";

import type { TailscaleState } from "../../shared/phone";

/** Where the command line lives: inside the Mac app (App Store and standalone), then the optional CLI links */
export const CLI_CANDIDATES = [
    "/Applications/Tailscale.app/Contents/MacOS/Tailscale",
    "/usr/local/bin/tailscale",
    "/opt/homebrew/bin/tailscale"
];

/** HTTPS ports tried on the tailnet name when the first is taken by something else the owner serves */
const FALLBACK_PORTS = [443, 8443, 10000];

const STATUS_TIMEOUT_MS = 8_000;
const SERVE_TIMEOUT_MS = 20_000;
/** The command waits while the owner turns HTTPS on in the browser; give up after this */
const ENABLE_WAIT_MS = 15 * 60_000;

export interface CliRun {
    /** Resolves when the command exits or is killed */
    done: Promise<{ code: number | null; output: string }>;
    kill: () => void;
}

/** Starts the command; onOutput gets stdout and stderr as they arrive */
export type CliSpawner = (cli: string, args: string[], onOutput: (chunk: string) => void) => CliRun;

export const spawnCli: CliSpawner = (cli, args, onOutput) => {
    let output = "";
    const child = spawn(cli, args, { stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, TERM: "dumb" } });
    const take = (b: Buffer): void => {
        const s = b.toString("utf8");
        output += s;
        onOutput(s);
    };
    child.stdout.on("data", take);
    child.stderr.on("data", take);
    const done = new Promise<{ code: number | null; output: string }>((resolve) => {
        child.on("error", (err) => resolve({ code: -1, output: output + String(err.message) }));
        child.on("close", (code) => resolve({ code, output }));
    });
    return { done, kill: () => void child.kill() };
};

export function findCli(exists: (p: string) => boolean = existsSync, pathEnv: string | undefined = process.env["PATH"]): string | null {
    for (const p of CLI_CANDIDATES) if (exists(p)) return p;
    for (const dir of (pathEnv ?? "").split(delimiter)) {
        if (!dir) continue;
        const p = join(dir, "tailscale");
        if (exists(p)) return p;
    }
    return null;
}

export interface SelfStatus {
    /** "Running" when logged in and connected; also "Stopped", "NeedsLogin", "Starting", … */
    backend: string;
    /** e.g. "breezes-macbook-air.tail1234.ts.net" (no trailing dot) */
    dnsName: string | null;
    /** Non-empty when HTTPS certificates are turned on for the tailnet */
    certDomains: string[];
}

/** Reads `tailscale status --json` */
export function parseStatus(json: string): SelfStatus | null {
    let v: { BackendState?: unknown; Self?: { DNSName?: unknown }; CertDomains?: unknown };
    try {
        v = JSON.parse(json) as typeof v;
    } catch {
        return null;
    }
    if (!v || typeof v !== "object") return null;
    const dns = typeof v.Self?.DNSName === "string" ? v.Self.DNSName.replace(/\.$/, "") : "";
    return {
        backend: typeof v.BackendState === "string" ? v.BackendState : "",
        dnsName: dns || null,
        certDomains: Array.isArray(v.CertDomains) ? v.CertDomains.filter((d): d is string => typeof d === "string") : []
    };
}

/** What Serve already does on each HTTPS port of this Mac: port → where "/" goes (null = something else, e.g. TCP) */
export type ServeMap = Map<number, string | null>;

/** Reads `tailscale serve status --json` (an ipn.ServeConfig; "{}" or empty when nothing is served) */
export function parseServeStatus(json: string): ServeMap {
    const out: ServeMap = new Map();
    let v: { TCP?: Record<string, unknown>; Web?: Record<string, { Handlers?: Record<string, { Proxy?: unknown }> }> };
    try {
        v = JSON.parse(json || "{}") as typeof v;
    } catch {
        return out;
    }
    if (!v || typeof v !== "object") return out;
    for (const key of Object.keys(v.TCP ?? {})) {
        const port = Number(key);
        if (Number.isInteger(port)) out.set(port, null);
    }
    for (const [hostPort, web] of Object.entries(v.Web ?? {})) {
        const port = Number(hostPort.slice(hostPort.lastIndexOf(":") + 1));
        if (!Number.isInteger(port)) continue;
        const proxy = web?.Handlers?.["/"]?.Proxy;
        out.set(port, typeof proxy === "string" ? proxy : null);
    }
    return out;
}

/** Same target, ignoring the forms Serve may write it in ("127.0.0.1:47615", "http://127.0.0.1:47615/") */
export function sameTarget(a: string | null, b: string): boolean {
    if (!a) return false;
    const norm = (s: string): string => s.replace(/^https?:\/\//, "").replace(/\/+$/, "").replace(/^localhost:/, "127.0.0.1:");
    return norm(a) === norm(b);
}

/** The HTTPS port to use: one already pointing at us, else the first free one (preferred first) */
export function choosePort(serve: ServeMap, target: string, preferred: number): { port: number; already: boolean } | null {
    const ports = [preferred, ...FALLBACK_PORTS.filter((p) => p !== preferred)];
    for (const port of ports) if (sameTarget(serve.get(port) ?? null, target)) return { port, already: true };
    for (const port of ports) if (!serve.has(port)) return { port, already: false };
    return null;
}

/** The page where the owner turns HTTPS / Serve on, when the command printed one */
export function enableUrlIn(text: string): string | null {
    return /https:\/\/login\.tailscale\.com\/[^\s"'<>]+/.exec(text)?.[0] ?? null;
}

export function phoneUrl(dnsName: string, port: number): string {
    return `https://${dnsName}${port === 443 ? "" : `:${port}`}`;
}

const quote = (s: string): string => (/^[\w/.:=-]+$/.test(s) ? s : `"${s.replace(/(["\\$`])/g, "\\$1")}"`);

export function serveCommand(cli: string, port: number, target: string): string {
    return [quote(cli), "serve", "--bg", `--https=${port}`, target].join(" ");
}

export interface TailscaleReport {
    state: TailscaleState;
    url: string | null;
    enableUrl: string | null;
    message: string | null;
    manualCommand: string | null;
    /** The HTTPS port in use (or being set up) */
    port: number | null;
}

const report = (state: TailscaleState, extra: Partial<TailscaleReport> = {}): TailscaleReport => ({
    state,
    url: null,
    enableUrl: null,
    message: null,
    manualCommand: null,
    port: null,
    ...extra
});

/** Last meaningful line of what the command said, for the window */
function lastLine(output: string): string {
    const lines = output
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean);
    return (lines[lines.length - 1] ?? "").slice(0, 200);
}

export interface TailscaleOptions {
    spawn?: CliSpawner;
    findCli?: () => string | null;
    /** The command that waits for HTTPS to be turned on has finished (successfully or not): look again */
    onChange?: () => void;
    log?: (message: string) => void;
}

export class Tailscale {
    private readonly spawnCli: CliSpawner;
    private readonly find: () => string | null;
    /** `tailscale serve` still waiting for the owner to turn HTTPS on */
    private waiting: { run: CliRun; port: number; enableUrl: string; timer: ReturnType<typeof setTimeout> } | null = null;

    constructor(private readonly o: TailscaleOptions = {}) {
        this.spawnCli = o.spawn ?? spawnCli;
        this.find = o.findCli ?? (() => findCli());
    }

    /** Looks at Tailscale and, if it is ready, makes sure Serve points at `target` (e.g. http://127.0.0.1:47615) */
    async ensureServe(target: string, preferredPort: number): Promise<TailscaleReport> {
        const cli = this.find();
        if (!cli) return report("missing");
        const self = await this.selfStatus(cli);
        if ("error" in self) return self.error;
        if (!self.dnsName) return report("error", { message: "Tailscale 没有给这台 Mac 一个名字（可能关了 MagicDNS）" });

        if (this.waiting) {
            // still waiting for HTTPS to be turned on in the browser
            return report("no-https", {
                enableUrl: this.waiting.enableUrl,
                port: this.waiting.port,
                manualCommand: serveCommand(cli, this.waiting.port, target)
            });
        }

        const serve = await this.run(cli, ["serve", "status", "--json"], STATUS_TIMEOUT_MS);
        const pick = choosePort(parseServeStatus(serve.code === 0 ? serve.output : ""), target, preferredPort);
        if (!pick) return report("error", { message: "443、8443、10000 端口都被你别的 Tailscale Serve 占用了" });
        const url = phoneUrl(self.dnsName, pick.port);
        if (pick.already) return report("ready", { url, port: pick.port });

        return this.startServe(cli, target, pick.port, url);
    }

    /** Turns Serve off on `port`, but only if it still points at `target` (never touches the owner's other Serve setups) */
    async stopServe(target: string, port: number): Promise<void> {
        this.cancelWaiting();
        const cli = this.find();
        if (!cli) return;
        const serve = await this.run(cli, ["serve", "status", "--json"], STATUS_TIMEOUT_MS);
        if (serve.code !== 0 || !sameTarget(parseServeStatus(serve.output).get(port) ?? null, target)) return;
        const off = await this.run(cli, ["serve", `--https=${port}`, "off"], STATUS_TIMEOUT_MS);
        if (off.code !== 0) this.o.log?.(`[手机] 关闭 Tailscale Serve 失败：${lastLine(off.output)}`);
    }

    /** Stops waiting for HTTPS to be turned on (switch turned off, or quitting) */
    cancelWaiting(): void {
        if (!this.waiting) return;
        clearTimeout(this.waiting.timer);
        this.waiting.run.kill();
        this.waiting = null;
    }

    private async selfStatus(cli: string): Promise<SelfStatus | { error: TailscaleReport }> {
        const st = await this.run(cli, ["status", "--json"], STATUS_TIMEOUT_MS);
        const self = parseStatus(st.output);
        if (!self) {
            // the app isn't running, or isn't logged in yet
            const said = lastLine(st.output);
            return { error: report("stopped", { message: said || null }) };
        }
        if (self.backend !== "Running") {
            const message =
                self.backend === "NeedsLogin" || self.backend === "NeedsMachineAuth"
                    ? "Tailscale 还没登录"
                    : self.backend === "Stopped"
                      ? "Tailscale 没有连接（在菜单栏图标里打开它）"
                      : `Tailscale 状态：${self.backend || "未知"}`;
            return { error: report("stopped", { message }) };
        }
        return self;
    }

    private startServe(cli: string, target: string, port: number, url: string): Promise<TailscaleReport> {
        const manualCommand = serveCommand(cli, port, target);
        return new Promise((resolve) => {
            let settled = false;
            let output = "";
            let timeout: ReturnType<typeof setTimeout> | undefined;
            const finish = (r: TailscaleReport): void => {
                if (settled) return;
                settled = true;
                clearTimeout(timeout);
                resolve(r);
            };
            let run: CliRun | null = null;
            const check = (): void => {
                const enableUrl = enableUrlIn(output);
                if (!run || !enableUrl || settled || this.waiting) return;
                // Tailscale prints where to turn HTTPS on and waits; once the owner does, it finishes setting up
                const timer = setTimeout(() => this.cancelWaiting(), ENABLE_WAIT_MS);
                this.waiting = { run, port, enableUrl, timer };
                this.o.log?.(`[手机] 等你在浏览器里打开 Tailscale 的 HTTPS：${enableUrl}`);
                finish(report("no-https", { enableUrl, port, manualCommand }));
            };
            run = this.spawnCli(cli, ["serve", "--bg", `--https=${port}`, target], (chunk) => {
                output += chunk;
                check();
            });
            const started = run;
            check(); // it may have spoken before spawn returned
            if (!settled) {
                timeout = setTimeout(() => {
                    started.kill();
                    finish(report("error", { message: "设置 Tailscale Serve 超时", manualCommand, port }));
                }, SERVE_TIMEOUT_MS);
            }
            void started.done.then(({ code, output: all }) => {
                const wasWaiting = this.waiting?.run === started;
                if (wasWaiting) {
                    clearTimeout(this.waiting!.timer);
                    this.waiting = null;
                    this.o.onChange?.();
                }
                if (code === 0) return finish(report("ready", { url, port }));
                const enableUrl = enableUrlIn(all);
                if (enableUrl) return finish(report("no-https", { enableUrl, port, manualCommand }));
                this.o.log?.(`[手机] tailscale serve 失败（${code}）：${all.trim().slice(0, 500)}`);
                finish(report("error", { message: lastLine(all) || "设置 Tailscale Serve 失败", manualCommand, port }));
            });
        });
    }

    private async run(cli: string, args: string[], timeoutMs: number): Promise<{ code: number | null; output: string }> {
        const run = this.spawnCli(cli, args, () => {});
        let timer: ReturnType<typeof setTimeout> | undefined;
        const timedOut = new Promise<{ code: number | null; output: string }>((resolve) => {
            timer = setTimeout(() => {
                run.kill();
                resolve({ code: null, output: "" });
            }, timeoutMs);
        });
        try {
            return await Promise.race([run.done, timedOut]);
        } finally {
            clearTimeout(timer);
        }
    }
}

/**
 * A pretend Tailscale for screenshots and tests (PHROLOVA_FAKE_TAILSCALE=1): logged in as `dnsName`, HTTPS on,
 * and Serve remembers what it was told.
 */
export function fakeSpawner(dnsName = "breezes-macbook-air.tail1234.ts.net"): CliSpawner {
    const served = new Map<number, string>();
    return (_cli, args, onOutput) => {
        let output = "";
        const [cmd, ...rest] = args;
        if (cmd === "status") {
            output = JSON.stringify({ BackendState: "Running", Self: { DNSName: `${dnsName}.` }, CertDomains: [dnsName] });
        } else if (cmd === "serve" && rest[0] === "status") {
            const web: Record<string, unknown> = {};
            const tcp: Record<string, unknown> = {};
            for (const [port, to] of served) {
                tcp[String(port)] = { HTTPS: true };
                web[`${dnsName}:${port}`] = { Handlers: { "/": { Proxy: to } } };
            }
            output = JSON.stringify(served.size ? { TCP: tcp, Web: web } : {});
        } else if (cmd === "serve") {
            const port = Number(/--https=(\d+)/.exec(rest.join(" "))?.[1] ?? 443);
            if (rest.includes("off")) served.delete(port);
            else served.set(port, rest[rest.length - 1]!);
        }
        queueMicrotask(() => onOutput(output));
        return { done: Promise.resolve().then(() => ({ code: 0, output })), kill: () => {} };
    };
}
