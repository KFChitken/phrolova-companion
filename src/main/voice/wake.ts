// 「常开耳朵」 in the main process: opens the hidden window that listens for her name while it is switched on
// and nothing blocks it, tells it when to stop listening for a while, and passes on what it heard to the
// window she is in. Only a sentence that sounded like him (his voiceprint) is passed on.
import { BrowserWindow, ipcMain, type IpcMainEvent } from "electron";

import type { VoiceSettings } from "../../shared/voice";
import { calledFrom, type CalledEvent, earsBlocker, earsPause, type EarsQuiet, type EarsStatus, type WakeConfig, type WakeResult } from "../../shared/wake";

/** How often to look whether it should pause (she started talking, a meeting app came up, …) */
const CHECK_MS = 500;

export interface WakeEarsDeps {
    settings: () => VoiceSettings;
    /** The voice service, when it and speech recognition are ready */
    endpoint: () => { url: string; token: string } | null;
    voiceprint: () => boolean;
    /** macOS's microphone answer (granted, denied, not-determined, …) */
    mic: () => string;
    /** Everything that keeps it quiet for now, except you talking to her (known here) */
    quiet: () => Omit<EarsQuiet, "listening">;
    /** She heard her name, and then what came of it: to the window she is in (it shows itself) */
    called: (e: CalledEvent) => void;
    /** The status changed (the settings page shows it) */
    changed: () => void;
    preload: string;
    loadPage: (win: BrowserWindow, page: string, hash: string) => void;
    log?: (m: string) => void;
}

export class WakeEars {
    private win: BrowserWindow | null = null;
    private timer: ReturnType<typeof setInterval> | null = null;
    private model: { state: string; error: string | null } = { state: "off", error: null };
    private phase: "listening" | "hearing" | "thinking" = "listening";
    private micError: string | null = null;
    /** Her windows where you are talking to her (the mic button, the shortcut, recording your voiceprint) */
    private readonly talking = new Set<number>();
    /** Her windows where her voice is playing */
    private readonly speaking = new Set<number>();
    private readonly watched = new Set<number>();
    private sent: string | null = null;
    /** For good (the app is quitting): its window never opens again */
    private disposed = false;
    private readonly handlers: [string, (e: IpcMainEvent, ...args: never[]) => void][];

    constructor(private readonly deps: WakeEarsDeps) {
        this.handlers = [
            ["wake:ready", (e) => this.fromPage(e) && this.configure(true)],
            ["wake:model", (e, state: string, error: string | null) => this.fromPage(e) && this.onModel(state, error)],
            ["wake:phase", (e, phase: string) => this.fromPage(e) && this.onPhase(phase)],
            ["wake:result", (e, r: WakeResult) => this.fromPage(e) && this.onResult(r)],
            ["wake:mic-error", (e, message: string) => this.fromPage(e) && this.onMicError(message)],
            ["voice:listening", (e, on: boolean) => this.track(this.talking, e.sender, on === true)],
            ["voice:speaking", (e, on: boolean) => this.track(this.speaking, e.sender, on === true)]
        ];
        for (const [ch, h] of this.handlers) ipcMain.on(ch, h as (e: IpcMainEvent, ...args: unknown[]) => void);
    }

    private fromPage(e: IpcMainEvent): boolean {
        return !!this.win && !this.win.isDestroyed() && e.sender === this.win.webContents;
    }

    /** Why the microphone stays closed while switched on (null: it can listen) */
    private blocker(): string | null {
        if (this.micError) return `打不开麦克风：${this.micError.slice(0, 80)}`;
        return earsBlocker({ voiceprint: this.deps.voiceprint(), mic: this.deps.mic(), voiceReady: !!this.deps.endpoint() });
    }

    private pause(): string | null {
        return earsPause({ ...this.deps.quiet(), listening: this.talking.size > 0, speaking: this.speaking.size > 0 });
    }

    status(): EarsStatus {
        if (!this.deps.settings().ears) return { state: "off" };
        const blocked = this.blocker();
        if (blocked) return { state: "blocked", why: blocked };
        if (!this.win) return { state: "preparing" };
        if (this.model.state === "error") return { state: "error", why: this.model.error ?? "唤醒词模型出错了" };
        if (this.phase !== "listening") return { state: "hearing" };
        if (this.model.state === "loading" || this.model.state === "off") return { state: "preparing" };
        const paused = this.pause();
        return paused ? { state: "paused", why: paused } : { state: "listening" };
    }

    /** Settings, the voice service, the voiceprint or the microphone changed: open or close the window */
    sync(): void {
        if (this.disposed) return;
        const want = this.deps.settings().ears && !this.blocker();
        if (want && !this.win) this.open();
        else if (!want && this.win) this.close();
        else this.configure();
        this.report();
    }

