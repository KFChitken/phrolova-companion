// The 「管理模型」 window: every model in the wardrobe (the pet and the workshop share it), sorted by game and
// character, to delete several at once or put one under the right game / character by hand.
import { BrowserWindow, ipcMain, nativeTheme, shell } from "electron";

import type { ModelsWindowState } from "../shared/wardrobe";

export interface ModelsWindowDeps {
    state: () => ModelsWindowState;
    /** Asks first (a dialog over `win`), then removes them; false when cancelled */
    remove: (paths: string[], win: BrowserWindow) => Promise<boolean>;
    /** Put models under a game / character by hand; null = back to working it out from their names */
    setGroup: (paths: string[], group: { game: string; character: string | null } | null) => void;
    /** 「添加模型…」 / 「添加文件夹…」: into the wardrobe, without changing what she wears */
    addFiles: (win: BrowserWindow) => Promise<void>;
    addFolder: (win: BrowserWindow) => Promise<void>;
    preload: string;
    loadPage: (win: BrowserWindow, page: string, hash: string) => void;
}

export interface ModelsWindow {
    /** Opens (or brings back) the window, beside `near` when it is new */
    open: (near?: BrowserWindow | null) => void;
    /** The wardrobe changed: the list is read again */
    refresh: () => void;
    window: () => BrowserWindow | null;
}

export function setupModelsWindow(deps: ModelsWindowDeps): ModelsWindow {
    let win: BrowserWindow | null = null;
    const known = (paths: unknown): string[] => {
        if (!Array.isArray(paths)) return [];
        const have = new Set(deps.state().items.map((m) => m.path));
        return [...new Set(paths.filter((p): p is string => typeof p === "string" && have.has(p)))];
    };

    ipcMain.handle("models:get", () => deps.state());
    ipcMain.handle("models:remove", async (e, paths: unknown) => {
        const list = known(paths);
        const from = BrowserWindow.fromWebContents(e.sender);
        if (!list.length || !from) return false;
        return deps.remove(list, from);
    });
    ipcMain.on("models:set-group", (_e, paths: unknown, group: unknown) => {
        const list = known(paths);
        if (!list.length) return;
        if (group === null) {
            deps.setGroup(list, null);
            return;
        }
        const g = group as { game?: unknown; character?: unknown } | undefined;
        const game = typeof g?.game === "string" ? g.game.trim().slice(0, 40) : "";
        const character = typeof g?.character === "string" ? g.character.trim().slice(0, 40) : "";
        if (game) deps.setGroup(list, { game, character: character || null });
    });
    ipcMain.on("models:reveal", (_e, path: unknown) => {
        const [p] = known([path]);
        if (p) shell.showItemInFolder(p);
    });
    ipcMain.handle("models:add-files", async (e) => {
        const from = BrowserWindow.fromWebContents(e.sender);
        if (from) await deps.addFiles(from);
    });
    ipcMain.handle("models:add-folder", async (e) => {
        const from = BrowserWindow.fromWebContents(e.sender);
        if (from) await deps.addFolder(from);
    });

    function open(near?: BrowserWindow | null): void {
        if (win) {
            if (win.isMinimized()) win.restore();
            win.show();
            win.focus();
            return;
        }
        const width = 520;
        const height = 680;
        let pos: { x: number; y: number } | undefined;
        if (near && !near.isDestroyed()) {
            const b = near.getBounds();
            pos = { x: Math.round(b.x + (b.width - width) / 2), y: Math.round(b.y + Math.max(0, (b.height - height) / 2)) };
        }
        win = new BrowserWindow({
            width,
            height,
            ...pos,
            minWidth: 420,
            minHeight: 420,
            title: "管理模型 · 弗洛洛",
            show: false,
            fullscreenable: false,
            backgroundColor: nativeTheme.shouldUseDarkColors ? "#1d1e23" : "#f3f3f5",
            autoHideMenuBar: true,
            webPreferences: {
                preload: deps.preload,
                contextIsolation: true,
                nodeIntegration: false,
                sandbox: false
            }
        });
        const w = win;
        w.once("ready-to-show", () => w.show());
        w.on("closed", () => {
            win = null;
        });
        if (process.env["PHROLOVA_DEBUG"]) {
            w.webContents.on("console-message", (e) => console.log(`[models:${e.level}] ${e.message}`));
        }
        deps.loadPage(w, "models.html", "");
    }

    return {
        open,
        refresh: () => win?.webContents.send("models:refresh"),
        window: () => win
    };
}
