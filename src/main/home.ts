// Her home: a full-screen room she lives in. On macOS it is a native full-screen window, so it has a desktop
// (Space) of its own and you swipe between it and your other desktops. Only one of her exists at a time: while
// you are at home the desktop pet steps aside; swiping to another desktop takes her along as the pet (when
// "followOut" is on), swiping back she walks in through the door again.
// Rooms and furniture stay on this computer (never in the app or the repository). Each room has a layout file
// in userData/rooms/ with its interaction points, placed furniture, door and lighting. A room may come with a
// suggested layout beside it ("<room>.home.json", furniture paths relative to the room's folder): it is used
// until something is marked, and the layout mode can switch to it.
import { app, BrowserWindow, dialog, ipcMain, Menu, type MenuItemConstructorOptions, net, screen, systemPreferences } from "electron";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { type Dirent, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";

import { CALL_ROOM_KINDS, type CallHome, callHomeOf } from "../shared/callHome";
import { type DoorPicture, doorPicture, type DoorRoom, doorRooms } from "../shared/doors";
import { type CallRoomOption, HOME_BACKGROUND } from "../shared/call";
import type { TogetherKind } from "../shared/chat";
import { type AppConfig, partChoiceFor } from "../shared/config";
import type { Doing } from "../shared/doings";
import {
    type ClipName,
    CORNER_MAX,
    CORNER_MIN,
    CORNER_SIZE,
    type CornerBounds,
    fileStem,
    findClips,
    type HomeSettings,
    type HerWhere,
    MUSIC_FILE,
    pickAudio,
    normalizeHome,
    normalizeLayout,
    ROOM_FILE,
    type RoomEntry,
    type RoomLayout,
    roomName,
    STUDY_FILE
} from "../shared/home";
import {
    activityInfo,
    isRailActivity,
    isRoomActivity,
    normalizeStudyPrefs,
    noteVisitActivity,
    parseStudy,
    ROOM_ACTIVITY_NAMES,
    type RoomActivity,
    type RoomKind,
    pauseVisit,
    resumeVisit,
    startVisit,
    ROOM_KINDS,
    type StudyPrefs,
    type StudyScene,
    type StudyVisit,
    VISIT_AWAY_MS,
    VISIT_MIN_MS,
    visitActiveMs,
    visitEndText,
    visitStartText
} from "../shared/study";
import { forecastUrl, geocodeUrl, isRain, parseForecast, parseGeocode, phaseAt, placeForZone, type SkyPlace, type Weather } from "../shared/sky";
import {
    AWAY_REPICK_MS,
    declineZone,
    type DeclineZone,
    goingText,
    hourOf,
    INVITE_ACTIVITIES,
    inviteChance,
    type InviteOption,
    inviteOptions,
    type InviteSituation,
    inviteText,
    isWhy,
    MIN_STAY,
    type MoodTone,
    nextPlace,
    type PlaceKind,
    type PlaceNow,
    type PlaceRoom,
    type PlaceScore,
    type PlaceVia,
    pickPlace,
    placeLabel,
    startFor,
    sunsetMinutes,
    type Why
} from "../shared/whereabouts";
import { followLabel, NO_WEAR, normalizeRoomWear, resolveWear, type RoomWear, type WearState, wearWithModel, wearWithParts } from "../shared/roomWear";
import {
    EVENING_BOTTOM,
    EVENING_TOP,
    eveningSeen,
    eveningText,
    newSunsetWatch,
    SUNSET_MIN_MS,
    type SunsetEvent,
    sunsetPresence,
    sunsetSky,
    type SunsetWatch,
    watchedText
} from "../shared/sunset";

export interface HomeHost {
    getConfig: () => AppConfig;
    saveConfig: () => void;
    /** The desktop pet steps aside quietly (she is at home now) */
    hidePet: () => void;
    /** She is back on the desktop */
    showPet: () => void;
    /** Where the pet window is, so the home opens on that screen */
    petBounds: () => Electron.Rectangle | null;
    /** The wardrobe (shared with the pet's menu) */
    wardrobeMenu: () => MenuItemConstructorOptions[];
    /** A model is one of hers: in the wardrobe's 「鸣潮 → 弗洛洛」 (what she may wear at home) */
    isHers: (path: string) => boolean;
    preload: string;
    loadPage: (win: BrowserWindow, page: string, hash: string) => void;
    /** A line in the chat log for her memory (a visit to the study is time you two spent together) */
    logEvent?: (text: string, together?: TogetherKind, ended?: boolean) => void;
    /** What she did in her room (wrote her score, combed her hair …): into her little book (shared/doings.ts) */
    noteDoing?: (d: Omit<Doing, "t">) => void;
    /** Focus time is running: studying together, she stays at her desk in the study while you are away */
    focusing?: () => boolean;
    /** Her usual walk on the desktop (the idle folder's 走路), if there is one: she walks the same way in the study */
    walkFile?: () => string | null;
    /** When the sunsets you watched together from her terrace went down (ms, oldest first), from her chat log */
    sunsets?: () => number[];
    /** The mood she set herself in the chat (her room choice leans with it) */
    mood?: () => { tone: MoodTone; strength: number } | null;
}

/** How she came into the room the page starts in (shared/whereabouts.ts) */
export interface Arrival {
    /**
     * self: she went there by herself (you followed her); invite: you asked her and she went; open: you came home
     * and she was there; back: back from another desktop after a while, and she is somewhere else by now
     */
    via: "self" | "invite" | "open" | "back";
    why: Why | null;
    /** What she starts with there (the page checks the room has it) */
    start: RoomActivity | null;
    /** The room she came from (in words), or null */
    from: string | null;
}

/** One of her other rooms: where she might go, for the chat (「去=…」 and what she does there, for 「做=…」) */
export interface Elsewhere {
    path: string;
    /** What she calls it: its kind (卧室), or its own name when two rooms are of a kind or it is a room she walks around in */
    label: string;
    kind: PlaceKind;
    canDo: string[];
}

/** She moves on by herself: where to, why, and what she starts with there */
export interface MoveTo {
    path: string;
    label: string;
    kind: PlaceKind;
    why: Why;
    start: RoomActivity | null;
}

/** You invited her (from the 「邀请她去…」 menu): what you say, and where to */
export interface Invite {
    text: string;
    path: string;
    label: string;
    kind: PlaceKind;
    /** What to do there (its name in that room, for 「做=…」), or nothing in particular */
    start: RoomActivity | null;
    startLabel: string | null;
    /** Something to do right here, in the room she is in */
    here: boolean;
}

/** What the home window gets when it starts */
export interface HomeState {
    config: AppConfig;
    room: RoomEntry | null;
    layout: RoomLayout | null;
    /** Her motion files, by clip */
    clips: Partial<Record<ClipName, string>>;
    /** Piano pieces she may play */
    music: string[];
    platform: NodeJS.Platform;
    /** The room came with a suggested layout (and the one in use is not it) */
    suggested: boolean;
    /** What she wears in this room */
    wear: WearState;
    /** You just carried her in through its door from the desktop (she says so instead of greeting you) */
    carried: boolean;
    /** How she came to be here (she picks her room herself; null: as before) */
    arrival: Arrival | null;
    /** Her other rooms (empty when she does not pick her room herself) */
    elsewhere: Elsewhere[];
    /** She picks her room herself (the rooms button invites her instead of switching rooms) */
    herPlace: boolean;
}

/** What the study window (a room rendered ahead of time in Blender) gets when it starts */
export interface StudyState {
    config: AppConfig;
    room: RoomEntry;
    /** The folder the .study.json is in (its pictures are relative to it) */
    dir: string;
    scene: StudyScene | null;
    /** Why the scene cannot be used, in words */
    error: string | null;
    warnings: string[];
    prefs: StudyPrefs;
    platform: NodeJS.Platform;
    /** This is the corner window (her at her desk while you study on another desktop), not the study itself */
    mini: boolean;
    /** Music to play quietly in the study (your study music folder) */
    music: string[];
    /** Your own sounds for the study (your study sound folder) */
    mine: string[];
    /** Where the music and your own sounds come from: the folder you picked, or else the one the room brings */
    musicFolder: string | null;
    mineFolder: string | null;
    /** Which of them are the room's (you have not picked one of your own) */
    fromRoom: { music: boolean; mine: boolean };
    /** Her songbook (songs in her voice, made on this computer): what she may sing in the shower */
    songs: string[];
    /** Her motion files (the home's motion folder): her walk when she gets up in the study */
    clips: Partial<Record<ClipName, string>>;
    /** What she wears in this room */
    wear: WearState;
    /** You just carried her in through its door from the desktop (she says so instead of greeting you) */
    carried: boolean;
    /** How she came to be here (she picks her room herself; null: as before) */
    arrival: Arrival | null;
    /** Her other rooms (empty when she does not pick her room herself) */
    elsewhere: Elsewhere[];
    /** She picks her room herself (the rooms button invites her instead of switching rooms) */
    herPlace: boolean;
}

export type HomePick = "room" | "furniture" | "motion-folder" | "music-folder" | "study-music-folder" | "study-sound-folder" | "song-folder" | "vmd";

export interface HomeFeature {
    /** 回家: open the home (asks for a room first when there is none) */
    open: () => Promise<void>;
    /** Her rooms as doors, for carrying her home from the desktop (shared/doors.ts) */
    doors: () => DoorRoom[];
    /**
     * You carried her to the door of this room and let go: the home opens there (or, open already, you go back to it
     * and to that room). false: the room can't be opened (she stays on the desktop).
     */
    enterByDoor: (room: string) => Promise<boolean>;
    /** 出门: she walks out of the door, then the home closes */
    leave: () => void;
    isOpen: () => boolean;
    /** You are looking at the home (its desktop is the one on screen) */
    isPresent: () => boolean;
    /** Switch to the home's desktop */
    focus: () => void;
    window: () => BrowserWindow | null;
    /** Folders the home may load files from (rooms, furniture, motions, music) */
    roots: () => string[];
    /** She changed clothes: load the new model in the home */
    reloadModel: () => void;
    /** Items for the pet's and the menu bar icon's menus */
    menuItems: () => MenuItemConstructorOptions[];
    /** Quitting: write the visit to the study down now, before her memory is folded */
    flushVisit: () => void;
    /** She is in her home, not on the desktop: you are there, she stays home while you are away, or she studies */
    keepsHer: () => boolean;
    /** You are with her on her terrace as the sun goes down (golden hour or the blue hour after it) */
    atSunset: () => boolean;
    /** Focus time started or ended: studying, she stays at her desk; once it is over she follows you out */
    focusChanged: () => void;
    /** The corner window, while it is open (you talk to her there while you study elsewhere) */
    miniWindow: () => BrowserWindow | null;
    /** Tests: pretend the desktop was swiped away / back */
    test: {
        away: () => void;
        back: () => void;
        state: () => Record<string, unknown>;
        layoutPath: (room: string) => string;
        mini: () => BrowserWindow | null;
        /** Where she would move on to now (null: she stays) */
        mayGo: () => MoveTo | null;
        /** Where she would be if you came home now */
        pick: () => { path: string; why: Why } | null;
        /** Pretend you were away this long (ms) */
        awayFor: (ms: number) => void;
        /** The menu item: invite her to a room (to do something there) */
        invite: (path: string, activity: RoomActivity | null) => void;
        /** Pretend the hour, the sunset, the rain … are these (null: as they really are) */
        placeAt: (over: Partial<PlaceNow> | null) => void;
    };
    dispose: () => void;
}

/** How long the home waits for her to see you off (her goodbye said, or her walk out of the door) before it closes anyway */
const LEAVE_TIMEOUT_MS = 15_000;
/** Carried in through a door: the room's page has this long to start (or the home to come back) and say so */
const CARRIED_FRESH_MS = 15_000;

/** Asks macOS whether a window is on the desktop (Space) being shown; prints 1 or 0 */
const ON_SCREEN_SCRIPT = `
function run(argv) {
    ObjC.import("CoreGraphics");
    var id = parseInt(argv[0], 10);
    var list = ObjC.deepUnwrap(ObjC.castRefToObject($.CGWindowListCopyWindowInfo(1 | 16, 0))) || [];
    for (var i = 0; i < list.length; i++) if (list[i].kCGWindowNumber === id) return "1";
    return "0";
}
`;

export function layoutFile(room: string): string {
    const id = createHash("sha1").update(resolve(room)).digest("hex").slice(0, 16);
    return join(app.getPath("userData"), "rooms", `${id}.json`);
}

/** The layout that may come with a room: "<room>.home.json" in the room's folder */
export function suggestedFile(room: string): string {
    return join(dirname(room), `${fileStem(room)}.home.json`);
}

/** The room's suggested layout, its furniture paths made absolute (null when it has none) */
export function readSuggested(room: string): RoomLayout | null {
    let raw: unknown;
    try {
        raw = JSON.parse(readFileSync(suggestedFile(room), "utf8"));
    } catch {
        return null;
    }
    if (raw && typeof raw === "object" && Array.isArray((raw as { furniture?: unknown }).furniture)) {
        for (const f of (raw as { furniture: unknown[] }).furniture) {
            const item = f as { path?: unknown };
            if (item && typeof item.path === "string" && !isAbsolute(item.path)) item.path = resolve(dirname(room), item.path);
        }
    }
    return normalizeLayout(raw, room);
}

const marked = (l: RoomLayout): boolean => l.points.length > 0 || l.furniture.length > 0 || !!l.door;

export function readLayout(room: string): RoomLayout {
    let saved: RoomLayout | null = null;
    let savedGlowing = false;
    try {
        const raw: unknown = JSON.parse(readFileSync(layoutFile(room), "utf8"));
        saved = normalizeLayout(raw, room);
        savedGlowing = !!raw && typeof raw === "object" && "glowing" in raw;
    } catch {
        saved = null;
    }
    // nothing marked yet: start from the layout that came with the room (keeping a lighting already chosen)
    const suggested = readSuggested(room);
    if (!saved || !marked(saved)) {
        if (suggested && marked(suggested)) return saved ? { ...suggested, lighting: saved.lighting } : suggested;
    }
    if (!saved) return normalizeLayout(null, room);
    // what glows is part of the room, not of where things are: a layout saved before glowing surfaces could be
    // marked takes them from the room's own layout
    if (!savedGlowing && suggested) saved.glowing = [...suggested.glowing];
    return saved;
}

/** Your settings for a study scene (which camera, her light): userData/rooms/<id>-书房.json */
export function studyPrefsFile(room: string): string {
    return layoutFile(room).replace(/\.json$/, "-书房.json");
}

export function readStudyPrefs(room: string): StudyPrefs {
    try {
        return normalizeStudyPrefs(JSON.parse(readFileSync(studyPrefsFile(room), "utf8")));
    } catch {
        return normalizeStudyPrefs(null);
    }
}

export function readStudy(room: string): { scene: StudyScene | null; error: string | null; warnings: string[] } {
    let raw: unknown;
    try {
        raw = JSON.parse(readFileSync(room, "utf8"));
    } catch (err) {
        return { scene: null, error: `书房文件读不了：${(err as Error).message}`, warnings: [] };
    }
    const parsed = parseStudy(raw);
    if ("error" in parsed) return { scene: null, error: parsed.error, warnings: [] };
    return { scene: parsed.scene, error: null, warnings: parsed.warnings };
}

const isStudy = (room: RoomEntry | null): boolean => !!room && STUDY_FILE.test(room.path);

/**
 * A room's own choice of what she wears there. Before rooms had theirs in config.json (home.wear), a study kept
 * its model in its own settings file (StudyPrefs.model): still read when the room has nothing in home.wear.
 */
export function ownWearOf(h: HomeSettings, room: RoomEntry): RoomWear {
    return h.wear[room.path] ?? (isStudy(room) ? { model: readStudyPrefs(room.path).model, hidden: {} } : NO_WEAR);
}

/** What she wears in a room (null: none, as the pet) */
export function wearIn(config: AppConfig, room: RoomEntry | null, isHers: (path: string) => boolean): WearState {
    return resolveWear({
        own: room ? ownWearOf(config.home, room) : NO_WEAR,
        models: config.models,
        hers: isHers,
        current: config.currentModel,
        partsOf: (p) => partChoiceFor(config, p)
    });
}

/** A room's id as a call's background: "room:" and 8 hex digits of its file's path */
const callRoomId = (path: string): string => `room:${createHash("sha1").update(path).digest("hex").slice(0, 8)}`;

/**
 * Her rooms a video call can show behind her: her study, bedroom and roof terrace, rendered (not the washroom, not
 * a room she walks around in), the one she is in first; named by their kind, or by their own name when two are of a
 * kind. Each read now, through the camera you last used there.
 */
function callRooms(h: HomeSettings, wear?: (room: RoomEntry) => WearState): CallHome[] {
    const current = h.rooms.find((r) => r.path === h.currentRoom) ?? null;
    const found: { room: RoomEntry; scene: StudyScene }[] = [];
    for (const room of [...(current ? [current] : []), ...h.rooms.filter((r) => r !== current)]) {
        if (!isStudy(room)) continue;
        const { scene } = readStudy(room.path);
        if (scene && CALL_ROOM_KINDS.includes(scene.kind)) found.push({ room, scene });
    }
    const out: CallHome[] = [];
    for (const { room, scene } of found) {
        const twin = found.filter((f) => f.scene.kind === scene.kind).length > 1;
        const prefs = readStudyPrefs(room.path);
        const home = callHomeOf(scene, dirname(room.path), prefs.view, prefs.place, callRoomId(room.path), twin ? room.name : ROOM_KINDS[scene.kind].label);
        if (!home) continue;
        // she wears what she wears in that room
        const w = wear?.(room);
        out.push(w ? { ...home, wear: { model: w.model, parts: w.parts } } : home);
    }
    return out;
}

/** The rooms a call can show, for the phone's background button */
export const callRoomOptions = (h: HomeSettings): CallRoomOption[] => callRooms(h).map((r) => ({ id: r.id, label: r.label }));

/**
 * A call's room background: "home" = the room she is in (else the first she could call from), or one room by its
 * id; with what she wears in it, when `wear` says
 */
export function callHomeFor(h: HomeSettings, id: string, wear?: (room: RoomEntry) => WearState): CallHome | null {
    const rooms = callRooms(h, wear);
    return id === HOME_BACKGROUND ? (rooms[0] ?? null) : (rooms.find((r) => r.id === id) ?? null);
}

function writeLayout(layout: RoomLayout): void {
    const file = layoutFile(layout.room);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify(layout, null, 2), "utf8");
}

