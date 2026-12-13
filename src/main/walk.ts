// Walking on the desktop (shared/walk.ts decides where to): the window moves along the line she stands on at her own
// pace while the pet turns her sideways and steps in place (renderer/src/walk.ts). She strolls near her own spot now
// and then, steps aside when the mouse is busy behind her, comes over at bedtime, and walks where the menus send her.
// On a window's top she stays on it; to go further she walks to its edge and hops down first.
// She also walks for herself: over beside the mouse when you have used the computer a long time without her (silent;
// ignored, she goes back and remembers it), over to you as she speaks first or hears her name, away (or off the
// screen for a while) when the mood she set for herself is put out, and as her replies say (〔走过来〕〔走开〕). The
// program never decides she is put out: it only reads the mood she wrote (main/life/mood.ts).
import { type BrowserWindow, ipcMain, type MenuItemConstructorOptions, powerMonitor } from "electron";

import type { AppConfig } from "../shared/config";
import type { Doing } from "../shared/doings";
import type { Rect } from "../shared/geometry";
import { isNight } from "../shared/idle";
import {
    ASIDE_RETURN_MS,
    asideFrom,
    AttentionClock,
    awayFrom,
    besideCursor,
    clampTo,
    type Lane,
    laneOn,
    MOOD_AWAY,
    type MoodAway,
    moodWalk,
    nextSpeed,
    OFF_SCREEN_MAX_MS,
    offEdge,
    otherSide,
    PAUSE_SEC,
    SEEK_CHOICES,
    SEEK_WAIT_MS,
    stepAwayFrom,
    STROLL_PACES,
    StrollClock,
    strollTarget,
    type WalkSettings,
    type WalkStyle,
    walkStyleFor
} from "../shared/walk";

export interface WalkSurface {
    kind: "ground" | "window";
    /** What her feet are on, left to right: the bottom of the screen's work area, or the window's top */
    span: { x: number; width: number };
    /** The work area of her screen */
    screen: Rect;
    /** The whole screen she is on */
    display: Rect;
}

export interface WalkHost {
    getConfig: () => AppConfig;
    saveConfig: () => void;
    /** Change her walk settings (they live with her rights) */
    setWalk: (patch: Partial<WalkSettings>) => void;
    getPet: () => BrowserWindow | null;
    /** Shown, not carried, not falling: she may walk now */
    free: () => boolean;
    /** What she stands on; null in the air (or not settled yet) */
    surface: () => WalkSurface | null;
    /**
     * Her window as walking sees it: around her middle, as wide as for her standing. While she walks the real window is
     * wider (room for her skirt swinging out), and grows and shrinks about her middle; walking never notices
     */
    bounds: () => Rect;
    /** Move her window to this (as `bounds` gives it; the pet replays the movement for the physics) */
    move: (x: number, y: number) => void;
    cursor: () => { x: number; y: number };
    /** A meeting app is in front, focus time, or watching a video together */
    quiet: () => boolean;
    /** The app in front fills the screen (a video, a full-screen app) */
    fullScreenInFront: () => Promise<boolean>;
    /** Jump down off the window she stands on, toward `dir`, her middle clearing `clear` px to the side */
    hop: (dir: 1 | -1, clear: number) => void;
    /** Her mood as she set it (null: an ordinary mood) */
    mood: () => { tone: string; strength: number; since: string; touched: string } | null;
    /** A reply is being written or spoken, or she was just talked to (ms of the last message, 0 = never) */
    chatBusy: () => boolean;
    lastChatAt: () => number;
    /** She has slipped off the screen: fade her out as when hidden (no goodbye) */
    hideAway: () => void;
    /** Show her again (she comes back from where she went) */
    show: () => void;
    /** A line in her chat log, for her memory */
    logEvent: (text: string) => void;
    /** She got where she walked to: into her little book of what she did (shared/doings.ts) */
    noteDoing?: (d: Omit<Doing, "t">) => void;
    /** Sitting on the edge of the window she is on (main/ledge.ts): she gets on her feet before she walks */
    seated?: () => boolean;
    /** …which this does; true once she stands */
    standUp?: (why: string) => Promise<boolean>;
}

/** Why she walks (in the log) */
export type WalkWhy = "stroll" | "aside" | "back" | "come" | "other" | "spot" | "bedtime" | "test" | "seek" | "talk" | "called" | "mood" | "off" | "poked" | "away";
/**
 * What she did, for her little book, once she got there (her own walks; walking back to her spot, and the tests, are
 * not worth telling: the walk that took her away was)
 */
export const WALK_DONE: Partial<Record<WalkWhy, string>> = {
    stroll: "随便走了走",
    aside: "给对方的鼠标让了让地方",
    come: "走到了对方的鼠标旁边",
    other: "按对方的意思走到了屏幕另一头",
    spot: "按对方的意思回到了自己的位置",
    bedtime: "走到屏幕中间去催对方睡觉",
    seek: "走到对方的鼠标旁边，想让对方注意到你",
    talk: "开口前走到了对方身边",
    called: "听见对方叫你，走近了一点",
    mood: "心里不痛快，走到了离对方远的那一头",
    off: "心里不痛快，走出了屏幕",
    poked: "被戳烦了，往旁边躲了两步",
    away: "照你自己说的，走开了一点"
};
/** Getting out of your way, or away from your poking: her quick walk */
const HURRIED: ReadonlySet<WalkWhy> = new Set(["aside", "poked"]);
const STYLE_LOG: Record<WalkStyle, string> = { default: "平常走", fast: "快走", happy: "开心地走", near: "走近" };

