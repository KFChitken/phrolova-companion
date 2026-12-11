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

/** The small mark above her head: a blink when she takes a look, steady while 陪你看 is on, a note when she puts music
 *  on, a hand when she does something else on the Mac */
export type EyeMark = "flash" | "watch" | "note" | "act" | null;
const MARK_SIZE = { width: 30, height: 22 } as const;

const EYE_SVG = `<svg width="26" height="18" viewBox="0 0 26 18"><path d="M1.5 9C5 3.2 9 1.5 13 1.5S21 3.2 24.5 9C21 14.8 17 16.5 13 16.5S5 14.8 1.5 9Z" fill="#f4f1ff" stroke="#5b4a86" stroke-width="1.4"/><circle cx="13" cy="9" r="4.2" fill="#7a5cc9"/><circle cx="13" cy="9" r="1.9" fill="#1c1430"/><circle cx="14.6" cy="7.4" r="1" fill="#fff"/></svg>`;
const NOTE_SVG = `<svg width="26" height="18" viewBox="0 0 26 18"><path d="M11 3.2 19.5 1.5v10.3" fill="none" stroke="#5b4a86" stroke-width="3.2" stroke-linejoin="round"/><path d="M11 3.2 19.5 1.5v10.3M11 3.2v11" fill="none" stroke="#f4f1ff" stroke-width="1.6" stroke-linejoin="round"/><ellipse cx="8.6" cy="14.4" rx="3.1" ry="2.3" fill="#7a5cc9" stroke="#f4f1ff" stroke-width="1"/><ellipse cx="17.1" cy="12.2" rx="3.1" ry="2.3" fill="#7a5cc9" stroke="#f4f1ff" stroke-width="1"/></svg>`;
const HAND_SVG = `<svg width="26" height="18" viewBox="0 0 26 18"><path d="M9.5 16.5c-1.6-1.2-3.6-3.4-4.6-5-.6-1 .4-2 1.4-1.3l1.9 1.6V3.2c0-1.4 2-1.4 2 0v5.2-6.3c0-1.4 2-1.4 2 0v6.3-5.4c0-1.4 2-1.4 2 0v5.6-4c0-1.4 2-1.4 2 0v7.2c0 2.6-1.3 4.7-3 4.7Z" fill="#f4f1ff" stroke="#5b4a86" stroke-width="1.3" stroke-linejoin="round"/><circle cx="21.5" cy="4" r="1.3" fill="#7a5cc9"/><circle cx="23.2" cy="8.2" r=".9" fill="#7a5cc9"/></svg>`;

function markPage(kind: Exclude<EyeMark, null>): string {
    const anim =
        kind === "flash"
            ? "@keyframes blink{0%{transform:scaleY(.1);opacity:0}20%{transform:none;opacity:1}55%{transform:none}70%{transform:scaleY(.1)}85%{transform:none}100%{opacity:1}} svg{animation:blink 1.2s ease both}"
            : kind === "watch"
              ? "@keyframes breathe{0%,100%{opacity:.55}50%{opacity:.95}} svg{animation:breathe 3.2s ease-in-out infinite}"
              : "@keyframes pop{0%{transform:translateY(5px) scale(.6);opacity:0}25%{transform:none;opacity:1}80%{opacity:1}100%{transform:translateY(-3px);opacity:0}} svg{animation:pop 1.4s ease both}";
    const svg = kind === "note" ? NOTE_SVG : kind === "act" ? HAND_SVG : EYE_SVG;
    const title = kind === "note" ? "她在放歌" : kind === "act" ? "她在动手" : "她在看";
    const html = `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title><style>html,body{margin:0;background:transparent;overflow:hidden}svg{display:block;margin:2px auto;filter:drop-shadow(0 1px 2px rgba(0,0,0,.45))}${anim}</style></head><body>${svg}</body></html>`;
    return `data:text/html;charset=utf-8,${encodeURIComponent(html)}`;
}

export function setupBubble(host: BubbleHost): { dispose: () => void; mark: (m: EyeMark) => void } {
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
        // `|| 0`: never -0 (Electron refuses it)
        const mouth = { x: Math.round(bounds.x + a.x) || 0, y: Math.round(bounds.y + a.y) || 0 };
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

    // ---- the small eye above her head ----

    let markWin: BrowserWindow | null = null;
    let markKind: EyeMark = null;
    let markTimer: NodeJS.Timeout | null = null;
    let markBounds = "";

    function placeMark(): void {
        const pet = petVisible();
        if (!markWin || markWin.isDestroyed()) return;
        if (!pet) {
            if (markWin.isVisible()) markWin.hide();
            return;
        }
        const bounds = pet.getBounds();
        const a = anchor ?? fallbackAnchor(bounds);
        const area = screen.getDisplayNearestPoint({ x: Math.round(bounds.x + a.x) || 0, y: Math.round(bounds.y + a.y) || 0 }).workArea;
        const x = Math.round(Math.min(Math.max(bounds.x + a.x + a.r * 0.45 - MARK_SIZE.width / 2, area.x), area.x + area.width - MARK_SIZE.width)) || 0;
        const y = Math.round(Math.max(bounds.y + a.y - a.r * 1.9 - MARK_SIZE.height, area.y)) || 0;
        const key = `${x},${y}`;
        if (key !== markBounds) {
            markBounds = key;
            markWin.setBounds({ x, y, ...MARK_SIZE });
        }
        if (!markWin.isVisible()) {
            markWin.showInactive();
            markWin.setAlwaysOnTop(true, "floating", 2);
        }
    }

    function mark(m: EyeMark): void {
        if (m === markKind) return;
        markKind = m;
        if (markTimer) clearInterval(markTimer);
        markTimer = null;
        if (!m) {
            if (markWin && !markWin.isDestroyed()) markWin.destroy();
            markWin = null;
            markBounds = "";
            return;
        }
        if (!markWin || markWin.isDestroyed()) {
            markWin = new BrowserWindow({
                ...MARK_SIZE,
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
                title: "她在看",
                backgroundColor: "#00000000",
                webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, javascript: false }
            });
            markWin.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
            markWin.setIgnoreMouseEvents(true);
            markWin.on("closed", () => {
                markWin = null;
                markBounds = "";
            });
        }
        void markWin.loadURL(markPage(m));
        placeMark();
        markTimer = setInterval(placeMark, 100);
    }

    return {
        mark,
        dispose(): void {
            stopFollowing();
            if (hideTimer) clearTimeout(hideTimer);
            if (win && !win.isDestroyed()) win.destroy();
            win = null;
            if (markTimer) clearInterval(markTimer);
            if (markWin && !markWin.isDestroyed()) markWin.destroy();
            markWin = null;
        }
    };
}
