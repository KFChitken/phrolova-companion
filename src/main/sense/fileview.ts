// A video file you gave her (dropped on her, or picked from her menu): she watches it by herself in a hidden window.
// The page plays it a little faster than normal (the voice keeps its pitch), sends a picture about every 10 seconds
// of video and at each change of scene, and the sound as it plays; the words are recognised on this Mac. Every five
// minutes of video the cheap model writes notes; at the end the notes become one, go into her diary's log, and she
// tells you what she thought.
import { existsSync, rmSync, statSync } from "node:fs";
import { basename, extname } from "node:path";

import { BrowserWindow, ipcMain, type IpcMainEvent } from "electron";

import type { TogetherKind } from "../../shared/chat";
import { type FileWatchView, VIDEO_EXTENSIONS } from "../../shared/sense";
import type { ProactiveCue } from "../chat/prompt";
import { keepHeard, type Recognised, Segmenter } from "./hear";
import { NOTE_EST_USD, notesForHer, type NoteWriter, Viewing } from "./viewing";

/** How fast the hidden page plays the video */
export const FILE_SPEED = 1.5;
/** Minutes of video in one stretch of notes */
export const FILE_STRETCH_MS = 5 * 60_000;
/** Videos longer than this are not watched (a few hours is fine) */
export const MAX_FILE_MS = 4 * 60 * 60_000;
/** The page must say how long the video is within this time */
const LOAD_TIMEOUT_MS = 30_000;
/** Recognising waits behind at most this many stretches of sound */
const MAX_QUEUE = 40;

export interface FileWatchDeps {
    fake: boolean;
    preload: string;
    loadPage: (win: BrowserWindow, page: string, hash: string) => void;
    recognise: (pcm: Buffer) => Promise<Recognised | "not_ready">;
    writer: NoteWriter;
    room: () => number;
    changed: () => void;
    notice: (text: string) => void;
    logEvent: (text: string, together?: TogetherKind) => void;
    speak: (cue: ProactiveCue) => number | null;
    busy: () => boolean;
    log?: (m: string) => void;
}

function removeQuietly(path: string): void {
    try {
        rmSync(path, { force: true });
    } catch {
        // already gone, or the folder is read-only: nothing to do
    }
}

/** Whether she can watch this file, by its name */
export function isVideoFile(path: string): boolean {
    return VIDEO_EXTENSIONS.includes(extname(path).slice(1).toLowerCase());
}

/** What the notes of a video this long cost, about */
export function fileEstimate(durationMs: number): number {
    return (Math.ceil(durationMs / FILE_STRETCH_MS) + 1) * NOTE_EST_USD;
}

