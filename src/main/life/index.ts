// Wires her life beside you into the app: a 30-second tick, the screen dimmer and the snooze bar at bedtime, system
// notifications, turning the display off (strict bedtime only), her outings on the web and the avatar she picks,
// the rights page's IPC, and her menu items. The chat feature sets this up (it owns the conversation she speaks
// through, her memory and the model).
import { execFile } from "node:child_process";
import { mkdirSync } from "node:fs";
import { join } from "node:path";

import { BrowserWindow, globalShortcut, ipcMain, type MenuItemConstructorOptions, net, Notification, powerMonitor, screen, shell, systemPreferences } from "electron";

import type { ComputerStatus } from "../../shared/actions";
import { type ChatEvent, type ChatSettings, type ChatSource, claudeAllowed, noteModel, type TogetherKind } from "../../shared/chat";
import type { AppConfig } from "../../shared/config";
import { type LifeCommand, type LifeNotice, type LifeSettings, type LifeStatus, type MoodView, normalizeLife, type ProfileView, type SeenLink } from "../../shared/life";
import { type Happening, isHerGame } from "../../shared/presets";
import { audioName, pickAudio, songbook } from "../../shared/home";
import type { GiveInput, GiveResult } from "../../shared/sense";
import type { MemoryStore } from "../chat/memory";
import type { ProactiveCue } from "../chat/prompt";
import { type ActReply, type ChatProvider, FakeProvider } from "../chat/provider";
import type { UsageLedger } from "../chat/usage";
import { broadcast as broadcastAll } from "../broadcast";
import { fakeFindSong, findSong } from "../actions/find";
import { fakeHands, type FakeHandsState, macHands } from "../actions/hands";
import { forbiddenApp } from "../actions/computer";
import { setupConsent } from "../actions/consentWindow";
import { askedByHim, ComputerDesk } from "../actions/desk";
import { ActionKeeper, isActionCommand } from "../actions/keeper";
import { fakeMouse, macMouse } from "../actions/mouse";
import { fakeScreen, macScreen } from "../actions/screen";
import { MusicLibrary } from "../actions/library";
import { listAudio } from "../home";
import { AVATAR_DIR, AvatarKeeper } from "./avatar";
import { LifeEngine } from "./engine";
import { electronFetcher, electronImages, fakeFetcher } from "./images";
import { Outings } from "./outings";
import { type EyeMark, type SenseFeature, setupSense } from "../sense";
import type { Shot } from "../sense/vision";
import type { SenseCue } from "../sense/watcher";

export interface LifeHost {
    getConfig: () => AppConfig;
    saveConfig: () => void;
    getPet: () => BrowserWindow | null;
    /** She speaks first through the chat (with a picture for 让她看一眼 / 陪你看); null when she can't */
    speak: (cue: ProactiveCue, opts: { count: boolean; shot?: Shot }) => number | null;
    /** A message from you, maybe with a picture you gave her; her reply's turn */
    send: (text: string, source: ChatSource, shot?: Shot) => number | null;
    /** Stops what she is saying */
    interrupt: () => void;
    /** Her voice service (its recogniser turns what she hears from videos into text) */
    voice: () => { url: string; token: string } | null;
    /** The small eye above her head */
    mark: (m: EyeMark) => void;
    /** A reply is being written or spoken */
    busy: () => boolean;
    /** A line in the chat log for her memory (`together`: time you two spent together; `ended`: it is over) */
    logEvent: (text: string, together?: TogetherKind, ended?: boolean) => void;
    openRights: () => void;
    /** The 「她能看到的」 panel */
    openEyes: () => void;
    /** Clicking a notification with nothing else to do */
    showPet: () => void;
    /** Move over to the middle of the screen (bedtime) */
    comeOver: () => void;
    /** One of her pre-made lines for something that happened: the text she said, or null when she couldn't */
    preset?: (what: Happening) => string | null;
    /** Her memory folder (提醒.json lives there) */
    memoryDir: string;
    /** Her memory: her notes from the web, her hobbies, the character card that thinks about what she read */
    memory: MemoryStore;
    ledger: UsageLedger;
    getProvider: () => ChatProvider | null;
    /** The chat settings in use (the active provider's models: see effectiveChatSettings) */
    chatSettings: () => ChatSettings;
    /** Tests: no network (pictures are drawn) */
    fakeWeb: boolean;
    userData: string;
    preload: string;
    loadPage: (win: BrowserWindow, page: string, hash: string) => void;
    /** Running as 弗洛洛.app (level 3 needs her own permissions, not Terminal's) */
    packaged: boolean;
    /** Where tools/mac-hands/hands.swift is (inside the app once packaged) */
    handsSource: string;
    /** Her window lets every click through, also over her (while she uses the mouse herself) */
    clickThrough: (on: boolean) => void;
}

