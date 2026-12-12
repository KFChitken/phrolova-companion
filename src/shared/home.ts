// Her home: the settings in config.json, each room's layout file (interaction points, placed furniture, door,
// lighting), and the small pure helpers the home window and the tests share.
// Units are MMD units (1 unit = 8 cm) and degrees. Yaw 0 = she faces -Z (like the model's own front);
// her facing direction for a yaw is forward(yaw).

import { normalizeWearMap, type RoomWear } from "./roomWear.ts";
import type { MoveFreq, PlaceVia } from "./whereabouts.ts";

export type Vec3 = [number, number, number];

export interface RoomEntry {
    name: string;
    /** A .pmx, .glb or .gltf file on this computer */
    path: string;
}

export type HomeQuality = "standard" | "high";

export interface HomeSettings {
    rooms: RoomEntry[];
    currentRoom: string | null;
    /** Swiping to another desktop takes her along as the desktop pet; swiping back she walks in again */
    followOut: boolean;
    /** Carrying her on the desktop shows the doors to her rooms at the top of the screen (「拎起来时出现回家的门」) */
    doors: boolean;
    /** After a few minutes without input she goes to a piece of furniture on her own */
    autonomy: boolean;
    autonomyMinutes: number;
    /** standard = 1.5× resolution; high = full Retina resolution */
    quality: HomeQuality;
    /** Frames per second at most (60 or 30) */
    fps: number;
    /** Folder with her converted home motions (走路.vmd, 坐下.vmd …); null = built-in poses only */
    motionFolder: string | null;
    /** Folder with piano pieces she plays at the piano (picked at random); null = no music */
    musicFolder: string | null;
    /** The study: her corner window while you study on another desktop (on, where it was put) */
    studyCorner: boolean;
    /**
     * Her rendered rooms (study, bedroom, washroom, terrace): swiping to another desktop when not studying shows her
     * in the corner window too, staying in her room, instead of her coming along as the desktop pet
     */
    cornerAway: boolean;
    studyCornerBounds: CornerBounds | null;
    /** The study's sounds: the room's own (rain, the clock…), hers (pen, pages, cup) and your music, 0..1 each */
    studySounds: StudySoundLevels;
    /** Folder with music to play quietly in the study; null = none */
    studyMusicFolder: string | null;
    /** Folder with sounds of your own for the study (a fire, wind, a café…): each loops, as loud as you set it */
    studySoundFolder: string | null;
    /**
     * Her songbook: songs made in her voice on this computer (they never leave it). She sings one now and then in
     * the shower; a file whose name ends in "-只有人声" (vocals only) is chosen over the same song with music
     */
    songFolder: string | null;
    /** What she wears in each room (by the room's path): its own model and parts; a room not in here: as the pet */
    wear: Record<string, RoomWear>;
    /**
     * She picks the room she is in herself (by the time of day, the sunset, her mood …; shared/whereabouts.ts) and
     * moves on now and then, you following her; you invite her somewhere instead of switching rooms. Off: the room
     * you picked last, as before
     */
    herChooses: boolean;
    /** How often she moves on by herself (「自己换地方」 少 / 平常 / 常) */
    herMoves: MoveFreq;
    /**
     * Rooms she goes to by herself (「她会自己来这里」), by path: set when you changed it; otherwise her rendered rooms
     * yes, a room she walks around in no
     */
    visits: Record<string, boolean>;
    /** Where she is: since when, how she got there, her last shower, when she left each room (kept by main/home.ts) */
    where: HerWhere;
}

export interface HerWhere {
    /** When she came into the room she is in (epoch ms; 0: not known) */
    since: number;
    via: PlaceVia;
    /** Her last shower (epoch ms), or null */
    showerAt: number | null;
    /** When she last left each room (epoch ms, by path) */
    left: Record<string, number>;
    /** When she last said no to going somewhere you asked her to (epoch ms), or null */
    declinedAt: number | null;
}

export const NO_WHERE: HerWhere = { since: 0, via: "start", showerAt: null, left: {}, declinedAt: null };

export interface CornerBounds {
    x: number;
    y: number;
    width: number;
    height: number;
}

export interface StudySoundLevels {
    on: boolean;
    room: number;
    her: number;
    music: number;
    /** Your music plays (when there is a folder) */
    musicOn: boolean;
    /**
     * Each sound on its own, 0..1: "room:<id>" one of the room's (left out = as loud as the time of day has it),
     * "mine:<file name>" one of your own sounds (left out = not playing), "her:<id>" one of hers or the bell
     * (left out = as loud as recorded; see HER_MIX)
     */
    mix: Record<string, number>;
}

export const DEFAULT_STUDY_SOUNDS: StudySoundLevels = { on: true, room: 0.6, her: 0.7, music: 0.35, musicOn: true, mix: {} };

