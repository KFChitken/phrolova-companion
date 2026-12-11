import { readOutfitChoice, type OutfitChoice } from "./outfits.ts";
// The workshop (工坊): a window for trying out a model: lights, rendering, expressions, poses and short motions.
// Its settings live in userData/workshop.json, apart from config.json; nothing here changes the pet.
// Pure data and checks (no Electron / Babylon) so the main process, the window and the tests share them.

import type { BundleInfo } from "./bundle.ts";
import { HOME_PLACE, MAX_CAST, normalizePlacement, type Placement } from "./cast.ts";
import type { ChestMode, ChestStrength } from "./chest.ts";
import type { ArmPose } from "./config.ts";
import { cleanPose, type PoseData } from "./pose.ts";
import { normalizeSets, SET_EXTS, type SetMember } from "./sets.ts";
import { emptyTimeline, normalizeTimeline, type TimelineData } from "./timeline.ts";
import type { ModelPlace } from "./wardrobe.ts";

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
    /** How much darker the ambient light is from below than from above (0 = the same all round, 1 = none from below) */
    ambientFalloff: number;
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
/** toon = the model's own light-to-shade steps (MMD's toon textures); soft = a smooth gradient worked out here */
export type Shading = "toon" | "soft";

export interface RenderSettings {
    style: RenderStyleId;
    snowbreak: SnowbreakParams;
    outline: boolean;
    /** Outline width as a multiple of the model's own */
    outlineScale: number;
    /** One colour for every outline; null = the model's own (or the style's matching colours) */
    outlineColor: string | null;
    shading: Shading;
    /** soft shading: how gradual the turn from light to shade is (0 = a sharp line, 1 = as gradual as real light) */
    softness: number;
    /** soft shading: how dark the side away from the light gets (0 = no shade, 1 = nearly black) */
    shadowDepth: number;
    /** Shadows fall on her own body too (hair on the face, arms on the body...), not only on the floor */
    selfShadow: boolean;
    /** Ambient occlusion: darkening in creases and where parts meet; 0 = off */
    ao: number;
    /** Film-like tone mapping: bright parts roll off softly instead of clipping to white */
    filmic: boolean;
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
    /** Push forearms and hands back out of the body (with physics on); what is saved is never pushed */
    bodyContact: boolean;
    wireframe: boolean;
    bones: boolean;
}

/** Where she looks on top of her pose: nowhere else, the camera, the mouse, or the nearest other person */
export type Gaze = "fixed" | "camera" | "mouse" | "other";
export const GAZES: readonly Gaze[] = ["fixed", "camera", "mouse", "other"];
export type WorkshopTab = "light" | "render" | "face" | "pose" | "model";

/** One person on the stage, as she was left: her model, her spot, and the work on her */
export interface CastMember {
    path: string;
    place: Placement;
    /** Not drawn (kept on the stage with her work) */
    hidden: boolean;
    gaze: Gaze;
    /** The pose being edited and the keyframes being made (null: start from the pet's arms) */
    pose: PoseData | null;
    timeline: TimelineData;
    /** The name the timeline was last saved or opened as, offered again when saving */
    motionName: string | null;
}

export interface WorkshopSettings {
    /** Who is on the stage (the first time: nobody yet; the window then puts the pet's model there) */
    cast: CastMember[];
    /** Which of them the panels, the posing overlay and the library work on */
    selected: number;
    /**
     * Models once opened with 「打开其他 PMX…」 and kept out of the wardrobe. Only read, to move them into the wardrobe
     * (every model is the pet's and the workshop's now); always empty after that.
     */
    extraModels: string[];
    light: LightSettings;
    render: RenderSettings;
    /** Camera lens, degrees of vertical view */
    fov: number;
    autoBlink: boolean;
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
    outfits?: Record<string, OutfitChoice>;
    /** Stages and props on the stage (场景道具), in the order they were put there */
    sets: SetMember[];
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
            ambientFalloff: 0,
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
            ambientFalloff: 0,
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
            ambientFalloff: 0,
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
            ambientFalloff: 0,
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
            ambientFalloff: 0,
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
    shading: "toon",
    softness: 0.6,
    shadowDepth: 0.6,
    selfShadow: false,
    ao: 0,
    filmic: false,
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
    bodyContact: true,
    wireframe: false,
    bones: false
};

