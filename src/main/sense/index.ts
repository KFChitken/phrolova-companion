// 「她能看到的」 in the app: polls the Mac while a layer is on, the eye in the menu bar (dim: she sees nothing; click:
// the panel; right-click: pause), the panel's IPC, and the lyrics lookups. Also listening (the recording helper and
// the voice service's recogniser), 「让她看一眼」 (a shortcut, the menus, 「你看这个」 in a message) and 陪你看. Her life
// feature owns it and hands its lines to the chat.
import { mkdirSync, readdirSync, rmSync } from "node:fs";
import { release } from "node:os";
import { basename, join } from "node:path";

import { app, BrowserWindow, dialog, globalShortcut, ipcMain, Menu, type MenuItemConstructorOptions, nativeImage, type NativeImage, net, Notification, powerMonitor, shell, Tray } from "electron";

import type { ChatEvent, ChatSource, TogetherKind } from "../../shared/chat";
import type { AppConfig } from "../../shared/config";
import { FRAME_SIDE, PROBE_MS } from "../../shared/frames";
import {
    fileKind,
    type GiveInput,
    type GiveResult,
    IMAGE_EXTENSIONS,
    normalizeSense,
    PICTURE_MAX_BYTES,
    type SenseSettings,
    type SenseStatus,
    VIDEO_EXTENSIONS,
    VIDEO_UPLOAD_MAX_BYTES,
    type WatchView
} from "../../shared/sense";
import type { ProactiveCue } from "../chat/prompt";
import { broadcast } from "../broadcast";
import { FileWatch } from "./fileview";
import { Hearing, type Recognised, RATE } from "./hear";
import { fakeHearHelper, macHearHelper } from "./hearHelper";
import { type Capture, captureWindow, fakeCapture, screenPermission } from "./look";
import type { ListenEnd } from "./listens";
import { findLyrics, type Lyrics, type SongQuery } from "./lyrics";
import { pictureFromBytes, pictureFromPath } from "./picture";
import { type FakeSenseState, fakeProbes, macProbes, type SpotifyTrack } from "./probes";
import { FramePicker, NOTE_EST_USD, type NoteDeps, notesForHer, NoteWriter, Viewing } from "./viewing";
import { asksToLook, LOOK_EST_USD, type Shot, WatchTalk } from "./vision";
import { FAST_MS, type SenseCue, SenseWatcher } from "./watcher";

/** The small mark above her head: a blink when she looks, steady while 陪你看 is on, a note or a hand when she acts */
export type EyeMark = "flash" | "watch" | "note" | "act" | null;

export interface SenseHost {
    getConfig: () => AppConfig;
    saveConfig: () => void;
    userData: string;
    /** Tests: the Mac is played by fakes (and lyrics are made up) */
    fake: boolean;
    openPanel: () => void;
    /** Apps that mean a meeting or a call (from her rights' bedtime settings) */
    quietApps: () => string[];
    /** Her voice service, whose recogniser turns what is heard into text (null when it isn't running) */
    voice: () => { url: string; token: string } | null;
    /** She speaks first with a picture; null when she can't right now */
    speak: (cue: ProactiveCue, opts: { count: boolean; shot?: Shot }) => number | null;
    /** What you wrote, as if typed, maybe with a picture you gave her: her reply's turn */
    send: (text: string, source: ChatSource, shot?: Shot) => number | null;
    /** Stops what she is saying (you pressed 「让她看一眼」 while she was talking) */
    interrupt: () => void;
    busy: () => boolean;
    mark: (m: EyeMark) => void;
    /** Spotify was read: 「我们听过的歌」 counts from here */
    onSpotify?: (track: SpotifyTrack | null) => void;
    /** You switched to another app (only while she may see which app is in front) */
    onFrontApp?: (app: { name: string; bundleId: string | null }) => void;
    /** A song she chose for you (her 「放歌」): marked in what she sees of Spotify */
    herPick?: (song: { id: string; title: string; artist: string }) => boolean;
    /** A time through a song on Spotify ended */
    onListenEnd?: (l: ListenEnd) => void;
    /** Notes of the videos she watches: the cheap model, and the day's spending on them */
    notes: NoteDeps & { spent: () => number };
    /** A line in the chat log for her memory (`together`: time you two spent together) */
    logEvent: (text: string, together?: TogetherKind) => void;
    /** A notification about a video file you gave her (it started, it can't be watched…) */
    notice: (text: string) => void;
    /** The hidden page that plays a video file */
    preload: string;
    loadPage: (win: BrowserWindow, page: string, hash: string) => void;
}

