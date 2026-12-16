// Her own platform (「她的台子」), the main process's side (the rules: shared/platform.ts): its window, where it is and
// how big, dragging it, its right-click menu, fading out and in with her, and when she goes back up to it. Its other
// look, her lycoris wand (「法杖」, shared/wand.ts), has no window: she calls it up wherever she is and sits on it (the
// host does that), and this only decides when, as for the glass one, and keeps the menu.
// Its window is a transparent panel like hers: on every desktop and over full-screen apps, in front of every other
// app's window and behind her own. It is made when it comes out and destroyed when it is put away, never taken off
// the screen and back (a macOS panel brought back like that stays pinned to one desktop: see tuckPetAway in
// index.ts); hidden with her, it only fades and lets the mouse through.
import { BrowserWindow, ipcMain, Menu, type MenuItemConstructorOptions, screen } from "electron";

import type { AppConfig } from "../shared/config";
import type { Doing } from "../shared/doings";
import type { Rect } from "../shared/geometry";
import { type MoodLike, WAND_NAME, WandClock } from "../shared/wand";
import {
    BACK_UP_AFTER_MS,
    firstSpot,
    hasWindow,
    placePlatform,
    platformBounds,
    platformOnScreens,
    platformSize,
    PLATFORM_LOOK_LABELS,
    PLATFORM_LOOKS,
    PLATFORM_NAMES,
    type PlatformLook,
    type PlatformRoom,
    type PlatformSize,
    type PlatformView,
    type Point,
    slabOf,
    UpClock
} from "../shared/platform";

export interface PlatformHost {
    getConfig: () => AppConfig;
    saveConfig: () => void;
    preload: string;
    loadPage: (win: BrowserWindow, page: string, hash: string) => void;
    /** Her window, kept in front of the platform */
    pet: () => BrowserWindow | null;
    /** Where the pointer is on the screen (a pretend one in tests) */
    cursor: () => Point;
    /**
     * Her window as it is for her standing (as wide as standing, about her middle), and how far down it her feet are
     * (px); null: she has no window
     */
    her: () => { bounds: Rect; feet: number } | null;
    /** The most any way of sitting needs to each side of her middle, and how far her legs hang (px); null: not known, or she can't sit */
    seatRoom: () => { half: number; legs: number } | null;
    /** She is hidden, or at home: it fades out with her */
    hidden: () => boolean;
    /** The window list gets its top at its head (in front of every other window), or loses it (null) */
    setOwn: (slab: Rect | null) => void;
    /** She stands or sits on it now */
    onIt: () => boolean;
    /** She stands (or sits) somewhere else with nothing going on: not carried, falling, walking, over beside you, dancing */
    free: () => boolean;
    /** Up onto it now (she floats up); false: not now */
    lift: () => boolean;
    /** Moved by you with her on it: her own spot (main/walk.ts) moves with it */
    carried: () => void;
    /** Her wand (「法杖」): she can be called onto it now (her kit was read, her model can sit on it) */
    wandReady: () => boolean;
    /** …she is on it now (calling it up, sitting on it, or sending it away) */
    onWand: () => boolean;
    /** …onto it now (she calls it up and hops on); false: not now */
    wandUp: () => boolean;
    /**
     * …off it (her closing beat, it falls apart into petals, she hops down). `word`: she sat long enough (close), you
     * had her come down (down): she may say so
     */
    wandDown: (why: string, word?: "close" | "down") => void;
    /** Her mood (随她: happy, she is up on her wand sooner and sits longer) */
    mood?: () => MoodLike | null;
    /** You are in a meeting or a call, or focusing (随她: she leaves things as they are) */
    quiet?: () => boolean;
    /** …her kit is found on this computer (`ask`: when it can't be, she asks you for its folder); false: not there */
    wandKit: (ask: boolean) => Promise<boolean>;
    /** Into her little book of what she did (shared/doings.ts) */
    noteDoing?: (d: Omit<Doing, "t">) => void;
}

