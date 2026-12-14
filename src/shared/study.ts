// The study (书房): a room rendered ahead of time in Blender, with her drawn live on top of it. Blender writes
// "<scene>.study.json" next to its pictures (tools/blender/study_export.py): for each camera the background
// pictures (one per lighting: night, day …), the cameras themselves, the lights, where her seat and her desk are,
// and simple stand-ins for the furniture she sits behind (they hide her legs and catch her shadow).
// The file keeps Blender's own units (metres, Z up, right-handed); the app works in MMD units (1 = 8 cm), Y up,
// left-handed: the same turn Babylon's glTF loader gives a glTF exported from Blender.
// Pure (no Babylon), so the tests can check it.
// .ts extensions: the Node test runner loads these files directly
import { METERS_TO_MMD, yawToward } from "./home.ts";
import { SKY_PHASES, type SkyPhase, type SkyPlace } from "./sky.ts";

export { STUDY_FILE } from "./home.ts";
export const STUDY_VERSION = 1;

export type V3 = [number, number, number];
/** A Blender matrix_world, row by row (16 numbers) */
export type M4 = number[];

// ---------- Blender space → the app's space ----------

/** A point in Blender (metres, Z up) to the app (MMD units, Y up, left-handed) */
export function blenderPoint(p: V3): V3 {
    const u = METERS_TO_MMD;
    return [-p[0] * u, p[2] * u, -p[1] * u];
}

/** A direction in Blender to the app (no scaling) */
export function blenderDir(d: V3): V3 {
    return [-d[0], d[2], -d[1]];
}

export function matPoint(m: M4, p: V3): V3 {
    return [
        m[0]! * p[0] + m[1]! * p[1] + m[2]! * p[2] + m[3]!,
        m[4]! * p[0] + m[5]! * p[1] + m[6]! * p[2] + m[7]!,
        m[8]! * p[0] + m[9]! * p[1] + m[10]! * p[2] + m[11]!
    ];
}

export function matDir(m: M4, d: V3): V3 {
    return [m[0]! * d[0] + m[1]! * d[1] + m[2]! * d[2], m[4]! * d[0] + m[5]! * d[1] + m[6]! * d[2], m[8]! * d[0] + m[9]! * d[1] + m[10]! * d[2]];
}

export function norm(v: V3): V3 {
    const l = Math.hypot(v[0], v[1], v[2]);
    return l > 1e-12 ? [v[0] / l, v[1] / l, v[2] / l] : [0, 0, 0];
}

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

// ---------- the file ----------

export type SensorFit = "AUTO" | "HORIZONTAL" | "VERTICAL";

export interface StudyCamera {
    matrix: M4;
    /** Focal length, mm */
    lens: number;
    sensorWidth: number;
    sensorHeight: number;
    sensorFit: SensorFit;
    /** With depth of field: how far it is focused (metres along its view) and its f-stop; without: everything sharp */
    focus?: number;
    fstop?: number;
}

export interface StudyPlate {
    /** Which lighting it shows (a variant id) */
    variant: string;
    /** Relative to the .study.json: a picture (still) or a video (a seamless loop) */
    file: string;
    /**
     * A small grey picture of the same view (relative to the .study.json): how much of the light at each spot
     * comes straight from `shareLight`, the light that lights her most there. Her shadow on the stand-ins takes
     * away just that much. null: worked out from the lamp's distance.
     */
    share: string | null;
    shareLight: string | null;
    /**
     * The night lights of this view in this lighting, one picture per group, on black (relative): the app adds
     * them over the plate as far as each group is on (the roof terrace's town lights). Absent: none.
     */
    lights?: string[];
}

export interface StudyView {
    id: string;
    name: string;
    camera: StudyCamera;
    /** Size the pictures were rendered at, in pixels */
    width: number;
    height: number;
    plates: StudyPlate[];
    /** A picture of what is where (relative): red the sea, green the sky, blue anything far off; null = none */
    mask: string | null;
}

export interface StudyVariant {
    id: string;
    name: string;
    /** Hours of the day it is shown, [from, to) on a 24-hour clock (may wrap past midnight); null = any time */
    hours: [number, number] | null;
    /** The world's colour (ambient light), linear RGB × strength */
    ambient: V3;
    /**
     * How bright a mid-grey ball where her chest is looks in this lighting's picture (0..1, as shown); null = not
     * measured. Her light follows it: the lighting where the ball is brightest lights her fully, a darker one less.
     */
    grey: number | null;
    /** How loud each of the room's sounds is in this lighting (a `sounds.room` id → 0..1); missing = silent */
    sounds: Record<string, number>;
    /**
     * A lighting for a moment rather than an hour: "asleep" = the lamps out while she sleeps (at night, in place
     * of the night's own lighting). null = by the hours.
     */
    when: VariantWhen | null;
    /**
     * Outdoors: which light of day it is (dawn, day, golden hour, blue hour, night). A room whose lightings say it
     * picks one by where the sun really is, not by the clock. null = by the hours.
     */
    phase?: SkyPhase | null;
    /** "rain": shown while it rains (in its phase); null = dry weather */
    weather?: "rain" | null;
    /**
     * The same hours with the room steamed up (the shower running a while: misted glass and mirror, a haze): shown
     * in place of the plain one while the room is steamy, faded in and out slowly
     */
    steam?: boolean;
    /** Outdoors: the whole sky round the terrace in this lighting, for its clouds to drift (null: they stay as rendered) */
    sky?: StudySky | null;
}

/**
 * A lighting's whole sky (study_export.py renders it from the room's world): an equirectangular picture, straight
 * up at its top row, all round the room across it (its middle looks along the room's +X, its edges along -X: the
 * bearing in the room, atan2(y, x), is π - 2πu), from `lat[0]` to `lat[1]` degrees up. `sun`: where its sun (or its brightest glow) is, a unit
 * room direction, when there is one in it
 */
export interface StudySky {
    file: string;
    lat: [number, number];
    sun: V3 | null;
}

export const VARIANT_WHEN = ["asleep"] as const;
export type VariantWhen = (typeof VARIANT_WHEN)[number];

export type StudyLightType = "POINT" | "SPOT" | "SUN" | "AREA";

export interface StudyLight {
    name: string;
    type: StudyLightType;
    /** Only on in this lighting; null = always on */
    variant: string | null;
    matrix: M4;
    /** Linear RGB */
    color: V3;
    /** Watts (point, spot, area) or W/m² (sun) */
    energy: number;
    /** Spot: full cone angle (radians) and how soft its edge is (0..1) */
    spotSize: number;
    spotBlend: number;
    /** Size of the light (metres): soft shadows */
    radius: number;
}

/** Spots the scene marks with empties: her seat (required), her desk, the window, … */
export interface StudyAnchor {
    matrix: M4;
}

/**
 * What kind of room: her study (书房), her bedroom (卧室: a dressing table as her desk, and her bed), her washroom
 * (洗漱间: she stands at the basin, and showers behind frosted glass; no seat), her roof terrace (观景台: a bench and
 * a little table as her desk, the balustrade she leans on, the sea and the town)
 */
export type RoomKind = "study" | "bedroom" | "washroom" | "deck";
export const ROOM_KINDS: Record<RoomKind, { label: string; desk: string }> = {
    study: { label: "书房", desk: "书桌" },
    bedroom: { label: "卧室", desk: "梳妆台" },
    washroom: { label: "洗漱间", desk: "洗手台" },
    deck: { label: "观景台", desk: "长椅" }
};
const isRoomKind = (v: unknown): v is RoomKind => typeof v === "string" && Object.hasOwn(ROOM_KINDS, v);

export interface StudyScene {
    version: number;
    name: string;
    kind: RoomKind;
    views: StudyView[];
    variants: StudyVariant[];
    lights: StudyLight[];
    anchors: Record<string, StudyAnchor>;
    /** Stand-ins for the furniture (glTF, relative): hide her behind them, catch her shadow */
    proxies: string | null;
    /**
     * Which stand-in faces her shadow darkens. "stacked": every one it falls on, the hidden ones too when they are
     * drawn first (a box's top is as dark as two, boxes one on another go black). "nearest": only the face the
     * camera sees, as dark as a box's top has been: for rooms whose stand-ins are more than plain boxes side by side
     * (copies of what stands on a table, a table top on its frame)
     */
    proxyShadow: "stacked" | "nearest";
    /** Things she picks up or touches, drawn live (glTF, relative): 笔, 书, 杯子 … */
    props: string | null;
    /** The light where those things rest, measured in the room (none: they are lit as she is) */
    propLight: StudyPropLight[];
    /** Height of the floor (Blender z, metres) */
    floor: number;
    /** What the room sounds like, and the sounds of what she does; null = a quiet room */
    sounds: StudySounds | null;
    /**
     * The names of the objects in it (Blender's, without .001), for what she is told is in the room
     * (shared/roomAbout.ts); absent in a file exported before
     */
    things?: string[];
}

/**
 * The light where one of her things rests, measured when the room was rendered (study_export.py, thing_light): how
 * a small matt white cube there (it reflects 80 %) looks on each of its sides, as shown (linear, 0..1)
 */
export interface StudyPropLight {
    /** The thing's name in the room (its object in Blender, its node in the props file) */
    name: string;
    /** The middle of the thing where it rests (Blender space) */
    at: V3;
    /** By lighting (a variant id) */
    lights: Record<string, StudyPropLighting>;
}

export interface StudyPropLighting {
    /** The lamp that lights that spot most (null: none reaches it) */
    key: string | null;
    /** The cube's sides +x, -x, +y, -y, +z, -z (Blender's axes) with all the light, and with that lamp off */
    all: V3[];
    rest: V3[] | null;
}

// ---------- sounds ----------

/**
 * The sounds of what she does at her desk: the pen on the paper (a recording of writing, played while her pen moves
 * on the page), a page turned, the cup lifted off its saucer and put back, a sip, her fingers tapping the desk, the
 * book taken up and laid down, the clock striking the hour (one stroke of its bell: it is struck as many times as
 * the hour); in the washroom, the shower running behind its glass (looped while it runs, in place of the water the
 * app makes itself)
 */
export const HER_SOUNDS = ["pen", "page", "cupUp", "cupDown", "sip", "tap", "bookUp", "bookDown", "chime", "shower"] as const;
export type HerSound = (typeof HER_SOUNDS)[number];

export interface StudySounds {
    /**
     * The room's own sounds, looped (rain on the window, the clock ticking, the sea…): files relative to the
     * .study.json and how loud each is at most (0..1). Each lighting says how much of each it has.
     */
    room: Record<string, { file: string; gain: number; label: string }>;
    /** Hers: one or more recordings of each (one is picked at random); none of one = it makes no sound */
    her: Partial<Record<HerSound, string[]>>;
    /**
     * Folders the room brings for music and for your own sounds, used until you pick your own: relative to the
     * .study.json (they may lie outside its folder), whole paths, or from ~; null = none
     */
    music: string | null;
    mine: string | null;
    /**
     * Bells for a focus starting and ending, by name (a game's timer bells, say): a recording of each; the one you
     * pick rings instead of the clock (a set without an end rings its start for both)
     */
    bells: Record<string, { start: string; end: string | null }>;
}