const listDir = (dir: string | null): string[] => {
    if (!dir) return [];
    try {
        return readdirSync(dir).filter((f) => !f.startsWith("."));
    } catch {
        return [];
    }
};

/** Audio files in a folder and the folders in it (a few levels down: a soundtrack keeps its mp3 and flac apart) */
export const listAudio = (dir: string | null, depth = 3): string[] => {
    if (!dir) return [];
    const out: string[] = [];
    let entries: Dirent[] = [];
    try {
        entries = readdirSync(dir, { withFileTypes: true });
    } catch {
        return out;
    }
    for (const e of entries) {
        if (e.name.startsWith(".")) continue;
        if (e.isDirectory() && depth > 0) out.push(...listAudio(join(dir, e.name), depth - 1));
        else if (MUSIC_FILE.test(e.name)) out.push(join(dir, e.name));
        if (out.length > 2000) break;
    }
    return out;
};

export function setupHome(host: HomeHost): HomeFeature {
    let win: BrowserWindow | null = null;
    let present = false;
    let leaving: NodeJS.Timeout | null = null;
    let spaceTimer: NodeJS.Timeout | null = null;
    /** Folders picked in this session (a file picked for the layout loads before the layout is saved) */
    const picked = new Set<string>();
    /** Folders a study brought for its music and sounds (its files may be read from them) */
    const roomFolders = new Set<string>();
    let layoutCache: RoomLayout | null = null;
    let quitting = false;
    /** When you last carried her in through a door: the room's page (or its coming back) says so, once */
    let carriedAt = 0;
    /** Carried to another room's door while you were on another desktop: switch to it when you are back */
    let switchOnReturn = false;
    const takeCarried = (): boolean => {
        const was = Date.now() - carriedAt < CARRIED_FRESH_MS;
        carriedAt = 0;
        return was;
    };
    app.on("before-quit", () => {
        quitting = true;
    });

    const config = (): AppConfig => host.getConfig();
    const home = (): HomeSettings => config().home;
    const currentRoom = (): RoomEntry | null => home().rooms.find((r) => r.path === home().currentRoom) ?? home().rooms[0] ?? null;

    // ---------- where she is: she picks the room herself (shared/whereabouts.ts) ----------
    // The room the home shows is the room she is in. Coming home after a while she is wherever she wants to be now;
    // at the end of something she is doing she may move on (the page asks), and you follow her; carried through a
    // door she is in that room; you invite her somewhere and she decides.

    /** Tests and recordings (their own userData) keep her where they put her, unless they ask for this */
    const placeOn = (): boolean => home().herChooses && (!process.env["PHROLOVA_USER_DATA"] || process.env["PHROLOVA_HER_PLACE"] === "1");
    const kinds = new Map<string, { mtime: number; kind: PlaceKind | null }>();
    /** A room's kind: a rendered room's from its file (null: it can't be read), else a room she walks around in */
    function kindOf(room: RoomEntry): PlaceKind | null {
        if (!isStudy(room)) return "walk";
        let mtime = 0;
        try {
            mtime = statSync(room.path).mtimeMs;
        } catch {
            return null;
        }
        const had = kinds.get(room.path);
        if (had && had.mtime === mtime) return had.kind;
        const kind = readStudy(room.path).scene?.kind ?? null;
        kinds.set(room.path, { mtime, kind });
        return kind;
    }
    /** Her rooms as places she may be: the ones still there, and whether she goes to each by herself */
    function placeRooms(): PlaceRoom[] {
        const out: PlaceRoom[] = [];
        for (const r of home().rooms) {
            if (!existsSync(r.path)) continue;
            const kind = kindOf(r);
            if (kind) out.push({ path: r.path, name: r.name, kind, visits: home().visits[r.path] ?? kind !== "walk" });
        }
        return out;
    }
    /** What she calls a room: its kind, or its own name (two of a kind, or a room she walks around in) */
    function labelOf(room: Pick<PlaceRoom, "path" | "name" | "kind">): string {
        if (room.kind === "walk") return room.name;
        const twins = home().rooms.filter((r) => r.path !== room.path && isStudy(r) && kindOf(r) === room.kind);
        return twins.length ? room.name : placeLabel(room);
    }
    const labelOfEntry = (room: RoomEntry): string => {
        const kind = kindOf(room);
        return kind ? labelOf({ ...room, kind }) : room.name;
    };
    /** The sky where you are: the place her terrace follows (its settings), else your time zone's */
    function skyPlaceNow(): SkyPlace {
        const deck = home().rooms.find((r) => isStudy(r) && existsSync(r.path) && kindOf(r) === "deck");
        const set = deck ? readStudyPrefs(deck.path).place : null;
        return set ?? placeForZone(Intl.DateTimeFormat().resolvedOptions().timeZone, -new Date().getTimezoneOffset());
    }
    /** The weather her terrace last asked for (only when you let it ask) */
    let lastWeather: Weather | null = null;
    const moodTone = (): MoodTone | null => {
        const m = host.mood?.() ?? null;
        return m && m.strength >= 2 ? m.tone : null;
    };
    /** Tests: the hour, the sunset … as they say (so her pick does not go by the real clock) */
    let placeOver: Partial<PlaceNow> | null = null;
    function placeNow(now = Date.now()): PlaceNow {
        const w = home().where;
        const leftAgo: Record<string, number> = {};
        for (const [p, t] of Object.entries(w.left)) leftAgo[p] = (now - t) / 60_000;
        return {
            hour: hourOf(new Date(now)),
            toSunset: sunsetMinutes(now, skyPlaceNow()),
            rain: !!lastWeather && now - lastWeather.at < 3 * 3600_000 && isRain(lastWeather.code),
            tone: moodTone(),
            showerAgo: w.showerAt ? (now - w.showerAt) / 60_000 : null,
            leftAgo,
            focusing: !!host.focusing?.(),
            ...placeOver
        };
    }
    /** Where she wants to be now; the same for a few minutes (the door that glows is where you then find her) */
    let wants: { at: number; pick: PlaceScore } | null = null;
    function pickNow(): PlaceScore | null {
        if (!placeOn()) return null;
        const now = Date.now();
        if (wants && now - wants.at < 5 * 60_000 && home().rooms.some((r) => r.path === wants!.pick.room.path)) return wants.pick;
        const pick = pickPlace(placeRooms(), placeNow(now));
        wants = pick ? { at: now, pick } : null;
        return pick;
    }
    /** She is in this room now, and how she got there (`ago`: since a while already) */
    function settle(path: string, via: PlaceVia, ago = 0): void {
        const h = home();
        const now = Date.now();
        const from = h.currentRoom;
        const left = { ...h.where.left };
        if (from && from !== path) left[from] = now;
        // only the rooms she has; a day old is long enough
        for (const [p, t] of Object.entries(left)) if (now - t > 86_400_000 || !h.rooms.some((r) => r.path === p)) delete left[p];
        h.currentRoom = path;
        h.where = { ...h.where, left, since: now - ago, via } satisfies HerWhere;
        wants = null;
        host.saveConfig();
    }
    /** What each room can't have her do, and why (its page says, once it is up) */
    const cannotOf = new Map<string, Partial<Record<RoomActivity, string>>>();
    /** What she starts with in a room she goes to (for why she goes), if the room can have her do it */
    function startThere(room: PlaceRoom, why: Why): RoomActivity | null {
        const a = startFor(room.kind, why);
        return a && !cannotIn(room)[a] ? a : null;
    }
    /** How she came into the room the page starts in next (read once, by the page) */
    let arrival: Arrival | null = null;
    const takeArrival = (): Arrival | null => {
        const a = arrival;
        arrival = null;
        return a;
    };
    /** When the home was closed / you went to another desktop (ms; 0: not this session) */
    let closedAt = 0;
    let awayAt = 0;
    /**
     * You come home (or back after a while): she is in the room she wants to be in now, there for a while already,
     * starting with what she would be doing. Returns whether that is another room than the one she was in
     */
    function comeHome(via: "open" | "back"): boolean {
        const go = pickNow();
        if (!go) return false;
        const moved = go.room.path !== currentRoom()?.path;
        if (moved) settle(go.room.path, "start", MIN_STAY.normal * 60_000);
        arrival = { via, why: go.why, start: startThere(go.room, go.why), from: null };
        return moved;
    }
    /** Her other rooms, for the chat (empty when she doesn't pick her room herself) */
    function elsewhere(): Elsewhere[] {
        if (!placeOn()) return [];
        const here = currentRoom()?.path ?? null;
        return placeRooms()
            .filter((r) => r.path !== here)
            .map((r) => {
                const no = cannotIn(r);
                return {
                    path: r.path,
                    label: labelOf(r),
                    kind: r.kind,
                    canDo: r.kind === "walk" ? [] : [...new Set(INVITE_ACTIVITIES[r.kind].filter((a) => !no[a]).map((a) => activityInfo(a, r.kind as RoomKind).label))]
                };
            });
    }
    /**
     * What a room can't have her do: what its page said, and (known before it is ever opened) her violin without
     * her violin motions
     */
    function cannotIn(room: PlaceRoom): Partial<Record<RoomActivity, string>> {
        const out: Partial<Record<RoomActivity, string>> = {};
        if (room.kind === "study" && !findClips(listDir(home().motionFolder)).violin) out.violin = "还没选她的动作文件夹";
        return { ...out, ...cannotOf.get(room.path) };
    }
    /** At the end of something she did: does she move on now? */
    function mayGo(): MoveTo | null {
        const h = home();
        if (!placeOn() || !win || win.isDestroyed() || !present || stayedToStudy || leaving) return null;
        const rooms = placeRooms();
        const here = rooms.find((r) => r.path === currentRoom()?.path);
        if (!here || rooms.length < 2) return null;
        const now = Date.now();
        const go = nextPlace(rooms, here, placeNow(now), { minutes: (now - (h.where.since || 0)) / 60_000, via: h.where.via }, h.herMoves);
        return go ? { path: go.room.path, label: labelOf(go.room), kind: go.room.kind, why: go.why, start: startThere(go.room, go.why) } : null;
    }
    /** She goes to another room (by herself, or because you asked her): you follow her, the page starts there */
    function moveTo(path: string, via: "self" | "invite", why: Why | null, start: RoomActivity | null): boolean {
        const room = home().rooms.find((r) => r.path === path);
        const from = currentRoom();
        if (!room || !existsSync(room.path) || room.path === from?.path || !win || win.isDestroyed()) return false;
        const fromLabel = from ? labelOfEntry(from) : null;
        const to = labelOfEntry(room);
        settle(room.path, via);
        host.noteDoing?.({ text: via === "self" ? goingText(why ?? "free", fromLabel, to) : `答应了对方，${fromLabel ? `从${fromLabel}` : ""}去了${to}` });
        arrival = { via, why, start, from: fromLabel };
        reloadPage();
        return true;
    }
    /** The 「邀请她去…」 menu: you ask her (in the chat, as if you said it; the page sends it) */
    function invite(room: PlaceRoom, o: InviteOption | null, here: boolean): void {
        if (!win || win.isDestroyed()) return;
        const label = labelOf(room);
        const text = inviteText(here ? null : label, o?.words ?? null);
        const msg: Invite = { text, path: room.path, label, kind: room.kind, start: o?.activity ?? null, startLabel: o?.label ?? null, here };
        win.webContents.send("home:invite", msg);
    }

    // ---------- what she wears in each room ----------

    const wearOf = (room: RoomEntry | null): WearState => wearIn(config(), room, host.isHers);

    /**
     * A study's model from before rooms had theirs in config.json moves there the first time the room is opened
     * (and leaves the study's settings file, so a later save of the study's settings cannot bring it back)
     */
    function moveOldWear(room: RoomEntry): void {
        if (!isStudy(room) || home().wear[room.path]) return;
        const prefs = readStudyPrefs(room.path);
        if (!prefs.model) return;
        home().wear[room.path] = { model: prefs.model, hidden: {} };
        host.saveConfig();
        try {
            writeFileSync(studyPrefsFile(room.path), JSON.stringify({ ...prefs, model: null }, null, 2), "utf8");
        } catch (err) {
            console.warn("[家] 书房设置写不了：", String(err));
        }
    }

    /** Keeps a room's choice; returns whether the model she wears there changed (the room page loads her again) */
    function setWear(room: RoomEntry, next: RoomWear): boolean {
        const before = wearOf(room).model;
        moveOldWear(room);
        const w = normalizeRoomWear(next);
        if (w.model || Object.keys(w.hidden).length) home().wear[room.path] = w;
        else delete home().wear[room.path];
        host.saveConfig();
        return wearOf(room).model !== before;
    }

    /** A choice from the room's wardrobe menu: the room page darkens and has her change when it is another model */
    function chooseWear(room: RoomEntry, model: string | null): void {
        const changed = setWear(room, wearWithModel(wearOf(room).own, model));
        if (win && !win.isDestroyed()) win.webContents.send("home:wear-changed", changed);
    }

    /** The room's 衣柜 button: what she wears in this room (only her models), and the pet's wardrobe below it */
    function roomWardrobeMenu(room: RoomEntry): MenuItemConstructorOptions[] {
        const w = wearOf(room);
        const following = !w.own.model;
        const petLabel = followLabel(w);
        const items: MenuItemConstructorOptions[] = [
            { label: `她在「${room.name}」穿`, enabled: false },
            { label: petLabel, type: "checkbox", checked: following, click: () => chooseWear(room, null) },
            { type: "separator" }
        ];
        if (!w.choices.length) items.push({ label: "（衣柜里还没有「鸣潮 → 弗洛洛」的模型）", enabled: false });
        for (const c of w.choices) {
            const missing = !existsSync(c.path);
            items.push({
                label: missing ? `${c.name}（找不到文件）` : c.name,
                type: "checkbox",
                checked: w.own.model === c.path,
                enabled: !missing,
                click: () => chooseWear(room, c.path)
            });
        }
        items.push(
            { type: "separator" },
            { label: "在这里摘掉哪些配件…", enabled: !!w.model, click: () => win?.webContents.send("home:wear-parts") },
            { type: "separator" },
            { label: "桌宠穿的（没设的房间也跟着）", submenu: host.wardrobeMenu() }
        );
        return items;
    }

    function state(): HomeState {
        const room = currentRoom();
        const layout = room ? readLayout(room.path) : null;
        layoutCache = layout;
        const folder = home().motionFolder;
        const clips: Partial<Record<ClipName, string>> = {};
        for (const [name, file] of Object.entries(findClips(listDir(folder)))) clips[name as ClipName] = join(folder!, file);
        const music = listDir(home().musicFolder)
            .filter((f) => MUSIC_FILE.test(f))
            .map((f) => join(home().musicFolder!, f));
        const suggested = room ? readSuggested(room.path) : null;
        const same = !!suggested && !!layout && JSON.stringify({ ...suggested, lighting: null }) === JSON.stringify({ ...layout, lighting: null });
        return {
            config: config(),
            room,
            layout,
            clips,
            music,
            platform: process.platform,
            suggested: !!suggested && marked(suggested) && !same,
            wear: wearOf(room),
            carried: takeCarried(),
            arrival: takeArrival(),
            elsewhere: elsewhere(),
            herPlace: placeOn()
        };
    }

    function studyState(isMini: boolean): StudyState | null {
        const room = currentRoom();
        if (!room || !isStudy(room)) return null;
        moveOldWear(room);
        const study = readStudy(room.path);
        // the folders the room brings, for as long as you have not picked your own
        const ofRoom = (p: string | null | undefined): string | null => {
            if (!p) return null;
            const dir = resolve(dirname(room.path), p.replace(/^~(?=$|[\\/])/, app.getPath("home")));
            roomFolders.add(dir);
            return dir;
        };
        const musicFolder = home().studyMusicFolder ?? ofRoom(study.scene?.sounds?.music);
        const mineFolder = home().studySoundFolder ?? ofRoom(study.scene?.sounds?.mine);
        const music = pickAudio(listAudio(musicFolder));
        const mine = pickAudio(listAudio(mineFolder));
        const fromRoom = { music: !home().studyMusicFolder && !!musicFolder, mine: !home().studySoundFolder && !!mineFolder };
        const songs = pickAudio(listAudio(home().songFolder));
        const motions = home().motionFolder;
        const clips: Partial<Record<ClipName, string>> = {};
        for (const [name, file] of Object.entries(findClips(listDir(motions)))) clips[name as ClipName] = join(motions!, file);
        // her walk: the one she walks with on the desktop (whichever file is in the idle folder's 走路), else the home's
        const walk = host.walkFile?.();
        if (walk) clips.walk = walk;
        return {
            config: config(),
            room,
            dir: dirname(room.path),
            ...study,
            prefs: readStudyPrefs(room.path),
            platform: process.platform,
            mini: isMini,
            music,
            mine,
            musicFolder,
            mineFolder,
            fromRoom,
            songs,
            clips,
            wear: wearOf(room),
            carried: !isMini && takeCarried(),
            arrival: isMini ? null : takeArrival(),
            elsewhere: isMini ? [] : elsewhere(),
            herPlace: !isMini && placeOn()
        };
    }

    /** The page for the current room: a study, or a room she walks around in */
    const pageFor = (): string => (isStudy(currentRoom()) ? "study.html" : "home.html");
    function reloadPage(): void {
        if (win && !win.isDestroyed()) host.loadPage(win, pageFor(), "");
        syncVisit();
    }

    // ---------- a visit to the study, for her memory ----------

    let visit: StudyVisit | null = null;
    let visitStartTimer: NodeJS.Timeout | null = null;
    let visitAwayTimer: NodeJS.Timeout | null = null;
    let visitsOver = false;
    /** You left the study (another desktop) while studying: she stayed at her desk, and the time still counts */
    let stayedToStudy = false;
    /**
     * You left one of her rendered rooms (another desktop) when not studying: she stays in it and you see her in the
     * corner window (「平时划走也用角落小窗」), instead of her coming along as the desktop pet
     */
    let cornerAway = false;
    // tests shorten the wait before a visit counts
    const visitMinMs = Number(process.env["PHROLOVA_STUDY_VISIT_MS"]) || VISIT_MIN_MS;
    /** This visit's evening (on her terrace only): the sun going down while you are there */
    let sunset: SunsetWatch | null = null;
    // tests shorten the stay round the sunset that counts
    const sunsetMinMs = Number(process.env["PHROLOVA_SUNSET_MIN_MS"]) || SUNSET_MIN_MS;

    function clearVisitTimers(): void {
        if (visitStartTimer) clearTimeout(visitStartTimer);
        if (visitAwayTimer) clearTimeout(visitAwayTimer);
        visitStartTimer = visitAwayTimer = null;
    }

    /** Writes the visit's beginning down once it has lasted a minute (a peek in is not a visit) */
    function armVisitStart(): void {
        if (visitStartTimer) clearTimeout(visitStartTimer);
        visitStartTimer = null;
        const v = visit;
        if (!v || v.logged || v.since === null) return;
        visitStartTimer = setTimeout(
            () => {
                visitStartTimer = null;
                if (visit !== v || v.logged || v.since === null) return;
                v.logged = true;
                host.logEvent?.(visitStartText(v), "study");
            },
            Math.max(0, visitMinMs - visitActiveMs(v, Date.now()))
        );
    }

    function endVisit(): void {
        clearVisitTimers();
        const v = visit;
        const w = sunset;
        visit = null;
        sunset = null;
        if (!v) return;
        const now = Date.now();
        if (!v.logged && visitActiveMs(v, now) < visitMinMs) return;
        const evening = w ? eveningText(eveningSeen(w, now, sunsetMinMs)) : "";
        host.logEvent?.(visitEndText(v, now) + evening, "study", true);
    }

    // ---------- the sun going down from her terrace, for her memory ----------
    // The page reports the sky it shows (the real sun where you are); here it is matched with you looking at it.

    function onSunset(events: SunsetEvent[]): void {
        for (const e of events) {
            if (e.kind === "set") {
                // the moment it goes into the sea: she says a word (not in the rain: there was no sun to see)
                if (e.rain || !win || win.isDestroyed()) continue;
                const zone = !e.counted ? "plain" : (host.sunsets?.() ?? []).length ? "again" : "first";
                win.webContents.send("home:sunset", { zone });
            } else {
                const a = visit?.current?.activity;
                const where = a && isRailActivity(a) ? "栏杆边" : "长椅上";
                host.logEvent?.(watchedText(e, where, host.sunsets?.() ?? [], Date.now()), "sunset");
            }
        }
    }

    /** Starts, pauses, resumes or ends the visit to match the window: open on a study, and you looking at it */
    function syncVisit(): void {
        const room = currentRoom();
        const want = !visitsOver && win && !win.isDestroyed() && room && isStudy(room) ? room : null;
        if (visit && visit.path !== want?.path) endVisit();
        if (!want) return;
        const now = Date.now();
        // studying together counts even from another desktop: she is at her desk, you at your work
        const together = present || stayedToStudy;
        if (!visit) {
            if (!together) return;
            visit = startVisit(want.path, want.name, now, readStudy(want.path).scene?.kind ?? "study");
            sunset = visit.kind === "deck" ? newSunsetWatch(now, false) : null;
        }
        // the sun going down counts only while the terrace is in front of you (not studying on another desktop)
        if (sunset) onSunset(sunsetPresence(sunset, now, present, sunsetMinMs));
        if (together) {
            if (visitAwayTimer) clearTimeout(visitAwayTimer);
            visitAwayTimer = null;
            resumeVisit(visit, now);
            armVisitStart();
        } else if (visit.since !== null) {
            pauseVisit(visit, now);
            if (visitStartTimer) clearTimeout(visitStartTimer);
            visitStartTimer = null;
            visitAwayTimer = setTimeout(endVisit, VISIT_AWAY_MS);
        }
    }

    function roots(): string[] {
        const dirs = new Set<string>([...picked, ...roomFolders]);
        for (const r of home().rooms) dirs.add(dirname(r.path));
        if (home().motionFolder) dirs.add(home().motionFolder!);
        if (home().musicFolder) dirs.add(home().musicFolder!);
        if (home().studyMusicFolder) dirs.add(home().studyMusicFolder!);
        if (home().studySoundFolder) dirs.add(home().studySoundFolder!);
        if (home().songFolder) dirs.add(home().songFolder!);
        for (const f of layoutCache?.furniture ?? []) dirs.add(dirname(f.path));
        for (const p of layoutCache?.points ?? []) if (p.motion) dirs.add(dirname(p.motion));
        return [...dirs].map((d) => resolve(d));
    }

    // ---------- the window ----------

    function displayForHome(): Electron.Display {
        const b = host.petBounds();
        return b ? screen.getDisplayMatching(b) : screen.getPrimaryDisplay();
    }

    async function open(fromDoor = false): Promise<void> {
        if (win && !win.isDestroyed()) {
            focus();
            return;
        }
        if (!currentRoom()) {
            const room = await pickRoom(null);
            if (!room) return;
        }
        // home after a while: she is wherever she wants to be now (carried in through a door: in that room)
        if (!fromDoor && placeOn() && Date.now() - closedAt >= AWAY_REPICK_MS) comeHome("open");
        const { bounds } = displayForHome();
        present = true;
        host.hidePet();
        const w = new BrowserWindow({
            ...bounds,
            show: false,
            title: "弗洛洛的家",
            backgroundColor: "#0c0b10",
            fullscreenable: true,
            autoHideMenuBar: true,
            webPreferences: {
                preload: host.preload,
                contextIsolation: true,
                nodeIntegration: false,
                sandbox: false
            }
        });
        win = w;
        syncVisit();
        w.once("ready-to-show", () => {
            w.show();
            // macOS: native full screen = a desktop of its own (swipe between it and the others)
            w.setFullScreen(true);
        });
        w.on("closed", () => {
            if (win === w) win = null;
            closedAt = Date.now();
            arrival = null;
            present = false;
            stayedToStudy = false;
            cornerAway = false;
            switchOnReturn = false;
            closeMini();
            if (leaving) clearTimeout(leaving);
            leaving = null;
            syncVisit();
            if (!quitting) host.showPet();
        });
        // closed without walking out (the window's own close button): let her walk out first
        w.on("close", (e) => {
            if (leaving || quitting) return;
            e.preventDefault();
            leave();
        });
        if (process.env["PHROLOVA_DEBUG"]) w.webContents.on("console-message", (e) => console.log(`[home:${e.level}] ${e.message}`));
        host.loadPage(w, pageFor(), "");
    }

    /** A rendered room's glimpse through its door, in the lighting of now */
    function pictureOf(room: RoomEntry): DoorPicture | null {
        if (!isStudy(room)) return null;
        const { scene } = readStudy(room.path);
        if (!scene) return null;
        const prefs = readStudyPrefs(room.path);
        const now = new Date();
        const outdoors = scene.variants.some((v) => !!v.phase);
        const place = prefs.place ?? placeForZone(Intl.DateTimeFormat().resolvedOptions().timeZone, -now.getTimezoneOffset());
        return doorPicture(scene, dirname(room.path), prefs.view, now.getHours(), outdoors ? { phase: phaseAt(now.getTime(), place).phase, rain: false } : null);
    }

    function doors(): DoorRoom[] {
        // the door of the room she is in glows: where she would be by now, when you have been away a while
        const open = !!win && !win.isDestroyed();
        // (not while you have her in the corner window: she stays where you see her)
        const awhile = Date.now() - (open ? awayAt : closedAt) >= AWAY_REPICK_MS && !(open && (stayedToStudy || cornerAway));
        const hers = placeOn() && awhile && !switchOnReturn ? pickNow()?.room.path : null;
        return doorRooms(home().rooms, hers ?? currentRoom()?.path ?? null, existsSync, pictureOf);
    }

    async function enterByDoor(path: string): Promise<boolean> {
        if (!home().rooms.some((r) => r.path === path) || !existsSync(path)) return false;
        carriedAt = Date.now();
        if (win && !win.isDestroyed()) {
            if (currentRoom()?.path !== path) {
                settle(path, "carried");
                // away on another desktop (she followed you out): the room changes as you come back in, so its page
                // starts once, there, and says she was carried in; not a reload now and a "welcome back" after it
                if (present) reloadPage();
                else switchOnReturn = true;
            }
            focus();
            return true;
        }
        settle(path, "carried");
        await open(true);
        return !!win && !win.isDestroyed();
    }

    /** Ask her to walk out of the door; the window closes when she has (or after a while anyway) */
    function leave(): void {
        if (!win || win.isDestroyed()) return;
        if (leaving) return;
        leaving = setTimeout(close, LEAVE_TIMEOUT_MS);
        if (!present) {
            // not looking at it: no need to watch her walk out
            close();
            return;
        }
        win.webContents.send("home:leave");
    }

    function close(): void {
        closeMini();
        const w = win;
        if (!w || w.isDestroyed()) return;
        // destroy() skips the "close" event, so this never asks her to walk out again
        if (w.isFullScreen()) {
            // leave full screen first, so macOS removes the home's desktop cleanly
            w.once("leave-full-screen", () => setTimeout(() => !w.isDestroyed() && w.destroy(), 50));
            w.setFullScreen(false);
            setTimeout(() => !w.isDestroyed() && w.destroy(), 1500);
        } else {
            w.destroy();
        }
    }

    function focus(): void {
        if (!win || win.isDestroyed()) return;
        if (process.platform === "darwin") app.focus({ steal: true });
        win.show();
        win.focus();
    }

    // ---------- swiping to another desktop and back ----------

    /** Focus time in the study: she stays at her desk instead of following you out */
    const studying = (): boolean => isStudy(currentRoom()) && !!host.focusing?.();

    /** Not studying, away from one of her rendered rooms: she stays there, in the corner window (when that is on) */
    const cornerWhenAway = (): boolean => home().cornerAway && !miniDismissed && isStudy(currentRoom());

    /** The home window's page: you are away; she stays in her room (studying, or seen in the corner window) or not */
    function sendPause(): void {
        win?.webContents.send("home:pause", { staying: stayedToStudy || cornerAway, studying: stayedToStudy });
    }

    function away(): void {
        if (!win || !present) return;
        present = false;
        awayAt = Date.now();
        stayedToStudy = studying();
        cornerAway = !stayedToStudy && cornerWhenAway();
        if (stayedToStudy || cornerAway) openMini();
        // the corner window did not open: she comes along as before
        if (cornerAway && !mini) cornerAway = false;
        sendPause();
        syncVisit();
        if (!stayedToStudy && !cornerAway && home().followOut) host.showPet();
    }

    function focusChanged(): void {
        if (win && !win.isDestroyed() && !present && !leaving) {
            if (stayedToStudy && !studying()) {
                // the studying is over while you are away: she stays in her corner window, or follows you out
                stayedToStudy = false;
                cornerAway = cornerWhenAway() && !!mini;
                if (!cornerAway) closeMini();
                sendPause();
                if (!cornerAway && home().followOut) host.showPet();
            } else if (cornerAway && studying()) {
                // focus time started while you watch her in the corner window: now you study together
                cornerAway = false;
                stayedToStudy = true;
                sendPause();
            }
        }
        syncVisit();
    }

    function back(): void {
        if (!win || present) return;
        // you had her in the corner window all along (studying, or just away): she was not left alone
        const watched = stayedToStudy || cornerAway;
        present = true;
        stayedToStudy = false;
        cornerAway = false;
        miniDismissed = false;
        closeMini();
        host.hidePet();
        if (switchOnReturn) {
            // carried in through the door of another room while you were away: that room starts now
            switchOnReturn = false;
            reloadPage();
        } else if (!watched && placeOn() && Date.now() - awayAt >= AWAY_REPICK_MS && comeHome("back")) {
            // away a while: she is somewhere else by now
            reloadPage();
        } else {
            arrival = null;
            win.webContents.send("home:resume", { carried: takeCarried() });
        }
        syncVisit();
    }

    // ---------- the corner window ----------
    // While you study on another desktop she stays at her desk; the corner window shows her there, small, on every
    // desktop, over your work. It never takes the focus (on macOS a non-activating panel, like the pet: clicking it
    // does not switch you to the study's desktop). Made fresh each time and destroyed after: a panel taken off the
    // screen while a full-screen window comes and goes stays stuck on one desktop (see tuckPetAway in index.ts).

    let mini: BrowserWindow | null = null;
    /** You closed it: not again until you are back in the study */
    let miniDismissed = false;
    let miniSaveTimer: NodeJS.Timeout | null = null;

    function cornerBounds(): CornerBounds {
        const saved = home().studyCornerBounds;
        if (saved) {
            const d = screen.getDisplayMatching(saved).workArea;
            // still (mostly) on a screen: where you put it
            const overlap = Math.max(0, Math.min(saved.x + saved.width, d.x + d.width) - Math.max(saved.x, d.x)) * Math.max(0, Math.min(saved.y + saved.height, d.y + d.height) - Math.max(saved.y, d.y));
            if (overlap > saved.width * saved.height * 0.5) return saved;
        }
        // bottom right of the screen you are on
        const d = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
        const [width, height] = saved ? [saved.width, saved.height] : CORNER_SIZE;
        return { x: d.x + d.width - width - 24, y: d.y + d.height - height - 24, width, height };
    }

    function openMini(): void {
        if (mini || miniDismissed || !(stayedToStudy ? home().studyCorner : home().cornerAway) || !isStudy(currentRoom())) return;
        const b = cornerBounds();
        const w = new BrowserWindow({
            ...b,
            show: false,
            title: "弗洛洛（书房）",
            frame: false,
            transparent: true,
            backgroundColor: "#00000000",
            hasShadow: true,
            resizable: true,
            minWidth: CORNER_MIN[0],
            minHeight: CORNER_MIN[1],
            maxWidth: CORNER_MAX[0],
            maxHeight: CORNER_MAX[1],
            minimizable: false,
            maximizable: false,
            fullscreenable: false,
            skipTaskbar: true,
            alwaysOnTop: true,
            acceptFirstMouse: true,
            ...(process.platform === "darwin" ? { type: "panel" } : {}),
            webPreferences: {
                preload: host.preload,
                contextIsolation: true,
                nodeIntegration: false,
                sandbox: false,
                backgroundThrottling: false
            }
        });
        mini = w;
        w.setAspectRatio(CORNER_SIZE[0] / CORNER_SIZE[1]);
        w.setAlwaysOnTop(true, "floating");
        w.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
        w.once("ready-to-show", () => {
            if (!w.isDestroyed()) w.showInactive();
        });
        const remember = (): void => {
            if (miniSaveTimer) clearTimeout(miniSaveTimer);
            miniSaveTimer = setTimeout(() => {
                if (w.isDestroyed()) return;
                home().studyCornerBounds = w.getBounds();
                host.saveConfig();
            }, 500);
        };
        w.on("moved", remember);
        w.on("resized", remember);
        w.on("closed", () => {
            if (mini === w) mini = null;
        });
        if (process.env["PHROLOVA_DEBUG"]) w.webContents.on("console-message", (e) => console.log(`[mini:${e.level}] ${e.message}`));
        host.loadPage(w, "study.html", "mini");
    }

    function closeMini(): void {
        const w = mini;
        mini = null;
        if (w && !w.isDestroyed()) w.destroy();
    }

    function onScreenCheck(done: (onScreen: boolean | null) => void): void {
        const w = win;
        if (!w || w.isDestroyed()) return done(null);
        const id = Number(/^window:(\d+):/.exec(w.getMediaSourceId())?.[1]);
        if (process.platform !== "darwin" || !Number.isFinite(id)) return done(null);
        execFile("osascript", ["-l", "JavaScript", "-e", ON_SCREEN_SCRIPT, String(id)], { timeout: 3000 }, (err, stdout) => {
            done(err ? null : String(stdout).trim() === "1");
        });
    }

    function checkSpace(): void {
        onScreenCheck((onScreen) => {
            const w = win;
            if (!w || w.isDestroyed()) return;
            // without the window list (osascript failed) fall back to whether the home has the focus
            const here = onScreen ?? w.isFocused();
            if (here) back();
            else away();
        });
    }

    let spaceSubscription: number | null = null;
    if (process.platform === "darwin") {
        try {
            spaceSubscription = systemPreferences.subscribeWorkspaceNotification("NSWorkspaceActiveSpaceDidChangeNotification", () => {
                if (!win || win.isDestroyed() || leaving) return;
                // after the swipe animation has settled
                if (spaceTimer) clearTimeout(spaceTimer);
                spaceTimer = setTimeout(checkSpace, 450);
            });
        } catch (err) {
            console.warn("[家] 没能订阅桌面切换通知：", (err as Error).message);
        }
    }

    // ---------- rooms ----------

    async function pickRoom(parent: BrowserWindow | null): Promise<RoomEntry | null> {
        const opts: Electron.OpenDialogOptions = {
            title: "选择房间（PMX、GLB、glTF，或 Blender 导出的书房 .study.json）",
            properties: ["openFile"],
            filters: [{ name: "房间", extensions: ["pmx", "glb", "gltf", "json"] }]
        };
        const res = parent ? await dialog.showOpenDialog(parent, opts) : await dialog.showOpenDialog(opts);
        const path = res.filePaths[0];
        if (res.canceled || !path || !(ROOM_FILE.test(path) || STUDY_FILE.test(path))) return null;
        return addRoom(path);
    }

    function addRoom(path: string): RoomEntry {
        const h = home();
        let room = h.rooms.find((r) => r.path === path);
        if (!room) {
            room = { name: roomName(path), path };
            h.rooms.push(room);
        }
        settle(path, "you");
        return room;
    }

    function switchRoom(path: string): void {
        settle(path, "you");
        reloadPage();
    }

    function removeRoom(path: string): void {
        const h = home();
        h.rooms = h.rooms.filter((r) => r.path !== path);
        delete h.wear[path];
        if (h.currentRoom === path) h.currentRoom = h.rooms[0]?.path ?? null;
        host.saveConfig();
        if (!win) return;
        if (!h.currentRoom) close();
        else reloadPage();
    }

    function roomsMenu(): MenuItemConstructorOptions[] {
        const h = home();
        const manage: MenuItemConstructorOptions[] = [
            { type: "separator" },
            {
                label: "添加房间（PMX / GLB / 书房）…",
                click: async () => {
                    const room = await pickRoom(win);
                    if (room) reloadPage();
                }
            },
            {
                label: "从列表里移除房间",
                enabled: h.rooms.length > 0,
                submenu: h.rooms.map((r) => ({ label: r.name, click: () => removeRoom(r.path) }))
            }
        ];
        if (placeOn()) return [...inviteMenu(), ...manage];
        return [
            ...h.rooms.map(
                (r): MenuItemConstructorOptions => ({
                    label: existsSync(r.path) ? r.name : `${r.name}（找不到文件）`,
                    type: "radio",
                    checked: r.path === currentRoom()?.path,
                    enabled: existsSync(r.path),
                    click: () => switchRoom(r.path)
                })
            ),
            ...manage
        ];
    }

    /**
     * 「邀请她去…」: each of her other rooms (and here): just to be there for a while, or to do one of the things she
     * does there (not now: greyed, and why). She decides in the chat
     */
    function inviteMenu(): MenuItemConstructorOptions[] {
        const h = home();
        const now = Date.now();
        const hour = new Date(now).getHours();
        const showerAgo = h.where.showerAt ? (now - h.where.showerAt) / 60_000 : null;
        const rooms = placeRooms();
        const here = rooms.find((r) => r.path === currentRoom()?.path) ?? null;
        const things = (room: PlaceRoom, isHere: boolean): MenuItemConstructorOptions[] =>
            room.kind === "walk"
                ? []
                : inviteOptions(room.kind, hour, showerAgo, cannotIn(room)).map((o) => ({
                      label: o.no ? `${o.words}（${o.no}）` : o.words,
                      enabled: !o.no,
                      click: () => invite(room, o, isHere)
                  }));
        const items: MenuItemConstructorOptions[] = [{ label: "邀请她去…", enabled: false }];
        if (here && here.kind !== "walk") items.push({ label: `就在${labelOf(here)}`, submenu: things(here, true) });
        for (const r of h.rooms) {
            if (r.path === here?.path) continue;
            const room = rooms.find((x) => x.path === r.path);
            if (!room) {
                items.push({ label: `${r.name}（找不到文件）`, enabled: false });
                continue;
            }
            const more = things(room, false);
            items.push({
                label: labelOf(room),
                submenu: [{ label: "去那儿待会儿", click: () => invite(room, null, false) }, ...(more.length ? [{ type: "separator" } as const, ...more] : [])]
            });
        }
        return items;
    }

    // ---------- IPC (only from the home window) ----------

    const fromHome = (e: Electron.IpcMainEvent | Electron.IpcMainInvokeEvent): boolean => !!win && !win.isDestroyed() && e.sender === win.webContents;
    const fromMini = (e: Electron.IpcMainEvent | Electron.IpcMainInvokeEvent): boolean => !!mini && !mini.isDestroyed() && e.sender === mini.webContents;

    ipcMain.handle("home:get-state", (e) => (fromHome(e) ? state() : null));
    ipcMain.handle("home:get-study", (e) => (fromHome(e) ? studyState(false) : fromMini(e) ? studyState(true) : null));
    ipcMain.on("home:mini-back", (e) => {
        if (fromMini(e)) focus();
    });
    ipcMain.on("home:mini-close", (e) => {
        if (!fromMini(e)) return;
        miniDismissed = true;
        closeMini();
        // not studying: closing her corner window, she comes out to you as the desktop pet (as without it)
        if (cornerAway && win && !win.isDestroyed() && !present) {
            cornerAway = false;
            sendPause();
            if (home().followOut) host.showPet();
        }
    });
    // what she is doing in her room (at her desk, in bed), for the visit's summary in her memory
    ipcMain.on("home:study-activity", (e, a: unknown) => {
        if ((fromHome(e) || fromMini(e)) && a === "shower") {
            home().where.showerAt = Date.now();
            host.saveConfig();
        }
        if (!(fromHome(e) || fromMini(e)) || !visit || !isRoomActivity(a)) return;
        noteVisitActivity(visit, a, Date.now());
        // while you are there (the corner window and focus time from another desktop count as with you)
        if (visit.since !== null) host.noteDoing?.({ text: activityInfo(a, visit.kind).label, group: `在${ROOM_KINDS[visit.kind].label}里` });
    });
    // the sky her terrace shows now (the page works the sun out where you are), for the sunset you may watch together
    ipcMain.on("home:sky-now", (e, raw: unknown) => {
        if (!fromHome(e) || !sunset || !raw || typeof raw !== "object") return;
        const { elevation, rising, rain } = raw as { elevation?: unknown; rising?: unknown; rain?: unknown };
        if (typeof elevation !== "number" || !Number.isFinite(elevation) || Math.abs(elevation) > 90) return;
        onSunset(sunsetSky(sunset, Date.now(), elevation, rising === true, rain === true, sunsetMinMs));
    });
    // the roof terrace's sky: a place found by its name, the weather there now. Open-Meteo (free, no account) is
    // asked only for the name you typed or the place's coordinates; nothing about you goes with it
    const weatherCache = new Map<string, Weather>();
    const getJson = async (url: string): Promise<unknown> => {
        const res = await net.fetch(url, { signal: AbortSignal.timeout(8000) });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json();
    };
    ipcMain.handle("home:sky-find", async (e, name: unknown) => {
        if (!fromHome(e) || typeof name !== "string" || !name.trim() || name.length > 80) return [];
        try {
            return parseGeocode(await getJson(geocodeUrl(name)));
        } catch (err) {
            console.warn("[观景台] 找不到地方：", String(err));
            return [];
        }
    });
    ipcMain.handle("home:sky-weather", async (e, raw: unknown) => {
        if (!(fromHome(e) || fromMini(e)) || !raw || typeof raw !== "object") return null;
        const { lat, lon } = raw as Partial<SkyPlace>;
        if (typeof lat !== "number" || typeof lon !== "number" || !Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
        const key = `${lat.toFixed(2)},${lon.toFixed(2)}`;
        const now = Date.now();
        const cached = weatherCache.get(key);
        if (cached && now - cached.at < 10 * 60_000) return cached;
        try {
            const w = parseForecast(await getJson(forecastUrl({ name: "", lat, lon })), now);
            if (w) weatherCache.set(key, w);
            if (w) lastWeather = w;
            return w ?? cached ?? null;
        } catch (err) {
            console.warn("[观景台] 天气拿不到：", String(err));
            return cached ?? null;
        }
    });
    ipcMain.on("home:save-study-prefs", (e, raw: unknown) => {
        const room = currentRoom();
        if (!fromHome(e) || !room || !isStudy(room)) return;
        const file = studyPrefsFile(room.path);
        mkdirSync(dirname(file), { recursive: true });
        // what she wears is kept in config.json (home.wear), not here
        writeFileSync(file, JSON.stringify({ ...normalizeStudyPrefs(raw), model: null }, null, 2), "utf8");
    });
    ipcMain.on("home:save-layout", (e, raw: unknown) => {
        const room = currentRoom();
        if (!fromHome(e) || !room) return;
        const layout = normalizeLayout(raw, room.path);
        layoutCache = layout;
        writeLayout(layout);
    });
    // the layout mode's "use the room's own layout": its points, furniture and door replace the marked ones
    ipcMain.on("home:use-suggested", (e) => {
        const room = currentRoom();
        if (!fromHome(e) || !room) return;
        const suggested = readSuggested(room.path);
        if (!suggested) return;
        const layout = { ...suggested, lighting: readLayout(room.path).lighting };
        layoutCache = layout;
        writeLayout(layout);
        win?.webContents.reload();
    });
    ipcMain.handle("home:set-settings", (e, patch: Partial<HomeSettings>) => {
        if (!fromHome(e) || !patch || typeof patch !== "object") return home();
        const { rooms: _r, currentRoom: _c, wear: _w, where: _p, ...rest } = patch;
        config().home = normalizeHome({ ...home(), ...rest });
        host.saveConfig();
        return home();
    });
    ipcMain.handle("home:pick", async (e, kind: HomePick) => {
        if (!fromHome(e) || !win) return null;
        if (kind === "room") {
            const room = await pickRoom(win);
            if (room) reloadPage();
            return room?.path ?? null;
        }
        const folder = kind === "motion-folder" || kind === "music-folder" || kind === "study-music-folder" || kind === "study-sound-folder" || kind === "song-folder";
        const res = await dialog.showOpenDialog(win, {
            title:
                kind === "furniture"
                    ? "选择家具（PMX、GLB 或 glTF）"
                    : kind === "vmd"
                      ? "选择动作（VMD）"
                      : kind === "motion-folder"
                        ? "选择放她动作文件的文件夹（走路.vmd、坐下.vmd……）"
                        : kind === "study-music-folder"
                          ? "选择书房里放的音乐的文件夹"
                          : kind === "study-sound-folder"
                            ? "选择放你自己的声音的文件夹（壁炉、风声、咖啡馆……）"
                            : kind === "song-folder"
                              ? "选择她的歌本（她唱的歌，只留在这台电脑上）"
                              : "选择放钢琴曲的文件夹",
            properties: folder ? ["openDirectory"] : ["openFile"],
            filters: folder ? [] : kind === "vmd" ? [{ name: "VMD", extensions: ["vmd"] }] : [{ name: "家具", extensions: ["pmx", "glb", "gltf"] }]
        });
        const path = res.filePaths[0];
        if (res.canceled || !path) return null;
        if (folder) {
            if (kind === "motion-folder") home().motionFolder = path;
            else if (kind === "study-music-folder") home().studyMusicFolder = path;
            else if (kind === "study-sound-folder") home().studySoundFolder = path;
            else if (kind === "song-folder") home().songFolder = path;
            else home().musicFolder = path;
            host.saveConfig();
            return path;
        }
        picked.add(dirname(path));
        return path;
    });
    ipcMain.on("home:menu", (e, which: "wardrobe" | "rooms") => {
        if (!fromHome(e) || !win) return;
        const room = currentRoom();
        const items = which === "wardrobe" ? (room ? roomWardrobeMenu(room) : host.wardrobeMenu()) : roomsMenu();
        Menu.buildFromTemplate(items).popup({ window: win });
    });
    // what she wears here, from the room's settings: a model (null: as the pet) …
    ipcMain.handle("home:set-wear-model", (e, model: unknown) => {
        const room = currentRoom();
        if (!fromHome(e) || !room || (model !== null && typeof model !== "string")) return null;
        const changed = setWear(room, wearWithModel(wearOf(room).own, model));
        return { changed, wear: wearOf(room) };
    });
    // … and the parts she has off with a model here (null: as the pet has them); seen at once, nothing loads again
    ipcMain.handle("home:set-wear-parts", (e, model: unknown, hidden: unknown) => {
        const room = currentRoom();
        if (!fromHome(e) || !room || typeof model !== "string" || !model) return null;
        const list = Array.isArray(hidden) ? hidden.filter((k): k is string => typeof k === "string") : null;
        setWear(room, wearWithParts(wearOf(room).own, model, list));
        return wearOf(room);
    });
    // she has walked out of the door
    ipcMain.on("home:left", (e) => {
        if (fromHome(e)) close();
    });
    // where she is: at the end of something she did, does she move on? …
    ipcMain.handle("home:may-go", (e) => (fromHome(e) ? mayGo() : null));
    // … she goes (by herself, or you asked her and she said yes): the page starts again in that room
    ipcMain.on("home:move", (e, raw: unknown) => {
        if (!fromHome(e) || !placeOn() || !raw || typeof raw !== "object") return;
        const { path, via, why, start } = raw as Record<string, unknown>;
        if (typeof path !== "string") return;
        moveTo(path, via === "invite" ? "invite" : "self", isWhy(why) ? why : null, ROOM_ACTIVITY_NAMES.includes(start as RoomActivity) ? (start as RoomActivity) : null);
    });
    // you invited her and the chat can't answer for her: whether she goes (she says so in one of her lines)
    ipcMain.handle("home:invite-answer", (e, raw: unknown) => {
        if (!fromHome(e) || !raw || typeof raw !== "object") return null;
        const { asleep, busy, label } = raw as Record<string, unknown>;
        const now = Date.now();
        const w = home().where;
        const s: InviteSituation = {
            asleep: asleep === true,
            busy: busy === true,
            tone: moodTone(),
            declinedAgo: w.declinedAt ? (now - w.declinedAt) / 60_000 : null,
            movedAgo: (now - w.since) / 60_000
        };
        const yes = Math.random() < inviteChance(s);
        if (!yes) {
            home().where.declinedAt = now;
            host.saveConfig();
            if (typeof label === "string") host.noteDoing?.({ text: `对方请你去${label.slice(0, 20)}，你没去` });
        }
        const zone: DeclineZone | null = yes ? null : declineZone(s);
        return { yes, zone };
    });
    // you invited her in the chat and she said no
    ipcMain.on("home:declined", (e, label: unknown, doing: unknown) => {
        if (!fromHome(e)) return;
        home().where.declinedAt = Date.now();
        host.saveConfig();
        // asked to do something right here, it is that she did not do (she went nowhere either way)
        if (typeof doing === "string" && doing) host.noteDoing?.({ text: `对方请你${doing.slice(0, 20)}，你没做` });
        else if (typeof label === "string" && label) host.noteDoing?.({ text: `对方请你去${label.slice(0, 20)}，你没去` });
    });
    // what a room can't have her do (its page says, once it is up): not offered in the menu, nor to the chat
    ipcMain.on("home:cannot", (e, room: unknown, raw: unknown) => {
        if (!fromHome(e) || typeof room !== "string" || !home().rooms.some((r) => r.path === room) || !raw || typeof raw !== "object") return;
        const why: Partial<Record<RoomActivity, string>> = {};
        for (const [a, w] of Object.entries(raw as Record<string, unknown>)) if (ROOM_ACTIVITY_NAMES.includes(a as RoomActivity) && typeof w === "string") why[a as RoomActivity] = w.slice(0, 40);
        cannotOf.set(room, why);
    });

    function menuItems(): MenuItemConstructorOptions[] {
        const isOpen = !!win && !win.isDestroyed();
        return [
            isOpen && present
                ? { label: "出门（回到桌面）", click: () => leave() }
                : { label: isOpen ? "回家（她的家）" : "回家…", click: () => void open() },
            {
                label: "拎起来时出现回家的门",
                type: "checkbox",
                checked: home().doors,
                enabled: home().rooms.length > 0,
                click: (item) => {
                    home().doors = item.checked;
                    host.saveConfig();
                }
            }
        ];
    }

    return {
        open,
        doors,
        enterByDoor,
        leave,
        isOpen: () => !!win && !win.isDestroyed(),
        isPresent: () => !!win && !win.isDestroyed() && present,
        focus,
        window: () => win,
        roots,
        reloadModel: () => win?.webContents.send("home:reload-model"),
        menuItems,
        flushVisit: () => {
            visitsOver = true;
            endVisit();
        },
        keepsHer: () => !!win && !win.isDestroyed() && (present || !home().followOut || stayedToStudy || cornerAway),
        atSunset: () => {
            const w = sunset;
            return !!w && present && w.elevation !== null && !w.rising && w.elevation <= EVENING_TOP && w.elevation >= EVENING_BOTTOM;
        },
        focusChanged,
        miniWindow: () => (mini && !mini.isDestroyed() ? mini : null),
        test: {
            away,
            back,
            state: () => ({
                open: !!win && !win.isDestroyed(),
                present,
                fullScreen: win && !win.isDestroyed() ? win.isFullScreen() : false,
                bounds: win && !win.isDestroyed() ? win.getBounds() : null,
                room: currentRoom()?.path ?? null,
                visit: visit ? { name: visit.name, logged: visit.logged, away: visit.since === null, doing: visit.current?.activity ?? null } : null,
                sunset: sunset ? { ...sunset } : null,
                stayed: stayedToStudy,
                where: { ...home().where },
                corner: cornerAway,
                mini: mini && !mini.isDestroyed() ? { bounds: mini.getBounds(), visible: mini.isVisible(), onTop: mini.isAlwaysOnTop() } : null
            }),
            layoutPath: layoutFile,
            mini: () => mini,
            mayGo,
            pick: () => {
                wants = null;
                const p = pickNow();
                return p ? { path: p.room.path, why: p.why } : null;
            },
            awayFor: (ms: number) => {
                if (win && !win.isDestroyed()) awayAt = Date.now() - ms;
                else closedAt = Date.now() - ms;
            },
            invite: (path: string, activity: RoomActivity | null) => {
                const room = placeRooms().find((r) => r.path === path);
                if (!room) return;
                const isHere = room.path === currentRoom()?.path;
                const o = activity && room.kind !== "walk" ? (inviteOptions(room.kind, new Date().getHours(), null).find((x) => x.activity === activity) ?? null) : null;
                invite(room, o, isHere);
            },
            placeAt: (over: Partial<PlaceNow> | null) => {
                placeOver = over;
                wants = null;
            }
        },
        dispose(): void {
            clearVisitTimers();
            if (spaceSubscription !== null) systemPreferences.unsubscribeWorkspaceNotification(spaceSubscription);
            if (spaceTimer) clearTimeout(spaceTimer);
            closeMini();
            if (win && !win.isDestroyed()) win.destroy();
            win = null;
        }
    };
}
