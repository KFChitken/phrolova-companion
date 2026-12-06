// The workshop (工坊): a window for trying out a model: lights, rendering, expressions, poses and short motions.
// Its settings live in userData/workshop.json, apart from config.json; nothing here changes the pet.
// Pure data and checks (no Electron / Babylon) so the main process, the window and the tests share them.

import type { ArmPose } from "./config.ts";
import { cleanPose, type PoseData } from "./pose.ts";
import { emptyTimeline, normalizeTimeline, type TimelineData } from "./timeline.ts";

// ---------- render style parameters (the Snowbreak-like look) ----------

/** What the "尘白禁区游戏风" style can tune; the defaults are exactly what the pet uses */
export interface SnowbreakParams {
    /** Rim light strength, as a multiple of each part's own strength (hair / clothes 0.3, skin 0.22) */
    rim: number;
    rimColor: string;
    /** Rim light exponent: larger = thinner rim */
    rimPower: number;
    /** How much the face ignores its own shape when lit (1 = one flat tone, no shadow on the face) */
    faceFlatten: number;
    /** Hair highlight ring */
    hairShine: number;
    saturation: number;
}

export const DEFAULT_SNOWBREAK: SnowbreakParams = {
    rim: 1,
    rimColor: "#dbe6ff",
    rimPower: 4.5,
    faceFlatten: 0.9,
    hairShine: 0.2,
    saturation: 1.06
};

// ---------- settings ----------

export interface LightSettings {
    /** Where the main light comes from, horizontally: 0 = from the camera side, positive = from the screen's right */
    sunAzimuth: number;
    /** Degrees above the horizon */
    sunElevation: number;
    sunColor: string;
    sunIntensity: number;
    ambientColor: string;
    ambientIntensity: number;
    /** Light from behind her that draws a bright edge */
    rim: boolean;
    rimColor: string;
    rimIntensity: number;
    shadow: boolean;
    /** 0 = hard edges, 1 = very soft */
    shadowSoftness: number;
    background: "color" | "transparent";
    backgroundColor: string;
    floor: boolean;
}

export type RenderStyleId = "mmd" | "snowbreak";
export type Antialias = "off" | "fxaa" | "msaa";

export interface RenderSettings {
    style: RenderStyleId;
    snowbreak: SnowbreakParams;
    outline: boolean;
    /** Outline width as a multiple of the model's own */
    outlineScale: number;
    /** One colour for every outline; null = the model's own (or the style's matching colours) */
    outlineColor: string | null;
    /** 0 = off */
    bloom: number;
    exposure: number;
    contrast: number;
    saturation: number;
    dof: boolean;
    /** Depth of field: how blurry things away from the focus get, 0..1 */
    dofStrength: number;
    /** 0 = off */
    vignette: number;
    antialias: Antialias;
    /** Render resolution as a multiple of the window's */
    scale: number;
    physics: boolean;
    wireframe: boolean;
    bones: boolean;
}

export type Gaze = "fixed" | "camera" | "mouse";
export type WorkshopTab = "light" | "render" | "face" | "pose" | "model";

export interface WorkshopSettings {
    /** The model last opened in the workshop */
    modelPath: string | null;
    /** Models opened with 「打开其他 PMX…」 (not in the wardrobe); their folders may be read */
    extraModels: string[];
    light: LightSettings;
    render: RenderSettings;
    /** Camera lens, degrees of vertical view */
    fov: number;
    autoBlink: boolean;
    gaze: Gaze;
    tab: WorkshopTab;
    showLibrary: boolean;
    showTimeline: boolean;
    /** 左右对称 while posing */
    symmetry: boolean;
    /** Show every bone that can be posed (fingers, twist and accessory bones), not just the main ones */
    allBones: boolean;
    /** Rings turn around the bone's own axes (true) or the world's */
    localAxes: boolean;
    screenshotScale: 1 | 2 | 4;
    /** Parts hidden in the workshop, per model path (separate from the pet's) */
    hiddenParts: Record<string, string[]>;
    /** The model's own hide / show switches turned on in the workshop, per model path */
    switchesOn: Record<string, string[]>;
    /** Where the work was left: the pose being edited and the timeline (carried over to whichever model is open) */
    pose: PoseData | null;
    timeline: TimelineData;
    /** The name the timeline was last saved or opened as, offered again when saving */
    motionName: string | null;
}

