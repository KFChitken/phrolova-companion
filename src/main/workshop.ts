// The workshop window (工坊): try out a model with its own lights, rendering, expressions, poses and short motions.
// Nothing here touches the pet: the workshop keeps its settings in userData/workshop.json and its files in
// ~/Documents/弗洛洛工坊/ (姿势 / 动作 / 预设 / 截图).
import { app, BrowserWindow, dialog, ipcMain, nativeImage, nativeTheme, screen, shell } from "electron";
import { existsSync, mkdirSync, readFileSync, statSync, watch, writeFileSync, type FSWatcher } from "node:fs";
import { basename, delimiter, dirname, extname, join, relative, resolve, sep } from "node:path";

import { isChestMode, isChestStrength, type ChestMode, type ChestStrength } from "../shared/chest";
import { type ComboOwnFile, mapLinks, normalizeCombo, type OpenedCombo } from "../shared/combo";
import { type AppConfig, type ArmPose, armPoseFor, chestFor, type ModelEntry } from "../shared/config";
import type { ModelPlace } from "../shared/wardrobe";
import type { FolderParts } from "../shared/dancers";
import { type BundleRole, normalizeRole, type ProjectScan } from "../shared/bundle";
import {
    AUDIO_EXTS,
    emptyTweak,
    isLibraryKind,
    type LibraryKind,
    type LibraryListing,
    LIBRARY_KINDS,
    normalizeTweak,
    normalizeWorkshop,
    type RecoverReport,
    type SavedTweak,
    type StageCompanion,
    type WorkshopSettings,
    type WorkshopState
} from "../shared/workshop";
import createRecoverWorker from "./recoverWorker.ts?nodeWorker";
import { comboFolder, fileOfSpot, LINK_EXTS, readCombo, readOwnFile, spotOf, writeCombo } from "./workshopCombo";
import {
    attachBeside,
    besideFile,
    type CompanionFile,
    copiedBeside,
    ensureLibrary,
    findCompanions,
    folderParts,
    kindFolder,
    libraryEntry,
    libraryFile,
    libraryFolder,
    listFolder,
    namedCompanions,
    newFileName,
    readSidecar,
    readTweak,
    shotName,
    thumbBeside,
    tweakFile,
    writeTweak
} from "./workshopFiles";
import type { RecoverSummary } from "./workshopRecover";
import { bundleCompanions, bundleOf, bundleParts, couldBeBundle, importProject, makeFolder, markFolder, moveInto, scanProject } from "./workshopBundle";
import { copySetIn, findSetsFor, modelsIn, moveSetKind, setEntry, setFolderOf, setPicture, setThumbFile, type SetAdded } from "./workshopSets";
import { SET_EXTS, type SetKind } from "../shared/sets";
import type { AttachReply, BlushModelReport } from "../shared/workshop";

/** 「导入 MMD 项目」 done: the new folder of 动作, files copied, stage / prop models in 场景道具, models not copied */
export type ImportDone = { folder: string; copied: number; models: number; failed: string[] };

export interface WorkshopDeps {
    getConfig: () => AppConfig;
    /** Save what moves a model's chest (shared with the pet, which reloads if it wears that model) */
    setChest: (path: string, choice: { mode: ChestMode; strength: ChestStrength }) => void;
    /** Models into the wardrobe (the pet and the workshop share it); returns the ones that were new */
    addModels: (paths: string[]) => string[];
    /** Which game and character a wardrobe model goes under */
    placeOf: (m: ModelEntry) => ModelPlace;
    /** Opens the 「管理模型」 window */
    manageModels: (near: BrowserWindow | null) => void;
    /** Natural blushing (main/blush.ts): every model again, what each got, on / off for one model */
    blush: {
        refresh: (progress: (done: number, total: number) => void) => Promise<BlushModelReport[]>;
        list: () => BlushModelReport[];
        set: (path: string, on: boolean) => void;
    };
    preload: string;
    loadPage: (win: BrowserWindow, page: string, hash: string) => void;
}

export interface Workshop {
    open: () => void;
    /** Models of the people on the stage (as last saved) */
    onStage: () => string[];
    /** The wardrobe changed: refresh the model list */
    modelsChanged: () => void;
    /** Tests: the window, if open */
    window: () => BrowserWindow | null;
    libraryDir: () => string;
    /** 场景道具: the window loads these models itself, so the local file protocol must let it read them */
    setRoot: () => string;
}

interface WindowBox {
    x: number;
    y: number;
    width: number;
    height: number;
    maximized?: boolean;
}

/** Imported or library file sent to the window */
export interface WorkshopFile {
    kind: "pose" | "motion";
    name: string;
    data: Uint8Array;
    /** The workshop's own .json beside it (names MMD files cannot hold, the timeline), when there is one */
    sidecar: Record<string, unknown> | null;
    /** For a motion: the camera, face file and music in its folder (a dance's set) */
    companions: StageCompanion[];
    /** The file itself, for a combo to point at (read back with workshop:companion) */
    ref: string;
    /** A motion: what 「存进这个动作」 kept for it */
    tweak?: SavedTweak | null;
}

/** Music can be long (a WAV of a whole song): this much at most */
const COMPANION_MAX_BYTES = 400 * 1024 * 1024;