export const DEFAULT_HOME: HomeSettings = {
    rooms: [],
    currentRoom: null,
    followOut: true,
    doors: true,
    autonomy: true,
    autonomyMinutes: 3,
    quality: "standard",
    fps: 60,
    motionFolder: null,
    musicFolder: null,
    studyCorner: true,
    cornerAway: true,
    studyCornerBounds: null,
    studySounds: DEFAULT_STUDY_SOUNDS,
    studyMusicFolder: null,
    studySoundFolder: null,
    songFolder: null,
    wear: {},
    herChooses: true,
    herMoves: "normal",
    visits: {},
    where: NO_WHERE
};

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v : null);
const num = (v: unknown, fallback: number, min = -Infinity, max = Infinity): number => {
    const n = typeof v === "number" ? v : typeof v === "string" && v.trim() ? Number(v) : NaN;
    return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
};

/** Fills in missing home settings and drops values that are not allowed */
export function normalizeHome(raw: unknown): HomeSettings {
    const r = isObj(raw) ? raw : {};
    const rooms: RoomEntry[] = [];
    if (Array.isArray(r["rooms"])) {
        for (const e of r["rooms"]) {
            if (!isObj(e)) continue;
            const path = str(e["path"]);
            if (!path || rooms.some((x) => x.path === path) || !(ROOM_FILE.test(path) || STUDY_FILE.test(path))) continue;
            rooms.push({ name: str(e["name"]) ?? roomName(path), path });
        }
    }
    const current = str(r["currentRoom"]);
    return {
        rooms,
        currentRoom: current && rooms.some((x) => x.path === current) ? current : (rooms[0]?.path ?? null),
        followOut: r["followOut"] !== false,
        doors: r["doors"] !== false,
        autonomy: r["autonomy"] !== false,
        autonomyMinutes: Math.round(num(r["autonomyMinutes"], DEFAULT_HOME.autonomyMinutes, 1, 60)),
        quality: r["quality"] === "high" ? "high" : "standard",
        fps: num(r["fps"], 60) <= 30 ? 30 : 60,
        motionFolder: str(r["motionFolder"]),
        musicFolder: str(r["musicFolder"]),
        studyCorner: r["studyCorner"] !== false,
        cornerAway: r["cornerAway"] !== false,
        studyCornerBounds: cornerBounds(r["studyCornerBounds"]),
        studySounds: soundLevels(r["studySounds"]),
        studyMusicFolder: str(r["studyMusicFolder"]),
        studySoundFolder: str(r["studySoundFolder"]),
        songFolder: str(r["songFolder"]),
        wear: normalizeWearMap(r["wear"], rooms.map((x) => x.path)),
        herChooses: r["herChooses"] !== false,
        herMoves: r["herMoves"] === "rare" || r["herMoves"] === "often" ? r["herMoves"] : "normal",
        visits: visitsOf(r["visits"], rooms),
        where: whereOf(r["where"], rooms)
    };
}

function visitsOf(v: unknown, rooms: RoomEntry[]): Record<string, boolean> {
    const out: Record<string, boolean> = {};
    if (!isObj(v)) return out;
    for (const room of rooms) if (typeof v[room.path] === "boolean") out[room.path] = v[room.path] as boolean;
    return out;
}

const VIAS = ["self", "invite", "carried", "you", "start"];
const time = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : null);

function whereOf(v: unknown, rooms: RoomEntry[]): HerWhere {
    if (!isObj(v)) return { ...NO_WHERE, left: {} };
    const left: Record<string, number> = {};
    if (isObj(v["left"])) for (const room of rooms) {
        const t = time(v["left"][room.path]);
        if (t) left[room.path] = t;
    }
    return {
        since: time(v["since"]) ?? 0,
        via: VIAS.includes(v["via"] as string) ? (v["via"] as PlaceVia) : "start",
        showerAt: time(v["showerAt"]),
        left,
        declinedAt: time(v["declinedAt"])
    };
}

function cornerBounds(v: unknown): CornerBounds | null {
    if (!isObj(v)) return null;
    const x = num(v["x"], NaN);
    const y = num(v["y"], NaN);
    const width = num(v["width"], NaN, CORNER_MIN[0], CORNER_MAX[0]);
    const height = num(v["height"], NaN, CORNER_MIN[1], CORNER_MAX[1]);
    return [x, y, width, height].every(Number.isFinite) ? { x: Math.round(x), y: Math.round(y), width: Math.round(width), height: Math.round(height) } : null;
}

function soundLevels(v: unknown): StudySoundLevels {
    const r = isObj(v) ? v : {};
    const d = DEFAULT_STUDY_SOUNDS;
    return {
        on: r["on"] !== false,
        room: num(r["room"], d.room, 0, 1),
        her: num(r["her"], d.her, 0, 1),
        music: num(r["music"], d.music, 0, 1),
        musicOn: r["musicOn"] !== false,
        mix: mixLevels(r["mix"])
    };
}

