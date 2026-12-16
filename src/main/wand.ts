// Her lycoris wand (「她的台子」→「法杖」, shared/wand.ts), the main process's side of her prop kit: finding the kit on
// this computer (弗洛洛套件_by_黑夜鸭_…, downloaded from 模之屋: in Downloads, Documents or on the Desktop, else the
// folder you pick when you choose 法杖), letting her page read the three files of it that it needs and nothing else,
// and telling her page where they are. Nothing of the kit is copied anywhere: her page reads it again whenever it
// starts. When she calls the wand up and sits on it: main/platform.ts (when), main/index.ts (where she is),
// main/ledge.ts (sitting).
import { existsSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join, resolve } from "node:path";

import { type BrowserWindow, dialog, ipcMain } from "electron";

import { type AppConfig, wrapDegrees } from "../shared/config";
import { KIT_FILES, KIT_PREFIX } from "../shared/wand";

export interface WandHost {
    getConfig: () => AppConfig;
    saveConfig: () => void;
    getPet: () => BrowserWindow | null;
    /** The folders the kit is looked for in (default: Downloads, Documents, Desktop) */
    searchIn?: () => string[];
}

export interface WandFeature {
    /** The kit's folder, once found (null: not yet, or not on this computer) */
    kit: () => string | null;
    /** Her page has read the wand from it */
    readonly loaded: boolean;
    /** How far round you turned her on it (degrees): she sits on it that way the next time too */
    turn: () => number;
    /** The kit's files her page may read (the app's local file protocol lets it read these and nothing else of the kit) */
    roots: () => string[];
    /**
     * The kit is found: as saved, or looked for in the usual folders, or (`ask`) in the folder you pick. true when it
     * is there; her page is told where (when the wand is her platform)
     */
    find: (ask: boolean) => Promise<boolean>;
    dispose: () => void;
    test: {
        state: () => { kit: string | null; loaded: boolean; offered: boolean };
    };
}

/** All three files are in it */
export function isKit(dir: string): boolean {
    try {
        return Object.values(KIT_FILES).every((rel) => statSync(join(dir, rel)).isFile());
    } catch {
        return false;
    }
}

/** A kit in this folder: itself, or a folder in it named like the kit (one more level down too: unzipped into a folder of its own) */
export function kitIn(dir: string): string | null {
    if (isKit(dir)) return resolve(dir);
    let names: string[];
    try {
        names = readdirSync(dir);
    } catch {
        return null;
    }
    for (const name of names.filter((n) => n.startsWith(KIT_PREFIX)).sort()) {
        const inner = join(dir, name);
        if (isKit(inner)) return resolve(inner);
        try {
            for (const deeper of readdirSync(inner).filter((n) => n.startsWith(KIT_PREFIX))) if (isKit(join(inner, deeper))) return resolve(inner, deeper);
        } catch {
            // not a folder
        }
    }
    return null;
}

export function setupWand(host: WandHost): WandFeature {
    const log = (m: string): void => console.log(`[法杖] ${m}`);
    const settings = (): AppConfig["platform"] => host.getConfig().platform;
    let loaded = false;
    /** Her page was told where the kit is since it last started */
    let offered = false;

    const kit = (): string | null => {
        const k = settings().kit;
        return k && isKit(k) ? k : null;
    };
    /** Her page reads the wand from the kit (once since it started) */
    const offer = (): void => {
        const k = kit();
        const pet = host.getPet();
        if (!k || offered || !pet || pet.isDestroyed()) return;
        offered = true;
        pet.webContents.send("wand:kit", k);
    };

    const search = (): string | null => {
        const home = homedir();
        const places = host.searchIn?.() ?? [join(home, "Downloads"), join(home, "Documents"), join(home, "Desktop")];
        for (const place of places) {
            if (!existsSync(place)) continue;
            const found = kitIn(place);
            if (found) return found;
        }
        return null;
    };

    const find = async (ask: boolean): Promise<boolean> => {
        let k = kit();
        if (!k) {
            k = search();
            if (k) log(`找到了弗洛洛套件：${basename(k)}`);
        }
        if (!k && ask) {
            const pet = host.getPet();
            const options: Electron.OpenDialogOptions = {
                title: "找一下弗洛洛套件",
                message: "法杖要从「弗洛洛套件」里读（模之屋下载的那个文件夹，名字以「弗洛洛套件」开头）。选那个文件夹：",
                buttonLabel: "就是这个",
                properties: ["openDirectory"]
            };
            const r = pet && !pet.isDestroyed() ? await dialog.showOpenDialog(pet, options) : await dialog.showOpenDialog(options);
            const picked = r.canceled ? null : (r.filePaths[0] ?? null);
            k = picked ? kitIn(picked) : null;
            if (picked && !k) log(`选的文件夹里没有法杖（${KIT_FILES.wand}）`);
        }
        if (!k) return false;
        if (settings().kit !== k) {
            settings().kit = k;
            host.saveConfig();
        }
        offer();
        return true;
    };

    // her page started (again): it reads the wand again, when the wand is her platform (it is not read for nothing).
    // It says it started by telling which poses it can do
    const onInfo = (): void => {
        loaded = false;
        offered = false;
        if (settings().look === "wand") void find(false);
    };
    const onLoaded = (e: Electron.IpcMainEvent, ok: unknown): void => {
        // (only her own page says so)
        const pet = host.getPet();
        if (!pet || pet.isDestroyed() || e.sender !== pet.webContents) return;
        loaded = ok === true;
        log(loaded ? "她的页面读好了法杖" : "她的页面读不了套件里的法杖（文件坏了？）");
    };
    // you turned her round on it and let her be there (only her own page says so)
    const onTurned = (e: Electron.IpcMainEvent, degrees: unknown): void => {
        const pet = host.getPet();
        if (!pet || pet.isDestroyed() || e.sender !== pet.webContents) return;
        if (typeof degrees !== "number" || !Number.isFinite(degrees)) return;
        const turn = Math.round(wrapDegrees(degrees));
        if (settings().wandTurn === turn) return;
        settings().wandTurn = turn;
        host.saveConfig();
        log(`在法杖上转到了 ${turn}°`);
    };
    ipcMain.on("ledge:info", onInfo);
    ipcMain.on("wand:loaded", onLoaded);
    ipcMain.on("wand:turned", onTurned);

    return {
        kit,
        get loaded(): boolean {
            return loaded;
        },
        turn: () => settings().wandTurn,
        roots: () => {
            const k = kit();
            return k ? Object.values(KIT_FILES).map((rel) => resolve(k, rel)) : [];
        },
        find,
        dispose: () => {
            ipcMain.removeListener("ledge:info", onInfo);
            ipcMain.removeListener("wand:loaded", onLoaded);
            ipcMain.removeListener("wand:turned", onTurned);
        },
        test: {
            state: () => ({ kit: kit(), loaded, offered })
        }
    };
}