export interface PlatformFeature {
    /** It is out on the desktop */
    readonly out: boolean;
    /** What she stands on: its top edge and front (screen px); null: put away */
    slab: () => Rect | null;
    /** What she calls it (「小玻璃台」); null: put away */
    name: () => string | null;
    /** You put her down, on it (true) or somewhere else (false): it is her place again, or not until you put her back */
    putDown: (onIt: boolean) => void;
    /** She was hidden or shown: it fades out or in with her */
    fade: () => void;
    /** The screens changed: it stays on one of them */
    screensChanged: () => void;
    /** In the chat she said she gets onto her wand (true) or off it (false): when it is her platform */
    chatWand: (up: boolean) => void;
    /** For the chat, with every message: with her wand her platform, that she may get on it and off it herself */
    contextLines: () => string[];
    menuItems: () => MenuItemConstructorOptions[];
    dispose: () => void;
    test: {
        state: () => {
            look: PlatformLook | null;
            at: Point | null;
            size: PlatformSize | null;
            slab: Rect | null;
            bounds: Rect | null;
            shown: boolean;
            home: boolean;
            loaded: boolean;
            dragging: boolean;
        };
        /** As the menu would: out with this look, or put away (null) */
        set: (look: PlatformLook | null) => Promise<void>;
        /** As 「让她下来」 would (her wand) */
        comeDown: () => void;
        /** As 「叫她上来」 would */
        callUp: () => void;
        /** As its page would tell while you drag it (the pointer as host.cursor gives it) */
        drag: (phase: "start" | "move" | "end") => void;
        /** Size and place it again now, as its timer would */
        tick: () => void;
        /** Going back up after `ms` of being free elsewhere (default BACK_UP_AFTER_MS) */
        upAfter: (ms: number | null) => void;
        /** 随她 on her wand: up again this long after getting off it, and off again after sitting this long (ms; null: her own whiles) */
        whim: (up: number | null, sit: number | null) => void;
    };
}

/** How often it looks at her size and its place, and whether she goes back up to it (ms) */
const TICK_MS = 500;
/**
 * A new size is taken once it has stayed the same this long (ms): she is measured twice after her model is in, and her
 * reach in a dance or a held pose can come and go, and it should not jump back and forth meanwhile
 */
const SIZE_SETTLES_MS = 2000;
/** Its top stays this much more than her height under the top of the screen, and her legs this much over the Dock (px) */
const ROOM_SPARE = 6;