    /** Ears switched off and on again: try the microphone again */
    retry(): void {
        this.micError = null;
        this.sync();
    }

    private open(): void {
        // Quitting closes every window and waits until none is left: one opened now would keep the app from ever
        // quitting (its window closed by the quit used to reopen itself right here, from "closed" → report → sync)
        if (this.disposed) return;
        const win = new BrowserWindow({
            show: false,
            width: 200,
            height: 100,
            frame: false,
            skipTaskbar: true,
            focusable: false,
            title: "常开耳朵 · 弗洛洛",
            webPreferences: {
                preload: this.deps.preload,
                contextIsolation: true,
                nodeIntegration: false,
                sandbox: false,
                backgroundThrottling: false
            }
        });
        this.win = win;
        this.model = { state: "off", error: null };
        this.phase = "listening";
        this.sent = null;
        win.webContents.on("render-process-gone", () => {
            this.deps.log?.("[常开耳朵] 听的页面出错了，关掉");
            this.close();
        });
        win.on("closed", () => {
            if (this.win === win) {
                this.win = null;
                this.report();
            }
        });
        this.deps.loadPage(win, "wake.html", "");
        this.timer = setInterval(() => this.configure(), CHECK_MS);
        this.deps.log?.("[常开耳朵] 打开");
    }

    private close(): void {
        if (this.timer) clearInterval(this.timer);
        this.timer = null;
        const win = this.win;
        this.win = null;
        if (win && !win.isDestroyed()) win.destroy();
        if (this.phase !== "listening") this.deps.called({ kind: "nothing" });
        this.phase = "listening";
        this.deps.log?.("[常开耳朵] 关上");
    }

    /** Tells the window where to send audio and whether to listen now (only when that changed, unless forced) */
    private configure(force = false): void {
        const win = this.win;
        if (!win || win.isDestroyed()) return;
        const c: WakeConfig = { endpoint: this.deps.endpoint(), sensitivity: this.deps.settings().earsSensitivity, paused: !!this.pause() };
        const key = JSON.stringify(c);
        if (!force && key === this.sent) return;
        const pausedChanged = this.sent !== null && (JSON.parse(this.sent) as WakeConfig).paused !== c.paused;
        this.sent = key;
        win.webContents.send("wake:config", c);
        if (pausedChanged) this.report();
    }

    private track(set: Set<number>, sender: Electron.WebContents, on: boolean): void {
        const id = sender.id;
        if (on === set.has(id)) return;
        if (on) {
            set.add(id);
            // a window closed mid-sentence must not keep it paused
            if (!this.watched.has(id)) {
                this.watched.add(id);
                sender.once("destroyed", () => {
                    this.watched.delete(id);
                    const was = this.talking.delete(id);
                    if (this.speaking.delete(id) || was) this.configure();
                });
            }
        } else {
            set.delete(id);
        }
        this.configure();
    }

    private onModel(state: string, error: string | null): void {
        const s = typeof state === "string" ? state.slice(0, 20) : "off";
        const e = typeof error === "string" ? error.slice(0, 300) : null;
        if (s === this.model.state && e === this.model.error) return;
        if (s === "error") this.deps.log?.(`[常开耳朵] 唤醒词模型出错：${e ?? ""}`);
        this.model = { state: s, error: e };
        this.report();
    }

    private onPhase(phase: string): void {
        if (phase !== "listening" && phase !== "hearing" && phase !== "thinking") return;
        if (phase === this.phase) return;
        this.phase = phase;
        if (phase !== "listening") this.deps.called({ kind: phase });
        this.report();
    }

    private onResult(r: WakeResult): void {
        const e = calledFrom(r);
        if (!e) return;
        // others' words stop here: never shown, never kept
        if (e.kind === "not-you") this.deps.log?.("[常开耳朵] 叫她名字的那句不像你的声音，没理");
        this.deps.called(e);
    }

    private onMicError(message: string): void {
        this.micError = typeof message === "string" && message ? message : "不知道为什么";
        this.deps.log?.(`[常开耳朵] 打不开麦克风：${this.micError}`);
        this.sync();
    }

    private last = "";
    private report(): void {
        const key = JSON.stringify(this.status());
        if (key === this.last) return;
        this.last = key;
        this.deps.changed();
    }

    /** For good: closes the window, and nothing opens it again (called as soon as the app starts quitting) */
    dispose(): void {
        if (this.disposed) return;
        this.disposed = true;
        this.close();
        for (const [ch, h] of this.handlers) ipcMain.removeListener(ch, h as (e: IpcMainEvent, ...args: unknown[]) => void);
    }
}
