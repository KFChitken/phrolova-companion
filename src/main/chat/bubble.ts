// The speech bubble: a small transparent window that floats beside her head, outside the pet window, so it
// never covers her face. The pet sends what to show and where her mouth is; this keeps the window next to her
// (also while she is carried, falls or turns) and on the screen.
import { BrowserWindow, ipcMain, screen } from "electron";

import { BUBBLE_WINDOW, fallbackAnchor, placeBubble, type Size } from "../../shared/bubble";
import type { BubbleSide, BubbleState, HeadAnchor } from "../../shared/chat";

export interface BubbleHost {
    getPet: () => BrowserWindow | null;
    isHidden: () => boolean;
    preload: string;
    loadPage: (win: BrowserWindow, page: string, hash: string) => void;
}

/** How long the bubble page's fade-out takes before the window is hidden */
const FADE_MS = 300;
/** While shown, how often to check whether the pet window moved (backs up its "move" events) */
const FOLLOW_MS = 33;

const finite = (n: unknown, fallback: number): number => (typeof n === "number" && Number.isFinite(n) ? n : fallback);

export function setupBubble(host: BubbleHost): { dispose: () => void } {
    let win: BrowserWindow | null = null;
    let loaded = false;
    let state: BubbleState = { text: "", show: false, thinking: false, faded: false };
    let anchor: HeadAnchor | null = null;
    let box: Size = { width: 120, height: 40 };
    let side: BubbleSide | null = null;
    let hideTimer: NodeJS.Timeout | null = null;
    let followTimer: NodeJS.Timeout | null = null;
    let lastBounds = "";
    const watched = new WeakSet<BrowserWindow>();

    function ensureWindow(): BrowserWindow {
        if (win && !win.isDestroyed()) return win;
        loaded = false;
        side = null;
        lastBounds = "";
        win = new BrowserWindow({
            ...BUBBLE_WINDOW,
            show: false,
            transparent: true,
            frame: false,
            resizable: false,
            movable: false,
            focusable: false,
            hasShadow: false,
            skipTaskbar: true,
            fullscreenable: false,
            alwaysOnTop: true,
            backgroundColor: "#00000000",
            webPreferences: {
                preload: host.preload,
                contextIsolation: true,
                nodeIntegration: false,
                sandbox: false,
                backgroundThrottling: false
            }
        });
        // just above the pet (same level, one step up), never takes the mouse
        win.setAlwaysOnTop(true, "floating", 1);
        win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
        win.setIgnoreMouseEvents(true);
        win.webContents.on("did-finish-load", () => {
            loaded = true;
            send();
        });
        win.on("closed", () => {
            win = null;
            stopFollowing();
        });
        host.loadPage(win, "bubble.html", "");
        return win;
    }

    /** Pet events that move or hide the bubble with her */
    function watchPet(pet: BrowserWindow): void {
        if (watched.has(pet)) return;
        watched.add(pet);
        pet.on("move", () => place());
        pet.on("hide", () => apply());
        pet.on("show", () => apply());
        // goes with her, so closing the last window still quits the app; a new pet window makes a new one
        pet.on("closed", () => {
            anchor = null;
            state = { ...state, show: false };
            stopFollowing();
            if (hideTimer) clearTimeout(hideTimer);
            hideTimer = null;
            if (win && !win.isDestroyed()) win.destroy();
            win = null;
        });
    }

    function petVisible(): BrowserWindow | null {
        const pet = host.getPet();
        if (!pet || pet.isDestroyed() || !pet.isVisible() || host.isHidden()) return null;
        return pet;
    }

    function send(): void {
        if (win && !win.isDestroyed() && loaded) win.webContents.send("bubble:state", { ...state, side: side ?? "right" });
    }

    function place(): void {
        const pet = petVisible();
        if (!pet || !win || win.isDestroyed() || !state.show) return;
        const bounds = pet.getBounds();
        const a = anchor ?? fallbackAnchor(bounds);
        const mouth = { x: Math.round(bounds.x + a.x), y: Math.round(bounds.y + a.y) };
        const area = screen.getDisplayNearestPoint(mouth).workArea;
        const p = placeBubble({ pet: bounds, anchor: a, area, box, side });
        if (p.side !== side) {
            side = p.side;
            send();
        }
        const key = `${p.x},${p.y}`;
        if (key !== lastBounds) {
            lastBounds = key;
            win.setBounds({ x: p.x, y: p.y, ...BUBBLE_WINDOW });
        }
    }

    function startFollowing(): void {
        if (followTimer) return;
        followTimer = setInterval(place, FOLLOW_MS);
    }
    function stopFollowing(): void {
        if (followTimer) clearInterval(followTimer);
        followTimer = null;
    }

    /** Show, update or hide the window for the current state */
    function apply(): void {
        const pet = petVisible();
        if (state.show && pet) {
            const w = ensureWindow();
            if (hideTimer) clearTimeout(hideTimer);
            hideTimer = null;
            place();
            send();
            if (!w.isVisible()) {
                w.showInactive();
                w.setAlwaysOnTop(true, "floating", 1);
            }
            startFollowing();
            return;
        }
        send();
        stopFollowing();
        if (win && !win.isDestroyed() && win.isVisible() && !hideTimer) {
            // the page fades out first (unless the pet itself is gone)
            hideTimer = setTimeout(
                () => {
                    hideTimer = null;
                    if (!state.show || !petVisible()) win?.hide();
                },
                pet ? FADE_MS : 0
            );
        }
    }

    const fromPet = (e: Electron.IpcMainEvent): BrowserWindow | null => {
        const pet = host.getPet();
        return pet && !pet.isDestroyed() && e.sender === pet.webContents ? pet : null;
    };

    ipcMain.on("bubble:state", (e, s: Partial<BubbleState>) => {
        const pet = fromPet(e);
        if (!pet) return;
        watchPet(pet);
        state = {
            text: String(s?.text ?? "").slice(0, 2000),
            show: !!s?.show,
            thinking: !!s?.thinking,
            faded: !!s?.faded
        };
        // made early (hidden), so it is ready the first time she speaks
        ensureWindow();
        apply();
    });
    ipcMain.on("bubble:anchor", (e, a: Partial<HeadAnchor> | null) => {
        if (!fromPet(e)) return;
        anchor = a ? { x: finite(a.x, 0), y: finite(a.y, 0), r: Math.max(0, finite(a.r, 0)) } : null;
        place();
    });
    ipcMain.on("bubble:box", (e, b: Partial<Size>) => {
        if (!win || win.isDestroyed() || e.sender !== win.webContents) return;
        box = { width: finite(b?.width, box.width), height: finite(b?.height, box.height) };
        place();
    });

    return {
        dispose(): void {
            stopFollowing();
            if (hideTimer) clearTimeout(hideTimer);
            if (win && !win.isDestroyed()) win.destroy();
            win = null;
        }
    };
}