/**
 * Her sounds as the mixer shows them, each on its own slider ("her:<id>" in the mix; left out = as loud as
 * recorded): the cup lifted and put back are one, and so are the book taken up and laid down. The clock striking
 * the hour is the room's, but one of these too; the bell (a focus starting or ending) is not a recording of hers
 */
export const HER_MIX: readonly { id: string; label: string; kinds: readonly HerSound[] }[] = [
    { id: "pen", label: "写字", kinds: ["pen"] },
    { id: "page", label: "翻页", kinds: ["page"] },
    { id: "cup", label: "杯子", kinds: ["cupUp", "cupDown"] },
    { id: "sip", label: "喝茶", kinds: ["sip"] },
    { id: "tap", label: "敲桌子", kinds: ["tap"] },
    { id: "book", label: "拿书放书", kinds: ["bookUp", "bookDown"] },
    { id: "chime", label: "整点钟声", kinds: ["chime"] },
    { id: "shower", label: "淋浴水声", kinds: ["shower"] }
];
/** The bell's key in the mix */
export const BELL_MIX = "her:bell";
/** The bell that is the room's clock (or, with no clock, a soft bell of the app's own) */
export const CLOCK_BELL = "钟声";

/** The bell that rings for this room: the one picked, else the room's first set of bells, else the clock */
export function bellOf(sounds: StudySounds | null, picked: string | null): string {
    const names = Object.keys(sounds?.bells ?? {});
    if (picked && (picked === CLOCK_BELL || names.includes(picked))) return picked;
    return names[0] ?? CLOCK_BELL;
}

/** The mix key of one of her sounds */
export function herMixKey(kind: HerSound): string {
    return `her:${HER_MIX.find((g) => g.kinds.includes(kind))?.id ?? kind}`;
}

/** The names her spots go by (an empty called 座位 or seat …) */
export const ANCHORS = {
    seat: ["座位", "seat"],
    desk: ["书桌", "桌面", "desk"],
    window: ["窗", "窗边", "window"],
    you: ["你", "you"],
    /** Where her hips lie on the bed (on the bedding), the empty's -Y towards her feet */
    bed: ["床", "bed"],
    /** The middle of the pillow, where her head rests */
    pillow: ["枕头", "pillow"],
    /** Sitting on the edge of the bed, facing the empty's -Y */
    bedside: ["床边", "bedside"],
    /** A washroom: where she stands at the basin (on the floor, facing the empty's -Y), the bowl's middle at its rim */
    sink: ["洗手台", "sink"],
    basin: ["水池", "basin"],
    /** Where she stands under the shower (on its tray), and the shower head */
    shower: ["淋浴", "shower"],
    showerhead: ["花洒", "showerhead"],
    /** The towel on its rail */
    towel: ["毛巾", "towel"],
    /** Where she stands at a balustrade (on the floor), facing out down the empty's -Y */
    rail: ["栏杆", "rail"],
    /** The top of the balustrade in front of her there (her forearms rest on it) */
    railTop: ["扶手", "railing"],
    /**
     * A study she gets up in (on the floor, facing each empty's -Y): beside her chair, where she gets up and sits
     * down again; in front of the window (the sill's front edge); at the gramophone (its tone arm, crank and record,
     * which she reaches for and looks at, and the top of what it stands on, at its front edge, where her other hand
     * rests); where she plays her violin, and the cradle of its stand where it rests
     */
    up: ["起身", "get up"],
    sill: ["窗前", "by the window"],
    sillTop: ["窗台", "windowsill"],
    gramophone: ["唱片机", "gramophone"],
    toneArm: ["唱臂", "tone arm"],
    crank: ["摇柄", "crank"],
    record: ["唱片", "record"],
    cabinetEdge: ["柜沿", "cabinet edge"],
    violin: ["小提琴", "violin"],
    cradle: ["琴托", "violin rest"]
} as const;
export type AnchorName = keyof typeof ANCHORS;

export function anchorOf(scene: Pick<StudyScene, "anchors">, name: AnchorName): StudyAnchor | null {
    for (const n of ANCHORS[name]) {
        const a = scene.anchors[n];
        if (a) return a;
    }
    return null;
}

/**
 * Her way from where she gets up to a spot (the mark's name, 唱片机 …): the turns marked "路·<name>·<n>" in order of n
 * (app space); none = straight there
 */
export function routeOf(scene: Pick<StudyScene, "anchors">, place: string): V3[] {
    const prefix = `路·${place}·`;
    return Object.entries(scene.anchors)
        .filter(([n]) => n.startsWith(prefix) && Number.isFinite(Number(n.slice(prefix.length))))
        .sort(([a], [b]) => Number(a.slice(prefix.length)) - Number(b.slice(prefix.length)))
        .map(([, a]) => blenderPoint(matPoint(a.matrix, [0, 0, 0])));
}

/** What can be seen from the room, marked "景_<name>" (the lighthouse, the bell tower …): name and where (app space) */
export function sightsOf(scene: Pick<StudyScene, "anchors">): { name: string; pos: V3 }[] {
    return Object.entries(scene.anchors)
        .filter(([n]) => n.startsWith("景_") && n.length > 2)
        .map(([n, a]) => ({ name: n.slice(2), pos: blenderPoint(matPoint(a.matrix, [0, 0, 0])) }));
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);
const num = (v: unknown, fallback: number, min = -Infinity, max = Infinity): number => {
    const n = typeof v === "number" ? v : NaN;
    return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
};
const vec3 = (v: unknown, fallback: V3): V3 =>
    Array.isArray(v) && v.length === 3 && v.every((x) => typeof x === "number" && Number.isFinite(x)) ? (v as V3) : fallback;
/** Six colours (a cube's sides), each channel 0..1 */
const sides6 = (v: unknown): V3[] | null =>
    Array.isArray(v) && v.length === 6 && v.every((c) => Array.isArray(c) && c.length === 3 && c.every((x) => typeof x === "number" && Number.isFinite(x)))
        ? (v as number[][]).map((c) => c.map((x) => Math.min(1, Math.max(0, x))) as V3)
        : null;
const mat = (v: unknown): M4 | null => (Array.isArray(v) && v.length === 16 && v.every((x) => typeof x === "number" && Number.isFinite(x)) ? [...(v as number[])] : null);
/** A file inside the scene's folder: relative, no going up out of it */
const relFile = (v: unknown): string | null => {
    const s = str(v);
    if (!s) return null;
    const f = s.replace(/\\/g, "/");
    if (f.startsWith("/") || /^[a-z]:/i.test(f) || f.split("/").includes("..")) return null;
    return f;
};

/** A lighting's whole sky, or null when it has none it can use */
function skyOf(v: unknown): StudySky | null {
    if (!isObj(v)) return null;
    const file = relFile(v["file"]);
    const l = v["lat"];
    const lat: [number, number] =
        Array.isArray(l) && l.length === 2 && l.every((x) => typeof x === "number" && Number.isFinite(x)) ? [Math.max(-90, l[0] as number), Math.min(90, l[1] as number)] : [-5, 90];
    if (!file || lat[1] - lat[0] < 10) return null;
    const s = vec3(v["sun"], [0, 0, 0]);
    const len = Math.hypot(s[0], s[1], s[2]);
    return { file, lat, sun: len > 0.5 ? [s[0] / len, s[1] / len, s[2] / len] : null };
}

export type StudyParse = { scene: StudyScene; warnings: string[] } | { error: string };