export interface SenseFeature {
    contextLines: (viaPhone: boolean) => string[];
    pendingCue: () => SenseCue | null;
    takeCue: () => void;
    listened: () => string[];
    clearListened: () => void;
    /** A picture for a message that asks her to look (「你看这个」), when pictures are on; null otherwise */
    shotFor: (text: string) => Promise<Shot | null>;
    /** What a turn with a picture cost */
    addVisionCost: (usd: number) => void;
    /** The mark above her head for a moment (then back to 陪你看's eye, if it is on) */
    flash: (kind: "flash" | "note" | "act") => void;
    /** The browser you used last (its bundle id), when she has seen it */
    recentBrowser: () => string | null;
    /** Level 3: why the window in front (its app's bundle id) must not be looked at or touched now, or null */
    privacyBlock: (bundleId: string) => Promise<string | null>;
    /** The video file she is watching by herself (the local file protocol lets the hidden page read it), or null */
    watchingFile: () => string | null;
    /** 陪你看 is on */
    watchingTogether: () => boolean;
    /** May she know that this app (its name as macOS shows it) has a window on the screen (see SenseWatcher.mayName) */
    mayNameApp: (app: string) => boolean;
    /**
     * Something you hand her: a picture she looks at and answers (it counts toward the day's cap on pictures), or a
     * video file she watches by herself. `notify`: say why not in a notification (nowhere else shows it)
     */
    give: (input: GiveInput, source: ChatSource, notify?: boolean) => Promise<GiveResult>;
    /** Videos sent from the phone: whether she could take one now, where it is put, and handing it to her */
    phoneVideo: {
        check: (name: string, size: number) => { ok: true } | { ok: false; why: string };
        dir: () => string;
        give: (path: string, name: string) => Promise<GiveResult>;
    };
    onChatEvent: (e: ChatEvent) => void;
    status: () => SenseStatus;
    menuItems: () => MenuItemConstructorOptions[];
    dispose: () => void;
}

const UA = "PhrolovaCompanion/0.3 (personal desktop companion app)";

/** Root mean square of 16-bit PCM */
function loudness(pcm: Buffer): number {
    const n = Math.floor(pcm.length / 2);
    if (!n) return 0;
    let sum = 0;
    for (let i = 0; i < n; i++) {
        const v = pcm.readInt16LE(i * 2);
        sum += v * v;
    }
    return Math.sqrt(sum / n);
}

/** Who macOS will ask about permissions: 弗洛洛.app herself, or the terminal she was started from (npm run dev) */
function launcherName(): string | null {
    if (app.isPackaged) return "弗洛洛";
    const term = process.env["TERM_PROGRAM"];
    const names: Record<string, string> = { Apple_Terminal: "终端", "iTerm.app": "iTerm", vscode: "Visual Studio Code", WarpTerminal: "Warp", ghostty: "Ghostty" };
    if (term) return names[term] ?? term;
    if (process.env["npm_lifecycle_event"]) return "终端";
    return null;
}

// ---------- the eye in the menu bar (drawn in code, like the note) ----------

function eyeCoverage(x: number, y: number, open: boolean): number {
    // almond outline between two arcs, centred at (8, 8)
    const dx = x - 8;
    const dy = y - 8;
    const half = 7;
    if (Math.abs(dx) > half) return 0;
    const lid = 4.6 * Math.cos((dx / half) * (Math.PI / 2));
    const inOuter = Math.abs(dy) <= lid;
    const inInner = Math.abs(dy) <= lid - 1.3 && Math.abs(dx) <= half - 1.2;
    if (!open) return Math.abs(dy - lid * 0.25) <= 0.7 && Math.abs(dx) <= half - 0.5 ? 1 : 0; // a closed lid
    if (inOuter && !inInner) return 1;
    if (dx * dx + dy * dy <= 2.4 * 2.4) return 1; // pupil
    return 0;
}

function eyeBitmap(size: number, open: boolean): Buffer {
    const buf = Buffer.alloc(size * size * 4);
    const scale = 16 / size;
    const samples = 4;
    for (let py = 0; py < size; py++) {
        for (let px = 0; px < size; px++) {
            let hit = 0;
            for (let sy = 0; sy < samples; sy++) {
                for (let sx = 0; sx < samples; sx++) hit += eyeCoverage((px + (sx + 0.5) / samples) * scale, (py + (sy + 0.5) / samples) * scale, open);
            }
            buf[(py * size + px) * 4 + 3] = Math.round((hit / (samples * samples)) * (open ? 255 : 150));
        }
    }
    return buf;
}

function eyeIcon(open: boolean): NativeImage {
    const image = nativeImage.createFromBitmap(eyeBitmap(16, open), { width: 16, height: 16, scaleFactor: 1 });
    image.addRepresentation({ scaleFactor: 2, width: 32, height: 32, buffer: eyeBitmap(32, open) });
    image.setTemplateImage(true);
    return image;
}

// ---------- lyrics ----------

