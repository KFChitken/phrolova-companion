import type { OutfitChoice } from "./outfits.ts";
import type { PartChoice } from "./parts.ts";
// .ts extensions: the Node test runner loads these files directly
import {
    BAILIAN_CHAT_MODELS,
    BAILIAN_JUDGE_MODELS,
    BAILIAN_MEMORY_MODELS,
    type BailianModels,
    type ChatSettings,
    CHAT_MODELS,
    DEFAULT_BAILIAN_MODELS,
    DEFAULT_CHAT_SETTINGS,
    HER_LINES,
    JUDGE_MODELS,
    MEMORY_MODELS
} from "./chat.ts";
import { type ChestMode, type ChestStrength, isChestMode, isChestStrength } from "./chest.ts";
import type { ModelExtent } from "./fit.ts";
import { DEFAULT_HOME, type HomeSettings } from "./home.ts";
import { DEFAULT_IDLE, type IdleSettings } from "./idle.ts";
import type { OnGround, OnWindow } from "./ledge.ts";
import { DEFAULT_PLATFORM, type PlatformSettings } from "./platform.ts";
import { DEFAULT_LIFE, type LifeSettings } from "./life.ts";
import { DEFAULT_PHONE, type PhoneSettings } from "./phone.ts";
import { DEFAULT_PRESETS, type PresetSettings } from "./presets.ts";
import { DEFAULT_VOICE, type VoiceSettings } from "./voice.ts";

export type SizePreset = "S" | "M" | "L";

export interface ModelEntry {
    name: string;
    path: string;
    /** Which game and character it goes under, when set by hand (「归到…」); otherwise worked out from its names */
    group?: { game: string; character: string | null };
}

/** A wardrobe entry as read from config.json: bad ones dropped, a hand-set group cleaned (empty game = none) */
export function normalizeModelEntry(raw: unknown): ModelEntry | null {
    if (!raw || typeof raw !== "object") return null;
    const r = raw as Record<string, unknown>;
    if (typeof r["path"] !== "string" || !r["path"]) return null;
    const entry: ModelEntry = { name: typeof r["name"] === "string" && r["name"] ? r["name"] : r["path"].split(/[\\/]/).pop()!, path: r["path"] };
    const g = r["group"] as Record<string, unknown> | undefined;
    const game = typeof g?.["game"] === "string" ? g["game"].trim().slice(0, 40) : "";
    const character = typeof g?.["character"] === "string" ? g["character"].trim().slice(0, 40) : "";
    if (game) entry.group = { game, character: character || null };
    return entry;
}

export interface AppConfig {
    /** 衣柜：已添加的 PMX 模型 */
    models: ModelEntry[];
    /** 当前穿的那一套 */
    currentModel: string | null;
    /** One standing VMD picked from the menu (the older way; the idle folder's 站着 motions join it) */
    idleMotion: string | null;
    /** What she does on her own while idle: looking at the mouse, gestures, conducting and dancing (shared/idle.ts) */
    idle: IdleSettings;
    physics: boolean;
    /** Push her forearms and hands back out when a motion puts them through her body (needs physics on) */
    bodyContact: boolean;
    size: SizePreset;
    windowPos: { x: number; y: number } | null;
    /** Her own spot on the desktop (the window's top-left): where you last put her down; she walks back to it */
    walkSpot: { x: number; y: number } | null;
    /** 没有待机动作时的手臂姿势（有 VMD 待机动作时由动作决定，这里不起作用） */
    armPose: ArmPose;
    /** 渲染风格：mmd = 模型原本的 MMD 着色；snowbreak = 尘白禁区游戏风 */
    renderStyle: RenderStyle;
    /** Per-model overrides, keyed by PMX path; anything not set falls back to the shared settings above */
    modelSettings: Record<string, ModelSettings>;
    /** How far each model reaches, as last measured (not a setting: the pet window is sized to it, see shared/fit.ts) */
    modelExtents: Record<string, ModelExtent>;
    /**
     * How far each model's skirt and hair swung out from the axis she turns around while she walked or turned round
     * (scene units, the most so far): her window grows that wide about her middle meanwhile (not a setting)
     */
    walkReach: Record<string, number>;
    /** Which way she faces, in degrees: 0 = facing the screen, positive = her face turns toward the right of the screen */
    rotation: number;
    /** After being dropped she falls onto the window below her, or onto the bottom of the screen */
    dropToSurface: boolean;
    /** What she does on top of another app's window: sits on its edge (as she likes / always), or stands as before */
    onWindow: OnWindow;
    /** At the bottom of the screen, where she stands: now and then she sits down there (as she likes), or she always stands */
    onGround: OnGround;
    /** Her own platform on the desktop (「她的台子」): out or not, how it looks, where it is (shared/platform.ts) */
    platform: PlatformSettings;
    /** Global shortcut that hides / brings her back (Electron accelerator syntax) */
    hideShortcut: string;
    /** Talking with her (the API key is not here: it is kept encrypted, see src/main/chat/secrets.ts) */
    chat: ChatSettings;
    /** Her voice: on/off, volume and how the voice model runs */
    voice: VoiceSettings;
    /** Her home: rooms, going out, what she does on her own, picture quality (each room's layout is its own file) */
    home: HomeSettings;
    /** Her rights beside you: bedtime, the reminders she keeps, breaks, how freely she teases you */
    life: LifeSettings;
    /** Talking with her from the phone (paired phones are kept in phone-devices.json, not here) */
    phone: PhoneSettings;
    /** Her pre-made lines: on/off, when the missing recordings are made, a word of her own after some */
    presets: PresetSettings;
}


