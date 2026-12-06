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
    /** 没有待机动作时手臂放下的角度（度）；方向反了就改成负数 */
    armDownDegrees: number;
}

export const DEFAULT_CONFIG: AppConfig = {
    models: [],
    currentModel: null,
    idleMotion: null,
    physics: true,
    size: "M",
    windowPos: null,
    armDownDegrees: 38
};

export const SIZE_PRESETS: Record<SizePreset, { width: number; height: number }> = {
    S: { width: 260, height: 460 },
    M: { width: 340, height: 600 },
    L: { width: 440, height: 780 }
};