// ---------- looks (一键效果): lights and rendering together ----------

/** The render settings a look sets; the rest (resolution, anti-aliasing, depth of field, physics, debug) stay as they are */
export const LOOK_RENDER_KEYS = [
    "style",
    "outline",
    "outlineScale",
    "outlineColor",
    "shading",
    "softness",
    "shadowDepth",
    "selfShadow",
    "ao",
    "filmic",
    "bloom",
    "exposure",
    "contrast",
    "saturation",
    "vignette"
] as const;
export type LookRender = Pick<RenderSettings, (typeof LOOK_RENDER_KEYS)[number]>;

export interface Look {
    id: string;
    label: string;
    /** One line on what it is for, shown under the buttons */
    hint: string;
    light: LightSettings;
    render: LookRender;
}

const lookRender = (r: Partial<LookRender>): LookRender => {
    const out = {} as Record<string, unknown>;
    for (const k of LOOK_RENDER_KEYS) out[k] = k in r ? r[k] : DEFAULT_RENDER[k];
    return out as unknown as LookRender;
};

export const LOOKS: Look[] = [
    {
        id: "mmd",
        label: "MMD 原样",
        hint: "模型自带的卡通明暗和描边，和桌宠一样的灯光。",
        light: { ...DEFAULT_LIGHT },
        render: lookRender({})
    },
    {
        // like a Blender render: plain mid-grey backdrop, light from the upper front, soft gradual shading,
        // shadows and darker creases on the body, no outlines
        id: "soft-real",
        label: "柔光写实",
        hint: "像 Blender 渲染图：中灰背景、柔和的明暗过渡、缝隙和身上的影子，没有描边。",
        light: {
            sunAzimuth: -40,
            sunElevation: 40,
            sunColor: "#fff4e8",
            sunIntensity: 1,
            ambientColor: "#c9ced8",
            ambientIntensity: 0.38,
            ambientFalloff: 0.6,
            rim: false,
            rimColor: "#ffffff",
            rimIntensity: 0.4,
            shadow: false,
            shadowSoftness: 0.5,
            background: "color",
            backgroundColor: "#404040",
            floor: false
        },
        render: lookRender({ outline: false, shading: "soft", softness: 1, shadowDepth: 0.92, selfShadow: true, ao: 1.2, contrast: 1.05 })
    },
    {
        // still the anime look (outlines, a clear light / shade line) but with the body's volume showing
        id: "sculpt",
        label: "立体光影",
        hint: "还是动漫的样子（有描边），但明暗交界柔一些、加了身上的影子，身体更有体积感。",
        light: {
            sunAzimuth: -50,
            sunElevation: 35,
            sunColor: "#ffffff",
            sunIntensity: 0.75,
            ambientColor: "#dde3ff",
            ambientIntensity: 0.3,
            ambientFalloff: 0.4,
            rim: false,
            rimColor: "#dbe6ff",
            rimIntensity: 0.5,
            shadow: true,
            shadowSoftness: 0.4,
            background: "color",
            backgroundColor: "#2b2d34",
            floor: true
        },
        render: lookRender({ outline: true, outlineScale: 0.7, shading: "soft", softness: 0.4, shadowDepth: 0.7, selfShadow: true, ao: 0.8, contrast: 1.05 })
    },
    {
        // one strong light from the side, little fill: half of her in deep shade, every curve drawn by the light line
        id: "side",
        label: "戏剧侧光",
        hint: "一盏强光从侧面打过来，另一半落在深影里，身体的曲线最明显。",
        light: {
            sunAzimuth: 75,
            sunElevation: 20,
            sunColor: "#ffe6cc",
            sunIntensity: 1.4,
            ambientColor: "#7d8aa8",
            ambientIntensity: 0.18,
            ambientFalloff: 0.6,
            rim: true,
            rimColor: "#9fc3ff",
            rimIntensity: 0.7,
            shadow: false,
            shadowSoftness: 0.4,
            background: "color",
            backgroundColor: "#17181c",
            floor: false
        },
        render: lookRender({ outline: false, shading: "soft", softness: 0.75, shadowDepth: 1, selfShadow: true, ao: 1.2, contrast: 1.15, vignette: 0.3 })
    },
    {
        // light from high above, like a sculpture in a gallery: the undersides (chin, chest, hips, knees) fall into
        // shade, so every rounded form shows
        id: "top",
        label: "顶光雕塑",
        hint: "光从头顶斜上方照下来，下巴、胸下、臀下、膝盖下面都落进影子里，像美术馆里的雕塑。",
        light: {
            sunAzimuth: -15,
            sunElevation: 68,
            sunColor: "#fffaf2",
            sunIntensity: 1.3,
            ambientColor: "#b9c0cc",
            ambientIntensity: 0.28,
            ambientFalloff: 0.8,
            rim: false,
            rimColor: "#ffffff",
            rimIntensity: 0.5,
            shadow: false,
            shadowSoftness: 0.4,
            background: "color",
            backgroundColor: "#2a2a2a",
            floor: false
        },
        render: lookRender({ outline: false, shading: "soft", softness: 0.8, shadowDepth: 1, selfShadow: true, ao: 1.3, contrast: 1.1 })
    }
];

