// Talking with her from the phone: runs the phone service while 「手机能找到她」 is on, keeps Tailscale Serve
// pointed at it, keeps the Mac from idle sleep, and owns the Mac's 「手机」 window (address, QR code, pairing
// code, paired phones).
import { app, BrowserWindow, clipboard, ipcMain, type MenuItemConstructorOptions, nativeImage, type NativeImage, net, powerMonitor, powerSaveBlocker, shell } from "electron";
import { join } from "node:path";

import type { AppConfig } from "../../shared/config";
import type { LifeNotice, ProfileView } from "../../shared/life";
import type { CallHome } from "../../shared/callHome";
import { normalizePhone, type PhoneLinkStatus, type PhoneSettings, type PushState } from "../../shared/phone";
import type { ChatBridge } from "../chat";
import { DeviceStore, Pairing } from "./devices";
import { CallService } from "./call";
import { avatarKey, flattenBgra } from "./picture";
import { PushNotifier, PushService } from "./push";
import { PhoneServer } from "./server";
import { Tailscale, type TailscaleReport } from "./tailscale";

export interface PhoneHost {
    getConfig: () => AppConfig;
    saveConfig: () => void;
    chat: ChatBridge;
    /** The voice service when her voice is ready */
    voice: () => { url: string; token: string } | null;
    /** Listening is ready too */
    sttReady: () => boolean;
    /** Folder with the built phone page */
    staticDir: string;
    preload: string;
    loadPage: (win: BrowserWindow, page: string, hash: string) => void;
    /** Her avatar and signature (null before her life feature is up) */
    profile?: () => ProfileView | null;
    /** Calls back when she picks another avatar; returns the unsubscribe */
    onProfile?: (cb: () => void) => () => void;
    /** A model is chosen: a video call has someone to draw */
    hasModel: () => boolean;
    /** Her home behind her in a call (「她的家」): the room she is in, as a picture to show; null: none */
    callHome?: () => CallHome | null;
    /** The pet steps away during a video call */
    pet: { visible: () => boolean; hide: () => void; show: () => void };
    /** What she tells you outside the chat (bedtime, reminders, links); returns the unsubscribe */
    onNotice?: (cb: (n: LifeNotice) => void) => () => void;
    /** 「再给我 15 分钟」 at bedtime */
    snooze?: () => { ok: boolean; left: number };
    /** Tests: a stand-in for the tailscale command */
    tailscale?: Tailscale;
    /** Tests: notifications may go to a local stand-in for the push service */
    anyPushEndpoint?: boolean;
}

/** Nobody has touched the Mac for this long (or it is locked): her notices go to the phone too */
const AWAY_SECONDS = 180;

/** Her avatar as the phone gets it: the picture as it is, and home-screen icons made from it (kept until it changes) */
function avatarPictures(profile: () => ProfileView | null): { key: () => string | null; refresh: () => void; picture: (what: "avatar" | number) => Buffer | null } {
    let key: string | null | undefined; // undefined: not read yet
    let source: NativeImage | null = null;
    const made = new Map<string, Buffer>();
    const refresh = (): void => {
        let view: ProfileView | null = null;
        try {
            view = profile();
        } catch (err) {
            console.warn("[手机] 读头像出错：", (err as Error).message);
        }
        const next = view?.avatar && view.info ? avatarKey(view.info.file, view.info.at) : null;
        if (next === key) return;
        made.clear();
        source = next && view?.avatar ? nativeImage.createFromDataURL(view.avatar) : null;
        key = source && !source.isEmpty() ? next : null;
    };
    return {
        key: () => {
            if (key === undefined) refresh();
            return key ?? null;
        },
        refresh,
        picture: (what) => {
            if (key === undefined) refresh();
            if (!source || !key) return null;
            const name = String(what);
            let png = made.get(name);
            if (!png) {
                if (what === "avatar") png = source.toPNG();
                else {
                    const img = source.resize({ width: what, height: what, quality: "best" });
                    const { width, height } = img.getSize();
                    png = nativeImage.createFromBitmap(flattenBgra(img.toBitmap(), width, height), { width, height }).toPNG();
                }
                made.set(name, png);
            }
            return png;
        }
    };
}

export interface PhoneFeature {
    /** For the right-click menu */
    menuItem: () => MenuItemConstructorOptions;
    open: () => void;
    /** Her voice or listening became ready or stopped */
    voiceChanged: () => void;
    shutdown: () => Promise<void>;
    test: {
        status: () => PhoneLinkStatus;
        port: () => number | null;
        setEnabled: (on: boolean) => Promise<PhoneLinkStatus>;
        inCall: () => boolean;
        /** Pretend nobody is (true) or somebody is (false) at the Mac; null: ask the Mac again */
        setAway: (away: boolean | null) => void;
        /** Notifications sent so far */
        pushed: () => { phone: string; payload: unknown; status: number }[];
    };
}

/** Only these pages may be opened from the window (Tailscale's download and settings pages) */
const OPENABLE = /^https:\/\/(login\.)?tailscale\.com\//;