function mixLevels(v: unknown): Record<string, number> {
    const out: Record<string, number> = {};
    if (!isObj(v)) return out;
    for (const [k, x] of Object.entries(v).slice(0, 300)) {
        if (/^(room|mine|her):./.test(k) && typeof x === "number" && Number.isFinite(x)) out[k] = Math.max(0, Math.min(1, x));
    }
    return out;
}

/** The corner window: 4:3, from small to about a quarter of a laptop screen */
/** Going out: how long her goodbye may take before the room fades anyway (the main process closes it after 15 s) */
export const LEAVE_LINE_MS = 9000;

export const CORNER_SIZE: [number, number] = [320, 240];
export const CORNER_MIN: [number, number] = [200, 150];
export const CORNER_MAX: [number, number] = [720, 540];

/** Room and furniture files the home can load */
export const ROOM_FILE = /\.(pmx|glb|gltf)$/i;
/** A study (书房): a room rendered ahead of time in Blender, described by tools/blender/study_export.py */
export const STUDY_FILE = /\.study\.json$/i;
export const MUSIC_FILE = /\.(mp3|m4a|aac|wav|ogg|flac)$/i;

/** Better copies first, when a folder holds the same piece twice (a soundtrack's mp3 and flac folders) */
const AUDIO_RANK = ["flac", "wav", "m4a", "aac", "ogg", "mp3"];

/** Audio files found in a folder (and the folders in it): one of each piece, the best copy, in name order */
export function pickAudio(paths: string[]): string[] {
    const best = new Map<string, string>();
    const rank = (p: string): number => AUDIO_RANK.indexOf(p.split(".").pop()!.toLowerCase());
    for (const p of paths) {
        if (!MUSIC_FILE.test(p)) continue;
        const key = audioName(p).toLowerCase();
        const had = best.get(key);
        if (!had || rank(p) < rank(had)) best.set(key, p);
    }
    return [...best.values()].sort((a, b) => audioName(a).localeCompare(audioName(b), "zh-Hans-CN", { numeric: true }));
}

/**
 * The songs she may sing: one file each, the vocals-only one ("…-只有人声") when there is one (the music under the
 * other would sound odd from a shower)
 */
export function songbook(files: string[]): string[] {
    const VOCALS = /[-_ ]*(只有人声|人声|vocals?)$/i;
    const best = new Map<string, string>();
    for (const f of files) {
        const name = audioName(f);
        const key = name.replace(VOCALS, "").trim().toLowerCase();
        const had = best.get(key);
        if (!had || (VOCALS.test(name) && !VOCALS.test(audioName(had)))) best.set(key, f);
    }
    return [...best.values()];
}

/** "01 Petrichor" from ".../flac/01 Petrichor.flac" */
export function audioName(path: string): string {
    return (path.split(/[\\/]/).pop() ?? path).replace(/\.[^.]+$/, "");
}

/** Music for the violin is named so; everything else in the music folder is piano music */
const VIOLIN_MUSIC = /小提琴|violin|viola|fiddle|ヴァイオリン|バイオリン/i;

/** The pieces in the music folder for one instrument (the piano gets everything when nothing is named for it) */
export function musicFor(files: string[], instrument: "piano" | "violin"): string[] {
    const name = (f: string): string => f.split(/[\\/]/).pop() ?? f;
    const violin = files.filter((f) => VIOLIN_MUSIC.test(name(f)));
    if (instrument === "violin") return violin;
    const piano = files.filter((f) => !VIOLIN_MUSIC.test(name(f)));
    return piano.length ? piano : files;
}

export function fileStem(path: string): string {
    const name = path.split(/[\\/]/).pop() ?? path;
    return name.replace(/\.[^.]+$/, "") || name;
}

/** A room's name in the list: its file name ("书房小样.study.json" → 书房小样) */
export function roomName(path: string): string {
    return STUDY_FILE.test(path) ? fileStem(path).replace(/\.study$/i, "") || fileStem(path) : fileStem(path);
}

/** Room / furniture files in metres (glTF) are scaled to MMD units */
export const METERS_TO_MMD = 12.5;

// ---------- her motions ----------

/** The clips she uses at home, and the file names the converter writes into the motion folder */
export const CLIPS = {
    idle: ["站着.vmd", "idle.vmd"],
    walk: ["走路.vmd", "walk.vmd"],
    sitDown: ["坐下.vmd", "sit_down.vmd"],
    sitIdle: ["坐着.vmd", "sitting.vmd"],
    standUp: ["起身.vmd", "stand_up.vmd"],
    lieDown: ["躺下.vmd", "lie_down.vmd"],
    lieIdle: ["躺着.vmd", "lying.vmd"],
    getUp: ["起床.vmd", "get_up.vmd"],
    piano: ["弹琴.vmd", "piano.vmd"],
    violinUp: ["举起小提琴.vmd", "violin_up.vmd"],
    violin: ["拉小提琴.vmd", "violin.vmd"],
    violinDown: ["放下小提琴.vmd", "violin_down.vmd"]
} as const;
export type ClipName = keyof typeof CLIPS;
export const CLIP_NAMES = Object.keys(CLIPS) as ClipName[];

