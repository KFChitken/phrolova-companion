// Wires her rights into the app: a 30-second tick, the screen dimmer and the snooze bar at bedtime, system
// notifications, turning the display off (strict bedtime only), the rights page's IPC, and her menu items.
// The chat feature sets this up (it owns the conversation she speaks through).
import { execFile } from "node:child_process";
import { join } from "node:path";

import { BrowserWindow, ipcMain, type MenuItemConstructorOptions, Notification, powerMonitor, screen } from "electron";

import type { ChatEvent } from "../../shared/chat";
import type { AppConfig } from "../../shared/config";
import { type LifeCommand, type LifeNotice, type LifeSettings, type LifeStatus, normalizeLife } from "../../shared/life";
import type { ProactiveCue } from "../chat/prompt";
import { LifeEngine } from "./engine";

export interface LifeHost {
    getConfig: () => AppConfig;
    saveConfig: () => void;
    getPet: () => BrowserWindow | null;
    /** She speaks first through the chat; null when she can't */
    speak: (cue: ProactiveCue, opts: { count: boolean }) => number | null;
    /** A reply is being written or spoken */
    busy: () => boolean;
    logEvent: (text: string) => void;
    openRights: () => void;
    /** Clicking a notification with nothing else to do */
    showPet: () => void;
    /** Move over to the middle of the screen (bedtime) */
    comeOver: () => void;
    /** Her memory folder (提醒.json lives there) */
    memoryDir: string;
    userData: string;
    preload: string;
    loadPage: (win: BrowserWindow, page: string, hash: string) => void;
}

export interface LifeFeature {
    /** Lines for the <context> block */
    context: () => string[];
    onCommands: (commands: LifeCommand[]) => void;
    onChatEvent: (e: ChatEvent) => void;
    settings: () => LifeSettings;
    /** Focus time: she doesn't speak first on her own */
    focusing: () => boolean;
    menuItems: () => MenuItemConstructorOptions[];
    /** Everything she tells you outside the bubble (the phone listens here too) */
    onNotice: (listener: (n: LifeNotice) => void) => () => void;
    dispose: () => void;
    /** Tests (PHROLOVA_DEBUG): dim the screen as at bedtime */
    test: { dim: (level: number) => void };
}

const TICK_MS = 30_000;
/** Strict bedtime: she gets to say her line before the display goes off */
const SCREEN_OFF_DELAY_MS = 8_000;

/** The app in front, by name (macOS); null elsewhere or when it can't be read */
function frontApp(): Promise<string | null> {
    if (process.platform !== "darwin") return Promise.resolve(null);
    const run = (args: string[]): Promise<string> =>
        new Promise((resolve) => execFile("/usr/bin/lsappinfo", args, { timeout: 2000 }, (err, out) => resolve(err ? "" : String(out))));
    return run(["front"]).then(async (asn) => {
        const id = asn.trim();
        if (!id) return null;
        const info = await run(["info", "-only", "name", id]);
        return info.match(/=\s*"([^"]+)"/)?.[1] ?? null;
    });
}

