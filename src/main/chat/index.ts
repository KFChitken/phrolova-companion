// Wires the chat core into the app: IPC for every window, the global shortcut, the chat history and
// settings windows, her speaking first, and folding conversations into memory at the right moments.
import { app, BrowserWindow, globalShortcut, ipcMain, type MenuItemConstructorOptions, net, powerMonitor, screen, shell } from "electron";
import { join } from "node:path";

import {
    type ChatContext,
    type ChatEvent,
    type ChatSettings,
    type ChatSettingsPatch,
    type ChatSource,
    type ChatStatus,
    type InterruptReason,
    type LogEntry,
    type ModelId,
    type Playback,
    type SendMeta,
    type ProviderId,
    type TogetherKind,
    activeProvider,
    claudeAllowed,
    effectiveChatSettings,
    providerOf,
    worthRemembering
} from "../../shared/chat";
import type { Doing } from "../../shared/doings";
import { type AppConfig, normalizeChatSettings } from "../../shared/config";
import type { Happening } from "../../shared/presets";
import type { GiveResult } from "../../shared/sense";
import { type LifeFeature, setupLife } from "../life";
import { readVoice } from "../../shared/listen";
import type { OfflinePack, OfflineRefusal, OfflineTurn } from "../../shared/offline";
import { BAILIAN_HOST, BailianProvider, testBailianKey } from "./bailian";
import { setupBubble } from "./bubble";
import { broadcast } from "../broadcast";
import { Hearing, type HearingStatus } from "./hearing";
import { ChatCore } from "./core";
import { DoingsBook } from "./doings";
import { dayKey, MemoryStore } from "./memory";
import type { ProactiveCue } from "./prompt";
import defaultHobbies from "../life/hobbies-default.md?raw";
import defaultPersona from "./persona-default.md?raw";
import { ProactiveScheduler } from "./proactive";
import { AnthropicProvider, type ChatProvider, FakeProvider, replyOptions, testKey } from "./provider";
import { KeyStore } from "./secrets";
import { PRICES, UsageLedger } from "./usage";
import { bailianWeb } from "./web";

/** What came with a message from a window or the phone, checked */
function cleanMeta(meta: unknown): SendMeta {
    const m = meta && typeof meta === "object" ? (meta as Record<string, unknown>) : {};
    const out: SendMeta = {};
    if (typeof m["userEmotion"] === "string") out.userEmotion = m["userEmotion"].slice(0, 20);
    const voice = readVoice(m["voice"]);
    if (voice) out.voice = voice;
    return out;
}

export interface ChatHost {
    getConfig: () => AppConfig;
    saveConfig: () => void;
    getPet: () => BrowserWindow | null;
    /** Brings her back if she was hidden (藏起来) */
    showPet: () => void;
    /** She is hidden: she doesn't speak first then */
    isHidden: () => boolean;
    /**
     * The desktop pet is put away (hidden, or in her home): her bubble beside it stays away too. At home she is not
     * hidden for speaking first, but the pet's bubble must not come up over her home
     */
    petAway?: () => boolean;
    /** You are in her home with her (looking at it, the screen not locked): however still you sit, you are not away */
    withHer?: () => boolean;
    /** Where the chat shortcut opens the input bar instead of the pet (her home, while you are there) */
    getInputWindow?: () => BrowserWindow | null;
    /** Bedtime: she walks over to the middle of the screen */
    comeOver?: () => void;
    /** Her voice service while it runs (what she hears from videos is turned into text by its recogniser) */
    voice?: () => { url: string; token: string } | null;
    /** Absolute path of the preload script */
    preload: string;
    /** Loads a renderer page (e.g. "chat.html") with a hash into a window */
    loadPage: (win: BrowserWindow, page: string, hash: string) => void;
    /** Her window lets every click through, also over her (level 3: while she uses the mouse herself) */
    clickThrough?: (on: boolean) => void;
    /** Where you touched her lately and what she said back (her pre-made lines), and today's count */
    touches?: () => string[];
    /** The touches since her memory was last reorganised (`upTo`), for her diary */
    touchSummary?: (upTo: string | null) => string;
    /** She has just started to speak first (why): on the desktop she comes over to you as she does */
    aboutToSpeak?: (reason: ProactiveCue["reason"]) => void;
    /** A pre-made line for something that happened (bedtime when she can't speak live, you put it off…): its text, or null */
    presetSay?: (what: Happening) => string | null;
    /** Back at the computer and she didn't speak live: a pre-made line, maybe */
    presetBack?: (awayMs: number) => string | null;
    /** You are with her on her terrace as the sun goes down (golden hour or the blue hour after it) */
    atSunset?: () => boolean;
    /** She said she gets onto her lycoris wand (〔坐法杖〕: true) or off it (〔收起法杖〕: false) */
    wand?: (up: boolean) => void;
}