export interface WalkFeature {
    /** Walk to this window x along what she stands on; true when she got there */
    walkTo: (x: number, why: WalkWhy, opts?: WalkOpts) => Promise<boolean>;
    /** Stop at once (carried, falling, hidden, put back in the corner) */
    stop: (why: string) => void;
    /** The window she stands on moved by (dx, dy) while she walks on it */
    shift: (dx: number, dy: number) => void;
    readonly walking: boolean;
    /** She landed somewhere: after hopping off a window she goes on to where she was going */
    landed: (on: "ground" | "window") => void;
    /** Remember where she stands as her own spot (you put her down there) */
    noteSpot: () => void;
    /** Bedtime: to the middle of her screen */
    toMiddle: () => Promise<boolean>;
    /** She is about to speak first: over to you first (when she is far and not put out); `bedtime`: to send you to bed */
    aboutToSpeak: (bedtime: boolean) => void;
    /** You called her name: she comes closer */
    called: () => void;
    /** She was shown again: from wherever she slipped off to, back to her spot */
    shown: () => void;
    /** She slipped off the screen (the menu bar says so, and calls her back) */
    readonly away: boolean;
    /**
     * Walking, over beside you, away or put out, carried or falling, or about to go somewhere: something else that
     * would move her (walking up to you) waits
     */
    busy: () => boolean;
    /**
     * Something else took her over to you (walking up to you): strolls, coming to find you and her mood leave her be
     * until `until` (ms) or finishVisit; with `back`, she walks back to that window x when it is up
     */
    startVisit: (kind: "near", until: number, back?: number | null) => void;
    /** That visit is over (without walking her back) */
    finishVisit: (kind: "near") => void;
    /** She came to you some other way: counts as coming to find you (at most every 2 hours, after time without her) */
    noteSought: (now: number) => void;
    /** What she should know in the next chat (each told once) */
    contextLines: () => string[];
    menuItems: (forTray: boolean) => MenuItemConstructorOptions[];
    dispose: () => void;
    test: {
        state: () => { walking: boolean; phase: string | null; x: number | null; target: number | null; speed: number; spot: { x: number; y: number } | null; due: number | null; aside: boolean };
        stroll: (far: boolean) => Promise<boolean>;
        aside: () => Promise<boolean>;
        /** Pretend how long you have been away / quiet / the hour / a full-screen app (null = the real values) */
        setEnv: (env: { idleSec?: number; quiet?: boolean; hour?: number; fullScreen?: boolean } | null) => void;
        /** The next stroll is due now (it still waits for a pause, daytime, not quiet) */
        strollSoon: () => void;
        /** Pretend you have used the computer this many minutes without her */
        unattendedFor: (min: number) => void;
        /** Her visit: why she came over and when she goes back (null: none) */
        visit: () => { kind: string; attended: boolean; until: number } | null;
        /** Pretend her visit's time is up / she has been off the screen long enough */
        expire: () => void;
        /** Forget her visit (she won't walk back from it) */
        clearVisit: () => void;
        /** Where her mood took her, and whether she is off the screen */
        mood: () => { state: MoodAway; away: { byHerself: boolean } | null };
        /** What she will be told in the next chat (without taking it) */
        peekTell: () => string[];
    };
}

export interface WalkOpts {
    /** You (or something you set up, like bedtime) asked: her talking doesn't stop it, being busy doesn't refuse it */
    asked?: boolean;
    /** Past the usual lane, up to her middle at the screen's edge (to slip off it) */
    edge?: boolean;
    /** Which of her walks (default: as her mood and the hurry say) */
    style?: WalkStyle;
}

/** How long the pet may take to turn and answer (ms) */
const READY_MS = 1500;
/** She is there when this close (px) */
const NEAR_PX = 4;
/** Hopping off a window, her middle lands this far (px) past its edge */
const HOP_CLEAR_PX = 30;
/** A hop off a window: she lands and goes on within this long (ms), or forgets where she was going */
const HOP_GOES_ON_MS = 4000;
/** Came over to you: she stays this long (ms) after the last word or touch, then goes back to her spot */
const LINGER_MS = 90_000;
/** 〔走开〕 in a reply: she comes back by herself after this long (ms) */
const AWAY_FOR_MS = 4 * 60_000;