function lyricsFetcher(fake: boolean): (q: SongQuery) => Promise<Lyrics | null> {
    if (fake) {
        return async (q) =>
            q.title.includes("无词")
                ? { instrumental: true, lines: [] }
                : { instrumental: false, lines: [0, 10, 20, 30, 40, 50, 60].map((t, i) => ({ t, text: `${q.title} 第 ${i + 1} 句` })) };
    }
    return (q) =>
        findLyrics(q, async (url) => {
            const res = await net.fetch(url, { headers: { "User-Agent": UA, "Lrclib-Client": UA }, signal: AbortSignal.timeout(8000) });
            return { status: res.status, json: () => res.json() as Promise<unknown> };
        });
}

/** A file's name as she is told it: no folders, no line breaks, not too long */
function cleanName(name: string): string {
    return basename(String(name ?? "").replace(/\\/g, "/"))
        .replace(/[\u0000-\u001f\u007f]/g, " ")
        .trim()
        .slice(0, 80);
}

/** What a page handed over, checked field by field */
function readGive(input: unknown): GiveInput {
    const m = input && typeof input === "object" ? (input as Record<string, unknown>) : {};
    const out: GiveInput = {};
    if (typeof m["path"] === "string" && m["path"]) out.path = m["path"];
    if (m["data"] instanceof Uint8Array) out.data = m["data"];
    else if (m["data"] instanceof ArrayBuffer) out.data = new Uint8Array(m["data"]);
    if (typeof m["name"] === "string") out.name = m["name"];
    if (typeof m["text"] === "string") out.text = m["text"].slice(0, 500);
    return out;
}