export function setupWorkshop(deps: WorkshopDeps): Workshop {
    const settingsPath = (): string => join(app.getPath("userData"), "workshop.json");
    const libraryDir = (): string => process.env["PHROLOVA_WORKSHOP_DIR"] || join(app.getPath("documents"), "弗洛洛工坊");

    let settings: WorkshopSettings = normalizeWorkshop({});
    let box: WindowBox | null = null;
    try {
        const raw = JSON.parse(readFileSync(settingsPath(), "utf8")) as Record<string, unknown>;
        settings = normalizeWorkshop(raw);
        const b = raw["window"] as WindowBox | undefined;
        if (b && [b.x, b.y, b.width, b.height].every((v) => Number.isFinite(v))) box = b;
    } catch {
        // first time, or a broken file: defaults
    }

    let saveTimer: NodeJS.Timeout | null = null;
    const save = (): void => {
        if (saveTimer) clearTimeout(saveTimer);
        saveTimer = null;
        try {
            writeFileSync(settingsPath(), JSON.stringify({ ...settings, window: box }, null, 2));
        } catch (e) {
            console.warn("[工坊] 设置没存上:", e);
        }
    };
    const saveSoon = (): void => {
        if (saveTimer) clearTimeout(saveTimer);
        saveTimer = setTimeout(save, 400);
    };
    app.on("before-quit", () => {
        if (saveTimer) save();
    });

    let win: BrowserWindow | null = null;
    let watchers: FSWatcher[] = [];
    const openDialog = (opts: Electron.OpenDialogOptions): Promise<Electron.OpenDialogReturnValue> =>
        win ? dialog.showOpenDialog(win, opts) : dialog.showOpenDialog(opts);

    // Models opened here used to stay out of the wardrobe (「只在工坊」); now every model is the pet's and the
    // workshop's alike, so the ones kept here join the wardrobe once, all of them (one whose file is gone shows
    // 「找不到文件」 there, to be deleted by hand)
    if (settings.extraModels.length) {
        deps.addModels(settings.extraModels);
        settings.extraModels = [];
        save();
    }

    /** The wardrobe: the pet's models are the workshop's too */
    function models(): WorkshopState["models"] {
        return deps.getConfig().models.map((m) => ({ name: m.name, path: m.path, missing: !existsSync(m.path), place: deps.placeOf(m) }));
    }

    function state(): WorkshopState {
        const config = deps.getConfig();
        const petArmPose: Record<string, ArmPose> = {};
        const petChest: WorkshopState["petChest"] = {};
        for (const m of models()) {
            petArmPose[m.path] = armPoseFor(config, m.path);
            petChest[m.path] = chestFor(config, m.path);
        }
        return {
            settings,
            models: models(),
            petModel: config.currentModel,
            libraryDir: libraryDir(),
            petArmPose,
            petChest,
            debug: !!process.env["PHROLOVA_DEBUG"]
        };
    }

    function watchLibrary(): void {
        for (const w of watchers) w.close();
        watchers = [];
        let timer: NodeJS.Timeout | null = null;
        const changed = (): void => {
            if (timer) clearTimeout(timer);
            timer = setTimeout(() => win?.webContents.send("workshop:library-changed"), 300);
        };
        for (const kind of LIBRARY_KINDS) {
            const folder = kindFolder(libraryDir(), kind);
            try {
                // poses, motions and stages may sit in folders inside (unzipped downloads)
                watchers.push(watch(folder, { recursive: kind === "pose" || kind === "motion" || kind === "set" }, changed));
            } catch {
                try {
                    watchers.push(watch(folder, changed));
                } catch {
                    // folder missing or not watchable: the window refreshes on focus instead
                }
            }
        }
    }

    function open(): void {
        if (win) {
            if (win.isMinimized()) win.restore();
            win.show();
            win.focus();
            return;
        }
        try {
            ensureLibrary(libraryDir());
        } catch (e) {
            console.warn("[工坊] 建不了素材文件夹:", e);
        }
        const area = screen.getPrimaryDisplay().workArea;
        const fits = box && screen.getAllDisplays().some((d) => {
            const a = d.workArea;
            return box!.x < a.x + a.width - 80 && box!.x + box!.width > a.x + 80 && box!.y >= a.y - 20 && box!.y < a.y + a.height - 80;
        });
        const size = fits ? box! : { width: Math.min(1280, area.width), height: Math.min(800, area.height) };
        win = new BrowserWindow({
            ...size,
            ...(fits ? { x: box!.x, y: box!.y } : {}),
            minWidth: 960,
            minHeight: 600,
            title: "工坊 · 弗洛洛",
            show: false,
            backgroundColor: nativeTheme.shouldUseDarkColors ? "#1d1e23" : "#f3f3f5",
            autoHideMenuBar: true,
            webPreferences: {
                preload: deps.preload,
                contextIsolation: true,
                nodeIntegration: false,
                sandbox: false
            }
        });
        if (fits && box!.maximized) win.maximize();
        const w = win;
        w.once("ready-to-show", () => w.show());
        const remember = (): void => {
            if (w.isDestroyed() || w.isFullScreen() || w.isMinimized()) return;
            box = { ...w.getNormalBounds(), maximized: w.isMaximized() };
            saveSoon();
        };
        w.on("resize", remember);
        w.on("move", remember);
        w.on("closed", () => {
            win = null;
            for (const x of watchers) x.close();
            watchers = [];
        });
        // ⌘Z / ⇧⌘Z: the default app menu would swallow them; the page decides (text box or pose undo)
        w.webContents.on("before-input-event", (e, input) => {
            if (input.type !== "keyDown" || !(input.meta || input.control) || input.alt) return;
            const key = input.key.toLowerCase();
            if (key === "z" || key === "y") {
                e.preventDefault();
                w.webContents.send("workshop:undo", key === "y" || input.shift ? "redo" : "undo");
            }
        });
        if (process.env["PHROLOVA_DEBUG"]) {
            w.webContents.on("console-message", (e) => console.log(`[workshop:${e.level}] ${e.message}`));
        }
        deps.loadPage(w, "workshop.html", "");
        watchLibrary();
    }

    /** A small picture of a library file as a data: URL (a screenshot itself, or the picture beside a pose / motion) */
    function thumbOf(kind: LibraryKind, rel: string): string | null {
        if (kind === "set") {
            const file = setEntry(libraryDir(), rel);
            if (!file || !existsSync(file)) return null;
            const own = setThumbFile(libraryDir(), rel);
            const pic = existsSync(own) ? own : setPicture(file);
            if (!pic) return null;
            const img = nativeImage.createFromPath(pic);
            return img.isEmpty() ? null : img.resize({ width: 160, quality: "good" }).toDataURL();
        }
        // a folder that is one dance may stand for itself with a picture in it (「封面.jpg」)
        const image = (kind === "pose" || kind === "motion") && [".png", ".jpg", ".jpeg"].includes(extname(rel).toLowerCase());
        const file = image ? libraryEntry(libraryDir(), kind, rel.slice(0, rel.length - extname(rel).length) + ".vmd") : libraryEntry(libraryDir(), kind, rel);
        if (!file || kind === "preset") return null;
        const pic = kind === "shot" ? file : image ? file.slice(0, file.length - ".vmd".length) + extname(rel) : thumbBeside(file);
        if (!pic || !existsSync(pic)) return null;
        const img = nativeImage.createFromPath(pic);
        return img.isEmpty() ? null : img.resize({ width: 160, quality: "good" }).toDataURL();
    }

    // files that came with a dance (camera, face, music) may be anywhere the user opened a motion from: the window
    // gets a ref for each, and only those can be read back
    const companionRefs = new Map<string, string>();
    const companionFiles = new Map<string, string>();
    const companionRef = (file: string): string => {
        let ref = companionRefs.get(file);
        if (!ref) {
            ref = `c${companionRefs.size + 1}`;
            companionRefs.set(file, ref);
            companionFiles.set(ref, file);
        }
        return ref;
    };

    /**
     * A pose or motion file; what it is goes by its extension (a .vmd in 姿势 is read as a motion: it may be one frame).
     * `pair`: look for the camera / face file / music that came with it in its folder (not among the loose files of
     * the library's own folders: those are the user's own, not one dance's set, and get only what was copied for them
     * copied for them), and in its pack's folders below `top`.
     */
    function readFile(file: string, name: string, pair: boolean, top?: string, bundled?: CompanionFile[] | null): WorkshopFile | null {
        const kind = extname(file).toLowerCase() === ".vpd" ? "pose" : "motion";
        try {
            const data = new Uint8Array(readFileSync(file));
            // a folder that is one dance says what goes with each file; loose in 动作 itself: only what was copied for
            // it, or is named like it (「来一次 动作」 / 「来一次 镜头」)
            const found = kind !== "motion" ? [] : bundled ? bundled : pair ? findCompanions(file, top) : namedCompanions(file);
            const companions = found.map((c) => ({ kind: c.kind, name: c.name, ext: c.ext, ref: companionRef(c.file) }));
            return { kind, name, data, sidecar: readSidecar(file, kind), companions, ref: companionRef(file), tweak: kind === "motion" ? readTweak(file) : null };
        } catch {
            return null;
        }
    }

    ipcMain.handle("workshop:get", () => state());
    // 渲染 → 物理 → 胸部晃动: the same per-model setting as the pet's right-click menu
    ipcMain.handle("workshop:set-chest", (_e, path: unknown, mode: unknown, strength: unknown) => {
        if (typeof path !== "string" || !path || !isChestMode(mode) || !isChestStrength(strength)) return null;
        deps.setChest(path, { mode, strength });
        return chestFor(deps.getConfig(), path);
    });
    ipcMain.on("workshop:settings", (_e, raw: unknown) => {
        const next = normalizeWorkshop(raw);
        // (models come only from the wardrobe now: nothing the window says adds one)
        next.extraModels = [];
        settings = next;
        saveSoon();
    });
    /** 「添加模型…」: into the wardrobe (she keeps what she wears on the desktop), and onto the stage */
    ipcMain.handle("workshop:pick-model", async () => {
        const r = await openDialog({
            title: "添加 PMX 模型（桌宠和工坊都能用）",
            filters: [{ name: "MMD 模型", extensions: ["pmx", "pmd"] }],
            properties: ["openFile"]
        });
        const path = r.canceled ? null : (r.filePaths[0] ?? null);
        if (!path || !/\.(pmx|pmd)$/i.test(path)) return null;
        deps.addModels([path]);
        return { path, models: models() };
    });
    ipcMain.on("workshop:manage-models", () => deps.manageModels(win));
    /** 「刷新脸红」: every wardrobe model through the blush adapter again, progress on the way */
    let blushBusy: Promise<BlushModelReport[]> | null = null;
    ipcMain.handle("workshop:blush-refresh", () => {
        blushBusy ??= deps.blush
            .refresh((done, total) => {
                if (win && !win.isDestroyed()) win.webContents.send("workshop:blush-progress", done, total);
            })
            .finally(() => {
                blushBusy = null;
            });
        return blushBusy;
    });
    ipcMain.handle("workshop:blush-list", () => deps.blush.list());
    ipcMain.handle("workshop:blush-set", (_e, path: unknown, on: unknown) => {
        if (typeof path !== "string" || typeof on !== "boolean") return deps.blush.list();
        deps.blush.set(path, on);
        return deps.blush.list();
    });
    ipcMain.handle("workshop:import", async (): Promise<WorkshopFile | null> => {
        const r = await openDialog({
            title: "打开 MMD 姿势或动作",
            filters: [{ name: "MMD 姿势 / 动作", extensions: ["vpd", "vmd"] }],
            properties: ["openFile"]
        });
        const path = r.canceled ? null : r.filePaths[0];
        if (!path) return null;
        return readFile(path, basename(path, extname(path)), true);
    });
    /** The bytes of a camera / face file / music handed out with a motion (or picked with 「音乐…」) */
    ipcMain.handle("workshop:companion", (_e, ref: unknown): Uint8Array | null => {
        const file = typeof ref === "string" ? companionFiles.get(ref) : undefined;
        if (!file) return null;
        try {
            if (statSync(file).size > COMPANION_MAX_BYTES) return null;
            return new Uint8Array(readFileSync(file));
        } catch {
            return null;
        }
    });
    /**
     * 「配镜头/表情/音乐…」: files picked for a dance (a motion of 动作 by its `rel`, or the one playing by its `ref`; neither:
     * for the stage). A downloaded motion of 动作 keeps them: they are copied next to it and open with it from now on.
     */
    ipcMain.handle("workshop:attach", async (_e, target: unknown): Promise<AttachReply | { error: string } | null> => {
        const t = (target && typeof target === "object" ? target : {}) as { rel?: unknown; ref?: unknown };
        const motions = resolve(kindFolder(libraryDir(), "motion"));
        let motion: string | null = null;
        if (typeof t.rel === "string") {
            motion = libraryEntry(libraryDir(), "motion", t.rel);
            if (!motion || !existsSync(motion)) return { error: "这个动作找不到了" };
        } else if (typeof t.ref === "string") {
            motion = companionFiles.get(t.ref) ?? null;
        }
        if (motion && extname(motion).toLowerCase() !== ".vmd") motion = null;
        const name = motion ? basename(motion, extname(motion)) : null;
        const r = await openDialog({
            title: name ? `给「${name}」配镜头、表情或音乐` : "配镜头、表情或音乐",
            buttonLabel: "配上",
            filters: [{ name: "镜头 / 表情 .vmd、音乐", extensions: ["vmd", ...AUDIO_EXTS.map((e) => e.slice(1))] }],
            properties: ["openFile", "multiSelections"]
        });
        if (r.canceled || !r.filePaths.length) return null;
        // kept beside it: a motion of 动作 that came from elsewhere (the workshop's own open as keyframes, without them)
        const inLibrary = !!motion && resolve(motion).startsWith(motions + sep);
        const save = inLibrary && !readSidecar(motion!, "motion");
        try {
            const got = await attachBeside(motion, r.filePaths, save, (f) => shell.trashItem(f));
            return {
                companions: got.attached.map((c) => ({ kind: c.kind, name: c.name, ext: c.ext, ref: companionRef(c.file) })),
                rejected: got.rejected,
                saved: save && got.attached.length > 0,
                rel: inLibrary ? relative(motions, motion!).split(sep).join("/") : null,
                motion: name
            };
        } catch (e) {
            return { error: e instanceof Error ? e.message : String(e) };
        }
    });
    /**
     * 「存进这个动作」: what was changed while a motion of 动作 played (by its ref) is kept beside it and comes back
     * whenever it is opened; nothing changed takes away what was kept. Motions from elsewhere keep nothing.
     */
    ipcMain.handle("workshop:save-tweak", async (_e, ref: unknown, raw: unknown): Promise<{ saved: boolean } | { error: "gone" | "outside" }> => {
        const file = typeof ref === "string" ? companionFiles.get(ref) : undefined;
        if (!file || !existsSync(file) || extname(file).toLowerCase() !== ".vmd") return { error: "gone" };
        const motions = resolve(kindFolder(libraryDir(), "motion"));
        if (!resolve(file).startsWith(motions + sep)) return { error: "outside" };
        const t = normalizeTweak(raw);
        if (!t || emptyTweak(t)) {
            const kept = tweakFile(file);
            if (existsSync(kept)) await shell.trashItem(kept);
            return { saved: false };
        }
        writeTweak(file, t);
        return { saved: true };
    });
    /** One folder of a tab (`folder` from the kind's folder, "" for the top): its folders, then its own files */
    ipcMain.handle("workshop:list", (_e, kind: unknown, folder: unknown = ""): LibraryListing | null => {
        if (!isLibraryKind(kind)) return null;
        const root = libraryDir();
        const r = listFolder(root, kind, typeof folder === "string" ? folder : "");
        // a motion's camera / face files named like it (「来一次 镜头」 beside 「来一次 动作」) open with it: shown as marks on
        // it, not as items of their own
        const extras = new Map<string, { camera: boolean; music: boolean; faces: number; tweak: boolean }>();
        const going = new Set<string>();
        if (kind === "motion" && r.files.length <= 600) {
            for (const f of r.files) {
                const c = namedCompanions(f.file);
                for (const x of c) if (x.kind !== "audio") going.add(basename(x.file).toLowerCase());
                extras.set(f.rel, { camera: c.some((x) => x.kind === "camera"), music: c.some((x) => x.kind === "audio"), faces: c.filter((x) => x.kind === "face").length, tweak: existsSync(tweakFile(f.file)) });
            }
        }
        return {
            kind,
            folder: r.folder,
            folders: r.folders.map((f) => ({ ...f, bundle: bundleOf(root, kind, f.path) })),
            items: r.files
                .filter((f) => !going.has(basename(f.file).toLowerCase()) || !!readSidecar(f.file, "motion"))
                .map((f) => ({ kind, name: f.name, file: f.rel, folder: f.folder, thumb: null, hasThumb: f.hasThumb, mtime: f.mtime, extras: extras.get(f.rel) })),
            truncated: r.truncated
        };
    });
    /** 新建文件夹 in 姿势 / 动作 (`parent` "" for the top) */
    ipcMain.handle("workshop:mkdir", (_e, kind: unknown, parent: unknown, name: unknown): { folder: string } | { error: string } => {
        if (!isLibraryKind(kind) || typeof parent !== "string" || typeof name !== "string") return { error: "bad request" };
        try {
            const r = makeFolder(libraryDir(), kind, parent, name);
            return typeof r === "string" ? { folder: r } : r;
        } catch (e) {
            return { error: e instanceof Error ? e.message : String(e) };
        }
    });
    /** Drag an item or a folder onto a folder: moved there (with what goes with it); nothing is replaced */
    ipcMain.handle("workshop:move", (_e, kind: unknown, rel: unknown, to: unknown, folder: unknown): { moved: string } | { error: string } => {
        if (!isLibraryKind(kind) || typeof rel !== "string" || typeof to !== "string") return { error: "bad request" };
        try {
            return moveInto(libraryDir(), kind, rel, to, folder === true);
        } catch (e) {
            return { error: e instanceof Error ? e.message : String(e) };
        }
    });
    /** Right-click on a folder: 「当成一个动作」 / 「当成普通文件夹」, and whether it could be one dance */
    ipcMain.handle("workshop:mark-folder", (_e, kind: unknown, rel: unknown, as: unknown): boolean => {
        if (!isLibraryKind(kind) || typeof rel !== "string" || (as !== "bundle" && as !== "folder")) return false;
        try {
            return markFolder(libraryDir(), kind, rel, as);
        } catch {
            return false;
        }
    });
    ipcMain.handle("workshop:could-bundle", (_e, kind: unknown, rel: unknown): boolean =>
        isLibraryKind(kind) && typeof rel === "string" ? couldBeBundle(libraryDir(), kind, rel) : false
    );
    // 导入 MMD 项目: the picked folder stays in the main process; the window gets a token for it
    const projects = new Map<string, string>();
    ipcMain.handle("workshop:scan-project", async (): Promise<ProjectScan | { error: string } | null> => {
        const r = await openDialog({ title: "选一个 MMD 项目文件夹（下载的舞蹈文件夹）", buttonLabel: "选这个文件夹", properties: ["openDirectory"] });
        const dir = r.canceled ? null : (r.filePaths[0] ?? null);
        if (!dir) return null;
        const motions = resolve(kindFolder(libraryDir(), "motion"));
        if (resolve(dir) === motions || resolve(dir).startsWith(motions + sep)) return { error: "这个文件夹已经在工坊的动作库里了" };
        const token = `p${projects.size + 1}`;
        projects.set(token, dir);
        const scan = scanProject(dir);
        if (!scan.files.length) return { error: "这个文件夹里没有 .vmd / .vpd / 音乐文件" };
        return { token, name: basename(dir), files: scan.files, left: scan.left };
    });
    ipcMain.handle("workshop:import-project", async (_e, raw: unknown): Promise<ImportDone | { error: string }> => {
        const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
        const dir = typeof r["token"] === "string" ? projects.get(r["token"]) : undefined;
        if (!dir || !existsSync(dir)) return { error: "那个文件夹找不到了" };
        const roles: Record<string, BundleRole> = {};
        if (r["roles"] && typeof r["roles"] === "object") {
            for (const [rel, role] of Object.entries(r["roles"] as Record<string, unknown>)) {
                const n = normalizeRole(role);
                if (n) roles[rel] = n;
            }
        }
        if (!Object.values(roles).some((x) => x.kind === "body")) return { error: "至少要有一个角色动作" };
        try {
            ensureLibrary(libraryDir());
            return await importProject(libraryDir(), dir, { name: typeof r["name"] === "string" ? r["name"] : basename(dir), into: typeof r["into"] === "string" ? r["into"] : "", roles });
        } catch (e) {
            return { error: e instanceof Error ? e.message : String(e) };
        }
    });
    /** Pictures for the items scrolled into view (a few dozen at a time, so a folder of thousands stays quick) */
    ipcMain.handle("workshop:thumbs", (_e, kind: unknown, rels: unknown): (string | null)[] => {
        if (!isLibraryKind(kind) || !Array.isArray(rels)) return [];
        return rels.slice(0, 80).map((rel) => (typeof rel === "string" ? thumbOf(kind, rel) : null));
    });
    /** `rel`: the item's file (its path from the kind's folder, as listed) */
    ipcMain.handle("workshop:read", (_e, kind: unknown, rel: unknown): WorkshopFile | { preset: unknown } | null => {
        if (!isLibraryKind(kind) || typeof rel !== "string") return null;
        const file = libraryEntry(libraryDir(), kind, rel);
        if (!file || !existsSync(file)) return null;
        if (kind === "preset") {
            try {
                return { preset: JSON.parse(readFileSync(file, "utf8")) };
            } catch {
                return null;
            }
        }
        // screenshots are shown in Finder; combos open with workshop:read-combo; stages and props are loaded by the
        // window itself (from their place in 场景道具)
        if (kind === "shot" || kind === "combo" || kind === "set") return null;
        const top = resolve(kindFolder(libraryDir(), kind));
        const bundled = kind === "motion" && extname(file).toLowerCase() === ".vmd" ? bundleCompanions(libraryDir(), rel) : null;
        return readFile(file, basename(file, extname(file)), dirname(file) !== top, top, bundled);
    });
    /**
     * A picture for a pose / motion that came from elsewhere (no .png beside it): taken the first time it is opened.
     * Never replaces a picture that is there.
     */
    ipcMain.handle("workshop:thumb", (_e, kind: unknown, rel: unknown, png: unknown): boolean => {
        // a stage or prop: kept in 场景道具's hidden .thumbs folder (a picture beside the model could be one of its
        // textures); replaced when taken again
        if (kind === "set" && typeof rel === "string" && png instanceof Uint8Array && png.length <= 4_000_000) {
            const file = setEntry(libraryDir(), rel);
            if (!file || !existsSync(file)) return false;
            try {
                const out = setThumbFile(libraryDir(), rel);
                mkdirSync(dirname(out), { recursive: true });
                writeFileSync(out, png);
                return true;
            } catch {
                return false;
            }
        }
        if ((kind !== "pose" && kind !== "motion") || typeof rel !== "string" || !(png instanceof Uint8Array) || png.length > 4_000_000) return false;
        const file = libraryEntry(libraryDir(), kind, rel);
        if (!file || !existsSync(file)) return false;
        const out = besideFile(file, ".png");
        if (thumbBeside(file)) return false;
        try {
            writeFileSync(out, png, { flag: "wx" });
            return true;
        } catch {
            return false;
        }
    });
    ipcMain.handle(
        "workshop:write",
        (
            _e,
            kind: unknown,
            typed: unknown,
            data: unknown,
            opts: { sidecar?: unknown; thumb?: unknown; overwrite?: boolean } = {}
        ): { name: string } | { error: string } => {
            if (!isLibraryKind(kind) || kind === "set" || !(data instanceof Uint8Array)) return { error: "bad request" };
            const root = libraryDir();
            try {
                ensureLibrary(root);
                const name = kind === "shot" && !typed ? newFileName(root, kind, shotName(new Date()), false) : newFileName(root, kind, String(typed ?? ""), !!opts.overwrite);
                const file = libraryFile(root, kind, name);
                if (!file) return { error: "bad name" };
                writeFileSync(file, data);
                const json = libraryFile(root, kind, name, ".json");
                if (opts.sidecar && json && kind !== "preset") writeFileSync(json, JSON.stringify(opts.sidecar, null, 2));
                const png = libraryFile(root, kind, name, ".png");
                if (opts.thumb instanceof Uint8Array && png && kind !== "shot") writeFileSync(png, opts.thumb);
                return { name };
            } catch (e) {
                return { error: e instanceof Error ? e.message : String(e) };
            }
        }
    );
    /** The dancers' files of a folder of 姿势 / 动作 (「一键分给大家」), or null when it is not one dance's */
    ipcMain.handle("workshop:parts", (_e, kind: unknown, folder: unknown): FolderParts | null => {
        if ((kind !== "pose" && kind !== "motion") || typeof folder !== "string") return null;
        // a folder that is one dance says who dances what (an import's roles); else guessed from the names
        if (bundleOf(libraryDir(), kind, folder)) return bundleParts(libraryDir(), kind, folder);
        return folderParts(libraryDir(), kind, folder);
    });
    /**
     * 存组合: the combo (pointing at dances, cameras and music by the refs the window was given) and each person's own
     * files. An old combo of that name is replaced (its folder goes to the Trash first).
     */
    ipcMain.handle(
        "workshop:save-combo",
        async (_e, typed: unknown, draft: unknown, own: unknown, opts: { thumb?: unknown; overwrite?: boolean } = {}): Promise<{ name: string } | { error: string }> => {
            const combo = normalizeCombo(draft);
            if (!combo || !Array.isArray(own)) return { error: "bad request" };
            const root = libraryDir();
            try {
                ensureLibrary(root);
                const name = newFileName(root, "combo", String(typed ?? ""), !!opts.overwrite);
                const dir = comboFolder(root, name);
                if (!dir) return { error: "bad name" };
                if (existsSync(dir)) await shell.trashItem(dir);
                const onDisk = mapLinks(combo, (link) => {
                    const file = "ref" in link.at ? companionFiles.get(link.at.ref) : undefined;
                    return file ? { name: link.name, at: spotOf(root, file) } : null;
                });
                const files = own.filter((f): f is ComboOwnFile => !!f && typeof f === "object" && (f as ComboOwnFile).data instanceof Uint8Array);
                writeCombo(root, name, onDisk, files, opts.thumb instanceof Uint8Array ? opts.thumb : undefined);
                return { name };
            } catch (e) {
                return { error: e instanceof Error ? e.message : String(e) };
            }
        }
    );
    /** A combo, with each person's own files and refs for what it points at; models it needs become readable */
    ipcMain.handle("workshop:read-combo", (_e, rel: unknown): OpenedCombo | null => {
        if (typeof rel !== "string") return null;
        const root = libraryDir();
        const found = readCombo(root, rel);
        if (!found) return null;
        const missing: string[] = [];
        const people = found.combo.people.filter((p) => {
            const ok = /\.(pmx|pmd)$/i.test(p.model) && existsSync(p.model);
            if (!ok) missing.push(`模型「${basename(p.model, extname(p.model))}」`);
            return ok;
        });
        if (!people.length) return { name: found.name, combo: { ...found.combo, people: [] }, files: [], missing, models: null };
        // a model the combo was saved with that is not in the wardrobe (taken out since, or kept by the workshop
        // alone back then) comes back into it, as if added
        const modelsChanged = deps.addModels(people.map((p) => p.model)).length > 0;
        // what someone held whose model is gone goes down on the floor; the others follow their people
        const place = found.combo.people.map((p) => people.indexOf(p));
        const sets = found.combo.sets?.map((x) => {
            const at = x.member.hold ? (place[x.member.hold.actor] ?? -1) : -1;
            return { ...x, member: { ...x.member, hold: x.member.hold && at >= 0 ? { ...x.member.hold, actor: at } : null } };
        });
        const combo = mapLinks({ ...found.combo, people, selected: Math.min(found.combo.selected, people.length - 1), ...(sets ? { sets } : {}) }, (link, role) => {
            const file = fileOfSpot(root, link.at, LINK_EXTS[role]);
            if (!file) {
                missing.push(`「${link.name}」`);
                return null;
            }
            return { name: link.name, at: { ref: companionRef(file) }, ext: extname(file).toLowerCase() };
        });
        const files = people.map((p) => ({ pose: readOwnFile(found.dir, p.pose, "pose"), keys: readOwnFile(found.dir, p.keys, "motion") }));
        return { name: found.name, combo, files, missing, models: modelsChanged ? models() : null };
    });
    ipcMain.handle("workshop:exists", (_e, kind: unknown, typed: unknown): boolean => {
        if (!isLibraryKind(kind) || typeof typed !== "string") return false;
        const file = libraryFile(libraryDir(), kind, newFileName(libraryDir(), kind, typed, true));
        return !!file && existsSync(file);
    });
    ipcMain.on("workshop:reveal", (_e, kind: unknown, rel: unknown) => {
        if (!isLibraryKind(kind)) return;
        const file = typeof rel === "string" ? libraryEntry(libraryDir(), kind, rel) : null;
        if (file && existsSync(file)) {
            shell.showItemInFolder(file);
            return;
        }
        // a folder of the library (the one being browsed), or the kind's own
        const dir = typeof rel === "string" ? libraryFolder(libraryDir(), kind, rel) : null;
        void shell.openPath(dir && existsSync(dir) ? dir : kindFolder(libraryDir(), kind));
    });
    // ---------- 找回镜头、表情和音乐 ----------

    /** Where the downloads a dance came from are looked for, with the names Finder shows them by */
    const searchRoots = (): { dir: string; label: string }[] => {
        const env = process.env["PHROLOVA_SEARCH_DIRS"];
        const list = env
            ? env.split(delimiter).filter(Boolean).map((dir) => ({ dir, label: basename(dir) }))
            : [
                  { dir: app.getPath("downloads"), label: "下载" },
                  { dir: app.getPath("desktop"), label: "桌面" },
                  { dir: app.getPath("documents"), label: "文稿" }
              ];
        return list.filter((r) => existsSync(r.dir));
    };
    /** The search, in a worker: walking folders and reading .zip files would hold up every window */
    const runRecover = (library: string, roots: string[], only?: string): Promise<RecoverSummary> =>
        new Promise((done, fail) => {
            const worker = createRecoverWorker({ workerData: { library, roots, only } });
            worker.once("message", (m: { ok: true; summary: RecoverSummary } | { ok: false; error: string }) => {
                if (m.ok) done(m.summary);
                else fail(new Error(m.error));
                void worker.terminate();
            });
            worker.once("error", fail);
            worker.once("exit", (code) => fail(new Error(`stopped (${code})`)));
        });
    let recovering = false;
    ipcMain.handle("workshop:recover", async (_e, opts: unknown): Promise<RecoverReport | { error: string } | null> => {
        const o = (opts && typeof opts === "object" ? opts : {}) as { only?: unknown; pick?: unknown };
        const only = typeof o.only === "string" ? o.only : undefined;
        if (only !== undefined && !libraryEntry(libraryDir(), "motion", only)) return { error: "这个动作找不到了" };
        if (recovering) return { error: "上一次还没找完，等它找完再点" };
        recovering = true;
        try {
            let roots = searchRoots();
            if (o.pick === true) {
                const r = await openDialog({ title: "在哪个文件夹里找原来下载的舞蹈", buttonLabel: "在这里找", properties: ["openDirectory"] });
                const dir = r.canceled ? null : r.filePaths[0];
                if (!dir) return null;
                roots = [{ dir, label: basename(dir) || dir }];
            }
            const s = await runRecover(libraryDir(), roots.map((r) => r.dir), only);
            // 「下载/某舞蹈」 rather than a full path
            const label = (path: string): string => {
                const root = roots.filter((r) => path === r.dir || path.startsWith(r.dir.endsWith(sep) ? r.dir : r.dir + sep)).sort((a, b) => b.dir.length - a.dir.length)[0];
                if (!root) return basename(path);
                const rest = relative(root.dir, path);
                return rest ? `${root.label}/${rest.split(sep).join("/")}` : root.label;
            };
            return {
                found: s.results.filter((r) => r.from).map((r) => ({ name: r.name, motion: r.motion, camera: !!r.camera, music: !!r.music, face: r.faces.length > 0, from: label(r.from!) })),
                missing: s.results.filter((r) => !r.from).map((r) => ({ name: r.name, motion: r.motion })),
                complete: s.complete,
                searched: roots.map((r) => r.label),
                unreadable: s.unreadable.map(label),
                capped: s.capped,
                archives: s.archives
            };
        } catch (e) {
            return { error: e instanceof Error ? e.message : String(e) };
        } finally {
            recovering = false;
        }
    });

    ipcMain.handle("workshop:trash", async (_e, kind: unknown, rel: unknown): Promise<boolean> => {
        if (!isLibraryKind(kind) || typeof rel !== "string") return false;
        const file = libraryEntry(libraryDir(), kind, rel);
        if (!file || !existsSync(file)) return false;
        const name = basename(file, extname(file));
        const ask: Electron.MessageBoxOptions = {
            type: "question",
            buttons: ["移到废纸篓", "取消"],
            defaultId: 1,
            cancelId: 1,
            message: `把「${name}」移到废纸篓？`,
            detail: "可以在废纸篓里找回。"
        };
        // a stage or prop goes with its folder (its textures), when the folder is that model's alone
        const folderOf = kind === "set" ? setFolderOf(libraryDir(), rel) : null;
        if (folderOf) ask.detail = `连同它的文件夹「${basename(folderOf)}」（贴图）一起。可以在废纸篓里找回。`;
        const answer = await (win ? dialog.showMessageBox(win, ask) : dialog.showMessageBox(ask));
        if (answer.response !== 0) return false;
        if (folderOf) {
            await shell.trashItem(folderOf);
            return true;
        }
        // the file and the workshop's own .json / .png beside it; never deleted for good
        const extra = kind === "pose" || kind === "motion" ? [...([".json", ".png", ".jpg", ".jpeg"] as const).map((ext) => besideFile(file, ext)), ...copiedBeside(file)] : [];
        // a combo: its picture and the folder of its people's own files
        if (kind === "combo") extra.push(besideFile(file, ".png"), file.slice(0, file.length - ".json".length));
        for (const f of [file, ...extra]) {
            if (f && existsSync(f)) await shell.trashItem(f);
        }
        return true;
    });

    // ---------- 场景道具 ----------

    /** Copies models into 场景道具 (into 场景 / 道具 when said), one after another; what each became */
    async function addSets(paths: string[], kind: SetKind | null): Promise<{ added: SetAdded[]; failed: string[] }> {
        ensureLibrary(libraryDir());
        const added: SetAdded[] = [];
        const failed: string[] = [];
        for (const p of paths.slice(0, 40)) {
            const r = await copySetIn(libraryDir(), p, kind ?? undefined);
            if ("error" in r) failed.push(r.error);
            else added.push(r);
        }
        return { added, failed };
    }
    const setKindArg = (v: unknown): SetKind | null => (v === "scene" || v === "prop" ? v : null);
    /** 「＋ 添加场景/道具…」: models picked anywhere, copied in with their textures */
    ipcMain.handle("workshop:set-add", async (_e, kind: unknown): Promise<{ added: SetAdded[]; failed: string[] } | null> => {
        const r = await openDialog({
            title: "选舞台、房间或道具的模型（会连贴图一起复制进工坊）",
            buttonLabel: "添加",
            properties: ["openFile", "multiSelections"],
            filters: [{ name: "模型", extensions: SET_EXTS.map((e) => e.slice(1)) }]
        });
        if (r.canceled || !r.filePaths.length) return null;
        return addSets(r.filePaths, setKindArg(kind));
    });
    /** Models dropped on the 场景道具 page (paths of files the user dragged in from Finder) */
    ipcMain.handle("workshop:set-add-paths", async (_e, paths: unknown, kind: unknown): Promise<{ added: SetAdded[]; failed: string[] }> => {
        const list = Array.isArray(paths) ? paths.filter((p): p is string => typeof p === "string" && !!p && existsSync(p)) : [];
        // a dropped folder: the models in it (not looking far: a whole drive dropped in should not stall)
        const files: string[] = [];
        for (const p of list) {
            try {
                if (statSync(p).isDirectory()) files.push(...modelsIn(p, 3));
                else files.push(p);
            } catch {
                // vanished
            }
        }
        if (!files.length) return { added: [], failed: ["拖进来的不是模型文件（能放 .pmx .pmd .x .glb .gltf）"] };
        return addSets(files, setKindArg(kind));
    });
    /**
     * The stage / prop motions of a dance (files of 动作, as listed): the bones each moves, and the model of 场景道具
     * it was made for, when there is one
     */
    ipcMain.handle("workshop:set-kind", (_e, rel: unknown, kind: unknown): { rel: string } | { error: string } => {
        const k = setKindArg(kind);
        if (typeof rel !== "string" || !k) return { error: "不认识" };
        return moveSetKind(libraryDir(), rel, k);
    });
    ipcMain.handle("workshop:set-find", (_e, raw: unknown): (string | null)[] => {
        if (!Array.isArray(raw)) return [];
        const motions = raw.slice(0, 16).map((m) => {
            const r = (m && typeof m === "object" ? m : {}) as Record<string, unknown>;
            const bones = Array.isArray(r["bones"]) ? r["bones"].filter((b): b is string => typeof b === "string" && b.length <= 64).slice(0, 2000) : [];
            return { bones, kind: setKindArg(r["kind"]) };
        });
        return findSetsFor(libraryDir(), motions);
    });

    return {
        open,
        setRoot: () => resolve(kindFolder(libraryDir(), "set")),
        onStage: () => settings.cast.map((m) => m.path),
        modelsChanged: () => win?.webContents.send("workshop:models", models()),
        window: () => win,
        libraryDir
    };
}