export function setupWalk(host: WalkHost): WalkFeature {
    const settings = (): WalkSettings => host.getConfig().life.walk;
    const send = (channel: string, ...args: unknown[]): void => {
        const pet = host.getPet();
        if (pet && !pet.isDestroyed()) pet.webContents.send(channel, ...args);
    };
    const log = (m: string): void => console.log(`[走动] ${m}`);

    let nextId = 1;
    let cur: {
        id: number;
        phase: "turning" | "moving";
        why: WalkWhy;
        dir: 1 | -1;
        x: number;
        target: number;
        v: number;
        full: number;
        last: number;
        timer: NodeJS.Timeout | null;
        done: (ok: boolean) => void;
    } | null = null;
    let readyWaiters = new Map<number, (pxPerSec: number) => void>();
    /** After hopping down from a window: where she was going */
    let goingOn: { x: number; why: WalkWhy; asked: boolean; edge: boolean; style?: WalkStyle; until: number } | null = null;
    /** She stepped aside: where she stood, and since when the mouse has been away from there */
    let aside: { from: number; at: number; clearSince: number | null; until: number } | null = null;

    const finish = (ok: boolean, why: string): void => {
        const c = cur;
        if (!c) return;
        cur = null;
        if (c.timer) clearInterval(c.timer);
        readyWaiters.delete(c.id);
        send("walk:stop");
        if (!ok) log(`停下（${why}）`);
        c.done(ok);
    };

    const laneNow = (pet: BrowserWindow, surf: WalkSurface): Lane => laneOn(surf.span, host.bounds().width, surf.kind);

    /** Off the window's edge: far enough to the side that she lands past it, not back on it */
    const hopOff = (dir: 1 | -1): void => {
        const pet = host.getPet();
        const surf = host.surface();
        if (!pet || pet.isDestroyed() || surf?.kind !== "window") return;
        const b = host.bounds();
        const mid = b.x + b.width / 2;
        const edge = dir > 0 ? surf.span.x + surf.span.width : surf.span.x;
        log(`跳下窗口（往${dir > 0 ? "右" : "左"}）`);
        host.hop(dir, Math.abs(edge - mid) + HOP_CLEAR_PX);
    };

    /** Where a walk to `targetX` would take her along what she stands on, and whether she hops down from its end */
    const routeTo = (targetX: number, why: WalkWhy, opts: WalkOpts, surf: WalkSurface): { b: Rect; target: number; hopAfter: 1 | -1 | null } => {
        const b = host.bounds();
        // to slip off the screen: her middle may go right up to its edge
        const lane =
            opts.edge && surf.kind === "ground"
                ? { min: Math.round(surf.screen.x - b.width / 2 + 1), max: Math.round(surf.screen.x + surf.screen.width - b.width / 2 - 1) }
                : laneOn(surf.span, b.width, surf.kind);
        let target = clampTo(lane, targetX);
        // on a window's top: further than its edge, she walks to the edge and hops down, then goes on
        let hopAfter: 1 | -1 | null = null;
        if (surf.kind === "window" && Math.abs(targetX - target) > b.width / 2 && why !== "stroll" && why !== "aside") {
            hopAfter = targetX > target ? 1 : -1;
            target = hopAfter > 0 ? lane.max : lane.min;
        }
        return { b, target, hopAfter };
    };

    /** A walk; sitting on a window's edge she gets on her feet first (when there is somewhere to go) */
    const walkTo = (targetX: number, why: WalkWhy, opts: WalkOpts = {}): Promise<boolean> => {
        const surf = host.surface();
        if (!host.seated?.() || !host.standUp || !surf || !host.free()) return walkNow(targetX, why, opts);
        const { b, target, hopAfter } = routeTo(targetX, why, opts, surf);
        if (Math.abs(target - b.x) < NEAR_PX && !hopAfter) return Promise.resolve(true);
        return host.standUp(`要走动：${why}`).then((stood) => (stood ? walkNow(targetX, why, opts) : false));
    };

    const walkNow = (targetX: number, why: WalkWhy, opts: WalkOpts = {}): Promise<boolean> => {
        const pet = host.getPet();
        const surf = host.surface();
        if (!pet || pet.isDestroyed() || !surf || !host.free()) {
            if (opts.asked) log(`${why}：现在走不了（${!surf ? "脚下没有站稳" : "被拎着、在落下或藏起来了"}）`);
            return Promise.resolve(false);
        }
        if (cur) finish(false, "换了地方去");
        const { b, target, hopAfter } = routeTo(targetX, why, opts, surf);
        if (Math.abs(target - b.x) < NEAR_PX) {
            if (hopAfter) {
                goingOn = { x: targetX, why, asked: !!opts.asked, edge: !!opts.edge, style: opts.style, until: Date.now() + HOP_GOES_ON_MS };
                hopOff(hopAfter);
            }
            return Promise.resolve(true);
        }
        const dir: 1 | -1 = target > b.x ? 1 : -1;
        const id = nextId++;
        // which of her walks: asked for, else as her mood and the hurry say
        const style = opts.style ?? walkStyleFor(host.mood(), HURRIED.has(why));
        return new Promise<boolean>((resolve) => {
            cur = { id, phase: "turning", why, dir, x: b.x, target, v: 0, full: 0, last: Date.now(), timer: null, done: resolve };
            log(`${why}：从 ${b.x} 走到 ${target}${hopAfter ? "，再跳下窗口" : ""}${style !== "default" ? `（${STYLE_LOG[style]}）` : ""}`);
            const timeout = setTimeout(() => {
                if (cur?.id === id && cur.phase === "turning") finish(false, "她没回应");
            }, READY_MS);
            readyWaiters.set(id, (pxPerSec) => {
                clearTimeout(timeout);
                readyWaiters.delete(id);
                const c = cur;
                if (!c || c.id !== id) return;
                if (!(pxPerSec > 0)) return finish(false, "她正忙");
                c.phase = "moving";
                c.full = pxPerSec;
                c.last = Date.now();
                c.timer = setInterval(step, 16);
            });
            send("walk:start", { id, dir, asked: !!opts.asked, style });
        }).then((ok) => {
            if (ok && hopAfter) {
                goingOn = { x: targetX, why, asked: !!opts.asked, edge: !!opts.edge, style, until: Date.now() + HOP_GOES_ON_MS };
                hopOff(hopAfter);
            }
            return ok;
        });
    };

    function step(): void {
        const c = cur;
        const pet = host.getPet();
        if (!c || !pet || pet.isDestroyed()) return finish(false, "窗口没了");
        if (!host.free()) return finish(false, "被拎起来、掉下去或藏起来了");
        const { x: px, y: py } = host.bounds();
        // something else moved her window (carried, put back in the corner; growing about her middle does not): that walk is over
        if (Math.abs(px - Math.round(c.x)) > 2) return finish(false, "窗口被挪了");
        const now = Date.now();
        const dt = Math.min(0.05, Math.max(0.001, (now - c.last) / 1000));
        c.last = now;
        const left = Math.abs(c.target - c.x);
        c.v = nextSpeed(c.v, left, c.full, dt);
        const d = c.v * dt;
        if (d >= left) {
            c.x = c.target;
            host.move(c.x, py);
            log(`${c.why}：到了 ${c.target}`);
            const done = WALK_DONE[c.why];
            if (done) host.noteDoing?.({ text: done, group: "在桌面上" });
            return finish(true, "到了");
        }
        c.x += c.dir * d;
        host.move(c.x, py);
    }

    ipcMain.on("walk:ready", (_e, id: unknown, pxPerSec: unknown) => {
        const cb = typeof id === "number" ? readyWaiters.get(id) : undefined;
        if (cb) cb(typeof pxPerSec === "number" && Number.isFinite(pxPerSec) ? pxPerSec : 0);
    });

    // ---- her own spot ----
    const noteSpot = (): void => {
        const pet = host.getPet();
        if (!pet || pet.isDestroyed()) return;
        const { x, y } = host.bounds();
        host.getConfig().walkSpot = { x, y };
        host.saveConfig();
        aside = null;
    };
    /**
     * Her spot's x on the screen she is on now (her spot on another screen does not count), as near as she can walk
     * to it (put down close to the screen's edge, she stops where her middle is still well inside)
     */
    const spotX = (surf: WalkSurface, pet: BrowserWindow): number | null => {
        const s = host.getConfig().walkSpot;
        if (!s) return null;
        const w = host.bounds().width;
        const mid = s.x + w / 2;
        if (mid < surf.display.x || mid >= surf.display.x + surf.display.width) return null;
        return clampTo(spotHere(surf, pet) ? laneNow(pet, surf) : laneOn({ x: surf.screen.x, width: surf.screen.width }, w, "ground"), s.x);
    };
    /** Her spot is on what she stands on now (the bottom of the screen, or this window's top: put down on it) */
    const spotHere = (surf: WalkSurface, pet: BrowserWindow): boolean => {
        const s = host.getConfig().walkSpot;
        return !!s && (surf.kind === "ground" || Math.abs(s.y - host.bounds().y) <= 3);
    };

    // ---- strolling ----
    const clock = new StrollClock();
    // automated tests (PHROLOVA_DEBUG): as if you were always typing, so she never strolls off in the middle of other
    // checks; the walking tests say otherwise with test.setEnv
    let fakeEnv: { idleSec?: number; quiet?: boolean; hour?: number; fullScreen?: boolean } | null = process.env["PHROLOVA_DEBUG"] ? { idleSec: 0 } : null;
    const stroll = async (far: boolean): Promise<boolean> => {
        const pet = host.getPet();
        const surf = host.surface();
        if (!pet || pet.isDestroyed() || !surf || cur || !host.free()) return false;
        if (fakeEnv?.fullScreen ?? (await host.fullScreenInFront())) {
            log("前面是全屏的，不闲逛");
            return false;
        }
        const b = host.bounds();
        const lane = laneNow(pet, surf);
        // on a window her spot is not on: she strolls about where she is
        const home = (spotHere(surf, pet) ? spotX(surf, pet) : null) ?? b.x;
        const target = strollTarget({ x: b.x, home, lane, winWidth: b.width, screenWidth: surf.screen.width, far, random: Math.random });
        if (target === null) return false;
        return walkTo(target, "stroll");
    };
    const tick = (): void => {
        const now = Date.now();
        const s = settings();
        const due = clock.tick(s, {
            now,
            hour: fakeEnv?.hour ?? new Date(now).getHours(),
            userIdleSec: fakeEnv?.idleSec ?? powerMonitor.getSystemIdleTime(),
            quiet: fakeEnv?.quiet ?? host.quiet(),
            // over beside you, or away because of her mood: no strolling meanwhile
            busy: !!cur || !host.free() || !!visit || !!away || moodState !== "none"
        });
        if (due)
            void stroll(due === "far").then((ok) => {
                if (!ok) clock.later(Date.now(), 30);
            });
        checkAsideBack(now);
        lifeTick(now);
    };
    const timer = setInterval(tick, 1000);

    // ---- coming to find you, speaking first, her name, her mood ----

    const attention = new AttentionClock();
    /** She came over (or went away) for a while: back to `from` once it is over */
    let visit: { kind: "seek" | "talk" | "called" | "away" | "near"; from: number | null; attended: boolean; until: number } | null = null;
    /** She slipped off the screen because of her mood: when she comes back by herself */
    let away: { until: number; byHerself: boolean } | null = null;
    /** Her mood she last walked for (each time she sets it, once), and where that took her */
    let moodActed = "";
    let moodState: MoodAway = "none";
    let moodRetry = 0;
    /** Deciding whether to go (looking at the window list) or on her way to find you / away: one at a time */
    let deciding = false;
    let seekRetry = 0;
    let lastChatSeen = 0;
    /** For the next chat, told once */
    let toTell: { text: string; at: number }[] = [];
    const tell = (text: string): void => {
        toTell = [...toTell.slice(-2), { text, at: Date.now() }];
    };
    const ago = (ms: number): string => (ms < 90_000 ? "刚才" : `${Math.round(ms / 60_000)} 分钟前`);

    /** Her own spot's x, or (no spot here) where she stands */
    const homeX = (): number | null => {
        const pet = host.getPet();
        const surf = host.surface();
        if (!pet || pet.isDestroyed() || !surf) return null;
        return spotX(surf, pet) ?? host.bounds().x;
    };
    /** The mouse is close to her already: within this many of her window's widths from her middle (beside her is about 0.45) */
    const nearCursor = (widths: number): boolean => {
        const pet = host.getPet();
        if (!pet || pet.isDestroyed()) return false;
        const b = host.bounds();
        const c = host.cursor();
        return Math.abs(c.x - (b.x + b.width / 2)) < widths * b.width && c.y >= b.y - b.height && c.y <= b.y + 2 * b.height;
    };
    /** Beside the mouse along what she stands on (the mouse on another screen: the side of hers nearest it) */
    const besideMouse = (): number | null => {
        const pet = host.getPet();
        const surf = host.surface();
        if (!pet || pet.isDestroyed() || !surf) return null;
        const b = host.bounds();
        const c = host.cursor();
        const d = surf.display;
        if (c.x < d.x) return -1e6;
        if (c.x >= d.x + d.width) return 1e6;
        return besideCursor(c.x, b.x, b.width, { min: -1e6, max: 1e6 });
    };
    /** She may set off on her own now: not quiet, not at night, you paused a moment, nothing in front is full screen */
    const mayGo = async (now: number): Promise<boolean> => {
        if (fakeEnv?.quiet ?? host.quiet()) return false;
        if (isNight(fakeEnv?.hour ?? new Date(now).getHours())) return false;
        if ((fakeEnv?.idleSec ?? powerMonitor.getSystemIdleTime()) < PAUSE_SEC) return false;
        return !(fakeEnv?.fullScreen ?? (await host.fullScreenInFront()));
    };
    const putOut = (): boolean => moodWalk(host.mood(), settings()) !== "none";

    /** You talked to her, touched her or carried her */
    const attended = (): void => {
        attention.attended();
        if (visit && !visit.attended) {
            visit.attended = true;
            log(`${visit.kind === "seek" ? "来找你" : "走过来"}：你理她了`);
        }
        if (visit) visit.until = Math.max(visit.until, Date.now() + LINGER_MS);
    };
    ipcMain.on("walk:attended", attended);

    /** 1.5 hours (as set) at the computer without her: over beside the mouse, a look, 「……」 */
    const seek = async (now: number): Promise<void> => {
        const pet = host.getPet();
        if (deciding || !pet || pet.isDestroyed() || cur || !host.free() || visit || away || putOut() || host.chatBusy()) return;
        deciding = true;
        try {
            if (!(await mayGo(now))) {
                seekRetry = Date.now() + 5000;
                return;
            }
            const from = homeX();
            const x = besideMouse();
            if (x === null) return;
            log(`来找你：你用了 ${settings().seekAfterMin} 分钟电脑没理她`);
            const ok = nearCursor(0.7) ? true : await walkTo(x, "seek");
            if (!ok) {
                // busy just then (talking, turned away): a little later
                seekRetry = Date.now() + 60_000;
                return;
            }
            attention.sought(Date.now());
            send("walk:peek");
            visit = { kind: "seek", from, attended: false, until: Date.now() + SEEK_WAIT_MS };
        } finally {
            deciding = false;
        }
    };

    /** Her visit is over: back to her spot (and, if you never noticed her, she remembers it) */
    const endVisit = (now: number): void => {
        const v = visit;
        if (!v || cur || !host.free()) return;
        // you are still talking with her: she stays
        if (host.chatBusy() || now - host.lastChatAt() < LINGER_MS) {
            v.until = Math.max(v.until, now + 30_000);
            return;
        }
        if (now < v.until) return;
        visit = null;
        if (v.kind === "seek" && !v.attended) {
            log("来找你：5 分钟没人理，走回去");
            tell("你刚才走到对方的鼠标旁边想让对方注意你，等了 5 分钟对方没理你，你就走回自己的位置了");
            host.logEvent("你走到对方的鼠标旁边想让对方注意你，等了 5 分钟对方没理你，你走回了自己的位置。");
        }
        if (v.from !== null) void walkTo(v.from, "back");
    };

    /** Her mood: away to the far end, or off the screen; back once she lets it go */
    const moodTick = async (now: number): Promise<void> => {
        const mood = host.mood();
        const want = moodWalk(mood, settings());
        if (want === "none") {
            if (moodState === "none") return;
            if (away) {
                moodState = "none";
                moodActed = "";
                log("心情：消气了，从屏幕外走回来");
                host.show();
                return;
            }
            // walking somewhere else, or carried: on a later tick
            if (cur || !host.free()) return;
            moodState = "none";
            moodActed = "";
            visit = null;
            const x = homeX();
            if (x !== null) {
                log("心情：消气了，走回自己的位置");
                void walkTo(x, "back");
            }
            return;
        }
        // each mood she sets, once (called back meanwhile, she stays)
        const key = `${mood!.since}|${mood!.touched}|${want}`;
        if (key === moodActed || now < moodRetry || away || deciding) return;
        const pet = host.getPet();
        const surf = host.surface();
        // she says what she has to say first
        if (!pet || pet.isDestroyed() || !surf || cur || !host.free() || host.chatBusy()) return;
        deciding = true;
        try {
            await moodGo(now, mood!, want, key, pet, surf);
        } finally {
            deciding = false;
        }
    };
    const moodGo = async (now: number, mood: NonNullable<ReturnType<WalkHost["mood"]>>, want: MoodAway, key: string, pet: BrowserWindow, surf: WalkSurface): Promise<void> => {
        if (!(await mayGo(now))) {
            moodRetry = Date.now() + 5000;
            return;
        }
        const b = host.bounds();
        const c = host.cursor();
        visit = null;
        if (want === "far") {
            const lane = laneOn(surf.kind === "window" ? { x: surf.screen.x, width: surf.screen.width } : surf.span, b.width, "ground");
            log(`心情：${mood.tone} ${mood.strength}，走到离你远的那一头`);
            const ok = await walkTo(awayFrom(c.x, lane, b.width), "mood");
            if (ok) {
                moodActed = key;
                moodState = "far";
            } else moodRetry = Date.now() + 5000;
            return;
        }
        const edge = offEdge(c.x, surf.screen, b.width);
        log(`心情：${mood.tone} ${mood.strength}，走出屏幕（往${edge.dir > 0 ? "右" : "左"}）`);
        const ok = await walkTo(edge.x, "off", { edge: true });
        const now2 = Date.now();
        if (!ok) {
            moodRetry = now2 + 5000;
            return;
        }
        moodActed = key;
        moodState = "off";
        away = { until: now2 + OFF_SCREEN_MAX_MS, byHerself: false };
        host.hideAway();
    };

    function lifeTick(now: number): void {
        const s = settings();
        attention.tick(now, fakeEnv?.idleSec ?? powerMonitor.getSystemIdleTime());
        const chatAt = host.lastChatAt();
        if (chatAt > lastChatSeen) {
            lastChatSeen = chatAt;
            attended();
        }
        // off the screen long enough: she comes back by herself (at home meanwhile: once she is out again)
        if (away && !away.byHerself && now >= away.until) {
            log("走开够久了，自己回来");
            away.byHerself = true;
            host.show();
        }
        void moodTick(now);
        if (visit) endVisit(now);
        if (s.enabled && attention.due(s, now) && now >= seekRetry) void seek(now);
    }

    /**
     * She is about to speak first: when she is far from you and not put out, she comes over as she starts. Not at
     * night (except to send you to bed), in a meeting or focus time, or over a full-screen app.
     */
    const aboutToSpeak = async (bedtime: boolean): Promise<void> => {
        const pet = host.getPet();
        if (!settings().enabled || !pet || pet.isDestroyed() || cur || !host.free() || away || putOut() || nearCursor(0.9)) return;
        if (fakeEnv?.quiet ?? host.quiet()) return;
        if (!bedtime && isNight(fakeEnv?.hour ?? new Date().getHours())) return;
        if (fakeEnv?.fullScreen ?? (await host.fullScreenInFront())) return;
        if (cur) return;
        const from = visit?.from ?? homeX();
        const x = besideMouse();
        if (x === null) return;
        cancelSoon();
        visit = { kind: "talk", from, attended: true, until: Date.now() + LINGER_MS };
        void walkTo(x, "talk", { asked: true });
    };

    /** Her name: she turns and comes a little closer (put out, she stays where she is) */
    const called = (): void => {
        const pet = host.getPet();
        if (!settings().enabled || !pet || pet.isDestroyed() || !host.free() || away || putOut()) return;
        // shown just now by her name: she comes to you rather than back to her spot
        cancelSoon();
        goingOn = null;
        if (nearCursor(0.9)) return;
        const from = visit?.from ?? homeX();
        const x = besideMouse();
        if (x === null) return;
        visit = { kind: "called", from, attended: true, until: Date.now() + LINGER_MS };
        walkSoon(x, "called", { asked: true }, 0);
    };

    /** Shown again after slipping off: back to her spot from the edge she left by */
    const shown = (): void => {
        if (!away) return;
        const recalled = !away.byHerself;
        away = null;
        if (recalled && moodState !== "none") tell("你刚才不高兴走出了屏幕，对方把你叫了回来");
        const x = homeX();
        log(recalled ? "被叫回来了" : "回来了");
        if (x === null) return;
        // the window she left by may have gone: she may fall and land first, and goes on from there
        goingOn = { x, why: "back", asked: true, edge: false, until: Date.now() + HOP_GOES_ON_MS };
        walkSoon(x, "back", { asked: true }, 700);
    };

    // in a reply: 〔走过来〕〔走开〕
    ipcMain.on("walk:ask", (_e, what: unknown) => {
        // her own wish: only while she may walk about (the menus still send her either way)
        if (!settings().enabled || away) return;
        cancelSoon();
        goingOn = null;
        if (what === "走过来") {
            if (!nearCursor(0.9)) {
                const from = visit?.from ?? homeX();
                const x = besideMouse();
                if (x !== null) {
                    visit = { kind: "talk", from, attended: true, until: Date.now() + LINGER_MS };
                    void walkTo(x, "come", { asked: true });
                }
            }
        } else if (what === "走开") {
            const pet = host.getPet();
            const surf = host.surface();
            if (!pet || pet.isDestroyed() || !surf) return;
            const b = host.bounds();
            const lane = laneOn(surf.kind === "window" ? { x: surf.screen.x, width: surf.screen.width } : surf.span, b.width, "ground");
            const from = visit?.from ?? homeX();
            visit = { kind: "away", from, attended: true, until: Date.now() + AWAY_FOR_MS };
            void walkTo(awayFrom(host.cursor().x, lane, b.width), "away", { asked: true });
        }
    });

    // poked until she turned her back: a step or two away first, and back when she turns round
    let pokedFrom: number | null = null;
    ipcMain.handle("walk:step-away", async () => {
        const pet = host.getPet();
        const surf = host.surface();
        if (!settings().enabled || !pet || pet.isDestroyed() || !surf || cur || !host.free()) return false;
        const b = host.bounds();
        const to = stepAwayFrom(host.cursor().x, b.x, b.width, laneNow(pet, surf));
        if (Math.abs(to - b.x) < NEAR_PX) return false;
        const ok = await walkTo(to, "poked", { asked: true });
        pokedFrom = ok ? b.x : null;
        return ok;
    });
    ipcMain.on("walk:step-back", () => {
        const from = pokedFrom;
        pokedFrom = null;
        if (from !== null && !cur && host.free()) void walkTo(from, "back", { asked: true });
    });

    // ---- stepping aside, and back once the mouse has gone ----
    const stepAside = async (): Promise<boolean> => {
        const s = settings();
        const pet = host.getPet();
        const surf = host.surface();
        if (!s.enabled || !s.stepAside || !pet || pet.isDestroyed() || !surf || cur || !host.free()) return false;
        const b = host.bounds();
        const target = asideFrom(host.cursor().x, b.x, b.width, laneNow(pet, surf));
        if (target === null || Math.abs(target - b.x) < NEAR_PX) return false;
        // where she stood before the first step aside (stepping aside again keeps it)
        const from = aside && Math.abs(aside.at - b.x) <= 3 ? aside.from : b.x;
        const ok = await walkTo(target, "aside");
        if (ok) aside = { from, at: target, clearSince: null, until: Date.now() + 10 * 60_000 };
        return ok;
    };
    ipcMain.on("walk:aside", () => void stepAside());
    ipcMain.on("walk:halt", () => {
        goingOn = null;
        cancelSoon();
        finish(false, "你找她了");
    });
    function checkAsideBack(now: number): void {
        const a = aside;
        const pet = host.getPet();
        if (!a || cur || !pet || pet.isDestroyed()) return;
        const b = host.bounds();
        // carried away or walked elsewhere since: she no longer means to go back
        if (Math.abs(b.x - a.at) > 3 || now > a.until) {
            aside = null;
            return;
        }
        if (!host.free()) return;
        const c = host.cursor();
        const over = c.x >= a.from && c.x < a.from + b.width && c.y >= b.y && c.y < b.y + b.height;
        if (over) {
            a.clearSince = null;
            return;
        }
        a.clearSince ??= now;
        if (now - a.clearSince < ASIDE_RETURN_MS) return;
        aside = null;
        void walkTo(a.from, "back");
    }

    // ---- after a hop, or shown again ----

    /** Pending walkSoon calls: a newer one (or a walk asked for meanwhile) cancels the older */
    let soonToken = 0;
    const cancelSoon = (): void => {
        soonToken++;
    };
    /**
     * A walk that may have to wait a moment: she just landed (her knees still bent, maybe settling a pixel or two) or
     * just faded back in. A few tries over about three seconds, as long as nobody moved her sideways meanwhile (a few
     * pixels are her settling, or her window giving back the room for her skirt, rounded).
     */
    function walkSoon(x: number, why: WalkWhy, opts: WalkOpts, delayMs: number): void {
        const token = ++soonToken;
        const pet = host.getPet();
        const startX = pet && !pet.isDestroyed() ? host.bounds().x : null;
        const attempt = (n: number): void => {
            if (token !== soonToken) return;
            void walkTo(x, why, opts).then((ok) => {
                const p = host.getPet();
                const still = !!p && !p.isDestroyed() && startX !== null && Math.abs(host.bounds().x - startX) <= 4;
                if (!ok && still && !cur && n < 8 && token === soonToken) setTimeout(() => attempt(n + 1), 400);
            });
        };
        setTimeout(() => attempt(1), delayMs);
    }
    const landed = (on: "ground" | "window"): void => {
        const g = goingOn;
        goingOn = null;
        if (!g || Date.now() > g.until || on !== "ground") return;
        // a moment to land and straighten up first
        walkSoon(g.x, g.why, { asked: g.asked, edge: g.edge, style: g.style }, 600);
    };

    // ---- asked from the menus ----
    const comeToCursor = (): Promise<boolean> => {
        const pet = host.getPet();
        const surf = host.surface();
        if (!pet || !surf) return Promise.resolve(false);
        const b = host.bounds();
        const c = host.cursor();
        const d = surf.display;
        // the mouse is on another screen: to the side of hers that is nearest to it
        if (c.x < d.x) return walkTo(-1e6, "come", { asked: true });
        if (c.x >= d.x + d.width) return walkTo(1e6, "come", { asked: true });
        return walkTo(besideCursor(c.x, b.x, b.width, { min: -1e6, max: 1e6 }), "come", { asked: true });
    };
    const toOtherSide = (): Promise<boolean> => {
        const pet = host.getPet();
        const surf = host.surface();
        if (!pet || !surf) return Promise.resolve(false);
        const b = host.bounds();
        // on a window's top: the other end of the screen (she hops down on the way)
        const lane = laneOn(surf.kind === "window" ? { x: surf.screen.x, width: surf.screen.width } : surf.span, b.width, "ground");
        return walkTo(otherSide(b.x, lane), "other", { asked: true });
    };
    const toSpot = (): Promise<boolean> => {
        const pet = host.getPet();
        const surf = host.surface();
        if (!pet || !surf) return Promise.resolve(false);
        const x = spotX(surf, pet);
        return x === null ? Promise.resolve(false) : walkTo(x, "spot", { asked: true });
    };
    const toMiddle = (): Promise<boolean> => {
        const pet = host.getPet();
        const surf = host.surface();
        if (!pet || !surf) return Promise.resolve(false);
        const w = host.bounds().width;
        return walkTo(Math.round(surf.screen.x + (surf.screen.width - w) / 2), "bedtime", { asked: true });
    };

    const menuItems = (forTray: boolean): MenuItemConstructorOptions[] => {
        const s = settings();
        const pet = host.getPet();
        const surf = host.surface();
        const can = !!pet && !!surf && host.free();
        const spot = can ? spotX(surf, pet) : null;
        const offSpot = spot !== null && !!pet && Math.abs(host.bounds().x - spot) > 10;
        return [
            {
                label: "走动",
                submenu: [
                    ...(away ? [{ label: "她走开了 · 叫她回来", click: () => host.show() }] : []),
                    ...(forTray ? [{ label: "过来", enabled: can, click: () => void comeToCursor() }] : []),
                    { label: "走到另一边", enabled: can, click: () => void toOtherSide() },
                    { label: "回自己的位置", enabled: can && offSpot, click: () => void toSpot() },
                    { label: "就把这里当她的位置", enabled: can && (spot === null || offSpot), click: () => noteSpot() },
                    { type: "separator" },
                    { label: "让她自己走动", type: "checkbox", checked: s.enabled, click: (item) => host.setWalk({ enabled: item.checked }) },
                    {
                        label: "闲逛",
                        enabled: s.enabled,
                        submenu: STROLL_PACES.map((p) => ({ label: p.label, type: "radio" as const, checked: s.stroll === p.id, click: () => host.setWalk({ stroll: p.id }) }))
                    },
                    {
                        label: "鼠标在她身后时让开",
                        type: "checkbox",
                        checked: s.stepAside,
                        enabled: s.enabled,
                        click: (item) => host.setWalk({ stepAside: item.checked })
                    },
                    {
                        label: "多久没理她，她来找你",
                        enabled: s.enabled,
                        submenu: SEEK_CHOICES.map((c) => ({ label: c.label, type: "radio" as const, checked: s.seekAfterMin === c.min, click: () => host.setWalk({ seekAfterMin: c.min }) }))
                    },
                    {
                        label: "不高兴时走多远",
                        enabled: s.enabled,
                        submenu: MOOD_AWAY.map((m) => ({ label: m.label, type: "radio" as const, checked: s.moodAway === m.id, click: () => host.setWalk({ moodAway: m.id }) }))
                    }
                ]
            }
        ];
    };

    return {
        walkTo,
        stop: (why) => {
            goingOn = null;
            cancelSoon();
            finish(false, why);
        },
        shift: (dx, dy) => {
            const c = cur;
            const pet = host.getPet();
            if (!c || !pet) return;
            c.x += dx;
            c.target += dx;
            const { y: py } = host.bounds();
            host.move(c.x, py + dy);
        },
        get walking() {
            return !!cur;
        },
        landed,
        noteSpot,
        toMiddle,
        aboutToSpeak: (bedtime) => void aboutToSpeak(bedtime),
        called,
        shown,
        get away() {
            return !!away;
        },
        busy: () => !!cur || !host.free() || !!visit || !!away || moodState !== "none" || deciding || !!goingOn,
        startVisit: (kind, until, back = null) => {
            cancelSoon();
            visit = { kind, from: back, attended: true, until };
        },
        finishVisit: (kind) => {
            if (visit?.kind === kind) visit = null;
        },
        noteSought: (now) => attention.sought(now),
        contextLines: () => {
            const now = Date.now();
            const lines = toTell.filter((t) => now - t.at < 3 * 3600_000).map((t) => `${t.text}（${ago(now - t.at)}）。`);
            toTell = [];
            return lines;
        },
        menuItems,
        dispose: () => {
            clearInterval(timer);
            finish(false, "退出");
            readyWaiters = new Map();
        },
        test: {
            state: () => ({
                walking: !!cur,
                phase: cur?.phase ?? null,
                x: cur ? Math.round(cur.x) : null,
                target: cur?.target ?? null,
                speed: cur ? Math.round(cur.v) : 0,
                spot: host.getConfig().walkSpot,
                due: clock.due,
                aside: !!aside
            }),
            stroll,
            aside: stepAside,
            setEnv: (e) => {
                fakeEnv = e;
            },
            strollSoon: () => clock.later(Date.now(), 0),
            unattendedFor: (min) => {
                attention.attended();
                // as if the time had been counted, a second at a time
                (attention as unknown as { activeMs: number; lastSeek: number }).activeMs = min * 60_000;
                (attention as unknown as { activeMs: number; lastSeek: number }).lastSeek = -Infinity;
                seekRetry = 0;
            },
            visit: () => (visit ? { kind: visit.kind, attended: visit.attended, until: visit.until } : null),
            expire: () => {
                if (visit) visit.until = 0;
                if (away) away.until = 0;
            },
            clearVisit: () => {
                visit = null;
            },
            mood: () => ({ state: moodState, away: away ? { byHerself: away.byHerself } : null }),
            peekTell: () => toTell.map((t) => t.text)
        }
    };
}
