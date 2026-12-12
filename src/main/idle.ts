// What she does on her own on the desktop: the motions in her idle folder (~/Documents/弗洛洛工坊/动作/待机动作/ with
// 站着 / 小动作 / 跳舞 inside, so the workshop lists them too), the 「待机」 menu, and what the pet needs to decide when (how long you have been away
// from the keyboard, whether a meeting app is in front or it is focus time). The choosing itself happens in the pet
// window (shared/idle.ts IdlePlanner, renderer/src/idle.ts).
import { type BrowserWindow, dialog, ipcMain, type MenuItemConstructorOptions, powerMonitor, shell } from "electron";
import { existsSync, type FSWatcher, mkdirSync, readdirSync, statSync, watch } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";

import type { AppConfig } from "../shared/config";
import type { Doing } from "../shared/doings";
import { isModelExtent, type ModelExtent } from "../shared/fit";
import { CLIPS } from "../shared/home";
import {
    CONDUCT,
    type IdleClip,
    idleClipsFrom,
    type IdleRoom,
    IDLE_FOLDERS,
    IDLE_LOOKS,
    IDLE_MUSIC,
    IDLE_PACES,
    type IdleSettings,
    type IdleState,
    IDLE_FOLDER_NAME,
    MUSIC_EXTENSIONS,
    normalizeIdle
} from "../shared/idle";
import { walkFiles } from "../shared/walk";
import { LIBRARY_FOLDERS } from "../shared/workshop";

export interface IdleHost {
    getConfig: () => AppConfig;
    saveConfig: () => void;
    getPet: () => BrowserWindow | null;
    /** A meeting app is in front, or it is focus time: no conducting or dancing on her own */
    quiet: () => boolean;
    /** The workshop's library folder (the idle folder is inside it by default) */
    workshopDir: () => string;
    /** The pet asked for more room while she dances (or gave it back): size the window again */
    refit: () => void;
    /** The single standing motion changed (the older menu item): load her again */
    reloadPet: () => void;
    /** Where her feet are on the screen (px) and the work area of that screen; null without a pet window */
    feet: () => { x: number; y: number; workArea: { x: number; y: number; width: number; height: number } } | null;
    /** She danced or conducted: into her little book of what she did (shared/doings.ts) */
    noteDoing?: (d: Omit<Doing, "t">) => void;
}

export interface IdleFeature {
    /** Items for the right-click menu */
    menuItems: () => MenuItemConstructorOptions[];
    /** Extra room she needs while dancing (null = none), joined with her own size */
    extent: () => ModelExtent | null;
    /** Folders the pet may read files from */
    roots: () => string[];
    /** What the tuning panel says about her standing motion */
    standingNote: () => string | null;
    /** Her usual walking motion file (the idle folder's 走路, else the home's 走路.vmd); null: none */
    walk: () => string | null;
    dispose: () => void;
    test: {
        state: () => IdleState;
        /** As if a menu item asked for it */
        ask: (what: string) => void;
        /** Pretend how long you have been away / whether it is quiet (null = the real values) */
        /** Tests: pretend you have been away this long, are in a meeting, or that it is this hour of the day */
        setEnv: (env: { idleSec?: number; quiet?: boolean; hour?: number } | null) => void;
        rescan: () => void;
    };
}

/** How often the pet hears how long you have been away */
const ENV_MS = 5_000;
/** Don't read more than this many entries (a folder pointed at the wrong place) */
const MAX_ENTRIES = 3000;
const MAX_DEPTH = 4;

/** Paths of the motion and music files in a folder, relative, with "/" between parts */
export function listIdleFiles(folder: string): string[] {
    const out: string[] = [];
    let seen = 0;
    const walk = (dir: string, rel: string, depth: number): void => {
        if (depth > MAX_DEPTH || seen > MAX_ENTRIES) return;
        let names: string[];
        try {
            names = readdirSync(dir);
        } catch {
            return;
        }
        for (const name of names.sort()) {
            if (++seen > MAX_ENTRIES) return;
            if (name.startsWith(".")) continue;
            const path = join(dir, name);
            const r = rel ? `${rel}/${name}` : name;
            let isDir = false;
            try {
                isDir = statSync(path).isDirectory();
            } catch {
                continue;
            }
            if (isDir) walk(path, r, depth + 1);
            else if (/\.vmd$/i.test(name) || MUSIC_EXTENSIONS.some((e) => name.toLowerCase().endsWith(e))) out.push(r);
        }
    };
    walk(folder, "", 0);
    return out;
}

