// Walking up to you, the main process's side (renderer/src/approach.ts does the walking, the zoom and her faces; the
// plan is shared/approach.ts): her window grows once to hold the whole walk, without her moving in it, and shrinks
// back once she is home. Here also: whether she can come now, cutting a visit short (carried off, hidden) and the
// 「过来一点」 menu.
import { type BrowserWindow, ipcMain, type MenuItemConstructorOptions } from "electron";

import {
    APPROACH_KINDS,
    APPROACH_LABEL,
    type ApproachKind,
    type ApproachMood,
    type ApproachRequest,
    DEFAULT_APPROACH,
    isScreenRect,
    kindForMood,
    type ScreenRect
} from "../shared/approach";

export interface ApproachHost {
    getPet: () => BrowserWindow | null;
    /** Shown, settled, not carried, falling, walking or at home: she may come now */
    free: () => boolean;
    /** What she stands on: the bottom of the screen, a window's top, or nothing yet */
    surface: () => "ground" | "window" | null;
    /** The work area of her screen */
    workArea: () => ScreenRect;
    /** Resize or move her window without her moving in the scene (the physics feels nothing) */
    setBounds: (r: ScreenRect) => void;
    mood: () => ApproachMood | null;
    /** Her window takes its usual size again (anything that wanted to change it during the visit) */
    refit: () => void;
    /**
     * She sits at the bottom of the screen (main/ledge.ts): she gets on her feet before she walks up to you from
     * there (true once she stands). Sitting on a window's edge she does the visit where she sits, as before.
     */
    seated?: () => boolean;
    standUp?: (why: string) => Promise<boolean>;
}

export interface ApproachFeature {
    /** Walk up to you for this (or what her mood says); true once she is back */
    come: (kind: ApproachKind | "mood", why: string) => Promise<boolean>;
    readonly active: boolean;
    /** Carried, falling, hidden: back at once, her window too */
    abort: (why: string) => void;
    menuItems: () => MenuItemConstructorOptions[];
    dispose: () => void;
    test: {
        state: () => { active: boolean; kind: ApproachKind | null; bounds: ScreenRect | null; big: ScreenRect | null };
        /** As if the visit had held her window for LONGEST_MS: she is asked to walk back */
        overdue: () => void;
    };
}

/** The pet answers with the window it needs within this long (ms) */
const WINDOW_MS = 2500;
/**
 * A visit never holds her window longer than this (ms), whatever happens in the page: she is asked to walk back then,
 * and if she still hasn't LEAVE_GRACE_MS later, the visit ends on both sides at once
 */
const LONGEST_MS = 120_000;
const LEAVE_GRACE_MS = 20_000;

