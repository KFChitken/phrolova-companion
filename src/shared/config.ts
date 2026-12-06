import { type ChatSettings, CHAT_MODELS, DEFAULT_CHAT_SETTINGS } from "./chat";

export type SizePreset = "S" | "M" | "L";

export interface ModelEntry {
    name: string;
    path: string;
}

export interface AppConfig {
    /** 衣柜：已添加的 PMX 模型 */
    models: ModelEntry[];
    /** 当前穿的那一套 */
    currentModel: string | null;
    /** 待机 VMD 动作；为空时用程序自带的呼吸/放下手臂 */
    idleMotion: string | null;
    physics: boolean;
    size: SizePreset;
    windowPos: { x: number; y: number } | null;
    /** 没有待机动作时的手臂姿势（有 VMD 待机动作时由动作决定，这里不起作用） */
    armPose: ArmPose;
    /** 渲染风格：mmd = 模型原本的 MMD 着色；snowbreak = 尘白禁区游戏风 */
    renderStyle: RenderStyle;
    /** Per-model overrides, keyed by PMX path; anything not set falls back to the shared settings above */
    modelSettings: Record<string, ModelSettings>;
    /** Talking with her (the API key is not here: it is kept encrypted, see src/main/chat/secrets.ts) */
    chat: ChatSettings;
}

/** Settings that belong to one model */
export interface ModelSettings {
    armPose?: ArmPose;
}

/** The arm pose a model actually uses: its own if it has one, otherwise the shared one */
export function armPoseFor(config: AppConfig, modelPath: string | null): ArmPose {
    return (modelPath ? config.modelSettings[modelPath]?.armPose : undefined) ?? config.armPose;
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
    physics: true,
    size: "M",
    windowPos: null,
    armPose: { ...ARM_PRESETS[0]!.pose },
    renderStyle: "mmd",
    modelSettings: {},
    chat: { ...DEFAULT_CHAT_SETTINGS }
};

/** Fills in missing chat settings and drops values that are not allowed */
export function normalizeChatSettings(raw: unknown): ChatSettings {
    const r = (raw && typeof raw === "object" ? raw : {}) as Partial<ChatSettings>;
    const out: ChatSettings = { ...DEFAULT_CHAT_SETTINGS };
    if (CHAT_MODELS.some((m) => m.id === r.model)) out.model = r.model!;
    if (CHAT_MODELS.some((m) => m.id === r.memoryModel)) out.memoryModel = r.memoryModel!;
    if (typeof r.proactive === "boolean") out.proactive = r.proactive;
    if (typeof r.hotkey === "string") out.hotkey = r.hotkey.trim();
    const budget = Number(r.dailyBudgetUsd);
    if (Number.isFinite(budget) && budget >= 0) out.dailyBudgetUsd = Math.round(budget * 100) / 100;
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
}