/** Reads a .study.json; an error (in words, for her to say) when it cannot be used */
export function parseStudy(raw: unknown): StudyParse {
    if (!isObj(raw)) return { error: "书房文件不是有效的 JSON。" };
    const version = num(raw["version"], 0);
    if (version > STUDY_VERSION) return { error: "书房文件是新版本导出的，请先更新程序。" };
    const warnings: string[] = [];

    const variants: StudyVariant[] = [];
    if (Array.isArray(raw["variants"])) {
        for (const v of raw["variants"]) {
            if (!isObj(v)) continue;
            const id = str(v["id"]);
            if (!id || variants.some((x) => x.id === id)) continue;
            const h = v["hours"];
            const hours: [number, number] | null =
                Array.isArray(h) && h.length === 2 && h.every((x) => typeof x === "number" && Number.isFinite(x))
                    ? [((Math.round(h[0] as number) % 24) + 24) % 24, ((Math.round(h[1] as number) % 24) + 24) % 24]
                    : null;
            const grey = typeof v["grey"] === "number" && Number.isFinite(v["grey"]) && v["grey"] > 0 ? Math.min(1, v["grey"]) : null;
            const sounds: Record<string, number> = {};
            if (isObj(v["sounds"])) for (const [k, x] of Object.entries(v["sounds"])) if (typeof x === "number" && Number.isFinite(x) && x > 0) sounds[k] = Math.min(1, x);
            const when = (VARIANT_WHEN as readonly string[]).includes(v["when"] as string) ? (v["when"] as VariantWhen) : null;
            const phase = (SKY_PHASES as readonly string[]).includes(v["phase"] as string) ? (v["phase"] as SkyPhase) : null;
            const weather = v["weather"] === "rain" ? "rain" : null;
            const steam = v["steam"] === true;
            const sky = skyOf(v["sky"]);
            variants.push({ id, name: str(v["name"]) ?? id, hours: when ? null : hours, ambient: vec3(v["ambient"], [0.05, 0.05, 0.06]), grey, sounds, when, phase, weather, steam, ...(sky ? { sky } : {}) });
        }
    }

    const views: StudyView[] = [];
    if (Array.isArray(raw["views"])) {
        for (const v of raw["views"]) {
            if (!isObj(v)) continue;
            const id = str(v["id"]);
            const c = v["camera"];
            const matrix = isObj(c) ? mat(c["matrix"]) : null;
            if (!id || !isObj(c) || !matrix || views.some((x) => x.id === id)) continue;
            const fit = c["sensorFit"];
            const plates: StudyPlate[] = [];
            if (Array.isArray(v["plates"])) {
                for (const p of v["plates"]) {
                    if (!isObj(p)) continue;
                    const file = relFile(p["file"]);
                    const variant = str(p["variant"]) ?? variants[0]?.id ?? "default";
                    const share = relFile(p["share"]);
                    const shareLight = share ? str(p["shareLight"]) : null;
                    const lights = Array.isArray(p["lights"]) ? p["lights"].map(relFile).filter((f): f is string => !!f) : [];
                    if (file && !plates.some((x) => x.variant === variant)) plates.push({ variant, file, share: shareLight ? share : null, shareLight, ...(lights.length ? { lights } : {}) });
                }
            }
            if (!plates.length) {
                warnings.push(`机位「${str(v["name"]) ?? id}」没有画面，跳过了。`);
                continue;
            }
            views.push({
                id,
                name: str(v["name"]) ?? id,
                camera: {
                    matrix,
                    lens: num(c["lens"], 50, 1, 5000),
                    sensorWidth: num(c["sensorWidth"], 36, 1, 500),
                    sensorHeight: num(c["sensorHeight"], 24, 1, 500),
                    sensorFit: fit === "HORIZONTAL" || fit === "VERTICAL" ? fit : "AUTO",
                    ...(typeof c["focus"] === "number" && typeof c["fstop"] === "number" && c["focus"] > 0 && c["fstop"] > 0 ? { focus: c["focus"], fstop: c["fstop"] } : {})
                },
                width: Math.round(num(v["width"], 1920, 16, 16384)),
                height: Math.round(num(v["height"], 1080, 16, 16384)),
                plates,
                mask: relFile(v["mask"])
            });
        }
    }
    if (!views.length) return { error: "书房文件里没有机位（Blender 里要有相机，并且渲好了画面）。" };
    // every lighting a plate names is a variant, even when the file did not list it
    for (const v of views) {
        for (const p of v.plates) {
            if (!variants.some((x) => x.id === p.variant)) variants.push({ id: p.variant, name: p.variant, hours: null, ambient: [0.05, 0.05, 0.06], grey: null, sounds: {}, when: null, steam: false });
        }
    }

    const lights: StudyLight[] = [];
    if (Array.isArray(raw["lights"])) {
        for (const l of raw["lights"]) {
            if (!isObj(l)) continue;
            const type = l["type"];
            const matrix = mat(l["matrix"]);
            if ((type !== "POINT" && type !== "SPOT" && type !== "SUN" && type !== "AREA") || !matrix) continue;
            const variant = str(l["variant"]);
            lights.push({
                name: str(l["name"]) ?? type,
                type,
                variant: variant && variants.some((x) => x.id === variant) ? variant : null,
                matrix,
                color: vec3(l["color"], [1, 1, 1]),
                energy: num(l["energy"], 10, 0),
                spotSize: num(l["spotSize"], Math.PI / 4, 0.01, Math.PI),
                spotBlend: num(l["spotBlend"], 0.15, 0, 1),
                radius: num(l["radius"], 0.1, 0)
            });
        }
    }

    const propLight: StudyPropLight[] = [];
    if (Array.isArray(raw["propLight"])) {
        for (const t of raw["propLight"]) {
            if (!isObj(t) || !isObj(t["lights"])) continue;
            const name = str(t["name"]);
            const at = vec3(t["at"], [NaN, NaN, NaN]);
            if (!name || Number.isNaN(at[0]) || propLight.some((x) => x.name === name)) continue;
            const by: Record<string, StudyPropLighting> = {};
            for (const [id, m] of Object.entries(t["lights"])) {
                const all = isObj(m) ? sides6(m["all"]) : null;
                if (!isObj(m) || !all || !variants.some((x) => x.id === id)) continue;
                // the lamp it was measured without has to be one of the room's (else: all its light as measured, no lamp)
                const rest = sides6(m["rest"]);
                const named = rest ? str(m["key"]) : null;
                const key = named && lights.some((l) => l.name === named) ? named : null;
                by[id] = { key, all, rest: key ? rest : null };
            }
            if (Object.keys(by).length) propLight.push({ name, at: [at[0], at[1], at[2]], lights: by });
        }
    }

    const anchors: Record<string, StudyAnchor> = {};
    if (isObj(raw["anchors"])) {
        for (const [name, a] of Object.entries(raw["anchors"])) {
            const matrix = isObj(a) ? mat(a["matrix"]) : null;
            if (matrix) anchors[name] = { matrix };
        }
    }
    const kind: RoomKind = isRoomKind(raw["kind"])
        ? raw["kind"]
        : anchorOf({ anchors }, "sink") && !anchorOf({ anchors }, "seat")
          ? "washroom"
          : anchorOf({ anchors }, "bed")
            ? "bedroom"
            : anchorOf({ anchors }, "rail")
              ? "deck"
              : "study";
    if (kind === "washroom") {
        // she stands here: the basin is her place, as a seat is in the other rooms
        if (!anchorOf({ anchors }, "sink")) return { error: "洗漱间文件里没有标洗手台（Blender 里放一个叫「洗手台」的空物体，在她站的地方）。" };
        if (!anchorOf({ anchors }, "shower")) warnings.push("洗漱间文件里没有标淋浴（叫「淋浴」的空物体），她只会在洗手台前。");
    } else {
        if (!anchorOf({ anchors }, "seat")) return { error: "书房文件里没有标她的座位（Blender 里放一个叫「座位」的空物体）。" };
        if (!anchorOf({ anchors }, "desk")) warnings.push("没有标书桌（叫「书桌」的空物体），按座位前面 45 厘米、75 厘米高来算。");
    }
    if (kind === "bedroom" && !anchorOf({ anchors }, "bed")) warnings.push("卧室文件里没有标床（叫「床」的空物体），她只会在梳妆台前。");
    if (kind === "deck" && !anchorOf({ anchors }, "rail")) warnings.push("观景台文件里没有标栏杆（叫「栏杆」的空物体），她只会坐在长椅上。");
    return {
        scene: {
            version: version || STUDY_VERSION,
            name: str(raw["name"]) ?? ROOM_KINDS[kind].label,
            kind,
            views,
            variants,
            lights,
            anchors,
            proxies: relFile(raw["proxies"]),
            proxyShadow: raw["proxyShadow"] === "nearest" ? "nearest" : "stacked",
            props: relFile(raw["props"]),
            propLight,
            floor: num(raw["floor"], 0),
            sounds: parseSounds(raw["sounds"], warnings),
            ...(Array.isArray(raw["things"]) ? { things: (raw["things"] as unknown[]).filter((t): t is string => typeof t === "string" && !!t).slice(0, 2000) } : {})
        },
        warnings
    };
}

/** What the room's sounds are called in the mixer, when the room file does not say */
const ROOM_SOUND_NAMES: Record<string, string> = {
    rain: "雨",
    clock: "钟",
    sea: "海浪",
    waves: "海浪",
    gulls: "海鸥",
    birds: "清晨的鸟",
    evening: "傍晚的鸟和虫",
    insects: "虫鸣",
    crickets: "蟋蟀",
    wind: "风",
    fire: "壁炉",
    fireplace: "壁炉",
    thunder: "雷",
    cafe: "咖啡馆",
    city: "街上",
    night: "夜里"
};

function parseSounds(raw: unknown, warnings: string[]): StudySounds | null {
    if (!isObj(raw)) return null;
    const room: StudySounds["room"] = {};
    if (isObj(raw["room"])) {
        for (const [id, v] of Object.entries(raw["room"])) {
            const file = relFile(isObj(v) ? v["file"] : v);
            if (!file) {
                warnings.push(`房间的声音「${id}」没有文件，跳过了。`);
                continue;
            }
            const label = isObj(v) ? str(v["label"]) : null;
            room[id] = { file, gain: isObj(v) ? num(v["gain"], 1, 0, 1) : 1, label: label ?? ROOM_SOUND_NAMES[id.toLowerCase()] ?? id };
        }
    }
    const her: StudySounds["her"] = {};
    if (isObj(raw["her"])) {
        for (const kind of HER_SOUNDS) {
            const v = raw["her"][kind];
            const files = (Array.isArray(v) ? v : [v]).map(relFile).filter((f): f is string => !!f);
            if (files.length) her[kind] = files;
        }
    }
    const music = str(raw["music"]);
    const mine = str(raw["mine"]);
    const bells: StudySounds["bells"] = {};
    if (isObj(raw["bells"])) {
        for (const [name, v] of Object.entries(raw["bells"]).slice(0, 12)) {
            const start = relFile(isObj(v) ? v["start"] : v);
            if (!start || name === CLOCK_BELL) {
                warnings.push(`提示铃「${name}」没有文件，跳过了。`);
                continue;
            }
            bells[name] = { start, end: isObj(v) ? relFile(v["end"]) : null };
        }
    }
    return Object.keys(room).length || Object.keys(her).length || music || mine || Object.keys(bells).length ? { room, her, music, mine, bells } : null;
}

/** How loud each of the room's sounds is in a lighting (its own level × the lighting's), only the ones it has */
export function roomSoundLevels(sounds: StudySounds | null, variant: StudyVariant | null): Record<string, number> {
    const out: Record<string, number> = {};
    if (!sounds || !variant) return out;
    for (const [id, level] of Object.entries(variant.sounds)) {
        const s = sounds.room[id];
        if (s && level > 0 && s.gain > 0) out[id] = level * s.gain;
    }
    return out;
}

// ---------- cameras ----------

/** Where a Blender camera is and where it looks, in the app's space */
export function cameraPose(cam: StudyCamera): { pos: V3; forward: V3; up: V3 } {
    const m = cam.matrix;
    // a Blender camera looks down its own -Z, with +Y up
    return {
        pos: blenderPoint(matPoint(m, [0, 0, 0])),
        forward: norm(blenderDir(matDir(m, [0, 0, -1]))),
        up: norm(blenderDir(matDir(m, [0, 1, 0])))
    };
}

/** The camera's vertical field of view (radians) for a picture of this size, the way Blender fits the sensor */
export function verticalFov(cam: StudyCamera, width: number, height: number): number {
    const aspect = width / height;
    const fit: SensorFit = cam.sensorFit === "AUTO" ? (width >= height ? "HORIZONTAL" : "VERTICAL") : cam.sensorFit;
    if (fit === "HORIZONTAL") {
        const h = 2 * Math.atan(cam.sensorWidth / 2 / cam.lens);
        return 2 * Math.atan(Math.tan(h / 2) / aspect);
    }
    // AUTO on a portrait picture uses the sensor width along the height; VERTICAL uses the sensor height
    const size = cam.sensorFit === "AUTO" ? cam.sensorWidth : cam.sensorHeight;
    return 2 * Math.atan(size / 2 / cam.lens);
}

export interface CoverFit {
    /** Part of the picture shown: texture coordinates are scale × uv + offset */
    scale: [number, number];
    offset: [number, number];
    /** The 3D camera's vertical field of view that matches what is shown (radians) */
    fov: number;
}

/**
 * The picture fills the window without black bars: a narrower window shows its middle (sides cut), a wider one
 * its middle band (top and bottom cut, so the 3D camera sees less up and down too).
 */