export interface LifeFeature {
    /** Lines for the <context> block (`cue`: why she speaks first, or null when you wrote; `viaPhone`: you wrote
     *  from the phone, so what is on the Mac's screen is not yours right now; `talk`: what you said and her last
     *  reply, so the songs you listened to come along when you talk about music) */
    context: (cue: ProactiveCue | null, viaPhone?: boolean, talk?: { text: string; lastReply: string } | null) => string[];
    /** A new song or video she may bring up herself (「她能看到的」, when you let her) */
    senseCue: () => SenseCue | null;
    /** She was given it */
    takeSenseCue: () => void;
    /** Songs you played that she may remember (when 「记住我常听的歌」 is on) */
    listened: () => string[];
    /** Your listening for her memory: most played songs and artists, the last days' time (made once a day) */
    musicSummary: () => string | null;
    /** A picture for a message that asks her to look (「你看这个」), when you let her see the screen */
    shotFor: (text: string) => Promise<Shot | null>;
    /** What a turn with a picture cost (pictures have their own daily cap) */
    addVisionCost: (usd: number) => void;
    /** The video file she is watching by herself, or null (the local file protocol may read it while she does) */
    watchingFile: () => string | null;
    /** A picture or a video file you hand her (see SenseFeature.give) */
    give: (input: GiveInput, source: ChatSource, notify?: boolean) => Promise<GiveResult>;
    /** Videos sent from the phone */
    phoneVideo: SenseFeature["phoneVideo"];
    /** The commands in a reply's tags (`turnId`: the reply, so she acts only as far as who asked allows) */
    onCommands: (commands: LifeCommand[], turnId?: number | null) => void;
    onChatEvent: (e: ChatEvent) => void;
    /** She has something from today's outing to tell you */
    shareReady: () => boolean;
    /** She tagged a sentence 「分享」: the link for the card under it */
    takeShare: () => SeenLink | null;
    /** Memory was reorganised: her signature, whether she wants a new avatar */
    onConsolidated: (extras: { signature: string; avatarWish: string; mood: string; outingWish: string }) => void;
    signature: () => string | null;
    /** Her mood in a line, for reorganising her memory */
    moodText: () => string;
    /** Her mood now (null: an ordinary mood), for choosing her pre-made lines */
    mood: () => MoodView | null;
    /** Touched where she said not to, a third time: she is put out (see LifeEngine.offended) */
    offended: () => void;
    /** Whether she may offer to put music on now (see ActionKeeper.canAskMusic) */
    canAskMusic: () => Promise<boolean>;
    /** She asked whether you want music (a pre-made line) */
    askedMusic: () => void;
    /** Her avatar and signature (the phone shows them too) */
    profile: () => ProfileView;
    /** Calls back when her avatar or signature changed; returns the unsubscribe */
    onProfile: (listener: () => void) => () => void;
    settings: () => LifeSettings;
    /** Focus time: she doesn't speak first on her own */
    focusing: () => boolean;
    /** Calls back when her rights' state changed (focus time started or ended…); returns the unsubscribe */
    onStatus: (listener: () => void) => () => void;
    /** A meeting app was in front at the last look (every 30 s; only when meeting apps are listed) */
    meeting: () => boolean;
    /** 陪你看 is on: she doesn't walk about meanwhile */
    watchingTogether: () => boolean;
    /** May she know that this app has a window on the screen (「她能看到的」 前台 App, not paused, not one she never looks at) */
    mayNameApp: (app: string) => boolean;
    /** Her settings were changed elsewhere (the pet's menu): the rights page shows them again */
    settingsChanged: () => void;
    /** She is using the mouse and keyboard for you right now (level 3) */
    working: () => boolean;
    menuItems: () => MenuItemConstructorOptions[];
    /** Everything she tells you outside the bubble (the phone listens here too) */
    onNotice: (listener: (n: LifeNotice) => void) => () => void;
    /** 「再给我 15 分钟」 at bedtime (from the phone): whether it worked, and how many are left tonight */
    snooze: () => { ok: boolean; left: number };
    dispose: () => void;
    /** Tests (PHROLOVA_DEBUG): dim the screen as at bedtime; wait for an outing / an avatar pick */
    test: { dim: (level: number) => void; settle: () => Promise<void>; notice: (n: LifeNotice) => void };
}

const TICK_MS = 30_000;
/** Strict bedtime: she gets to say her line before the display goes off */
const SCREEN_OFF_DELAY_MS = 8_000;

/** The app in front, by name (macOS); null elsewhere or when it can't be read */
function frontApp(): Promise<string | null> {
    if (process.platform !== "darwin") return Promise.resolve(null);
    const run = (args: string[]): Promise<string> =>
        new Promise((resolve) => execFile("/usr/bin/lsappinfo", args, { timeout: 2000 }, (err, out) => resolve(err ? "" : String(out))));
    return run(["front"]).then(async (asn) => {
        const id = asn.trim();
        if (!id) return null;
        const info = await run(["info", "-only", "name", id]);
        return info.match(/=\s*"([^"]+)"/)?.[1] ?? null;
    });
}

