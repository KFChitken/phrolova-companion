// The video call, on the Mac's side: a window nobody sees draws her and encodes the picture (renderer/src/call),
// and this passes what it sends on to the phone's call stream. While a call is on, she is in that window: the pet
// steps away (hidden) and every chat event goes there instead of to the pet and her home. When the phone's stream
// is cut (the phone was locked, or switched to another app) the call waits a minute for it to come back.
import { BrowserWindow, ipcMain } from "electron";

import { CALL_QUALITY, type CallControl, CallKind, nextQuality, packControl } from "../../shared/call";
import type { CallSetup } from "../../shared/phone";
import type { ChatBridge } from "../chat";

/** Where the call's messages go: the phone's open stream */
export interface CallSink {
    write: (bytes: Uint8Array) => void;
    /** Bytes still waiting to be sent to the phone */
    backlog: () => number;
    end: () => void;
}

/** The call as the phone service sees it */
export interface CallBackend {
    start: (o: { codecs: string[]; background: string }) => { ok: true } | { ok: false; status: number; error: string };
    /** The phone opened the call stream; returns the function that detaches it */
    attach: (sink: CallSink) => () => void;
    end: () => void;
    /** The phone's decoder lost its place: send a whole picture next */
    keyframe: () => void;
    background: (id: string) => void;
    active: () => boolean;
}

export interface CallHost {
    chat: ChatBridge;
    preload: string;
    loadPage: (win: BrowserWindow, page: string, hash: string) => void;
    /** A model is chosen (there is someone to draw) */
    hasModel: () => boolean;
    pet: { visible: () => boolean; hide: () => void; show: () => void };
    log?: (message: string) => void;
}

/** With no phone watching for this long, the call ends */
const NO_VIEWER_MS = 60_000;
/** The phone is this far behind: skip pictures until the next whole one */
const SKIP_BACKLOG = 1_000_000;
/** The window gets this long to load her before the call gives up */
const LOAD_TIMEOUT_MS = 90_000;

export class CallService implements CallBackend {
    private win: BrowserWindow | null = null;
    private sink: CallSink | null = null;
    private setupNow: CallSetup = { codecs: [], background: "", quality: 1 };
    private step = 1;
    private calm = 0;
    private skipping = false;
    private petWasShown = false;
    private noViewer: NodeJS.Timeout | null = null;
    private loadTimer: NodeJS.Timeout | null = null;
    private ticker: NodeJS.Timeout | null = null;

    constructor(private readonly host: CallHost) {
        ipcMain.handle("call:setup", (e) => (e.sender === this.win?.webContents ? this.setupNow : null));
        ipcMain.on("call:send", (e, bytes: Uint8Array) => {
            if (e.sender === this.win?.webContents && bytes instanceof Uint8Array) this.forward(bytes);
        });
        ipcMain.on("call:ready", (e, ok: boolean, message?: string) => {
            if (e.sender !== this.win?.webContents) return;
            if (this.loadTimer) clearTimeout(this.loadTimer);
            this.loadTimer = null;
            if (!ok) {
                this.host.log?.(`[通话] 画面没能准备好：${message ?? ""}`);
                // give the phone a moment to read why, then hang up
                setTimeout(() => this.end(), 300);
            }
        });
    }

    active(): boolean {
        return !!this.win && !this.win.isDestroyed();
    }