/** The settings after choosing a look: its lights, and its part of the render settings */
export function withLook(render: RenderSettings, look: Look): { light: LightSettings; render: RenderSettings } {
    return { light: { ...look.light }, render: { ...render, snowbreak: { ...render.snowbreak }, ...look.render } };
}

/** Which look the settings match exactly, if any (to mark its button) */
export function currentLook(light: LightSettings, render: RenderSettings): string | null {
    for (const look of LOOKS) {
        const sameLight = (Object.keys(look.light) as (keyof LightSettings)[]).every((k) => look.light[k] === light[k]);
        const sameRender = LOOK_RENDER_KEYS.every((k) => look.render[k] === render[k]);
        if (sameLight && sameRender) return look.id;
    }
    return null;
}

export const DEFAULT_WORKSHOP: WorkshopSettings = {
    cast: [],
    selected: 0,
    extraModels: [],
    light: { ...DEFAULT_LIGHT },
    render: { ...DEFAULT_RENDER, snowbreak: { ...DEFAULT_SNOWBREAK } },
    fov: 30,
    autoBlink: true,
    tab: "pose",
    showLibrary: true,
    showTimeline: true,
    symmetry: false,
    allBones: false,
    localAxes: true,
    screenshotScale: 2,
    hiddenParts: {},
    switchesOn: {},
    sets: []
};

export function newCastMember(path: string, place: Placement = HOME_PLACE): CastMember {
    return { path, place: { ...place }, hidden: false, gaze: "fixed", pose: null, timeline: emptyTimeline(), motionName: null };
}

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
        ambientFalloff: num(r.ambientFalloff, 0, 1, d.ambientFalloff),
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
        shading: oneOf(r.shading, ["toon", "soft"] as const, d.shading),
        softness: num(r.softness, 0, 1, d.softness),
        shadowDepth: num(r.shadowDepth, 0, 1, d.shadowDepth),
        selfShadow: bool(r.selfShadow, d.selfShadow),
        ao: num(r.ao, 0, 2, d.ao),
        filmic: bool(r.filmic, d.filmic),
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
        bodyContact: bool(r.bodyContact, d.bodyContact),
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
    const outfits: Record<string, OutfitChoice> = {};
    for (const [path, value] of Object.entries(obj(r.outfits))) {
        const choice = readOutfitChoice(value);
        if (choice) outfits[path] = choice;
    }
    const member = (raw: unknown): CastMember | null => {
        const m = obj(raw);
        if (typeof m.path !== "string" || !m.path) return null;
        return {
            path: m.path,
            place: normalizePlacement(m.place),
            hidden: bool(m.hidden, false),
            gaze: oneOf(m.gaze, GAZES, "fixed"),
            pose: m.pose && typeof m.pose === "object" ? cleanPose(m.pose) : null,
            timeline: normalizeTimeline(m.timeline),
            motionName: typeof m.motionName === "string" && m.motionName ? m.motionName : null
        };
    };
    let cast: CastMember[];
    if (Array.isArray(r.cast)) cast = r.cast.map(member).filter((m): m is CastMember => !!m).slice(0, MAX_CAST);
    else {
        // settings from before there could be more than one: the model that was open, with the work left on it
        const one = member({ path: r.modelPath, gaze: r.gaze, pose: r.pose, timeline: r.timeline, motionName: r.motionName });
        cast = one ? [one] : [];
    }
    return {
        cast,
        selected: Math.round(num(r.selected, 0, Math.max(0, cast.length - 1), 0)),
        extraModels: Array.isArray(r.extraModels) ? [...new Set(r.extraModels.filter((p): p is string => typeof p === "string" && !!p))] : [],
        light: normalizeLight(r.light),
        render: normalizeRender(r.render),
        fov: num(r.fov, 10, 90, d.fov),
        autoBlink: bool(r.autoBlink, d.autoBlink),
        tab: oneOf(r.tab, ["light", "render", "face", "pose", "model"] as const, d.tab),
        showLibrary: bool(r.showLibrary, d.showLibrary),
        showTimeline: bool(r.showTimeline, d.showTimeline),
        symmetry: bool(r.symmetry, d.symmetry),
        allBones: bool(r.allBones, d.allBones),
        localAxes: bool(r.localAxes, d.localAxes),
        screenshotScale: oneOf(r.screenshotScale, [1, 2, 4] as const, d.screenshotScale),
        hiddenParts: perModel(r.hiddenParts),
        switchesOn: perModel(r.switchesOn),
        ...(Object.keys(outfits).length ? { outfits } : {}),
        sets: normalizeSets(r.sets)
    };
}