/** Which clip file in a folder listing serves each clip (case-insensitive, first name wins) */
export function findClips(files: string[]): Partial<Record<ClipName, string>> {
    const out: Partial<Record<ClipName, string>> = {};
    const lower = new Map(files.map((f) => [f.toLowerCase(), f]));
    for (const name of CLIP_NAMES) {
        for (const candidate of CLIPS[name]) {
            const hit = lower.get(candidate.toLowerCase());
            if (hit) {
                out[name] = hit;
                break;
            }
        }
    }
    return out;
}

// ---------- interaction points ----------

export type PointKind = "sit" | "piano" | "violin" | "lie" | "window" | "stand" | "custom";

export const POINT_KINDS: { id: PointKind; label: string; verb: string; doing: string }[] = [
    { id: "sit", label: "坐", verb: "坐一会儿", doing: "坐在{name}上" },
    { id: "piano", label: "弹琴", verb: "弹一曲", doing: "坐在{name}前弹琴" },
    { id: "violin", label: "拉小提琴", verb: "拉一曲小提琴", doing: "站在{name}拉小提琴" },
    { id: "lie", label: "躺", verb: "躺一会儿", doing: "躺在{name}上" },
    { id: "window", label: "看窗外", verb: "看看窗外", doing: "站在{name}看外面" },
    { id: "stand", label: "站着", verb: "站在这里", doing: "站在{name}" },
    { id: "custom", label: "自定义动作", verb: "过去看看", doing: "在{name}" }
];

export const kindInfo = (kind: PointKind): (typeof POINT_KINDS)[number] => POINT_KINDS.find((k) => k.id === kind) ?? POINT_KINDS[4]!;

/** How she sits / lies there: standing actions (抬手指挥, 抱臂, 行礼) are skipped unless she is standing */
export type Posture = "stand" | "sit" | "lie";

export function postureOf(kind: PointKind): Posture {
    return kind === "sit" || kind === "piano" ? "sit" : kind === "lie" ? "lie" : "stand";
}

/** Actions from her replies that need her to stand */
export const STANDING_ACTIONS = ["抬手指挥", "抱臂", "托腮", "行礼", "跳舞"] as const;

export function actionAllowed(action: string, posture: Posture): boolean {
    return posture === "stand" || !(STANDING_ACTIONS as readonly string[]).includes(action);
}

export interface PointBox {
    /** Centre of the click area, in the point's own frame (x = her left, y = up, z = behind her) */
    offset: Vec3;
    /** Width, height, depth */
    size: Vec3;
}

export interface InteractionPoint {
    id: string;
    name: string;
    kind: PointKind;
    /** Where her feet (the model's origin) go; in the furniture's own frame when `furniture` is set */
    pos: Vec3;
    /** Which way she faces there */
    yaw: number;
    /** The area that takes clicks */
    box: PointBox;
    /** kind "custom": the VMD she plays there */
    motion: string | null;
    /** A placed piece of furniture this point belongs to (moves with it) */
    furniture: string | null;
}

export interface PlacedFurniture {
    id: string;
    name: string;
    path: string;
    pos: Vec3;
    yaw: number;
    scale: number;
}

export type LightPresetId = "moon" | "dusk" | "candle" | "day" | "city" | "afternoon" | "film";

export interface Lighting {
    preset: LightPresetId | "custom";
    /** Exposure, 0.3–1.8 */
    brightness: number;
    /** -1 = cool blue, 1 = warm orange */
    warmth: number;
    /** Where the main light comes from, degrees around the room (0 = from -Z) */
    sunAngle: number;
    /** How high the main light is above the horizon, degrees */
    sunHeight: number;
    /** Ambient light, 0–1 */
    ambient: number;
    /** Glow around lamps and windows (bloom), 0–1 */
    glow: number;
    /** Fog, 0–1 */
    fog: number;
    /** Her shadow on the floor, 0–1 */
    shadow: number;
    // ---- atmosphere ----
    /** The shadow she casts in the main light's direction (onto the floor, the sofa, the bed), 0–1 */
    castShadow: number;
    /** Darker corners, creases and the places where things meet (ambient occlusion), 0–1 */
    ao: number;
    /** How brightly the room's glowing surfaces (windows, screens, fireplace, lamps; see RoomLayout.glowing) shine, 0–1 */
    selfLit: number;
    /** Background out of focus, she stays sharp (depth of field), 0–1 */
    dof: number;
    /** Darker picture edges, 0–1 */
    vignette: number;
    /** Film grain, 0–1 */
    grain: number;
    /** Film colour: teal shadows and warm highlights, 0–1 */
    film: number;
    /** Specks of dust floating in the light, 0–1 */
    dust: number;
    /** She has her own lights, so her face stays clear however dark the room is */
    separate: boolean;
}