export const LIGHT_PRESETS: { id: string; label: string; light: Omit<LightSettings, "background" | "backgroundColor" | "floor"> }[] = [
    {
        // the pet's lights: soft light from the front, even ambient (stage.ts)
        id: "pet",
        label: "桌宠同款",
        light: {
            sunAzimuth: -8.5,
            sunElevation: 26.3,
            sunColor: "#ffffff",
            sunIntensity: 0.75,
            ambientColor: "#ffffff",
            ambientIntensity: 0.35,
            rim: false,
            rimColor: "#dbe6ff",
            rimIntensity: 0.5,
            shadow: false,
            shadowSoftness: 0.4
        }
    },
    {
        // the "尘白禁区游戏风" lights (renderStyle.ts): from the upper side, no fill
        id: "snowbreak",
        label: "尘白风",
        light: {
            sunAzimuth: -24.2,
            sunElevation: 26.6,
            sunColor: "#ffffff",
            sunIntensity: 1,
            ambientColor: "#ffffff",
            ambientIntensity: 0,
            rim: false,
            rimColor: "#dbe6ff",
            rimIntensity: 0.5,
            shadow: false,
            shadowSoftness: 0.4
        }
    },
    {
        id: "studio",
        label: "摄影棚三点光",
        light: {
            sunAzimuth: -35,
            sunElevation: 35,
            sunColor: "#fff6ec",
            sunIntensity: 0.9,
            ambientColor: "#e8ecff",
            ambientIntensity: 0.3,
            rim: true,
            rimColor: "#ffffff",
            rimIntensity: 0.6,
            shadow: true,
            shadowSoftness: 0.5
        }
    },
    {
        id: "dusk",
        label: "黄昏",
        light: {
            sunAzimuth: 60,
            sunElevation: 12,
            sunColor: "#ffb27a",
            sunIntensity: 0.95,
            ambientColor: "#8a7fb0",
            ambientIntensity: 0.35,
            rim: true,
            rimColor: "#ffd2a0",
            rimIntensity: 0.45,
            shadow: true,
            shadowSoftness: 0.6
        }
    },
    {
        id: "night",
        label: "夜晚",
        light: {
            sunAzimuth: -40,
            sunElevation: 40,
            sunColor: "#9fb4ff",
            sunIntensity: 0.55,
            ambientColor: "#2a3150",
            ambientIntensity: 0.45,
            rim: true,
            rimColor: "#c9d6ff",
            rimIntensity: 0.5,
            shadow: true,
            shadowSoftness: 0.7
        }
    }
];

export const DEFAULT_LIGHT: LightSettings = {
    ...LIGHT_PRESETS[0]!.light,
    background: "color",
    backgroundColor: "#2b2d34",
    floor: true
};

export const DEFAULT_RENDER: RenderSettings = {
    style: "mmd",
    snowbreak: { ...DEFAULT_SNOWBREAK },
    outline: true,
    outlineScale: 1,
    outlineColor: null,
    bloom: 0,
    exposure: 1,
    contrast: 1,
    saturation: 1,
    dof: false,
    dofStrength: 0.5,
    vignette: 0,
    antialias: "msaa",
    scale: 1,
    physics: true,
    wireframe: false,
    bones: false
};

