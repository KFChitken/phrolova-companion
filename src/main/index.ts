import { app, BrowserWindow, dialog, globalShortcut, ipcMain, Menu, net, powerMonitor, protocol, safeStorage, screen, shell, systemPreferences, Tray } from "electron";
import { createReadStream, existsSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync, mkdirSync, watchFile } from "node:fs";
import { Readable } from "node:stream";
import { basename, delimiter, dirname, join, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));

import { broadcast } from "./broadcast";
import { type ChatFeature, setupChat } from "./chat";
import { callHomeFor, callRoomOptions, type HomeFeature, setupHome, wearIn } from "./home";
import { type DoorsFeature, setupDoors } from "./doors";
import { mediaType, parseRange } from "./range";
import { type IdleFeature, setupIdle } from "./idle";
import { setupApproach, type ApproachFeature } from "./approach";
import { setupWalk, type WalkFeature } from "./walk";
import { type LedgeFeature, setupLedge } from "./ledge";
import { type PlatformFeature, setupPlatform } from "./platform";
import { setupWand, type WandFeature } from "./wand";
import type { ApproachKind } from "../shared/approach";
import type { WalkStyle } from "../shared/walk";
import { type PhoneFeature, setupPhone } from "./phone";
import { type PresetsFeature, setupPresets } from "./presets";
import { fakeSpawner, Tailscale } from "./phone/tailscale";

import {
    type AppConfig,
    ARM_SLIDERS,
    type ArmPose,
    armPoseFor,
    chestFor,
    DEFAULT_CONFIG,
    type ModelEntry,
    type ModelSettings,
    normalizeChatSettings,
    normalizeModelEntry,
    type PanelState,
    partChoiceFor,
    type PetStatus,
    removeModel,
    RENDER_STYLES,
    SIZE_PRESETS,
    type SizePreset,
    wrapDegrees
} from "../shared/config";
import { extentChanged, fitPetWindow, footRatioOf, hangBelow, isModelExtent, type ModelExtent, type PetFrame, roomAround, withRoom } from "../shared/fit";
import { carriedByHand, defaultPetPosition, findLanding, isOnSomeDisplay, type Perch, type Rect, type ScreenWindow, updatePerch } from "../shared/geometry";
import { CHEST_MODES, CHEST_STRENGTHS, isChestMode, isChestStrength } from "../shared/chest";
import { cleanPartChoice, type ModelParts, type PartsWindowState, planTrash, type TrashPlan } from "../shared/parts";
import { normalizeHome } from "../shared/home";
import type { RoomActivity } from "../shared/study";
import type { PlaceNow } from "../shared/whereabouts";
import { DOOR_CLOSE_MS, DOOR_ENTER_MS, type Point } from "../shared/doors";
import { normalizeIdle } from "../shared/idle";
import { CATCH_SLACK_PX, GROUND_ID, type LedgePose, normalizeOnGround, normalizeOnWindow, overDock } from "../shared/ledge";
import { type LifeNotice, normalizeLife } from "../shared/life";
import { normalizePhone } from "../shared/phone";
import { isPlatformId, liftAt, liftMs, liftTarget, normalizePlatform, PLATFORM_ID } from "../shared/platform";
import { type Happening, normalizePresets } from "../shared/presets";
import { WAND_ID } from "../shared/wand";
import { type EnrolReply, type EnrolStep, normalizeVoice, type VoiceSettings, type VoiceStatus } from "../shared/voice";
import { createTrayIcon } from "./trayIcon";
import { voiceMenu } from "./voice/menu";
import { VoiceService } from "./voice/service";
import { WakeEars } from "./voice/wake";
import type { CalledEvent } from "../shared/wake";
import { NEED_CLIPS, VoiceprintStore } from "./voice/voiceprint";
import { type RunLog, startRunLog } from "./runLog";
import { QuitGuard } from "./quitting";
import { SEATED_LOOK_MS, WindowWatcher } from "./windowWatcher";
import { setupWorkshop, type Workshop } from "./workshop";
import { type BlushService, createBlushService } from "./blush";
import type { BlushModelReport } from "../shared/workshop";
import { readModelInfo, scanModels } from "./modelScan";
import { setupModelsWindow, type ModelsWindow } from "./modelsWindow";
import { displayName, gameChoices, groupByGame, isPhrolovaPlace, type ModelPlace, type ModelsWindowState, placeOf } from "../shared/wardrobe";

// Tests: keep the config in a throwaway folder instead of the real one
if (process.env["PHROLOVA_USER_DATA"]) app.setPath("userData", process.env["PHROLOVA_USER_DATA"]);

// One of her at a time: 弗洛洛.app and `npm run dev` share her settings, memory and keys (the same userData folder,
// because the app's package.json name is the same), so the second one to start hands over to the first and quits.
const firstInstance = !!process.env["PHROLOVA_USER_DATA"] || app.requestSingleInstanceLock();
if (!firstInstance) app.quit();

/** What happened while no terminal was open, e.g. 弗洛洛.app started at login (see runLog.ts) */
const runLog: RunLog | null = firstInstance ? startRunLog(join(app.getPath("userData"), "logs")) : null;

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
        const clean: ModelSettings = settings.armPose
            ? { ...settings, armPose: { ...DEFAULT_CONFIG.armPose, ...settings.armPose } }
            : { ...settings };
        for (const key of ["hiddenParts", "switchesOn"] as const) {
            if (clean[key] === undefined) continue;
            const list = Array.isArray(clean[key]) ? clean[key].filter((v) => typeof v === "string") : [];
            if (list.length > 0) clean[key] = list;
            else delete clean[key];
        }
        // the defaults (auto, mid) are not stored
        if (!isChestMode(clean.chest) || clean.chest === "auto") delete clean.chest;
        if (!isChestStrength(clean.chestStrength) || clean.chestStrength === "mid") delete clean.chestStrength;
        if (clean.blush !== false) delete clean.blush;
        modelSettings[path] = clean;
    }
    const modelExtents: Record<string, ModelExtent> = {};
    for (const [path, extent] of Object.entries(raw.modelExtents ?? {})) if (isModelExtent(extent)) modelExtents[path] = extent;
    const walkReach: Record<string, number> = {};
    for (const [path, r] of Object.entries(raw.walkReach ?? {})) if (typeof r === "number" && Number.isFinite(r) && r > 0) walkReach[path] = r;
    const models: ModelEntry[] = [];
    for (const m of Array.isArray(raw.models) ? raw.models : []) {
        const entry = normalizeModelEntry(m);
        if (entry && !models.some((x) => x.path === entry.path)) models.push(entry);
    }
    const merged = {
        ...DEFAULT_CONFIG,
        ...rest,
        models,
        armPose: { ...DEFAULT_CONFIG.armPose, ...(raw.armPose ?? {}) },
        modelSettings,
        modelExtents,
        walkReach,
        chat: normalizeChatSettings(raw.chat)
    } as AppConfig;
    if (!RENDER_STYLES.some((s) => s.id === merged.renderStyle)) merged.renderStyle = DEFAULT_CONFIG.renderStyle;
    merged.rotation = Number.isFinite(Number(merged.rotation)) ? wrapDegrees(Number(merged.rotation)) : 0;
    merged.dropToSurface = merged.dropToSurface !== false;
    merged.onWindow = normalizeOnWindow(merged.onWindow);
    merged.onGround = normalizeOnGround(merged.onGround);
    merged.platform = normalizePlatform(raw.platform);
    merged.bodyContact = merged.bodyContact !== false;
    if (typeof merged.hideShortcut !== "string") merged.hideShortcut = DEFAULT_CONFIG.hideShortcut;
    merged.voice = normalizeVoice(raw.voice);
    merged.home = normalizeHome(raw.home);
    merged.idle = normalizeIdle(raw.idle);
    merged.life = normalizeLife(raw.life);
    const spot = raw.walkSpot as unknown;
    merged.walkSpot =
        spot && typeof spot === "object" && Number.isFinite((spot as { x: unknown }).x) && Number.isFinite((spot as { y: unknown }).y)
            ? { x: Math.round((spot as { x: number }).x), y: Math.round((spot as { y: number }).y) }
            : null;
    merged.phone = normalizePhone(raw.phone);
    merged.presets = normalizePresets(raw.presets);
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
    workshop?.modelsChanged();
    modelsWin?.refresh();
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
            const prevVoice = config.voice;
            config = normalizeConfig(JSON.parse(raw));
            voice?.applySettings(prevVoice);
            registerListenHotkey();
            writeSttWords();
            lastWritten = raw;
            console.log("[配置] 检测到 config.json 被修改，已重新加载");
            registerShortcut();
            reloadPet();
        } catch (err) {
            console.warn("[配置] config.json 格式有误，先不应用：", (err as Error).message);
        }
    });
}

// ---------- Her voice: the local voice service (voice-service/, Python) ----------

let voice: VoiceService | null = null;
let voiceprints: VoiceprintStore | null = null;
/** 「常开耳朵」: listening for her name while it is switched on */
let ears: WakeEars | null = null;
/** The screen is locked or the Mac is asleep: her name isn't listened for */
let screenLocked = false;

function voiceStatus(): VoiceStatus {
    const status = voice?.status() ?? { state: "off" as const, stt: "off" as const, settings: config.voice };
    const vp = voiceprints?.get() ?? null;
    return {
        ...status,
        listenHotkeyOk,
        voiceprint: vp ? { at: vp.at, clips: vp.clips } : null,
        hearing: chat?.hearing.status(),
        ears: ears?.status()
    };
}

/** Recording his voiceprint: the sentences read so far (voiceprint numbers only, never the audio) */
let enrolClips: number[][] = [];

async function enrol(step: EnrolStep): Promise<EnrolReply> {
    const reply = (r: Partial<EnrolReply> & { ok: boolean }): EnrolReply => ({ count: enrolClips.length, need: NEED_CLIPS, ...r });
    if (!voice || !voiceprints) return reply({ ok: false, why: "not-running" });
    switch (step.kind) {
        case "start":
        case "cancel":
            enrolClips = [];
            return reply({ ok: true });
        case "clip": {
            const raw: unknown = step.pcm;
            const pcm =
                raw instanceof ArrayBuffer ? raw : ArrayBuffer.isView(raw) ? (raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength) as ArrayBuffer) : null;
            if (!pcm || pcm.byteLength > 16000 * 2 * 30) return reply({ ok: false, why: "bad-audio" });
            const got = await voice.embedVoice(pcm);
            if (!got.ok) return reply({ ok: false, why: got.why });
            enrolClips.push(got.embedding);
            return reply({ ok: true });
        }
        case "finish": {
            const saved = voiceprints.save(enrolClips);
            if (!saved.ok) return reply({ ok: false, why: saved.why });
            const count = enrolClips.length;
            enrolClips = [];
            await voice.pushVoiceprint();
            sendVoiceStatus();
            return { ok: true, count, need: NEED_CLIPS, done: true };
        }
    }
}

function sendVoiceStatus(): void {
    // the voice service, the voiceprint or a setting changed: 「常开耳朵」 may open or close its microphone
    ears?.sync();
    // the pet, her home and the chat settings window all show it
    const status = voiceStatus();
    broadcast("voice:status", status);
    phone?.voiceChanged();
}

function startVoice(): void {
    // tests on Linux have no keyring: encrypt with an in-memory key there
    if (process.env["PHROLOVA_VOICE_FAKE"] === "1" && process.platform === "linux" && !safeStorage.isEncryptionAvailable()) {
        safeStorage.setUsePlainTextEncryption(true);
    }
    voiceprints = new VoiceprintStore(join(app.getPath("userData"), "voiceprint.bin"), {
        available: () => safeStorage.isEncryptionAvailable(),
        encrypt: (text) => safeStorage.encryptString(text),
        decrypt: (data) => safeStorage.decryptString(data)
    });
    voice = new VoiceService({
        projectDir: app.isPackaged ? join(process.resourcesPath, "voice-service") : join(app.getAppPath(), "voice-service"),
        voiceDir: join(app.getPath("userData"), "voice"),
        settings: () => config.voice,
        fake: process.env["PHROLOVA_VOICE_FAKE"] === "1",
        voiceprint: () => {
            const vp = voiceprints?.get();
            return vp ? { embedding: vp.embedding, you: vp.you, other: vp.other } : null;
        }
    });
    voice.on("status", sendVoiceStatus);
    startEars();
    writeSttWords();
    void voice.start();
    registerListenHotkey();
}

/** The names to spell right in what she hears ("她容易听错的词"): the voice service reads words.txt when it changes */
function writeSttWords(): void {
    const dir = join(app.getPath("userData"), "voice");
    const path = join(dir, "words.txt");
    const text = config.voice.sttWords;
    try {
        if (existsSync(path) && readFileSync(path, "utf8") === text) return;
        mkdirSync(dir, { recursive: true });
        writeFileSync(path + ".tmp", text, "utf8");
        renameSync(path + ".tmp", path);
    } catch (err) {
        console.warn("[声音] 写不了 words.txt：", err);
    }
}

function updateVoice(change: Partial<VoiceSettings>): VoiceStatus {
    const prev = config.voice;
    config.voice = normalizeVoice({ ...prev, ...change });
    saveConfig();
    if (config.voice.ears && !prev.ears) {
        // switched on: ask for the microphone now (macOS asks once), and try again if it failed before
        ears?.retry();
        void micAccess().then(() => sendVoiceStatus());
    }
    if (prev.listenHotkey !== config.voice.listenHotkey) registerListenHotkey();
    if (prev.sttWords !== config.voice.sttWords) writeSttWords();
    voice?.applySettings(prev);
    sendVoiceStatus();
    return voiceStatus();
}

// ---------- Listening: a global shortcut starts it in whichever window she is in ----------

let listenHotkey: string | null = null;
let listenHotkeyOk = true;

function registerListenHotkey(): void {
    if (listenHotkey) globalShortcut.unregister(listenHotkey);
    listenHotkey = null;
    listenHotkeyOk = true;
    const accel = config.voice.listenHotkey;
    if (!accel) return;
    try {
        listenHotkeyOk = globalShortcut.register(accel, listen);
        if (listenHotkeyOk) listenHotkey = accel;
    } catch {
        listenHotkeyOk = false;
    }
    if (!listenHotkeyOk) console.warn(`[声音] 快捷键 ${accel} 注册失败（可能被别的软件占用了），可以在「对话设置」里换一个`);
}

/** 「常开耳朵」 */
function startEars(): void {
    ears = new WakeEars({
        settings: () => config.voice,
        endpoint: () => {
            const s = voice?.status();
            return s?.state === "ready" && s.stt === "ready" ? (s.endpoint ?? null) : null;
        },
        voiceprint: () => !!voiceprints?.get(),
        mic: () => (process.platform === "darwin" ? systemPreferences.getMediaAccessStatus("microphone") : "granted"),
        quiet: () => ({
            locked: screenLocked,
            call: phone?.test.inCall() ?? false,
            meeting: chat?.life.meeting() ?? false,
            working: chat?.life.working() ?? false,
            busy: chat?.busy() ?? false
        }),
        called,
        changed: sendVoiceStatus,
        preload: join(here, "../preload/index.cjs"),
        loadPage,
        log: (m) => console.log(m)
    });
    const lock = (on: boolean) => () => {
        screenLocked = on;
        ears?.sync();
    };
    powerMonitor.on("lock-screen", lock(true));
    powerMonitor.on("suspend", lock(true));
    powerMonitor.on("unlock-screen", lock(false));
    powerMonitor.on("resume", lock(false));
}

/** She heard her name: the window she is in shows it, and gets the sentence if it was his */
function called(e: CalledEvent): void {
    const corner = home?.miniWindow();
    if (corner) {
        corner.webContents.send("voice:called", e);
        return;
    }
    if (e.kind === "hearing") showPet();
    const target = home?.isPresent() ? home.window() : pet;
    if (!target || target.isDestroyed()) return;
    target.webContents.send("voice:called", e);
    // on the desktop she turns and comes a little closer
    if (e.kind === "hearing" && target === pet) walker?.called();
}

function listen(): void {
    // studying on another desktop: she listens in the corner window, and you stay where you are
    const corner = home?.miniWindow();
    if (corner) {
        corner.webContents.send("voice:listen");
        return;
    }
    showPet();
    const target = home?.isPresent() ? home.window() : pet;
    if (!target || target.isDestroyed()) return;
    target.webContents.send("voice:listen");
}

/** macOS asks once whether the app may use the microphone; afterwards it is in System Settings */
async function micAccess(): Promise<{ granted: boolean; status: string }> {
    if (process.platform !== "darwin") return { granted: true, status: "granted" };
    let status: string = systemPreferences.getMediaAccessStatus("microphone");
    if (status === "not-determined") status = (await systemPreferences.askForMediaAccess("microphone")) ? "granted" : "denied";
    return { granted: status === "granted", status };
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
    // a video file she is watching by herself: that one file, only while she watches it
    const watching = chat?.life.watchingFile() ?? null;
    return [
        ...paths.map((p) => resolve(dirname(p))),
        ...(home?.roots() ?? []),
        ...(idle?.roots() ?? []),
        // the workshop's stages and props (场景道具), copied in with their textures
        ...(workshop ? [workshop.setRoot()] : []),
        ...(watching ? [resolve(watching)] : []),
        // her wand: the three files of her prop kit it is made of (main/wand.ts), not the rest of the kit
        ...(wand?.roots() ?? [])
    ];
}

// ---------- natural blushing (see main/blush.ts) ----------

let blushService: BlushService | null = null;
/** Every wardrobe model gets a blush that fades in (her own made to fade, or a painted one), unless turned off for it */
function blush(): BlushService {
    blushService ??= createBlushService({
        reportFile: join(app.getPath("userData"), "blush.json"),
        isOff: (path) => Object.entries(config.modelSettings).some(([p, s]) => s.blush === false && resolve(p) === path),
        log: (line) => runLog?.write(line)
    });
    return blushService;
}

