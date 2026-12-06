// Starts and watches the local voice service (voice-service/, Python) and tells the pet window where it is.
import { type ChildProcess, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { EventEmitter } from "node:events";
import { createWriteStream, existsSync, mkdirSync, renameSync, type WriteStream } from "node:fs";
import { createServer } from "node:net";
import { homedir } from "node:os";
import { join } from "node:path";

import type { SttState, VoiceSettings, VoiceState, VoiceStatus } from "../../shared/voice";
import { findUv, serveArgs, serviceEnv, setupArgs } from "./command";

export interface VoiceServiceOptions {
    projectDir: string;
    voiceDir: string;
    settings: () => VoiceSettings;
    /** PHROLOVA_VOICE_FAKE=1: tones instead of her voice, no downloads (tests) */
    fake: boolean;
}

/** First start installs the Python packages (torch is large), so allow a while before giving up */
const START_TIMEOUT_MS = 10 * 60_000;
const LOAD_TIMEOUT_MS = 10 * 60_000;
const POLL_MS = 500;

/** GET /health */
interface Health {
    state?: string;
    error?: string | null;
    stt?: string;
    sttError?: string | null;
}

const STT_STATES: SttState[] = ["off", "missing", "downloading", "loading", "ready", "error"];
/** Once her voice is ready, how often to look whether listening is ready too */
const STT_POLL_MS = 2000;

function freePort(): Promise<number> {
    return new Promise((resolve, reject) => {
        const srv = createServer();
        srv.unref();
        srv.on("error", reject);
        srv.listen(0, "127.0.0.1", () => {
            const addr = srv.address();
            const port = typeof addr === "object" && addr ? addr.port : 0;
            srv.close(() => resolve(port));
        });
    });
}

export class VoiceService extends EventEmitter {
    private proc: ChildProcess | null = null;
    private setupProc: ChildProcess | null = null;
    private endpoint: { url: string; token: string } | null = null;
    private state: VoiceState = "off";
    private message: string | undefined;
    private stt: SttState = "off";
    private generation = 0;
    private crashes: number[] = [];
    private log: WriteStream | null = null;
    private lastLines: string[] = [];
    private launching = false;

    constructor(private readonly opts: VoiceServiceOptions) {
        super();
    }

    get logPath(): string {
        return join(this.opts.voiceDir, "service.log");
    }

    status(): VoiceStatus {
        return {
            state: this.state,
            message: this.message,
            stt: this.proc ? this.stt : "off",
            endpoint: this.state === "ready" && this.endpoint ? this.endpoint : undefined,
            settings: this.opts.settings()
        };
    }

    private set(state: VoiceState, message?: string): void {
        this.state = state;
        this.message = message;
        if (state !== "ready" && state !== "loading" && state !== "starting") this.stt = "off";
        this.emit("status", this.status());
    }

    private setStt(health: Health): void {
        const next = STT_STATES.includes(health.stt as SttState) ? (health.stt as SttState) : "off";
        if (next === this.stt) return;
        this.stt = next;
        if (next === "error") this.writeLog(`[stt] ${health.sttError ?? "failed"}\n`);
        this.emit("status", this.status());
    }

    /** Settings changed (volume only, or on/off, device, BERT): restart only when the engine changed */
    applySettings(prev: VoiceSettings): void {
        const next = this.opts.settings();
        if (!next.enabled) return this.stop("off");
        if (!prev.enabled || prev.device !== next.device || prev.bert !== next.bert) return void this.restart();
        this.emit("status", this.status());
    }

    isInstalled(): boolean {
        return this.opts.fake || existsSync(join(this.opts.voiceDir, "installed.json"));
    }

    private uv(): string | null {
        return findUv(process.env, homedir());
    }

    async start(): Promise<void> {
        const settings = this.opts.settings();
        if (!settings.enabled) return this.set("off");
        if (this.proc || this.setupProc || this.launching) return;
        const uv = this.uv();
        if (!uv) return this.set("no-uv");
        if (!this.isInstalled()) return this.set("not-installed");

        const gen = ++this.generation;
        this.launching = true;
        let port: number;
        try {
            port = await freePort();
        } finally {
            this.launching = false;
        }
        if (gen !== this.generation) return; // stopped while we were looking for a port
        const token = randomBytes(24).toString("base64url");
        const args = serveArgs({
            projectDir: this.opts.projectDir,
            voiceDir: this.opts.voiceDir,
            settings,
            fake: this.opts.fake,
            port,
            parentPid: process.pid
        });
        this.openLog();
        this.writeLog(`$ ${uv} ${args.join(" ")}\n`);
        const proc = spawn(uv, args, {
            env: serviceEnv(process.env, this.opts.voiceDir, token),
            stdio: ["ignore", "pipe", "pipe"]
        });
        this.proc = proc;
        this.endpoint = { url: `http://127.0.0.1:${port}`, token };
        proc.stdout?.on("data", (d: Buffer) => this.writeLog(d.toString()));
        proc.stderr?.on("data", (d: Buffer) => this.writeLog(d.toString()));
        proc.on("error", (err) => this.writeLog(`[spawn error] ${err.message}\n`));
        proc.on("exit", (code, signal) => this.onExit(gen, code, signal));
        this.set("starting");
        void this.watchHealth(gen);
    }

    private async watchHealth(gen: number): Promise<void> {
        const t0 = Date.now();
        let loadingSince = 0;
        while (gen === this.generation && this.proc) {
            await new Promise((r) => setTimeout(r, this.state === "ready" ? STT_POLL_MS : POLL_MS));
            if (gen !== this.generation || !this.endpoint) return;
            let health: Health | null = null;
            try {
                const res = await fetch(`${this.endpoint.url}/health`, {
                    headers: { "X-Voice-Token": this.endpoint.token },
                    signal: AbortSignal.timeout(2000)
                });
                if (res.ok) health = (await res.json()) as Health;
            } catch {
                // not listening yet
            }
            if (gen !== this.generation) return;
            if (!health) {
                if (this.state === "ready") continue; // busy speaking; look again later
                if (Date.now() - t0 > START_TIMEOUT_MS) return this.fail(gen, "语音服务启动超时");
                continue;
            }
            this.setStt(health);
            if (health.state === "ready") {
                if (this.state !== "ready") {
                    this.crashes = [];
                    this.set("ready");
                }
                // keep watching only until listening has settled (its model may still be downloading)
                if (this.stt !== "downloading" && this.stt !== "loading") return;
                continue;
            }
            if (health.state === "error") return this.fail(gen, health.error ?? "模型加载失败");
            if (this.state !== "loading") {
                loadingSince = Date.now();
                this.set("loading");
            }
            if (Date.now() - loadingSince > LOAD_TIMEOUT_MS) return this.fail(gen, "加载模型超时");
        }
    }

    private fail(gen: number, message: string): void {
        if (gen !== this.generation) return;
        this.generation++;
        this.kill();
        this.set("error", message);
    }

    private onExit(gen: number, code: number | null, signal: NodeJS.Signals | null): void {
        this.writeLog(`[exit] code=${code} signal=${signal}\n`);
        if (gen !== this.generation) return; // we stopped it on purpose
        this.proc = null;
        this.endpoint = null;
        const now = Date.now();
        this.crashes = this.crashes.filter((t) => now - t < 5 * 60_000);
        this.crashes.push(now);
        const tail = this.lastLines.slice(-3).join(" ").trim();
        if (this.crashes.length <= 1) {
            // one crash: try again once
            this.set("starting", "语音服务意外退出，正在重启");
            setTimeout(() => {
                if (gen === this.generation) void this.start();
            }, 2000);
        } else {
            this.generation++;
            this.set("error", `语音服务反复退出：${tail || `exit ${code ?? signal}`}`);
        }
    }

    private kill(): void {
        const p = this.proc;
        this.proc = null;
        this.endpoint = null;
        if (p && p.exitCode === null) {
            p.kill("SIGTERM");
            const timer = setTimeout(() => p.exitCode === null && p.kill("SIGKILL"), 3000);
            p.once("exit", () => clearTimeout(timer));
        }
    }

    stop(state: VoiceState = "off"): void {
        this.generation++;
        this.kill();
        this.set(state);
    }

    async restart(): Promise<void> {
        this.generation++;
        this.kill();
        this.crashes = [];
        await this.start();
    }

    /** Download the voice files (menu: 下载她的声音), then start */
    setup(): void {
        if (this.setupProc) return;
        const uv = this.uv();
        if (!uv) return this.set("no-uv");
        this.stop("installing");
        const args = setupArgs({
            projectDir: this.opts.projectDir,
            voiceDir: this.opts.voiceDir,
            settings: this.opts.settings(),
            fake: this.opts.fake
        });
        this.openLog();
        this.writeLog(`$ ${uv} ${args.join(" ")}\n`);
        const proc = spawn(uv, args, { env: serviceEnv(process.env, this.opts.voiceDir, ""), stdio: ["ignore", "pipe", "pipe"] });
        this.setupProc = proc;
        proc.stdout?.on("data", (d: Buffer) => this.writeLog(d.toString()));
        proc.stderr?.on("data", (d: Buffer) => this.writeLog(d.toString()));
        proc.on("error", (err) => this.writeLog(`[spawn error] ${err.message}\n`));
        proc.on("exit", (code) => {
            this.setupProc = null;
            this.writeLog(`[setup exit] code=${code}\n`);
            if (code === 0 && this.isInstalled()) void this.start();
            else this.set("error", `下载失败：${this.lastLines.slice(-2).join(" ").trim() || `exit ${code}`}`);
        });
    }

    shutdown(): void {
        this.generation++;
        this.kill();
        this.setupProc?.kill("SIGTERM");
        this.log?.end();
        this.log = null;
    }

    private openLog(): void {
        if (this.log) return;
        mkdirSync(this.opts.voiceDir, { recursive: true });
        // keep one previous log around for when something went wrong last time
        if (existsSync(this.logPath)) {
            try {
                renameSync(this.logPath, this.logPath + ".1");
            } catch {
                // fine: append to the old one
            }
        }
        this.log = createWriteStream(this.logPath, { flags: "a" });
    }

    private writeLog(text: string): void {
        this.log?.write(text);
        for (const line of text.split("\n")) if (line.trim()) this.lastLines.push(line.trim());
        if (this.lastLines.length > 20) this.lastLines.splice(0, this.lastLines.length - 20);
    }
}