export function coverFit(plateW: number, plateH: number, viewW: number, viewH: number, vfov: number): CoverFit {
    const plate = plateW / plateH;
    const view = Math.max(1e-6, viewW) / Math.max(1e-6, viewH);
    if (view <= plate) {
        const sx = view / plate;
        return { scale: [sx, 1], offset: [(1 - sx) / 2, 0], fov: vfov };
    }
    const sy = plate / view;
    return { scale: [1, sy], offset: [0, (1 - sy) / 2], fov: 2 * Math.atan(Math.tan(vfov / 2) * sy) };
}

/** Where a point (app space) is in a view's picture: u from its left, v from its bottom (0..1); null = behind it */
export function plateUv(view: Pick<StudyView, "camera" | "width" | "height">, p: V3): [number, number] | null {
    const cam = cameraPose(view.camera);
    const d = sub(p, cam.pos);
    const z = dot(d, cam.forward);
    if (z <= 1e-6) return null;
    // the app's space is left-handed: right = up × forward
    const u = cam.up;
    const f = cam.forward;
    const right: V3 = [u[1] * f[2] - u[2] * f[1], u[2] * f[0] - u[0] * f[2], u[0] * f[1] - u[1] * f[0]];
    const t = Math.tan(verticalFov(view.camera, view.width, view.height) / 2);
    const aspect = view.width / view.height;
    return [(dot(d, right) / (z * t * aspect) + 1) / 2, (dot(d, cam.up) / (z * t) + 1) / 2];
}

/**
 * The view to show her in at a spot (`at`: her chest or her head there, or that and a few points round her body
 * there): the one you are on when it frames her and is not much farther away than the nearest that does, else the
 * nearest that frames her (a cut to the bed when she lies down, back to the desk when she gets up). None frames her:
 * the one you are on. The first point has to be well inside the picture; the others (her sides) inside it from left
 * to right, so a view with half of her past its edge does not count (above or below it is a close view's framing).
 */
export function viewFor<V extends Pick<StudyView, "camera" | "width" | "height">>(views: V[], at: V3 | V3[], current: V | null, keep = 1.6): V | null {
    const [first, ...rest] = isPoint(at) ? [at] : at;
    if (!first) return current ?? views[0] ?? null;
    const frames = (v: V): boolean => {
        const uv = plateUv(v, first);
        if (!uv || uv[0] <= 0.1 || uv[0] >= 0.9 || uv[1] <= 0.08 || uv[1] >= 0.92) return false;
        // a close view focused on another place: its picture is a blur where she is
        if (blurAt(v.camera, depthIn(v, first)) > HER_BLUR) return false;
        return rest.every((p) => {
            const q = plateUv(v, p);
            return !!q && q[0] > 0.02 && q[0] < 0.98;
        });
    };
    const dist = (v: V): number => {
        const d = sub(first, cameraPose(v.camera).pos);
        return Math.sqrt(dot(d, d));
    };
    const framing = views.filter(frames);
    if (!framing.length) return current ?? views[0] ?? null;
    const nearest = framing.reduce((a, b) => (dist(b) < dist(a) ? b : a));
    if (current && framing.includes(current) && dist(current) <= dist(nearest) * keep) return current;
    return nearest;
}

const isPoint = (a: V3 | V3[]): a is V3 => typeof a[0] === "number";

/** How far in front of a view's camera a point (app space) is, in metres */
function depthIn(view: Pick<StudyView, "camera">, p: V3): number {
    const cam = cameraPose(view.camera);
    return dot(sub(p, cam.pos), cam.forward) / METERS_TO_MMD;
}

/**
 * She is not shown in a picture more blurred than this where she is (a share of its width). The terrace's close view
 * of the balustrade is 0.5% blurred where she leans on it, and 1.8% at the bench across the terrace: there everything
 * in it but her (drawn sharp, and small) is out of focus.
 */
export const HER_BLUR = 0.012;

/** Whether she is in a view's picture (any of the points of her body, app space) where it is too blurred to show her */
export function blurredAtHer(view: Pick<StudyView, "camera" | "width" | "height">, at: V3[]): boolean {
    return at.some((p) => {
        const uv = plateUv(view, p);
        return !!uv && uv[0] > 0 && uv[0] < 1 && uv[1] > 0 && uv[1] < 1 && blurAt(view.camera, depthIn(view, p)) > HER_BLUR;
    });
}

/**
 * The view after `current` in the room's order (the 换个角度 button), passing over the ones whose picture is a blur
 * where she is; `current` again when there is no other.
 */
export function nextView<V extends Pick<StudyView, "camera" | "width" | "height">>(views: V[], current: V, at: V3[]): V {
    const i = views.indexOf(current);
    for (let k = 1; k < views.length; k++) {
        const v = views[(i + k) % views.length]!;
        if (!blurredAtHer(v, at)) return v;
    }
    return current;
}

export interface CropFit extends CoverFit {
    /** The view of the whole picture squeezed onto the part shown: clip x' = sx·x + tx·w, y' = sy·y + ty·w */
    clip: [number, number, number, number];
}

/**
 * A window showing part of the picture (the corner window: her and her desk): `height` of the picture's height
 * round `center` (u, v), as wide as the window's shape needs, moved (never shrunk below the window's shape) to
 * stay inside the picture. The 3D camera keeps the picture's own field of view and is cropped with it.
 */
export function cropFit(plateW: number, plateH: number, viewW: number, viewH: number, vfov: number, center: [number, number], height: number): CropFit {
    const plate = plateW / plateH;
    const view = Math.max(1e-6, viewW) / Math.max(1e-6, viewH);
    let h = Math.min(1, Math.max(0.05, height));
    let w = (h * view) / plate;
    if (w > 1) {
        h /= w;
        w = 1;
    }
    const u0 = Math.min(1 - w, Math.max(0, center[0] - w / 2));
    const v0 = Math.min(1 - h, Math.max(0, center[1] - h / 2));
    return { scale: [w, h], offset: [u0, v0], fov: vfov, clip: [1 / w, 1 / h, -(2 * u0 + w - 1) / w, -(2 * v0 + h - 1) / h] };
}

/**
 * The corner window's part of the picture: from the floor under her to a little above her head, with some room
 * round it, centred on her. Sitting, `at` is her seat and her head is about 85 cm above it; on her feet (`standing`:
 * the washroom's basin, the shower, the terrace's balustrade), `at` is the mark on the floor where she stands and
 * her head is about 1.75 m above it.
 */
export function cornerCrop(view: Pick<StudyView, "camera" | "width" | "height">, at: V3, floorY: number, standing = false): { center: [number, number]; height: number } {
    const U = METERS_TO_MMD;
    const head = plateUv(view, [at[0], at[1] + (standing ? 1.75 : 0.85) * U, at[2]]);
    const floor = plateUv(view, [at[0], Math.min(floorY, at[1]), at[2]]);
    const chest = plateUv(view, [at[0], at[1] + (standing ? 1.25 : 0.4) * U, at[2]]);
    if (!head || !floor || !chest) return { center: [0.5, 0.5], height: 1 };
    // what is out of the picture anyway does not count
    const top = Math.min(1, head[1]);
    const bottom = Math.max(0, floor[1]);
    const span = Math.max(0.05, top - bottom);
    return { center: [chest[0], (top + bottom) / 2 + span * 0.05], height: span * 1.3 };
}

// ---------- lighting ----------

const inHours = (hours: [number, number], h: number): boolean => (hours[0] <= hours[1] ? h >= hours[0] && h < hours[1] : h >= hours[0] || h < hours[1]);

/** Night, for the lamps: from eight in the evening to six in the morning */
const nightHour = (hour: number): boolean => hour >= 20 || hour < 6;

/**
 * The lighting for this hour: the first whose hours include it, else one for any time, else the first. Asleep at
 * night: the room's lamps-out lighting, when it has one (a nap in the day keeps the daylight). Raining (a room
 * indoors): the hour's rainy twin, when it has one.
 */
export function variantFor(variants: StudyVariant[], hour: number, asleep = false, steam = false, sky: SkyNow | null = null, rain = false): StudyVariant | null {
    if (asleep && nightHour(hour)) {
        const dark = variants.find((x) => x.when === "asleep");
        if (dark) return dark;
    }
    // outdoors: the light of day where you are, and rain when it rains
    if (sky && variants.some((v) => v.phase)) {
        const byPhase = variantForSky(variants, sky);
        if (byPhase) return byPhase;
    }
    // steamy: the hour's steamed-up twin when the room has one; else (and not steamy) a plain one
    const pick = (list: StudyVariant[]): StudyVariant | null => list.find((x) => x.hours && inHours(x.hours, hour)) ?? list.find((x) => !x.hours) ?? null;
    if (rain) {
        // the rainy one for this hour, else one for any hour
        const wet = variants.filter((v) => !v.when && !v.phase && v.weather === "rain");
        const now = wet.find((v) => v.hours && inHours(v.hours, hour)) ?? wet.find((v) => !v.hours);
        if (now) return now;
    }
    const byHour = variants.filter((v) => !v.when && !v.weather);
    const plain = byHour.filter((v) => !v.steam);
    return (steam ? pick(byHour.filter((v) => v.steam)) : null) ?? pick(plain) ?? plain[0] ?? byHour[0] ?? variants[0] ?? null;
}

/** A study's rain: "auto" = the real weather when you let it ask, else a day or two a week; or always, or never */
export type StudyRain = "auto" | "on" | "off";
export const STUDY_RAIN: StudyRain[] = ["auto", "on", "off"];

/**
 * Whether it rains all day on a date (the study's own weather, when it does not ask for the real one): one or two
 * days in each week, the same ones whenever you ask (they do not change when the page reloads)
 */
export function rainyDay(date: Date): boolean {
    // the week (Monday first) and the day in it, by the local calendar
    const day = (date.getDay() + 6) % 7;
    const monday = new Date(date.getFullYear(), date.getMonth(), date.getDate() - day);
    const week = Math.round(monday.getTime() / (7 * 86_400_000));
    const hash = (n: number): number => {
        let x = (n ^ 0x5bd1e995) >>> 0;
        x = Math.imul(x ^ (x >>> 15), 0x2c1b3c6d) >>> 0;
        x = Math.imul(x ^ (x >>> 12), 0x297a2d39) >>> 0;
        return (x ^ (x >>> 15)) >>> 0;
    };
    const h = hash(week);
    const first = h % 7;
    const second = (first + 1 + ((h >>> 3) % 6)) % 7;
    return day === first || ((h >>> 8) % 2 === 1 && day === second);
}

/** The light of day now and whether it rains */
export interface SkyNow {
    phase: SkyPhase;
    rain: boolean;
}

