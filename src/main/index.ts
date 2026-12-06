import { app, BrowserWindow, dialog, ipcMain, Menu, net, protocol, screen, shell } from "electron";
import { existsSync, readFileSync, writeFileSync, mkdirSync, watchFile } from "node:fs";
import { basename, dirname, join, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));

import { type ChatFeature, setupChat } from "./chat";

import {
    type AppConfig,
    ARM_SLIDERS,
    type ArmPose,
    armPoseFor,
    DEFAULT_CONFIG,
    type ModelSettings,
    normalizeChatSettings,
    type PanelState,
    type PetStatus,
    RENDER_STYLES,
    SIZE_PRESETS,
    type SizePreset
} from "../shared/config";

// Tests: keep the config in a throwaway folder instead of the real one
if (process.env["PHROLOVA_USER_DATA"]) app.setPath("userData", process.env["PHROLOVA_USER_DATA"]);

// 调试用：没有 GPU 的环境（例如云端测试）用软件渲染 WebGL
if (process.env["PHROLOVA_SOFTWARE_GL"]) {
    app.commandLine.appendSwitch("use-gl", "angle");
    app.commandLine.appendSwitch("use-angle", "swiftshader");
    app.commandLine.appendSwitch("enable-unsafe-swiftshader");
    app.commandLine.appendSwitch("ignore-gpu-blocklist");
}

// ---------- 配置 ----------

const configPath = (): string => join(app.getPath("userData"), "config.json");

/** 和默认值合并（缺的字段补上），去掉旧版本留下的字段 */
function normalizeConfig(raw: Partial<AppConfig> & Record<string, unknown>): AppConfig {
    const { armDownDegrees: _old, ...rest } = raw;
    const modelSettings: Record<string, ModelSettings> = {};
    for (const [path, settings] of Object.entries(raw.modelSettings ?? {})) {
        if (!settings || typeof settings !== "object") continue;
        modelSettings[path] = settings.armPose
            ? { ...settings, armPose: { ...DEFAULT_CONFIG.armPose, ...settings.armPose } }
            : { ...settings };
    }
    const merged = {
        ...DEFAULT_CONFIG,
        ...rest,
        armPose: { ...DEFAULT_CONFIG.armPose, ...(raw.armPose ?? {}) },
        modelSettings,
        chat: normalizeChatSettings(raw.chat)
    } as AppConfig;
    if (!RENDER_STYLES.some((s) => s.id === merged.renderStyle)) merged.renderStyle = DEFAULT_CONFIG.renderStyle;
    return merged;
}

function loadConfig(): AppConfig {
    try {
        return normalizeConfig(JSON.parse(readFileSync(configPath(), "utf8")));
    } catch {
        return normalizeConfig({});
    }
}

let config: AppConfig;
let lastWritten = "";

function saveConfig(): void {
    if (saveTimer) {
        clearTimeout(saveTimer);
        saveTimer = null;
    }
    mkdirSync(dirname(configPath()), { recursive: true });
    lastWritten = JSON.stringify(config, null, 2);
    writeFileSync(configPath(), lastWritten, "utf8");
}

/** Sliders fire many changes; write the file once they pause for 300 ms */
let saveTimer: NodeJS.Timeout | null = null;
function saveConfigSoon(): void {
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(saveConfig, 300);
}

/** 手动编辑 config.json 并保存后，自动应用（程序自己写的不算） */
function watchConfig(): void {
    watchFile(configPath(), { interval: 700 }, () => {
        let raw: string;
        try {
            raw = readFileSync(configPath(), "utf8");
        } catch {
            return;
        }
        if (raw === lastWritten) return;
        try {
            config = normalizeConfig(JSON.parse(raw));
            lastWritten = raw;
            console.log("[配置] 检测到 config.json 被修改，已重新加载");
            reloadPet();
        } catch (err) {
            console.warn("[配置] config.json 格式有误，先不应用：", (err as Error).message);
        }
    });
}

// ---------- 本地文件协议：只开放模型/动作所在的文件夹 ----------

protocol.registerSchemesAsPrivileged([
    {
        scheme: "mmd-local",
        privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true }
    }
]);

function allowedRoots(): string[] {
    const paths = [...config.models.map((m) => m.path), config.idleMotion].filter((p): p is string => !!p);
    return paths.map((p) => resolve(dirname(p)));
}

