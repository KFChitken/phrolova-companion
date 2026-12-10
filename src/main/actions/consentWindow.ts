// The small card beside her for level 3 (src/renderer/consent.html): her request with 允许 / 不要 and a countdown
// (no answer is no), then, while she works, what she is doing with a 停手 button. It floats just above her, never
// takes the keyboard from the app you are in, and moves with her.
import { BrowserWindow, ipcMain, type IpcMainEvent, screen } from "electron";

import type { ConsentState } from "../../shared/actions";
import type { TaskProgress } from "./computer";

export interface ConsentHost {
    getPet: () => BrowserWindow | null;
    preload: string;
    loadPage: (win: BrowserWindow, page: string, hash: string) => void;
    /** The stop hotkey, shown on the card */
    hotkey: () => string;
    /** The 停手 button */
    onStop: () => void;
}

export interface Consent {
    /** Asks; true only for 允许 (不要, no answer in `seconds`, or cancel() are all no) */
    /** `own`: something she wants for herself (「借电脑」), said so on the card */
    ask: (task: string, own?: boolean, seconds?: number) => Promise<boolean>;
    /** Takes the question away: the answer is no */
    cancel: () => void;
    /** While she works: what she is doing; null puts the card away */
    working: (p: TaskProgress | null) => void;
    /** The card's state now (tests) */
    state: () => ConsentState | null;
    dispose: () => void;
}

/** How long she waits for an answer */
export const ASK_SECONDS = 120;
const WIDTH = 340;
/** Until the page says how tall the card is */
const START_HEIGHT = 150;

export function setupConsent(host: ConsentHost): Consent {
    let win: BrowserWindow | null = null;
    let loaded = false;
    let height = START_HEIGHT;
    let state: ConsentState | null = null;
    let pending: { resolve: (yes: boolean) => void; timer: NodeJS.Timeout } | null = null;
    const watched = new WeakSet<BrowserWindow>();

    function ensure(): BrowserWindow {
        if (win && !win.isDestroyed()) return win;
        loaded = false;
        win = new BrowserWindow({
            width: WIDTH,
            height,
            show: false,
            transparent: true,
            frame: false,
            resizable: false,
            movable: false,
            minimizable: false,
            maximizable: false,
            fullscreenable: false,
            hasShadow: false,
            skipTaskbar: true,
            alwaysOnTop: true,
            backgroundColor: "#00000000",
            // the first click on 允许 / 停手 counts, without bringing her app to the front first
            acceptFirstMouse: true,
            // macOS: a non-activating panel, like her own window: clicking it leaves the keyboard where it was
            ...(process.platform === "darwin" ? { type: "panel" } : {}),
            webPreferences: { preload: host.preload, contextIsolation: true, nodeIntegration: false, sandbox: false, backgroundThrottling: false }
        });
        // above her and her speech bubble
        win.setAlwaysOnTop(true, "floating", 2);
        win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
        win.webContents.on("did-finish-load", () => {
            loaded = true;
            send();
        });
        win.on("closed", () => {
            win = null;
            // closed some other way while asking: that is a no
            settle(false);
        });
        host.loadPage(win, "consent.html", "");
        return win;
    }

    function send(): void {
        if (win && !win.isDestroyed() && loaded && state) win.webContents.send("consent:state", state);
    }

    /** Just above her window (it is taller than she is, so a little into it), on the screen she is on */
    function place(): void {
        if (!win || win.isDestroyed()) return;
        const pet = host.getPet();
        const b = pet && !pet.isDestroyed() ? pet.getBounds() : null;
        const area = b ? screen.getDisplayMatching(b).workArea : screen.getPrimaryDisplay().workArea;
        let x = b ? Math.round(b.x + (b.width - WIDTH) / 2) : area.x + area.width - WIDTH - 16;
        let y = b ? Math.round(b.y + Math.min(80, b.height * 0.15) - height) : area.y + 16;
        x = Math.max(area.x, Math.min(x, area.x + area.width - WIDTH));
        y = Math.max(area.y, Math.min(y, area.y + area.height - height));
        win.setBounds({ x, y, width: WIDTH, height });
        if (pet && !pet.isDestroyed() && !watched.has(pet)) {
            watched.add(pet);
            pet.on("move", () => state && place());
        }
    }

    function show(s: ConsentState): void {
        state = s;
        const w = ensure();
        place();
        send();
        if (!w.isVisible()) w.showInactive();
    }

    function hide(): void {
        state = null;
        if (win && !win.isDestroyed()) win.hide();
    }

    function settle(yes: boolean): void {
        if (!pending) return;
        const p = pending;
        pending = null;
        clearTimeout(p.timer);
        if (state?.mode === "ask") hide();
        p.resolve(yes);
    }

    const fromCard = (e: IpcMainEvent): boolean => !!win && !win.isDestroyed() && e.sender === win.webContents;
    const onAnswer = (e: IpcMainEvent, yes: unknown): void => {
        if (fromCard(e)) settle(yes === true);
    };
    const onStop = (e: IpcMainEvent): void => {
        if (fromCard(e) && state?.mode === "work") host.onStop();
    };
    const onSize = (e: IpcMainEvent, h: unknown): void => {
        if (!fromCard(e) || typeof h !== "number" || !Number.isFinite(h)) return;
        const next = Math.max(60, Math.min(260, Math.ceil(h)));
        if (next === height) return;
        height = next;
        if (state) place();
    };
    ipcMain.on("consent:answer", onAnswer);
    ipcMain.on("consent:stop", onStop);
    ipcMain.on("consent:size", onSize);

    return {
        ask: (task, own = false, seconds = ASK_SECONDS) => {
            settle(false);
            return new Promise<boolean>((resolve) => {
                pending = { resolve, timer: setTimeout(() => settle(false), seconds * 1000) };
                show({ mode: "ask", task, seconds, hotkey: host.hotkey(), ...(own ? { own: true } : {}) });
            });
        },
        cancel: () => settle(false),
        working: (p) => {
            if (!p) {
                if (state?.mode === "work") hide();
                return;
            }
            show({ mode: "work", task: p.task, step: p.step, maxSteps: p.maxSteps, usd: p.usd, last: p.last, hotkey: host.hotkey(), ...(p.own ? { own: true } : {}) });
        },
        state: () => state,
        dispose: () => {
            settle(false);
            ipcMain.off("consent:answer", onAnswer);
            ipcMain.off("consent:stop", onStop);
            ipcMain.off("consent:size", onSize);
            if (win && !win.isDestroyed()) win.destroy();
            win = null;
        }
    };
}