/** How light each phase is: the nearest one stands in for a missing one (a dawn or a golden hour in the rain is a day's rain) */
const LIGHTNESS: Record<SkyPhase, number> = { night: 0, blue: 1, dawn: 2.6, golden: 2.7, day: 4 };

function variantForSky(variants: StudyVariant[], sky: SkyNow): StudyVariant | null {
    const near = (list: StudyVariant[]): StudyVariant | null => {
        const want = LIGHTNESS[sky.phase];
        let best: StudyVariant | null = null;
        let gap = Infinity;
        for (const v of list) {
            if (!v.phase) continue;
            const d = Math.abs(LIGHTNESS[v.phase] - want);
            if (d < gap) {
                gap = d;
                best = v;
            }
        }
        return best;
    };
    const dry = variants.filter((v) => !v.when && !v.weather);
    if (sky.rain) {
        const wet = near(variants.filter((v) => v.weather === "rain"));
        if (wet) return wet;
    }
    return near(dry);
}

/**
 * How strongly her lights shine in a lighting, against the brightest of the room's lightings (1): the grey ball's
 * brightness in its picture over the brightest one's, never below 0.3 so she never vanishes (her brightness
 * setting still applies on top). 1 when the room did not measure it.
 */
export function herLevel(variants: StudyVariant[], variant: StudyVariant | null): number {
    const top = Math.max(0, ...variants.map((v) => v.grey ?? 0));
    if (!variant?.grey || top <= 0) return 1;
    return Math.max(0.3, Math.min(1, variant.grey / top));
}

/** The lights on in a lighting */
export function lightsFor(lights: StudyLight[], variant: string | null): StudyLight[] {
    return lights.filter((l) => l.variant === null || l.variant === variant);
}

/** Where a light is and which way it shines (Blender space): lights shine down their own -Z */
export function lightPose(l: StudyLight): { pos: V3; dir: V3 } {
    return { pos: matPoint(l.matrix, [0, 0, 0]), dir: norm(matDir(l.matrix, [0, 0, -1])) };
}

/**
 * How much light reaches a spot (Blender space) from each light, roughly in W/m²: watts spread over a sphere
 * (a spot's cone and an area light's half sphere put it into less), a sun's strength as it is. 0 outside a
 * spot's cone or behind an area light.
 */
export function lightAt(l: StudyLight, at: V3): number {
    if (l.type === "SUN") return l.energy;
    const { pos, dir } = lightPose(l);
    const to = sub(at, pos);
    const d2 = Math.max(0.01, dot(to, to));
    const along = dot(norm(to), dir);
    if (l.type === "SPOT") {
        const half = l.spotSize / 2;
        if (along < Math.cos(half)) return 0;
        return l.energy / (4 * Math.PI * d2);
    }
    if (l.type === "AREA") return along <= 0 ? 0 : (l.energy * along) / (Math.PI * d2);
    return l.energy / (4 * Math.PI * d2);
}

/** The light that lights her most (it also casts her shadow), or null when none reaches her */
export function keyLight(lights: StudyLight[], at: V3): StudyLight | null {
    let best: StudyLight | null = null;
    let most = 0;
    for (const l of lights) {
        const e = lightAt(l, at);
        if (e > most) {
            most = e;
            best = l;
        }
    }
    return best;
}

// ---------- the light where her things rest ----------

/**
 * What a screen shows (0..1) to a measure that light adds up in, and back. The room's pictures squeeze bright
 * things toward white (a table three times nearer its lantern is not shown three times as bright): the light of
 * her things is worked out in this measure and squeezed the same way.
 */
export const shownToLight = (v: number): number => {
    const c = Math.min(0.98, Math.max(0, v));
    return c / (1 - c);
};
export const lightToShown = (v: number): number => (v <= 0 ? 0 : v / (1 + v));

/** How much of the light the measuring cube reflects (study_export.py) */
export const THING_WHITE = 0.8;

/** The light on one of her things where it rests, for the app to draw it by (app space; `shownToLight`'s measure) */
export interface ThingLight {
    /** Where it was measured */
    at: V3;
    /** What a white side gets from each way that is not straight from the key lamp: +x, -x, +y, -y, +z, -z */
    sides: [V3, V3, V3, V3, V3, V3];
    /** What a white side square to the key lamp gets straight from it, where it was measured */
    key: V3;
    /** The key lamp: where it is, or for a sun the way to it; null: none */
    lamp: { name: string; sun: boolean; at: V3 } | null;
}

const CUBE_SIDES: V3[] = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];

/**
 * The light on one of her things in a lighting, from what was measured where it rests: the key lamp's own part of
 * each side (what goes when the lamp is off) is split into what comes straight from it (as much as every side
 * facing it has: that part turns with the thing's faces, falls off with the distance and wavers with a flame) and
 * the rest, which stays with the side it was measured on, like the light of the other lamps and the sky.
 * null: nothing was measured for this thing in this lighting.
 */
export function thingLight(entry: StudyPropLight, variant: string | null, lights: StudyLight[]): ThingLight | null {
    const m = variant === null ? undefined : entry.lights[variant];
    if (!m) return null;
    const all = m.all.map((c) => c.map(shownToLight) as V3);
    const def = m.key && m.rest ? (lights.find((l) => l.name === m.key) ?? null) : null;
    const key: V3 = [0, 0, 0];
    let sides = all;
    let lamp: ThingLight["lamp"] = null;
    if (def && m.rest) {
        const rest = m.rest.map((c) => c.map(shownToLight) as V3);
        const { pos, dir } = lightPose(def);
        const sun = def.type === "SUN";
        const to: V3 = sun ? [-dir[0], -dir[1], -dir[2]] : norm(sub(pos, entry.at));
        const cos = CUBE_SIDES.map((n) => Math.max(0, dot(n, to)));
        for (let c = 0; c < 3; c++) {
            let least = Infinity;
            for (let i = 0; i < 6; i++) if (cos[i]! >= 0.3) least = Math.min(least, Math.max(0, all[i]![c]! - rest[i]![c]!) / cos[i]!);
            key[c] = Number.isFinite(least) ? least : 0;
        }
        sides = all.map((a, i) => a.map((x, c) => Math.max(0, x - key[c]! * cos[i]!)) as V3);
        lamp = { name: def.name, sun, at: sun ? blenderDir(to) : blenderPoint(pos) };
    }
    // Blender's +x -x +y -y +z -z are the app's -x +x -z +z +y -y
    const o = [1, 0, 4, 5, 3, 2].map((i) => sides[i]!) as ThingLight["sides"];
    return { at: blenderPoint(entry.at), sides: o, key, lamp };
}

/**
 * What a matt side of a thing shows (linear 0..1): facing `normal` at `at` (app space), reflecting `albedo` of the
 * light, by a thing's light (the shader in props.ts does the same). `flame`: how much brighter the key lamp is now.
 */
export function thingShade(light: ThingLight, normal: V3, at: V3, albedo: number, flame = 0): V3 {
    const n = norm(normal);
    const out: V3 = [0, 0, 0];
    let direct = 0;
    if (light.lamp) {
        const to = light.lamp.sun ? light.lamp.at : sub(light.lamp.at, at);
        const here = dot(to, to);
        const there = light.lamp.sun ? here : dot(sub(light.lamp.at, light.at), sub(light.lamp.at, light.at));
        direct = Math.max(0, dot(n, norm(to))) * Math.min(THING_NEAR, there / Math.max(here, 1e-6)) * (1 + flame);
    }
    for (let c = 0; c < 3; c++) {
        const side = n[0] * n[0] * light.sides[n[0] >= 0 ? 0 : 1][c]! + n[1] * n[1] * light.sides[n[1] >= 0 ? 2 : 3][c]! + n[2] * n[2] * light.sides[n[2] >= 0 ? 4 : 5][c]!;
        out[c] = lightToShown(((side + light.key[c]! * direct) * albedo) / THING_WHITE);
    }
    return out;
}

/** The key lamp's light on a thing nearer to it than where it was measured grows no more than this many times */
export const THING_NEAR = 9;

/**
 * How blurred a room's picture is `depth` metres in front of its camera: the width of the blur of a point there, as
 * a share of the picture's width (0: the camera has no depth of field)
 */
export function blurAt(cam: StudyCamera, depth: number): number {
    if (!cam.focus || !cam.fstop || depth <= 0) return 0;
    const f = cam.lens / 1000;
    const s = Math.max(cam.focus, f * 1.5);
    return (f * f * Math.abs(depth - s)) / (cam.fstop * depth * (s - f)) / (cam.sensorWidth / 1000);
}

/** Her things are not drawn lying where the picture is blurred more than this (a share of its width): sharp, they would stand out */
export const THING_BLUR = 0.004;

/**
 * Whether one of her things (by its name in the room's props) lying `depth` metres in front of a camera is left out
 * of the picture: where the picture is too blurred for it, and only in a room that measured the light where it rests
 * (that room seats it in its picture). Every other room draws her things wherever they lie, as it always has.
 */
export function thingLeftOut(scene: Pick<StudyScene, "propLight">, node: string, cam: StudyCamera, depth: number): boolean {
    return scene.propLight.some((e) => e.name === node) && blurAt(cam, depth) > THING_BLUR;
}

// ---------- her light, matched to the room's ----------

/** How her colours are graded towards the room's picture: saturation (1 = her own), how far her darkest darks go towards the room's, overall gain */
export interface LookGrade {
    saturation: number;
    lift: number;
    gain: number;
}

/** How her look is matched to a room in one lighting */
export interface LookTuning {
    /** herExposure: the grey ball's brightness (over white's) to this power, then kept within floor..ceiling */
    curve: number;
    floor: number;
    ceiling: number;
    /** the share of her lit side's light that comes from the lamps (the room's picture gives the rest) */
    keyShare: number;
    /** how much of a lamp's colour her eyes (and ours) take off */
    adapt: number;
    /** how strongly the room's picture round her lights her */
    env: number;
    /** the least light on the side of her the camera sees, against her lamps' (a dark room's camera still sees her) */
    fill: number;
    /** how her colours meet the picture's own */
    grade: LookGrade;
    /** how dark the shaded side of her body goes (her face keeps its own, gentler shade) */
    depth: number;
}

/** By day, at dawn and dusk: as close to the room's own light as she looks right */
export const LOOK_DAY: Readonly<LookTuning> = {
    curve: 0.7,
    floor: 0.3,
    ceiling: 1.25,
    keyShare: 0.9,
    adapt: 0.25,
    env: 0.7,
    fill: 0.7,
    grade: { saturation: 0.94, lift: 0.5, gain: 1 },
    depth: 0.5
};

/** At night (lamps out and rainy nights too): brighter, her own colours, shallower shade (as Breeze picked) */
export const LOOK_NIGHT: Readonly<LookTuning> = {
    curve: 0.6,
    floor: 0.38,
    ceiling: 1.3,
    keyShare: 1,
    adapt: 0.35,
    env: 0.8,
    fill: 0.9,
    grade: { saturation: 1, lift: 0.35, gain: 1 },
    depth: 0.45
};

