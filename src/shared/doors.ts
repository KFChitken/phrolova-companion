// Carrying her home: while you hold her on the desktop, a row of small doors shows at the top of the screen she is
// on, one door per room of her home. Let go of her over a door and she goes into that room (the full-screen home
// opens there). Let go anywhere else and she drops as always. Pure code: the main process places the doors and
// asks which one the cursor is over, the doors window draws them, the tests check both.
import { anchorOf, type AnchorName, anchorPose, plateUv, type SkyNow, type StudyScene, variantFor } from "./study.ts";

export interface Rect {
    x: number;
    y: number;
    width: number;
    height: number;
}
export interface Point {
    x: number;
    y: number;
}

/** A room as a door: its name, and a glimpse of it through the doorway when it is a rendered room */
export interface DoorRoom {
    path: string;
    name: string;
    /** The room she was in last (a little lamp over its door) */
    last: boolean;
    /** A picture of the room in the lighting of the hour (full path on this computer); null: a plain door */
    picture: DoorPicture | null;
}
export interface DoorPicture {
    file: string;
    /** Where across the picture the doorway looks (0 left .. 1 right): her seat, the window, the balustrade */
    center: number;
    /** A moving background (a video): the doorway shows its first frame */
    video: boolean;
}

/** A door as drawn: where on the screen, and where in the doors window */
export interface DoorSlot extends DoorRoom {
    /** On the screen (what the cursor is tested against) */
    rect: Rect;
    /** In the doors window */
    local: Rect;
}

export interface DoorStrip {
    /** The doors window, on the screen */
    bounds: Rect;
    doors: DoorSlot[];
}

/** Sizes in pixels: a door (frame included), the gap between doors, room for the name under it and for the glow */
export const DOOR = { width: 84, height: 124, gap: 22, label: 24, top: 14, pad: 28, max: 6 } as const;

/** Picked up and carried at least this far (pixels): the doors show (a click or a poke on her shows nothing) */
export const DOORS_AFTER_PX = 24;
/** A little slack round each door, so letting go at its edge still counts */
export const DOOR_SLACK = 14;
/** How long her going in takes, and the door closing behind her (ms) */
export const DOOR_ENTER_MS = 650;
export const DOOR_CLOSE_MS = 300;

/**
 * The rooms as doors, in the order of your room list: only rooms whose file is still there, at most DOOR.max (the
 * room she was in last always among them).
 */
export function doorRooms<R extends { path: string; name: string }>(rooms: readonly R[], current: string | null, exists: (path: string) => boolean, picture: (room: R) => DoorPicture | null = () => null): DoorRoom[] {
    const ok = rooms.filter((r) => exists(r.path));
    const last = ok.find((r) => r.path === current) ?? ok[0] ?? null;
    let kept = ok.slice(0, DOOR.max);
    if (last && !kept.includes(last)) kept = [...kept.slice(0, DOOR.max - 1), last];
    return kept.map((r) => ({ path: r.path, name: r.name, last: r === last, picture: picture(r) }));
}

/** The row of doors at the top middle of a screen's work area (below the menu bar) */
export function doorStrip(rooms: readonly DoorRoom[], workArea: Rect): DoorStrip {
    const n = rooms.length;
    const row = n * DOOR.width + Math.max(0, n - 1) * DOOR.gap;
    const width = Math.min(workArea.width, row + 2 * DOOR.pad);
    const height = DOOR.top + DOOR.height + DOOR.label + DOOR.pad;
    const x = Math.round(workArea.x + (workArea.width - width) / 2);
    const y = workArea.y;
    const left = Math.round((width - row) / 2);
    const doors = rooms.map((r, i): DoorSlot => {
        const local = { x: left + i * (DOOR.width + DOOR.gap), y: DOOR.top, width: DOOR.width, height: DOOR.height };
        return { ...r, local, rect: { ...local, x: x + local.x, y: y + local.y } };
    });
    return { bounds: { x, y, width, height }, doors };
}

/** The door the cursor is over (its name under it counts too), or -1 */
export function doorAt(doors: readonly Pick<DoorSlot, "rect">[], p: Point, slack = DOOR_SLACK): number {
    let best = -1;
    let bestD = Infinity;
    doors.forEach((d, i) => {
        const r = d.rect;
        const inside = p.x >= r.x - slack && p.x <= r.x + r.width + slack && p.y >= r.y - slack && p.y <= r.y + r.height + DOOR.label + slack;
        if (!inside) return;
        // two doors' slack can meet in the gap between them: the nearer middle wins
        const dist = Math.abs(p.x - (r.x + r.width / 2));
        if (dist < bestD) {
            best = i;
            bestD = dist;
        }
    });
    return best;
}

/**
 * How much the doors show (0.35 faint .. 1): brighter the higher you carry her, full once she is within a third of
 * the screen's height of them
 */
export function doorsGlow(strip: Rect, workArea: Rect, p: Point): number {
    const below = p.y - (strip.y + strip.height);
    const reach = Math.max(1, workArea.height / 3);
    const near = Math.max(0, Math.min(1, 1 - below / reach));
    return Math.round((0.35 + 0.65 * near) * 100) / 100;
}

/** She has been carried far enough from where you picked her up for the doors to show */
export const carriedFar = (from: Point, now: Point): boolean => Math.hypot(now.x - from.x, now.y - from.y) >= DOORS_AFTER_PX;

/** What the doorway of a rendered room looks at, in order */
const LOOK_AT: readonly AnchorName[] = ["seat", "window", "rail", "sink", "desk", "bedside"];

/**
 * A rendered room's glimpse through its door: the camera you last looked through there (else the first), in the
 * lighting of this hour (out of doors: of the sun). `dir` is the folder of the .study.json.
 */
export function doorPicture(scene: StudyScene, dir: string, viewId: string | null, hour: number, sky: SkyNow | null): DoorPicture | null {
    const view = scene.views.find((v) => v.id === viewId && v.plates.length > 0) ?? scene.views.find((v) => v.plates.length > 0);
    if (!view) return null;
    const variant = variantFor(scene.variants, hour, false, false, sky);
    const plate = view.plates.find((p) => p.variant === variant?.id) ?? view.plates[0];
    if (!plate) return null;
    let center = 0.5;
    for (const name of LOOK_AT) {
        const a = anchorOf(scene, name);
        const uv = a ? plateUv(view, anchorPose(a).pos) : null;
        if (uv && uv[0] > 0.1 && uv[0] < 0.9) {
            center = uv[0];
            break;
        }
    }
    const base = dir.replace(/[\\/]+$/, "");
    return { file: `${base}/${plate.file}`, center: Math.round(center * 1000) / 1000, video: /\.(mp4|webm|mov|m4v)$/i.test(plate.file) };
}

/** What the doors window shows */
export interface DoorsView {
    doors: (Pick<DoorSlot, "name" | "last" | "local"> & { picture: DoorPicture | null })[];
    /** The door the cursor is over, or -1 */
    hover: number;
    /** How much the doors show (doorsGlow) */
    glow: number;
    /** shown: carrying her; enter: she goes in through door `hover`; gone: fading away */
    phase: "shown" | "enter" | "gone";
}