export const DEFAULT_WORKSHOP: WorkshopSettings = {
    modelPath: null,
    extraModels: [],
    light: { ...DEFAULT_LIGHT },
    render: { ...DEFAULT_RENDER, snowbreak: { ...DEFAULT_SNOWBREAK } },
    fov: 30,
    autoBlink: true,
    gaze: "fixed",
    tab: "pose",
    showLibrary: true,
    showTimeline: true,
    symmetry: false,
    allBones: false,
    localAxes: true,
    screenshotScale: 2,
    hiddenParts: {},
    switchesOn: {},
    pose: null,
    timeline: emptyTimeline(),
    motionName: null
};

// ---------- cleaning settings that come from disk or from the window ----------

const num = (v: unknown, min: number, max: number, fallback: number): number => {
    const n = typeof v === "number" ? v : Number.NaN;
    return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
};
const bool = (v: unknown, fallback: boolean): boolean => (typeof v === "boolean" ? v : fallback);
const color = (v: unknown, fallback: string): string =>
    typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v) ? v.toLowerCase() : fallback;
const oneOf = <T extends string | number>(v: unknown, options: readonly T[], fallback: T): T =>
    options.includes(v as T) ? (v as T) : fallback;
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

export function normalizeLight(raw: unknown): LightSettings {
    const r = obj(raw);
    const d = DEFAULT_LIGHT;
    return {
        sunAzimuth: num(r.sunAzimuth, -180, 180, d.sunAzimuth),
        sunElevation: num(r.sunElevation, -10, 90, d.sunElevation),
        sunColor: color(r.sunColor, d.sunColor),
        sunIntensity: num(r.sunIntensity, 0, 3, d.sunIntensity),
        ambientColor: color(r.ambientColor, d.ambientColor),
        ambientIntensity: num(r.ambientIntensity, 0, 2, d.ambientIntensity),
        rim: bool(r.rim, d.rim),
        rimColor: color(r.rimColor, d.rimColor),
        rimIntensity: num(r.rimIntensity, 0, 3, d.rimIntensity),
        shadow: bool(r.shadow, d.shadow),
        shadowSoftness: num(r.shadowSoftness, 0, 1, d.shadowSoftness),
        background: oneOf(r.background, ["color", "transparent"] as const, d.background),
        backgroundColor: color(r.backgroundColor, d.backgroundColor),
        floor: bool(r.floor, d.floor)
    };
}

export function normalizeSnowbreak(raw: unknown): SnowbreakParams {
    const r = obj(raw);
    const d = DEFAULT_SNOWBREAK;
    return {
        rim: num(r.rim, 0, 4, d.rim),
        rimColor: color(r.rimColor, d.rimColor),
        rimPower: num(r.rimPower, 1, 12, d.rimPower),
        faceFlatten: num(r.faceFlatten, 0, 1, d.faceFlatten),
        hairShine: num(r.hairShine, 0, 1, d.hairShine),
        saturation: num(r.saturation, 0, 2, d.saturation)
    };
}

export function normalizeRender(raw: unknown): RenderSettings {
    const r = obj(raw);
    const d = DEFAULT_RENDER;
    return {
        style: oneOf(r.style, ["mmd", "snowbreak"] as const, d.style),
        snowbreak: normalizeSnowbreak(r.snowbreak),
        outline: bool(r.outline, d.outline),
        outlineScale: num(r.outlineScale, 0, 4, d.outlineScale),
        outlineColor: r.outlineColor === null || r.outlineColor === undefined ? null : color(r.outlineColor, "#000000"),
        bloom: num(r.bloom, 0, 1, d.bloom),
        exposure: num(r.exposure, 0.2, 3, d.exposure),
        contrast: num(r.contrast, 0.2, 3, d.contrast),
        saturation: num(r.saturation, 0, 2, d.saturation),
        dof: bool(r.dof, d.dof),
        dofStrength: num(r.dofStrength, 0, 1, d.dofStrength),
        vignette: num(r.vignette, 0, 1, d.vignette),
        antialias: oneOf(r.antialias, ["off", "fxaa", "msaa"] as const, d.antialias),
        scale: num(r.scale, 0.5, 2, d.scale),
        physics: bool(r.physics, d.physics),
        wireframe: bool(r.wireframe, d.wireframe),
        bones: bool(r.bones, d.bones)
    };
}