function registerLocalProtocol(): void {
    protocol.handle("mmd-local", async (request) => {
        const url = new URL(request.url);
        let filePath = url.pathname.split("/").map(decodeURIComponent).join("/");
        if (process.platform === "win32") filePath = filePath.replace(/^\//, "");
        filePath = resolve(filePath);
        const ok = allowedRoots().some((root) => filePath === root || filePath.startsWith(root + sep));
        if (!ok || !existsSync(filePath)) {
            return new Response("not found", { status: 404 });
        }
        return net.fetch(pathToFileURL(filePath).toString());
    });
}

// ---------- 桌宠窗口 ----------

let pet: BrowserWindow | null = null;
let cursorTimer: NodeJS.Timeout | null = null;
let dragOrigin: { cursor: Electron.Point; win: number[] } | null = null;

function createPetWindow(): void {
    const size = SIZE_PRESETS[config.size];
    const area = screen.getPrimaryDisplay().workArea;
    const x = config.windowPos?.x ?? area.x + area.width - size.width - 40;
    const y = config.windowPos?.y ?? area.y + area.height - size.height;

    pet = new BrowserWindow({
        width: size.width,
        height: size.height,
        x,
        y,
        transparent: true,
        frame: false,
        resizable: false,
        hasShadow: false,
        alwaysOnTop: true,
        skipTaskbar: true,
        fullscreenable: false,
        backgroundColor: "#00000000",
        webPreferences: {
            preload: join(here, "../preload/index.cjs"),
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: false,
            backgroundThrottling: false
        }
    });
    pet.setAlwaysOnTop(true, "floating");
    pet.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    // 默认鼠标穿透；渲染进程发现鼠标在她身上时再关掉穿透
    pet.setIgnoreMouseEvents(true, { forward: true });

    let moveTimer: NodeJS.Timeout | null = null;
    pet.on("moved", () => {
        if (moveTimer) clearTimeout(moveTimer);
        moveTimer = setTimeout(() => {
            if (!pet) return;
            const [wx, wy] = pet.getPosition();
            config.windowPos = { x: wx, y: wy };
            saveConfig();
        }, 400);
    });

    pet.on("closed", () => {
        pet = null;
        if (cursorTimer) clearInterval(cursorTimer);
        panel?.close();
    });
    // Refresh the tuning panel whenever the pet reloads (model / style / physics changed)
    pet.webContents.on("did-finish-load", () => panel?.webContents.send("panel:refresh"));

    // 把全局鼠标位置（相对窗口）推给渲染进程，用于视线跟随
    // 调试：PHROLOVA_DEBUG_CURSOR=x,y 把鼠标固定在窗口里的某一点（测试低头、转头）
    const fixedCursor = process.env["PHROLOVA_DEBUG_CURSOR"]?.split(",").map(Number);
    cursorTimer = setInterval(() => {
        if (!pet) return;
        if (fixedCursor && fixedCursor.length === 2) {
            pet.webContents.send("cursor", { x: fixedCursor[0], y: fixedCursor[1] });
            return;
        }
        const p = screen.getCursorScreenPoint();
        const b = pet.getBounds();
        pet.webContents.send("cursor", { x: p.x - b.x, y: p.y - b.y });
    }, 33);

    // 调试：PHROLOVA_DEBUG=1 时把渲染进程日志打到终端
    if (process.env["PHROLOVA_DEBUG"]) {
        pet.webContents.on("console-message", (e) => console.log(`[renderer:${e.level}] ${e.message}`));
        if (process.env["PHROLOVA_SNAPSHOT"]) {
            const out = process.env["PHROLOVA_SNAPSHOT"];
            setTimeout(async () => {
                const img = await pet?.webContents.capturePage();
                if (img) writeFileSync(out, img.toPNG());
                console.log("[debug] snapshot saved", out);
            }, 8000);
        }
    }

    if (process.env["ELECTRON_RENDERER_URL"]) {
        void pet.loadURL(process.env["ELECTRON_RENDERER_URL"]);
    } else {
        void pet.loadFile(join(here, "../renderer/index.html"));
    }
}

function reloadPet(): void {
    lastStatus = null;
    panel?.webContents.send("status", null);
    pet?.webContents.reload();
}

// ---------- tuning panel ----------

let panel: BrowserWindow | null = null;
let lastStatus: PetStatus | null = null;

function openPanel(): void {
    if (panel) {
        panel.show();
        panel.focus();
        return;
    }
    const width = 360;
    const height = 730;
    let x: number | undefined;
    let y: number | undefined;
    if (pet) {
        // Next to the pet: on its left if there is room, otherwise on its right
        const b = pet.getBounds();
        const area = screen.getDisplayMatching(b).workArea;
        x = b.x - width - 12 >= area.x ? b.x - width - 12 : Math.min(b.x + b.width + 12, area.x + area.width - width);
        y = Math.max(area.y, Math.min(b.y + b.height - height, area.y + area.height - height));
    }
    panel = new BrowserWindow({
        width,
        height,
        x,
        y,
        title: "调整 · 弗洛洛",
        useContentSize: true,
        resizable: false,
        minimizable: false,
        maximizable: false,
        fullscreenable: false,
        alwaysOnTop: true,
        backgroundColor: "#1b1424",
        autoHideMenuBar: true,
        webPreferences: {
            preload: join(here, "../preload/index.cjs"),
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: false
        }
    });
    panel.setAlwaysOnTop(true, "floating");
    panel.on("closed", () => {
        panel = null;
    });
    if (process.env["PHROLOVA_DEBUG"]) {
        panel.webContents.on("console-message", (e) => console.log(`[panel:${e.level}] ${e.message}`));
    }
    if (process.env["ELECTRON_RENDERER_URL"]) {
        void panel.loadURL(process.env["ELECTRON_RENDERER_URL"] + "/panel.html");
    } else {
        void panel.loadFile(join(here, "../renderer/panel.html"));
    }
}

function panelState(): PanelState {
    const path = config.currentModel;
    const entry = config.models.find((m) => m.path === path);
    return {
        modelName: path ? (entry?.name ?? basename(path)) : null,
        hasOwnPose: !!(path && config.modelSettings[path]?.armPose),
        pose: armPoseFor(config, path),
        idleMotion: config.idleMotion ? basename(config.idleMotion) : null,
        renderStyle: config.renderStyle,
        physics: config.physics
    };
}

/** Keep only known fields from the panel and clamp them to the slider ranges */
function sanitizePose(raw: Partial<ArmPose>): ArmPose {
    const pose = { ...armPoseFor(config, config.currentModel) };
    for (const s of ARM_SLIDERS) {
        const v = Number(raw[s.key]);
        if (Number.isFinite(v)) pose[s.key] = Math.min(s.max, Math.max(s.min, v));
    }
    return pose;
}

/** Remove empty per-model entries to keep config.json tidy */
function pruneModelSettings(): void {
    for (const [path, settings] of Object.entries(config.modelSettings)) {
        if (Object.keys(settings).length === 0) delete config.modelSettings[path];
    }
}

function sendPoseToPet(): void {
    pet?.webContents.send("arm-pose", armPoseFor(config, config.currentModel));
}

// ---------- 右键菜单 ----------

async function pickModel(): Promise<void> {
    const r = await dialog.showOpenDialog({
        title: "选择弗洛洛的 PMX 模型",
        filters: [{ name: "MMD 模型", extensions: ["pmx", "pmd"] }],
        properties: ["openFile"]
    });
    if (r.canceled || r.filePaths.length === 0) return;
    const path = r.filePaths[0]!;
    if (!config.models.some((m) => m.path === path)) {
        config.models.push({ name: basename(dirname(path)) + " / " + basename(path), path });
    }
    config.currentModel = path;
    saveConfig();
    reloadPet();
}

async function pickIdleMotion(): Promise<void> {
    const r = await dialog.showOpenDialog({
        title: "选择待机动作（VMD）",
        filters: [{ name: "MMD 动作", extensions: ["vmd"] }],
        properties: ["openFile"]
    });
    if (r.canceled || r.filePaths.length === 0) return;
    config.idleMotion = r.filePaths[0]!;
    saveConfig();
    reloadPet();
}

function setSize(preset: SizePreset): void {
    if (!pet) return;
    const old = pet.getBounds();
    const s = SIZE_PRESETS[preset];
    // 以脚底为基准缩放，人不会“跳”
    pet.setBounds({ x: old.x + Math.round((old.width - s.width) / 2), y: old.y + old.height - s.height, width: s.width, height: s.height });
    config.size = preset;
    saveConfig();
}

function showMenu(): void {
    if (!pet) return;
    const wardrobe: Electron.MenuItemConstructorOptions[] = config.models.length
        ? config.models.map((m) => ({
              label: m.name,
              type: "radio",
              checked: m.path === config.currentModel,
              click: () => {
                  config.currentModel = m.path;
                  saveConfig();
                  reloadPet();
              }
          }))
        : [{ label: "（还没有模型）", enabled: false }];

    const menu = Menu.buildFromTemplate([
        ...(chat ? [...chat.menuItems(), { type: "separator" as const }] : []),
        { label: "添加模型（PMX）…", click: () => void pickModel() },
        { label: "衣柜", submenu: wardrobe },
        { type: "separator" },
        { label: "选择待机动作（VMD）…", click: () => void pickIdleMotion() },
        {
            label: "清除待机动作",
            enabled: !!config.idleMotion,
            click: () => {
                config.idleMotion = null;
                saveConfig();
                reloadPet();
            }
        },
        {
            label: "物理（头发、裙摆）",
            type: "checkbox",
            checked: config.physics,
            click: (item) => {
                config.physics = item.checked;
                saveConfig();
                reloadPet();
            }
        },
        { label: "调整面板（手臂姿势）…", click: () => openPanel() },
        {
            label: "渲染风格",
            submenu: RENDER_STYLES.map((style) => ({
                label: style.label,
                type: "radio" as const,
                checked: config.renderStyle === style.id,
                click: () => {
                    if (config.renderStyle === style.id) return;
                    config.renderStyle = style.id;
                    saveConfig();
                    reloadPet();
                }
            }))
        },
        {
            label: "大小",
            submenu: (["S", "M", "L"] as SizePreset[]).map((p) => ({
                label: { S: "小", M: "中", L: "大" }[p],
                type: "radio",
                checked: config.size === p,
                click: () => setSize(p)
            }))
        },
        { type: "separator" },
        { label: "开发者工具", click: () => pet?.webContents.openDevTools({ mode: "detach" }) },
        { label: "退出", click: () => app.quit() }
    ]);
    menu.popup({ window: pet });
}

// ---------- IPC ----------

function registerIpc(): void {
    ipcMain.handle("config:get", () => config);
    ipcMain.on("mouse:ignore", (_e, ignore: boolean) => {
        pet?.setIgnoreMouseEvents(ignore, { forward: true });
    });
    ipcMain.on("menu:show", () => showMenu());
    ipcMain.on("model:pick", () => void pickModel());
    ipcMain.on("drag:start", () => {
        if (!pet) return;
        dragOrigin = { cursor: screen.getCursorScreenPoint(), win: pet.getPosition() };
    });
    ipcMain.on("drag:move", () => {
        if (!pet || !dragOrigin) return;
        const p = screen.getCursorScreenPoint();
        pet.setPosition(dragOrigin.win[0]! + p.x - dragOrigin.cursor.x, dragOrigin.win[1]! + p.y - dragOrigin.cursor.y);
    });
    ipcMain.on("drag:end", () => {
        dragOrigin = null;
    });

    // The pet reports its status once a second; forward it to the panel
    ipcMain.on("status:report", (_e, status: PetStatus) => {
        lastStatus = status;
        panel?.webContents.send("status", status);
    });

    // Tuning panel
    ipcMain.on("panel:open", () => openPanel());
    ipcMain.handle("panel:get", () => {
        // A freshly opened panel also gets the latest status right away
        setTimeout(() => panel?.webContents.send("status", lastStatus), 0);
        return panelState();
    });
    ipcMain.on("panel:set-pose", (_e, raw: Partial<ArmPose>) => {
        const path = config.currentModel;
        if (!path) return;
        config.modelSettings[path] = { ...config.modelSettings[path], armPose: sanitizePose(raw) };
        sendPoseToPet();
        saveConfigSoon();
    });
    ipcMain.handle("panel:apply-all", () => {
        config.armPose = { ...armPoseFor(config, config.currentModel) };
        for (const settings of Object.values(config.modelSettings)) delete settings.armPose;
        pruneModelSettings();
        saveConfig();
        sendPoseToPet();
    });
    ipcMain.handle("panel:use-common", () => {
        const path = config.currentModel;
        if (path && config.modelSettings[path]) delete config.modelSettings[path].armPose;
        pruneModelSettings();
        saveConfig();
        sendPoseToPet();
    });
    ipcMain.on("panel:show-config", () => shell.showItemInFolder(configPath()));
}

// ---------- 对话 ----------

let chat: ChatFeature | null = null;

function loadPage(win: BrowserWindow, page: string, hash: string): void {
    if (process.env["ELECTRON_RENDERER_URL"]) {
        void win.loadURL(`${process.env["ELECTRON_RENDERER_URL"]}/${page}#${hash}`);
    } else {
        void win.loadFile(join(here, "../renderer", page), { hash });
    }
}

// ---------- 启动 ----------

app.whenReady().then(() => {
    config = loadConfig();
    saveConfig(); // 确保文件存在、格式是最新的，方便手动修改
    watchConfig();
    registerLocalProtocol();
    registerIpc();
    chat = setupChat({
        getConfig: () => config,
        saveConfig,
        getPet: () => pet,
        preload: join(here, "../preload/index.cjs"),
        loadPage
    });
    createPetWindow();
    app.on("activate", () => {
        if (!pet) createPetWindow();
    });
});

app.on("window-all-closed", () => {
    app.quit();
});

// Before quitting, let the chat log the reply in progress and fold the conversation into memory
let quitting = false;
app.on("before-quit", (e) => {
    if (saveTimer) saveConfig(); // flush changes that are still waiting to be written
    if (quitting || !chat) return;
    quitting = true;
    e.preventDefault();
    void chat.shutdown().finally(() => app.quit());
});