/** Told to her in every message typed on the phone while the Mac is away */
const OFFLINE_NOTE = [
    "Mac 不在：对方在手机上跟你打字，你也只能在手机上打字回话，对方听不到你的声音。",
    "这时你看不到对方的屏幕和图片，上不了网，放不了歌，也动不了对方的电脑；答应的提醒和睡觉时间，等 Mac 回来才记下。"
];

/** What the phone page may do with the conversation (see src/main/phone) */
export interface ChatBridge {
    /** A message typed on the phone, or said in a video call */
    send: (text: string, meta?: SendMeta, via?: "phone" | "call") => number | null;
    /** A picture sent from the phone (already shrunk there), with what you wrote */
    givePicture: (data: Uint8Array, name: string, text: string) => Promise<GiveResult>;
    /** A video sent from the phone: whether she can take one now, where it goes, and handing it to her */
    phoneVideo: LifeFeature["phoneVideo"];
    /** While set, the call's window gets every chat event and the pet and her home none (null: back to normal) */
    setCallWindow: (win: BrowserWindow | null) => void;
    interrupt: () => void;
    /** Every chat event, the Mac's own turns included; returns a function that stops listening */
    subscribe: (cb: (e: ChatEvent) => void) => () => void;
    historyDays: () => string[];
    historyDay: (day: string) => LogEntry[];
    status: () => ChatStatus;
    /** Calls back when the settings or a key change; returns the unsubscribe */
    onStatus: (cb: () => void) => () => void;
    /** Talking on the phone while the Mac is away (see shared/offline.ts) */
    offline: {
        /** Why the phone can't talk to her on its own now (Hong Kong, another provider); null: it can */
        blocked: () => string | null;
        /** Her bag, all but its key and cap; or why the phone can't talk to her on its own now */
        pack: () => Omit<OfflinePack, "key" | "dailyUsd"> | OfflineRefusal;
        /** Checks a Claude key before the phone gets it (a free call: the list of models) */
        checkKey: (key: string) => Promise<{ ok: boolean; message: string }>;
        /** The Mac's own Claude key (when you let the phone use it); null: none */
        macKey: () => string | null;
        /** What was said on the phone, handed back; false: she is in the middle of a reply, try again */
        absorb: (turns: OfflineTurn[]) => boolean;
    };
}

export interface ChatFeature {
    /** Items for the pet's right-click menu */
    menuItems: () => MenuItemConstructorOptions[];
    /** For the phone page */
    bridge: ChatBridge;
    /** Opens the input bar at her feet */
    openInput: () => void;
    shutdown: () => Promise<void>;
    /** Her rights: bedtime, promises, focus time (the phone listens to `life.onNotice`) */
    life: LifeFeature;
    /** She speaks first (her pre-made lines' follow-ups); the turn's id, or null when she can't now */
    speakFirst: (cue: ProactiveCue) => number | null;
    /** A reply is being written or spoken */
    talking: () => boolean;
    /** When you last sent her a message (epoch ms, 0 = not since the app started) */
    lastHeardAt: () => number;
    /** How close she thinks you are (null: she hasn't said yet) */
    stage: () => string | null;
    /** When the sunsets you watched together from her terrace went down (ms, oldest first), from the chat log */
    sunsets: () => number[];
    /** Her day (from 4 AM) for a moment */
    dayOf: (t: number) => string;
    /**
     * A line in the chat log that her memory picks up. `together`: time you two spent together (kept even when
     * nothing was said); `ended`: that time is over. It is folded into her memory with everything else at the next
     * quiet spell, the new day or the next start (not on its own: that cost a call each time)
     */
    logEvent: (text: string, together?: TogetherKind, ended?: boolean) => void;
    /**
     * Something she did by herself (walked over, said a pre-made line, wrote her score in her study, danced …): written
     * in her little book (shared/doings.ts); her next message is told, and her diary
     */
    noteDoing: (d: Omit<Doing, "t">) => void;
    /** How you usually sound, as far as she has learnt it (for the settings), and forgetting it */
    hearing: { status: () => HearingStatus; forget: () => void };
    /** She is answering (or speaking first) right now */
    busy: () => boolean;
    /** When you last talked (null: not since she started) */
    lastChat: () => Date | null;
    /**
     * Tests (PHROLOVA_FAKE_CHAT=1 only): what she answers next, the requests the fake model got, and what the
     * fake deciding model says next about speaking first (with none scripted she wants to speak)
     */
    test: { script: (replies: string[]) => void; requests: () => unknown[]; decide: (verdicts: { speak: boolean; why: string }[]) => void; decisions: () => unknown[] };
}