/** Settings that belong to one model */
export interface ModelSettings {
    armPose?: ArmPose;
    /** Parts (material keys, see shared/parts.ts) hidden from the "隐藏部件" window */
    hiddenParts?: string[];
    outfit?: OutfitChoice;
    /** The model's own switches (material morphs such as "隐藏鞋子") that are turned on */
    switchesOn?: string[];
    /** What moves her chest (right-click → 胸部晃动); missing = auto */
    chest?: ChestMode;
    /** How far the simulated chest spring moves; missing = mid */
    chestStrength?: ChestStrength;
    /** false = load the model as it is, without the natural blushing (see shared/blushAdapt.ts); missing = on */
    blush?: false;
}

/** How one model's chest moves */
export function chestFor(config: AppConfig, modelPath: string | null): { mode: ChestMode; strength: ChestStrength } {
    const own = modelPath ? config.modelSettings[modelPath] : undefined;
    return {
        mode: isChestMode(own?.chest) ? own.chest : "auto",
        strength: isChestStrength(own?.chestStrength) ? own.chestStrength : "mid"
    };
}

/** The arm pose a model actually uses: its own if it has one, otherwise the shared one */
export function armPoseFor(config: AppConfig, modelPath: string | null): ArmPose {
    return (modelPath ? config.modelSettings[modelPath]?.armPose : undefined) ?? config.armPose;
}

/** Which parts a model hides and which of its own switches are on */
export function partChoiceFor(config: AppConfig, modelPath: string | null): PartChoice {
    const own = modelPath ? config.modelSettings[modelPath] : undefined;
    return { hidden: own?.hiddenParts ?? [], switchesOn: own?.switchesOn ?? [], ...(own?.outfit ? { outfit: own.outfit } : {}) };
}

/** Wrap an angle in degrees into [-180, 180) */
export function wrapDegrees(deg: number): number {
    const d = (((deg + 180) % 360) + 360) % 360 - 180;
    return Object.is(d, -0) ? 0 : d;
}

/**
 * Remove a model from the wardrobe (the files on disk are not touched).
 * Its own settings go too; if she is wearing it, she switches to the next one in the list (or the previous one when
 * it was the last), or to nothing when the wardrobe becomes empty.
 */
export function removeModel(config: AppConfig, path: string): AppConfig {
    const index = config.models.findIndex((m) => m.path === path);
    if (index < 0) return config;
    const models = config.models.filter((m) => m.path !== path);
    const { [path]: _removed, ...modelSettings } = config.modelSettings;
    const { [path]: _extent, ...modelExtents } = config.modelExtents ?? {};
    const { [path]: _reach, ...walkReach } = config.walkReach ?? {};
    let currentModel = config.currentModel;
    if (currentModel === path) currentModel = (models[index] ?? models[index - 1])?.path ?? null;
    return { ...config, models, modelSettings, modelExtents, walkReach, currentModel };
}

export type RenderStyle = "mmd" | "snowbreak";

export const RENDER_STYLES: { id: RenderStyle; label: string }[] = [
    { id: "mmd", label: "MMD 原版" },
    { id: "snowbreak", label: "尘白禁区游戏风" }
];

/** 手臂姿势，单位都是度。改 config.json 保存后，程序会自动刷新 */
export interface ArmPose {
    /** 上臂和水平线的夹角：0 = 平举，90 = 垂直贴着身体 */
    down: number;
    /** 上臂往身前摆的角度 */
    forward: number;
    /** 手肘弯曲 */
    elbow: number;
    /** 手指弯曲（大拇指不动） */
    fingers: number;
}

/** Sliders in the tuning panel */
export const ARM_SLIDERS: { key: keyof ArmPose; label: string; hint: string; min: number; max: number }[] = [
    { key: "down", label: "手臂放下", hint: "0 = 平举，90 = 垂直贴着身体", min: 0, max: 90 },
    { key: "forward", label: "往身前摆", hint: "负数 = 往身后", min: -10, max: 40 },
    { key: "elbow", label: "手肘弯曲", hint: "", min: 0, max: 100 },
    { key: "fingers", label: "手指弯曲", hint: "大拇指不动", min: 0, max: 60 }
];