// ---------- the library folder (~/Documents/弗洛洛工坊/) ----------

export type LibraryKind = "pose" | "motion" | "combo" | "preset" | "shot" | "set";

export const LIBRARY_FOLDERS: Record<LibraryKind, string> = { pose: "姿势", motion: "动作", combo: "组合", preset: "预设", shot: "截图", set: "场景道具" };
/** What the workshop itself writes in each folder (场景道具 holds only what was copied in) */
export const LIBRARY_EXT: Record<LibraryKind, string> = { pose: ".vpd", motion: ".vmd", combo: ".json", preset: ".json", shot: ".png", set: ".pmx" };
export const LIBRARY_KINDS = Object.keys(LIBRARY_FOLDERS) as LibraryKind[];
export const isLibraryKind = (v: unknown): v is LibraryKind => typeof v === "string" && v in LIBRARY_FOLDERS;

/**
 * What each tab lists. Poses are also shared as one-frame .vmd files, so the 姿势 tab shows .vmd too (one that turns
 * out to be a whole motion just plays). A combo is a .json right in 组合 (the folder of the same name beside it holds
 * its people's own files, and is not listed).
 */
export const LIBRARY_LIST_EXT: Record<LibraryKind, readonly string[]> = {
    pose: [".vpd", ".vmd"],
    motion: [".vmd"],
    combo: [".json"],
    preset: [".json"],
    shot: [".png"],
    set: SET_EXTS
};
/**
 * How many folders deep poses and motions are looked for: a download unzips into a folder (often with folders
 * inside: a big pack sorts its poses by kind), and it should show up as it is, dropped into 姿势 / 动作.
 */
export const LIBRARY_DEPTH: Record<LibraryKind, number> = { pose: 8, motion: 8, combo: 0, preset: 0, shot: 0, set: 6 };
/** Pictures a pack may ship beside a pose (same name): the workshop's own .png first, then a pack's .jpg */
export const THUMB_EXT = [".png", ".jpg", ".jpeg"] as const;

/**
 * What comes with a dance in its folder: the camera file, a face (expressions / lip-sync) file, the music. Found by the
 * main process when a .vmd is opened; `ref` asks it for the file's bytes (the window never sees paths).
 */
export interface StageCompanion {
    kind: "camera" | "face" | "audio";
    /** File name without the extension */
    name: string;
    /** Lower case, with the dot: ".wav" */
    ext: string;
    ref: string;
}

// ---------- 边播边调 ----------

/** File beside a motion of 动作 that keeps what was changed while it played (「存进这个动作」) */
export const TWEAK_SUFFIX = " 调整";

/**
 * What was changed on top of a motion from a file while it played: expressions set by hand (each one overrides the
 * motion's own) and, if she was moved meanwhile, where she stands. Kept with that play of it; 「存进这个动作」 writes
 * it beside the file.
 */
export interface SavedTweak {
    morphs: Record<string, number>;
    place?: Placement;
}

const TWEAK_MAX_MORPHS = 500;