/** The atmosphere settings that are off in the plain presets */
const PLAIN = { castShadow: 0, ao: 0, selfLit: 0, dof: 0, vignette: 0, grain: 0, film: 0, dust: 0 };

export const LIGHT_PRESETS: { id: LightPresetId; label: string; lighting: Omit<Lighting, "preset" | "separate"> }[] = [
    { id: "moon", label: "深夜月光", lighting: { brightness: 0.55, warmth: -0.65, sunAngle: 150, sunHeight: 35, ambient: 0.2, glow: 0.55, fog: 0.25, shadow: 0.6, ...PLAIN } },
    { id: "dusk", label: "黄昏暖光", lighting: { brightness: 1.0, warmth: 0.6, sunAngle: 240, sunHeight: 15, ambient: 0.4, glow: 0.4, fog: 0.12, shadow: 0.55, ...PLAIN } },
    { id: "candle", label: "烛光", lighting: { brightness: 0.6, warmth: 0.9, sunAngle: 60, sunHeight: 25, ambient: 0.15, glow: 0.75, fog: 0.18, shadow: 0.7, ...PLAIN } },
    { id: "day", label: "白天", lighting: { brightness: 1.15, warmth: 0.05, sunAngle: 200, sunHeight: 50, ambient: 0.7, glow: 0.15, fog: 0, shadow: 0.4, ...PLAIN } },
    // with atmosphere: real shadows, darker corners, glowing windows, a film look
    {
        id: "city",
        label: "城市夜景",
        lighting: { brightness: 0.8, warmth: 0.55, sunAngle: 210, sunHeight: 40, ambient: 0.15, glow: 0.75, fog: 0.12, shadow: 0.45, castShadow: 1, ao: 0.7, selfLit: 1, dof: 0.5, vignette: 0.65, grain: 0.15, film: 0.4, dust: 0.5 }
    },
    {
        id: "afternoon",
        label: "午后阳光",
        lighting: { brightness: 1.2, warmth: 0.7, sunAngle: 230, sunHeight: 28, ambient: 0.35, glow: 0.55, fog: 0.1, shadow: 0.25, castShadow: 1, ao: 0.6, selfLit: 0.2, dof: 0.3, vignette: 0.3, grain: 0.06, film: 0.2, dust: 0.5 }
    },
    {
        id: "film",
        label: "电影感",
        lighting: { brightness: 0.85, warmth: 0.25, sunAngle: 120, sunHeight: 18, ambient: 0.2, glow: 0.6, fog: 0.1, shadow: 0.4, castShadow: 1, ao: 0.8, selfLit: 0.6, dof: 0.7, vignette: 0.8, grain: 0.35, film: 1, dust: 0.2 }
    }
];

export function presetLighting(id: LightPresetId, separate = true): Lighting {
    const p = LIGHT_PRESETS.find((x) => x.id === id) ?? LIGHT_PRESETS[1]!;
    return { preset: p.id, ...p.lighting, separate };
}

export const DEFAULT_LIGHTING: Lighting = presetLighting("dusk");

/** Slider ranges in the lighting panel */
export const LIGHT_SLIDERS: { key: keyof Omit<Lighting, "preset" | "separate">; label: string; min: number; max: number; step: number; group?: string }[] = [
    { key: "brightness", label: "亮度", min: 0.3, max: 1.8, step: 0.01 },
    { key: "warmth", label: "冷暖", min: -1, max: 1, step: 0.01 },
    { key: "sunAngle", label: "主光方向", min: 0, max: 360, step: 1 },
    { key: "sunHeight", label: "主光高度", min: 5, max: 85, step: 1 },
    { key: "ambient", label: "环境光", min: 0, max: 1, step: 0.01 },
    { key: "glow", label: "光晕", min: 0, max: 1, step: 0.01 },
    { key: "fog", label: "雾", min: 0, max: 1, step: 0.01 },
    { key: "shadow", label: "她的影子", min: 0, max: 1, step: 0.01 },
    // atmosphere
    { key: "castShadow", label: "投影", min: 0, max: 1, step: 0.01, group: "氛围" },
    { key: "ao", label: "角落暗影", min: 0, max: 1, step: 0.01, group: "氛围" },
    { key: "selfLit", label: "窗和屏幕发光", min: 0, max: 1, step: 0.01, group: "氛围" },
    { key: "dof", label: "背景虚化", min: 0, max: 1, step: 0.01, group: "氛围" },
    { key: "vignette", label: "暗角", min: 0, max: 1, step: 0.01, group: "氛围" },
    { key: "grain", label: "胶片颗粒", min: 0, max: 1, step: 0.01, group: "氛围" },
    { key: "film", label: "电影色调", min: 0, max: 1, step: 0.01, group: "氛围" },
    { key: "dust", label: "浮尘", min: 0, max: 1, step: 0.01, group: "氛围" }
];