/** 「刷新脸红」 in the workshop: every wardrobe model again; the pet (and her home) put hers on again */
async function refreshBlush(progress: (done: number, total: number) => void): Promise<BlushModelReport[]> {
    const list = await blush().refresh(config.models.map((m) => ({ path: m.path, name: m.name })), progress);
    reloadPet();
    return list;
}

/** What each wardrobe model got, as last worked out (models never loaded since have no line yet) */
function blushList(): BlushModelReport[] {
    const reports = blush().reports();
    return config.models.flatMap((m) => {
        const r = reports[resolve(m.path)];
        const off = config.modelSettings[m.path]?.blush === false;
        return r ? [{ path: m.path, name: m.name, ...r, off }] : [];
    });
}

/** Turns natural blushing on or off for one model; the pet puts the model on again if she wears it */
function setBlush(path: string, on: boolean): void {
    if (!config.models.some((m) => m.path === path)) return;
    const own: ModelSettings = { ...(config.modelSettings[path] ?? {}) };
    if (on) delete own.blush;
    else own.blush = false;
    config.modelSettings[path] = own;
    pruneModelSettings();
    saveConfig();
    if (path === config.currentModel) reloadPet();
}

function registerLocalProtocol(): void {
    protocol.handle("mmd-local", async (request) => {
        const url = new URL(request.url);
        let filePath = url.pathname.split("/").map(decodeURIComponent).join("/");
        if (process.platform === "win32") filePath = filePath.replace(/^\//, "");
        filePath = resolve(filePath);
        const ok = allowedRoots().some((root) => filePath === root || filePath.startsWith(root + sep));
        if (!ok) return new Response("not found", { status: 404 });
        // the textures of the blush painted on a model: made here, not in the model's folder
        const blushPng = blush().texture(filePath);
        if (blushPng) return new Response(new Uint8Array(blushPng), { headers: { "Content-Type": "image/png" } });
        if (!existsSync(filePath)) {
            return new Response("not found", { status: 404 });
        }
        // a wardrobe model: the copy with natural blushing (her file stays as it is)
        if (config.models.some((m) => resolve(m.path) === filePath)) {
            const adapted = blush().modelBytes(filePath);
            if (adapted) return new Response(new Uint8Array(adapted), { headers: { "Content-Type": "application/octet-stream", "Cache-Control": "no-store" } });
        }
        // videos (the study's moving backgrounds, a video she watches) are read in parts, so they can loop and seek;
        // the page that watches a video reads its pictures and sound, which a browser allows only with this header
        const range = request.headers.get("range");
        const type = mediaType(filePath);
        if (type?.startsWith("video/")) {
            const size = statSync(filePath).size;
            const cors = { "Access-Control-Allow-Origin": "*" };
            const part = range ? parseRange(range, size) : null;
            if (part === "bad") return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${size}`, ...cors } });
            if (part) {
                const stream = Readable.toWeb(createReadStream(filePath, { start: part.start, end: part.end })) as ReadableStream;
                return new Response(stream, {
                    status: 206,
                    headers: {
                        "Content-Type": type,
                        "Accept-Ranges": "bytes",
                        "Content-Length": String(part.end - part.start + 1),
                        "Content-Range": `bytes ${part.start}-${part.end}/${size}`,
                        ...cors
                    }
                });
            }
            const whole = Readable.toWeb(createReadStream(filePath)) as ReadableStream;
            return new Response(whole, { status: 200, headers: { "Content-Type": type, "Accept-Ranges": "bytes", "Content-Length": String(size), ...cors } });
        }
        return net.fetch(pathToFileURL(filePath).toString());
    });
}

// ---------- 桌宠窗口 ----------

let pet: BrowserWindow | null = null;
let cursorTimer: NodeJS.Timeout | null = null;
/** Whether the pet window lets the mouse through (it does except over her body) */
let ignoringMouse = true;
/** Level 3: she is using the mouse herself, so her window lets every click through, even over her */
let forcedClickThrough = false;
/** Tests: a screen point used instead of the real cursor position */
let fakeCursor: { x: number; y: number } | null = null;
const cursorPoint = (): Electron.Point => fakeCursor ?? screen.getCursorScreenPoint();
let dragOrigin: { cursor: Electron.Point; win: number[]; size: number[] } | null = null;
/** Where her feet were before you carried her to one of her doors: her window goes back there once she is out of sight */
let returnSpot: Point | null = null;
/** When checkStuckDrag last looked (it runs every 33 ms while the main process keeps up) */
let lastStuckCheck = 0;

function createPetWindow(): void {
    // quitting: a new window now would keep the app from ever quitting (see quitting.ts)
    if (quitGuard.started) return;
    // sized to the model as last measured (wings, crowns, long hair), else the plain preset
    const fit = fitPetWindow(currentExtent(), SIZE_PRESETS[config.size], screen.getPrimaryDisplay().workArea);
    petFrame = fit.frame;
    const size = { width: fit.width, height: fit.height };
    let { x, y } = defaultPetPosition(size, screen.getPrimaryDisplay().workArea);
    // the saved spot, unless it was on a screen that is no longer connected
    const saved = config.windowPos;
    if (saved && isOnSomeDisplay({ ...saved, ...size }, screen.getAllDisplays().map((d) => d.bounds))) {
        ({ x, y } = saved);
    }
    hidden = false;
    tuckedAway = false;
    orderedOut = false;
    perch = null;
    settledOnce = false;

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
        // macOS: she is click-through except over her body, so clicks around her activate other apps. Without
        // this, the next press on her only brings the app to the front and never reaches the page, so
        // press-and-drag (and a poke) does nothing the first time.
        acceptFirstMouse: true,
        // macOS: a non-activating panel. Clicking her must not bring the whole app to the front: when the app comes
        // to the front, macOS switches to the desktop (Space) of its other windows, such as her home open full
        // screen on a desktop of its own, and takes you away from your work. A panel also floats over full-screen
        // apps and is on every desktop, like she is, as long as it is never taken off screen: see tuckPetAway.
        ...(process.platform === "darwin" ? { type: "panel" } : {}),
        webPreferences: {
            preload: join(here, "../preload/index.cjs"),
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: false,
            backgroundThrottling: false
        }
    });
    pet.setAlwaysOnTop(true, "floating");
    petLevel = "floating";
    pet.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    // 默认鼠标穿透；渲染进程发现鼠标在她身上时再关掉穿透
    pet.setIgnoreMouseEvents(true, { forward: true });

    // moves made by the system (e.g. Mission Control) reach the pet too
    pet.on("move", () => {
        if (!pet) return;
        const [mx, my] = pet.getPosition() as [number, number];
        // the window resized around her (applyFit): she has not moved, the physics should not feel it
        pet.webContents.send("pet:pos", { x: mx, y: my, ...(Date.now() < fitJumpUntil ? { jump: true } : {}) });
    });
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
        stopFall();
        watcher.stop();
        panel?.close();
        partsWin?.close();
    });
    // Refresh the tuning panel whenever the pet reloads (model / style / physics changed)
    pet.webContents.on("did-finish-load", () => {
        panel?.webContents.send("panel:refresh");
        // reloaded while hidden (e.g. changed clothes from the menu bar): stay hidden and do not render
        if (hidden) pet?.webContents.send("pet:hide");
    });

    // 把全局鼠标位置（相对窗口）推给渲染进程，用于视线跟随
    // 调试：PHROLOVA_DEBUG_CURSOR=x,y 把鼠标固定在窗口里的某一点（测试低头、转头）
    const fixedCursor = process.env["PHROLOVA_DEBUG_CURSOR"]?.split(",").map(Number);
    cursorTimer = setInterval(() => {
        if (!pet || hidden) return;
        if (fixedCursor && fixedCursor.length === 2) {
            pet.webContents.send("cursor", { x: fixedCursor[0], y: fixedCursor[1] });
            return;
        }
        const p = cursorPoint();
        const b = pet.getBounds();
        pet.webContents.send("cursor", { x: p.x - b.x, y: p.y - b.y });
        checkStuckDrag(p, b);
    }, 33);

    // the run log keeps what the pet says about her idle motions, and its warnings and errors
    pet.webContents.on("console-message", (e) => {
        if (e.level === "warning" || e.level === "error" || e.message.startsWith("[待机]")) runLog?.write(`[pet:${e.level}] ${e.message}`);
    });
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

// ---------- sizing the window to the model (shared/fit.ts) ----------

/** The part of the scene the pet window shows (null = the plain preset framing) */
let petFrame: PetFrame | null = null;
/** Window moves until then come from resizing around her, not from carrying her */
let fitJumpUntil = 0;
let fitRetry: NodeJS.Timeout | null = null;

function currentExtent(): ModelExtent | null {
    const path = config.currentModel;
    let own = (path && config.modelExtents[path]) || null;
    if (!pet) return own;
    const area = screen.getDisplayMatching(pet.getBounds()).workArea;
    // while she walks or turns round, room for her skirt and hair swinging out as far as they did last time (when that
    // is clearly more than standing); the same way as for a dance
    const reach = path ? config.walkReach[path] : undefined;
    if (walkRoom && own && reach && reach > own.radius * WALK_ROOM_FROM) own = withRoom(own, { ...own, radius: reach }, SIZE_PRESETS[config.size], area);
    // while she conducts or dances, room for her arms too (given back when she stops), but never so much that she
    // would have to be drawn smaller
    const dance = idle?.extent() ?? null;
    if (!dance) return own;
    return withRoom(own, dance, SIZE_PRESETS[config.size], area);
}

// ---------- room for her skirt while she walks or turns round (renderer/walk.ts asks) ----------

let walkRoom = false;
/** Room for a swing only past this share of how far she reaches standing (a short skirt needs none) */
const WALK_ROOM_FROM = 1.08;
/** A size change for the walking room keeps her middle where it is, even partly off the screen */
let fitKeepsMiddle = false;
/** Her window's width for her standing (no room for a walk or a dance): what walking measures by */
function bodyWidth(): number {
    if (!pet) return 0;
    const path = config.currentModel;
    const own = (path && config.modelExtents[path]) || null;
    return fitPetWindow(own, SIZE_PRESETS[config.size], screen.getDisplayMatching(pet.getBounds()).workArea).width;
}
/** Her window as walking sees it (main/walk.ts WalkHost.bounds): as wide as for her standing, about her middle */
function walkBounds(): Rect {
    if (!pet || pet.isDestroyed()) return { x: 0, y: 0, width: 0, height: 0 };
    const b = pet.getBounds();
    const w = Math.min(b.width, bodyWidth());
    return { x: b.x + (b.width - w) / 2, y: b.y, width: w, height: b.height };
}
/** Move her window so that walking's view of it is at (x, y) */
function walkMove(x: number, y: number): void {
    if (!pet || pet.isDestroyed()) return;
    const b = pet.getBounds();
    movePet(x - (b.width - Math.min(b.width, bodyWidth())) / 2, y);
}

/** How much of the screen is under its work area's bottom (px): the Dock's height there, 0 when it is hidden or at a side */
function dockUnder(d: Electron.Display): number {
    return fakeDock ?? Math.max(0, d.bounds.y + d.bounds.height - (d.workArea.y + d.workArea.height));
}
/** Tests: a Dock this tall under the bottom of the screen (the test machine has none); null: the screen's own */
let fakeDock: number | null = null;
/** Her window's level just now (see levelPet) */
let petLevel: "floating" | "status" = "floating";
/**
 * Sitting on the edge of the bottom of the screen (from sitting down until she is on her feet again), her legs hang
 * down in front of the Dock: her window goes above the Dock's level meanwhile (macOS draws the Dock over "floating"
 * windows), and back to "floating" after. On the floor there (all of her over the line), or with no Dock under her, it
 * stays (shared/ledge.ts overDock). `again`: set it even if it seems set (Chromium puts its own level back when it
 * shows a window).
 */
function levelPet(again = false): void {
    if (!pet || pet.isDestroyed()) return;
    const want = overDock(perch?.kind === "ground" && (ledge?.legsDown() ?? false), dockUnder(displayUnderPet())) ? "status" : "floating";
    if (want === petLevel && !again) return;
    if (want !== petLevel) console.log(`[坐窗沿] 她的窗口${want === "status" ? "放到程序坞上面（坐在屏幕底，腿垂在程序坞前面）" : "回到平常的层级"}`);
    petLevel = want;
    pet.setAlwaysOnTop(true, want);
}

/**
 * Size the pet window to the model she wears (as last measured) and the size preset, keeping her feet where they
 * are, and tell her what part of the scene to show. Waits while she is carried or falling, or goes after (or with) a
 * window that moves.
 */
function applyFit(): void {
    if (!pet) return;
    // (whenever she may need more or less room under her feet: whether that is in front of the Dock)
    levelPet();
    if (fitRetry) clearTimeout(fitRetry);
    fitRetry = null;
    // walked up to you: her window holds the whole walk; it takes its own size again when she is back
    if (approach?.active) return;
    if (dragging || fall || glide || byHand || lift) {
        fitRetry = setTimeout(applyFit, 400);
        return;
    }
    const b = pet.getBounds();
    const workArea = screen.getDisplayMatching(b).workArea;
    // sitting on a window's edge, her legs hang under the line she stood on: room for them below her feet, and to
    // her sides for what hangs from her hips and lies out along the edge
    const hung = hangBelow(fitPetWindow(currentExtent(), SIZE_PRESETS[config.size], workArea), ledge?.hang() ?? 0, ledge?.wide() ?? 0);
    // on her wand (from calling it up until she is down from it): room over her for the hop up, and to her sides for
    // the wand, its flowers and the petals
    const rod = ledge?.rod() ?? null;
    const fit = rod ? roomAround(hung, rod.up, rod.half) : hung;
    // asked for once (room for her skirt coming or going), whether or not the size changes; and she sits where she
    // sits: the wider window may reach past the edge of the screen (the end of her wand too)
    const keepMiddle = fitKeepsMiddle || walkRoom || (ledge?.hang() ?? 0) > 0 || !!rod;
    fitKeepsMiddle = false;
    const sameFrame = JSON.stringify(fit.frame) === JSON.stringify(petFrame);
    petFrame = fit.frame;
    if (fit.width === b.width && fit.height === b.height) {
        if (!sameFrame) {
            pet.webContents.send("pet:frame", petFrame);
            metrics = { ...metrics, footRatio: footRatioOf(petFrame) };
        }
        return;
    }
    console.log(`[fit] window ${b.width}x${b.height} → ${fit.width}x${fit.height} to show the whole model`);
    const footX = b.x + b.width / 2;
    const footY = b.y + b.height * metrics.footRatio;
    fitJumpUntil = Date.now() + 500;
    pet.webContents.send("pet:frame", petFrame);
    // a window grown around wide wings near the edge of the screen moves in, so the screen does not cut them off;
    // room for a dance doesn't move her (an arm may go past the edge for a moment)
    let x = Math.round(footX - fit.width / 2);
    if (fit.width <= workArea.width && !idle?.extent() && !keepMiddle) x = Math.min(Math.max(x, workArea.x), workArea.x + workArea.width - fit.width);
    // `|| 0`: never -0 (setBounds refuses it)
    pet.setBounds({ x: x || 0, y: Math.round(footY - fit.height * footRatioOf(petFrame)) || 0, width: fit.width, height: fit.height });
    // Where her feet are in the new window is known from its frame. Her page says so too, a moment later; until then
    // the old share would be wrong for the new height, and a second size change in that moment (room under her feet
    // given and taken back at once) would put her feet somewhere else.
    metrics = { ...metrics, footRatio: footRatioOf(petFrame) };
}

/** The pet measured the model she wears (posed, with what is hidden left out) */
function noteExtent(raw: unknown): void {
    const path = config.currentModel;
    if (!path || !isModelExtent(raw)) return;
    if (extentChanged(config.modelExtents[path] ?? null, raw)) {
        config.modelExtents[path] = { top: raw.top, bottom: raw.bottom, radius: raw.radius, body: raw.body };
        saveConfigSoon();
    }
    applyFit();
}

function reloadPet(): void {
    lastStatus = null;
    settledOnce = false;
    lastParts = null;
    panel?.webContents.send("status", null);
    partsWin?.webContents.send("parts:refresh");
    // the new page starts standing: no room under her feet for legs that hang
    // (on her wand, the new page starts without it: she comes down once it has started, from where her feet are)
    if (perch?.kind === "wand") perch = null;
    ledge?.reset();
    applyFit(); // another model: the size it had last time (or the preset)
    pet?.webContents.reload();
    // the home shows the same her (clothes, render style, physics)
    home?.reloadModel();
}


// ---------- falling, landing, standing on windows ----------

/** Other apps' windows (macOS), for landing on them */
const watcher = new WindowWatcher(process.pid);
/** What she stands on; null while in the air or not known yet */
let perch: Perch | null = null;
let dragging = false;
let dragStartedAt = 0;
/** When the page last reported the mouse moving during a drag */
let lastDragMoveAt = 0;
/** Snapshots in a row that saw the mouse button up during a drag */
let buttonUpSnapshots = 0;
let dragSamples: { t: number; x: number; y: number }[] = [];
let fall: {
    x: number;
    y: number;
    vx: number;
    vy: number;
    last: number;
    timer: NodeJS.Timeout;
    cause: FallCause;
    /** Where the fall started */
    fromX: number;
    fromY: number;
    /** She has really left the ground, and the pet has been told (she lifts her arms and draws her feet up) */
    aloft: boolean;
    /** A window she does not land on: the one she hops down from, in front of it (geometry.ts findLanding) */
    skip?: number;
    /**
     * Let go while her legs still hang from sitting on a window's edge (she was not lifted clear of it): how far
     * under the top of her window her seat is (px). A window's top her seat comes down on, with her legs in front of
     * it, takes her back sitting (main/ledge.ts catchable); `seatFrom`: where the search for one starts.
     */
    seat?: number;
    seatFrom?: number;
    /** The window she was on when the fall started (to tell her own platform from the rest); none: the ground, or the air */
    fromId?: number;
} | null = null;
/** Waiting for this fall to end: true when she landed, false when it was cut short (carried off, hidden) */
let landWaiters: ((landed: boolean) => void)[] = [];
/** Sliding along the edge she sits down on (see slideBy) */
let slide: NodeJS.Timeout | null = null;
/** Why she falls: let go after being carried or clicked, the window she stood on went away, settling down, or she hopped
 *  down off a window to walk further */
type FallCause = "drop" | "gone" | "settle" | "hop";
let glide: { x: number; y: number; tx: number; ty: number; timer: NodeJS.Timeout } | null = null;
/**
 * The window she is on, in your hand (see carriedByHand): she goes with the pointer, read every 16 ms, from where the
 * window list last put her (`at`, with the pointer then at `cursor`). Each new look at the list puts her right again.
 * `off`: how far she still is from there (catching up with the window, or put right by a look at the list), made up
 * over a few steps (HAND_CATCH) instead of in one jump. Meanwhile nothing new starts on her (a walk, sitting down,
 * a visit: their `free`), as while you carry her yourself.
 */
let byHand: { at: Point; cursor: Point; off: Point; timer: NodeJS.Timeout } | null = null;
/** Going with the pointer, what she is still off by is left at this share every 16 ms */
const HAND_CATCH = 0.5;
/** The pointer when the window list was last read; whether the left button was down then (null: not known) */
let cursorAtLook: Point | null = null;
let buttonAtLook: boolean | null = null;
/** Tests: the left button as the window list would tell it, with a pretend cursor */
let fakeButton: boolean | null = null;
/** Reported by the pet: feet position as a fraction of the window height, and scene units per screen pixel */
let metrics = { footRatio: 0.972, worldPerPx: 0.038 };
let settledOnce = false;

const MAX_FALL_SPEED = 3200; // px/s
/**
 * She is shown falling (arms out, feet drawn up) only once she has moved this far. A fall that lands where she
 * already stands (settling after the screens changed, after being shown again) must not make her flinch: around
 * login and waking, macOS can report screen changes many times in a row, and every one of them made her lift her
 * arms and put them down again, like a twitch.
 */
const AIR_PX = 3;
/** Falls without being carried in this window (ms) and how many of them are worth a line in the log */
const FALL_BURST_MS = 30_000;
const FALL_BURST = 5;
let recentFalls: number[] = [];

/**
 * Move the pet window and tell it where it is now (it replays the movement in the scene for the physics). `jump`: put
 * there at once, not moved there (her page lets neither her clothes nor a seat under her feel it).
 */
function movePet(x: number, y: number, jump = false): void {
    if (!pet || !Number.isFinite(x) || !Number.isFinite(y)) return;
    // `|| 0`: just left of 0 rounds to -0, which setPosition refuses (an uncaught error in the main process)
    const ix = Math.round(x) || 0;
    const iy = Math.round(y) || 0;
    pet.setPosition(ix, iy);
    pet.webContents.send("pet:pos", { x: ix, y: iy, ...(jump ? { jump: true } : {}) });
}
/** Same gravity as the physics in the scene (98 units/s²), converted to screen pixels */
const gravityPx = (): number => 98 / Math.max(0.005, metrics.worldPerPx);
const footOffset = (): number => (pet ? pet.getBounds().height * metrics.footRatio : 0);

function displayUnderPet(): Electron.Display {
    const b = pet!.getBounds();
    return screen.getDisplayNearestPoint({ x: Math.round(b.x + b.width / 2) || 0, y: Math.round(b.y + b.height / 2) || 0 });
}

/**
 * Carrying and falling write one line each to the terminal (npm run dev shows it), so a user's log tells where a drop
 * went wrong on their machine: how the drag ended, where the fall started, and what she landed on.
 */
function logDrop(message: string): void {
    console.log(`[drop] ${message}`);
}
const describeWindow = (w: Rect): string => `${Math.round(w.x)},${Math.round(w.y)} ${Math.round(w.width)}x${Math.round(w.height)}`;

/** On her own platform: it is always in front and only you move it, so the window list need not be watched for it */
const onPlatform = (): boolean => perch?.kind === "window" && isPlatformId(perch.id);

/** Poll the window list only while it matters: carried, falling, or standing on a window (not her own platform) */
function updateWatcher(): void {
    const want = config.dropToSurface && !!pet && !hidden && (dragging || !!fall || (perch?.kind === "window" && !onPlatform()));
    if (!want) watcher.stop();
    // falling needs fresh data; standing on a window only needs to notice it moving (the glide smooths the steps)
    // while carried, it also tells us when the mouse button comes up (in case the page misses the release)
    // sitting on its edge she rides it: looked at more often, so she is not left sitting in the air for long when it
    // starts to move or closes. And whichever window she is on is looked at many times a second while it moves: she
    // stays on it as it is dragged, and a window shaken to and fro is seen to go both ways
    else watcher.start(dragging ? 150 : fall ? 150 : ledge?.active ? SEATED_LOOK_MS : 400, !dragging && !fall && perch?.kind === "window" ? perch.id : 0);
}

function stopFall(): void {
    // carried, falling, hidden, put back in the corner: a walk on the desktop stops too
    if (walker?.walking) walker.stop("被拎起来、掉下去、藏起来或回到角落");
    approach?.abort("被拎起来、掉下去、藏起来或回到角落");
    if (fall) clearInterval(fall.timer);
    fall = null;
    if (slide) clearInterval(slide);
    slide = null;
    for (const done of landWaiters.splice(0)) done(false);
    if (glide) clearInterval(glide.timer);
    glide = null;
    stopByHand();
    stopLift();
    if (walk) clearInterval(walk);
    walk = null;
}

let walk: NodeJS.Timeout | null = null;
/** Bedtime: she comes over to the middle of the screen she stands on (only along the bottom of the screen) */
function comeOver(): void {
    if (!pet || hidden || dragging || fall || walk) return;
    // she walks over (turned sideways, stepping) when she may walk about; otherwise the old slide along the bottom
    if (walker && config.life.walk.enabled) {
        void walker.toMiddle();
        return;
    }
    if (perch?.kind !== "ground") return;
    // sitting there: on her feet first
    if (ledge?.active) {
        void ledge.standUp("该睡觉了，走到屏幕中间来").then((up) => {
            if (up) comeOver();
        });
        return;
    }
    const b = pet.getBounds();
    const area = displayUnderPet().workArea;
    const from = b.x;
    const to = Math.round(area.x + (area.width - b.width) / 2);
    if (Math.abs(to - from) < 40) return;
    // an unhurried, eased slide: about 500 px a second
    const ms = Math.min(3000, Math.max(700, (Math.abs(to - from) / 500) * 1000));
    const start = Date.now();
    walk = setInterval(() => {
        if (!pet || dragging || fall) {
            if (walk) clearInterval(walk);
            walk = null;
            return;
        }
        const t = Math.min(1, (Date.now() - start) / ms);
        const e = t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2;
        movePet(from + (to - from) * e, b.y);
        if (t >= 1) {
            if (walk) clearInterval(walk);
            walk = null;
        }
    }, 16);
}

/** Let her fall from where she is, with an initial velocity (a throw); `skip`: a window she passes in front of */
function startFall(vx = 0, vy = 0, cause: FallCause = "settle", skip?: number): void {
    if (!pet || hidden || dragging) {
        logDrop(`not falling: ${!pet ? "no window" : hidden ? "she is hidden" : "still carried"}`);
        return;
    }
    const fromId = perch?.kind === "window" ? perch.id : undefined;
    stopFall();
    perch = null;
    const [x, y] = pet.getPosition() as [number, number];
    const display = displayUnderPet();
    const known = watcher.latest;
    logDrop(
        `falling from feet y=${Math.round(y + footOffset())} (window ${x},${y}, speed ${Math.round(vx)},${Math.round(vy)}); ` +
            `ground y=${display.workArea.y + display.workArea.height} on display ${display.id} (bounds ${describeWindow(display.bounds)}); ` +
            `${known ? `${known.length} other windows known` : "window list not read yet"}`
    );
    fall = {
        x,
        y,
        vx,
        vy,
        last: Date.now(),
        timer: setInterval(stepFallSafely, 16),
        cause,
        fromX: x,
        fromY: y,
        aloft: false,
        ...(skip !== undefined ? { skip } : {}),
        ...(fromId !== undefined ? { fromId } : {})
    };
    // let go from your hand with her legs still hanging from where she sat: the edge may take her back
    const seat = pet.getBounds().height * footRatioOf(petFrame);
    if (cause === "drop" && ledge && footOffset() - seat > 2) {
        fall.seat = seat;
        fall.seatFrom = y + seat - CATCH_SLACK_PX;
    }
    updateWatcher();
    if (cause !== "drop") {
        const now = Date.now();
        recentFalls = [...recentFalls.filter((t) => now - t < FALL_BURST_MS), now];
        if (recentFalls.length === FALL_BURST) logDrop(`${FALL_BURST} falls in ${FALL_BURST_MS / 1000} s without being carried: something keeps making her settle`);
    }
}

/** A fall step that fails would leave her hanging in the air: log it and stop instead of failing every 16 ms */
function stepFallSafely(): void {
    try {
        stepFall();
    } catch (err) {
        logDrop(`fall stopped by an error: ${err instanceof Error ? err.stack ?? err.message : String(err)}`);
        stopFall();
        pet?.webContents.send("pet:land", 0);
    }
}

function stepFall(): void {
    if (!pet || !fall) return;
    const now = Date.now();
    const dt = Math.min(0.05, (now - fall.last) / 1000);
    fall.last = now;
    const b = pet.getBounds();
    const fo = footOffset();
    const display = displayUnderPet();
    fall.vy = Math.min(fall.vy + gravityPx() * dt, MAX_FALL_SPEED);
    fall.vx *= Math.exp(-1.5 * dt);
    let nx = fall.x + fall.vx * dt;
    let ny = fall.y + fall.vy * dt;
    // stay on this display: bounce softly off its sides, and do not fly above its top
    const minX = display.bounds.x - b.width / 2;
    const maxX = display.bounds.x + display.bounds.width - b.width / 2;
    if (nx < minX || nx > maxX) {
        nx = Math.min(maxX, Math.max(minX, nx));
        fall.vx = -fall.vx * 0.3;
    }
    const minY = display.workArea.y - fo * 0.3;
    if (ny < minY) {
        ny = minY;
        fall.vy = Math.max(0, fall.vy);
    }
    // her seat comes down on a window's top while her legs hang in front of it: she is sitting on its edge again
    if (fall.seat !== undefined && ledge) {
        const seat = fall.seat;
        const on = findLanding({
            centerX: nx + b.width / 2,
            fromFootY: fall.seatFrom ?? fall.y + seat,
            toFootY: ny + seat,
            footOffset: seat,
            windows: watcher.latest ?? [],
            workArea: display.workArea,
            screenTop: display.bounds.y
        });
        fall.seatFrom = ny + seat;
        if (on?.perch.kind === "window" && ledge.catchable(on.perch.bounds, nx + b.width / 2, display.workArea.y + display.workArea.height)) {
            const speed = fall.vy;
            const cause = fall.cause;
            const landed = landWaiters.splice(0);
            stopFall();
            perch = on.perch;
            const own = isPlatformId(on.perch.id);
            logDrop(`let go with her legs still in front of ${own ? "her platform" : `a window (${describeWindow(on.perch.bounds)})`}: she is back on its edge, seat y=${on.footY}`);
            movePet(nx, on.footY - seat);
            // (a small bounce: she lands on her seat, not on her feet; what she says about being put back is hers to
            // choose once she sits: main/ledge.ts)
            pet.webContents.send("pet:land", speed * 0.35, { on: "window", cause, seated: true, ...(own ? { own } : {}) });
            if (cause === "drop") platform?.putDown(own);
            updateWatcher();
            if (cause === "drop" || !config.walkSpot) walker?.noteSpot();
            walker?.landed("window");
            ledge.caught();
            for (const done of landed) done(true);
            return;
        }
    }
    let landing = findLanding({
        centerX: nx + b.width / 2,
        fromFootY: fall.y + fo,
        toFootY: ny + fo,
        footOffset: fo,
        windows: watcher.latest ?? [],
        workArea: display.workArea,
        screenTop: display.bounds.y,
        ...(fall.skip !== undefined ? { skip: fall.skip } : {})
    });
    // hanging straight from your hand her legs are longer than when she sits: over a window that is low on the screen
    // her feet are at the bottom of it before her seat is back on the edge. The edge takes her all the same (her legs
    // fold as she sits down): the fall goes on until her seat is there
    if (landing && fall.seat !== undefined && ledge) {
        const ahead = findLanding({
            centerX: nx + b.width / 2,
            fromFootY: ny + fall.seat,
            toFootY: ny + fo,
            footOffset: fall.seat,
            windows: watcher.latest ?? [],
            workArea: display.workArea,
            screenTop: display.bounds.y
        });
        if (ahead?.perch.kind === "window" && ledge.catchable(ahead.perch.bounds, nx + b.width / 2, display.workArea.y + display.workArea.height)) landing = null;
    }
    if (landing) {
        const speed = fall.vy;
        const cause = fall.cause;
        const fromId = fall.fromId;
        const landed = landWaiters.splice(0);
        stopFall();
        perch = landing.perch;
        const onOwn = landing.perch.kind === "window" && isPlatformId(landing.perch.id);
        if (onOwn) logDrop(`landed on her platform, feet y=${landing.footY}`);
        else if (landing.perch.kind === "window") {
            const w = landing.perch.bounds as ScreenWindow;
            logDrop(`landed on top of a window of ${w.app ? `"${w.app}"` : "an unnamed app"} (${describeWindow(w)}), feet y=${landing.footY}`);
        } else logDrop(`landed on the bottom of the screen, feet y=${landing.footY}`);
        movePet(nx, landing.footY - fo);
        // (what she says goes by what she landed on; fallen because it went away, by what she fell from)
        const own = cause === "gone" ? fromId !== undefined && isPlatformId(fromId) : onOwn;
        pet.webContents.send("pet:land", speed, { on: landing.perch.kind === "window" ? "window" : "ground", cause, ...(own ? { own } : {}) });
        if (cause === "drop") platform?.putDown(onOwn);
        updateWatcher();
        // where you put her down is her own spot (she walks back to it); a hop off a window goes on walking
        if (cause === "drop" || !config.walkSpot) walker?.noteSpot();
        walker?.landed(landing.perch.kind === "window" ? "window" : "ground");
        for (const done of landed) done(true);
        return;
    }
    fall.x = nx;
    fall.y = ny;
    if (!fall.aloft && Math.hypot(nx - fall.fromX, ny - fall.fromY) >= AIR_PX) {
        fall.aloft = true;
        pet.webContents.send("pet:air", true);
    }
    movePet(nx, ny);
}

/** Going after the window she is on, she goes this share of the rest of the way every 16 ms */
const GLIDE_SHARE = 0.5;

/** Move smoothly to follow the window she stands on (the window list only arrives a few times a second) */
function glideTo(tx: number, ty: number): void {
    if (!pet) return;
    if (glide) {
        glide.tx = tx;
        glide.ty = ty;
        return;
    }
    const [x, y] = pet.getPosition() as [number, number];
    glide = {
        x,
        y,
        tx,
        ty,
        timer: setInterval(() => {
            const g = glide;
            if (!pet || !g) return;
            g.x += (g.tx - g.x) * GLIDE_SHARE;
            g.y += (g.ty - g.y) * GLIDE_SHARE;
            const { tx: gx, ty: gy } = g;
            const done = Math.abs(gx - g.x) < 0.5 && Math.abs(gy - g.y) < 0.5;
            movePet(done ? gx : g.x, done ? gy : g.y);
            if (!done) return;
            // there: done, unless meanwhile she was given somewhere further to go, and then she goes on from here.
            // (a look at the window list that a test sends through the debugger runs at whatever function is called
            // next, even in the middle of this step: during movePet, or during clearInterval below. So nothing is
            // called between this look at where she is going and letting go of the glide: a look that comes after
            // starts a glide of its own, while one that came before, left on this glide, would be lost.)
            if (g.tx !== gx || g.ty !== gy) {
                g.x = gx;
                g.y = gy;
                return;
            }
            if (glide === g) glide = null;
            clearInterval(g.timer);
        }, 16)
    };
}

/**
 * Slide her sideways by `dx` px over `ms`, eased: sitting down near a window's corner she ends up a little further
 * along its edge, where her hips and the hand beside them fit. Steps are relative, so the window under her moving
 * meanwhile (she is carried along) does not undo it.
 */
function slideBy(dx: number, ms: number): void {
    if (!pet || !Number.isFinite(dx) || Math.abs(dx) < 1) return;
    if (slide) clearInterval(slide);
    const start = Date.now();
    let done = 0;
    slide = setInterval(() => {
        const t = Math.min(1, (Date.now() - start) / Math.max(1, ms));
        if (!pet || pet.isDestroyed() || hidden || dragging || fall) {
            if (slide) clearInterval(slide);
            slide = null;
            return;
        }
        const want = Math.round(dx * t * t * (3 - 2 * t));
        if (want !== done) {
            // (going with the window in your hand, or after it: the slide goes on top of that)
            if (byHand) byHand.at.x += want - done;
            else if (glide) glide.tx += want - done;
            else {
                const [x, y] = pet.getPosition() as [number, number];
                movePet(x + (want - done), y);
            }
            done = want;
        }
        if (t >= 1) {
            if (slide) clearInterval(slide);
            slide = null;
        }
    }, 16);
}

/**
 * Down off the window she stands on, to the bottom of the screen (her stage for a dance is only there): a small hop,
 * then she falls in front of that window, and of any other she would land on on the way. true once she stands on the
 * bottom of the screen.
 */
async function hopToGround(): Promise<boolean> {
    for (let hops = 0; hops < 6; hops++) {
        if (!pet || pet.isDestroyed() || hidden || dragging) return false;
        // already on her way down (hopped off her wand, say): from wherever she lands
        if (fall) {
            if (!(await new Promise<boolean>((resolve) => landWaiters.push(resolve)))) return false;
            continue;
        }
        if (perch?.kind === "ground") return true;
        if (perch?.kind !== "window" || !config.dropToSurface) return false;
        const from = perch.id;
        logDrop("hopping down in front of the window she stood on, to the bottom of the screen");
        // (the fall first: starting one ends whatever fall was going, and tells those who waited for that one)
        startFall(0, -300, "hop", from);
        if (!fall) return false;
        if (!(await new Promise<boolean>((resolve) => landWaiters.push(resolve)))) return false;
    }
    return perch?.kind === "ground";
}

/**
 * Floating up onto her own platform (main/platform.ts asks, when she has been down from it long enough, or it just came
 * out, or you called her): upright, eased, a little over its top and softly down onto it. Where it is is looked at every
 * step, so dragged meanwhile she goes where it goes. Anything that moves her otherwise (picked up, hidden, a fall) ends it.
 */
let lift: { from: Point; start: number; ms: number; timer: NodeJS.Timeout } | null = null;

function stopLift(): void {
    if (!lift) return;
    clearInterval(lift.timer);
    lift = null;
}

/** Up onto her platform now; false: not now (she is busy, or there is no platform). Sitting, she gets up first */
function liftToPlatform(): boolean {
    if (!pet || pet.isDestroyed() || hidden || tuckedAway || dragging || fall || lift || byHand || !config.dropToSurface) return false;
    const slab = platform?.slab();
    if (!slab || onPlatform()) return false;
    if (ledge?.active) {
        if (ledge.busy) return false;
        void ledge.standUp("回自己的台子上").then((stood) => {
            if (stood) liftToPlatform();
        });
        return true;
    }
    if (walker?.walking) walker.stop("回自己的台子上");
    stopFall();
    perch = null;
    updateWatcher();
    const [x, y] = pet.getPosition() as [number, number];
    const b = pet.getBounds();
    const to = liftTarget(slab, b.x + b.width / 2, b.width, footOffset());
    lift = { from: { x, y }, start: Date.now(), ms: liftMs(Math.hypot(to.x - x, to.y - y)), timer: setInterval(stepLift, 16) };
    logDrop(`floating up onto her platform (feet y=${Math.round(y + footOffset())} → ${slab.y}, ${lift.ms} ms)`);
    return true;
}

function stepLift(): void {
    if (!lift) return;
    const slab = platform?.slab();
    if (!pet || pet.isDestroyed() || hidden || dragging || !slab) {
        // the platform was put away under her on the way: she comes down where she is
        stopLift();
        if (pet && !pet.isDestroyed() && !hidden && !dragging) startFall(0, 0, "settle");
        return;
    }
    const b = pet.getBounds();
    const fo = footOffset();
    const to = liftTarget(slab, lift.from.x + b.width / 2, b.width, fo);
    const t = (Date.now() - lift.start) / lift.ms;
    const at = liftAt(lift.from, to, t);
    movePet(at.x, at.y);
    if (t < 1) return;
    // on it
    stopLift();
    perch = { kind: "window", id: PLATFORM_ID, bounds: { ...slab } };
    pet.webContents.send("pet:land", 140, { on: "window", cause: "settle", own: true });
    updateWatcher();
    walker?.noteSpot();
    walker?.landed("window");
    const name = platform?.name();
    if (name) chat?.noteDoing({ text: `回到了自己的${name}上`, group: "在桌面上" });
}

/**
 * Her lycoris wand (「她的台子」→「法杖」, main/platform.ts says when): she calls it up where she is and hops onto it.
 * Her window stays where it is (it only grows over her and to her sides for it); from then on she is on her wand,
 * not on a window or the bottom of the screen: carried, she takes it along; let go, she stays where you leave her.
 * false: not now (busy, or she can't sit on it). Sitting somewhere else, she gets up first.
 */
function wandUp(): boolean {
    if (!pet || pet.isDestroyed() || hidden || tuckedAway || dragging || fall || lift || byHand || glide || !ledge || !wand?.loaded) return false;
    if (perch?.kind === "wand" || approach?.active || idle?.extent()) return false;
    if (ledge.active) {
        if (ledge.busy) return false;
        void ledge.standUp("召唤法杖").then((stood) => {
            if (stood) wandUp();
        });
        return true;
    }
    if (walker?.walking) walker.stop("召唤法杖");
    const was = perch;
    perch = { kind: "wand" };
    const area = displayUnderPet().workArea;
    if (!ledge.sitOnWand({ left: area.x, right: area.x + area.width })) {
        perch = was;
        return false;
    }
    logDrop("calling up her wand where she is, and hopping onto it");
    updateWatcher();
    return true;
}

/**
 * Off her wand now: her page sent it away and she hopped down to where her feet were, or it could not keep it (it
 * started again, or would not have her on it). She is in the air there: she comes down (松手后落下 off: she stays)
 */
function offWand(): void {
    if (perch?.kind !== "wand") return;
    perch = null;
    updateWatcher();
    if (config.dropToSurface) startFall(0, 0, "settle");
    else walker?.noteSpot();
}

/** Off her wand at once, nothing of it left (back to the corner, through a door): where her feet are, in the air */
function dropWand(why: string): void {
    if (perch?.kind !== "wand") return;
    ledge?.letGo(why);
    perch = null;
    updateWatcher();
}

function stopByHand(): void {
    if (!byHand) return;
    clearInterval(byHand.timer);
    byHand = null;
}

/** She goes with the pointer from `at` (where the window list puts her, the pointer then at `cursor`) */
function followHand(at: Point, cursor: Point): void {
    if (!pet) return;
    if (glide) clearInterval(glide.timer);
    glide = null;
    const c = cursorPoint();
    const [px, py] = pet.getPosition() as [number, number];
    const off = { x: px - (at.x + c.x - cursor.x), y: py - (at.y + c.y - cursor.y) };
    if (byHand) {
        byHand.at = at;
        byHand.cursor = cursor;
        byHand.off = off;
    } else byHand = { at, cursor, off, timer: setInterval(handStep, 16) };
    handStep();
}

function handStep(): void {
    if (!byHand) return;
    if (!pet || pet.isDestroyed() || hidden || dragging || fall || perch?.kind !== "window") return stopByHand();
    const off = byHand.off;
    off.x = Math.abs(off.x) < 1 ? 0 : off.x * HAND_CATCH;
    off.y = Math.abs(off.y) < 1 ? 0 : off.y * HAND_CATCH;
    const c = cursorPoint();
    const x = Math.round(byHand.at.x + c.x - byHand.cursor.x + off.x);
    const y = Math.round(byHand.at.y + c.y - byHand.cursor.y + off.y);
    const [px, py] = pet.getPosition() as [number, number];
    if (x !== px || y !== py) movePet(x, y);
}

watcher.onUpdate = (windows: ScreenWindow[]): void => {
    const cursor = cursorPoint();
    const hand = cursorAtLook ? { x: cursor.x - cursorAtLook.x, y: cursor.y - cursorAtLook.y } : null;
    cursorAtLook = { x: cursor.x, y: cursor.y };
    if (!pet || hidden || dragging || fall || perch?.kind !== "window") return stopByHand();
    const b = pet.getBounds();
    // (where she is going, if she is still being slid after it: where she is on the window is counted from there, or
    // a window that moves faster than she follows would seem to have left her behind, off its end)
    const base = byHand ? byHand.at : glide ? { x: glide.tx, y: glide.ty } : { x: b.x, y: b.y };
    // sitting on its edge she needs a little of it to each side: a window that got narrower moves her along
    const update = updatePerch(perch, windows, base.x + b.width / 2, ledge?.needs() ?? 0);
    if (update.kind === "fall") {
        stopByHand();
        logDrop(onPlatform() ? "her platform was put away, or she is off its end" : "the window she stood on moved away, closed or got covered");
        startFall(0, 0, "gone");
        return;
    }
    perch = update.perch;
    const to = { x: base.x + update.dx, y: base.y + update.dy };
    // her own platform, which you move with the mouse: she goes with it at once, as if she were part of it
    if (onPlatform()) {
        stopByHand();
        if (!update.dx && !update.dy) return;
        if (walker?.walking) return walker.shift(update.dx, update.dy);
        if (glide) {
            glide.x += update.dx;
            glide.y += update.dy;
            glide.tx += update.dx;
            glide.ty += update.dy;
        }
        movePet(b.x + update.dx, b.y + update.dy);
        return;
    }
    // the window in your hand: she goes with the pointer until you let go of it, or it goes otherwise than the pointer
    const down = fakeCursor ? fakeButton : buttonAtLook;
    if (!walker?.walking && hand && carriedByHand({ x: update.dx, y: update.dy }, hand, down, !!byHand)) return followHand(to, cursor);
    if (byHand) {
        stopByHand();
        // (from where the pointer took her to where the window is)
        glideTo(to.x, to.y);
        return;
    }
    if (update.dx || update.dy) {
        // walking along it: the walk carries the window's move along
        if (walker?.walking) {
            walker.shift(update.dx, update.dy);
            return;
        }
        glideTo(to.x, to.y);
    }
};

/** Drop onto whatever is below her now (start-up, after showing her again, after the option is switched on) */
async function settle(): Promise<void> {
    // (on her wand nothing is under her to drop onto: she stays on it where she is)
    if (!config.dropToSurface || !pet || hidden || dragging || fall || perch?.kind === "wand") return;
    logDrop("settling onto whatever is below her");
    watcher.start(200);
    await watcher.fresh(800);
    startFall();
}

/** Let go of her: carried somewhere (or caught mid-air), she falls from there, keeping the speed of the throw */
function finishDrag(moved: boolean, how: string): void {
    if (!dragging) return;
    const origin = dragOrigin;
    dragOrigin = null;
    dragging = false;
    // let go over one of the doors to her rooms: she goes in there instead of dropping
    const went = doors?.letGo(moved ? cursorPoint() : null) ?? null;
    // where her feet were: picked up in mid-step her window was wider than it will be when she comes out
    const feet = origin ? { x: origin.win[0]! + origin.size[0]! / 2, y: origin.win[1]! + origin.size[1]! * metrics.footRatio } : null;
    if (went) return goInThroughDoor(went.room.path, went.room.name, went.inside, feet, how);
    // carried on her wand: she stays on it where you let go, sitting (it floats where you leave it)
    if (perch?.kind === "wand") {
        logDrop(`let go (${how}) on her wand: she stays sitting on it there`);
        updateWatcher();
        if (moved) walker?.noteSpot();
        return;
    }
    logDrop(`let go (${how}), ${moved ? "carried" : "only clicked"}${config.dropToSurface ? "" : "; 松手后落下 is off, so she stays there"}`);
    if (config.dropToSurface && (moved || !perch)) {
        const v = moved ? releaseVelocity() : { vx: 0, vy: 0 };
        startFall(v.vx, v.vy, moved ? "drop" : "settle");
    } else {
        updateWatcher();
        if (moved) walker?.noteSpot();
    }
}

/**
 * Carried to the door of one of her rooms and let go: she gets smaller as she goes in through it, the door closes
 * behind her, and the home opens in that room. Her window goes back to where you picked her up, so she comes out of
 * her home there. If the room can't be opened after all, she is back on the desktop at once.
 */
function goInThroughDoor(room: string, name: string, inside: Point, from: Point | null, how: string): void {
    if (!pet || !home) return;
    logDrop(`let go (${how}) over the door to ${name}: she goes home`);
    const b = pet.getBounds();
    returnSpot = from;
    hidePet(true, { door: { x: inside.x - b.x, y: inside.y - b.y } });
    setTimeout(() => {
        void home?.enterByDoor(room).then((ok) => {
            if (ok) return;
            logDrop(`the room ${name} could not be opened: she stays on the desktop`);
            showPet();
        });
    }, DOOR_ENTER_MS + DOOR_CLOSE_MS);
}

/**
 * Carried, but the cursor has moved away from where she hangs and the page has sent no move for a while: the page
 * is no longer getting the mouse, so the button was let go without it noticing (seen on a Mac). Let go of her.
 * While the button really is held, every move of the mouse reaches the page and moves her along with it.
 */
function checkStuckDrag(cursor: Electron.Point, bounds: Electron.Rectangle): void {
    const now = Date.now();
    // the main process was busy (a window opening, say): the page's moves may still be waiting in line, look again
    const busy = now - lastStuckCheck > 150;
    lastStuckCheck = now;
    // while the doors' window opens her page can be slow to report the mouse (a new page starting up): wait longer
    if (busy || !dragging || !dragOrigin || now - lastDragMoveAt < (doors?.opening() ? 1500 : 300)) return;
    const ex = dragOrigin.win[0]! + cursor.x - dragOrigin.cursor.x;
    const ey = dragOrigin.win[1]! + cursor.y - dragOrigin.cursor.y;
    if (Math.hypot(ex - bounds.x, ey - bounds.y) < 24) return;
    finishDrag(true, "main: the cursor moved on without her");
    pet?.webContents.send("drag:cancel");
}

/**
 * macOS: the window-list helper also reports whether the left mouse button is down. If it has been up for two
 * snapshots in a row while she is still being carried, the release never reached the page: let go of her here.
 */
function noteMouseButton(down: boolean): void {
    if (!dragging || Date.now() - dragStartedAt < 250) return;
    buttonUpSnapshots = down ? 0 : buttonUpSnapshots + 1;
    if (buttonUpSnapshots < 2) return;
    finishDrag(true, "main: the system says the mouse button is up");
    pet?.webContents.send("drag:cancel");
}
// (a script that moves a pretend cursor presses with a pretend button too: what the system says of the real one is
// not about its drag)
watcher.onButton = (down) => {
    buttonAtLook = down;
    if (!fakeCursor) noteMouseButton(down);
};

/** Speed of the last 100 ms of a drag, for throwing her */
function releaseVelocity(): { vx: number; vy: number } {
    const now = Date.now();
    const recent = dragSamples.filter((s) => now - s.t <= 100);
    if (recent.length < 2) return { vx: 0, vy: 0 };
    const a = recent[0]!;
    const z = recent[recent.length - 1]!;
    const dt = Math.max(0.016, (z.t - a.t) / 1000);
    const clamp = (v: number, m: number): number => Math.max(-m, Math.min(m, v));
    return { vx: clamp((z.x - a.x) / dt, 1200), vy: clamp((z.y - a.y) / dt, 1500) };
}

/** Back to the bottom-right corner of the main screen (when she got lost) */
function resetPosition(): void {
    if (!pet) return;
    stopFall();
    // (on her wand: it is put away at once, and she stands in the corner)
    dropWand("回到屏幕右下角");
    const b = pet.getBounds();
    const { x, y } = defaultPetPosition(b, screen.getPrimaryDisplay().workArea);
    // (sent there in one jump: her page takes it as no movement, not as the window under her flung while she sits)
    fitJumpUntil = Date.now() + 500;
    movePet(x, y, true);
    perch = null;
    walker?.noteSpot();
    if (hidden) showPet();
    else void settle();
}

/** A screen was unplugged or rearranged: bring her back if she ended up off screen */
function ensureOnScreen(): void {
    if (!pet) return;
    const b = pet.getBounds();
    if (!isOnSomeDisplay(b, screen.getAllDisplays().map((d) => d.bounds))) return resetPosition();
    // the Dock or the work area may have changed: only when the bottom of the screen is no longer where her feet are
    if (hidden || perch?.kind !== "ground" || dragging || fall) return;
    const ground = displayUnderPet().workArea;
    if (!feetOnGround(b, ground)) void settle();
}

/** Her feet are on the bottom of this work area (to the pixel), as she left them when she landed */
function feetOnGround(b: Rect, workArea: Rect): boolean {
    return Math.abs(b.y + b.height * metrics.footRatio - (workArea.y + workArea.height)) <= 1.5;
}

/**
 * Screens change in bursts: waking the Mac, logging in, a monitor plugged in, the Dock and menu bar coming up. macOS
 * can even swap a display for a placeholder and back every few seconds while it sleeps or wakes. Each change used to
 * drop her onto the ground again at once. Now she waits until the screens have been quiet for a moment, then looks
 * once, and a display that only went away for a second has not moved her.
 */
const SCREENS_QUIET_MS = 2000;
let screensTimer: NodeJS.Timeout | null = null;
function screensChanged(what: string, display?: Electron.Display, changed?: string[]): void {
    const d = display ? ` display ${display.id} ${describeWindow(display.bounds)}, work area ${describeWindow(display.workArea)}` : "";
    console.log(`[screens] ${what}${d}${changed?.length ? ` (${changed.join(", ")})` : ""}`);
    if (screensTimer) clearTimeout(screensTimer);
    screensTimer = setTimeout(() => {
        screensTimer = null;
        platform?.screensChanged();
        ensureOnScreen();
        // (the Dock shown, hidden or resized: whether her legs hang in front of it)
        levelPet();
    }, SCREENS_QUIET_MS);
}

// ---------- hiding ----------

let hidden = false;
let hideTimer: NodeJS.Timeout | null = null;
/** The window no longer shows her: taken off screen, or (macOS) made fully transparent */
let tuckedAway = false;
/** The window was taken off screen (hide()) and has to be ordered back in */
let orderedOut = false;

/**
 * macOS: the pet is a panel (see createPetWindow), and a panel that is off screen while her full-screen home opens
 * and closes comes back pinned to the one desktop it reappears on: it no longer follows you to every desktop (tried
 * on the Mac: hiding it again with the "every desktop" setting re-applied, toggled, or a delay, all stay pinned; a
 * panel that is never taken off screen keeps following). So there she is never taken off screen: hiding makes the
 * window fully transparent and click-through, and she stops drawing as before. PHROLOVA_PET_TUCK=opacity does the
 * same elsewhere (tests).
 */
const tuckByOpacity = process.platform === "darwin" || process.env["PHROLOVA_PET_TUCK"] === "opacity";

/** Puts the faded-out window away once she has said goodbye */
function tuckPetAway(): void {
    if (!pet || pet.isDestroyed()) return;
    tuckedAway = true;
    // carried to a door at the top of the screen: back where you picked her up, for when she comes out again
    if (returnSpot) {
        // (carried in on her wand: it is gone when she comes out)
        dropWand("从门进家了");
        const b = pet.getBounds();
        movePet(Math.round(returnSpot.x - b.width / 2), Math.round(returnSpot.y - footOffset()));
        perch = null;
        returnSpot = null;
    }
    pet.setIgnoreMouseEvents(true, { forward: true });
    if (tuckByOpacity) {
        pet.setOpacity(0);
    } else {
        orderedOut = true;
        pet.hide();
    }
}

/** The window shows her again (she fades back in on "pet:show") */
function bringPetBack(): void {
    if (!pet || pet.isDestroyed()) return;
    tuckedAway = false;
    pet.setOpacity(1);
    // ordering a window back in is what pins the macOS panel, so only a window that really was taken off is
    if (orderedOut || !tuckByOpacity) {
        pet.showInactive();
        levelPet(true);
    }
    orderedOut = false;
}

/** `quiet`: she went home, so no goodbye line (the home greets you instead) */
/** When she was hidden (for how long she was away, when she comes back) */
let hiddenAt = 0;

/**
 * `how.away`: she walked off the screen herself (no goodbye either, but she is not at home).
 * `how.door`: she goes in through one of her doors (where in her window), getting smaller as she goes
 */
function hidePet(quiet = false, how: { away?: boolean; door?: Point } = {}): void {
    const away = !!how.away;
    const door = how.door ?? null;
    if (!pet || hidden) return;
    hidden = true;
    hiddenAt = Date.now();
    stopFall();
    updateWatcher();
    platform?.fade();
    pet.setIgnoreMouseEvents(true, { forward: true });
    pet.webContents.send("pet:hide", { quiet: quiet || away, away, door });
    // the pet says goodbye and fades out, then answers "pet:hidden-ready"; put it away anyway if it does not
    hideTimer = setTimeout(tuckPetAway, quiet || away ? 1000 : 2500);
}

/**
 * `how.fromHome`: she comes out of her home with you (you went out with her, or swiped to another desktop and she
 * followed you): not called back after being put away, so no line about how long she was gone
 */
function showPet(how: { fromHome?: boolean } = {}): void {
    // quitting: she has left (her name, the Dock icon or the shortcut must not bring her back)
    if (quitGuard.started) return;
    // she is at home (or stays home while you are on another desktop, or studies at her desk): go to her there
    if (home?.keepsHer()) {
        home.focus();
        return;
    }
    if (!pet) {
        createPetWindow();
        return;
    }
    if (!hidden) return;
    hidden = false;
    if (hideTimer) clearTimeout(hideTimer);
    hideTimer = null;
    bringPetBack();
    platform?.fade();
    pet.webContents.send("pet:show", { awayMs: hiddenAt ? Date.now() - hiddenAt : 0, fromHome: !!how.fromHome });
    // the window she stood on may have moved or closed meanwhile
    void settle();
    // she had walked off the screen: back to her spot
    walker?.shown();
}

function togglePet(): void {
    // studying on another desktop: the shortcut opens the corner window's input bar, and you stay where you are
    const corner = home?.miniWindow();
    if (corner) {
        corner.focus();
        corner.webContents.send("home:mini-talk");
        return;
    }
    if (hidden || !pet) showPet();
    else hidePet();
}

// ---------- menu bar icon and shortcut ----------

let tray: Tray | null = null;

function createTray(): void {
    try {
        tray = new Tray(createTrayIcon());
        tray.setToolTip("弗洛洛");
        // click: hide / bring back; right-click (or ⌃-click): the full menu
        tray.on("click", (e) => (e.ctrlKey ? popTrayMenu() : togglePet()));
        tray.on("right-click", () => popTrayMenu());
    } catch (err) {
        console.warn("[菜单栏] 没能创建菜单栏图标：", (err as Error).message);
    }
}

function popTrayMenu(): void {
    tray?.popUpContextMenu(Menu.buildFromTemplate(menuTemplate(true)));
}

let registeredShortcut: string | null = null;

function registerShortcut(): void {
    if (registeredShortcut) globalShortcut.unregister(registeredShortcut);
    registeredShortcut = null;
    const accelerator = config.hideShortcut.trim();
    if (!accelerator) return;
    try {
        if (globalShortcut.register(accelerator, togglePet)) registeredShortcut = accelerator;
        else console.warn(`[快捷键] ${accelerator} 被别的软件占用了，可以在 config.json 的 hideShortcut 里换一个`);
    } catch (err) {
        console.warn(`[快捷键] ${accelerator} 写法不对：`, (err as Error).message);
    }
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
        idleMotion: idle?.standingNote() ?? (config.idleMotion ? basename(config.idleMotion) : null),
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

// ---------- hide-parts window ----------

let partsWin: BrowserWindow | null = null;
/** The parts the pet found in the model it wears; null while it is loading */
let lastParts: ModelParts | null = null;

function openParts(): void {
    if (partsWin) {
        partsWin.show();
        partsWin.focus();
        return;
    }
    const width = 340;
    const height = 600;
    let x: number | undefined;
    let y: number | undefined;
    if (pet) {
        // Next to the pet, like the tuning panel: on its left if there is room, otherwise on its right
        const b = pet.getBounds();
        const area = screen.getDisplayMatching(b).workArea;
        x = b.x - width - 12 >= area.x ? b.x - width - 12 : Math.min(b.x + b.width + 12, area.x + area.width - width);
        y = Math.max(area.y, Math.min(b.y + b.height - height, area.y + area.height - height));
    }
    partsWin = new BrowserWindow({
        width,
        height,
        x,
        y,
        minWidth: 300,
        minHeight: 320,
        title: "隐藏部件 · 弗洛洛",
        useContentSize: true,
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
    partsWin.setAlwaysOnTop(true, "floating");
    partsWin.on("closed", () => {
        partsWin = null;
        pet?.webContents.send("pet:parts-blink", null);
    });
    if (process.env["PHROLOVA_DEBUG"]) {
        partsWin.webContents.on("console-message", (e) => console.log(`[parts:${e.level}] ${e.message}`));
    }
    if (process.env["ELECTRON_RENDERER_URL"]) {
        void partsWin.loadURL(process.env["ELECTRON_RENDERER_URL"] + "/parts.html");
    } else {
        void partsWin.loadFile(join(here, "../renderer/parts.html"));
    }
}

function partsState(): PartsWindowState {
    const path = config.currentModel;
    const entry = config.models.find((m) => m.path === path);
    const saved = partChoiceFor(config, path);
    return {
        modelName: path ? (entry?.name ?? basename(path)) : null,
        model: path ? lastParts : null,
        choice: lastParts ? cleanPartChoice(lastParts, saved) : saved
    };
}

/** Save which parts the current model hides and which of its switches are on, and apply them right away */
function setParts(raw: unknown): void {
    const path = config.currentModel;
    if (!path || !lastParts) return;
    const choice = cleanPartChoice(lastParts, raw && typeof raw === "object" ? raw : {});
    const own: ModelSettings = { ...(config.modelSettings[path] ?? {}) };
    if (choice.hidden.length > 0) own.hiddenParts = choice.hidden;
    else delete own.hiddenParts;
    if (choice.switchesOn.length > 0) own.switchesOn = choice.switchesOn;
    else delete own.switchesOn;
    if (choice.outfit) own.outfit = choice.outfit;
    else delete own.outfit;
    config.modelSettings[path] = own;
    pruneModelSettings();
    saveConfig();
    pet?.webContents.send("pet:parts", choice);
}

// ---------- 右键菜单 ----------

/** 胸部晃动: what moves the current model's chest, and how far the spring swings (saved per model) */
/** Save what moves one model's chest (the pet's menu and the workshop share it); the pet reloads if she wears it */
function saveChest(path: string, change: Pick<ModelSettings, "chest" | "chestStrength">): void {
    const own: ModelSettings = { ...(config.modelSettings[path] ?? {}), ...change };
    // the defaults are not stored
    if (own.chest === "auto") delete own.chest;
    if (own.chestStrength === "mid") delete own.chestStrength;
    config.modelSettings[path] = own;
    pruneModelSettings();
    saveConfig();
    if (path === config.currentModel) reloadPet();
}

function chestMenu(): Electron.MenuItemConstructorOptions[] {
    const path = config.currentModel;
    const now = chestFor(config, path);
    const save = (change: Pick<ModelSettings, "chest" | "chestStrength">): void => {
        if (path) saveChest(path, change);
    };
    return [
        // what the pet says is moving the chest right now (auto tells which one it picked)
        ...(lastStatus?.chest ? [{ label: `现在：${lastStatus.chest}`, enabled: false }, { type: "separator" as const }] : []),
        ...CHEST_MODES.map((m) => ({
            label: m.label,
            type: "radio" as const,
            checked: now.mode === m.id,
            click: () => {
                if (now.mode !== m.id) save({ chest: m.id });
            }
        })),
        { type: "separator" as const },
        ...CHEST_STRENGTHS.map((st) => ({
            label: st.label,
            type: "radio" as const,
            checked: now.strength === st.id,
            // only the simulated spring has a size; the model's own physics is the model's
            enabled: now.mode !== "model" && now.mode !== "off",
            click: () => {
                if (now.strength !== st.id) save({ chestStrength: st.id });
            }
        }))
    ];
}

async function pickModel(): Promise<void> {
    const r = await dialog.showOpenDialog({
        title: "选择弗洛洛的 PMX 模型",
        filters: [{ name: "MMD 模型", extensions: ["pmx", "pmd"] }],
        properties: ["openFile"]
    });
    if (r.canceled || r.filePaths.length === 0) return;
    const path = r.filePaths[0]!;
    if (!config.models.some((m) => m.path === path)) {
        config.models.push({ name: displayName(path), path });
    }
    config.currentModel = path;
    saveConfig();
    reloadPet();
}

/**
 * Model files into the wardrobe (the workshop's 「添加模型…」, a combo that names a model, models the workshop used to
 * keep for itself); what she wears does not change unless she wore nothing. Returns the ones that were new.
 */
function addModelFiles(paths: string[]): string[] {
    const added: string[] = [];
    for (const path of paths) {
        if (!/\.(pmx|pmd)$/i.test(path) || config.models.some((m) => m.path === path) || added.includes(path)) continue;
        config.models.push({ name: displayName(path), path });
        added.push(path);
    }
    if (!added.length) return added;
    // she wore nothing: the first of them that is there
    const wear = config.currentModel ? null : (added.find((p) => existsSync(p)) ?? null);
    if (wear) config.currentModel = wear;
    saveConfig();
    if (wear) reloadPet();
    return added;
}

/** 「添加模型…」 in the 管理模型 window: one or more files, she keeps what she wears */
async function pickModelFiles(win?: BrowserWindow): Promise<void> {
    const opts: Electron.OpenDialogOptions = {
        title: "添加 PMX 模型（桌宠和工坊都能用）",
        filters: [{ name: "MMD 模型", extensions: ["pmx", "pmd"] }],
        properties: ["openFile", "multiSelections"]
    };
    const r = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
    if (!r.canceled) addModelFiles(r.filePaths);
}

/** Adds every model in the chosen folders and the folders inside them; what she wears does not change */
function addModelsFrom(roots: string[]): { added: string[]; already: number; duplicates: string[] } {
    const known = config.models.map((m) => m.path);
    const added: string[] = [];
    const duplicates: string[] = [];
    let already = 0;
    for (const root of roots) {
        const r = scanModels(root, [...known, ...added]);
        duplicates.push(...r.duplicates);
        for (const path of r.found) {
            if (known.includes(path) || added.includes(path)) already++;
            else added.push(path);
        }
    }
    for (const path of added) config.models.push({ name: displayName(path), path });
    if (!config.currentModel && added.length) config.currentModel = added[0]!;
    if (added.length) saveConfig();
    workshop?.modelsChanged();
    return { added, already, duplicates };
}

async function pickModelFolder(win?: BrowserWindow): Promise<void> {
    const opts: Electron.OpenDialogOptions = {
        title: "选择放模型的文件夹（里面的子文件夹也会找）",
        buttonLabel: "添加里面的全部模型",
        properties: ["openDirectory", "multiSelections"]
    };
    const r = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
    if (r.canceled || r.filePaths.length === 0) return;
    const wasEmpty = !config.currentModel;
    const { added, already, duplicates } = addModelsFrom(r.filePaths);
    if (wasEmpty && config.currentModel) reloadPet();
    const lines = [
        added.length ? `新加了 ${added.length} 套模型，在「衣柜」里按游戏和角色分好了。` : "没有找到新的模型。",
        already ? `${already} 套本来就在衣柜里。` : "",
        duplicates.length ? `${duplicates.length} 个文件和别的模型一模一样（同一个模型解压了两次），没有重复加。` : ""
    ].filter(Boolean);
    const box: Electron.MessageBoxOptions = { type: "info", message: lines[0]!, detail: lines.slice(1).join("\n") || undefined, buttons: ["好"] };
    await (win ? dialog.showMessageBox(win, box) : dialog.showMessageBox(box));
}

function setSize(preset: SizePreset): void {
    if (!pet) return;
    config.size = preset;
    saveConfig();
    // 以脚底为基准缩放，人不会“跳”; the window keeps room for wings and the like (applyFit)
    applyFit();
}

/** When you last dressed her in another outfit (the reloaded pet asks, to say something about it) */
let woreAt = 0;

function wear(path: string): void {
    if (config.currentModel !== path) woreAt = Date.now();
    config.currentModel = path;
    saveConfig();
    reloadPet();
}

/** Remove a model from the wardrobe; the files on disk are left alone */
function applyRemoveModel(path: string): void {
    applyRemoveModels([path]);
}

/** Remove models from the wardrobe (with their own settings); the files on disk are left alone */
function applyRemoveModels(paths: string[]): void {
    const wasWearing = config.currentModel;
    for (const p of paths) config = removeModel(config, p);
    saveConfig();
    if (config.currentModel !== wasWearing) reloadPet();
    else panel?.webContents.send("panel:refresh");
}

/**
 * Model and motion files (PMX / PMD / VMD) in a folder and its subfolders, or null when the folder is too big or too
 * deep to be one model's folder. Links are not followed.
 */
function modelFilesInside(folder: string): string[] | null {
    const found: string[] = [];
    let entries = 0;
    const walk = (dir: string, depth: number): boolean => {
        for (const e of readdirSync(dir, { withFileTypes: true })) {
            if (++entries > 5000) return false;
            const path = join(dir, e.name);
            if (e.isDirectory()) {
                if (depth >= 6 || !walk(path, depth + 1)) return false;
            } else if (/\.(pmx|pmd|vmd)$/i.test(e.name)) found.push(path);
        }
        return true;
    };
    try {
        return walk(folder, 0) ? found : null;
    } catch {
        return null;
    }
}

/**
 * Which folders may go to the Trash when `paths` all leave the wardrobe together, and why the others may not (big
 * folders, folders shared with models that stay or with the idle motion, system folders).
 */
function trashPlan(paths: string[]): TrashPlan {
    const staying = config.models.map((m) => m.path);
    if (config.idleMotion) staying.push(config.idleMotion);
    return planTrash(paths, {
        staying,
        home: app.getPath("home"),
        ignoreCase: process.platform !== "linux",
        dirname,
        exists: existsSync,
        filesInside: modelFilesInside
    });
}

/**
 * Why the model's folder must not go to the Trash together with it (big folders, folders shared with other wardrobe
 * models or the idle motion), or null if it may.
 */
function trashBlock(modelPath: string): string | null {
    return trashPlan([modelPath]).blocked[0]?.reason ?? null;
}

/**
 * Remove models from the wardrobe and, if asked, move their folders to the Trash (never deleted for good: they can be
 * put back from the Trash). Returns what could not go to the Trash and why.
 */
async function removeModelsAndTrash(paths: string[], trash: boolean): Promise<{ trashed: string[]; kept: { path: string; reason: string }[] }> {
    // which folders may go is worked out before they leave, and checked again after (the wardrobe may have changed
    // while the dialog was open)
    applyRemoveModels(paths);
    if (!trash) return { trashed: [], kept: [] };
    const plan = trashPlan(paths);
    const trashed: string[] = [];
    const kept = [...plan.blocked];
    for (const folder of plan.folders) {
        try {
            await shell.trashItem(folder);
            trashed.push(folder);
        } catch (err) {
            kept.push({ path: folder, reason: (err as Error).message || String(err) });
        }
    }
    return { trashed, kept };
}

/** One model: why its folder was not moved, or null */
async function removeModelAndTrash(path: string, trash: boolean): Promise<string | null> {
    const r = await removeModelsAndTrash([path], trash);
    return r.kept[0]?.reason ?? null;
}

const modelName = (path: string): string => config.models.find((m) => m.path === path)?.name ?? basename(path);

/**
 * The delete dialog for one or more models: what goes, what changes for the pet and the workshop, and a Trash
 * option (unticked) for the folders that may go.
 */
function removeModelsDialogOptions(paths: string[]): Electron.MessageBoxOptions & { plan: TrashPlan } {
    const plan = trashPlan(paths);
    const names = paths.map(modelName);
    const one = paths.length === 1;
    const list = (xs: string[], max: number): string => xs.slice(0, max).map((x) => `· ${x}`).join("\n") + (xs.length > max ? `\n……还有 ${xs.length - max} 个` : "");
    const wearing = paths.find((p) => p === config.currentModel);
    const stage = workshop?.onStage() ?? [];
    const leavingStage = paths.filter((p) => stage.includes(p)).map(modelName);
    const lines: string[] = [];
    if (!one) lines.push(list(names, 12), "");
    lines.push("从衣柜拿掉，桌宠和工坊都不再列出。电脑上的模型文件默认不动，想再用可以重新添加。");
    if (wearing) lines.push(`她现在穿的「${modelName(wearing)}」也在里面，删掉后换成衣柜里的下一套。`);
    if (leavingStage.length) lines.push(`工坊台上的「${leavingStage.join("」「")}」会下台（没存的姿势和关键帧会丢）。`);
    if (plan.folders.length) lines.push("", `勾选下面的选项，会把${one ? "整个文件夹" : "这些文件夹"}移到废纸篓：`, list(plan.folders, 6));
    if (plan.blocked.length) {
        const why = plan.blocked.map((b) => (one ? b.reason : `${modelName(b.path)}：${b.reason}`));
        lines.push("", one ? `不能顺便把文件夹移到废纸篓：${why[0]}。` : "这些的文件夹不能顺便移到废纸篓：", ...(one ? [] : [list(why, 6)]));
    }
    const checkbox = plan.folders.length
        ? one || plan.folders.length === 1
            ? `同时把模型文件夹「${basename(plan.folders[0]!)}」移到废纸篓（废纸篓里还能找回）`
            : `同时把这 ${plan.folders.length} 个模型文件夹移到废纸篓（废纸篓里还能找回）`
        : null;
    return {
        plan,
        type: "question",
        buttons: ["删除", "取消"],
        defaultId: 0,
        cancelId: 1,
        message: one ? `从衣柜删除「${names[0]}」？` : `从衣柜删除这 ${paths.length} 套模型？`,
        detail: lines.join("\n"),
        ...(checkbox ? { checkboxLabel: checkbox, checkboxChecked: false } : {})
    };
}

/** Asks, then removes; false when cancelled */
async function confirmRemoveModels(paths: string[], win?: BrowserWindow | null): Promise<boolean> {
    const { plan, ...options } = removeModelsDialogOptions(paths);
    const r = win && !win.isDestroyed() ? await dialog.showMessageBox(win, options) : await dialog.showMessageBox(options);
    if (r.response !== 0) return false;
    const trash = plan.folders.length > 0 && r.checkboxChecked;
    const { kept } = await removeModelsAndTrash(paths, trash);
    if (trash && kept.length) {
        const box: Electron.MessageBoxOptions = {
            type: "warning",
            buttons: ["好"],
            message: "模型已经从衣柜删除，但有的文件夹没能移到废纸篓",
            detail: `${kept.map((k) => `· ${k.path}\n  ${k.reason}`).join("\n")}\n\n文件夹还在原地，需要的话可以自己在访达里删。`
        };
        await (win && !win.isDestroyed() ? dialog.showMessageBox(win, box) : dialog.showMessageBox(box));
    }
    return true;
}

async function confirmRemoveMissing(model: { name: string; path: string }): Promise<void> {
    const r = await dialog.showMessageBox({
        type: "warning",
        buttons: ["从衣柜删除", "取消"],
        defaultId: 0,
        cancelId: 1,
        message: `找不到「${model.name}」的模型文件`,
        detail: `${model.path}\n\n可能被移动或删除了。要从衣柜删除这一项吗？`
    });
    if (r.response === 0) applyRemoveModel(model.path);
}

/** Which game and character a wardrobe model goes under (set by hand, or worked out from its names and its PMX) */
function placeFor(m: ModelEntry): ModelPlace {
    return placeOf(m.path, readModelInfo(m.path), m.group);
}

/** One of hers (「鸣潮 → 弗洛洛」 in the wardrobe): what she may wear at home */
function isHers(path: string): boolean {
    const m = config.models.find((x) => x.path === path);
    return !!m && isPhrolovaPlace(placeFor(m));
}

/** Put models under a game / character by hand, or (null) back to working it out */
function setModelGroup(paths: string[], group: { game: string; character: string | null } | null): void {
    for (const m of config.models) {
        if (!paths.includes(m.path)) continue;
        if (group) m.group = { ...group };
        else delete m.group;
    }
    saveConfig();
}

function modelsWindowState(): ModelsWindowState {
    const stage = workshop?.onStage() ?? [];
    const items = config.models.map((m) => ({
        name: m.name,
        path: m.path,
        place: placeFor(m),
        missing: !existsSync(m.path),
        wearing: m.path === config.currentModel,
        onStage: stage.includes(m.path)
    }));
    return { items, games: gameChoices(items) };
}

/**
 * The wardrobe: one sub-menu per game (鸣潮 first), one per character inside it (弗洛洛 first), models whose
 * character we could not tell listed loose at the end of their game. ● marks the way to what she wears.
 */
function wardrobeTree(): Electron.MenuItemConstructorOptions[] {
    const groups = groupByGame(config.models.map((m) => ({ ...m, place: placeFor(m) })));
    const item = ({ item: m, label }: { item: ModelEntry; label: string }): Electron.MenuItemConstructorOptions => {
        const missing = !existsSync(m.path);
        return {
            label: missing ? `${label}（找不到文件）` : label,
            type: "checkbox",
            checked: m.path === config.currentModel,
            click: () => (missing ? void confirmRemoveMissing(m) : wear(m.path))
        };
    };
    const wearing = (list: { item: ModelEntry }[]): boolean => list.some((x) => x.item.path === config.currentModel);
    const mark = (on: boolean, label: string): string => `${on ? "● " : ""}${label}`;
    return groups.map((g) => {
        const sub: Electron.MenuItemConstructorOptions[] = [];
        for (const c of g.characters) {
            if (c.character === null) {
                if (sub.length) sub.push({ type: "separator" });
                sub.push(...c.items.map(item));
            } else sub.push({ label: mark(wearing(c.items), `${c.character}（${c.items.length}）`), submenu: c.items.map(item) });
        }
        return { label: mark(wearing(g.characters.flatMap((c) => c.items)), `${g.game}（${g.total}）`), submenu: sub };
    });
}

function wardrobeMenu(): Electron.MenuItemConstructorOptions[] {
    const manage: Electron.MenuItemConstructorOptions = { label: "管理模型（批量删除、归类）…", click: () => modelsWin?.open(pet) };
    if (!config.models.length) return [{ label: "（还没有模型）", enabled: false }, { type: "separator" }, manage];
    return [...wardrobeTree(), { type: "separator" }, manage];
}

/** Preset turns: degrees, positive = her face turns toward the right of the screen */
const TURNS: { label: string; degrees: number }[] = [
    { label: "正面", degrees: 0 },
    { label: "侧身（脸朝左）", degrees: -45 },
    { label: "侧身（脸朝右）", degrees: 45 },
    { label: "背面", degrees: 180 }
];

function turnTo(degrees: number): void {
    pet?.webContents.send("pet:rotate-to", degrees);
}

/** The right-click menu; the menu bar icon gets the same items with show / hide on top */
function menuTemplate(forTray: boolean): Electron.MenuItemConstructorOptions[] {
    const hideItem: Electron.MenuItemConstructorOptions = {
        label: forTray && (hidden || !pet) ? (walker?.away ? "她走开了 · 叫她回来" : "显示弗洛洛") : "藏起来",
        accelerator: registeredShortcut ?? undefined,
        registerAccelerator: false,
        click: () => togglePet()
    };
    return [
        ...(forTray ? [hideItem, { type: "separator" as const }] : []),
        ...(home ? [...home.menuItems(), { type: "separator" as const }] : []),
        ...(chat ? [...chat.menuItems(), ...(presets?.menuItems() ?? []), ...(phone ? [phone.menuItem()] : []), { type: "separator" as const }] : []),
        { label: "添加模型（PMX）…", click: () => void pickModel() },
        { label: "添加文件夹里的全部模型…", click: () => void pickModelFolder() },
        { label: "衣柜", submenu: wardrobeMenu() },
        { label: "隐藏部件…", enabled: !!config.currentModel, click: () => openParts() },
        { label: "工坊…", click: () => workshop?.open() },
        { type: "separator" },
        {
            label: "转身",
            enabled: !!pet,
            // (on her wand: how she is turned on it, and she turns round on it now, the wand with her)
            submenu: TURNS.map((t) => ({
                label: t.label,
                type: "radio" as const,
                checked: Math.abs(wrapDegrees((perch?.kind === "wand" ? config.platform.wandTurn : config.rotation) - t.degrees)) < 1,
                click: () => turnTo(t.degrees)
            }))
        },
        ...(forTray ? [] : [hideItem]),
        {
            label: "回到屏幕右下角",
            enabled: !!pet,
            // (sent there by you: down from her platform, it is not her place until you put her back or call her up)
            click: () => {
                platform?.putDown(false);
                resetPosition();
            }
        },
        ...(walker && config.currentModel ? walker.menuItems(forTray) : []),
        ...(approach && config.currentModel ? approach.menuItems() : []),
        {
            label: "松手后落下",
            type: "checkbox",
            checked: config.dropToSurface,
            click: (item) => {
                config.dropToSurface = item.checked;
                saveConfig();
                if (item.checked) void settle();
                else {
                    stopFall();
                    // (on her wand she stays on it)
                    if (perch?.kind !== "wand") perch = null;
                    updateWatcher();
                }
            }
        },
        ...(ledge && config.currentModel ? ledge.menuItems() : []),
        ...(platform ? platform.menuItems() : []),
        { type: "separator" },
        ...(idle && config.currentModel ? idle.menuItems() : []),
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
        {
            label: "手臂不穿进身体",
            type: "checkbox",
            checked: config.bodyContact,
            enabled: config.physics,
            click: (item) => {
                config.bodyContact = item.checked;
                saveConfig();
                reloadPet();
            }
        },
        { label: "胸部晃动", enabled: !!config.currentModel, submenu: chestMenu() },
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
                type: "radio" as const,
                checked: config.size === p,
                click: () => setSize(p)
            }))
        },
        ...(voice ? [{ label: "声音", submenu: voiceMenu(voice, config.voice, updateVoice, !!voiceprints?.get()) }] : []),
        { type: "separator" },
        { label: "开发者工具", enabled: !!pet, click: () => pet?.webContents.openDevTools({ mode: "detach" }) },
        ...(runLog ? [{ label: "打开运行日志", click: () => shell.showItemInFolder(runLog.path) }] : []),
        { label: "退出", click: () => app.quit() }
    ];
}

function showMenu(): void {
    if (!pet) return;
    Menu.buildFromTemplate(menuTemplate(false)).popup({ window: pet });
}

// ---------- IPC ----------

function registerIpc(): void {
    ipcMain.handle("pet:outfit-changed", () => {
        // once, and only right after the change
        const fresh = woreAt > 0 && Date.now() - woreAt < 60_000;
        woreAt = 0;
        return fresh;
    });
    ipcMain.handle("config:get", () => config);
    ipcMain.handle("voice:status", () => voiceStatus());
    ipcMain.handle("voice:set", (_e, change: Partial<VoiceSettings>) => updateVoice(change));
    ipcMain.handle("voice:mic-access", () => micAccess());
    ipcMain.handle("voice:enrol", (_e, step: EnrolStep) => enrol(step));
    ipcMain.handle("voice:voiceprint-clear", async () => {
        voiceprints?.clear();
        enrolClips = [];
        await voice?.pushVoiceprint();
        sendVoiceStatus();
        return voiceStatus();
    });
    ipcMain.handle("voice:voiceprint-retry", async () => {
        await voice?.retrySpeaker();
        return voiceStatus();
    });
    ipcMain.handle("voice:hearing-forget", () => {
        chat?.hearing.forget();
        sendVoiceStatus();
        return voiceStatus();
    });
    ipcMain.on("voice:open-mic-settings", () => {
        if (process.platform === "darwin") void shell.openExternal("x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone");
    });
    ipcMain.on("mouse:ignore", (_e, ignore: boolean) => {
        // put away she stays click-through: on macOS the transparent window is still there, over everything
        if (hidden && !ignore) return;
        if (forcedClickThrough && !ignore) return;
        ignoringMouse = ignore;
        pet?.setIgnoreMouseEvents(ignore, { forward: true });
    });
    ipcMain.on("menu:show", () => showMenu());
    ipcMain.on("model:pick", () => void pickModel());
    ipcMain.on("drag:start", () => {
        if (!pet) return;
        stopFall(); // caught in mid-air
        dragging = true;
        dragStartedAt = Date.now();
        lastDragMoveAt = dragStartedAt;
        buttonUpSnapshots = 0;
        // (on her wand she stays on it: you carry her on it)
        if (perch?.kind !== "wand") perch = null;
        dragSamples = [];
        dragOrigin = { cursor: cursorPoint(), win: pet.getPosition(), size: pet.getSize() };
        logDrop(`picked up (window ${dragOrigin.win.join(",")}, cursor ${dragOrigin.cursor.x},${dragOrigin.cursor.y})`);
        doors?.pickedUp(dragOrigin.cursor);
        updateWatcher();
    });
    ipcMain.on("drag:move", () => {
        if (!pet || !dragOrigin) return;
        lastDragMoveAt = Date.now();
        const p = cursorPoint();
        const x = dragOrigin.win[0]! + p.x - dragOrigin.cursor.x;
        const y = dragOrigin.win[1]! + p.y - dragOrigin.cursor.y;
        movePet(x, y);
        doors?.carried(p);
        // opening the doors' window can keep the main process busy for a moment: that is not the page going quiet
        lastDragMoveAt = Date.now();
        const now = Date.now();
        dragSamples.push({ t: now, x, y });
        while (dragSamples.length > 2 && now - dragSamples[0]!.t > 150) dragSamples.shift();
    });
    ipcMain.on("drag:end", (_e, moved: boolean, how: unknown) => finishDrag(moved, `page: ${typeof how === "string" ? how : "release"}`));

    // Falling, turning, hiding
    ipcMain.on("pet:extent", (_e, extent: unknown) => noteExtent(extent));
    // room for her skirt while she walks or turns round, and how far it swung (renderer/walk.ts)
    ipcMain.on("walk:room", (_e, on: unknown) => {
        if ((on === true) === walkRoom) return;
        walkRoom = on === true;
        fitKeepsMiddle = true;
        applyFit();
    });
    ipcMain.on("walk:reach", (_e, r: unknown) => {
        const path = config.currentModel;
        if (!path || typeof r !== "number" || !Number.isFinite(r) || r <= 0) return;
        if (r <= (config.walkReach[path] ?? 0) * 1.02) return;
        config.walkReach[path] = Math.round(r * 1000) / 1000;
        console.log(`[走动] 走路和转身时裙摆最远甩到 ${r.toFixed(2)}（站着 ${config.modelExtents[path]?.radius.toFixed(2) ?? "?"}）`);
        saveConfigSoon();
        if (walkRoom) {
            fitKeepsMiddle = true;
            applyFit();
        }
    });
    ipcMain.handle("pet:get-frame", () => petFrame);
    ipcMain.on("pet:metrics", (_e, m: { footRatio: number; worldPerPx: number }) => {
        // (sitting on a window's edge her window has room under her feet: they are well above its bottom)
        if (!(m.footRatio > 0.3 && m.footRatio <= 1 && m.worldPerPx > 0)) return;
        metrics = m;
        // first report after (re)loading: she is ready, drop her onto what is below
        if (!settledOnce) {
            settledOnce = true;
            void settle();
        }
    });
    ipcMain.on("rotation:report", (_e, degrees: number) => {
        if (!Number.isFinite(degrees)) return;
        config.rotation = wrapDegrees(degrees);
        saveConfigSoon();
    });
    ipcMain.on("pet:hidden-ready", () => {
        if (hidden) tuckPetAway();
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

    // Hide-parts window
    ipcMain.on("parts:report", (_e, parts: ModelParts) => {
        lastParts = Array.isArray(parts?.parts) && Array.isArray(parts?.switches) ? parts : null;
        partsWin?.webContents.send("parts:refresh");
    });
    ipcMain.handle("parts:get", () => partsState());
    ipcMain.on("parts:set", (_e, raw: unknown) => setParts(raw));
    ipcMain.on("parts:blink", (_e, target: unknown) => pet?.webContents.send("pet:parts-blink", target ?? null));
}

// ---------- 对话 ----------

let chat: ChatFeature | null = null;
let home: HomeFeature | null = null;
let doors: DoorsFeature | null = null;
let idle: IdleFeature | null = null;
let walker: WalkFeature | null = null;
/** Walking up to you (main/approach.ts) */
let approach: ApproachFeature | null = null;
/** Sitting on the top edge of another app's window (main/ledge.ts) */
let ledge: LedgeFeature | null = null;
/** Her own platform on the desktop (main/platform.ts) */
let platform: PlatformFeature | null = null;
/** Her lycoris wand's prop kit on this computer (main/wand.ts) */
let wand: WandFeature | null = null;
let phone: PhoneFeature | null = null;
let presets: PresetsFeature | null = null;
let workshop: Workshop | null = null;
let modelsWin: ModelsWindow | null = null;

function loadPage(win: BrowserWindow, page: string, hash: string): void {
    if (process.env["ELECTRON_RENDERER_URL"]) {
        void win.loadURL(`${process.env["ELECTRON_RENDERER_URL"]}/${page}#${hash}`);
    } else {
        void win.loadFile(join(here, "../renderer", page), { hash });
    }
}

// ---------- 启动 ----------

// started again (the app opened while `npm run dev` runs, or twice): she comes back instead
app.on("second-instance", () => showPet());

app.whenReady().then(() => {
    if (!firstInstance) return;
    config = loadConfig();
    saveConfig(); // 确保文件存在、格式是最新的，方便手动修改
    watchConfig();
    registerLocalProtocol();
    registerIpc();
    startVoice();
    chat = setupChat({
        getConfig: () => config,
        saveConfig,
        getPet: () => pet,
        clickThrough: (on) => {
            forcedClickThrough = on;
            if (on) {
                ignoringMouse = true;
                pet?.setIgnoreMouseEvents(true, { forward: true });
            }
        },
        showPet,
        // at home she is not hidden: she can still speak first there
        isHidden: () => hidden && !home?.isPresent(),
        // … but the pet itself is away, and its bubble with it
        petAway: () => hidden,
        withHer: () => !!home?.isPresent() && !screenLocked,
        getInputWindow: () => (home?.isPresent() ? home.window() : null),
        comeOver,
        voice: () => {
            const st = voice?.status();
            return st?.state === "ready" ? (st.endpoint ?? null) : null;
        },
        preload: join(here, "../preload/index.cjs"),
        loadPage,
        // (hidden or at home she is not on the window she was on, though she comes back to it)
        touches: () => [
            ...(presets?.contextLines() ?? []),
            ...(walker?.contextLines() ?? []),
            ...(hidden ? [] : (ledge?.contextLines() ?? [])),
            ...(platform?.contextLines() ?? [])
        ],
        aboutToSpeak: (reason) => walker?.aboutToSpeak(reason === "bedtime"),
        touchSummary: (upTo) => presets?.summarySince(upTo) ?? "",
        presetSay: (what) => {
            const said = presets?.say(what) ?? null;
            // her own words, unasked (sitting too long, bedtime): she comes over to say them, as when she speaks first
            if (said !== null && (what.kind === "sit" || what.kind === "bedtime")) walker?.aboutToSpeak(what.kind === "bedtime");
            return said;
        },
        presetBack: (awayMs) => {
            // you are back: she comes over to greet you
            const said = presets?.back(awayMs) ?? null;
            if (said !== null) walker?.aboutToSpeak(false);
            return said;
        },
        atSunset: () => home?.atSunset() ?? false,
        wand: (up) => platform?.chatWand(up)
    });
    presets = setupPresets({
        getConfig: () => config,
        saveConfig,
        voiceDir: join(app.getPath("userData"), "voice"),
        voice: () => {
            const st = voice?.status();
            return st?.state === "ready" ? (st.endpoint ?? null) : null;
        },
        voiceFake: process.env["PHROLOVA_VOICE_FAKE"] === "1",
        mood: () => chat?.life.mood() ?? null,
        offended: () => chat?.life.offended(),
        stage: () => chat?.stage() ?? null,
        meeting: () => !!chat?.life.meeting(),
        focusing: () => !!chat?.life.focusing(),
        talking: () => !!chat?.talking(),
        speakFirst: (cue) => chat?.speakFirst(cue) ?? null,
        // on the desktop: not hidden (at home the pet is hidden too)
        petWindow: () => (pet && !pet.isDestroyed() && !hidden ? pet : null),
        lastChat: () => chat?.lastChat()?.getTime() ?? null,
        logEvent: (text) => chat?.logEvent(text),
        noteDoing: (d) => chat?.noteDoing(d),
        dayOf: (t) => chat?.dayOf(t) ?? new Date(t).toISOString().slice(0, 10),
        musicAskable: async () => !!chat && (await chat.life.canAskMusic()),
        musicAsked: () => chat?.life.askedMusic()
    });
    home = setupHome({
        getConfig: () => config,
        saveConfig,
        hidePet: () => hidePet(true),
        showPet: () => showPet({ fromHome: true }),
        petBounds: () => (pet && !pet.isDestroyed() ? pet.getBounds() : null),
        wardrobeMenu,
        isHers,
        preload: join(here, "../preload/index.cjs"),
        loadPage,
        logEvent: (text, together, ended) => chat?.logEvent(text, together, ended),
        noteDoing: (d) => chat?.noteDoing(d),
        focusing: () => !!chat?.life.focusing(),
        walkFile: () => idle?.walk() ?? null,
        sunsets: () => chat?.sunsets() ?? [],
        mood: () => chat?.life.mood() ?? null
    });
    doors = setupDoors({
        rooms: () => home?.doors() ?? [],
        enabled: () => config.home.doors && !home?.isPresent(),
        pet: () => pet,
        preload: join(here, "../preload/index.cjs"),
        loadPage
    });
    // studying in her study: she stays at her desk while you are away, and follows you out once it is over
    chat?.life.onStatus(() => home?.focusChanged());
    phone = setupPhone({
        getConfig: () => config,
        saveConfig,
        chat: chat.bridge,
        voice: () => {
            const st = voice?.status();
            return st?.state === "ready" ? (st.endpoint ?? null) : null;
        },
        sttReady: () => voice?.status().stt === "ready",
        staticDir: join(here, "../phone"),
        preload: join(here, "../preload/index.cjs"),
        loadPage,
        profile: () => chat?.life.profile() ?? null,
        hasModel: () => !!config.currentModel,
        callHome: (id) => callHomeFor(config.home, id, (room) => wearIn(config, room, isHers)),
        callRooms: () => callRoomOptions(config.home),
        pet: { visible: () => !!pet && !pet.isDestroyed() && !hidden, hide: () => hidePet(true), show: showPet },
        onProfile: (cb) => chat?.life.onProfile(cb) ?? (() => undefined),
        onNotice: (cb) => chat?.life.onNotice(cb) ?? (() => undefined),
        snooze: () => chat?.life.snooze() ?? { ok: false, left: 0 },
        anyPushEndpoint: !!process.env["PHROLOVA_FAKE_TAILSCALE"],
        tailscale: process.env["PHROLOVA_FAKE_TAILSCALE"] ? new Tailscale({ findCli: () => "/Applications/Tailscale.app/Contents/MacOS/Tailscale", spawn: fakeSpawner() }) : undefined
    });
    workshop = setupWorkshop({
        getConfig: () => config,
        setChest: (path, choice) => saveChest(path, { chest: choice.mode, chestStrength: choice.strength }),
        addModels: addModelFiles,
        placeOf: placeFor,
        manageModels: (near) => modelsWin?.open(near),
        blush: { refresh: refreshBlush, list: blushList, set: setBlush },
        preload: join(here, "../preload/index.cjs"),
        loadPage
    });
    modelsWin = setupModelsWindow({
        state: modelsWindowState,
        remove: confirmRemoveModels,
        setGroup: setModelGroup,
        addFiles: pickModelFiles,
        addFolder: pickModelFolder,
        preload: join(here, "../preload/index.cjs"),
        loadPage
    });
    idle = setupIdle({
        getConfig: () => config,
        saveConfig,
        getPet: () => pet,
        quiet: () => !!chat && (chat.life.focusing() || chat.life.meeting()),
        workshopDir: () => workshop?.libraryDir() ?? join(app.getPath("documents"), "弗洛洛工坊"),
        refit: () => applyFit(),
        reloadPet,
        feet: () => {
            if (!pet || pet.isDestroyed()) return null;
            const b = pet.getBounds();
            return { x: b.x + b.width / 2, y: b.y + b.height * metrics.footRatio, workArea: screen.getDisplayMatching(b).workArea };
        },
        noteDoing: (d) => chat?.noteDoing(d)
    });
    walker = setupWalk({
        getConfig: () => config,
        saveConfig,
        setWalk: (patch) => {
            config.life = normalizeLife({ ...config.life, walk: { ...config.life.walk, ...patch } });
            saveConfig();
            chat?.life.settingsChanged();
        },
        getPet: () => pet,
        free: () => !!pet && !pet.isDestroyed() && !hidden && !tuckedAway && !dragging && !fall && !byHand && !lift && (!!perch || !config.dropToSurface) && !approach?.active,
        surface: () => {
            if (!pet || pet.isDestroyed()) return null;
            const d = displayUnderPet();
            const screenOf = { screen: d.workArea, display: d.bounds };
            if (perch?.kind === "window") return { kind: "window", span: { x: perch.bounds.x, width: perch.bounds.width }, ...screenOf };
            // (on her wand there is nowhere to walk)
            if (perch?.kind === "wand") return null;
            // on the ground, or (松手后落下 off) at whatever height you left her
            if (perch?.kind === "ground" || !config.dropToSurface) return { kind: "ground", span: { x: d.workArea.x, width: d.workArea.width }, ...screenOf };
            return null;
        },
        bounds: walkBounds,
        move: walkMove,
        cursor: () => cursorPoint(),
        quiet: () => !!chat && (chat.life.focusing() || chat.life.meeting() || chat.life.watchingTogether()),
        fullScreenInFront: async () => {
            // one fresh look at the window list (macOS): the front window covering its whole screen
            watcher.start(400);
            await watcher.fresh(800);
            // (other apps' windows only: her platform is always in front)
            const front = (watcher.others ?? [])[0];
            updateWatcher();
            if (!front) return false;
            const d = screen.getDisplayMatching(front).bounds;
            return front.x <= d.x + 1 && front.y <= d.y + 1 && front.width >= d.width - 2 && front.height >= d.height - 2;
        },
        hop: (dir, clear) => {
            // a small hop up and to the side: fast enough sideways that she is past the window's edge when her feet
            // are back at its height (the sideways speed fades a little in the air, hence the extra)
            const up = 300;
            const airborne = (2 * up) / gravityPx();
            startFall(dir * Math.max(200, (clear / airborne) * 1.2), -up, "hop");
        },
        mood: () => chat?.life.mood() ?? null,
        chatBusy: () => chat?.talking() ?? false,
        lastChatAt: () => chat?.lastHeardAt() ?? 0,
        hideAway: () => {
            hidePet(false, { away: true });
            // quit meanwhile, she starts at her own spot next time, not half off the screen
            setTimeout(() => {
                if (hidden && walker?.away && config.walkSpot) {
                    config.windowPos = { ...config.walkSpot };
                    saveConfig();
                }
            }, 1000);
        },
        show: showPet,
        logEvent: (text) => chat?.logEvent(text),
        noteDoing: (d) => chat?.noteDoing(d),
        seated: () => ledge?.active ?? false,
        standUp: (why) => ledge?.standUp(why) ?? Promise.resolve(true)
    });
    approach = setupApproach({
        getPet: () => pet,
        // (sitting on a window's edge she does the visit from there, but not while she is on her way down or up)
        free: () => !!pet && !pet.isDestroyed() && !hidden && !tuckedAway && !dragging && !fall && !byHand && !lift && !(walker?.walking ?? false) && !(ledge?.busy ?? false),
        surface: () => {
            if (!pet || pet.isDestroyed()) return null;
            // (on her wand, as on a window: she does it from where she sits)
            if (perch?.kind === "window" || perch?.kind === "wand") return "window";
            return perch?.kind === "ground" || !config.dropToSurface ? "ground" : null;
        },
        workArea: () => (pet && !pet.isDestroyed() ? displayUnderPet().workArea : screen.getPrimaryDisplay().workArea),
        setBounds: (r) => {
            if (!pet || pet.isDestroyed()) return;
            // she stays where she is in the scene: a jump, not a movement for the physics
            fitJumpUntil = Date.now() + 500;
            pet.setBounds({ x: Math.round(r.x) || 0, y: Math.round(r.y) || 0, width: Math.round(r.width), height: Math.round(r.height) });
            const [x, y] = pet.getPosition() as [number, number];
            pet.webContents.send("pet:pos", { x, y, jump: true });
        },
        mood: () => {
            const m = chat?.life.mood() ?? null;
            return m ? { tone: m.tone, strength: m.strength, since: m.since } : null;
        },
        refit: () => applyFit(),
        // (sitting at the bottom of the screen she gets up first, then walks up to you)
        seated: () => perch?.kind === "ground" && (ledge?.active ?? false),
        standUp: (why) => ledge?.standUp(why) ?? Promise.resolve(true)
    });
    // her wand's prop kit (before the ledge: it hears her page start first, and tells it where the kit is)
    wand = setupWand({
        getConfig: () => config,
        saveConfig,
        getPet: () => pet,
        // tests: a stand-in kit in a folder of their own instead of Downloads, Documents and the Desktop
        ...(process.env["PHROLOVA_KIT_SEARCH"] ? { searchIn: () => process.env["PHROLOVA_KIT_SEARCH"]!.split(delimiter).filter(Boolean) } : {})
    });
    ledge = setupLedge({
        getConfig: () => config,
        saveConfig,
        getPet: () => pet,
        free: () => !!pet && !pet.isDestroyed() && !hidden && !tuckedAway && !dragging && !fall && !byHand && !lift && !(walker?.walking ?? false),
        visiting: () => approach?.active ?? false,
        endVisit: (why) => approach?.abort(why),
        perch: () => {
            if (!pet || pet.isDestroyed()) return null;
            const d = displayUnderPet();
            const ground = d.workArea.y + d.workArea.height;
            if (perch?.kind === "window") return { id: perch.id, x: perch.bounds.x, y: perch.bounds.y, width: perch.bounds.width, height: perch.bounds.height, ground };
            // the bottom of the screen, as a window to sit on: its top edge is the line her feet are on, the screen's
            // width long; under it the Dock, or nothing (her legs go off the screen), which never keeps her legs from
            // hanging (「在屏幕底」: main/ledge.ts)
            if (perch?.kind === "ground") return { id: GROUND_ID, x: d.workArea.x, y: ground, width: d.workArea.width, height: Math.max(1, dockUnder(d)), ground: Infinity };
            // her wand, as a window's top edge wherever she is: the line her feet are on (it is drawn over that, at her
            // hips: her page knows how high), as long as she needs it, nothing under it
            if (perch?.kind === "wand") {
                const b = pet.getBounds();
                return { id: WAND_ID, x: b.x, y: Math.round(b.y + b.height * metrics.footRatio), width: b.width, height: 1, ground: Infinity };
            }
            return null;
        },
        middle: () => {
            if (!pet || pet.isDestroyed()) return 0;
            const b = pet.getBounds();
            return b.x + b.width / 2;
        },
        worldPerPx: () => metrics.worldPerPx,
        measured: () => !!petFrame,
        lastHeardAt: () => chat?.lastHeardAt() ?? 0,
        refit: () => {
            // the room under her feet comes and goes below her: she stays where she is, even partly off the screen
            fitKeepsMiddle = true;
            applyFit();
        },
        slide: slideBy,
        play: (clipId) => pet?.webContents.send("idle:do", clipId),
        toGround: hopToGround,
        // (she starts sitting down, or is on her feet again: whether her legs go in front of the Dock)
        rewatch: () => {
            updateWatcher();
            levelPet();
        },
        settle: () => startFall(0, 0, "settle"),
        say: (zone, top, on) =>
            presets?.say({
                kind: "perch",
                zone,
                ...(top ? { top } : {}),
                // (her wand is her own platform too: where it has no line of its own, her platform's)
                ...(on === "own" ? { own: true } : on === "ground" ? { ground: true } : on === "wand" ? { own: true, wand: true } : {})
            }) ?? null,
        lastLineAt: () => presets?.lastLineAt() ?? 0,
        noteDoing: (d) => chat?.noteDoing(d),
        appOf: (id) => {
            const app = (watcher.latest ?? []).find((w) => w.id === id)?.app;
            return app && chat?.life.mayNameApp(app) ? app : null;
        },
        ownName: (id) => (isPlatformId(id) ? (platform?.name() ?? null) : null),
        mood: () => chat?.life.mood() ?? null,
        offWand,
        wandTurn: () => wand?.turn() ?? 0
    });
    platform = setupPlatform({
        getConfig: () => config,
        saveConfig,
        preload: join(here, "../preload/index.cjs"),
        loadPage,
        pet: () => pet,
        cursor: () => cursorPoint(),
        her: () => {
            if (!pet || pet.isDestroyed()) return null;
            // as she stands: her window may be bigger just now (sitting, walking, a dance)
            const path = config.currentModel;
            const b = pet.getBounds();
            const fit = fitPetWindow((path && config.modelExtents[path]) || null, SIZE_PRESETS[config.size], screen.getDisplayMatching(b).workArea);
            return { bounds: { x: Math.round(b.x + (b.width - fit.width) / 2), y: b.y, width: fit.width, height: fit.height }, feet: fit.height * footRatioOf(fit.frame) };
        },
        seatRoom: () => ledge?.widest() ?? null,
        hidden: () => hidden || tuckedAway || !pet || pet.isDestroyed(),
        setOwn: (slab) => watcher.setOwn(slab ? [{ id: PLATFORM_ID, ...slab }] : []),
        onIt: () => onPlatform() || (!!lift && !!platform?.slab()),
        free: () =>
            !!pet &&
            !pet.isDestroyed() &&
            !hidden &&
            !tuckedAway &&
            !dragging &&
            !fall &&
            !byHand &&
            !lift &&
            // (standing on something; 松手后落下 off, wherever you left her: her wand comes there too)
            (!!perch || !config.dropToSurface) &&
            !(walker?.busy() ?? false) &&
            !(approach?.active ?? false) &&
            !(ledge?.busy ?? false) &&
            !idle?.extent(),
        lift: liftToPlatform,
        carried: () => walker?.noteSpot(),
        wandReady: () => !!wand?.loaded && (ledge?.canWand() ?? false),
        onWand: () => ledge?.onWand() ?? false,
        wandUp,
        wandDown: (why, word) => {
            if (ledge?.onWand()) void ledge.standUp(why, word);
        },
        mood: () => chat?.life.mood() ?? null,
        quiet: () => !!chat && (chat.life.focusing() || chat.life.meeting()),
        wandKit: (ask) => wand?.find(ask) ?? Promise.resolve(false),
        noteDoing: (d) => chat?.noteDoing(d)
    });
    createPetWindow();
    createTray();
    registerShortcut();
    screen.on("display-added", (_e, d) => screensChanged("display added:", d));
    screen.on("display-removed", (_e, d) => screensChanged("display removed:", d));
    screen.on("display-metrics-changed", (_e, d, changed) => screensChanged("display changed:", d, changed));
    // sleeping, waking, locking: in the log, to line up with what she did then
    for (const event of ["suspend", "resume", "lock-screen", "unlock-screen", "user-did-become-active", "user-did-resign-active"] as const)
        (powerMonitor as NodeJS.EventEmitter).on(event, () => console.log(`[power] ${event}`));
    // clicking the Dock icon brings her back too
    app.on("activate", () => showPet());
    if (process.env["PHROLOVA_DEBUG"]) exposeForTests();
});

/** Debug / automated tests: hooks for things that normally go through native menus and dialogs */
function exposeForTests(): void {
    (globalThis as unknown as { __phrolovaMain: unknown }).__phrolovaMain = {
        hide: hidePet,
        show: showPet,
        turnTo,
        resetPosition,
        /** Click one of the right-click menu's own commands (top level, by its label; not the switches) */
        menuClick: (label: string) => {
            const item = menuTemplate(false).find((i) => i.label === label && i.type !== "checkbox" && i.type !== "radio");
            if (!item?.click || item.enabled === false) return false;
            (item.click as () => void)();
            return true;
        },
        removeModel: applyRemoveModel,
        removeModelAndTrash,
        removeModelsAndTrash,
        trashBlock,
        trashPlan,
        removeDialogOptions: (path: string) => {
            const { plan: _plan, ...o } = removeModelsDialogOptions([path]);
            return { ...o, block: trashBlock(path) };
        },
        removeModelsDialogOptions: (paths: string[]) => removeModelsDialogOptions(paths),
        openModels: () => modelsWin?.open(pet),
        modelsWindow: () => modelsWin?.window()?.webContents.id ?? null,
        modelsState: modelsWindowState,
        addModel: (path: string) => {
            if (!config.models.some((m) => m.path === path)) config.models.push({ name: basename(path), path });
            saveConfig();
        },
        addModelsFrom,
        wardrobeLabels: () => {
            const walk = (items: Electron.MenuItemConstructorOptions[]): unknown[] =>
                items.filter((i) => i.type !== "separator").map((i) => (i.submenu ? { [i.label!]: walk(i.submenu as Electron.MenuItemConstructorOptions[]) } : i.label));
            return walk(wardrobeTree());
        },
        openParts,
        openWorkshop: () => workshop?.open(),
        idle: {
            state: () => idle?.test.state(),
            ask: (what: string) => idle?.test.ask(what),
            setEnv: (env: { idleSec?: number; quiet?: boolean; hour?: number } | null) => idle?.test.setEnv(env),
            rescan: () => idle?.test.rescan(),
            set: (patch: Partial<AppConfig["idle"]>) => {
                config.idle = normalizeIdle({ ...config.idle, ...patch });
                saveConfig();
                idle?.test.rescan();
            },
            extent: () => idle?.extent() ?? null
        },
        workshopDir: () => workshop?.libraryDir(),
        startFall,
        walk: {
            to: (x: number, style?: WalkStyle) => walker?.walkTo(x, "test", { asked: true, style }),
            state: () => walker?.test.state() ?? null,
            stroll: (far: boolean) => walker?.test.stroll(far),
            aside: () => walker?.test.aside(),
            setEnv: (env: { idleSec?: number; quiet?: boolean; hour?: number; fullScreen?: boolean } | null) => walker?.test.setEnv(env),
            set: (patch: Partial<AppConfig["life"]["walk"]>) => {
                config.life = normalizeLife({ ...config.life, walk: { ...config.life.walk, ...patch } });
                saveConfig();
                chat?.life.settingsChanged();
            },
            menu: (forTray: boolean) =>
                (walker?.menuItems(forTray)[0]?.submenu as Electron.MenuItemConstructorOptions[] | undefined)
                    ?.filter((i) => i.type !== "separator")
                    .map((i) => ({ label: i.label, enabled: i.enabled !== false })) ?? [],
            /** Click one of the 「走动」 menu's commands (not the switches) */
            menuClick: (forTray: boolean, label: string) => {
                const item = (walker?.menuItems(forTray)[0]?.submenu as Electron.MenuItemConstructorOptions[] | undefined)?.find((i) => i.label === label);
                if (!item?.click || item.enabled === false) return false;
                (item.click as () => void)();
                return true;
            },
            strollSoon: () => walker?.test.strollSoon(),
            unattendedFor: (min: number) => walker?.test.unattendedFor(min),
            visit: () => walker?.test.visit() ?? null,
            expire: () => walker?.test.expire(),
            clearVisit: () => walker?.test.clearVisit(),
            mood: () => walker?.test.mood() ?? null,
            peekTell: () => walker?.test.peekTell() ?? [],
            /** She heard her name (as the wake word does, without the listening that follows) */
            called: () => walker?.called(),
            aboutToSpeak: (bedtime: boolean) => walker?.aboutToSpeak(bedtime),
            away: () => walker?.away ?? false,
            hidden: () => hidden,
            hide: () => hidePet(),
            show: () => showPet(),
            tray: () => menuTemplate(true).map((i) => i.label ?? null),
            comeOver,
            approach: (kind: ApproachKind | "mood") => approach?.come(kind, "test"),
            approachState: () => approach?.test.state() ?? null,
            approachOverdue: () => approach?.test.overdue(),
            approachMenu: () =>
                ((approach?.menuItems()[0]?.submenu as Electron.MenuItemConstructorOptions[] | undefined) ?? []).filter((i) => i.type !== "separator").map((i) => i.label ?? ""),
            perch: () => perch?.kind ?? null
        },
        /** Sitting on a window's edge (main/ledge.ts) */
        ledge: {
            state: () => ledge?.test.state() ?? null,
            setAuto: (on: boolean) => ledge?.test.setAuto(on),
            sit: (pose?: LedgePose) => ledge?.test.sit(pose) ?? false,
            pose: (pose: LedgePose) => ledge?.test.pose(pose),
            stand: () => ledge?.test.stand() ?? Promise.resolve(false),
            leftAlone: (minutes: number) => ledge?.test.leftAlone(minutes),
            need: (kind: "stand" | "ground", clipId: string) => ledge?.test.need(kind, clipId),
            tick: () => ledge?.test.tick(),
            ride: (what: "fling" | "carried") => ledge?.test.ride(what),
            talk: (on: boolean) => ledge?.test.talk(on),
            context: () => ledge?.contextLines() ?? [],
            set: (mode: unknown) => {
                config.onWindow = normalizeOnWindow(mode);
                saveConfig();
                ledge?.test.tick();
            },
            menu: (which = 0) => ((ledge?.menuItems()[which]?.submenu as Electron.MenuItemConstructorOptions[] | undefined) ?? []).map((i) => ({ label: i.label, checked: !!i.checked })),
            menuClick: (label: string, which = 0) => {
                const item = ((ledge?.menuItems()[which]?.submenu as Electron.MenuItemConstructorOptions[] | undefined) ?? []).find((i) => i.label === label);
                if (!item?.click) return false;
                (item.click as () => void)();
                return true;
            },
            toGround: () => hopToGround(),
            /** 「在屏幕底」, as the menu would set it */
            setGround: (mode: unknown) => {
                config.onGround = normalizeOnGround(mode);
                saveConfig();
                ledge?.test.tick();
            },
            groundWait: (ms: number | null) => ledge?.test.groundWait(ms),
            /** A Dock this tall under the bottom of the screen (px; null: the screen's own); her window's level now */
            fakeDock: (px: number | null) => {
                fakeDock = px;
                levelPet();
            },
            level: () => petLevel
        },
        /** Her own platform (main/platform.ts) */
        platform: {
            state: () => (platform ? { ...platform.test.state(), onIt: onPlatform(), lifting: !!lift } : null),
            set: (look: "glass" | "wand" | null) => platform?.test.set(look),
            callUp: () => platform?.test.callUp(),
            /** As 「让她下来」 would (her wand) */
            comeDown: () => platform?.test.comeDown(),
            drag: (phase: "start" | "move" | "end") => platform?.test.drag(phase),
            tick: () => platform?.test.tick(),
            upAfter: (ms: number | null) => platform?.test.upAfter(ms),
            /** 随她 on her wand: up again this long after getting off it, off again after sitting this long (ms; null: her own whiles) */
            whim: (up: number | null, sit: number | null) => platform?.test.whim(up, sit),
            menu: () => ((platform?.menuItems()[0]?.submenu as Electron.MenuItemConstructorOptions[] | undefined) ?? []).filter((i) => i.label).map((i) => ({ label: i.label, checked: !!i.checked, enabled: i.enabled !== false })),
            menuClick: (label: string) => {
                const item = ((platform?.menuItems()[0]?.submenu as Electron.MenuItemConstructorOptions[] | undefined) ?? []).find((i) => i.label === label);
                if (!item?.click || item.enabled === false) return false;
                (item.click as () => void)();
                return true;
            },
            lift: () => liftToPlatform(),
            /** What she stands on, as the window list has it: other apps' windows alone, and with her platform */
            windows: () => ({ latest: watcher.latest, others: watcher.others })
        },
        wand: {
            /** Her kit (where it was found), whether her page read the wand from it, and whether she is on it */
            state: () => (wand ? { ...wand.test.state(), on: perch?.kind === "wand", sides: ledge?.test.state().wand ?? 0 } : null),
            /** Up onto it now, as her platform's clock would have her; false: not now */
            up: () => wandUp(),
            /** As if her kit were looked for again (`ask`: with the folder dialog) */
            find: (ask: boolean) => wand?.find(ask) ?? Promise.resolve(false)
        },
        chat: {
            script: (replies: string[]) => chat?.test.script(replies),
            requests: () => chat?.test.requests() ?? [],
            decide: (verdicts: { speak: boolean; why: string }[]) => chat?.test.decide(verdicts),
            decisions: () => chat?.test.decisions() ?? [],
            /** The sunsets you watched together from her terrace (times, from the chat log) */
            sunsets: () => chat?.sunsets() ?? []
        },
        life: {
            /** Dim the screen as at bedtime (0 = off): the dimmer windows and the snooze bar */
            dim: (level: number) => chat?.life.test.dim(level),
            /** As if she told you something outside the chat (a reminder, bedtime…) */
            notice: (n: LifeNotice) => chat?.life.test.notice(n)
        },
        home: {
            open: () => home?.open(),
            leave: () => home?.leave(),
            away: () => home?.test.away(),
            back: () => home?.test.back(),
            state: () => home?.test.state(),
            /** You are with her on her terrace as the sun goes down */
            atSunset: () => home?.atSunset() ?? false,
            layoutPath: (room: string) => home?.test.layoutPath(room),
            addRoom: (path: string) => {
                if (!config.home.rooms.some((r) => r.path === path)) config.home.rooms.push({ name: basename(path).replace(/\.[^.]+$/, ""), path });
                config.home.currentRoom = path;
                saveConfig();
            },
            setHome: (patch: Partial<AppConfig["home"]>) => {
                config.home = normalizeHome({ ...config.home, ...patch });
                saveConfig();
            },
            /** Where she is at home (PHROLOVA_HER_PLACE=1): her pick now, moving on, invitations, a pretend clock */
            place: {
                pick: () => home?.test.pick() ?? null,
                mayGo: () => home?.test.mayGo() ?? null,
                awayFor: (ms: number) => home?.test.awayFor(ms),
                invite: (path: string, activity: RoomActivity | null) => home?.test.invite(path, activity),
                at: (over: Partial<PlaceNow> | null) => home?.test.placeAt(over)
            }
        },
        /** The doors to her rooms while you carry her: where they are, which one the cursor is over */
        doors: {
            state: () => doors?.state() ?? null,
            rooms: () => home?.doors() ?? []
        },
        phone: {
            open: () => phone?.open(),
            status: () => phone?.test.status(),
            port: () => phone?.test.port(),
            setEnabled: (on: boolean) => phone?.test.setEnabled(on),
            inCall: () => phone?.test.inCall(),
            setAway: (away: boolean | null) => phone?.test.setAway(away),
            pushed: () => phone?.test.pushed() ?? []
        },
        presets: {
            reactions: () => presets?.test.reactions() ?? [],
            status: () => presets?.test.status() ?? null,
            /** Make the recordings of the lines in these categories (all when none are named) */
            make: (cats?: string[]) => presets?.test.make(cats ? (l) => cats.includes(l.cat) : undefined),
            /** Something the app noticed: she says a line on the desktop (the text, or null) */
            say: (what: Happening) => presets?.say(what) ?? null,
            back: (awayMs: number) => presets?.back(awayMs) ?? null,
            mumble: () => presets?.test.mumbleNow() ?? null,
            askMusic: () => presets?.test.askMusicNow() ?? null,
            lastLineAt: () => presets?.lastLineAt() ?? 0
        },
        voiceStatus: () => voiceStatus(),
        /** As if the listening shortcut was pressed */
        listen,
        updateVoice,
        setFakeWindows: (windows: ScreenWindow[] | null) => watcher.setFake(windows),
        /** As if parts were ticked / unticked in the "隐藏部件" window */
        setParts,
        noteMouseButton,
        setFakeCursor: (p: { x: number; y: number } | null) => {
            fakeCursor = p;
        },
        /** With a pretend cursor: whether the left button is down, as the window list would tell it */
        setFakeButton: (down: boolean | null) => {
            fakeButton = down;
        },
        menuLabels: () => {
            const labels = (items: Electron.MenuItemConstructorOptions[]): unknown[] =>
                items.filter((i) => i.label).map((i) => (Array.isArray(i.submenu) ? { [i.label!]: labels(i.submenu) } : i.label));
            return labels(menuTemplate(false));
        },
        state: () => ({
            hidden,
            // shown to you (macOS puts her away by transparency, so the window itself stays on screen)
            visible: !!pet && pet.isVisible() && !tuckedAway,
            orderedIn: pet?.isVisible() ?? false,
            opacity: pet?.getOpacity() ?? 0,
            perch,
            falling: !!fall,
            dragging,
            bounds: pet?.getBounds(),
            workArea: pet ? displayUnderPet().workArea : null,
            footOffset: footOffset(),
            metrics,
            shortcut: registeredShortcut,
            ignoringMouse,
            tray: !!tray
        })
    };
}

app.on("window-all-closed", () => {
    app.quit();
});

/** Makes sure 「退出」 ends the app (see quitting.ts) */
const quitGuard = new QuitGuard({
    windows: () =>
        BrowserWindow.getAllWindows()
            .filter((w) => !w.isDestroyed())
            .map((w) => ({ name: w.getTitle() || basename(w.webContents.getURL()) || `#${w.id}`, destroy: () => w.destroy() })),
    release: releaseEverything,
    // app.exit() and process.exit() wait for the windows too: this one does not
    hardExit: () => (process as NodeJS.Process & { reallyExit: (code: number) => never }).reallyExit(0),
    log: (m) => console.log(m)
});

/** What is let go when the app ends: by will-quit, or by the quit guard when Electron never gets there */
let released = false;
function releaseEverything(): void {
    if (released || !firstInstance) return; // handed over to the one already running: nothing was started
    released = true;
    home?.dispose();
    doors?.dispose();
    idle?.dispose();
    walker?.dispose();
    approach?.dispose();
    ledge?.dispose();
    platform?.dispose();
    globalShortcut.unregisterAll();
    watcher.stop();
    ears?.dispose();
    voice?.shutdown();
}

app.on("will-quit", () => {
    quitGuard.done();
    releaseEverything();
});

/** The first 「退出」: she leaves at once, and nothing may bring a window back from now on */
function startLeaving(): void {
    // an error from here on is written to the log, not shown in a dialog that would hold the quit up
    process.on("uncaughtException", (err) => console.error("[退出] 退出途中出错（不管它）:", err));
    // a window opened during the quit is never closed by it, and the quit then waits for it forever
    app.on("browser-window-created", (_e, w) => console.warn(`[退出] 退出途中又开了一个窗口 #${w.id}，会在收尾时关掉`));
    // her ears first: their hidden window, closed by the quit, used to open itself again at once
    ears?.dispose();
    // she goes now, while the chat still puts the conversation away (that can take up to 20 s)
    if (pet && !pet.isDestroyed()) {
        pet.setIgnoreMouseEvents(true);
        pet.hide();
    }
    // her platform goes with her
    platform?.dispose();
}

// Before quitting, let the chat log the reply in progress (what isn't folded into her memory yet is folded in after the
// next start)
let quitting = false;
app.on("before-quit", (e) => {
    if (saveTimer) saveConfig(); // flush changes that are still waiting to be written
    // the visit to her study goes into the chat log before the conversation is folded into her memory
    home?.flushVisit();
    if (quitGuard.begin()) startLeaving();
    if (quitting || !chat) {
        // nothing holds it any more: Electron closes every window now
        quitGuard.closingWindows();
        return;
    }
    quitting = true;
    e.preventDefault();
    presets?.shutdown();
    void Promise.allSettled([chat.shutdown(), phone?.shutdown()]).finally(() => app.quit());
});
