// 「她能看到的」 in the app: polls the Mac while a layer is on, the eye in the menu bar (dim: she sees nothing; click:
// the panel; right-click: pause), the panel's IPC, and the lyrics lookups. Her life feature owns it and hands its
// lines to the chat.
import { join } from "node:path";

import { BrowserWindow, ipcMain, Menu, type MenuItemConstructorOptions, nativeImage, type NativeImage, net, powerMonitor, shell, Tray } from "electron";

import type { AppConfig } from "../../shared/config";
import { normalizeSense, type SenseSettings, type SenseStatus } from "../../shared/sense";
import { findLyrics, type Lyrics, type SongQuery } from "./lyrics";
import { type FakeSenseState, fakeProbes, macProbes } from "./probes";
import { FAST_MS, type SenseCue, SenseWatcher } from "./watcher";

export interface SenseHost {
    getConfig: () => AppConfig;
    saveConfig: () => void;
    userData: string;
    /** Tests: the Mac is played by fakes (and lyrics are made up) */
    fake: boolean;
    openPanel: () => void;
}

export interface SenseFeature {
    contextLines: (viaPhone: boolean) => string[];
    pendingCue: () => SenseCue | null;
    takeCue: () => void;
    listened: () => string[];
    clearListened: () => void;
    status: () => SenseStatus;
    menuItems: () => MenuItemConstructorOptions[];
    dispose: () => void;
}

const UA = "PhrolovaCompanion/0.3 (personal desktop companion app)";

/** Who macOS will ask about permissions: the terminal she was started from, while she runs from npm */
function launcherName(): string | null {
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
            const s = watcher.status();
            for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.webContents.send("sense:status", s);
            updateTray();
        }, 300);
    };

    const watcher = new SenseWatcher({
        settings,
        probes: fakes?.probes ?? macProbes,
        supported,
        selfPid: process.pid,
        lyrics: lyricsFetcher(host.fake),
        statePath: join(host.userData, "sense-state.json"),
        changed: notify,
        launcher: host.fake ? "终端" : launcherName(),
        log: (m) => console.log(m)
    });

    const timer = setInterval(() => void watcher.poll(powerMonitor.getSystemIdleTime()), FAST_MS);

    // ---- the eye ----

    let shownOpen: boolean | null = null;
    function updateTray(): void {
        if (!tray || tray.isDestroyed()) return;
        const open = watcher.seeing();
        if (open !== shownOpen) {
            tray.setImage(eyeIcon(open));
            shownOpen = open;
        }
        tray.setToolTip(watcher.summary());
    }

    function trayMenu(): MenuItemConstructorOptions[] {
        const paused = watcher.status().pausedUntil;
        return [
            { label: watcher.summary(), enabled: false },
            { type: "separator" },
            { label: "她能看到的…", click: () => host.openPanel() },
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

    ipcMain.handle("sense:status", () => watcher.status());
    ipcMain.handle("sense:set-settings", (_e, patch: Partial<SenseSettings>) => {
        const config = host.getConfig();
        config.life = { ...config.life, sense: normalizeSense({ ...config.life.sense, ...(patch ?? {}) }) };
        host.saveConfig();
        void watcher.poll(0).then(notify);
        notify();
        return watcher.status();
    });
    ipcMain.handle("sense:pause", (_e, minutes: number) => {
        watcher.pause(Math.max(0, Math.min(24 * 60, Number(minutes) || 0)));
        return watcher.status();
    });
    ipcMain.on("sense:open-privacy", () => {
        if (process.platform === "darwin") void shell.openExternal("x-apple.systempreferences:com.apple.preference.security?Privacy_Automation");
    });
    ipcMain.on("sense:open-panel", () => host.openPanel());
    // tests only: what the "Mac" shows, then one round of looking
    ipcMain.handle("sense:test-set", async (_e, patch: Partial<FakeSenseState>) => {
        if (!fakes) return null;
        Object.assign(fakes.state, patch ?? {});
        await watcher.poll(0);
        return watcher.status();
    });

    return {
        contextLines: (viaPhone) => watcher.contextLines(viaPhone),
        pendingCue: () => watcher.pendingCue(),
        takeCue: () => watcher.takeCue(),
        listened: () => (settings().rememberMusic ? watcher.listened() : []),
        clearListened: () => watcher.clearListened(),
        status: () => watcher.status(),
        menuItems: () => (supported ? [{ label: watcher.seeing() ? "她能看到的…（眼睛开着）" : "她能看到的…", click: () => host.openPanel() }] : []),
        dispose: () => {
            clearInterval(timer);
            if (notifyTimer) clearTimeout(notifyTimer);
            for (const ch of ["sense:status", "sense:set-settings", "sense:pause", "sense:test-set"]) ipcMain.removeHandler(ch);
            ipcMain.removeAllListeners("sense:open-privacy");
            ipcMain.removeAllListeners("sense:open-panel");
            if (tray && !tray.isDestroyed()) tray.destroy();
            tray = null;
        }
    };
}