export function setupApproach(host: ApproachHost): ApproachFeature {
    const log = (m: string): void => console.log(`[走近] ${m}`);
    const send = (channel: string, ...args: unknown[]): void => {
        const pet = host.getPet();
        if (pet && !pet.isDestroyed()) pet.webContents.send(channel, ...args);
    };

    let nextId = 1;
    let cur: {
        id: number;
        kind: ApproachKind;
        saved: ScreenRect;
        big: ScreenRect | null;
        timer: NodeJS.Timeout | null;
        done: (ok: boolean) => void;
    } | null = null;

    /**
     * Her window back as it was, the visit over. Ended here rather than by the page (it didn't answer, or took too
     * long): the page is told to stop too, or it would go on drawing her up close in her small window, the visit
     * still keeping her from walking about
     */
    const finish = (ok: boolean, why: string, tellPage = false): void => {
        const c = cur;
        if (!c) return;
        cur = null;
        if (c.timer) clearTimeout(c.timer);
        if (c.big) host.setBounds(c.saved);
        if (tellPage) send("approach:stop", "abort");
        log(ok ? "回到原位" : `停下（${why}）`);
        // anything that wanted another size meanwhile (a new model, the walking room) gets it now
        setTimeout(() => host.refit(), 300);
        c.done(ok);
    };

    /** Held her window too long: walk back now (the page ends it with approach:done), or the visit ends here */
    const overdue = (id: number): void => {
        const c = cur;
        if (!c || c.id !== id) return;
        if (c.timer) clearTimeout(c.timer);
        log("太久没回来，叫她走回去");
        send("approach:stop", "leave");
        c.timer = setTimeout(() => finish(false, "太久没回来", true), LEAVE_GRACE_MS);
    };

    const onWindow = (_e: unknown, id: unknown, rect: unknown): void => {
        const c = cur;
        if (!c || c.id !== id) return;
        if (c.timer) clearTimeout(c.timer);
        c.timer = setTimeout(() => overdue(c.id), LONGEST_MS);
        if (!isScreenRect(rect)) return;
        const r = { x: Math.round(rect.x), y: Math.round(rect.y), width: Math.round(rect.width), height: Math.round(rect.height) };
        // never bigger than her screen's work area
        const work = host.workArea();
        r.width = Math.min(r.width, work.width);
        r.height = Math.min(r.height, work.height);
        c.big = r;
        host.setBounds(r);
    };
    const onDone = (_e: unknown, id: unknown): void => {
        if (cur && cur.id === id) finish(true, "");
    };
    ipcMain.on("approach:window", onWindow);
    ipcMain.on("approach:done", onDone);

    const come = (want: ApproachKind | "mood", why: string, stood = false): Promise<boolean> => {
        const pet = host.getPet();
        const surface = host.surface();
        if (!pet || pet.isDestroyed() || cur || !surface || !host.free()) {
            log(`${why}：现在来不了（${cur ? "已经在你面前" : !surface ? "脚下没有站稳" : "被拎着、在走路、在家或藏起来了"}）`);
            return Promise.resolve(false);
        }
        // sitting at the bottom of the screen: up on her feet first, then she comes (once: still down after that, not now)
        if (!stood && surface === "ground" && host.seated?.() && host.standUp) {
            log(`${why}：先站起来`);
            return host.standUp(`要走近你：${why}`).then((up) => (up ? come(want, why, true) : false));
        }
        const mood = host.mood();
        const kind = want === "mood" ? kindForMood(mood, DEFAULT_APPROACH) : want;
        const b = pet.getBounds();
        const id = nextId++;
        const req: ApproachRequest = {
            id,
            kind,
            stay: surface !== "ground",
            bounds: { x: b.x, y: b.y, width: b.width, height: b.height },
            work: host.workArea(),
            tone: mood?.tone ?? null,
            asked: why === "menu" || why === "test"
        };
        log(`${why}：${APPROACH_LABEL[kind]}${req.stay ? "（站在窗口上，原地做）" : ""}`);
        return new Promise<boolean>((resolve) => {
            cur = { id, kind, saved: req.bounds, big: null, timer: null, done: resolve };
            cur.timer = setTimeout(() => finish(false, "她没回应", true), WINDOW_MS);
            send("approach:start", req);
        });
    };

    const abort = (why: string): void => {
        if (!cur) return;
        send("approach:stop", "abort");
        finish(false, why);
    };

    const menuItems = (): MenuItemConstructorOptions[] => {
        const can = !cur && !!host.surface() && host.free();
        return [
            {
                label: "过来一点",
                enabled: can,
                submenu: [
                    { label: "随她心情", enabled: can, click: () => void come("mood", "menu") },
                    { type: "separator" },
                    ...APPROACH_KINDS.map((k): MenuItemConstructorOptions => ({ label: APPROACH_LABEL[k], enabled: can, click: () => void come(k, "menu") }))
                ]
            }
        ];
    };

    return {
        come,
        get active(): boolean {
            return cur !== null;
        },
        abort,
        menuItems,
        dispose: () => {
            abort("退出");
            ipcMain.removeListener("approach:window", onWindow);
            ipcMain.removeListener("approach:done", onDone);
        },
        test: {
            state: () => ({ active: cur !== null, kind: cur?.kind ?? null, bounds: cur?.saved ?? null, big: cur?.big ?? null }),
            overdue: () => {
                if (cur) overdue(cur.id);
            }
        }
    };
}