export function setupLife(host: LifeHost): LifeFeature {
    const listeners = new Set<(n: LifeNotice) => void>();
    const settings = (): LifeSettings => host.getConfig().life;

    // ---------- the dimmer: one black, click-through window per screen ----------

    const dimmers = new Map<number, BrowserWindow>();
    let dimLevel = 0;
    function applyDim(level: number): void {
        dimLevel = level;
        if (level <= 0) {
            for (const w of dimmers.values()) if (!w.isDestroyed()) w.close();
            dimmers.clear();
            snoozeBar(false);
            return;
        }
        const displays = screen.getAllDisplays();
        for (const [id, w] of dimmers) {
            if (!displays.some((d) => d.id === id) || w.isDestroyed()) {
                if (!w.isDestroyed()) w.close();
                dimmers.delete(id);
            }
        }
        for (const d of displays) {
            let w = dimmers.get(d.id);
            if (!w) {
                w = new BrowserWindow({
                    ...d.bounds,
                    frame: false,
                    show: false,
                    focusable: false,
                    skipTaskbar: true,
                    hasShadow: false,
                    resizable: false,
                    movable: false,
                    enableLargerThanScreen: true,
                    backgroundColor: "#000000",
                    webPreferences: { sandbox: true }
                });
                w.setIgnoreMouseEvents(true);
                w.setAlwaysOnTop(true, "floating");
                w.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
                void w.loadURL("data:text/html,<body style='background:#000'></body>");
                dimmers.set(d.id, w);
            }
            w.setBounds(d.bounds);
            w.setOpacity(level);
            if (!w.isVisible()) w.showInactive();
        }
        // she and the snooze bar stay above the dark
        host.getPet()?.moveTop();
        snoozeBar(true);
    }

    // ---------- the snooze bar: "再给我 15 分钟 / 今晚别管我" while the screen is dim ----------

    let bar: BrowserWindow | null = null;
    function snoozeBar(show: boolean): void {
        if (!show) {
            if (bar && !bar.isDestroyed()) bar.close();
            bar = null;
            return;
        }
        if (bar && !bar.isDestroyed()) {
            bar.moveTop();
            return;
        }
        const area = screen.getPrimaryDisplay().workArea;
        const width = 460;
        const height = 64;
        bar = new BrowserWindow({
            x: Math.round(area.x + (area.width - width) / 2),
            y: area.y + 16,
            width,
            height,
            frame: false,
            transparent: true,
            resizable: false,
            movable: true,
            minimizable: false,
            maximizable: false,
            fullscreenable: false,
            skipTaskbar: true,
            hasShadow: false,
            show: false,
            webPreferences: { preload: host.preload, contextIsolation: true, nodeIntegration: false, sandbox: false }
        });
        bar.setAlwaysOnTop(true, "floating");
        bar.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
        bar.once("ready-to-show", () => bar?.showInactive());
        bar.on("closed", () => (bar = null));
        host.loadPage(bar, "chat.html", "snooze");
    }

    // ---------- notifications ----------

    function notify(n: LifeNotice): void {
        for (const l of listeners) {
            try {
                l(n);
            } catch (err) {
                console.warn(`[权利] 通知监听出错：${(err as Error).message}`);
            }
        }
        if (n.level === "say" || !Notification.isSupported()) return;
        const canSnooze = n.action === "snooze" && engine.status(new Date()).snoozesLeft > 0;
        const note = new Notification({
            title: "弗洛洛",
            body: n.text,
            // macOS shows these buttons only for a signed app; clicking the notification opens the snooze bar either way
            actions: canSnooze ? [{ type: "button", text: "再给我 15 分钟" }] : []
        });
        note.on("action", () => engine.snooze(new Date()));
        note.on("click", () => {
            if (n.action === "rights") host.openRights();
            else if (n.action === "snooze" && dimLevel > 0) snoozeBar(true);
            else host.showPet();
        });
        note.show();
    }

    let screenOffTimer: NodeJS.Timeout | null = null;
    function screenOff(): void {
        if (process.platform !== "darwin" || screenOffTimer) return;
        screenOffTimer = setTimeout(() => {
            screenOffTimer = null;
            // the same as the display going to sleep: moving the mouse wakes it; nothing is locked or closed
            execFile("/usr/bin/pmset", ["displaysleepnow"], (err) => err && console.warn(`[权利] 关显示器失败：${err.message}`));
        }, SCREEN_OFF_DELAY_MS);
    }

    // ---------- the engine ----------

    const statusListeners = new Set<() => void>();
    const broadcast = (): void => {
        const st = status();
        broadcastAll("life:status", st);
        for (const l of statusListeners) {
            try {
                l();
            } catch (err) {
                console.warn(`[权利] 状态回调出错：${(err as Error).message}`);
            }
        }
    };
    const engine: LifeEngine = new LifeEngine({
        statePath: join(host.userData, "life-state.json"),
        remindersPath: join(host.memoryDir, "提醒.json"),
        getSettings: settings,
        saveSettings: (s) => {
            host.getConfig().life = normalizeLife(s);
            host.saveConfig();
        },
        out: {
            speak: host.speak,
            preset: (what) => host.preset?.(what) ?? null,
            notice: notify,
            dim: applyDim,
            screenOff,
            comeOver: host.comeOver,
            logEvent: host.logEvent,
            changed: broadcast
        },
        log: (m) => console.log(m)
    });

    // ---------- her outings and her avatar ----------

    const profileListeners = new Set<() => void>();
    const changedProfile = (): void => {
        broadcast();
        const view = avatar.view();
        broadcastAll("life:profile", view);
        for (const l of profileListeners) {
            try {
                l();
            } catch (err) {
                console.warn(`[头像] 监听出错：${(err as Error).message}`);
            }
        }
    };
    const outings = new Outings({
        memory: host.memory,
        ledger: host.ledger,
        getProvider: host.getProvider,
        chatSettings: host.chatSettings,
        // on 阿里云百炼 she browses with its model (host.chatSettings() is already the one in use: see effectiveChatSettings)
        settings: () => {
            const chat = host.chatSettings();
            const outings = settings().outings;
            return chat.provider === "bailian" ? { ...outings, model: chat.bailian.outingModel } : outings;
        },
        statePath: join(host.userData, "outings-state.json"),
        logEvent: host.logEvent,
        changed: broadcast,
        log: (m) => console.log(m)
    });
    const avatar: AvatarKeeper = new AvatarKeeper({
        memory: host.memory,
        statePath: join(host.userData, "avatar-state.json"),
        fetcher: host.fakeWeb ? fakeFetcher() : electronFetcher,
        images: electronImages,
        getProvider: host.getProvider,
        chatModel: () => host.chatSettings().model,
        ledger: host.ledger,
        canSpend: () => host.ledger.todayUsd() + 0.05 < host.chatSettings().dailyBudgetUsd,
        locked: () => settings().avatarLocked,
        logEvent: host.logEvent,
        notice: notify,
        changed: changedProfile,
        log: (m) => console.log(m)
    });
    // ---------- looking something up from the chat (「去查=…」) ----------

    /** She is back from a look-up and has to tell you: tried every few seconds until she can speak */
    let backFromLookUp: { cue: Extract<ProactiveCue, { reason: "lookup" }>; since: number } | null = null;
    let lookUpTimer: ReturnType<typeof setInterval> | null = null;
    const LOOKUP_TELL_MS = 20 * 60_000;
    function tellLookUp(): void {
        const p = backFromLookUp;
        if (!p) return;
        if (Date.now() - p.since > LOOKUP_TELL_MS) {
            host.logEvent(`查完了「${p.cue.topic}」，但一直没机会跟对方说。`);
            backFromLookUp = null;
        } else if (!host.busy() && host.speak(p.cue, { count: false }) !== null) {
            backFromLookUp = null;
        }
        if (!backFromLookUp && lookUpTimer) {
            clearInterval(lookUpTimer);
            lookUpTimer = null;
        }
    }
    function lookUp(topic: string): void {
        void outings.lookUp(topic).then((r) => {
            const why = r.ok || r.costUsd > 0 ? "" : r.note.startsWith("出错了") ? "网上没连上" : r.note;
            backFromLookUp = { cue: { reason: "lookup", topic, found: r.found, ...(why ? { failed: why } : {}) }, since: Date.now() };
            if (!lookUpTimer) lookUpTimer = setInterval(tellLookUp, 5_000);
            tellLookUp();
        });
    }

    /** Turns in which she shared a link: her words go out as a notice with the link (the phone shows it) */
    const shares = new Map<number, { link: SeenLink; text: string }>();
    const turnText = new Map<number, string>();

    let ticking = false;
    let lastMeeting = false;
    async function tick(): Promise<void> {
        if (ticking) return;
        ticking = true;
        try {
            const s = settings();
            const app = s.bedtime.quietApps.length ? await frontApp() : null;
            const meeting = !!app && s.bedtime.quietApps.some((q) => q.toLowerCase() === app.toLowerCase());
            lastMeeting = meeting;
            const now = new Date();
            const idleSec = powerMonitor.getSystemIdleTime();
            engine.tick({ now, idleSec, meeting, busy: host.busy() });
            if (!engine.focusing(now)) outings.tick({ now, idleSec });
            avatar.tick();
        } catch (err) {
            console.warn(`[权利] 出错：${(err as Error).stack ?? (err as Error).message}`);
        } finally {
            ticking = false;
        }
    }
    const timer = setInterval(() => void tick(), TICK_MS);
    const first = setTimeout(() => void tick(), 5_000);
    // after the Mac wakes, the night may have moved on
    const onResume = (): void => void tick();
    powerMonitor.on("resume", onResume);
    const onDisplays = (): void => {
        if (dimLevel > 0) applyDim(dimLevel);
    };
    screen.on("display-added", onDisplays);
    screen.on("display-removed", onDisplays);

    // ---------- IPC (the rights page and the snooze bar) ----------

    const status = (): LifeStatus => ({ ...engine.status(new Date()), outings: outings.status(), actions: { ...actions.status(), ...(desk ? { computer: computerStatus() } : {}) } });
    ipcMain.handle("life:status", () => status());
    ipcMain.handle(
        "life:set-settings",
        (
            _e,
            patch: Partial<LifeSettings> & {
                bedtime?: Partial<LifeSettings["bedtime"]>;
                outings?: Partial<LifeSettings["outings"]>;
                actions?: Partial<LifeSettings["actions"]>;
                walk?: Partial<LifeSettings["walk"]>;
            }
        ) => {
            const cur = settings();
            const p = patch ?? {};
            host.getConfig().life = normalizeLife({
                ...cur,
                ...p,
                bedtime: { ...cur.bedtime, ...(p.bedtime ?? {}) },
                outings: { ...cur.outings, ...(p.outings ?? {}) },
                actions: { ...cur.actions, ...(p.actions ?? {}) },
                walk: { ...cur.walk, ...(p.walk ?? {}) }
            });
            host.saveConfig();
            engine.settingsChanged();
            syncStopHotkey();
            if (cur.avatarLocked !== settings().avatarLocked) changedProfile();
            void tick();
            return status();
        }
    );
    ipcMain.handle("life:snooze", () => {
        const ok = engine.snooze(new Date());
        return ok;
    });
    ipcMain.handle("life:skip-tonight", (_e, skip: boolean) => {
        engine.setSkipTonight(skip !== false, new Date());
        return status();
    });
    ipcMain.handle("life:focus", (_e, minutes: number, open?: boolean) => {
        const m = Number(minutes);
        if (open === true) engine.startFocus(0, new Date(), true);
        else if (Number.isFinite(m) && m > 0) engine.startFocus(m, new Date());
        else engine.endFocus();
        return status();
    });
    ipcMain.handle("life:focus-control", (_e, action: string, minutes?: number) => {
        if (action === "pause" || action === "resume" || action === "restart" || action === "extend") {
            engine.controlFocus(action, new Date(), Number.isFinite(Number(minutes)) ? Number(minutes) : undefined);
        }
        return status();
    });
    ipcMain.handle("life:remove-reminder", (_e, id: string) => {
        engine.removeReminder(String(id ?? ""), new Date());
        return status();
    });
    ipcMain.handle("life:answer-proposal", (_e, accept: boolean) => {
        engine.answerProposal(accept === true);
        void tick();
        return status();
    });
    ipcMain.handle("life:clear-songs", () => {
        actions.clearLibrary();
        return status();
    });
    // tests only: what the fake Mac has been asked to do, and setting up its Spotify
    ipcMain.handle("life:test-hands", async (_e, patch?: Partial<FakeHandsState>) => {
        if (!fakeMac) return null;
        if (patch) Object.assign(fakeMac.state, patch);
        await actions.settle();
        return fakeMac.state;
    });
    ipcMain.on("life:open-rights", () => host.openRights());
    ipcMain.handle("life:go-out", () => outings.goNow());
    ipcMain.handle("life:profile", () => avatar.view());
    ipcMain.handle("life:new-avatar", () => (avatar.request() ? avatar.pick("asked") : Promise.resolve(settings().avatarLocked ? "头像锁着" : "今天已经换得够多了")));
    ipcMain.handle("life:use-avatar", (_e, file: string) => avatar.useOld(String(file ?? "")));
    ipcMain.on("life:open-link", (_e, url: string) => {
        // links she shared: only web pages, opened in your browser
        if (typeof url === "string" && /^https?:\/\/[^\s]+$/i.test(url)) void shell.openExternal(url);
    });
    ipcMain.on("life:open", (_e, what: string) => {
        host.memory.ensure();
        const st = outings.status();
        const target = what === "hobbies" ? st.hobbiesFile : what === "seen" ? st.seenDir : join(host.memoryDir, AVATAR_DIR);
        if (what === "avatars") mkdirSync(target, { recursive: true });
        void shell.openPath(target);
    });

    // ---------- 「她能动手的」: music on Spotify and the small things she may do on the Mac ----------

    const actionsOn = process.platform === "darwin" || host.fakeWeb;
    const fakeMac = host.fakeWeb ? fakeHands() : null;
    const UA = "PhrolovaCompanion/0.3 (personal desktop companion app)";
    const library = new MusicLibrary(join(host.memoryDir, "听过的歌.json"), undefined, (m) => console.log(m));
    const actions: ActionKeeper = new ActionKeeper({
        settings: () => settings().actions,
        sense: () => settings().sense,
        hands: fakeMac?.hands ?? macHands((url) => shell.openExternal(url)),
        find: host.fakeWeb
            ? fakeFindSong
            : (q) =>
                  findSong(
                      q,
                      async (url) => {
                          const res = await net.fetch(url, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(10_000) });
                          return { status: res.status, json: () => res.json() as Promise<unknown> };
                      },
                      (m) => console.log(m)
                  ),
        library,
        statePath: join(host.userData, "actions-state.json"),
        supported: actionsOn,
        meeting: () => lastMeeting,
        voiceBusy: host.busy,
        notice: notify,
        mark: (kind) => sense.flash(kind),
        recentBrowser: () => sense.recentBrowser(),
        computer: () => desk,
        changed: broadcast,
        logEvent: host.logEvent,
        log: (m) => console.log(m),
        onHerSong: (event) => void host.preset?.({ kind: "music", event }),
        ...(host.fakeWeb ? { pollMs: 50, checkMs: 50 } : {})
    });

    // ---------- 「她能看到的」 ----------

    const sense = setupSense({
        getConfig: host.getConfig,
        saveConfig: host.saveConfig,
        userData: host.userData,
        fake: host.fakeWeb,
        openPanel: host.openEyes,
        quietApps: () => settings().bedtime.quietApps,
        voice: host.voice,
        speak: host.speak,
        send: host.send,
        interrupt: host.interrupt,
        busy: host.busy,
        mark: host.mark,
        onSpotify: (t) => actions.observe(t ? { id: t.id, title: t.title, artist: t.artist, playing: t.playing, positionSec: t.positionSec, durationSec: t.durationSec } : null),
        herPick: (song) => actions.isHerPick(song),
        onListenEnd: (l) => actions.listenEnded(l),
        // you opened her own game: a word about it (now and then)
        onFrontApp: (a) => {
            if (isHerGame(a)) host.preset?.({ kind: "game" });
        },
        notes: {
            provider: host.getProvider,
            // Haiku on Claude, Qwen3.7-Flash on 百炼 (both see pictures)
            model: () => noteModel(host.chatSettings()),
            charge: (model, usage) => host.ledger.charge("video", model, usage),
            room: () =>
                Math.min(
                    settings().sense.videoCapUsd - host.ledger.purposeUsd("video"),
                    host.chatSettings().dailyBudgetUsd - host.ledger.todayUsd()
                ),
            spent: () => host.ledger.purposeUsd("video"),
            log: (m) => console.log(m)
        },
        logEvent: (text, together) => host.logEvent(text, together),
        notice: (text) => notify({ kind: "video", text, level: "notify" }),
        preload: host.preload,
        loadPage: host.loadPage
    });

    // ---------- level 3: one task at a time with the mouse and keyboard, and the stop hotkey ----------

    const fakeDesk = host.fakeWeb ? { mouse: fakeMouse(), screen: fakeScreen() } : null;
    const consent = setupConsent({
        getPet: host.getPet,
        preload: host.preload,
        loadPage: host.loadPage,
        hotkey: () => settings().actions.stopHotkey,
        onStop: () => desk?.stop("对方点了「停手」")
    });
    const chargeComputer = (model: Parameters<typeof host.ledger.charge>[1], usage: Parameters<typeof host.ledger.charge>[2]): number =>
        host.ledger.charge("computer", model, usage);
    const desk: ComputerDesk | null = actionsOn
        ? new ComputerDesk({
              settings: () => settings().actions,
              claudeAllowed: () => claudeAllowed(host.chatSettings()),
              packaged: host.packaged || host.fakeWeb,
              provider: host.getProvider,
              mouse: fakeDesk?.mouse ?? macMouse({ source: host.handsSource, dir: join(host.userData, "hands"), log: (m) => console.log(m) }),
              screen: fakeDesk?.screen ?? macScreen(),
              charge: chargeComputer,
              spent: () => host.ledger.purposeUsd("computer"),
              dayRoom: () => host.chatSettings().dailyBudgetUsd - host.ledger.todayUsd(),
              asked: (task, text) => askedByHim(host.getProvider(), chargeComputer, task, text),
              consent: (task, own) => consent.ask(task, own),
              cancelConsent: () => consent.cancel(),
              working: (p) => {
                  if (p && p.step === 0) sense.flash("act");
                  consent.working(p);
                  if (!p || p.step === 0) broadcast();
              },
              clickThrough: host.clickThrough,
              forbidden: (front) => forbiddenApp(front, { neverApps: settings().sense.neverApps, quietApps: settings().bedtime.quietApps }),
              blocked: (bundle) => sense.privacyBlock(bundle),
              report: (what, done) => actions.report(what, done),
              log: (m) => console.log(m)
          })
        : null;

    function computerStatus(): ComputerStatus {
        const a = settings().actions;
        const level23 = a.computer || a.webMedia || a.closeTabs;
        return {
            unavailable: desk ? desk.unavailable() : "只有 Mac 上能用",
            accessibility: host.fakeWeb ? true : process.platform === "darwin" && host.packaged ? systemPreferences.isTrustedAccessibilityClient(false) : null,
            spentUsd: host.ledger.purposeUsd("computer"),
            running: desk?.running() ?? null,
            hotkey: a.stopHotkey,
            hotkeyOk: level23 ? hotkeyOn === a.stopHotkey : null
        };
    }
    // the rights page's button: macOS adds 弗洛洛 to the Accessibility list and shows it
    ipcMain.handle("life:computer-permission", () => {
        if (process.platform !== "darwin" || host.fakeWeb) return;
        systemPreferences.isTrustedAccessibilityClient(true);
        void shell.openExternal("x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility");
    });

    /** The stop hotkey: she lets go of the mouse at once, and levels 2 and 3 are switched off until you turn them on */
    function stopHands(): void {
        const was = desk?.stop("对方按了停手快捷键") ?? false;
        const cur = settings().actions;
        const wasOn = cur.computer || cur.webMedia || cur.closeTabs;
        host.getConfig().life = normalizeLife({ ...settings(), actions: { ...cur, computer: false, webMedia: false, closeTabs: false } });
        host.saveConfig();
        syncStopHotkey();
        broadcast();
        console.log(`[动手] 停手快捷键${was ? "：停下了正在做的事" : ""}，第 2、3 级已关`);
        if (was || wasOn)
            notify({
                kind: "action",
                text: `弗洛洛停手了${was ? "，正在做的事没做完" : ""}。网页视频暂停、关标签、用鼠标键盘这几样已经关掉，要用时在「她的权利」里再打开。`,
                level: "notify",
                action: "rights"
            });
    }

    let hotkeyOn: string | null = null;
    /** The hotkey is there while level 2 or 3 is on */
    function syncStopHotkey(): void {
        const a = settings().actions;
        const want = actionsOn && (a.computer || a.webMedia || a.closeTabs) ? a.stopHotkey : null;
        if (want === hotkeyOn) return;
        if (hotkeyOn) globalShortcut.unregister(hotkeyOn);
        hotkeyOn = null;
        if (!want) return;
        try {
            if (globalShortcut.register(want, stopHands)) hotkeyOn = want;
            else console.warn(`[动手] 停手快捷键 ${want} 被别的 App 占用了`);
        } catch (err) {
            console.warn(`[动手] 停手快捷键 ${want} 注册不了：${(err as Error).message}`);
        }
    }
    syncStopHotkey();
    // the Mac locking or going to sleep ends a task: nobody is watching her then
    const onAway = (): void => void desk?.stop("Mac 锁屏或睡眠了");
    powerMonitor.on("lock-screen", onAway);
    powerMonitor.on("suspend", onAway);

    // tests only: the fake mouse and screen, the card beside her, and the hotkey
    ipcMain.handle("life:test-computer", (_e, patch?: { front?: unknown; at?: unknown; trusted?: boolean; fail?: string | null; hotkey?: boolean; act?: ActReply[] }) => {
        if (!fakeDesk) return null;
        const m = fakeDesk.mouse;
        const provider = host.getProvider();
        if (Array.isArray(patch?.act) && provider instanceof FakeProvider) provider.actReplies = patch.act;
        if (patch?.front && typeof patch.front === "object") m.front = { ...m.front, ...(patch.front as object) };
        if (patch && "at" in patch) m.at = (patch.at as typeof m.at) ?? null;
        if (typeof patch?.trusted === "boolean") m.trusted = patch.trusted;
        if (patch && "fail" in patch) m.fail = patch.fail ?? null;
        if (patch?.hotkey) stopHands();
        return { calls: m.calls, shots: fakeDesk.screen.shots, consent: consent.state(), running: desk?.running() ?? null, hotkey: hotkeyOn };
    });

    // 〔唱歌〕: one of the songs in her songbook, sung by the pet after the reply (only with 「她会唱歌」 on)
    let lastSong: string | null = null;
    function sing(): void {
        if (!settings().sing) return;
        const songs = songbook(pickAudio(listAudio(host.getConfig().home.songFolder)));
        if (!songs.length) return;
        const choice = songs.length > 1 ? songs.filter((s) => s !== lastSong) : songs;
        const file = choice[Math.floor(Math.random() * choice.length)]!;
        lastSong = file;
        const pet = host.getPet();
        if (!pet || pet.isDestroyed()) return;
        pet.webContents.send("life:sing", { file, name: audioName(file) });
        host.logEvent(`唱了一段《${audioName(file)}》给对方听。`);
    }

    return {
        context: (cue, viaPhone = false, talk = null) => {
            const now = new Date();
            return [
                ...engine.context(now),
                ...(settings().outings.perDay > 0 || cue?.reason === "share" ? outings.context(cue, now) : []),
                ...outings.lookUpContext(),
                ...avatar.context(),
                ...actions.contextLines(talk),
                ...sense.contextLines(viaPhone)
            ];
        },
        senseCue: () => sense.pendingCue(),
        takeSenseCue: () => sense.takeCue(),
        listened: () => sense.listened(),
        musicSummary: () => actions.musicSummary(),
        shotFor: (text) => sense.shotFor(text),
        addVisionCost: (usd) => sense.addVisionCost(usd),
        watchingFile: () => sense.watchingFile(),
        give: (input, source, notify) => sense.give(input, source, notify),
        phoneVideo: sense.phoneVideo,
        onCommands: (commands, turnId = null) => {
            if (commands.some((c) => c.kind === "new_avatar") && avatar.request()) void avatar.pick("asked");
            if (commands.some((c) => c.kind === "sing")) sing();
            for (const c of commands) if (c.kind === "look_up") lookUp(c.topic);
            actions.onCommands(commands, turnId);
            const added = engine.onCommands(
                commands.filter((c) => c.kind !== "new_avatar" && c.kind !== "look_up" && c.kind !== "sing" && !isActionCommand(c)),
                new Date()
            );
            for (const r of added) void actions.syncReminder(r);
        },
        onChatEvent: (e) => {
            engine.onChatEvent(e);
            actions.onChatEvent(e);
            sense.onChatEvent(e);
            if (e.type === "start") turnText.set(e.turnId, "");
            else if (e.type === "sentence") turnText.set(e.turnId, (turnText.get(e.turnId) ?? "") + e.display);
            else if (e.type === "share") shares.set(e.turnId, { link: { title: e.title, url: e.url, source: e.source }, text: "" });
            else if (e.type === "end") {
                const sh = shares.get(e.turnId);
                const text = turnText.get(e.turnId) ?? "";
                if (sh) notify({ kind: "share", text: text || sh.link.title, link: sh.link.url, level: "say", turnId: e.turnId });
                shares.delete(e.turnId);
                turnText.delete(e.turnId);
            }
        },
        shareReady: () => settings().outings.perDay > 0 && outings.shareReady(),
        takeShare: () => outings.takeShare(),
        onConsolidated: (extras) => {
            avatar.applyConsolidation(extras);
            sense.clearListened();
            if (extras.mood) engine.applyMoodText(extras.mood, new Date());
            if (extras.outingWish) outings.setWish(extras.outingWish);
        },
        signature: () => avatar.signature(),
        moodText: () => engine.moodText(new Date()),
        mood: () => engine.moodView(new Date()),
        offended: () => engine.offended(new Date()),
        canAskMusic: () => actions.canAskMusic(),
        askedMusic: () => actions.askedMusic(),
        profile: () => avatar.view(),
        onProfile: (l) => {
            profileListeners.add(l);
            return () => profileListeners.delete(l);
        },
        settings,
        focusing: () => engine.focusing(new Date()),
        meeting: () => lastMeeting,
        watchingTogether: () => sense.watchingTogether(),
        mayNameApp: (app) => sense.mayNameApp(app),
        settingsChanged: broadcast,
        working: () => !!desk?.running(),
        onStatus: (l) => {
            statusListeners.add(l);
            return () => statusListeners.delete(l);
        },
        snooze: () => {
            const ok = engine.snooze(new Date());
            return { ok, left: engine.status(new Date()).snoozesLeft };
        },
        onNotice: (l) => {
            listeners.add(l);
            return () => listeners.delete(l);
        },
        menuItems: () => {
            const now = new Date();
            const st = engine.status(now);
            const leftMs = st.focusUntil ? Date.parse(st.focusUntil) - now.getTime() : 0;
            const focusLeft = Math.max(1, Math.round(leftMs / 60_000));
            // counting up: how long so far
            const focusDone = st.focusTotal !== null ? Math.floor((st.focusTotal - leftMs) / 60_000) : 0;
            const when = st.focusOpen ? `已经 ${focusDone} 分钟` : `还剩 ${focusLeft} 分钟`;
            const items: MenuItemConstructorOptions[] = [
                {
                    label: st.focusPausedLeft !== null ? `专注暂停中（${when}）` : st.focusUntil ? `专注中（${when}）` : "专注陪伴",
                    submenu: st.focusUntil
                        ? [
                              st.focusPausedLeft !== null
                                  ? { label: "继续", click: () => engine.controlFocus("resume", new Date()) }
                                  : { label: "暂停", click: () => engine.controlFocus("pause", new Date()) },
                              ...(st.focusOpen ? [] : [{ label: "加 5 分钟", click: () => engine.controlFocus("extend", new Date(), 5) }]),
                              { label: "结束专注", click: () => engine.endFocus() }
                          ]
                        : [25, 50, 90].map((m) => ({ label: `专注 ${m} 分钟`, click: () => engine.startFocus(m, new Date()) }))
                }
            ];
            if (st.settings.bedtime.enabled) {
                items.push({
                    label: `今晚别管我（${st.tonight?.replace(/^0(\d)/, "$1") ?? ""} 睡觉）`,
                    type: "checkbox",
                    checked: st.skipTonight,
                    click: (item) => engine.setSkipTonight(item.checked, new Date())
                });
            }
            items.push({ label: "她的权利…", click: () => host.openRights() }, ...sense.menuItems());
            return items;
        },
        test: {
            dim: (level) => applyDim(level),
            notice: (n) => notify(n),
            settle: async () => {
                await actions.settle();
                await outings.current;
                await outings.currentLookUp;
                await avatar.current;
            }
        },
        dispose: () => {
            desk?.stop("App 退出了");
            consent.dispose();
            if (hotkeyOn) globalShortcut.unregister(hotkeyOn);
            hotkeyOn = null;
            powerMonitor.off("lock-screen", onAway);
            powerMonitor.off("suspend", onAway);
            outings.dispose();
            if (lookUpTimer) clearInterval(lookUpTimer);
            sense.dispose();
            clearInterval(timer);
            clearTimeout(first);
            if (screenOffTimer) clearTimeout(screenOffTimer);
            powerMonitor.off("resume", onResume);
            screen.off("display-added", onDisplays);
            screen.off("display-removed", onDisplays);
            applyDim(0);
        }
    };
}