/**
 * Whether a lighting is one of the night's: an outdoor room's night phase (dry or rainy), the lamps out while she
 * sleeps, hours that run past midnight, or a name that says so. Dawn, dusk and blue hour are not.
 */
export function isNightLighting(v: Pick<StudyVariant, "id" | "name" | "hours" | "when" | "phase"> | null): boolean {
    if (!v) return false;
    if (v.phase) return v.phase === "night";
    if (v.when === "asleep") return true;
    if (v.hours && v.hours[0] > v.hours[1]) return true;
    return /夜|night/i.test(`${v.id} ${v.name}`);
}

/** How her look is matched to the room in a lighting: night's brighter one or the day's */
export function lookTuning(v: Pick<StudyVariant, "id" | "name" | "hours" | "when" | "phase"> | null): Readonly<LookTuning> {
    return isNightLighting(v) ? LOOK_NIGHT : LOOK_DAY;
}

/**
 * Where the room measured its grey ball (Blender space), as study_export.py does: the scene's own spot (a deck's
 * balustrade, 1.25 m up), else 40 cm over her seat, else 1.25 m over where she stands at the basin. null = none.
 */
export function probeOf(scene: Pick<StudyScene, "kind" | "anchors">): V3 | null {
    const at = (names: string[], up: number): V3 | null => {
        for (const n of names) {
            const a = scene.anchors[n];
            if (a) {
                const p = matPoint(a.matrix, [0, 0, 0]);
                return [p[0], p[1], p[2] + up];
            }
        }
        return null;
    };
    return (scene.kind === "deck" ? at(["栏杆"], 1.25) : null) ?? at(["座位", "seat"], 0.4) ?? at(["洗手台", "sink"], 1.25);
}

/**
 * How bright her lit side should be (the light on a white surface facing it, as the screen shows it; ~1 = full)
 * in a lighting, at a spot (Blender space): from the room's grey ball. An 18 % grey that shows as g means white
 * would show about g / 0.46 (mid-grey's place on the room's tone curve). Away from where the ball was, as much more
 * or less as the lamps put there (seen through the screen's gamma, and only so far: the lamps' sums are rough).
 * Dark lightings stay brighter than strictly true, as eyes used to the dark see them (and she is still there to see,
 * not a shadow at the balustrade at night): the lighting's tuning says how much. null = not measured.
 */
export function herExposure(
    variant: StudyVariant | null,
    lights: StudyLight[],
    probe: V3 | null,
    at: V3 | null,
    tuning: Pick<LookTuning, "curve" | "floor" | "ceiling"> = lookTuning(variant)
): number | null {
    if (!variant?.grey) return null;
    let t = variant.grey / 0.46;
    if (probe && at) {
        const on = lightsFor(lights, variant.id);
        const sum = (p: V3): number => on.reduce((s, l) => s + lightAt(l, p), 0);
        const there = sum(at);
        const ball = sum(probe);
        if (there > 0 && ball > 0) t *= Math.min(1.5, Math.max(0.6, (there / ball) ** (1 / 2.2)));
    }
    return Math.min(tuning.ceiling, Math.max(tuning.floor, t ** tuning.curve));
}

// ---------- her spots ----------

/** An empty's position (app space) and the way she faces there (its -Y, like a Blender character) as a yaw */
export function anchorPose(a: StudyAnchor): { pos: V3; yaw: number } {
    const pos = blenderPoint(matPoint(a.matrix, [0, 0, 0]));
    const f = blenderDir(matDir(a.matrix, [0, -1, 0]));
    return { pos, yaw: Math.abs(f[0]) + Math.abs(f[2]) > 1e-6 ? yawToward(f[0], f[2]) : 0 };
}

/** A point in app space, seen from her: x = her left, y = up from the floor under her, z = behind her (she faces -Z) */
export function toHerSpace(origin: V3, yawDeg: number, p: V3): V3 {
    const t = (yawDeg * Math.PI) / 180;
    const dx = p[0] - origin[0];
    const dz = p[2] - origin[2];
    // undo body.rotation.y = yaw (Babylon: x' = x cos + z sin, z' = -x sin + z cos)
    return [dx * Math.cos(t) - dz * Math.sin(t), p[1] - origin[1], dx * Math.sin(t) + dz * Math.cos(t)];
}

// ---------- what she does at her desk ----------

export type DeskActivity = "write" | "read" | "chin" | "tea" | "window" | "stretch" | "nap" | "tap" | "hair" | "comb" | "flowers";

export const DESK_ACTIVITIES: Record<DeskActivity, { label: string; doing: string; seconds: [number, number] }> = {
    write: { label: "写谱子", doing: "在书桌前写谱子", seconds: [70, 200] },
    read: { label: "看书", doing: "在书桌前看书", seconds: [60, 160] },
    chin: { label: "托腮发呆", doing: "托着腮发呆", seconds: [20, 50] },
    tea: { label: "喝茶", doing: "端起茶杯喝茶", seconds: [16, 26] },
    window: { label: "看窗外", doing: "转头看着窗外", seconds: [15, 40] },
    stretch: { label: "伸懒腰", doing: "伸了个懒腰", seconds: [7, 9] },
    nap: { label: "打盹", doing: "趴在书桌上打盹", seconds: [120, 300] },
    tap: { label: "打拍子", doing: "手指在桌上轻轻打着拍子", seconds: [15, 30] },
    // at a dressing table only (a mirror, her comb, flowers in a vase)
    hair: { label: "理头发", doing: "对着镜子理了理遮住右眼的头发", seconds: [12, 22] },
    comb: { label: "梳头", doing: "对着镜子慢慢梳着头发", seconds: [30, 70] },
    flowers: { label: "摆花", doing: "整理着瓶子里的小白花", seconds: [12, 24] }
};
export const DESK_ACTIVITY_NAMES = Object.keys(DESK_ACTIVITIES) as DeskActivity[];

// ---------- what she does in bed (the bedroom) ----------

export type BedActivity = "sleep" | "lie";

export const BED_ACTIVITIES: Record<BedActivity, { label: string; doing: string; seconds: [number, number] }> = {
    sleep: { label: "睡觉", doing: "在床上睡着了", seconds: [900, 2400] },
    lie: { label: "躺着发呆", doing: "躺在床上望着天花板发呆", seconds: [40, 120] }
};
export const BED_ACTIVITY_NAMES = Object.keys(BED_ACTIVITIES) as BedActivity[];

// ---------- what she does in her washroom (standing) ----------

export type WashActivity = "brush" | "wash" | "tidy" | "cream" | "mirror" | "wipe" | "shower";

export const WASH_ACTIVITIES: Record<WashActivity, { label: string; doing: string; seconds: [number, number] }> = {
    brush: { label: "刷牙", doing: "在洗手台前刷牙", seconds: [45, 80] },
    wash: { label: "洗脸", doing: "在洗手台前洗脸", seconds: [24, 36] },
    tidy: { label: "理头发", doing: "对着镜子理了理头发", seconds: [16, 28] },
    cream: { label: "擦护手霜", doing: "在洗手台前擦护手霜", seconds: [14, 22] },
    mirror: { label: "照镜子", doing: "对着镜子看了看自己", seconds: [10, 18] },
    // the mirror misted over after her shower: she wipes a patch clear (and sometimes draws on the mist)
    wipe: { label: "擦镜子", doing: "擦开镜子上的水汽", seconds: [14, 22] },
    shower: { label: "淋浴", doing: "在磨砂玻璃门后淋浴", seconds: [300, 540] }
};
export const WASH_ACTIVITY_NAMES = Object.keys(WASH_ACTIVITIES) as WashActivity[];
export const isWashActivity = (a: unknown): a is WashActivity => typeof a === "string" && Object.hasOwn(WASH_ACTIVITIES, a);

// ---------- what she does at a balustrade (the roof terrace) ----------

export type RailActivity = "gaze" | "lean" | "point" | "breeze" | "stars";

export const RAIL_ACTIVITIES: Record<RailActivity, { label: string; doing: string; seconds: [number, number] }> = {
    gaze: { label: "远眺", doing: "手臂搭在栏杆上，望着远处的海", seconds: [45, 120] },
    lean: { label: "托腮看海", doing: "手肘撑在栏杆上，托着腮看海", seconds: [30, 70] },
    point: { label: "指远处", doing: "指着远处给你看", seconds: [9, 14] },
    breeze: { label: "吹风", doing: "扶着栏杆，闭着眼吹海风", seconds: [15, 30] },
    stars: { label: "看星星", doing: "靠着栏杆，仰头看星星", seconds: [25, 60] }
};
export const RAIL_ACTIVITY_NAMES = Object.keys(RAIL_ACTIVITIES) as RailActivity[];
export const isRailActivity = (a: unknown): a is RailActivity => typeof a === "string" && Object.hasOwn(RAIL_ACTIVITIES, a);

// ---------- what she gets up from her desk for (the study): the window, the gramophone, her violin ----------

export type UpActivity = "lookout" | "record" | "violin";

export const UP_ACTIVITIES: Record<UpActivity, { label: string; doing: string; seconds: [number, number] }> = {
    lookout: { label: "去窗边", doing: "起身走到窗边，望着窗外", seconds: [25, 60] },
    record: { label: "换唱片", doing: "起身去留声机那儿换唱片", seconds: [14, 18] },
    violin: { label: "拉小提琴", doing: "起身拿起小提琴，在窗边拉琴", seconds: [50, 110] }
};
export const UP_ACTIVITY_NAMES = Object.keys(UP_ACTIVITIES) as UpActivity[];
export const isUpActivity = (a: unknown): a is UpActivity => typeof a === "string" && Object.hasOwn(UP_ACTIVITIES, a);

/** Anything she does in one of her rooms */
export type RoomActivity = DeskActivity | BedActivity | WashActivity | RailActivity | UpActivity;
export const ROOM_ACTIVITY_NAMES: RoomActivity[] = [...DESK_ACTIVITY_NAMES, ...BED_ACTIVITY_NAMES, ...WASH_ACTIVITY_NAMES, ...RAIL_ACTIVITY_NAMES, ...UP_ACTIVITY_NAMES];

/**
 * Where she does it: at her desk (the dressing table in the bedroom, the bench on the terrace), in bed, at the basin
 * or in the shower, at the balustrade; in the study on her feet at the window (sill), the gramophone, by her violin
 */