/** Scripted replies for PHROLOVA_FAKE_CHAT=1 (screenshots and tests: no key, no cost) */
const FAKE_REPLIES = [
    "〔平静·点头〕……嗯，我在。〔思考〕今天的旋律，听起来有些疲惫。",
    "〔微笑〕这样啊。〔平静·歪头〕那就先休息一下，我替你守着这一小节。",
    "〔轻笑〕你还真是不肯停下来。〔平静〕去喝点水吧。"
];

/** Her past as shipped (her-past/*.md), by file name; copied into her memory folder, never over the user's edits */
const PAST: Record<string, string> = Object.fromEntries(
    Object.entries(import.meta.glob<string>("./her-past/*.md", { query: "?raw", import: "default", eager: true })).map(([path, text]) => [
        path.slice(path.lastIndexOf("/") + 1),
        text
    ])
);

export function setupChat(host: ChatHost): ChatFeature {
    const userData = app.getPath("userData");
    const memoryDir = join(userData, "弗洛洛的记忆");
    const memory = new MemoryStore(memoryDir, defaultPersona, undefined, { past: PAST, hobbies: defaultHobbies });
    const doings = new DoingsBook(memoryDir);
    const ledger = new UsageLedger(join(userData, "chat-usage.json"), () => memory.today());
    const hearing = new Hearing(join(userData, "voice-tone.json"), undefined, (m) => console.warn(m));
    // one key per provider, each encrypted in its own file
    const keys: Record<ProviderId, KeyStore> = {
        claude: new KeyStore(join(userData, "api-key.bin"), "ANTHROPIC_API_KEY"),
        bailian: new KeyStore(join(userData, "bailian-key.bin"), "DASHSCOPE_API_KEY")
    };
    const fake = process.env["PHROLOVA_FAKE_CHAT"] === "1";
    const fakeProvider = fake ? new FakeProvider({ delay: 40 }) : null;

    /** As saved (what the settings window shows and changes) */
    const settings = (): ChatSettings => host.getConfig().chat;
    /** As used: the active provider's models (阿里云百炼 whenever 「我在香港」 is on) */
    const active = (): ChatSettings => effectiveChatSettings(settings());
    /** Why the phone can't ask Claude itself now; null: it can */
    const offlineBlocked = (): string | null => {
        if (settings().inHongKong) return "开着「我在香港」：手机上不能自己找 Claude";
        const s = active();
        if (s.provider !== "claude" || providerOf(s.model) !== "claude") return "Mac 现在用的是阿里云百炼：手机上暂时只能用 Claude 自己聊";
        return null;
    };
    const providerName = (): string => (active().provider === "bailian" ? "阿里云百炼" : "Claude");

    let provider: { id: ProviderId; key: string; instance: ChatProvider } | null = null;
    const getProvider = (): ChatProvider | null => {
        if (fakeProvider) {
            if (fakeProvider.replies.length === 0) fakeProvider.replies.push(...FAKE_REPLIES);
            return fakeProvider;
        }
        // In Hong Kong this is always 百炼: Claude is never asked, even when its key is there
        const id = active().provider;
        const found = keys[id].get();
        if (!found) return (provider = null);
        if (provider?.id !== id || provider.key !== found.key) {
            const instance: ChatProvider =
                id === "bailian" ? new BailianProvider({ apiKey: found.key, web: bailianWeb((url, init) => net.fetch(url, init), BAILIAN_HOST, found.key) }) : new AnthropicProvider(found.key);
            provider = { id, key: found.key, instance };
        }
        return provider.instance;
    };

    // the speech bubble beside her head (its own window, so it never covers her face)
    const bubble = setupBubble({ ...host, isHidden: () => host.petAway?.() ?? host.isHidden() });

    type WindowKind = "history" | "settings" | "rights" | "eyes";
    const windows = new Map<WindowKind, BrowserWindow>();
    const statusListeners = new Set<() => void>();
    /** Settings or a key changed: the windows and the phone service hear of it */
    const statusChanged = (): void => {
        broadcast("chat:status", status());
        for (const cb of statusListeners) cb();
    };

    // created right below: the core asks it for context lines and hands it the commands in her replies
    let life: LifeFeature | null = null;
    // A conversation typed on the phone is answered on the phone: the pet and her home don't show or say it
    // (only the chat history window follows along). The phone gets every event, the Mac's own turns included.
    // During a video call, the call's window is where she is: it gets every event, and the pet and home none.
    const phoneTurns = new Set<number>();
    const phoneListeners = new Set<(e: ChatEvent) => void>();
    let callWindow: BrowserWindow | null = null;
    const fromPhone = (source: ChatSource | null | undefined): boolean => source === "phone" || source === "call";
    const emit = (e: ChatEvent): void => {
        if (e.type === "start" && fromPhone(e.source)) {
            phoneTurns.add(e.turnId);
            if (phoneTurns.size > 50) phoneTurns.delete(phoneTurns.values().next().value!);
        }
        const phoneOnly = e.type === "user" ? fromPhone(e.source) : "turnId" in e && phoneTurns.has(e.turnId);
        if (callWindow && !callWindow.isDestroyed()) {
            callWindow.webContents.send("chat:event", e);
            for (const w of windows.values()) if (!w.isDestroyed()) w.webContents.send("chat:event", e);
        } else if (phoneOnly) {
            for (const w of windows.values()) if (!w.isDestroyed()) w.webContents.send("chat:event", e);
        } else {
            broadcast("chat:event", e);
        }
        life?.onChatEvent(e);
        for (const cb of phoneListeners) {
            try {
                cb(e);
            } catch (err) {
                console.warn("[手机] 转发对话事件出错：", (err as Error).message);
            }
        }
    };

    /** The sunsets you watched together (sunsets() below), once read */
    let sunsetTimes: number[] | null = null;

    const core = new ChatCore({
        memory,
        ledger,
        getProvider,
        getSettings: active,
        providerName,
        emit,
        getLife: () => {
            const life = host.getConfig().life;
            // level 3 is offered to her only where it can run: on Claude, as 弗洛洛.app
            const usable = fake || (process.platform === "darwin" && app.isPackaged && claudeAllowed(active()));
            return usable || !life.actions.computer ? life : { ...life, actions: { ...life.actions, computer: false } };
        },
        language: () => host.getConfig().voice.language,
        lifeContext: (cue, viaPhone, talk) => life?.context(cue, viaPhone, talk) ?? [],
        hearing: (text, voice, source) => hearing.hear(text, voice, source, host.getConfig().voice.hearTone),
        listened: () => life?.listened() ?? [],
        musicSummary: () => life?.musicSummary() ?? null,
        onCommands: (commands, turnId) => {
            // her wand is the desktop's (main/platform.ts); the rest is her life's
            for (const c of commands) if (c.kind === "wand") host.wand?.(c.up);
            life?.onCommands(
                commands.filter((c) => c.kind !== "wand"),
                turnId
            );
        },
        takeShare: () => life?.takeShare() ?? null,
        onConsolidated: (extras) => life?.onConsolidated(extras),
        signature: () => life?.signature() ?? null,
        mood: () => life?.moodText() ?? null,
        touches: () => host.touches?.() ?? [],
        touchSummary: () => host.touchSummary?.(memory.consolidatedUpTo()) ?? "",
        doings: (since) => doings.lines(since, memory.consolidatedUpTo()),
        doingsDiary: () => doings.diary(memory.consolidatedUpTo()),
        sunsets: () => ({ evening: host.atSunset?.() ?? false, times: sunsets() }),
        onImageCost: (usd) => life?.addVisionCost(usd),
        log: (m) => console.log(m)
    });
    core.init();

    /**
     * A line in the chat log for her memory. Time together that just ended waits for the next fold (a quiet spell after
     * talking, 4 AM, the next start), which takes everything since the last one; until then she is reminded of it
     */
    function logEvent(text: string, together?: TogetherKind, _ended = false): void {
        try {
            const t = new Date();
            memory.appendLog({ t: t.toISOString(), role: "event", text, ...(together ? { together } : {}) });
            if (together === "sunset") sunsetTimes?.push(t.getTime());
        } catch (err) {
            console.warn(`[记忆] 写聊天记录失败：${(err as Error).message}`);
        }
    }

    /** When the sunsets you watched together from her terrace went down: read from the chat log once, then kept up */
    function sunsets(): number[] {
        if (!sunsetTimes) {
            const times: number[] = [];
            try {
                for (const day of memory.listLogDays()) {
                    for (const e of memory.readLog(day)) if (e.role === "event" && e.together === "sunset") times.push(Date.parse(e.t));
                }
            } catch (err) {
                console.warn(`[记忆] 读一起看过的日落失败：${(err as Error).message}`);
            }
            sunsetTimes = times.filter(Number.isFinite).sort((a, b) => a - b);
        }
        return [...sunsetTimes];
    }

    life = setupLife({
        getConfig: host.getConfig,
        saveConfig: host.saveConfig,
        getPet: host.getPet,
        // her rights speak even when 主动说话 is off (they have their own switches); hidden, she sends a notification instead
        speak: (cue, opts) => {
            if (host.isHidden()) return null;
            const turn = core.proactive(cue, opts);
            if (turn !== null) host.aboutToSpeak?.(cue.reason);
            return turn;
        },
        // her pre-made lines: when she can't speak live (bedtime, sitting too long), or for things with no live words
        preset: (what) => (core.busy() ? null : (host.presetSay?.(what) ?? null)),
        send: (text, source, shot) => core.send(text, source, {}, shot ? { shot } : {}),
        busy: () => core.busy(),
        interrupt: () => core.interrupt("manual"),
        voice: () => host.voice?.() ?? null,
        mark: (m) => bubble.mark(m),
        logEvent,
        openRights: () => openWindow("rights"),
        openEyes: () => openWindow("eyes"),
        showPet: host.showPet,
        comeOver: () => host.comeOver?.(),
        memoryDir,
        memory,
        ledger,
        getProvider,
        chatSettings: active,
        fakeWeb: fake,
        userData,
        preload: host.preload,
        loadPage: host.loadPage,
        packaged: app.isPackaged,
        handsSource: app.isPackaged ? join(process.resourcesPath, "mac-hands", "hands.swift") : join(app.getAppPath(), "tools", "mac-hands", "hands.swift"),
        clickThrough: (on) => host.clickThrough?.(on)
    });

    // ---- global shortcut ----

    let hotkeyOk = true;
    let registered: string | null = null;
    function registerHotkey(): void {
        if (registered) globalShortcut.unregister(registered);
        registered = null;
        const accel = settings().hotkey;
        hotkeyOk = true;
        if (!accel) return;
        try {
            hotkeyOk = globalShortcut.register(accel, openInput);
            if (hotkeyOk) registered = accel;
        } catch {
            hotkeyOk = false;
        }
        if (!hotkeyOk) console.warn(`[对话] 快捷键 ${accel} 注册失败（可能被别的软件占用了），可以在「对话设置」里换一个`);
    }

    function openInput(): void {
        host.showPet();
        const home = host.getInputWindow?.() ?? null;
        const target = home ?? host.getPet();
        if (!target) return;
        // the pet is a non-activating panel on macOS: it takes the typing without bringing the app to the front
        // (which would switch to the desktop of the app's other windows). Her home is a normal window.
        if (process.platform === "darwin" && home) app.focus({ steal: true });
        target.focus();
        target.webContents.send("chat:open-input");
    }

    // ---- windows ----

    function openWindow(kind: WindowKind): void {
        const existing = windows.get(kind);
        if (existing && !existing.isDestroyed()) {
            existing.show();
            existing.focus();
            return;
        }
        const width = kind === "settings" ? 400 : 420;
        const height = kind === "history" ? 640 : 720;
        const pet = host.getPet();
        let x: number | undefined;
        let y: number | undefined;
        if (pet) {
            const b = pet.getBounds();
            const area = screen.getDisplayMatching(b).workArea;
            x = b.x - width - 12 >= area.x ? b.x - width - 12 : Math.min(b.x + b.width + 12, area.x + area.width - width);
            y = Math.max(area.y, Math.min(b.y + b.height - height, area.y + area.height - height));
        }
        const win = new BrowserWindow({
            width,
            height,
            x,
            y,
            title: { history: "聊天记录 · 弗洛洛", rights: "她的权利 · 弗洛洛", eyes: "她能看到的 · 弗洛洛", settings: "对话设置 · 弗洛洛" }[kind],
            useContentSize: true,
            minWidth: 320,
            minHeight: 360,
            resizable: true,
            minimizable: true,
            maximizable: false,
            fullscreenable: false,
            backgroundColor: "#1b1424",
            autoHideMenuBar: true,
            webPreferences: { preload: host.preload, contextIsolation: true, nodeIntegration: false, sandbox: false }
        });
        win.on("closed", () => windows.delete(kind));
        if (process.env["PHROLOVA_DEBUG"]) {
            win.webContents.on("console-message", (e) => console.log(`[chat:${kind}:${e.level}] ${e.message}`));
        }
        windows.set(kind, win);
        host.loadPage(win, "chat.html", kind);
    }

    // ---- status ----

    function status(): ChatStatus {
        const found = { claude: keys.claude.get(), bailian: keys.bailian.get() };
        const using = activeProvider(settings());
        return {
            hasKey: fake || !!found[using],
            keySource: fake ? "fake" : (found[using]?.source ?? null),
            provider: using,
            keys: {
                claude: { has: !!found.claude, source: found.claude?.source ?? null },
                bailian: { has: !!found.bailian, source: found.bailian?.source ?? null }
            },
            settings: settings(),
            todayUsd: ledger.todayUsd(),
            monthUsd: ledger.monthUsd(),
            todaySpend: ledger.breakdown(),
            memoryDir,
            hotkeyOk,
            herLinesKept: { curated: memory.readHerLines("curated") !== null, full: memory.readHerLines("full") !== null }
        };
    }

    function updateSettings(patch: ChatSettingsPatch): ChatStatus {
        const config = host.getConfig();
        const before = config.chat;
        config.chat = normalizeChatSettings({ ...before, ...patch, bailian: { ...before.bailian, ...(patch.bailian ?? {}) } });
        if (activeProvider(config.chat) !== activeProvider(before)) console.log(`[对话] 现在用${activeProvider(config.chat) === "bailian" ? "阿里云百炼" : " Claude"}${config.chat.inHongKong ? "（我在香港：不调用 Claude）" : ""}`);
        host.saveConfig();
        if (config.chat.hotkey !== before.hotkey) registerHotkey();
        statusChanged();
        return status();
    }

    const scheduler = new ProactiveScheduler();

    // ---- IPC ----

    ipcMain.handle("chat:send", async (_e, text: string, source: ChatSource, meta?: SendMeta) => {
        const t = String(text ?? "");
        // 「你看这个」: with pictures on, the window you are using goes with the message
        let shot: Awaited<ReturnType<LifeFeature["shotFor"]>> = null;
        try {
            shot = t.trim() ? ((await life?.shotFor(t)) ?? null) : null;
        } catch (err) {
            console.warn("[眼睛] 截图出错：", (err as Error).message);
        }
        return core.send(t, source ?? "pet", cleanMeta(meta), shot ? { shot } : {});
    });
    ipcMain.on("chat:interrupt", (_e, reason: InterruptReason) => core.interrupt(reason ?? "manual"));
    ipcMain.on("chat:set-context", (_e, ctx: ChatContext | null) => core.setContext(ctx));
    ipcMain.on("chat:playback", (_e, p: Playback) => core.reportPlayback(p));
    ipcMain.on("chat:poke", () => core.notePoke());
    ipcMain.handle("chat:pet-ready", () => {
        const decision = scheduler.startup(proactiveInput());
        return decision ? core.proactive(decision) !== null : false;
    });
    ipcMain.handle("life:test-outing", (_e, script: { browse?: unknown[]; json?: unknown[] }) => {
        // tests only: what the fake model "finds" on its next outing, and what it thinks of it
        if (!fakeProvider) return false;
        fakeProvider.browseReplies.push(...((script?.browse ?? []) as FakeProvider["browseReplies"]));
        fakeProvider.jsonReplies.push(...(script?.json ?? []));
        return true;
    });
    ipcMain.handle("chat:status", () => status());
    ipcMain.handle("chat:set-settings", (_e, patch: ChatSettingsPatch) => updateSettings(patch ?? {}));
    ipcMain.handle("chat:set-key", async (_e, key: string, which?: ProviderId) => {
        const id: ProviderId = which === "bailian" ? "bailian" : "claude";
        const name = id === "bailian" ? "阿里云百炼" : "Claude";
        key = String(key ?? "").trim();
        if (!key) return { ok: false, message: "密钥是空的" };
        // checking a Claude key is a call to Claude too
        if (id === "claude" && settings().inHongKong) return { ok: false, message: "「我在香港」开着时不连 Claude，回去以后再保存 Claude 的密钥" };
        const check = id === "bailian" ? await testBailianKey(key) : await testKey(key);
        if (!check.ok) {
            const message =
                check.kind === "auth"
                    ? `这个密钥无效（${name}拒绝了它）`
                    : check.kind === "network"
                      ? `连不上${name}，检查一下网络再试`
                      : check.kind === "credit"
                        ? `${name}的账户欠费或余额不足`
                        : `检查密钥时出错：${check.message}`;
            return { ok: false, message };
        }
        if (!keys[id].set(key)) return { ok: false, message: "这台电脑不能加密保存密钥（钥匙串不可用）" };
        statusChanged();
        return { ok: true, message: "已保存" };
    });
    ipcMain.handle("chat:clear-key", (_e, which?: ProviderId) => {
        keys[which === "bailian" ? "bailian" : "claude"].clear();
        statusChanged();
        return status();
    });
    // the flowers she picked for her dressing table (the bedroom's page puts them in: shared/flowers.ts)
    ipcMain.handle("chat:flowers", () => memory.flowers().pick);
    ipcMain.handle("chat:history-days", () => memory.listLogDays());
    ipcMain.handle("chat:history-day", (_e, day: string) => (/^\d{4}-\d{2}-\d{2}$/.test(String(day)) ? memory.readLog(day) : []));
    ipcMain.on("chat:open-memory", () => {
        memory.ensure();
        void shell.openPath(memoryDir);
    });
    ipcMain.on("chat:open-window", (_e, kind: WindowKind) => openWindow(kind === "settings" || kind === "rights" || kind === "eyes" ? kind : "history"));
    ipcMain.handle("chat:consolidate", () => core.consolidateNow());

    // ---- speaking first, and the day changing ----

    const proactiveInput = (): Parameters<ProactiveScheduler["tick"]>[0] => ({
        now: new Date(),
        idleSec: powerMonitor.getSystemIdleTime(),
        enabled: settings().proactive && status().hasKey && !host.isHidden(),
        busy: core.busy(),
        lastChatAt: core.lastChat(),
        // bedtime does the 1 AM line's job when it is on; focus time keeps her quiet
        lateNight: !host.getConfig().life.bedtime.enabled,
        quiet: life?.focusing() ?? false,
        withHer: host.withHer?.() ?? false,
        shareReady: (life?.shareReady() ?? false) && status().hasKey && !host.isHidden(),
        sense: life?.senseCue() ?? null
    });
    let lastDay = memory.today();
    // the new day's fold waits while she is talking, and is tried again on the next tick
    let dayFoldDue = false;
    const timer = setInterval(() => {
        const decision = scheduler.tick(proactiveInput());
        const back = scheduler.takeReturn();
        let spoke = false;
        // telling you what she saw doesn't count toward her daily limit
        if (decision) {
            const turn = core.proactive(decision, { count: decision.reason !== "share" });
            spoke = turn !== null;
            if (spoke && decision.reason === "sense") life?.takeSenseCue();
            if (spoke) host.aboutToSpeak?.(decision.reason);
        }
        // back after a while and she said nothing live (no key, over budget, too soon after the last time…): one of
        // her pre-made lines, which cost nothing. Not when you turned her speaking first off, nor while you focus
        if (back !== null && !spoke && !core.busy() && settings().proactive && !(life?.focusing() ?? false)) host.presetBack?.(back);
        // A new day (4 AM): fold yesterday's talk into memory
        const today = memory.today();
        if (today !== lastDay) {
            lastDay = today;
            dayFoldDue = true;
        }
        if (dayFoldDue && !core.busy()) {
            dayFoldDue = false;
            void core.consolidateNow();
        }
    }, 30_000);

    // A conversation from last time that was never folded into memory (the app quit too fast, or crashed)
    const startupConsolidation = setTimeout(() => {
        if (!core.busy() && worthRemembering(memory.unconsolidated())) void core.consolidateNow();
    }, 20_000);

    registerHotkey();

    const lifeNow = life;
    const bridge: ChatBridge = {
        send: (text, meta, via = "phone") => core.send(String(text ?? ""), via, cleanMeta(meta)),
        givePicture: (data, name, text) => lifeNow.give({ data, name, text }, "phone"),
        phoneVideo: lifeNow.phoneVideo,
        setCallWindow: (win) => {
            callWindow = win;
        },
        interrupt: () => core.interrupt("manual"),
        subscribe: (cb) => {
            phoneListeners.add(cb);
            return () => phoneListeners.delete(cb);
        },
        historyDays: () => memory.listLogDays(),
        historyDay: (day) => (/^\d{4}-\d{2}-\d{2}$/.test(day) ? memory.readLog(day) : []),
        status,
        onStatus: (cb) => {
            statusListeners.add(cb);
            return () => statusListeners.delete(cb);
        },
        offline: {
            blocked: offlineBlocked,
            pack: () => {
                const why = offlineBlocked();
                if (why) return { ok: false, why };
                const s = active();
                const { system, history } = core.offlinePack();
                return {
                    ok: true,
                    at: new Date().toISOString(),
                    model: s.model,
                    options: { ...replyOptions(s.model), output_config: { effort: "low" } },
                    system,
                    history,
                    note: OFFLINE_NOTE,
                    price: PRICES[s.model]
                };
            },
            checkKey: async (key) => {
                if (settings().inHongKong) return { ok: false, message: "「我在香港」开着时不连 Claude，回去以后再保存" };
                if (fake) return { ok: true, message: "已保存" };
                const check = await testKey(key);
                if (check.ok) return { ok: true, message: "已保存" };
                return {
                    ok: false,
                    message:
                        check.kind === "auth"
                            ? "这把钥匙无效（Claude 拒绝了它）"
                            : check.kind === "network"
                              ? "连不上 Claude，检查一下网络再试"
                              : check.kind === "credit"
                                ? "这把钥匙所在的账户欠费或余额不足"
                                : `检查钥匙时出错：${check.message}`
                };
            },
            macKey: () => (settings().inHongKong ? null : (keys.claude.get()?.key ?? null)),
            absorb: (turns) => {
                if (!core.absorbOffline(turns)) return false;
                for (const t of turns) {
                    if (t.role !== "assistant" || !t.usage) continue;
                    const model = t.model && Object.hasOwn(PRICES, t.model) && providerOf(t.model as ModelId) === "claude" ? (t.model as ModelId) : active().model;
                    ledger.charge("reply", model, t.usage);
                }
                return true;
            }
        }
    };

    return {
        openInput,
        bridge,
        life,
        logEvent,
        noteDoing: (d) => doings.note(d),
        speakFirst: (cue) => (host.isHidden() ? null : core.proactive(cue, { count: false })),
        talking: () => core.busy(),
        lastHeardAt: () => core.lastHeard(),
        lastChat: () => core.lastChat(),
        stage: () => memory.stage(),
        sunsets,
        dayOf: (t) => dayKey(new Date(t)),
        hearing: { status: () => hearing.status("mac"), forget: () => hearing.forget() },
        busy: () => core.busy(),
        test: {
            script: (replies) => void fakeProvider?.replies.splice(0, fakeProvider.replies.length, ...replies),
            requests: () => fakeProvider?.requests ?? [],
            decide: (verdicts) => void fakeProvider?.decideReplies.splice(0, fakeProvider.decideReplies.length, ...verdicts),
            decisions: () => fakeProvider?.decideRequests ?? []
        },
        menuItems: () => {
            const s = settings();
            const st = status();
            return [
                { label: "和她说话", accelerator: s.hotkey || undefined, registerAccelerator: false, click: openInput },
                { label: "聊天记录", click: () => openWindow("history") },
                {
                    label: "她的记忆",
                    submenu: [
                        { label: "打开记忆文件夹", click: () => void shell.openPath((memory.ensure(), memoryDir)) },
                        { label: "现在整理记忆", enabled: st.hasKey, click: () => void core.consolidateNow() }
                    ]
                },
                {
                    label: "对话设置",
                    submenu: [
                        {
                            label: "主动说话",
                            type: "checkbox",
                            checked: s.proactive,
                            click: (item) => void updateSettings({ proactive: item.checked })
                        },
                        { label: "模型、密钥、快捷键…", click: () => openWindow("settings") },
                        { type: "separator" },
                        { label: `今天花费 $${st.todayUsd.toFixed(2)} · 本月 $${st.monthUsd.toFixed(2)}`, enabled: false }
                    ]
                },
                ...(life?.menuItems() ?? [])
            ];
        },
        shutdown: async () => {
            clearInterval(timer);
            clearTimeout(startupConsolidation);
            if (registered) globalShortcut.unregister(registered);
            bubble.dispose();
            life?.dispose();
            await core.shutdown();
        }
    };
}