    start(o: { codecs: string[]; background: string }): { ok: true } | { ok: false; status: number; error: string } {
        const codecs = o.codecs.filter((c) => typeof c === "string" && c.length < 40).slice(0, 8);
        if (!codecs.length) return { ok: false, status: 400, error: "no-codecs" };
        this.setupNow = { codecs, background: String(o.background ?? ""), quality: this.step };
        if (this.active()) return { ok: true }; // the phone came back to a call that is still on
        if (!this.host.hasModel()) return { ok: false, status: 409, error: "no-model" };

        this.petWasShown = this.host.pet.visible();
        if (this.petWasShown) this.host.pet.hide();
        const win = new BrowserWindow({
            show: false,
            width: 360,
            height: 640,
            useContentSize: true,
            frame: false,
            skipTaskbar: true,
            focusable: false,
            title: "视频通话 · 弗洛洛",
            webPreferences: {
                preload: this.host.preload,
                contextIsolation: true,
                nodeIntegration: false,
                sandbox: false,
                offscreen: true,
                backgroundThrottling: false
            }
        });
        this.win = win;
        win.webContents.setAudioMuted(true); // her voice goes to the phone
        win.webContents.setFrameRate(CALL_QUALITY[this.step]!.fps);
        win.webContents.on("render-process-gone", (_e, d) => {
            this.host.log?.(`[通话] 画面进程退出：${d.reason}`);
            this.sendControl({ type: "state", state: "ended", message: "Mac 上画她的部分出错了" });
            this.end();
        });
        if (process.env["PHROLOVA_DEBUG"]) {
            win.webContents.on("console-message", (e) => console.log(`[call:${e.level}] ${e.message}`));
        }
        win.on("closed", () => {
            if (this.win === win) this.end();
        });
        this.host.chat.setCallWindow(win);
        this.host.loadPage(win, "call.html", "");
        this.loadTimer = setTimeout(() => {
            this.sendControl({ type: "state", state: "ended", message: "她的画面准备太久了" });
            this.end();
        }, LOAD_TIMEOUT_MS);
        this.ticker = setInterval(() => this.adjust(), 1000);
        this.waitForViewer();
        this.host.log?.(`[通话] 开始（${codecs.join("、")}）`);
        return { ok: true };
    }

    attach(sink: CallSink): () => void {
        if (this.sink && this.sink !== sink) this.sink.end();
        this.sink = sink;
        this.skipping = false;
        if (this.noViewer) clearTimeout(this.noViewer);
        this.noViewer = null;
        if (this.active()) this.win!.webContents.send("call:viewer");
        else this.sendControl({ type: "state", state: "ended" });
        return () => {
            if (this.sink !== sink) return;
            this.sink = null;
            if (this.active()) this.waitForViewer();
        };
    }

    end(): void {
        const win = this.win;
        if (!win) return;
        this.win = null;
        if (this.noViewer) clearTimeout(this.noViewer);
        if (this.loadTimer) clearTimeout(this.loadTimer);
        if (this.ticker) clearInterval(this.ticker);
        this.noViewer = this.loadTimer = this.ticker = null;
        this.host.chat.setCallWindow(null);
        // a reply still being said in the call ends there, and is logged up to where she got
        this.host.chat.interrupt();
        if (!win.isDestroyed()) win.destroy();
        this.sendControl({ type: "state", state: "ended" });
        this.sink?.end();
        this.sink = null;
        if (this.petWasShown) this.host.pet.show();
        this.petWasShown = false;
        this.host.log?.("[通话] 结束");
    }

    keyframe(): void {
        if (this.active()) this.win!.webContents.send("call:keyframe");
    }

    background(id: string): void {
        this.setupNow.background = id;
        if (this.active()) this.win!.webContents.send("call:background", id);
    }

    private waitForViewer(): void {
        if (this.noViewer) clearTimeout(this.noViewer);
        this.noViewer = setTimeout(() => {
            this.host.log?.("[通话] 手机一分钟没回来，挂断");
            this.end();
        }, NO_VIEWER_MS);
    }

    private sendControl(c: CallControl): void {
        try {
            this.sink?.write(packControl(c));
        } catch {
            // the phone already left
        }
    }

    /** From the window to the phone. Pictures are skipped while the phone is far behind; her voice never is */
    private forward(bytes: Uint8Array): void {
        const sink = this.sink;
        if (!sink) return;
        if (bytes[0] === CallKind.Video) {
            const key = bytes[5] === 1;
            if (!this.skipping && sink.backlog() > SKIP_BACKLOG) {
                this.skipping = true;
                this.keyframe();
            }
            if (this.skipping && !key) return;
            if (this.skipping && sink.backlog() > SKIP_BACKLOG / 2) return this.keyframe();
            this.skipping = false;
        }
        sink.write(bytes);
    }

    /** Once a second: a lower picture quality when the phone falls behind, a higher one when it keeps up */
    private adjust(): void {
        const win = this.win;
        if (!win || win.isDestroyed() || !this.sink) return;
        const backlog = this.sink.backlog();
        this.calm = backlog < 20_000 ? this.calm + 1 : 0;
        const next = nextQuality(this.step, backlog, this.calm);
        if (next === this.step) return;
        this.host.log?.(`[通话] 画质 ${this.step} → ${next}（积压 ${Math.round(backlog / 1000)} KB）`);
        this.step = next;
        this.calm = 0;
        win.webContents.setFrameRate(CALL_QUALITY[next]!.fps);
        win.webContents.send("call:quality", next);
    }
}