export function normalizeWorkshop(raw: unknown): WorkshopSettings {
    const r = obj(raw);
    const d = DEFAULT_WORKSHOP;
    const perModel = (raw: unknown): Record<string, string[]> => {
        const out: Record<string, string[]> = {};
        for (const [path, list] of Object.entries(obj(raw))) {
            if (!Array.isArray(list)) continue;
            const names = [...new Set(list.filter((n): n is string => typeof n === "string"))];
            if (names.length) out[path] = names;
        }
        return out;
    };
    return {
        modelPath: typeof r.modelPath === "string" && r.modelPath ? r.modelPath : null,
        extraModels: Array.isArray(r.extraModels) ? [...new Set(r.extraModels.filter((p): p is string => typeof p === "string" && !!p))] : [],
        light: normalizeLight(r.light),
        render: normalizeRender(r.render),
        fov: num(r.fov, 10, 90, d.fov),
        autoBlink: bool(r.autoBlink, d.autoBlink),
        gaze: oneOf(r.gaze, ["fixed", "camera", "mouse"] as const, d.gaze),
        tab: oneOf(r.tab, ["light", "render", "face", "pose", "model"] as const, d.tab),
        showLibrary: bool(r.showLibrary, d.showLibrary),
        showTimeline: bool(r.showTimeline, d.showTimeline),
        symmetry: bool(r.symmetry, d.symmetry),
        allBones: bool(r.allBones, d.allBones),
        localAxes: bool(r.localAxes, d.localAxes),
        screenshotScale: oneOf(r.screenshotScale, [1, 2, 4] as const, d.screenshotScale),
        hiddenParts: perModel(r.hiddenParts),
        switchesOn: perModel(r.switchesOn),
        pose: r.pose && typeof r.pose === "object" ? cleanPose(r.pose) : null,
        timeline: normalizeTimeline(r.timeline),
        motionName: typeof r.motionName === "string" && r.motionName ? r.motionName : null
    };
}

// ---------- the library folder (~/Documents/弗洛洛工坊/) ----------

export type LibraryKind = "pose" | "motion" | "preset" | "shot";

export const LIBRARY_FOLDERS: Record<LibraryKind, string> = { pose: "姿势", motion: "动作", preset: "预设", shot: "截图" };
export const LIBRARY_EXT: Record<LibraryKind, string> = { pose: ".vpd", motion: ".vmd", preset: ".json", shot: ".png" };
export const LIBRARY_KINDS = Object.keys(LIBRARY_FOLDERS) as LibraryKind[];
export const isLibraryKind = (v: unknown): v is LibraryKind => typeof v === "string" && v in LIBRARY_FOLDERS;

/**
 * What each tab lists. Poses are also shared as one-frame .vmd files, so the 姿势 tab shows .vmd too (one that turns
 * out to be a whole motion just plays).
 */
export const LIBRARY_LIST_EXT: Record<LibraryKind, readonly string[]> = { pose: [".vpd", ".vmd"], motion: [".vmd"], preset: [".json"], shot: [".png"] };
/**
 * How many folders deep poses and motions are looked for: a download unzips into a folder (often with folders
 * inside: a big pack sorts its poses by kind), and it should show up as it is, dropped into 姿势 / 动作.
 */
export const LIBRARY_DEPTH: Record<LibraryKind, number> = { pose: 8, motion: 8, preset: 0, shot: 0 };
/** Pictures a pack may ship beside a pose (same name): the workshop's own .png first, then a pack's .jpg */
export const THUMB_EXT = [".png", ".jpg", ".jpeg"] as const;