/** The address the hidden page plays (the local file protocol only lets this one file through while she watches it) */
export function fileUrl(path: string): string {
    const withSlash = "/" + path.replace(/\\/g, "/").replace(/^\//, "");
    return "mmd-local://file" + withSlash.split("/").map(encodeURIComponent).join("/");
}

/** Whether she got going on a video: about how many minutes it takes her, or why not */
export type FileReady = { ok: true; minutes: number } | { ok: false; why: string };

export class FileWatch {
    private win: BrowserWindow | null = null;
    private file: string | null = null;
    /** A copy made only for her to watch (a video sent from the phone): removed as soon as she is done with it */
    private temp: string | null = null;
    /** Waiting to hear whether the video could be played */
    private waiters: ((r: FileReady) => void)[] = [];
    private viewing: Viewing | null = null;
    private state: FileWatchView | null = null;
    private segmenter = new Segmenter();
    /** The video's position at the end of the sound handed in so far */
    private soundAt = 0;
    private queue: { at: number; pcm: Buffer }[] = [];
    private recognising = false;
    private noWords = false;
    private loadTimer: ReturnType<typeof setTimeout> | null = null;
    private readonly handlers: [string, (e: IpcMainEvent, ...args: never[]) => void][];

    constructor(private readonly deps: FileWatchDeps) {
        this.handlers = [
            ["viewing:meta", (e, m: { duration: number }) => this.fromPage(e) && this.onMeta(m)],
            ["viewing:frame", (e, at: number, data: string) => this.fromPage(e) && this.onFrame(at, data)],
            ["viewing:audio", (e, at: number, pcm: ArrayBuffer) => this.fromPage(e) && this.onAudio(at, pcm)],
            ["viewing:progress", (e, at: number) => this.fromPage(e) && this.onProgress(at)],
            ["viewing:done", (e) => this.fromPage(e) && void this.onDone()],
            ["viewing:error", (e, message: string) => this.fromPage(e) && this.fail(`放不了这个视频：${String(message).slice(0, 120)}`)]
        ];
        for (const [ch, h] of this.handlers) ipcMain.on(ch, h as (e: IpcMainEvent, ...args: unknown[]) => void);
    }

    private fromPage(e: IpcMainEvent): boolean {
        return !!this.win && !this.win.isDestroyed() && e.sender === this.win.webContents;
    }

    /** She is watching one now */
    active(): boolean {
        return !!this.state && (this.state.state === "starting" || this.state.state === "watching" || this.state.state === "writing");
    }

    /** The file being watched (the local file protocol opens it to the hidden page), or null */
    path(): string | null {
        return this.active() ? this.file : null;
    }

    view(): FileWatchView | null {
        return this.state ? { ...this.state, notes: this.viewing?.notes.length ?? this.state.notes } : null;
    }

    contextLines(): string[] {
        const v = this.viewing;
        if (!this.active() || !v) return [];
        if (v.notes.length) return notesForHer(v, 2);
        // nothing noted yet (what you wrote with the video comes now): she still knows what she has just started on
        const secs = this.state?.duration ?? 0;
        const long = secs > 0 ? `（大约 ${Math.max(1, Math.round(secs / 60))} 分钟）` : "";
        return ["<watching>", `你刚开始自己看对方给你的视频「${v.title}」${long}，才看了个开头，还说不上内容；看完会把笔记给你。`, "</watching>"];
    }

    /** Whether she could start on a video now (before one is sent from the phone, which takes a while) */
    canStart(name: string): { ok: true } | { ok: false; why: string } {
        if (this.active()) return { ok: false, why: `她还在看「${this.state!.name}」` };
        if (!isVideoFile(name)) return { ok: false, why: `她只看得了视频文件（${VIDEO_EXTENSIONS.join("、")}）` };
        if (this.deps.room() < NOTE_EST_USD * 2) return { ok: false, why: "今天看视频的花费到上限了" };
        return { ok: true };
    }

    /**
     * Starts watching. `name`: what to call it (the file's own name otherwise); `temp`: the file is a copy made for
     * her, removed when she is done with it (or right away when she can't watch it)
     */
    start(path: string, opts: { name?: string; temp?: boolean } = {}): { ok: true } | { ok: false; why: string } {
        const r = this.startWith(path, opts);
        if (!r.ok && opts.temp) removeQuietly(path);
        return r;
    }

    /** After start: resolves once the video plays (with about how long she will take) or can't be played */
    ready(): Promise<FileReady> {
        const s = this.state;
        if (!s || s.state === "failed" || s.state === "stopped") return Promise.resolve({ ok: false, why: s?.note ?? "没开始看" });
        if (s.state !== "starting") return Promise.resolve({ ok: true, minutes: this.minutesLeft() });
        return new Promise((resolve) => this.waiters.push(resolve));
    }

    private minutesLeft(): number {
        const d = this.state?.duration ?? 0;
        return Math.max(1, Math.round(d / 60 / FILE_SPEED));
    }

    private settleWaiters(r: FileReady): void {
        for (const w of this.waiters.splice(0)) w(r);
    }

    private startWith(path: string, opts: { name?: string; temp?: boolean }): { ok: true } | { ok: false; why: string } {
        if (this.active()) return { ok: false, why: `她还在看「${this.state!.name}」` };
        if (!isVideoFile(path)) return { ok: false, why: `她只看得了视频文件（${VIDEO_EXTENSIONS.join("、")}）` };
        if (!existsSync(path) || !statSync(path).isFile()) return { ok: false, why: "找不到这个文件" };
        if (this.deps.room() < NOTE_EST_USD * 2) return { ok: false, why: "今天看视频的花费到上限了" };
        const name = opts.name?.trim() || basename(path);
        this.file = path;
        this.temp = opts.temp ? path : null;
        this.viewing = new Viewing(name, "file", FILE_STRETCH_MS);
        this.state = { name, state: "starting", at: 0, duration: null, notes: 0, note: null };
        this.segmenter = new Segmenter();
        this.soundAt = 0;
        this.queue = [];
        this.noWords = false;
        const win = new BrowserWindow({
            show: false,
            width: 640,
            height: 360,
            frame: false,
            skipTaskbar: true,
            focusable: false,
            title: "她在看视频 · 弗洛洛",
            webPreferences: {
                preload: this.deps.preload,
                contextIsolation: true,
                nodeIntegration: false,
                sandbox: false,
                backgroundThrottling: false,
                autoplayPolicy: "no-user-gesture-required"
            }
        });
        this.win = win;
        win.webContents.on("render-process-gone", () => this.fail("放视频的页面出错了"));
        win.on("closed", () => {
            if (this.win === win) {
                this.win = null;
                if (this.state?.state === "starting" || this.state?.state === "watching") this.fail("放视频的窗口关了");
            }
        });
        this.deps.loadPage(win, "watch.html", `${encodeURIComponent(fileUrl(path))}&${FILE_SPEED}`);
        this.loadTimer = setTimeout(() => this.fail("这个视频打不开（格式不支持，或者文件坏了）"), LOAD_TIMEOUT_MS);
        this.deps.log?.(`[看视频] 开始看「${name}」`);
        this.deps.changed();
        return { ok: true };
    }

    private onMeta(m: { duration: number }): void {
        if (!this.state || this.state.state !== "starting") return;
        if (this.loadTimer) clearTimeout(this.loadTimer);
        this.loadTimer = null;
        const ms = Number(m?.duration) * 1000;
        if (!Number.isFinite(ms) || ms <= 0) return this.fail("读不出这个视频有多长（可能是直播流或者文件坏了）");
        if (ms > MAX_FILE_MS) return this.fail(`这个视频太长了（超过 ${MAX_FILE_MS / 3_600_000} 小时）`);
        const est = fileEstimate(ms);
        if (est > this.deps.room()) return this.fail(`今天看视频剩下的钱不够看完它（约要 $${est.toFixed(2)}）`);
        this.state = { ...this.state, state: "watching", duration: Math.round(ms / 1000) };
        const minutes = Math.max(1, Math.round(ms / 60_000 / FILE_SPEED));
        this.deps.notice(`弗洛洛开始看「${this.state.name}」了，大约 ${minutes} 分钟看完，看完会跟你说。`);
        this.settleWaiters({ ok: true, minutes });
        this.deps.changed();
    }

    private onFrame(at: number, data: string): void {
        const v = this.viewing;
        if (!v || this.state?.state !== "watching" || typeof data !== "string") return;
        const m = /^data:image\/jpeg;base64,(.+)$/.exec(data);
        if (!m || m[1]!.length > 2_000_000) return;
        v.addFrame({ at: Math.max(0, Number(at) || 0), data: m[1]!, mediaType: "image/jpeg" });
        this.maybeWrite(at);
    }

    private onAudio(at: number, pcm: ArrayBuffer): void {
        if (this.state?.state !== "watching" || !(pcm instanceof ArrayBuffer) || this.noWords) return;
        const buf = Buffer.from(pcm);
        this.soundAt = Math.max(0, Number(at) || 0) + (buf.length / 2 / 16) * FILE_SPEED;
        for (const seg of this.segmenter.push(buf)) this.enqueue(seg);
    }

    private enqueue(seg: Buffer): void {
        // the stretch ended at the newest sound; it began its length (in video time) before that
        const at = Math.max(0, this.soundAt - (seg.length / 2 / 16) * FILE_SPEED);
        this.queue.push({ at, pcm: seg });
        if (this.queue.length > MAX_QUEUE) this.queue.splice(0, this.queue.length - MAX_QUEUE);
        void this.drain();
    }

    private async drain(): Promise<void> {
        if (this.recognising) return;
        this.recognising = true;
        try {
            while (this.queue.length && this.viewing) {
                const { at, pcm } = this.queue.shift()!;
                let r: Recognised | "not_ready";
                try {
                    r = await this.deps.recognise(pcm);
                } catch (err) {
                    this.deps.log?.(`[看视频] 转文字出错：${(err as Error).message}`);
                    continue;
                }
                if (r === "not_ready") {
                    // her voice is off: she watches the pictures only
                    this.noWords = true;
                    this.queue = [];
                    this.deps.log?.("[看视频] 她的声音没开，这次听不了台词");
                    break;
                }
                const text = keepHeard(r);
                if (text) this.viewing?.addLine({ at, text });
            }
        } finally {
            this.recognising = false;
        }
    }

    private onProgress(at: number): void {
        if (!this.state || this.state.state !== "watching") return;
        const sec = Math.max(0, Math.round(Number(at) / 1000) || 0);
        if (sec !== this.state.at) {
            this.state = { ...this.state, at: sec };
            this.deps.changed();
        }
        this.maybeWrite(Number(at) || 0);
    }

    private maybeWrite(at: number): void {
        const v = this.viewing;
        if (!v || !v.due(at)) return;
        const s = v.take(at);
        if (s) void this.deps.writer.write(v, s).then(() => this.deps.changed());
    }

    private async onDone(): Promise<void> {
        const v = this.viewing;
        if (!v || !this.state || this.state.state !== "watching") return;
        this.state = { ...this.state, state: "writing", at: this.state.duration ?? this.state.at };
        this.deps.changed();
        this.closeWindow();
        const tail = this.segmenter.flush();
        if (tail) this.enqueue(tail);
        for (let i = 0; i < 600 && (this.recognising || this.queue.length); i++) await new Promise((r) => setTimeout(r, 100));
        const end = (this.state.duration ?? 0) * 1000;
        const s = v.take(Math.max(end, v.reached));
        if (s) await this.deps.writer.write(v, s);
        if (this.viewing !== v) return; // stopped meanwhile
        if (!v.notes.length) return this.fail("看完了，但没记下笔记（接口出错，或者今天看视频的花费到上限了）");
        const summary = await this.deps.writer.summary(v);
        if (this.viewing !== v) return;
        const minutes = Math.max(1, Math.round(end / 60_000));
        this.deps.logEvent(`对方给了你一个视频「${v.title}」，你自己看完了（约 ${minutes} 分钟）。你边看边记的：${summary}`, "watch");
        this.state = { ...this.state, state: "done", notes: v.notes.length };
        this.viewing = null;
        this.deps.changed();
        this.deps.log?.(`[看视频] 看完「${v.title}」（${v.notes.length} 段笔记）`);
        this.deps.speak({ reason: "watched", what: v.title, minutes, summary, file: true });
    }

    private fail(why: string): void {
        if (!this.state || !this.active()) return;
        this.deps.log?.(`[看视频] 没看成「${this.state.name}」：${why}`);
        this.state = { ...this.state, state: "failed", note: why, notes: this.viewing?.notes.length ?? 0 };
        this.viewing = null;
        this.queue = [];
        this.closeWindow();
        this.deps.notice(`弗洛洛没看成「${this.state.name}」：${why}`);
        this.settleWaiters({ ok: false, why });
        this.deps.changed();
    }

    /** You told her to stop: nothing is kept */
    stop(why: string): void {
        if (!this.state || !this.active()) return;
        this.state = { ...this.state, state: "stopped", note: why, notes: this.viewing?.notes.length ?? 0 };
        this.viewing = null;
        this.queue = [];
        this.closeWindow();
        this.settleWaiters({ ok: false, why });
        this.deps.changed();
    }

    /** The page that plays it goes; a copy made only for her goes with it */
    private closeWindow(): void {
        if (this.loadTimer) clearTimeout(this.loadTimer);
        this.loadTimer = null;
        const w = this.win;
        this.win = null;
        if (w && !w.isDestroyed()) w.destroy();
        if (this.temp) {
            removeQuietly(this.temp);
            this.temp = null;
        }
    }

    dispose(): void {
        this.viewing = null;
        this.settleWaiters({ ok: false, why: "App 关了" });
        this.closeWindow();
        for (const [ch, h] of this.handlers) ipcMain.removeListener(ch, h as (e: IpcMainEvent, ...args: unknown[]) => void);
    }
}