export const ARM_PRESETS: { id: string; label: string; pose: ArmPose }[] = [
    { id: "natural", label: "自然下垂（默认）", pose: { down: 74, forward: 8, elbow: 18, fingers: 24 } },
    { id: "close", label: "贴近身体", pose: { down: 82, forward: 6, elbow: 14, fingers: 26 } },
    { id: "open", label: "稍微张开", pose: { down: 64, forward: 10, elbow: 24, fingers: 20 } }
];

export const DEFAULT_CONFIG: AppConfig = {
    models: [],
    currentModel: null,
    idleMotion: null,
    idle: { ...DEFAULT_IDLE },
    physics: true,
    bodyContact: true,
    size: "M",
    windowPos: null,
    walkSpot: null,
    armPose: { ...ARM_PRESETS[0]!.pose },
    renderStyle: "mmd",
    modelSettings: {},
    modelExtents: {},
    walkReach: {},
    rotation: 0,
    dropToSurface: true,
    onWindow: "auto",
    onGround: "auto",
    platform: { ...DEFAULT_PLATFORM },
    hideShortcut: "Control+Alt+P",
    chat: { ...DEFAULT_CHAT_SETTINGS, bailian: { ...DEFAULT_BAILIAN_MODELS } },
    voice: { ...DEFAULT_VOICE },
    home: { ...DEFAULT_HOME, rooms: [] },
    life: { ...DEFAULT_LIFE, bedtime: { ...DEFAULT_LIFE.bedtime, quietApps: [...DEFAULT_LIFE.bedtime.quietApps] } },
    phone: { ...DEFAULT_PHONE },
    presets: { ...DEFAULT_PRESETS }
};

/** Fills in missing chat settings and drops values that are not allowed */
export function normalizeChatSettings(raw: unknown): ChatSettings {
    const r = (raw && typeof raw === "object" ? raw : {}) as Partial<ChatSettings>;
    const out: ChatSettings = { ...DEFAULT_CHAT_SETTINGS };
    if (CHAT_MODELS.some((m) => m.id === r.model)) out.model = r.model!;
    if (MEMORY_MODELS.some((m) => m.id === r.memoryModel)) out.memoryModel = r.memoryModel!;
    if (typeof r.proactive === "boolean") out.proactive = r.proactive;
    if (typeof r.hotkey === "string") out.hotkey = r.hotkey.trim();
    const budget = Number(r.dailyBudgetUsd);
    if (Number.isFinite(budget) && budget >= 0) out.dailyBudgetUsd = Math.round(budget * 100) / 100;
    if (JUDGE_MODELS.some((m) => m.id === r.proactiveJudge)) out.proactiveJudge = r.proactiveJudge!;
    if (r.provider === "claude" || r.provider === "bailian") out.provider = r.provider;
    out.inHongKong = r.inHongKong === true;
    const b = (r.bailian && typeof r.bailian === "object" ? r.bailian : {}) as Partial<BailianModels>;
    out.bailian = {
        model: BAILIAN_CHAT_MODELS.some((m) => m.id === b.model) ? b.model! : DEFAULT_BAILIAN_MODELS.model,
        memoryModel: BAILIAN_MEMORY_MODELS.some((m) => m.id === b.memoryModel) ? b.memoryModel! : DEFAULT_BAILIAN_MODELS.memoryModel,
        judge: BAILIAN_JUDGE_MODELS.some((m) => m.id === b.judge) ? b.judge! : DEFAULT_BAILIAN_MODELS.judge,
        outingModel: b.outingModel === "qwen3.7-flash" ? "qwen3.7-flash" : DEFAULT_BAILIAN_MODELS.outingModel
    };
    if (HER_LINES.some((h) => h.id === r.herLines)) out.herLines = r.herLines!;
    return out;
}

export const SIZE_PRESETS: Record<SizePreset, { width: number; height: number }> = {
    S: { width: 260, height: 460 },
    M: { width: 340, height: 600 },
    L: { width: 440, height: 780 }
};

/** What the tuning panel shows (main process → panel) */
export interface PanelState {
    modelName: string | null;
    /** Whether the current model has its own arm pose */
    hasOwnPose: boolean;
    pose: ArmPose;
    idleMotion: string | null;
    renderStyle: RenderStyle;
    physics: boolean;
}

/** Live status the pet reports once a second (pet → main process → panel) */
export interface PetStatus {
    fps: number;
    /** Bones driven by the arm pose; 0 = no arm bones found */
    armBones: number;
    hasIdleMotion: boolean;
    /** Bones and morphs that were not found */
    missing: string[];
    /** What moves her chest, in words (see shared/chest.ts) */
    chest?: string;
    /** Broken physics values repaired when the model loaded, in words (see shared/physicsRepair.ts) */
    physicsFix?: string;
}
