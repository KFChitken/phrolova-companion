// Walking on the desktop (shared/walk.ts decides where to): the window moves along the line she stands on at her own
// pace while the pet turns her sideways and steps in place (renderer/src/walk.ts). She strolls near her own spot now
// and then, steps aside when the mouse is busy behind her, comes over at bedtime, and walks where the menus send her.
// On a window's top she stays on it; to go further she walks to its edge and hops down first.
import { type BrowserWindow, ipcMain, type MenuItemConstructorOptions, powerMonitor } from "electron";

import type { AppConfig } from "../shared/config";
import type { Rect } from "../shared/geometry";
import {
    ASIDE_RETURN_MS,
    asideFrom,
    besideCursor,
    clampTo,
    type Lane,
    laneOn,
    nextSpeed,
    otherSide,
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
    /** Her mood as she set it (null: none): put out she walks quickly, pleased happily */
    mood: () => { tone: string } | null;
}

/** Why she walks (in the log) */
export type WalkWhy = "stroll" | "aside" | "back" | "come" | "other" | "spot" | "bedtime" | "test";
/** Getting out of your way: her quick walk */
const HURRIED: ReadonlySet<WalkWhy> = new Set(["aside"]);
const STYLE_LOG: Record<WalkStyle, string> = { default: "平常走", fast: "快走", happy: "开心地走", near: "走近" };

export interface WalkOpts {
    /** You asked (the menus, a reply): only being carried or falling stops it */
    asked?: boolean;
    /** Which of her walks (default: as her mood and the hurry say) */
    style?: WalkStyle;
}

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
    };
}

/** How long the pet may take to turn and answer (ms) */
const READY_MS = 1500;
/** She is there when this close (px) */
const NEAR_PX = 4;
/** Hopping off a window, her middle lands this far (px) past its edge */
const HOP_CLEAR_PX = 30;
/** A hop off a window: she lands and goes on within this long (ms), or forgets where she was going */
const HOP_GOES_ON_MS = 4000;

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
    let goingOn: { x: number; why: WalkWhy; asked: boolean; until: number } | null = null;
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

    const walkTo = (targetX: number, why: WalkWhy, opts: WalkOpts = {}): Promise<boolean> => {
        const pet = host.getPet();
        const surf = host.surface();
        if (!pet || pet.isDestroyed() || !surf || !host.free()) {
            if (opts.asked) log(`${why}：现在走不了（${!surf ? "脚下没有站稳" : "被拎着、在落下或藏起来了"}）`);
            return Promise.resolve(false);
        }
        if (cur) finish(false, "换了地方去");
        const b = host.bounds();
        const lane = laneOn(surf.span, b.width, surf.kind);
        let target = clampTo(lane, targetX);
        // on a window's top: further than its edge, she walks to the edge and hops down, then goes on
        let hopAfter: 1 | -1 | null = null;
        if (surf.kind === "window" && Math.abs(targetX - target) > b.width / 2 && why !== "stroll" && why !== "aside") {
            hopAfter = targetX > target ? 1 : -1;
            target = hopAfter > 0 ? lane.max : lane.min;
        }
        if (Math.abs(target - b.x) < NEAR_PX) {
            if (hopAfter) {
                goingOn = { x: targetX, why, asked: !!opts.asked, until: Date.now() + HOP_GOES_ON_MS };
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
                goingOn = { x: targetX, why, asked: !!opts.asked, until: Date.now() + HOP_GOES_ON_MS };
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
            busy: !!cur || !host.free()
        });
        if (due)
            void stroll(due === "far").then((ok) => {
                if (!ok) clock.later(Date.now(), 30);
            });
        checkAsideBack(now);
    };
    const timer = setInterval(tick, 1000);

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

    // ---- after a hop ----
    const landed = (on: "ground" | "window"): void => {
        const g = goingOn;
        goingOn = null;
        if (!g || Date.now() > g.until || on !== "ground") return;
        // a moment to land and straighten up first (her knees still bent: she isn't ready yet, so a few more tries)
        const pet = host.getPet();
        const landedAt = pet && !pet.isDestroyed() ? host.bounds().x : null;
        const attempt = (n: number): void => {
            void walkTo(g.x, g.why, { asked: g.asked }).then((ok) => {
                const p = host.getPet();
                const still = !!p && !p.isDestroyed() && host.bounds().x === landedAt;
                if (!ok && still && !cur && host.free() && n < 5) setTimeout(() => attempt(n + 1), 400);
            });
        };
        setTimeout(() => attempt(1), 600);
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
        const away = spot !== null && !!pet && Math.abs(host.bounds().x - spot) > 10;
        return [
            {
                label: "走动",
                submenu: [
                    ...(forTray ? [{ label: "过来", enabled: can, click: () => void comeToCursor() }] : []),
                    { label: "走到另一边", enabled: can, click: () => void toOtherSide() },
                    { label: "回自己的位置", enabled: can && away, click: () => void toSpot() },
                    { label: "就把这里当她的位置", enabled: can && (spot === null || away), click: () => noteSpot() },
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
                    }
                ]
            }
        ];
    };

    return {
        walkTo,
        stop: (why) => {
            goingOn = null;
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
            strollSoon: () => clock.later(Date.now(), 0)
        }
    };
}