export function normalizeLighting(raw: unknown): Lighting {
    const r = isObj(raw) ? raw : {};
    const presetId = LIGHT_PRESETS.some((p) => p.id === r["preset"]) ? (r["preset"] as LightPresetId) : null;
    const base = presetLighting(presetId ?? "dusk");
    const out: Lighting = { ...base, preset: presetId ?? (r["preset"] === "custom" ? "custom" : base.preset), separate: r["separate"] !== false };
    for (const s of LIGHT_SLIDERS) out[s.key] = num(r[s.key], base[s.key], s.min, s.max);
    return out;
}

export interface Door {
    pos: Vec3;
    /** The way she faces when she walks in */
    yaw: number;
}

export interface RoomLayout {
    version: 1;
    /** The room file this layout belongs to */
    room: string;
    door: Door | null;
    points: InteractionPoint[];
    furniture: PlacedFurniture[];
    lighting: Lighting;
    /** Room materials that give off light (windows, screens, a fireplace, lamps): they shine with Lighting.selfLit */
    glowing: string[];
}

export function emptyLayout(room: string): RoomLayout {
    return { version: 1, room, door: null, points: [], furniture: [], lighting: { ...DEFAULT_LIGHTING }, glowing: [] };
}

const vec = (v: unknown, fallback: Vec3 = [0, 0, 0]): Vec3 =>
    Array.isArray(v) && v.length === 3 ? [num(v[0], fallback[0]), num(v[1], fallback[1]), num(v[2], fallback[2])] : [...fallback];

/** Default click area for a kind of furniture (units; a sofa is about 1.8 m wide) */
export function defaultBox(kind: PointKind): PointBox {
    switch (kind) {
        case "sit":
            return { offset: [0, 5, 3], size: [20, 10, 12] };
        case "piano":
            return { offset: [0, 7, -6], size: [18, 14, 10] };
        case "lie":
            // the point is where her hips go; her head ends up about 10 units behind it
            return { offset: [0, 2, 3], size: [18, 8, 28] };
        case "window":
            return { offset: [0, 12, -6], size: [16, 24, 4] };
        default:
            return { offset: [0, 10, 0], size: [8, 20, 8] };
    }
}

/** Reads a layout file, keeping whatever is valid */
export function normalizeLayout(raw: unknown, room: string): RoomLayout {
    const r = isObj(raw) ? raw : {};
    const out = emptyLayout(room);
    if (isObj(r["door"])) out.door = { pos: vec(r["door"]["pos"]), yaw: num(r["door"]["yaw"], 0) };
    if (Array.isArray(r["furniture"])) {
        for (const f of r["furniture"]) {
            if (!isObj(f)) continue;
            const id = str(f["id"]);
            const path = str(f["path"]);
            if (!id || !path || !ROOM_FILE.test(path) || out.furniture.some((x) => x.id === id)) continue;
            out.furniture.push({
                id,
                name: str(f["name"]) ?? fileStem(path),
                path,
                pos: vec(f["pos"]),
                yaw: num(f["yaw"], 0),
                scale: num(f["scale"], 1, 0.05, 20)
            });
        }
    }
    if (Array.isArray(r["points"])) {
        for (const p of r["points"]) {
            if (!isObj(p)) continue;
            const id = str(p["id"]);
            const kind = POINT_KINDS.some((k) => k.id === p["kind"]) ? (p["kind"] as PointKind) : null;
            if (!id || !kind || out.points.some((x) => x.id === id)) continue;
            const furniture = str(p["furniture"]);
            const box = isObj(p["box"]) ? p["box"] : {};
            const def = defaultBox(kind);
            const size = vec(box["size"], def.size).map((v) => Math.min(400, Math.max(1, Math.abs(v)))) as Vec3;
            out.points.push({
                id,
                name: (str(p["name"]) ?? kindInfo(kind).label).slice(0, 40),
                kind,
                pos: vec(p["pos"]),
                yaw: num(p["yaw"], 0),
                box: { offset: vec(box["offset"], def.offset), size },
                motion: str(p["motion"]),
                furniture: furniture && out.furniture.some((f) => f.id === furniture) ? furniture : null
            });
        }
    }
    out.lighting = normalizeLighting(r["lighting"]);
    if (Array.isArray(r["glowing"])) {
        for (const g of r["glowing"]) {
            const name = str(g);
            if (name && name.length <= 200 && !out.glowing.includes(name) && out.glowing.length < 200) out.glowing.push(name);
        }
    }
    return out;
}

/** A short id for a new point or piece of furniture */
export function newId(prefix: string, taken: { id: string }[], rand: () => number = Math.random): string {
    for (;;) {
        const id = `${prefix}-${Math.floor(rand() * 36 ** 6).toString(36).padStart(6, "0")}`;
        if (!taken.some((t) => t.id === id)) return id;
    }
}