export function normalizeTweak(raw: unknown): SavedTweak | null {
    if (!raw || typeof raw !== "object") return null;
    const r = raw as Record<string, unknown>;
    const morphs: Record<string, number> = {};
    if (r["morphs"] && typeof r["morphs"] === "object") {
        for (const [k, v] of Object.entries(r["morphs"] as Record<string, unknown>).slice(0, TWEAK_MAX_MORPHS)) {
            if (k && k.length <= 64 && typeof v === "number" && Number.isFinite(v) && v > 0) morphs[k] = Math.min(1, v);
        }
    }
    const out: SavedTweak = { morphs };
    if (r["place"] && typeof r["place"] === "object") out.place = normalizePlacement(r["place"]);
    return out;
}

/** Nothing changed: no file is kept */
export const emptyTweak = (t: SavedTweak | null | undefined): boolean => !t || (!Object.keys(t.morphs).length && !t.place);

/** 「配镜头/表情/音乐…」: what was picked for a dance */
export interface AttachReply {
    /** What goes with it now (camera first, then face files, then music) */
    companions: StageCompanion[];
    /** Picked files it could not take: someone's motion, not a camera / face / music file, a fourth face file */
    rejected: { name: string; why: "body" | "unknown" | "full" }[];
    /** Copied next to the motion in 动作: they open with it from now on */
    saved: boolean;
    /** The motion in 动作 (as listed), when it is one */
    rel: string | null;
    /** The motion's name (null: none, they go on the stage) */
    motion: string | null;
}

/** Music the workshop plays (what Chromium can decode) */
export const AUDIO_EXTS: readonly string[] = [".wav", ".mp3", ".ogg", ".m4a", ".aac", ".flac", ".opus"];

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
    /** A motion: what opens with it (named like it or copied for it) and whether 「存进这个动作」 kept changes for it */
    extras?: { camera: boolean; music: boolean; faces: number; tweak: boolean };
}

/** A folder inside 姿势 / 动作, as the library shows it */
export interface LibraryFolder {
    name: string;
    /** From the kind's folder, "/" between folders */
    path: string;
    /** Poses / motions in it and in the folders inside it */
    count: number;
    /** It is one dance (or one pose for a few people) with what goes with it: shown as one item */
    bundle?: BundleInfo | null;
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

/**
 * 找回镜头、表情和音乐: for the motions of 动作 that lacked a camera, music or face file, what was copied next to them from their
 * original download, and which originals were not found. Folders are shown as the user knows them (「下载/某舞蹈」).
 */
export interface RecoverReport {
    found: { name: string; motion: string; camera: boolean; music: boolean; face: boolean; from: string }[];
    missing: { name: string; motion: string }[];
    /** Motions that had a camera and music already */
    complete: number;
    /** Where it looked: 下载 / 桌面 / 文稿, or the folder picked */
    searched: string[];
    /** Of those, the ones it was not allowed to read */
    unreadable: string[];
    /** Too many files: it stopped before looking everywhere */
    capped: boolean;
    /** .rar / .7z files seen (what is in them cannot be looked at) */
    archives: number;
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
/** One wardrobe model in the workshop's 「刷新脸红」 list (see shared/blushAdapt.ts) */
export interface BlushModelReport {
    path: string;
    name: string;
    /** own = its own blush now fades in; added = a painted one was added; ready = it already faded; skipped = not changed */
    outcome: "own" | "added" | "ready" | "skipped";
    detail: string;
    tears: boolean;
    /** Turned off for this model: it loads as it is */
    off: boolean;
}

export interface WorkshopState {
    settings: WorkshopSettings;
    /** The wardrobe (the pet's models are the workshop's too), each with the game and character it goes under */
    models: { name: string; path: string; missing: boolean; place: ModelPlace }[];
    /** The model the pet wears (a sensible first pick) */
    petModel: string | null;
    /** ~/Documents/弗洛洛工坊 */
    libraryDir: string;
    /** The pet's arm pose for the model the workshop opens with (「从桌宠的手臂姿势开始」) */
    petArmPose: Record<string, ArmPose>;
    /** What moves each model's chest (right-click → 胸部晃動 on the pet, or 渲染 → 物理 here): one setting for both */
    petChest: Record<string, { mode: ChestMode; strength: ChestStrength }>;
    debug: boolean;
}