export type Spot = "desk" | "bed" | "sink" | "shower" | "rail" | UpSpot;
/** The spots in the study she gets up from her desk and walks to */
export type UpSpot = "sill" | "gramophone" | "violin";
export const UP_SPOT: Record<UpActivity, UpSpot> = { lookout: "sill", record: "gramophone", violin: "violin" };
export const isUpSpot = (s: Spot): s is UpSpot => s === "sill" || s === "gramophone" || s === "violin";
export const isBedActivity = (a: unknown): a is BedActivity => typeof a === "string" && Object.hasOwn(BED_ACTIVITIES, a);
export const spotOf = (a: RoomActivity): Spot =>
    isBedActivity(a)
        ? "bed"
        : a === "shower"
          ? "shower"
          : isWashActivity(a)
            ? "sink"
            : isRailActivity(a)
              ? "rail"
              : isUpActivity(a)
                ? UP_SPOT[a]
                : "desk";
/** The spots she stands at (stand.ts poses her there) */
export const isStandingSpot = (s: Spot): s is "sink" | "shower" | "rail" | UpSpot => s === "sink" || s === "shower" || s === "rail" || isUpSpot(s);

/** The same things said the bedroom's way: her diary at the dressing table, the gramophone's music */
const BEDROOM_WORDS: Partial<Record<RoomActivity, { label: string; doing: string }>> = {
    write: { label: "改谱子", doing: "在梳妆台前改谱子" },
    read: { label: "看书", doing: "在梳妆台前看书" },
    tap: { label: "听唱片", doing: "听着唱片，手指在梳妆台上轻轻打着拍子" },
    nap: { label: "打盹", doing: "趴在梳妆台上打盹" }
};

/** On the roof terrace her desk is a bench with a little table */
const DECK_WORDS: Partial<Record<RoomActivity, { label: string; doing: string }>> = {
    read: { label: "看书", doing: "坐在长椅上看书" },
    tea: { label: "喝茶", doing: "坐在长椅上，端起茶杯喝茶" },
    chin: { label: "托腮发呆", doing: "坐在长椅上托着腮发呆" },
    window: { label: "看海", doing: "坐在长椅上，转头望着海" },
    stretch: { label: "伸懒腰", doing: "在长椅上伸了个懒腰" },
    tap: { label: "打拍子", doing: "手指在小桌上轻轻打着拍子" }
};

/** What an activity is called and how long it lasts, in a kind of room */
export function activityInfo(a: RoomActivity, kind: RoomKind = "study"): { label: string; doing: string; seconds: [number, number] } {
    const base = isBedActivity(a)
        ? BED_ACTIVITIES[a]
        : isWashActivity(a)
          ? WASH_ACTIVITIES[a]
          : isRailActivity(a)
            ? RAIL_ACTIVITIES[a]
            : isUpActivity(a)
              ? UP_ACTIVITIES[a]
              : DESK_ACTIVITIES[a];
    const words = kind === "bedroom" ? BEDROOM_WORDS[a] : kind === "deck" ? DECK_WORDS[a] : undefined;
    return words ? { ...base, ...words } : base;
}

export type StudyMode = "free" | "focus" | "break";

/** Her bedtime: late at night, and the small hours */
const lateHour = (hour: number): boolean => hour >= 23 || hour < 6;

/**
 * How likely an activity is now (0 = not now). Late at night she may nod off; on a break she gets up out of her work.
 * In the bedroom: bed at night (asleep in the small hours), a lie-down after lunch.
 */
export function activityWeight(a: RoomActivity, hour: number, mode: StudyMode, kind: RoomKind = "study"): number {
    const late = lateHour(hour);
    const col = mode === "free" ? 0 : mode === "focus" ? 1 : 2;
    if (isWashActivity(a) || kind === "washroom") return kind === "washroom" && isWashActivity(a) ? washWeight(a, hour)[col] : 0;
    if (isUpActivity(a)) {
        // in the study, never while you work: on a break she mostly gets up; otherwise now and then (main.ts lets her
        // only every 10-20 minutes); no violin late at night
        if (kind !== "study") return 0;
        const w: Record<UpActivity, [number, number, number]> = {
            // free, focus, break
            lookout: [1.2, 0, 7],
            record: [0.8, 0, 4],
            violin: [late ? 0 : 0.8, 0, late ? 0 : 3]
        };
        return w[a][col];
    }
    if (isRailActivity(a)) {
        if (kind !== "deck") return 0;
        const dark = hour >= 20 || hour < 5;
        const w: Record<RailActivity, [number, number, number]> = {
            // free, focus, break: on the terrace she is mostly at the balustrade, looking out
            gaze: [3, 1.2, 3],
            lean: [1.6, 0.6, 1.6],
            point: [0.7, 0, 0.8],
            breeze: [0.9, 0.2, 1.2],
            stars: [dark ? 1.6 : 0, dark ? 0.4 : 0, dark ? 1.6 : 0]
        };
        return w[a][col];
    }
    if (isBedActivity(a)) {
        if (kind !== "bedroom") return 0;
        const evening = hour >= 20 || hour < 6;
        const noon = hour >= 13 && hour < 16;
        const w: Record<BedActivity, [number, number, number]> = {
            // free, focus, break
            sleep: [late ? 8 : noon ? 0.6 : 0, late ? 2 : 0, late ? 3 : 0],
            lie: [evening || noon ? 1.5 : 0.6, 0.2, 2]
        };
        return w[a][col];
    }
    const w: Record<DeskActivity, [number, number, number]> = {
        // free, focus, break
        write: [3, 4, 0.5],
        read: [3, 3, 1],
        chin: [1.5, 1, 1.5],
        tea: [1, 0.6, 2],
        window: [1, 0.5, 2],
        stretch: [0.4, 0.2, 3],
        nap: [late ? 1.2 : 0, late ? 0.4 : 0, late ? 0.5 : 0],
        tap: [0.6, 0.3, 0.5],
        // a dressing table's: her hair at the mirror (combed out before bed), the flowers
        // (past midnight she is mostly asleep, not at her mirror)
        hair: [hour < 6 ? 0.2 : 1, 0.3, 1.2],
        comb: [hour >= 21 ? 1.6 : hour < 6 ? 0.2 : 0.4, 0.2, hour >= 21 ? 1.5 : 0.5],
        flowers: [hour < 6 ? 0.1 : 0.7, 0.2, 1]
    };
    // in the bedroom her desk things are fewer and lighter: a diary, a cup of tea, a record
    const bedroom: Partial<Record<DeskActivity, number>> = { write: 0.5, read: 0.4, nap: 0, stretch: 0.6 };
    // on the terrace's bench: tea and a book (no diary out there), now and then a look out to sea
    const deck: Partial<Record<DeskActivity, number>> = { write: 0, nap: 0, read: 0.7, tea: 1.2, chin: 0.5, window: 0.8, stretch: 0.5, tap: 0.4 };
    const dressingTable = a === "hair" || a === "comb" || a === "flowers";
    if (dressingTable && kind !== "bedroom") return 0;
    return w[a][col] * (kind === "bedroom" ? (bedroom[a] ?? 1) : kind === "deck" ? (deck[a] ?? 1) : 1);
}

/**
 * In her washroom: her teeth and face in the morning and before bed; a shower in the evening most (she decides: you
 * can suggest one in the chat, she goes or not); wiping the mist off the mirror only matters after one (main.ts
 * allows it then). Whatever you do, she keeps to her own routine, a little slower while you study.
 */
function washWeight(a: WashActivity, hour: number): [number, number, number] {
    const morning = hour >= 6 && hour < 10;
    const evening = hour >= 20 || hour < 2;
    const w: Record<WashActivity, number> = {
        brush: morning || evening ? 2.2 : 0.6,
        wash: morning || evening ? 1.8 : 0.8,
        tidy: 1.2,
        cream: evening ? 1.2 : 0.7,
        mirror: 0.8,
        wipe: 3,
        shower: evening ? 2.4 : hour >= 17 || morning ? 1.4 : 0.8
    };
    // free, focus, break
    return [w[a], w[a] * (a === "shower" ? 0.5 : 0.8), w[a]];
}

/** The next thing she does: never the same twice running, less of what she did lately */
/** Everything she may do in a room of this kind (what the room has decides which of them she does) */
export function roomActivityNames(kind: RoomKind = "study"): RoomActivity[] {
    return kind === "bedroom"
        ? [...DESK_ACTIVITY_NAMES, ...BED_ACTIVITY_NAMES]
        : kind === "washroom"
          ? WASH_ACTIVITY_NAMES
          : kind === "deck"
            ? [...DESK_ACTIVITY_NAMES, ...RAIL_ACTIVITY_NAMES]
            : [...DESK_ACTIVITY_NAMES, ...UP_ACTIVITY_NAMES];
}

export function pickActivity<A extends RoomActivity = DeskActivity>(
    hour: number,
    mode: StudyMode,
    recent: NoInfer<A>[],
    can: (a: NoInfer<A>) => boolean = () => true,
    rand: () => number = Math.random,
    kind: RoomKind = "study"
): A {
    const names = roomActivityNames(kind) as A[];
    const last = recent[recent.length - 1];
    const lately = recent.slice(-3);
    // asleep, she sleeps on (once woken she does something else)
    const options = names.filter((a) => (a !== last || a === "sleep") && can(a)).map((a) => [a, activityWeight(a, hour, mode, kind) * (lately.includes(a) && a !== "sleep" ? 0.5 : 1)] as const);
    const total = options.reduce((s, [, w]) => s + w, 0);
    if (total <= 0) return last && can(last) ? last : ((kind === "washroom" ? "mirror" : "write") as A);
    let r = rand() * total;
    for (const [a, w] of options) {
        r -= w;
        if (r <= 0) return a;
    }
    return options[options.length - 1]![0];
}

/** How long she keeps at it (seconds) */
export function activitySeconds(a: RoomActivity, rand: () => number = Math.random): number {
    const [lo, hi] = activityInfo(a).seconds;
    return lo + (hi - lo) * rand();
}

/** What she is doing, for the chat ("你现在在…") */
export function studyPlaceText(sceneName: string, a: RoomActivity, mode: StudyMode, kind: RoomKind = "study"): string {
    const room = sceneName || ROOM_KINDS[kind].label;
    const doing = activityInfo(a, kind).doing;
    if (a === "sleep") return `${room}，${doing}（睡着了，听见对方说话才会迷迷糊糊醒来）`;
    // behind frosted glass, dressed, the door shut: what she can say from in there, and what she does not talk about
    if (a === "shower")
        return `${room}，${doing}（你穿着衣服在洗，玻璃门关着打不开，对方在外间只看得到磨砂玻璃上模糊的影子；隔着水声说话，简短；不谈身体，不暧昧；对方越界你就冷下来，让他出去等）`;
    if (mode === "focus") return `${room}，陪你学习，${doing}（你在专注，她不打扰你）`;
    if (mode === "break") return `${room}，你在学习间隙休息，她${doing}`;
    return `${room}，${doing}`;
}