/** Names must be unique: she is told to go to a piece of furniture by its name */
export function uniqueName(name: string, points: InteractionPoint[], ownId: string | null): string {
    const base = name.trim().slice(0, 40) || "家具";
    const taken = new Set(points.filter((p) => p.id !== ownId).map((p) => p.name));
    if (!taken.has(base)) return base;
    for (let i = 2; ; i++) if (!taken.has(`${base}${i}`)) return `${base}${i}`;
}

// ---------- geometry ----------

const DEG = Math.PI / 180;

/** Her facing direction for a yaw (a unit vector on the floor) */
export function forward(yawDeg: number): [number, number] {
    const t = yawDeg * DEG;
    return [-Math.sin(t), -Math.cos(t)];
}

/** The yaw that faces along (dx, dz) */
export function yawToward(dx: number, dz: number): number {
    return Math.atan2(-dx, -dz) / DEG;
}

/** Wrap an angle in degrees into [-180, 180) */
export function wrap180(deg: number): number {
    const d = ((((deg + 180) % 360) + 360) % 360) - 180;
    return Object.is(d, -0) ? 0 : d;
}

/** A point in a frame (position + yaw + uniform scale) to world space */
export function toWorld(frame: { pos: Vec3; yaw: number; scale?: number }, local: Vec3): Vec3 {
    const s = frame.scale ?? 1;
    const t = frame.yaw * DEG;
    const c = Math.cos(t);
    const n = Math.sin(t);
    const x = local[0] * s;
    const z = local[2] * s;
    // rotation about +Y by t (left-handed, like Babylon): x' = x cos + z sin, z' = -x sin + z cos
    return [frame.pos[0] + x * c + z * n, frame.pos[1] + local[1] * s, frame.pos[2] - x * n + z * c];
}

/** The inverse of toWorld */
export function toLocal(frame: { pos: Vec3; yaw: number; scale?: number }, world: Vec3): Vec3 {
    const s = frame.scale ?? 1;
    const t = frame.yaw * DEG;
    const c = Math.cos(t);
    const n = Math.sin(t);
    const x = world[0] - frame.pos[0];
    const z = world[2] - frame.pos[2];
    return [(x * c - z * n) / s, (world[1] - frame.pos[1]) / s, (x * n + z * c) / s];
}

/** A point with its furniture applied: where she goes, and which way she faces, in the room */
export interface ResolvedPoint {
    id: string;
    name: string;
    kind: PointKind;
    pos: Vec3;
    yaw: number;
    box: PointBox;
    motion: string | null;
    /** The piece of furniture it belongs to (a violin point: the violin she picks up) */
    furniture?: string | null;
}

export function resolvePoint(p: InteractionPoint, layout: Pick<RoomLayout, "furniture">): ResolvedPoint {
    const f = p.furniture ? layout.furniture.find((x) => x.id === p.furniture) : undefined;
    const pos = f ? toWorld(f, p.pos) : ([...p.pos] as Vec3);
    const yaw = f ? wrap180(p.yaw + f.yaw) : p.yaw;
    return { id: p.id, name: p.name, kind: p.kind, pos, yaw, box: p.box, motion: p.motion, furniture: f ? f.id : null };
}

/** How far in front of a point she stands before she sits down */
export const APPROACH_DISTANCE: Record<PointKind, number> = { sit: 7, piano: 7, violin: 0, lie: 3, window: 0, stand: 0, custom: 0 };

/**
 * Where she may stand before she settles into a point, best first (the home picks the first she can walk to;
 * the nav mesh may move it a little). A sofa from the front, a piano bench from behind (the keys are in front
 * of her), a bed from either side or its foot end.
 */
export function approachSpots(p: { kind: PointKind; pos: Vec3; yaw: number; box?: PointBox }, distance?: number): Vec3[] {
    const d = distance ?? APPROACH_DISTANCE[p.kind];
    if (p.kind === "lie") {
        const box = p.box ?? defaultBox("lie");
        const side = box.size[0] / 2 + d;
        // the foot end of the bed is in front of her (her head goes behind her when she lies back)
        const foot = box.size[2] / 2 - box.offset[2] + d;
        return [
            toWorld(p, [side, 0, 0]),
            toWorld(p, [-side, 0, 0]),
            toWorld(p, [0, 0, -foot])
        ];
    }
    const [fx, fz] = forward(p.yaw);
    const sign = p.kind === "piano" ? -1 : 1;
    return [[p.pos[0] + fx * d * sign, p.pos[1], p.pos[2] + fz * d * sign]];
}

/** The first of approachSpots */
export function approachSpot(p: { kind: PointKind; pos: Vec3; yaw: number; box?: PointBox }): Vec3 {
    return approachSpots(p)[0]!;
}

/**
 * Where a ray first enters a point's click box, as a distance along the ray (null = misses).
 * The box is oriented with the point (its yaw).
 */