export function setupPhone(host: PhoneHost): PhoneFeature {
    const devices = new DeviceStore(join(app.getPath("userData"), "phone-devices.json"));
    const pairing = new Pairing();
    const log = (m: string): void => console.log(m);
    let win: BrowserWindow | null = null;
    let ts: TailscaleReport | null = null;
    let tsBusy: Promise<void> | null = null;
    let blocker: number | null = null;
    let serverError: string | null = null;
    let pairTimer: ReturnType<typeof setTimeout> | null = null;

    const avatar = avatarPictures(() => host.profile?.() ?? null);
    const call = new CallService({ chat: host.chat, preload: host.preload, loadPage: host.loadPage, hasModel: host.hasModel, home: host.callHome, pet: host.pet, log });
    host.onProfile?.(() => {
        avatar.refresh();
        server.pushStatus();
    });

    let awayOverride: boolean | null = null;
    const away = (): boolean => {
        if (awayOverride !== null) return awayOverride;
        try {
            return powerMonitor.getSystemIdleState(AWAY_SECONDS) !== "active";
        } catch {
            return false;
        }
    };
    const pushes: PushService = new PushService({
        file: join(app.getPath("userData"), "phone-push.json"),
        fetch: async (url, init) => {
            const res = await net.fetch(url, { method: init.method, headers: init.headers, body: Buffer.from(init.body) });
            return { status: res.status, text: () => res.text() };
        },
        away,
        looking: (id: string): boolean => server.looking(id),
        anyEndpoint: host.anyPushEndpoint,
        log
    });
    const notifier = new PushNotifier((kind, title, body, tag) => void pushes.deliver(kind, title, body, tag));
    host.chat.subscribe((e) => notifier.onChat(e));
    host.onNotice?.((n) => notifier.onNotice(n));

    const settings = (): PhoneSettings => host.getConfig().phone;
    const target = (): string => `http://127.0.0.1:${settings().port}`;

    const server: PhoneServer = new PhoneServer({
        backend: {
            send: (text, meta, via) => host.chat.send(text, meta, via),
            interrupt: () => host.chat.interrupt(),
            subscribe: (cb) => host.chat.subscribe(cb),
            historyDays: () => host.chat.historyDays(),
            historyDay: (day) => host.chat.historyDay(day),
            chatStatus: () => {
                const s = host.chat.status();
                return { hasKey: s.hasKey, todayUsd: s.todayUsd, dailyBudgetUsd: s.settings.dailyBudgetUsd };
            },
            voice: host.voice,
            sttReady: host.sttReady,
            avatarKey: avatar.key,
            picture: avatar.picture,
            givePicture: (data, name, text) => host.chat.givePicture(data, name, text),
            video: host.chat.phoneVideo,
            onNotice: host.onNotice,
            snooze: host.snooze
        },
        push: {
            state: (id): PushState => pushes.state(id),
            subscribe: (id, sub, kinds, origin) => pushes.subscribe(id, sub, kinds, origin),
            setKinds: (id, kinds) => pushes.setKinds(id, kinds),
            forget: (id) => pushes.forget(id)
        },
        devices,
        pairing,
        staticDir: () => host.staticDir,
        call,
        canCall: host.hasModel,
        callHome: () => {
            try {
                return host.callHome?.()?.label ?? null;
            } catch {
                return null;
            }
        },
        onDevicesChanged: () => {
            // a phone just paired: the code is used up
            if (!pairing.active() && pairTimer) {
                clearTimeout(pairTimer);
                pairTimer = null;
            }
            push();
        },
        log
    });

    const tailscale =
        host.tailscale ??
        new Tailscale({
            log,
            onChange: () => void refreshTailscale()
        });

    function status(): PhoneLinkStatus {
        const online = server.onlineDevices();
        return {
            settings: { ...settings() },
            serving: server.listening,
            tailscale: ts?.state ?? "stopped",
            url: ts?.state === "ready" ? ts.url : null,
            enableUrl: ts?.enableUrl ?? null,
            message: serverError ?? ts?.message ?? null,
            manualCommand: ts?.manualCommand ?? null,
            pairing: pairing.active(),
            devices: devices.list().map((d) => ({ id: d.id, name: d.name, createdAt: d.createdAt, lastSeenAt: d.lastSeenAt, online: online.has(d.id) })),
            keepingAwake: blocker !== null && powerSaveBlocker.isStarted(blocker)
        };
    }

    function push(): void {
        if (win && !win.isDestroyed()) win.webContents.send("phone:status", status());
    }

    function updateKeepAwake(): void {
        const want = settings().enabled && settings().keepAwake && server.listening;
        if (want && blocker === null) blocker = powerSaveBlocker.start("prevent-app-suspension");
        if (!want && blocker !== null) {
            powerSaveBlocker.stop(blocker);
            blocker = null;
        }
    }

    /** Looks at Tailscale again and points Serve at the phone service (one at a time) */
    function refreshTailscale(): Promise<void> {
        if (tsBusy) return tsBusy;
        tsBusy = (async () => {
            try {
                if (!settings().enabled || !server.listening) return;
                ts = await tailscale.ensureServe(target(), settings().httpsPort);
                if (ts.state === "ready" && ts.port && ts.port !== settings().httpsPort) {
                    host.getConfig().phone = normalizePhone({ ...settings(), httpsPort: ts.port });
                    host.saveConfig();
                }
            } catch (err) {
                ts = { state: "error", url: null, enableUrl: null, message: (err as Error).message, manualCommand: null, port: null };
            } finally {
                tsBusy = null;
                push();
            }
        })();
        return tsBusy;
    }

    async function enable(): Promise<void> {
        serverError = null;
        try {
            await server.start(settings().port);
        } catch (err) {
            const code = (err as NodeJS.ErrnoException).code;
            serverError = code === "EADDRINUSE" ? `端口 ${settings().port} 被别的程序占用了` : `手机服务启动失败：${(err as Error).message}`;
            log(`[手机] ${serverError}`);
        }
        updateKeepAwake();
        push();
        await refreshTailscale();
    }

    async function disable(): Promise<void> {
        stopPairing();
        call.end();
        const port = ts?.port ?? settings().httpsPort;
        ts = null;
        serverError = null;
        await server.stop();
        updateKeepAwake();
        push();
        await tailscale.stopServe(target(), port).catch(() => {});
    }

    async function setEnabled(on: boolean): Promise<PhoneLinkStatus> {
        if (settings().enabled === on && server.listening === on) return status();
        host.getConfig().phone = normalizePhone({ ...settings(), enabled: on });
        host.saveConfig();
        if (on) await enable();
        else await disable();
        return status();
    }

    function startPairing(): PhoneLinkStatus {
        const p = pairing.start();
        if (pairTimer) clearTimeout(pairTimer);
        pairTimer = setTimeout(() => {
            pairTimer = null;
            push();
        }, p.expiresAt - Date.now() + 500);
        return status();
    }

    function stopPairing(): void {
        pairing.stop();
        if (pairTimer) clearTimeout(pairTimer);
        pairTimer = null;
    }

    function open(): void {
        if (win && !win.isDestroyed()) {
            win.show();
            win.focus();
            return;
        }
        win = new BrowserWindow({
            width: 440,
            height: 680,
            title: "手机 · 弗洛洛",
            useContentSize: true,
            minWidth: 360,
            minHeight: 480,
            resizable: true,
            maximizable: false,
            fullscreenable: false,
            backgroundColor: "#1b1424",
            autoHideMenuBar: true,
            webPreferences: { preload: host.preload, contextIsolation: true, nodeIntegration: false, sandbox: false }
        });
        win.on("closed", () => {
            win = null;
        });
        if (process.env["PHROLOVA_DEBUG"]) {
            win.webContents.on("console-message", (e) => console.log(`[phonelink:${e.level}] ${e.message}`));
        }
        host.loadPage(win, "phonelink.html", "");
        // look again each time the window opens: the owner may have just installed or logged in to Tailscale
        void refreshTailscale();
    }

    ipcMain.handle("phone:status", () => status());
    ipcMain.handle("phone:set-enabled", (_e, on: boolean) => setEnabled(on === true));
    ipcMain.handle("phone:set-keep-awake", (_e, on: boolean) => {
        host.getConfig().phone = normalizePhone({ ...settings(), keepAwake: on === true });
        host.saveConfig();
        updateKeepAwake();
        return status();
    });
    ipcMain.handle("phone:refresh", async () => {
        if (settings().enabled && !server.listening) await enable();
        else await refreshTailscale();
        return status();
    });
    ipcMain.handle("phone:pair-start", () => startPairing());
    ipcMain.handle("phone:pair-stop", () => {
        stopPairing();
        return status();
    });
    ipcMain.handle("phone:unpair", (_e, id: string) => {
        if (devices.remove(String(id))) server.dropDevice(String(id));
        return status();
    });
    ipcMain.on("phone:open-url", (_e, url: string) => {
        if (typeof url === "string" && OPENABLE.test(url)) void shell.openExternal(url);
    });
    ipcMain.on("phone:copy", (_e, text: string) => {
        if (typeof text === "string") clipboard.writeText(text.slice(0, 2000));
    });

    if (settings().enabled) void enable();

    return {
        open,
        menuItem: () => ({ label: "手机…", click: open }),
        voiceChanged: () => server.pushStatus(),
        shutdown: async () => {
            // Serve stays set up (it costs nothing when the app is closed), so the phone finds her again next launch
            stopPairing();
            tailscale.cancelWaiting();
            if (blocker !== null) powerSaveBlocker.stop(blocker);
            blocker = null;
            call.end();
            await server.stop();
        },
        test: {
            status,
            port: () => server.port,
            setEnabled,
            inCall: () => call.active(),
            setAway: (a) => {
                awayOverride = a;
            },
            pushed: () => [...pushes.sent]
        }
    };
}