export function setupPlatform(host: PlatformHost): PlatformFeature {
    const log = (m: string): void => console.log(`[台子] ${m}`);
    const settings = (): AppConfig["platform"] => host.getConfig().platform;

    let win: BrowserWindow | null = null;
    let loaded = false;
    /** Where it is now (the middle of its top edge) and how big; null while it is put away */
    let at: Point | null = null;
    let size: PlatformSize | null = null;
    /** Its page shows it (it fades in on the first view after loading) */
    let shown = false;
    /** You are dragging it: where the pointer and it were when you took hold of it */
    let grab: { cursor: Point; at: Point } | null = null;
    /** A new size it may take, and since when it has been the same (see SIZE_SETTLES_MS) */
    let coming: { size: PlatformSize; since: number } | null = null;
    const clock = new UpClock();
    /** Her wand's: when she calls it up, and (随她) when she sends it away herself */
    const wandClock = new WandClock();

    const view = (): PlatformView | null => {
        const look = settings().look;
        return look && size ? { look, size, shown } : null;
    };
    const send = (): void => {
        const v = view();
        if (win && !win.isDestroyed() && loaded && v) win.webContents.send("platform:view", v);
    };

    /** What it leaves room for on the screen: her standing over it, her legs hanging over its front */
    const room = (): PlatformRoom => {
        const her = host.her();
        const seat = host.seatRoom();
        return { above: her ? her.feet + ROOM_SPARE : 0, below: seat ? seat.legs + ROOM_SPARE : 0 };
    };
    const sizeNow = (): PlatformSize => {
        const her = host.her();
        const seat = host.seatRoom();
        return platformSize(host.getConfig().size, her?.bounds.width ?? 0, seat?.half ?? 0, settings().width);
    };
    const areaFor = (p: Point): Rect => screen.getDisplayNearestPoint({ x: Math.round(p.x) || 0, y: Math.round(p.y) || 0 }).workArea;

    /** Its window and the window list where it is now */
    const apply = (): void => {
        if (!at || !size) return;
        const slab = slabOf(at, size);
        host.setOwn(slab);
        if (win && !win.isDestroyed()) {
            const b = platformBounds(at, size);
            const now = win.getBounds();
            if (now.x !== b.x || now.y !== b.y || now.width !== b.width || now.height !== b.height) win.setBounds({ x: b.x || 0, y: b.y || 0, width: b.width, height: b.height });
        }
    };

    const sameSize = (a: PlatformSize, b: PlatformSize): boolean => a.width === b.width && a.front === b.front && a.top === b.top;
    /** Its size again (she was measured, wears another model, another size), and its place on the screen for that */
    const refit = (): void => {
        if (!at || grab) return;
        let next = sizeNow();
        if (size && !sameSize(next, size)) {
            const now = Date.now();
            if (!coming || !sameSize(coming.size, next)) coming = { size: next, since: now };
            if (now - coming.since < SIZE_SETTLES_MS) next = size;
            else coming = null;
        } else coming = null;
        const placed = placePlatform(at, next, areaFor(at), room());
        const sizeChanged = !size || !sameSize(next, size);
        if (!sizeChanged && placed.x === at.x && placed.y === at.y) return;
        if (sizeChanged) log(`${size ? `宽 ${size.width} → ${next.width}` : `宽 ${next.width}`} px`);
        size = next;
        at = placed;
        apply();
        send();
        const s = settings();
        if (s.width !== next.width || s.at?.x !== at.x || s.at?.y !== at.y) {
            s.width = next.width;
            s.at = { ...at };
            host.saveConfig();
        }
    };

    function destroyWindow(): void {
        const w = win;
        win = null;
        loaded = false;
        shown = false;
        grab = null;
        if (w && !w.isDestroyed()) w.destroy();
    }

    function makeWindow(): void {
        if (!at || !size) return;
        destroyWindow();
        const w = new BrowserWindow({
            ...platformBounds(at, size),
            show: false,
            title: "她的台子",
            transparent: true,
            frame: false,
            resizable: false,
            movable: false,
            minimizable: false,
            maximizable: false,
            focusable: false,
            hasShadow: false,
            skipTaskbar: true,
            fullscreenable: false,
            alwaysOnTop: true,
            // macOS: a press on it starts dragging it at once, without first bringing the app forward
            acceptFirstMouse: true,
            backgroundColor: "#00000000",
            // macOS: a non-activating panel like her own window, so it never pulls you to another desktop
            ...(process.platform === "darwin" ? { type: "panel" } : {}),
            webPreferences: {
                preload: host.preload,
                contextIsolation: true,
                nodeIntegration: false,
                sandbox: false,
                backgroundThrottling: false
            }
        });
        win = w;
        // one level under hers ("floating"): in front of every other app's window, and she is in front of it
        const level = (): void => w.setAlwaysOnTop(true, "floating", -1);
        level();
        w.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
        w.setIgnoreMouseEvents(host.hidden());
        w.webContents.on("did-finish-load", () => {
            if (win !== w || w.isDestroyed()) return;
            loaded = true;
            shown = !host.hidden();
            send();
            w.showInactive();
            // (again once it is on the screen: Chromium keeps a level of its own for "always on top" windows, and puts
            // that back when it shows one)
            level();
            // she is in front of it
            const pet = host.pet();
            if (pet && !pet.isDestroyed()) pet.moveTop();
        });
        w.on("closed", () => {
            if (win === w) {
                win = null;
                loaded = false;
            }
        });
        if (process.env["PHROLOVA_DEBUG"]) w.webContents.on("console-message", (e) => console.log(`[platform:${e.level}] ${e.message}`));
        host.loadPage(w, "platform.html", "");
    }

    /** Out with this look (where it was last, else over her), or put away (null) */
    async function set(look: PlatformLook | null): Promise<void> {
        const s = settings();
        const was = s.look;
        // her wand: her kit has to be on this computer (when it can't be found she is asked for its folder)
        if (look === "wand" && was !== "wand" && !(await host.wandKit(true))) {
            log("没找到弗洛洛套件，法杖用不了");
            return;
        }
        // (off her wand first, when it is not her platform any more)
        if (was === "wand" && look !== "wand" && host.onWand()) host.wandDown(look ? `换成${PLATFORM_LOOK_LABELS[look]}` : "收起法杖");
        if (!hasWindow(look) && (at || win)) {
            // put away, or her wand (no window on the desktop): the window goes (where it was is kept for next time)
            at = null;
            size = null;
            destroyWindow();
            host.setOwn(null);
        }
        if (!look) {
            if (!was) return;
            s.look = null;
            host.saveConfig();
            log("收起来了");
            return;
        }
        if (look === "wand") {
            s.look = look;
            if (!was) s.home = true;
            host.saveConfig();
            if (was !== look) {
                log(s.whim ? "换成法杖：随她，她自己决定什么时候召唤出来坐" : "换成法杖：她随时召唤出来坐");
                // she calls it up as soon as she can (just picked: to show it you)
                wandClock.soon();
            }
            return;
        }
        s.look = look;
        size = sizeNow();
        if (!at) {
            const her = host.her();
            const want = s.at ?? firstSpot(areaFor(her ? { x: her.bounds.x + her.bounds.width / 2, y: her.bounds.y } : host.cursor()), her ? her.bounds.x + her.bounds.width / 2 : host.cursor().x);
            at = placePlatform(want, size, areaFor(want), room());
        }
        s.at = { ...at };
        s.width = size.width;
        if (!was) s.home = true;
        host.saveConfig();
        // (at start-up her own window comes first: this one follows on the next tick)
        if (!win && host.pet()) makeWindow();
        apply();
        send();
        if (!hasWindow(was)) {
            log(`拿出来了（${PLATFORM_LOOK_LABELS[look]}，宽 ${size.width} px，在 ${at.x},${at.y}）`);
            host.noteDoing?.({ text: `对方在屏幕上给你放了一个${PLATFORM_NAMES[look]}，是你的台子`, group: "在桌面上" });
            // she goes up to it as soon as she can
            clock.soon();
        } else if (was !== look) log(`换成${PLATFORM_LOOK_LABELS[look]}`);
    }

    /** She is on it now (or on her way up) */
    const onItNow = (): boolean => (settings().look === "wand" ? host.onWand() : host.onIt());
    const callUp = (): void => {
        if (!settings().look) return;
        settings().home = true;
        host.saveConfig();
        if (onItNow()) return;
        log("叫她上来");
        if (settings().look === "wand") wandClock.soon();
        else clock.soon();
        tick();
    };
    /** 「让她下来」 (her wand): she sends it away and hops down, and calls it up again only when you call her */
    const comeDown = (): void => {
        if (settings().look !== "wand") return;
        settings().home = false;
        host.saveConfig();
        log("让她下来：她不自己再召唤法杖，等你叫她");
        if (host.onWand()) host.wandDown("你让她下来", "down");
    };
    /** 随她 on or off (her wand) */
    const toggleWhim = (): void => {
        const s = settings();
        s.whim = !s.whim;
        host.saveConfig();
        log(s.whim ? "随她：她自己决定什么时候坐法杖、坐多久" : "不随她了：她一有空就坐上法杖");
        tick();
    };
    /** Her saying so in the chat (〔坐法杖〕 / 〔收起法杖〕) */
    const chatWand = (up: boolean): void => {
        const s = settings();
        if (s.look !== "wand" || host.hidden()) return;
        if (up) {
            // up on it, as when you call her: it is her place again
            if (!s.home) {
                s.home = true;
                host.saveConfig();
            }
            if (host.onWand()) return;
            log("她在聊天里说要坐上法杖");
            wandClock.soon();
            tick();
        } else if (host.onWand()) {
            log("她在聊天里说要收起法杖下来");
            wandClock.rested(Date.now(), host.mood?.() ?? null);
            host.wandDown("她在聊天里说要下来");
        }
    };

    // ---------- dragging it ----------

    const dragTo = (cursor: Point): void => {
        if (!grab || !at || !size) return;
        const want = { x: grab.at.x + cursor.x - grab.cursor.x, y: grab.at.y + cursor.y - grab.cursor.y };
        const placed = placePlatform(want, size, areaFor(want), room());
        if (placed.x === at.x && placed.y === at.y) return;
        at = placed;
        apply();
    };
    const drag = (phase: "start" | "move" | "end"): void => {
        if (!at || !size || host.hidden()) return;
        if (phase === "start") {
            grab = { cursor: host.cursor(), at: { ...at } };
            return;
        }
        if (!grab) return;
        dragTo(host.cursor());
        if (phase !== "end") return;
        const moved = grab.at.x !== at.x || grab.at.y !== at.y;
        grab = null;
        if (!moved) return;
        settings().at = { ...at };
        host.saveConfig();
        log(`挪到了 ${at.x},${at.y}`);
        if (host.onIt()) host.carried();
    };
    const onDrag = (e: Electron.IpcMainEvent, phase: unknown): void => {
        if (!win || e.sender !== win.webContents) return;
        if (phase === "start" || phase === "move" || phase === "end") drag(phase);
    };

    // ---------- its menu ----------

    const items = (): MenuItemConstructorOptions[] => {
        const s = settings();
        return [
            { label: "不用", type: "radio", checked: !s.look, click: () => void set(null) },
            ...PLATFORM_LOOKS.map((look) => ({
                label: PLATFORM_LOOK_LABELS[look],
                type: "radio" as const,
                checked: s.look === look,
                // (法杖 again while it is her platform: her kit is looked for again, in case it was moved since)
                click: () => void (look === "wand" && s.look === "wand" ? host.wandKit(true) : set(look))
            })),
            { type: "separator" },
            { label: "叫她上来", enabled: !!s.look && !host.hidden() && !onItNow(), click: callUp },
            ...(s.look === "wand"
                ? [
                      { label: "让她下来", enabled: !host.hidden() && host.onWand(), click: comeDown },
                      { type: "separator" as const },
                      // (she decides herself when to sit on it, and how long; off: whenever she can)
                      { label: "随她", type: "checkbox" as const, checked: s.whim, click: toggleWhim }
                  ]
                : [])
        ];
    };
    const onMenu = (e: Electron.IpcMainEvent): void => {
        if (!win || e.sender !== win.webContents || win.isDestroyed()) return;
        Menu.buildFromTemplate(items()).popup({ window: win });
    };

    // ---------- fading with her, going back up ----------

    const fade = (): void => {
        const next = !host.hidden();
        if (win && !win.isDestroyed()) win.setIgnoreMouseEvents(!next);
        if (next === shown) return;
        shown = next;
        if (!next) grab = null;
        send();
    };

    function tick(): void {
        const look = settings().look;
        if (!look) return;
        if (look === "wand") {
            // her wand: when she calls it up again by herself, and (随她) sends it away (nothing on the desktop to keep up)
            const s = settings();
            const env = {
                out: host.wandReady() && !host.hidden(),
                home: s.home,
                onIt: host.onWand(),
                free: host.free(),
                whim: s.whim,
                mood: host.mood?.() ?? null,
                quiet: host.quiet?.() ?? false
            };
            const now = wandClock.tick(env, Date.now());
            if (now === "up" && host.wandUp()) log(s.whim ? "随她：召唤法杖，坐上去" : "召唤法杖，坐上去");
            else if (now === "down") {
                log("随她：坐够了，收起法杖下来走走");
                host.wandDown("坐够了", "close");
            }
            return;
        }
        if (!win && at && size && host.pet()) makeWindow();
        refit();
        fade();
        const env = { out: !!at && shown && loaded, home: settings().home, onIt: host.onIt(), free: host.free() };
        if (clock.tick(env, Date.now())) {
            if (host.lift()) log("自己回到台子上");
        }
    }
    const timer = setInterval(tick, TICK_MS);

    ipcMain.on("platform:drag", onDrag);
    ipcMain.on("platform:menu", onMenu);

    // out since last time: back where it was (before she has settled anywhere, so she lands on it; if she comes out
    // somewhere else, and it is her place, she goes up to it as soon as she can)
    const saved = settings().look;
    if (saved) {
        const home = settings().home;
        void set(saved);
        settings().home = home;
        if (home) {
            clock.soon();
            // (her wand: up as soon as she can; 随她, after a little while of her own)
            wandClock.started();
        }
    }

    return {
        get out(): boolean {
            return !!at && !!settings().look;
        },
        slab: () => (at && size ? slabOf(at, size) : null),
        name: () => {
            const look = settings().look;
            return look && at ? PLATFORM_NAMES[look] : null;
        },
        putDown: (onIt) => {
            const s = settings();
            // (her wand goes wherever she goes: put down anywhere, it is still hers to call up)
            if (!hasWindow(s.look) || s.home === onIt) return;
            s.home = onIt;
            host.saveConfig();
            log(onIt ? "你把她放回了台子上：这又是她的地方" : "你把她放到了别处：她不自己回台子上了，等你放她回去或者叫她");
        },
        fade,
        chatWand,
        contextLines: () => {
            const s = settings();
            if (s.look !== "wand" || host.hidden() || !host.wandReady()) return [];
            if (host.onWand()) return ["想从法杖上下来时，在那句话的标签里加「收起法杖」，你就收起它跳下来。"];
            return [
                `你的台子是你的${WAND_NAME}，你随时能召唤出来坐上去：想坐的时候（你自己想坐，或者对方叫你坐而你愿意），在那句话的标签里加「坐法杖」。坐不坐由你。`
            ];
        },
        screensChanged: () => {
            if (!at || !size) return;
            if (!platformOnScreens(slabOf(at, size), screen.getAllDisplays().map((d) => d.workArea))) log("它所在的屏幕不在了，挪到最近的屏幕上");
            refit();
        },
        menuItems: () => [{ label: "她的台子", submenu: items() }],
        dispose: () => {
            clearInterval(timer);
            ipcMain.removeListener("platform:drag", onDrag);
            ipcMain.removeListener("platform:menu", onMenu);
            destroyWindow();
        },
        test: {
            state: () => ({
                look: settings().look,
                at: at ? { ...at } : null,
                size: size ? { ...size } : null,
                slab: at && size ? slabOf(at, size) : null,
                bounds: win && !win.isDestroyed() ? win.getBounds() : null,
                shown,
                home: settings().home,
                loaded,
                dragging: !!grab
            }),
            set,
            comeDown,
            callUp,
            drag,
            tick,
            upAfter: (ms) => {
                clock.after = ms ?? BACK_UP_AFTER_MS;
                wandClock.after = ms ?? BACK_UP_AFTER_MS;
            },
            whim: (up, sit) => {
                wandClock.fixedUp = up;
                wandClock.fixedSit = sit;
            }
        }
    };
}