export function rayHitsBox(origin: Vec3, dir: Vec3, p: { pos: Vec3; yaw: number; box: PointBox }): number | null {
    // into the box's frame: centred at the box, axes along the point's yaw
    const centre = toWorld({ pos: p.pos, yaw: p.yaw }, p.box.offset);
    const o = toLocal({ pos: centre, yaw: p.yaw }, origin);
    const tip = toLocal({ pos: centre, yaw: p.yaw }, [origin[0] + dir[0], origin[1] + dir[1], origin[2] + dir[2]]);
    const d: Vec3 = [tip[0] - o[0], tip[1] - o[1], tip[2] - o[2]];
    let tMin = -Infinity;
    let tMax = Infinity;
    for (let i = 0; i < 3; i++) {
        const half = p.box.size[i]! / 2;
        if (Math.abs(d[i]!) < 1e-9) {
            if (o[i]! < -half || o[i]! > half) return null;
            continue;
        }
        let t1 = (-half - o[i]!) / d[i]!;
        let t2 = (half - o[i]!) / d[i]!;
        if (t1 > t2) [t1, t2] = [t2, t1];
        tMin = Math.max(tMin, t1);
        tMax = Math.min(tMax, t2);
        if (tMin > tMax) return null;
    }
    if (tMax < 0) return null;
    return Math.max(0, tMin);
}

/** Distance along a ray to where it passes within `radius` of the segment a–b (a capsule), or null */
export function rayHitsCapsule(origin: Vec3, dir: Vec3, a: Vec3, b: Vec3, radius: number): number | null {
    // sample the closest approach between the ray and the segment
    const len = Math.hypot(dir[0], dir[1], dir[2]) || 1;
    const u: Vec3 = [dir[0] / len, dir[1] / len, dir[2] / len];
    const v: Vec3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const w: Vec3 = [origin[0] - a[0], origin[1] - a[1], origin[2] - a[2]];
    const dot = (p: Vec3, q: Vec3): number => p[0] * q[0] + p[1] * q[1] + p[2] * q[2];
    const A = 1;
    const B = dot(u, v);
    const C = dot(v, v);
    const D = dot(u, w);
    const E = dot(v, w);
    const den = A * C - B * B;
    let s = den > 1e-9 ? (B * E - C * D) / den : 0; // along the ray
    let t = den > 1e-9 ? (A * E - B * D) / den : C > 0 ? E / C : 0; // along the segment
    t = Math.min(1, Math.max(0, t));
    s = Math.max(0, dot(u, [a[0] + v[0] * t - origin[0], a[1] + v[1] * t - origin[1], a[2] + v[2] * t - origin[2]]));
    const p: Vec3 = [origin[0] + u[0] * s, origin[1] + u[1] * s, origin[2] + u[2] * s];
    const q: Vec3 = [a[0] + v[0] * t, a[1] + v[1] * t, a[2] + v[2] * t];
    const dist = Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
    return dist <= radius ? s / len : null;
}

// ---------- what she does on her own ----------

/** How much she likes each kind of furniture at an hour of the day */
export function kindWeight(kind: PointKind, hour: number): number {
    const night = hour >= 22 || hour < 6;
    const afternoon = hour >= 13 && hour < 18;
    const morning = hour >= 6 && hour < 11;
    switch (kind) {
        case "lie":
            return night ? 4 : morning ? 0.3 : 0.5;
        case "window":
            return night ? 3 : 1;
        case "piano":
            return afternoon ? 4 : night ? 0.5 : 1;
        case "violin":
            return afternoon || night ? 2 : 1;
        case "sit":
            return afternoon ? 1.5 : 1;
        case "stand":
            return 0.8;
        default:
            return 1;
    }
}

/** The next point she goes to on her own: weighted by the hour, never the one she is at (null = nowhere to go) */
export function pickAutonomous<T extends { id: string; kind: PointKind }>(points: T[], hour: number, currentId: string | null, rand: () => number = Math.random): T | null {
    const options = points.filter((p) => p.id !== currentId);
    const weights = options.map((p) => kindWeight(p.kind, hour));
    const total = weights.reduce((a, b) => a + b, 0);
    if (total <= 0) return null;
    let r = rand() * total;
    for (let i = 0; i < options.length; i++) {
        r -= weights[i]!;
        if (r < 0) return options[i]!;
    }
    return options[options.length - 1] ?? null;
}

/** What she is doing, for the chat ("你现在在家里的「…」") */
export function placeText(roomName: string, state: { phase: string; point: { name: string; kind: PointKind } | null; target: { name: string } | null }): string {
    const room = roomName || "房间";
    if (state.phase === "walk" && state.target) return `${room}，正走向${state.target.name}`;
    if (state.point && (state.phase === "hold" || state.phase === "enter")) return `${room}，${kindInfo(state.point.kind).doing.replace("{name}", state.point.name)}`;
    return `${room}，站在房间里`;
}