export function setupSense(host: SenseHost): SenseFeature {
    const supported = process.platform === "darwin" || host.fake;
    const fakes = host.fake ? fakeProbes() : null;
    const settings = (): SenseSettings => host.getConfig().life.sense;

    let tray: Tray | null = null;
    let notifyTimer: NodeJS.Timeout | null = null;
    const notify = (): void => {
        if (notifyTimer) return;
        notifyTimer = setTimeout(() => {
            notifyTimer = null;
            const s = status();
            broadcast("sense:status", s);
            updateTray();
        }, 300);
    };

    const watcher = new SenseWatcher({
        settings,
        quietApps: host.quietApps,
        probes: fakes?.probes ?? macProbes,
        supported,
        selfPid: process.pid,
        lyrics: lyricsFetcher(host.fake),
        statePath: join(host.userData, "sense-state.json"),
        changed: notify,
        launcher: host.fake ? "终端" : launcherName(),
        onSpotify: (t) => host.onSpotify?.(t),
        onFrontApp: (a) => host.onFrontApp?.(a),
        herPick: (song) => host.herPick?.(song) ?? false,
        onListenEnd: (l) => host.onListenEnd?.(l),
        log: (m) => console.log(m)
    });

    // ---- listening: the recording helper and the recogniser ----

    const helperSource = app.isPackaged ? join(process.resourcesPath, "mac-sense", "hear.swift") : join(app.getAppPath(), "tools", "mac-sense", "hear.swift");
    const hearing = new Hearing({
        helper: host.fake ? fakeHearHelper() : macHearHelper({ source: helperSource, dir: join(host.userData, "sense"), osRelease: release(), log: (m) => console.log(m) }),
        recognise: (pcm) => recognise(pcm),
        gate: () => watcher.hearGate(),
        targets: () => watcher.hearTargets(),
        changed: notify,
        log: (m) => console.log(m)
    });
    watcher.attachHearing(hearing);
    let warmed = false;
    /** Words from a stretch of sound (`file`: from a video file she is watching) */
    async function recognise(pcm: Buffer, file = false): Promise<Recognised | "not_ready"> {
        if (host.fake && !file) return { text: "", lang: null, event: null };
        const v = host.voice();
        if (!v) {
            if (!host.fake) return "not_ready";
            // tests without her voice: anything loud is a line
            return { text: loudness(pcm) > 300 ? "（测试）视频里有人在说话" : "", lang: "zh", event: null };
        }
        if (!warmed) {
            warmed = true;
            void fetch(`${v.url}/stt/warm`, { method: "POST", headers: { "X-Voice-Token": v.token }, signal: AbortSignal.timeout(5000) }).catch(() => undefined);
        }
        const res = await fetch(`${v.url}/stt?rate=${RATE}`, { method: "POST", headers: { "X-Voice-Token": v.token, "Content-Type": "application/octet-stream" }, body: new Uint8Array(pcm), signal: AbortSignal.timeout(30_000) });
        if (res.status === 503) return "not_ready";
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const j = (await res.json()) as { text?: unknown; lang?: unknown; event?: unknown };
        return { text: typeof j.text === "string" ? j.text : "", lang: typeof j.lang === "string" ? j.lang : null, event: typeof j.event === "string" ? j.event : null };
    }

    const timer = setInterval(() => {
        void watcher.poll(powerMonitor.getSystemIdleTime()).then(() => hearing.update(watcher.hearOn()));
        watchTick();
    }, FAST_MS);

    // ---- 让她看一眼 ----

    let flashTimer: NodeJS.Timeout | null = null;
    function flash(kind: "flash" | "note" | "act" = "flash"): void {
        host.mark(kind);
        if (flashTimer) clearTimeout(flashTimer);
        flashTimer = setTimeout(() => {
            flashTimer = null;
            host.mark(eyeOpen() ? "watch" : null);
        }, 1400);
    }

    /** Takes the picture of the window in front (after the checks); a note on why not otherwise */
    async function takeShot(): Promise<{ ok: true; shot: Shot } | { ok: false; why: string }> {
        // what is in front is read again now (it is otherwise read every few seconds): a private window
        // opened a moment ago must not slip through
        await watcher.recheck();
        const target = watcher.lookTarget();
        if (!target.ok) return { ok: false, why: target.why };
        if (watcher.visionRoom() < LOOK_EST_USD) return { ok: false, why: `今天看画面的花费到上限了（$${settings().visionCapUsd}）` };
        flash();
        // the eye blinks before the picture is taken
        await new Promise((r) => setTimeout(r, host.fake ? 50 : 350));
        /** The same app is in front and may still be looked at (read afresh) */
        const stillOk = async (): Promise<{ ok: true } | { ok: false; why: string }> => {
            await watcher.recheck();
            const t = watcher.lookTarget();
            if (!t.ok) return { ok: false, why: t.why };
            if (t.pid !== target.pid) return { ok: false, why: "你刚换了窗口，这次没看" };
            return { ok: true };
        };
        const before = await stillOk();
        if (!before.ok) return before;
        let c: Capture;
        try {
            c = host.fake ? fakeCapture(target.what) : await captureWindow(target.pid, target.what);
        } catch (err) {
            c = { ok: false, reason: "failed", note: (err as Error).message };
        }
        if (c.ok) {
            // and once more after: if a private window came to the front while the picture was taken, it is dropped
            const after = await stillOk();
            if (!after.ok) return { ok: false, why: after.why + "（截到的那张已经丢掉，没给她）" };
        }
        if (!c.ok) {
            lastCaptureNote = c.note;
            notify();
            return { ok: false, why: c.reason === "no_permission" ? "没有「屏幕录制」权限（在「系统设置 → 隐私与安全性 → 屏幕与系统录音」里打开）" : c.note };
        }
        lastCaptureNote = null;
        watcher.noteLook(c.shot.what);
        return c;
    }
    let lastCaptureNote: string | null = null;

    function tellWhyNot(why: string): void {
        if (!Notification.isSupported() || host.fake) {
            console.log(`[眼睛] 没看：${why}`);
            return;
        }
        new Notification({ title: "她这次没看", body: why, silent: true }).show();
    }

    let looking = false;
    async function lookNow(): Promise<number | null> {
        if (looking) return null;
        looking = true;
        try {
            const r = await takeShot();
            if (!r.ok) {
                tellWhyNot(r.why);
                return null;
            }
            if (host.busy()) host.interrupt();
            return host.speak({ reason: "look", what: r.shot.what }, { count: false, shot: r.shot });
        } finally {
            looking = false;
        }
    }

    let hotkey: { accel: string; ok: boolean } = { accel: "", ok: true };
    function registerHotkey(): void {
        const s = settings();
        const want = s.look && supported ? s.lookHotkey : "";
        if (want === hotkey.accel) return;
        if (hotkey.accel && hotkey.ok) globalShortcut.unregister(hotkey.accel);
        hotkey = { accel: want, ok: true };
        if (!want) return;
        try {
            hotkey.ok = globalShortcut.register(want, () => void lookNow());
        } catch {
            hotkey.ok = false;
        }
        if (!hotkey.ok) console.warn(`[眼睛] 快捷键 ${want} 被别的程序占了`);
    }
    registerHotkey();

    // ---- 陪你看: pictures about every 10 seconds and the words, written up every few minutes; she reads the notes ----

    let watching = false;
    let viewing: Viewing | null = null;
    let viewStart = 0;
    let lastProbe = -Infinity;
    let probeBusy = false;
    let blocked: string | null = null;
    let lastWhat: string | null = null;
    /** Tests: the fake picture changes scene when this changes */
    let fakeScene = 0;
    const picker = new FramePicker();
    const writer = new NoteWriter(host.notes);
    const talk = new WatchTalk();
    let watchTurn: number | null = null;
    const eyeOpen = (): boolean => watching || files.active();

    function setWatching(on: boolean, why: "you" | "away" = "you"): void {
        on = on && supported && settings().look;
        if (on === watching) return;
        watching = on;
        if (on) {
            viewing = null;
            lastProbe = -Infinity;
            blocked = null;
            lastWhat = null;
            picker.reset();
            talk.reset();
        } else if (viewing) {
            const v = viewing;
            viewing = null;
            void finishViewing(v, why);
        }
        if (!flashTimer) host.mark(eyeOpen() ? "watch" : null);
        notify();
    }

    /** What to watch now, or why not (the same checks as a look, read afresh, and today's cap for notes) */
    async function watchTarget(): Promise<{ ok: true; pid: number; what: string } | { ok: false; why: string }> {
        if (host.notes.room() < NOTE_EST_USD) return { ok: false, why: `今天看视频的花费到上限了（$${settings().videoCapUsd}）` };
        let locked = false;
        try {
            locked = powerMonitor.getSystemIdleState(1) === "locked";
        } catch {
            // not available: count as not locked
        }
        if (locked) return { ok: false, why: "屏幕锁着" };
        await watcher.recheck();
        return watcher.lookTarget();
    }

    async function probe(now: number): Promise<void> {
        const target = await watchTarget();
        if (!watching) return;
        if (!target.ok) {
            if (target.why !== blocked) {
                // a private window or a meeting came to the front: what was just collected goes too
                if (viewing && blocked === null) viewing.dropSince(now - viewStart - PROBE_MS);
                blocked = target.why;
                notify();
            }
            return;
        }
        if (blocked !== null) {
            blocked = null;
            notify();
        }
        if (!viewing) {
            viewing = new Viewing(target.what, "together", settings().watchMinutes * 60_000);
            viewStart = now;
        }
        const at = now - viewStart;
        if (lastWhat !== target.what) {
            if (lastWhat !== null) viewing.addLine({ at, text: `（画面换成了${target.what}）` });
            lastWhat = target.what;
        }
        let c: Capture;
        try {
            c = host.fake ? fakeCapture(target.what, fakeScene) : await captureWindow(target.pid, target.what, { maxSide: FRAME_SIDE, quality: 70 });
        } catch (err) {
            c = { ok: false, reason: "failed", note: (err as Error).message };
        }
        if (!c.ok) {
            lastCaptureNote = c.note;
            notify();
            return;
        }
        // and once more after: a private window that came up while the picture was taken drops it
        await watcher.recheck();
        const after = watcher.lookTarget();
        if (!after.ok || after.pid !== target.pid || !watching || !viewing) return;
        lastCaptureNote = null;
        if (picker.consider(at, c.thumb)) viewing.addFrame({ at, data: c.shot.data, mediaType: "image/jpeg" });
    }

    function watchTick(force = false): void {
        if (!watching) return;
        if (!watcher.lookOn()) return setWatching(false);
        const now = Date.now();
        if (!probeBusy && (force || now - lastProbe >= PROBE_MS)) {
            lastProbe = now;
            probeBusy = true;
            void probe(now)
                .catch((err: unknown) => console.warn(`[看视频] 截图出错：${(err as Error).message}`))
                .finally(() => {
                    probeBusy = false;
                    if (force) closeStretch(Date.now(), true);
                });
        }
        if (!force) closeStretch(now, false);
    }

    /** A stretch of notes is due: written up by the cheap model, then she may say something */
    function closeStretch(now: number, force: boolean): void {
        const v = viewing;
        if (!v || !watching) return;
        const at = now - viewStart;
        if (!(force ? v.pending : v.due(at))) return;
        const stretch = v.take(at);
        if (!stretch) return;
        void writer.write(v, stretch).then((r) => {
            notify();
            if (!r.ok || !watching || viewing !== v) return;
            if (!talk.may(Date.now(), host.busy())) return;
            watchTurn = host.speak({ reason: "watch", what: v.title, note: r.note.text, moment: r.note.moment }, { count: false });
        });
    }

    /** 陪你看 ended (you turned it off, or the Mac locked or slept): the last notes, the whole video in a few lines */
    async function finishViewing(v: Viewing, why: "you" | "away"): Promise<void> {
        const stretch = v.take(v.reached);
        if (stretch && (stretch.frames.length || stretch.lines.length)) await writer.write(v, stretch);
        if (!v.notes.length) return;
        const summary = await writer.summary(v);
        const minutes = Math.max(1, v.minutes);
        if (minutes >= 3) host.logEvent(`一起看了${v.title}（约 ${minutes} 分钟）。你边看边记的：${summary}`, "watch");
        notify();
        // you turned it off yourself: she may say what she thought (not when you walked away)
        if (why === "you" && minutes >= 3 && !host.busy()) host.speak({ reason: "watched", what: v.title, minutes, summary, file: false }, { count: false });
    }

    hearing.onLine((text) => {
        if (watching && viewing && blocked === null) viewing.addLine({ at: Date.now() - viewStart, text });
    });
    hearing.onCut((since) => {
        if (viewing) viewing.dropSince(since - viewStart);
    });

    const stopWatching = (): void => setWatching(false, "away");
    powerMonitor.on("lock-screen", stopWatching);
    powerMonitor.on("suspend", stopWatching);

    function watchView(): WatchView {
        return { on: watching, minutes: settings().watchMinutes, title: viewing?.title ?? null, notes: viewing?.notes.length ?? 0, blocked };
    }

    // ---- a video file you gave her: she watches it by herself in a hidden window ----

    const files = new FileWatch({
        fake: host.fake,
        preload: host.preload,
        loadPage: host.loadPage,
        recognise: (pcm) => recognise(pcm, true),
        writer,
        room: host.notes.room,
        changed: () => {
            if (!flashTimer) host.mark(eyeOpen() ? "watch" : null);
            notify();
        },
        notice: host.notice,
        logEvent: host.logEvent,
        speak: (cue) => host.speak(cue, { count: false }),
        busy: host.busy,
        log: (m) => console.log(m)
    });

    // videos sent from the phone wait here while she watches them (each is removed when she is done with it);
    // anything left from last time (the app quit midway) goes now
    const phoneVideos = join(host.userData, "phone-videos");
    try {
        for (const f of readdirSync(phoneVideos)) rmSync(join(phoneVideos, f), { force: true });
    } catch {
        // no folder yet
    }

    // ---- something you hand her: a picture she looks at right away, or a video file she watches by herself ----

    async function givePicture(input: GiveInput, source: ChatSource): Promise<GiveResult> {
        if (watcher.visionRoom() < LOOK_EST_USD) return { ok: false, why: `今天看图片和画面的花费到上限了（$${settings().visionCapUsd}）` };
        const name = cleanName(input.name ?? (input.path ? basename(input.path) : ""));
        let shot: Shot | null = null;
        try {
            if (input.data && input.data.byteLength) shot = pictureFromBytes(input.data, name);
            else if (input.path) shot = await pictureFromPath(input.path, name);
        } catch (err) {
            console.warn(`[眼睛] 读图片出错：${(err as Error).message}`);
        }
        if (!shot) return { ok: false, why: input.data && input.data.byteLength > PICTURE_MAX_BYTES ? "这张图片太大了" : "这张图片打不开（格式不支持，或者文件坏了）" };
        flash();
        watcher.notePicture(shot.what);
        return { ok: true, kind: "picture", turnId: host.send(String(input.text ?? ""), source, shot) };
    }

    async function giveVideo(path: string, opts: { name?: string; temp?: boolean; text?: string; source: ChatSource; notify: boolean }): Promise<GiveResult> {
        const r = files.start(path, { name: opts.name, temp: opts.temp });
        if (!r.ok) {
            if (opts.notify) host.notice(`弗洛洛没看：${r.why}`);
            return r;
        }
        // (a video that can't be played tells you itself, in a notification)
        const ready = await files.ready();
        if (!ready.ok) return ready;
        // what you wrote with it comes after: by then she knows she is watching it
        if (opts.text?.trim()) host.send(opts.text, opts.source);
        return { ok: true, kind: "video", minutes: ready.minutes };
    }

    async function give(input: GiveInput, source: ChatSource, notify = false): Promise<GiveResult> {
        const path = typeof input.path === "string" ? input.path : "";
        const kind = input.data && input.data.byteLength ? "picture" : path ? fileKind(path) : null;
        let r: GiveResult;
        if (kind === "picture") r = await givePicture(input, source);
        else if (kind === "video") return giveVideo(path, { text: input.text, source, notify });
        else r = { ok: false, why: path ? "她看得了图片和视频，这个文件她打不开" : "没拿到文件" };
        if (!r.ok && notify) host.notice(`弗洛洛没看：${r.why}`);
        return r;
    }

    async function pickFile(parent: BrowserWindow | null): Promise<string | null> {
        const opts: Electron.OpenDialogOptions = {
            title: "给她看图片或视频",
            buttonLabel: "给她看",
            properties: ["openFile"],
            filters: [
                { name: "图片和视频", extensions: [...IMAGE_EXTENSIONS, ...VIDEO_EXTENSIONS] },
                { name: "图片", extensions: IMAGE_EXTENSIONS },
                { name: "视频", extensions: VIDEO_EXTENSIONS }
            ]
        };
        const r = parent && !parent.isDestroyed() ? await dialog.showOpenDialog(parent, opts) : await dialog.showOpenDialog(opts);
        return r.canceled ? null : (r.filePaths[0] ?? null);
    }

    function fileItems(): MenuItemConstructorOptions[] {
        const v = files.view();
        if (files.active() && v) return [{ label: `别看「${v.name}」了`, click: () => files.stop("你让她别看了") }];
        return [
            {
                label: "给她看图片或视频…",
                click: () =>
                    void pickFile(null).then((p) => {
                        if (p) void give({ path: p }, "pet", true);
                    })
            }
        ];
    }

    function status(): SenseStatus {
        const s = settings();
        const base = watcher.status();
        if (lastCaptureNote && base.layers.look.state === "ok") base.layers.look = { ...base.layers.look, note: `上次没截成：${lastCaptureNote}` };
        return {
            ...base,
            watch: watchView(),
            file: files.view(),
            video: { spentUsd: host.notes.spent(), capUsd: s.videoCapUsd },
            lookHotkey: hotkey.accel ? hotkey : { accel: s.lookHotkey, ok: true },
            screen: host.fake ? "granted" : supported ? screenPermission() : "unsupported"
        };
    }

    // ---- the eye ----

    let shownOpen: boolean | null = null;
    function updateTray(): void {
        if (!tray || tray.isDestroyed()) return;
        const open = watcher.seeing();
        if (open !== shownOpen) {
            tray.setImage(eyeIcon(open));
            shownOpen = open;
        }
        tray.setToolTip(watching ? `陪你看中 · ${watcher.summary()}` : watcher.summary());
    }

    function lookItems(): MenuItemConstructorOptions[] {
        if (!supported || !settings().look) return [];
        const hk = settings().lookHotkey.replace("Alt", "⌥").replace("Shift", "⇧").replace("CommandOrControl", "⌘").replace(/\+/g, "");
        return [
            { label: `让她看一眼${hk ? `（${hk}）` : ""}`, enabled: !watcher.paused(), click: () => void lookNow() },
            { label: "陪你看（全程看着，边看边记）", type: "checkbox", checked: watching, enabled: !watcher.paused(), click: (item) => setWatching(item.checked) }
        ];
    }

    function trayMenu(): MenuItemConstructorOptions[] {
        const paused = watcher.status().pausedUntil;
        const look = lookItems();
        return [
            { label: watcher.summary(), enabled: false },
            { type: "separator" },
            { label: "她能看到的…", click: () => host.openPanel() },
            ...look,
            paused ? { label: "恢复", click: () => watcher.pause(0) } : { label: "暂停 1 小时", enabled: watcher.seeing(), click: () => watcher.pause(60) }
        ];
    }

    if (supported) {
        try {
            tray = new Tray(eyeIcon(false));
            shownOpen = false;
            tray.on("click", () => host.openPanel());
            tray.on("right-click", () => tray?.popUpContextMenu(Menu.buildFromTemplate(trayMenu())));
            updateTray();
        } catch (err) {
            console.warn("[眼睛] 没能在菜单栏放上眼睛：", (err as Error).message);
        }
    }

    // ---- the panel ----

    ipcMain.handle("sense:status", () => status());
    ipcMain.handle("sense:set-settings", (_e, patch: Partial<SenseSettings>) => {
        const config = host.getConfig();
        config.life = { ...config.life, sense: normalizeSense({ ...config.life.sense, ...(patch ?? {}) }) };
        host.saveConfig();
        registerHotkey();
        if (!config.life.sense.look) setWatching(false);
        void watcher
            .poll(0)
            .then(() => hearing.update(watcher.hearOn()))
            .then(notify);
        notify();
        return status();
    });
    ipcMain.handle("sense:pause", (_e, minutes: number) => {
        const m = Math.max(0, Math.min(24 * 60, Number(minutes) || 0));
        watcher.pause(m);
        if (m > 0) setWatching(false);
        void hearing.update(watcher.hearOn());
        return status();
    });
    ipcMain.handle("sense:look", () => lookNow());
    ipcMain.handle("sense:watch", (_e, on: boolean) => {
        setWatching(!!on);
        return status();
    });
    // a video file for her to watch by herself: dropped on her (its path), or picked here
    const startFile = (path: string): { ok: true } | { ok: false; why: string } => {
        const r = files.start(path);
        if (!r.ok) host.notice(`弗洛洛没看：${r.why}`);
        return r;
    };
    ipcMain.handle("sense:watch-file", (_e, path: unknown) => (typeof path === "string" && path ? startFile(path) : { ok: false, why: "没拿到文件" }));
    ipcMain.handle("sense:pick-file", async (e) => {
        const r = await pickFile(BrowserWindow.fromWebContents(e.sender));
        return r ? give({ path: r }, "pet", true) : null;
    });
    // a picture or a video handed to her in a window: dropped on her (`notify`: nothing there can show why not),
    // or put in the chat window with what you wrote
    ipcMain.handle("sense:give", (_e, input: unknown, opts?: { notify?: boolean }) => give(readGive(input), "pet", !!opts?.notify));
    ipcMain.handle("sense:stop-file", () => {
        files.stop("你让她别看了");
        return status();
    });
    ipcMain.on("sense:open-privacy", (_e, which?: string) => {
        if (process.platform !== "darwin") return;
        const pane = which === "screen" ? "Privacy_ScreenCapture" : "Privacy_Automation";
        void shell.openExternal(`x-apple.systempreferences:com.apple.preference.security?${pane}`);
    });
    ipcMain.on("sense:open-panel", () => host.openPanel());
    // tests only: what the "Mac" shows, then one round of looking
    ipcMain.handle("sense:test-set", async (_e, patch: Partial<FakeSenseState>) => {
        if (!fakes) return null;
        Object.assign(fakes.state, patch ?? {});
        await watcher.poll(0);
        await hearing.update(watcher.hearOn());
        return status();
    });
    // tests only: a line "heard" from a video; 陪你看's next look comes now
    ipcMain.handle("sense:test-hear", (_e, text: string) => {
        if (!fakes) return null;
        hearing.addHeard(String(text));
        return status();
    });
    // tests only: 陪你看 takes a picture now (`scene` changes the fake picture) and, with `close`, writes the notes
    ipcMain.handle("sense:test-watch-now", async (_e, opts?: { scene?: number; close?: boolean }) => {
        if (!fakes) return null;
        if (typeof opts?.scene === "number") fakeScene = opts.scene;
        if (opts?.close) {
            talk.reset();
            watchTick(true);
        } else {
            lastProbe = -Infinity;
            watchTick();
        }
        for (let i = 0; i < 50 && probeBusy; i++) await new Promise((r) => setTimeout(r, 20));
        return status();
    });

    return {
        contextLines: (viaPhone) => [
            ...watcher.contextLines(viaPhone),
            // the notes of what you are watching together (on the phone you are not at the Mac); a file she watches alone
            ...(watching && viewing && !viaPhone ? notesForHer(viewing) : []),
            ...files.contextLines()
        ],
        pendingCue: () => watcher.pendingCue(),
        takeCue: () => watcher.takeCue(),
        listened: () => (settings().rememberMusic ? watcher.listened() : []),
        clearListened: () => watcher.clearListened(),
        shotFor: async (text) => {
            if (!watcher.lookOn() || !asksToLook(text)) return null;
            const r = await takeShot();
            if (!r.ok) {
                console.log(`[眼睛] 没看：${r.why}`);
                return null;
            }
            return r.shot;
        },
        addVisionCost: (usd) => watcher.addVision(usd),
        flash: (kind) => flash(kind),
        watchingFile: () => files.path(),
        watchingTogether: () => watching,
        mayNameApp: (app) => watcher.mayName(app),
        give,
        phoneVideo: {
            check: (name, size) => {
                if (!(size > 0)) return { ok: false, why: "这个视频是空的" };
                if (size > VIDEO_UPLOAD_MAX_BYTES) return { ok: false, why: `视频太大了（最多 ${VIDEO_UPLOAD_MAX_BYTES / 1024 ** 3} GB）` };
                return files.canStart(name);
            },
            dir: () => {
                mkdirSync(phoneVideos, { recursive: true });
                return phoneVideos;
            },
            give: (path, name) => giveVideo(path, { name: cleanName(name), temp: true, source: "phone", notify: false })
        },
        recentBrowser: () => watcher.recentBrowser(),
        privacyBlock: (bundleId) => watcher.privacyBlock(bundleId),
        onChatEvent: (e) => {
            if (watchTurn !== null && e.type === "sentence" && e.turnId === watchTurn) {
                talk.spoke(Date.now());
                watchTurn = null;
            }
        },
        status,
        menuItems: () => [
            ...(supported ? [{ label: watcher.seeing() ? "她能看到的…（眼睛开着）" : "她能看到的…", click: () => host.openPanel() }, ...lookItems()] : []),
            ...fileItems()
        ],
        dispose: () => {
            clearInterval(timer);
            if (notifyTimer) clearTimeout(notifyTimer);
            if (flashTimer) clearTimeout(flashTimer);
            hearing.dispose();
            files.dispose();
            if (hotkey.accel && hotkey.ok) globalShortcut.unregister(hotkey.accel);
            powerMonitor.off("lock-screen", stopWatching);
            powerMonitor.off("suspend", stopWatching);
            for (const ch of ["sense:status", "sense:set-settings", "sense:pause", "sense:look", "sense:watch", "sense:test-set", "sense:test-hear", "sense:test-watch-now", "sense:watch-file", "sense:pick-file", "sense:stop-file", "sense:give"]) ipcMain.removeHandler(ch);
            ipcMain.removeAllListeners("sense:open-privacy");
            ipcMain.removeAllListeners("sense:open-panel");
            if (tray && !tray.isDestroyed()) tray.destroy();
            tray = null;
        }
    };
}