export function setupLife(host: LifeHost): LifeFeature {
    const listeners = new Set<(n: LifeNotice) => void>();
    const settings = (): LifeSettings => host.getConfig().life;

    // ---------- the dimmer: one black, click-through window per screen ----------

    const dimmers = new Map<number, BrowserWindow>();
    let dimLevel = 0;
    function applyDim(level: number): void {
        dimLevel = level;
        if (level <= 0) {
            for (const w of dimmers.values()) if (!w.isDestroyed()) w.close();
            dimmers.clear();
            snoozeBar(false);
            return;
        }
        const displays = screen.getAllDisplays();
        for (const [id, w] of dimmers) {
            if (!displays.some((d) => d.id === id) || w.isDestroyed()) {
                if (!w.isDestroyed()) w.close();
                dimmers.delete(id);
            }
        }
        for (const d of displays) {
            let w = dimmers.get(d.id);
            if (!w) {
                w = new BrowserWindow({
                    ...d.bounds,
                    frame: false,
                    show: false,
                    focusable: false,
                    skipTaskbar: true,
                    hasShadow: false,
                    resizable: false,
                    movable: false,
                    enableLargerThanScreen: true,
                    backgroundColor: "#000000",
                    webPreferences: { sandbox: true }
                });
                w.setIgnoreMouseEvents(true);
                w.setAlwaysOnTop(true, "floating");
                w.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
                void w.loadURL("data:text/html,<body style='background:#000'></body>");
                dimmers.set(d.id, w);
            }
            w.setBounds(d.bounds);
            w.setOpacity(level);
            if (!w.isVisible()) w.showInactive();
        }
        // she and the snooze bar stay above the dark
        host.getPet()?.moveTop();
        snoozeBar(true);
    }

    // ---------- the snooze bar: "再给我 15 分钟 / 今晚别管我" while the screen is dim ----------

    let bar: BrowserWindow | null = null;
    function snoozeBar(show: boolean): void {
        if (!show) {
            if (bar && !bar.isDestroyed()) bar.close();
            bar = null;
            return;
        }
        if (bar && !bar.isDestroyed()) {
            bar.moveTop();
            return;
        }
        const area = screen.getPrimaryDisplay().workArea;
        const width = 460;
        const height = 64;
        bar = new BrowserWindow({
            x: Math.round(area.x + (area.width - width) / 2),
            y: area.y + 16,
            width,
            height,
            frame: false,
            transparent: true,
            resizable: false,
            movable: true,
            minimizable: false,
            maximizable: false,
            fullscreenable: false,
            skipTaskbar: true,
            hasShadow: false,
            show: false,
            webPreferences: { preload: host.preload, contextIsolation: true, nodeIntegration: false, sandbox: false }
        });
        bar.setAlwaysOnTop(true, "floating");
        bar.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
        bar.once("ready-to-show", () => bar?.showInactive());
        bar.on("closed", () => (bar = null));
        host.loadPage(bar, "chat.html", "snooze");
    }

    // ---------- notifications ----------

    function notify(n: LifeNotice): void {
        for (const l of listeners) {
            try {
                l(n);
            } catch (err) {
                console.warn(`[权利] 通知监听出错：${(err as Error).message}`);
            }
        }
        if (n.level === "say" || !Notification.isSupported()) return;
        const canSnooze = n.action === "snooze" && engine.status(new Date()).snoozesLeft > 0;
        const note = new Notification({
            title: "弗洛洛",
            body: n.text,
            // macOS shows these buttons only for a signed app; clicking the notification opens the snooze bar either way
            actions: canSnooze ? [{ type: "button", text: "再给我 15 分钟" }] : []
        });
        note.on("action", () => engine.snooze(new Date()));
        note.on("click", () => {
            if (n.action === "rights") host.openRights();
            else if (n.action === "snooze" && dimLevel > 0) snoozeBar(true);
            else host.showPet();
        });
        note.show();
    }

    let screenOffTimer: NodeJS.Timeout | null = null;
    function screenOff(): void {
        if (process.platform !== "darwin" || screenOffTimer) return;
        screenOffTimer = setTimeout(() => {
            screenOffTimer = null;
            // the same as the display going to sleep: moving the mouse wakes it; nothing is locked or closed
            execFile("/usr/bin/pmset", ["displaysleepnow"], (err) => err && console.warn(`[权利] 关显示器失败：${err.message}`));
        }, SCREEN_OFF_DELAY_MS);
    }

    // ---------- the engine ----------

    const broadcast = (): void => {
        const st = engine.status(new Date());
        for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.webContents.send("life:status", st);
    };
    const engine: LifeEngine = new LifeEngine({
        statePath: join(host.userData, "life-state.json"),
        remindersPath: join(host.memoryDir, "提醒.json"),
        getSettings: settings,
        saveSettings: (s) => {
            host.getConfig().life = normalizeLife(s);
            host.saveConfig();
        },
        out: {
            speak: host.speak,
            notice: notify,
            dim: applyDim,
            screenOff,
            comeOver: host.comeOver,
            logEvent: host.logEvent,
            changed: broadcast
        },
        log: (m) => console.log(m)
    });

    let ticking = false;
    async function tick(): Promise<void> {
        if (ticking) return;
        ticking = true;
        try {
            const s = settings();
            const app = s.bedtime.quietApps.length ? await frontApp() : null;
            const meeting = !!app && s.bedtime.quietApps.some((q) => q.toLowerCase() === app.toLowerCase());
            engine.tick({ now: new Date(), idleSec: powerMonitor.getSystemIdleTime(), meeting, busy: host.busy() });
        } catch (err) {
            console.warn(`[权利] 出错：${(err as Error).stack ?? (err as Error).message}`);
        } finally {
            ticking = false;
        }
    }
    const timer = setInterval(() => void tick(), TICK_MS);
    const first = setTimeout(() => void tick(), 5_000);
    // after the Mac wakes, the night may have moved on
    const onResume = (): void => void tick();
    powerMonitor.on("resume", onResume);
    const onDisplays = (): void => {
        if (dimLevel > 0) applyDim(dimLevel);
    };
    screen.on("display-added", onDisplays);
    screen.on("display-removed", onDisplays);

    // ---------- IPC (the rights page and the snooze bar) ----------

    const status = (): LifeStatus => engine.status(new Date());
    ipcMain.handle("life:status", () => status());
    ipcMain.handle("life:set-settings", (_e, patch: Partial<LifeSettings> & { bedtime?: Partial<LifeSettings["bedtime"]> }) => {
        const cur = settings();
        const p = patch ?? {};
        host.getConfig().life = normalizeLife({ ...cur, ...p, bedtime: { ...cur.bedtime, ...(p.bedtime ?? {}) } });
        host.saveConfig();
        engine.settingsChanged();
        void tick();
        return status();
    });
    ipcMain.handle("life:snooze", () => {
        const ok = engine.snooze(new Date());
        return ok;
    });
    ipcMain.handle("life:skip-tonight", (_e, skip: boolean) => {
        engine.setSkipTonight(skip !== false, new Date());
        return status();
    });
    ipcMain.handle("life:focus", (_e, minutes: number) => {
        const m = Number(minutes);
        if (Number.isFinite(m) && m > 0) engine.startFocus(m, new Date());
        else engine.endFocus();
        return status();
    });
    ipcMain.handle("life:remove-reminder", (_e, id: string) => {
        engine.removeReminder(String(id ?? ""), new Date());
        return status();
    });
    ipcMain.handle("life:answer-proposal", (_e, accept: boolean) => {
        engine.answerProposal(accept === true);
        void tick();
        return status();
    });
    ipcMain.on("life:open-rights", () => host.openRights());

    return {
        context: () => engine.context(new Date()),
        onCommands: (commands) => engine.onCommands(commands, new Date()),
        onChatEvent: (e) => engine.onChatEvent(e),
        settings,
        focusing: () => engine.focusing(new Date()),
        onNotice: (l) => {
            listeners.add(l);
            return () => listeners.delete(l);
        },
        menuItems: () => {
            const now = new Date();
            const st = engine.status(now);
            const focusLeft = st.focusUntil ? Math.max(1, Math.round((Date.parse(st.focusUntil) - now.getTime()) / 60_000)) : 0;
            const items: MenuItemConstructorOptions[] = [
                {
                    label: st.focusUntil ? `专注中（还剩 ${focusLeft} 分钟）` : "专注陪伴",
                    submenu: st.focusUntil
                        ? [{ label: "结束专注", click: () => engine.endFocus() }]
                        : [25, 50, 90].map((m) => ({ label: `专注 ${m} 分钟`, click: () => engine.startFocus(m, new Date()) }))
                }
            ];
            if (st.settings.bedtime.enabled) {
                items.push({
                    label: `今晚别管我（${st.tonight?.replace(/^0(\d)/, "$1") ?? ""} 睡觉）`,
                    type: "checkbox",
                    checked: st.skipTonight,
                    click: (item) => engine.setSkipTonight(item.checked, new Date())
                });
            }
            items.push({ label: "她的权利…", click: () => host.openRights() });
            return items;
        },
        test: { dim: (level) => applyDim(level) },
        dispose: () => {
            clearInterval(timer);
            clearTimeout(first);
            if (screenOffTimer) clearTimeout(screenOffTimer);
            powerMonitor.off("resume", onResume);
            screen.off("display-added", onDisplays);
            screen.off("display-removed", onDisplays);
            applyDim(0);
        }
    };
}