export interface LibraryItem {
    kind: LibraryKind;
    /** File name without extension (what is shown) */
    name: string;
    /** Where it is, from the kind's folder, with "/" between folders and the extension: 「WAVEFILE/wavefile_v2.vmd」 */
    file: string;
    /** The folder it is in, from the kind's folder ("" when it is right in it) */
    folder: string;
    /** Small PNG preview as a data: URL, when there is one (fetched separately, as the item scrolls into view) */
    thumb: string | null;
    /** There is a picture beside it (or, for a screenshot, it is one) */
    hasThumb: boolean;
    mtime: number;
}

/** A folder inside 姿势 / 动作, as the library shows it */
export interface LibraryFolder {
    name: string;
    /** From the kind's folder, "/" between folders */
    path: string;
    /** Poses / motions in it and in the folders inside it */
    count: number;
}

/** One folder of a tab: the folders in it, then its own files */
export interface LibraryListing {
    kind: LibraryKind;
    /** The folder shown ("" for the kind's own folder); falls back to "" when the asked one is gone */
    folder: string;
    folders: LibraryFolder[];
    items: LibraryItem[];
    /** More files than are listed (a folder of tens of thousands) */
    truncated: boolean;
}

/** The folder a path is in, and each folder above it, for the 「姿势 › 合集 › 站」 path bar */
export function folderTrail(folder: string): { name: string; path: string }[] {
    const parts = folder.split("/").filter(Boolean);
    return parts.map((name, i) => ({ name, path: parts.slice(0, i + 1).join("/") }));
}

/** Name order for the library: packs number their files (01, 02… 10) */
export const byName = (a: string, b: string): number => a.localeCompare(b, "zh", { numeric: true });

/**
 * The order the library shows: what sits right in the folder first, newest first (what was just saved is on top);
 * then each downloaded folder in name order, its files in name order (packs number them: 01, 02… 10).
 */
export function sortLibrary<T extends { name: string; folder: string; mtime: number }>(items: T[]): T[] {
    return [...items].sort((a, b) => {
        if (!a.folder !== !b.folder) return a.folder ? 1 : -1;
        if (!a.folder) return b.mtime - a.mtime;
        return byName(a.folder, b.folder) || byName(a.name, b.name);
    });
}

/** A file name the user typed, made safe: no folders, no characters Finder / Windows refuse, not empty, not too long */
export function safeFileName(name: string): string {
    const cleaned = [...name.replace(/[/\\:*?"<>|\u0000-\u001f]/g, " ").replace(/\s+/g, " ").replace(/^[.\s]+/, "")]
        .slice(0, 60)
        .join("")
        .trim();
    return cleaned || "未命名";
}

/** What the workshop keeps next to a .vpd / .vmd it saves (same name, .json) */
export interface PoseSidecar {
    app: "phrolova-workshop";
    version: 1;
    kind: "pose";
    /** The model it was made on (display name) */
    model: string;
    /** The whole pose, including names MMD's file cannot hold */
    pose: PoseData;
}

export interface MotionSidecar {
    app: "phrolova-workshop";
    version: 1;
    kind: "motion";
    model: string;
    timeline: TimelineData;
}

export interface PresetFile {
    app: "phrolova-workshop";
    version: 1;
    kind: "preset";
    light: LightSettings;
    /** Saved with the lights so a "look" comes back whole */
    render?: RenderSettings;
}

/** What the window gets when it opens */
export interface WorkshopState {
    settings: WorkshopSettings;
    /** Wardrobe models plus the ones opened in the workshop only */
    models: { name: string; path: string; inWardrobe: boolean; missing: boolean }[];
    /** The model the pet wears (a sensible first pick) */
    petModel: string | null;
    /** ~/Documents/弗洛洛工坊 */
    libraryDir: string;
    /** The pet's arm pose for the model the workshop opens with (「从桌宠的手臂姿势开始」) */
    petArmPose: Record<string, ArmPose>;
    debug: boolean;
}
