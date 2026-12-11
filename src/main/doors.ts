// Carrying her home (see shared/doors.ts): the row of doors that shows at the top of the screen while you carry her,
// and which door, if any, she was let go over. The doors are a window of their own: transparent, never takes the
// mouse or the focus, under her (she hangs in front of them). Made fresh for each carry and destroyed after: on
// macOS a panel taken off the screen while her full-screen home opens stays pinned to one desktop (see tuckPetAway
// in index.ts), and the home opens right after she goes in.
import { BrowserWindow, screen } from "electron";

import { carriedFar, DOOR_CLOSE_MS, DOOR_ENTER_MS, doorAt, type DoorRoom, type DoorsView, type DoorStrip, doorsGlow, doorStrip, type Point, type Rect } from "../shared/doors";

export interface DoorsHost {
    /** The rooms as doors now (empty: no doors, carrying her is as before) */
    rooms: () => DoorRoom[];
    /** The doors show at all (right-click 「拎起来时出现回家的门」) */
    enabled: () => boolean;
    /** Her window, kept in front of the doors */
    pet: () => BrowserWindow | null;
    preload: string;
    /** (the doors' pictures are read from the rooms' own folders, which the home already lets pages read) */
    loadPage: (win: BrowserWindow, page: string, hash: string) => void;
}

export interface DoorsFeature {
    /** You picked her up (the cursor where you hold her) */
    pickedUp: (cursor: Point) => void;
    /** The cursor moved while you carry her */
    carried: (cursor: Point) => void;
    /**
     * You let go of her: the room whose door she was let go over (its door opens, closes behind her, and the doors
     * go away), or null (the doors fade away and she drops as always). `inside`: where she goes in, on the screen.
     */
    letGo: (cursor: Point | null) => { room: DoorRoom; inside: Point } | null;
    /**
     * The doors' window is being made and loaded (and a moment after): its new page takes the computer's attention
     * for a while, so her own page may report the mouse late
     */
    opening: () => boolean;
    /** Tests: where the doors are now (null: not shown) */
    state: () => { strip: DoorStrip; hover: number; glow: number; visible: boolean } | null;
    dispose: () => void;
}

export function setupDoors(host: DoorsHost): DoorsFeature {
    let from: Point | null = null;
    let win: BrowserWindow | null = null;
    let loaded = false;
    let strip: DoorStrip | null = null;
    let workArea: Rect | null = null;
    let view: DoorsView | null = null;
    let closeTimer: NodeJS.Timeout | null = null;
    /** Until when the doors' window counts as opening (see `opening`) */
    let settleUntil = 0;

    function send(): void {
        if (win && !win.isDestroyed() && loaded && view) win.webContents.send("doors:view", view);
    }

    function destroy(): void {
        if (closeTimer) clearTimeout(closeTimer);
        closeTimer = null;
        const w = win;
        win = null;
        strip = null;
        view = null;
        loaded = false;
        settleUntil = 0;
        if (w && !w.isDestroyed()) w.destroy();
    }

    function open(cursor: Point): void {
        const rooms = host.rooms();
        if (!rooms.length) return;
        destroy();
        const t0 = Date.now();
        settleUntil = Number.POSITIVE_INFINITY;
        workArea = screen.getDisplayNearestPoint(cursor).workArea;
        strip = doorStrip(rooms, workArea);
        view = { doors: strip.doors.map((d) => ({ name: d.name, last: d.last, local: d.local, picture: d.picture })), hover: -1, glow: doorsGlow(strip.bounds, workArea, cursor), phase: "shown" };
        const w = new BrowserWindow({
            ...strip.bounds,
            show: false,
            title: "回家的门",
            transparent: true,
            frame: false,
            resizable: false,
            movable: false,
            focusable: false,
            hasShadow: false,
            skipTaskbar: true,
            fullscreenable: false,
            alwaysOnTop: true,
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
        w.setAlwaysOnTop(true, "floating");
        w.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
        w.setIgnoreMouseEvents(true);
        w.webContents.on("did-finish-load", () => {
            if (win !== w) return;
            loaded = true;
            settleUntil = Date.now() + 800;
            send();
            if (w.isDestroyed()) return;
            w.showInactive();
            // she hangs in front of the doors
            const pet = host.pet();
            if (pet && !pet.isDestroyed()) pet.moveTop();
        });
        if (process.env["PHROLOVA_DEBUG"]) w.webContents.on("console-message", (e) => console.log(`[doors:${e.level}] ${e.message}`));
        host.loadPage(w, "doors.html", "");
        console.log(`[doors] ${strip.doors.length} doors at the top of the screen (window made in ${Date.now() - t0} ms)`);
    }

    function update(cursor: Point): void {
        if (!strip || !workArea || !view || view.phase !== "shown") return;
        const hover = doorAt(strip.doors, cursor);
        const glow = doorsGlow(strip.bounds, workArea, cursor);
        if (hover === view.hover && glow === view.glow) return;
        view = { ...view, hover, glow };
        send();
    }

    return {
        pickedUp(cursor) {
            destroy();
            from = host.enabled() ? cursor : null;
        },
        carried(cursor) {
            if (!from) return;
            if (!win) {
                if (!carriedFar(from, cursor)) return;
                open(cursor);
                // nothing to show (no rooms): don't look again during this carry
                if (!win) from = null;
            }
            update(cursor);
        },
        letGo(cursor) {
            from = null;
            if (!win || !strip || !view) {
                destroy();
                return null;
            }
            const i = cursor ? doorAt(strip.doors, cursor) : -1;
            const door = strip.doors[i];
            if (!door) {
                view = { ...view, hover: -1, phase: "gone" };
                send();
                const w = win;
                closeTimer = setTimeout(() => {
                    if (win === w) destroy();
                }, 260);
                return null;
            }
            view = { ...view, hover: i, phase: "enter" };
            send();
            const w = win;
            closeTimer = setTimeout(() => {
                if (win === w) destroy();
            }, DOOR_ENTER_MS + DOOR_CLOSE_MS + 120);
            const { local: _l, rect, ...room } = door;
            return { room, inside: { x: Math.round(rect.x + rect.width / 2), y: Math.round(rect.y + rect.height * 0.62) } };
        },
        opening: () => Date.now() < settleUntil,
        state: () => (strip && view ? { strip, hover: view.hover, glow: view.glow, visible: !!win && !win.isDestroyed() && win.isVisible() } : null),
        dispose: destroy
    };
}
