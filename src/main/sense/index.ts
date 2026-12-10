// 「她能看到的」 in the app: polls the Mac while a layer is on, the eye in the menu bar (dim: she sees nothing; click:
// the panel; right-click: pause), the panel's IPC, and the lyrics lookups. Also listening (the recording helper and
// the voice service's recogniser), 「让她看一眼」 (a shortcut, the menus, 「你看这个」 in a message) and 陪你看. Her life
// feature owns it and hands its lines to the chat.
import { release } from "node:os";
import { join } from "node:path";

import { app, BrowserWindow, globalShortcut, ipcMain, Menu, type MenuItemConstructorOptions, nativeImage, type NativeImage, net, Notification, powerMonitor, shell, Tray } from "electron";

import type { ChatEvent } from "../../shared/chat";
import type { AppConfig } from "../../shared/config";
import { normalizeSense, type SenseSettings, type SenseStatus } from "../../shared/sense";
import type { ProactiveCue } from "../chat/prompt";
import { Hearing, type Recognised, RATE } from "./hear";
import { fakeHearHelper, macHearHelper } from "./hearHelper";
import { type Capture, captureWindow, fakeCapture, screenPermission } from "./look";
import { findLyrics, type Lyrics, type SongQuery } from "./lyrics";
import { type FakeSenseState, fakeProbes, macProbes, type SpotifyTrack } from "./probes";
import { asksToLook, LOOK_EST_USD, type Shot, WatchClock } from "./vision";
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
    /** Stops what she is saying (you pressed 「让她看一眼」 while she was talking) */
    interrupt: () => void;
    busy: () => boolean;
    mark: (m: EyeMark) => void;
    /** Spotify was read: 「我们听过的歌」 counts from here */
    onSpotify?: (track: SpotifyTrack | null) => void;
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
    onChatEvent: (e: ChatEvent) => void;
    status: () => SenseStatus;
    menuItems: () => MenuItemConstructorOptions[];
    dispose: () => void;
}

const UA = "PhrolovaCompanion/0.3 (personal desktop companion app)";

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
            for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.webContents.send("sense:status", s);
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
    async function recognise(pcm: Buffer): Promise<Recognised | "not_ready"> {
        if (host.fake) return { text: "", lang: null, event: null };
        const v = host.voice();
        if (!v) return "not_ready";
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
            host.mark(watching ? "watch" : null);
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

    // ---- 陪你看 ----

    let watching = false;
    const clock = new WatchClock();
    let watchTurn: number | null = null;
    let watchBusy = false;
    function setWatching(on: boolean): void {
        on = on && supported && settings().look;
        if (on === watching) return;
        watching = on;
        if (on) clock.reset(Date.now());
        if (!flashTimer) host.mark(on ? "watch" : null);
        notify();
    }
    function watchTick(): void {
        if (!watching || watchBusy) return;
        if (!watcher.lookOn()) return setWatching(false);
        let locked = false;
        try {
            locked = powerMonitor.getSystemIdleState(1) === "locked";
        } catch {
            // not available: count as not locked
        }
        const now = Date.now();
        const due = clock.due({ now, on: true, minutes: settings().watchMinutes, canLook: watcher.lookTarget().ok, away: locked, busy: host.busy(), roomUsd: watcher.visionRoom() });
        if (!due) return;
        watchBusy = true;
        clock.looked(now);
        void takeShot()
            .then((r) => {
                if (!r.ok || !watching) return;
                watchTurn = host.speak({ reason: "watch", what: r.shot.what }, { count: false, shot: r.shot });
            })
            .finally(() => {
                watchBusy = false;
            });
    }
    const stopWatching = (): void => setWatching(false);
    powerMonitor.on("lock-screen", stopWatching);
    powerMonitor.on("suspend", stopWatching);

    function status(): SenseStatus {
        const s = settings();
        const next = watching ? clock.nextAt(s.watchMinutes) : null;
        const base = watcher.status();
        if (lastCaptureNote && base.layers.look.state === "ok") base.layers.look = { ...base.layers.look, note: `上次没截成：${lastCaptureNote}` };
        return {
            ...base,
            watch: { on: watching, minutes: s.watchMinutes, nextAt: next ? new Date(next).toISOString() : null },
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
            { label: `陪你看（每 ${settings().watchMinutes} 分钟看一眼）`, type: "checkbox", checked: watching, enabled: !watcher.paused(), click: (item) => setWatching(item.checked) }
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
    ipcMain.handle("sense:test-watch-now", () => {
        if (!fakes) return null;
        clock.reset(Date.now() - 60 * 60_000);
        clock.looked(Date.now() - 60 * 60_000);
        watchTick();
        return status();
    });

    return {
        contextLines: (viaPhone) => watcher.contextLines(viaPhone),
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
        onChatEvent: (e) => {
            if (watchTurn !== null && e.type === "sentence" && e.turnId === watchTurn) {
                clock.spoke(Date.now());
                watchTurn = null;
            }
        },
        status,
        menuItems: () => (supported ? [{ label: watcher.seeing() ? "她能看到的…（眼睛开着）" : "她能看到的…", click: () => host.openPanel() }, ...lookItems()] : []),
        dispose: () => {
            clearInterval(timer);
            if (notifyTimer) clearTimeout(notifyTimer);
            if (flashTimer) clearTimeout(flashTimer);
            hearing.dispose();
            if (hotkey.accel && hotkey.ok) globalShortcut.unregister(hotkey.accel);
            powerMonitor.off("lock-screen", stopWatching);
            powerMonitor.off("suspend", stopWatching);
            for (const ch of ["sense:status", "sense:set-settings", "sense:pause", "sense:look", "sense:watch", "sense:test-set", "sense:test-hear", "sense:test-watch-now"]) ipcMain.removeHandler(ch);
            ipcMain.removeAllListeners("sense:open-privacy");
            ipcMain.removeAllListeners("sense:open-panel");
            if (tray && !tray.isDestroyed()) tray.destroy();
            tray = null;
        }
    };
}