// ---------- a visit to the study, for her memory ----------
// Written into the chat log as time you two spent together, so her diary keeps it even when nothing was said.

/** A visit shorter than this (a peek in) is not written down */
export const VISIT_MIN_MS = 60_000;
/** Swiped to another desktop for this long, the visit is over; back sooner, it goes on */
export const VISIT_AWAY_MS = 5 * 60_000;

export interface StudyVisit {
    /** The .study.json */
    path: string;
    name: string;
    kind: RoomKind;
    startedAt: number;
    /** Time in the study before `since` (time away on another desktop does not count) */
    activeMs: number;
    /** Since when the time counts again; null while you are away */
    since: number | null;
    /** Its beginning has been written down */
    logged: boolean;
    current: { activity: RoomActivity; since: number } | null;
    /** Milliseconds she spent on each thing */
    spent: Partial<Record<RoomActivity, number>>;
}

export const isDeskActivity = (a: unknown): a is DeskActivity => typeof a === "string" && Object.hasOwn(DESK_ACTIVITIES, a);
export const isRoomActivity = (a: unknown): a is RoomActivity => isDeskActivity(a) || isBedActivity(a) || isWashActivity(a) || isRailActivity(a) || isUpActivity(a);

export function startVisit(path: string, name: string, now: number, kind: RoomKind = "study"): StudyVisit {
    return { path, name, kind, startedAt: now, activeMs: 0, since: now, logged: false, current: null, spent: {} };
}

/** How long you have been in the study (time away not counted) */
export function visitActiveMs(v: StudyVisit, now: number): number {
    return v.activeMs + (v.since !== null ? Math.max(0, now - v.since) : 0);
}

function closeActivity(v: StudyVisit, now: number): void {
    const c = v.current;
    if (!c) return;
    v.spent[c.activity] = (v.spent[c.activity] ?? 0) + Math.max(0, now - c.since);
    v.current = null;
}

/** She started on something (ignored while you are away: the study is paused) */
export function noteVisitActivity(v: StudyVisit, a: RoomActivity, now: number): void {
    if (v.since === null) return;
    closeActivity(v, now);
    v.current = { activity: a, since: now };
}

/** You swiped to another desktop: the study pauses and the time stops counting */
export function pauseVisit(v: StudyVisit, now: number): void {
    if (v.since === null) return;
    closeActivity(v, now);
    v.activeMs += Math.max(0, now - v.since);
    v.since = null;
}

export function resumeVisit(v: StudyVisit, now: number): void {
    if (v.since === null) v.since = now;
}

const minutesOf = (ms: number): number => Math.max(1, Math.round(ms / 60_000));

export function visitStartText(v: StudyVisit): string {
    const k = ROOM_KINDS[v.kind ?? "study"];
    const a = v.current?.activity;
    const where =
        a && isBedActivity(a)
            ? a === "sleep"
                ? "你在床上睡着"
                : "你在床上"
            : a === "shower"
              ? "你在淋浴"
              : a && isRailActivity(a)
                ? "你在栏杆边"
                : v.kind === "deck"
                  ? `你坐在${k.desk}上`
                  : `你在${k.desk}前`;
    return `对方打开了${k.label}「${v.name}」，${where}。`;
}

/** The visit as one line: how long, and what she did (the longest first, minutes for the longer ones) */
export function visitEndText(v: StudyVisit, now: number): string {
    pauseVisit(v, now);
    const kind = v.kind ?? "study";
    const room = ROOM_KINDS[kind].label;
    const did = (Object.entries(v.spent) as [RoomActivity, number][])
        .filter(([, ms]) => ms >= 3000)
        .sort((x, y) => y[1] - x[1])
        .map(([a, ms]) => (ms >= 2 * 60_000 ? `${activityInfo(a, kind).label}约 ${minutesOf(ms)} 分钟` : activityInfo(a, kind).label));
    return `对方离开了${room}「${v.name}」，在${room}陪你待了 ${minutesOf(v.activeMs)} 分钟。${did.length ? `你在${room}里：${did.join("、")}。` : ""}`;
}

// ---------- studying together ----------

export interface StudyClock {
    mode: StudyMode;
    /** When the focus time ends (ms), as last seen */
    focusUntil: number | null;
    /** When the break ends (ms) */
    breakUntil: number | null;
    /** Focus time paused: how much is left (ms) */
    pausedLeft: number | null;
}

export const IDLE_CLOCK: StudyClock = { mode: "free", focusUntil: null, breakUntil: null, pausedLeft: null };

export type ClockEvent = "focus-start" | "focus-end" | "focus-stopped" | "break-end" | null;

/**
 * Follows focus time (it belongs to her life engine: started here, from the menu or by asking her) and adds a
 * break after it: a focus that ran its full time is followed by a break; one you ended early is not. Paused
 * (`pausedLeft`, ms), it stays focus time with that much left; going on, or adding minutes, starts nothing new.
 */
export function stepClock(
    s: StudyClock,
    focusUntil: number | null,
    now: number,
    breakMinutes: number,
    pausedLeft: number | null = null
): { clock: StudyClock; event: ClockEvent } {
    const event: ClockEvent = s.mode === "focus" ? null : "focus-start";
    if (pausedLeft !== null && pausedLeft > 0) return { clock: { mode: "focus", focusUntil: now + pausedLeft, breakUntil: null, pausedLeft }, event };
    if (focusUntil !== null && focusUntil > now) return { clock: { mode: "focus", focusUntil, breakUntil: null, pausedLeft: null }, event };
    if (s.mode === "focus") {
        // over: on time (it ran out, give or take the life engine's 30-second tick) or ended early
        const ranOut = s.focusUntil !== null && now >= s.focusUntil - 45_000;
        if (ranOut && breakMinutes > 0) return { clock: { mode: "break", focusUntil: null, breakUntil: now + breakMinutes * 60_000, pausedLeft: null }, event: "focus-end" };
        return { clock: IDLE_CLOCK, event: ranOut ? "focus-end" : "focus-stopped" };
    }
    if (s.mode === "break" && s.breakUntil !== null && now >= s.breakUntil) return { clock: IDLE_CLOCK, event: "break-end" };
    return { clock: s, event: null };
}

/** "49:05", "1:25:30"; counting up (`up`), the seconds are not rounded up */
export function clockText(ms: number, up = false): string {
    const s = Math.max(0, up ? Math.floor(ms / 1000) : Math.ceil(ms / 1000));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const ss = String(s % 60).padStart(2, "0");
    return h ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}

/** How long a focus or a break is, as the study's timer shows it before it starts: "50 分钟", "1:25:30" */
export function lengthText(seconds: number): string {
    return seconds % 60 === 0 && seconds < 3600 ? `${seconds / 60} 分钟` : clockText(seconds * 1000);
}

// ---------- your settings for a study scene ----------

export interface StudyPrefs {
    /** The camera you last looked through (a view id) */
    view: string | null;
    /** Her brightness against the room, 0.4..1.8 */
    brightness: number;
    /** Warmer (+) or cooler (−) light on her, −1..1 */
    warmth: number;
    /** How dark her shadow is, 0..1 */
    shadow: number;
    /** Film grain and vignette over the whole picture */
    film: boolean;
    /**
     * Her light matched to the room's: shade that turns with the lamp, the room's picture lighting her from where
     * it is round her, her colours graded towards it (false: one flat light for all of her, as before)
     */
    blend: boolean;
    /** How long a focus is, in seconds (1 minute to 4 hours) */
    focusSeconds: number;
    /** The break after it, in seconds (0 = none, up to an hour) */
    breakSeconds: number;
    /** Count up instead: no set length, you end it when you are done */
    countUp: boolean;
    /** A bell when a focus starts and when it or the break ends */
    bells: boolean;
    /** Which bell (one of the room's sets of bells, or CLOCK_BELL); null = the room's first, else the clock */
    bell: string | null;
    /**
     * What she wore in this room before rooms had theirs in config.json (home.wear, shared/roomWear.ts): read once,
     * moved there, then null
     */
    model: string | null;
    /**
     * Out of doors (the roof terrace): where you are, for the sun (its light of day follows the real sun there);
     * null = the middle of your time zone
     */
    place: SkyPlace | null;
    /** And the real weather there (rain, wind), asked of Open-Meteo with only the place's coordinates */
    weather: boolean;
    /** A study's rainy days (a room with rainy lightings) */
    rain: StudyRain;
    /** What you want her to know about this room besides what is in it (「还想让她知道的」, shared/roomAbout.ts) */
    aboutNote: string;
}

export const DEFAULT_STUDY_PREFS: StudyPrefs = {
    view: null,
    brightness: 1,
    warmth: 0,
    shadow: 0.7,
    film: true,
    blend: true,
    focusSeconds: 50 * 60,
    breakSeconds: 10 * 60,
    countUp: false,
    bells: true,
    bell: null,
    model: null,
    place: null,
    weather: false,
    rain: "auto",
    aboutNote: ""
};

/** What you may write for her about a room (「还想让她知道的」), at most */
export const ROOM_NOTE_MAX = 300;

export function normalizeStudyPrefs(raw: unknown): StudyPrefs {
    const r = isObj(raw) ? raw : {};
    const d = DEFAULT_STUDY_PREFS;
    return {
        view: str(r["view"]),
        brightness: num(r["brightness"], d.brightness, 0.4, 1.8),
        warmth: num(r["warmth"], d.warmth, -1, 1),
        shadow: num(r["shadow"], d.shadow, 0, 1),
        film: r["film"] !== false,
        blend: r["blend"] !== false,
        // older settings were in whole minutes
        focusSeconds: Math.round(num(r["focusSeconds"] ?? (typeof r["focusMinutes"] === "number" ? r["focusMinutes"] * 60 : undefined), d.focusSeconds, 60, 4 * 3600)),
        breakSeconds: Math.round(num(r["breakSeconds"] ?? (typeof r["breakMinutes"] === "number" ? r["breakMinutes"] * 60 : undefined), d.breakSeconds, 0, 3600)),
        countUp: r["countUp"] === true,
        bells: r["bells"] !== false,
        bell: str(r["bell"]),
        model: str(r["model"]),
        place: placeOf(r["place"]),
        weather: r["weather"] === true,
        rain: STUDY_RAIN.includes(r["rain"] as StudyRain) ? (r["rain"] as StudyRain) : d.rain,
        aboutNote: typeof r["aboutNote"] === "string" ? r["aboutNote"].slice(0, ROOM_NOTE_MAX) : ""
    };
}

function placeOf(v: unknown): SkyPlace | null {
    if (!isObj(v)) return null;
    const lat = v["lat"];
    const lon = v["lon"];
    if (typeof lat !== "number" || typeof lon !== "number" || !Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
    return { name: (str(v["name"]) ?? "").slice(0, 60), lat, lon };
}