export function setupIdle(host: IdleHost): IdleFeature {
    const settings = (): IdleSettings => host.getConfig().idle;
    const folder = (): string => settings().folder ?? process.env["PHROLOVA_IDLE_DIR"] ?? join(host.workshopDir(), LIBRARY_FOLDERS.motion, IDLE_FOLDER_NAME);

    let clips: IdleClip[] = [];
    const scan = (): IdleClip[] => {
        const dir = folder();
        const found = existsSync(dir) ? idleClipsFrom(listIdleFiles(dir), (rel) => join(dir, ...rel.split("/"))) : [];
        // the single standing motion picked from the menu (the older way) stands with the others
        const single = host.getConfig().idleMotion;
        if (single && !found.some((c) => resolve(c.path ?? "") === resolve(single)))
            found.unshift({ id: `single:${single}`, name: basename(single).replace(/\.vmd$/i, ""), kind: "stand", path: single, music: null, night: false, loop: true });
        return found;
    };
    /** Her walking step: one in the idle folder's 走路, else the home's 走路.vmd (the same walk she uses there) */
    const walkPath = (): string | null => {
        // the usual walk (named 走路, or the first that is none of her other walks); with only other walks, the first
        const mine = clips.filter((c) => c.kind === "walk" && c.path).map((c) => ({ name: c.name, path: c.path! }));
        const own = walkFiles(mine).default ?? mine[0]?.path;
        if (own) return own;
        const dir = host.getConfig().home.motionFolder;
        if (!dir) return null;
        for (const name of CLIPS.walk) {
            const path = join(dir, name);
            if (existsSync(path)) return path;
        }
        return null;
    };
    const walks = (): IdleState["walks"] => {
        const own = walkFiles(clips.filter((c) => c.kind === "walk" && c.path).map((c) => ({ name: c.name, path: c.path! })));
        delete own.default;
        return own;
    };
    const state = (): IdleState => ({ settings: settings(), clips, folder: folder(), walk: walkPath(), walks: walks() });
    const send = (channel: string, ...args: unknown[]): void => {
        const pet = host.getPet();
        if (pet && !pet.isDestroyed()) pet.webContents.send(channel, ...args);
    };
    const rescan = (): void => {
        const next = scan();
        if (JSON.stringify(next) === JSON.stringify(clips)) return;
        clips = next;
        console.log(`[待机] ${folder()}：站着 ${count("stand")} · 小动作 ${count("gesture")} · 跳舞 ${count("big")} · 走路 ${walkPath() ?? "（程序自带）"}`);
        send("idle:state", state());
    };
    const count = (kind: IdleClip["kind"]): number => clips.filter((c) => c.kind === kind).length;
    clips = scan();

    // new files dropped into the folder show up without restarting
    let watcher: FSWatcher | null = null;
    let watchTimer: NodeJS.Timeout | null = null;
    const watchFolder = (): void => {
        watcher?.close();
        watcher = null;
        const dir = folder();
        if (!existsSync(dir)) return;
        try {
            watcher = watch(dir, { recursive: true }, () => {
                if (watchTimer) clearTimeout(watchTimer);
                watchTimer = setTimeout(rescan, 800);
            });
            watcher.on("error", () => undefined);
        } catch {
            watcher = null; // no recursive watching here: the menu still rescans when it opens
        }
    };
    watchFolder();

    const change = (patch: Partial<IdleSettings>): void => {
        const config = host.getConfig();
        const folderBefore = folder();
        config.idle = normalizeIdle({ ...config.idle, ...patch });
        host.saveConfig();
        if (folder() !== folderBefore) {
            clips = scan();
            watchFolder();
        }
        send("idle:state", state());
    };

    ipcMain.handle("idle:get", () => {
        rescan();
        return state();
    });
    // a dance or her conducting has started (on her own, or from the menu)
    ipcMain.on("idle:did", (e, id: unknown, name: unknown) => {
        const pet = host.getPet();
        if (!pet || pet.isDestroyed() || e.sender !== pet.webContents || typeof id !== "string" || typeof name !== "string") return;
        host.noteDoing?.({ text: id === CONDUCT.id ? "抬手指挥了一段" : `跳了一段舞${name ? `「${name.slice(0, 40)}」` : ""}`, group: "在桌面上" });
    });
    let danceExtent: ModelExtent | null = null;
    ipcMain.on("idle:extent", (_e, raw: unknown) => {
        const next = raw === null ? null : isModelExtent(raw) ? raw : danceExtent;
        if (JSON.stringify(next) === JSON.stringify(danceExtent)) return;
        danceExtent = next;
        host.refit();
    });

    // the room around her on the screen, for a dance's stage
    ipcMain.handle("idle:room", (): IdleRoom | null => {
        const f = host.feet();
        if (!f) return null;
        const a = f.workArea;
        return { left: Math.max(0, f.x - a.x), right: Math.max(0, a.x + a.width - f.x), up: Math.max(0, f.y - a.y), width: a.width, height: a.height };
    });

    // how long you have been away from the keyboard and mouse, and whether to keep quiet
    let fakeEnv: { idleSec?: number; quiet?: boolean; hour?: number } | null = null;
    const env = (): void => {
        send("idle:env", {
            idleSec: fakeEnv?.idleSec ?? powerMonitor.getSystemIdleTime(),
            quiet: fakeEnv?.quiet ?? host.quiet(),
            ...(fakeEnv?.hour !== undefined ? { hour: fakeEnv.hour } : {})
        });
    };
    const envTimer = setInterval(env, ENV_MS);

    const ask = (what: string): void => send("idle:do", what);

    const openFolder = (): void => {
        const dir = folder();
        try {
            mkdirSync(dir, { recursive: true });
            // the three folders, so it is clear where each kind of motion goes
            for (const names of Object.values(IDLE_FOLDERS)) {
                if (!names.some((n) => existsSync(join(dir, n)))) mkdirSync(join(dir, names[0]!), { recursive: true });
            }
        } catch (err) {
            console.warn(`[待机] 建不了文件夹 ${dir}：${(err as Error).message}`);
        }
        watchFolder();
        void shell.openPath(dir);
    };
    const pickFolder = async (): Promise<void> => {
        const r = await dialog.showOpenDialog({
            title: "选择待机动作文件夹（里面放 站着 / 小动作 / 跳舞 三个文件夹）",
            defaultPath: folder(),
            properties: ["openDirectory", "createDirectory"]
        });
        if (r.canceled || !r.filePaths[0]) return;
        change({ folder: r.filePaths[0] });
    };
    const pickSingle = async (): Promise<void> => {
        const r = await dialog.showOpenDialog({
            title: "选择一个站着的待机动作（VMD）",
            filters: [{ name: "MMD 动作", extensions: ["vmd"] }],
            properties: ["openFile"]
        });
        if (r.canceled || !r.filePaths[0]) return;
        host.getConfig().idleMotion = r.filePaths[0];
        host.saveConfig();
        clips = scan();
        host.reloadPet();
    };

    const menuItems = (): MenuItemConstructorOptions[] => {
        rescan();
        const s = settings();
        const gestures = clips.filter((c) => c.kind === "gesture");
        const bigs = clips.filter((c) => c.kind === "big");
        const single = host.getConfig().idleMotion;
        return [
            { label: "做个小动作", enabled: gestures.length > 0, click: () => ask("gesture") },
            {
                label: "指挥 / 跳支舞",
                submenu: [
                    { label: "指挥一段", click: () => ask("builtin:conduct") },
                    ...(bigs.length
                        ? [
                              { type: "separator" as const },
                              ...bigs.slice(0, 30).map((c) => ({ label: c.music ? `${c.name} ♪` : c.name, click: () => ask(c.id) })),
                              { label: "随便来一段", click: () => ask("big") }
                          ]
                        : [])
                ]
            },
            {
                label: "待机",
                submenu: [
                    { label: "看鼠标", enabled: false },
                    ...IDLE_LOOKS.map((o) => ({ label: o.label, type: "radio" as const, checked: s.look === o.id, click: () => change({ look: o.id }) })),
                    { type: "separator" },
                    { label: "小动作", enabled: false },
                    ...IDLE_PACES.map((o) => ({ label: o.label, type: "radio" as const, checked: s.pace === o.id, click: () => change({ pace: o.id }) })),
                    { type: "separator" },
                    {
                        label: "偶尔自己指挥 / 跳舞（离开电脑 1 分钟后）",
                        type: "checkbox",
                        checked: s.big === "auto",
                        click: (item) => change({ big: item.checked ? "auto" : "manual" })
                    },
                    {
                        label: "跳舞时走位（给她一块舞台）",
                        type: "checkbox",
                        checked: s.stage,
                        click: (item) => change({ stage: item.checked })
                    },
                    {
                        label: "跳舞时放音乐",
                        submenu: IDLE_MUSIC.map((o) => ({ label: o.label, type: "radio" as const, checked: s.music === o.id, click: () => change({ music: o.id }) }))
                    },
                    { type: "separator" },
                    { label: `站着 ${count("stand")} 个 · 小动作 ${gestures.length} 个 · 跳舞 ${bigs.length} 个`, enabled: false },
                    { label: "打开待机动作文件夹", click: () => openFolder() },
                    { label: "换一个文件夹…", click: () => void pickFolder() },
                    ...(s.folder ? [{ label: "用回默认文件夹", click: () => change({ folder: null }) }] : []),
                    { type: "separator" },
                    { label: "选一个站着的动作（VMD）…", click: () => void pickSingle() },
                    {
                        label: single ? `不用「${basename(single)}」` : "不用单独选的站着动作",
                        enabled: !!single,
                        click: () => {
                            host.getConfig().idleMotion = null;
                            host.saveConfig();
                            clips = scan();
                            host.reloadPet();
                        }
                    }
                ]
            }
        ];
    };

    return {
        menuItems,
        extent: () => danceExtent,
        roots: () => {
            const walk = walkPath();
            return [resolve(folder()), ...(walk ? [resolve(dirname(walk))] : [])];
        },
        standingNote: () => {
            const single = host.getConfig().idleMotion;
            const stands = count("stand");
            if (single) return basename(single);
            return stands ? `「站着」文件夹里的 ${stands} 个动作` : null;
        },
        walk: walkPath,
        dispose: () => {
            clearInterval(envTimer);
            if (watchTimer) clearTimeout(watchTimer);
            watcher?.close();
        },
        test: {
            state,
            ask,
            setEnv: (e) => {
                fakeEnv = e;
                env();
            },
            rescan: () => {
                clips = scan();
                send("idle:state", state());
            }
        }
    };
}
