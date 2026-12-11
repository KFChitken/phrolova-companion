// How to run the Python voice service with uv. No Electron imports, so the tests can load this file.
import { existsSync } from "node:fs";
import { delimiter, join } from "node:path";

import type { SttState, VoiceLanguage, VoiceSettings } from "../../shared/voice";

/** The Python version the voice service is locked and tested with */
export const PYTHON_VERSION = "3.11";

/**
 * Where uv may be. Apps started from Finder get a minimal PATH, so the usual install locations
 * (Homebrew on Apple silicon and Intel, the official installer, cargo) are checked by name first.
 */
export function uvCandidates(env: NodeJS.ProcessEnv, home: string): string[] {
    const list = [
        env["PHROLOVA_UV"],
        "/opt/homebrew/bin/uv",
        "/usr/local/bin/uv",
        join(home, ".local", "bin", "uv"),
        join(home, ".cargo", "bin", "uv"),
        ...(env["PATH"] ?? "").split(delimiter).filter(Boolean).map((dir) => join(dir, "uv"))
    ];
    return [...new Set(list.filter((p): p is string => !!p))];
}

export function findUv(env: NodeJS.ProcessEnv, home: string, exists: (p: string) => boolean = existsSync): string | null {
    return uvCandidates(env, home).find((p) => exists(p)) ?? null;
}

export interface ServiceCommandOptions {
    /** Folder with the voice service's pyproject.toml */
    projectDir: string;
    /** Where models and the Python environment live (userData/voice) */
    voiceDir: string;
    settings: Pick<VoiceSettings, "device" | "bert"> & Partial<Pick<VoiceSettings, "emotionModel" | "language">>;
    /** Tones instead of her voice: no models, no torch (tests) */
    fake: boolean;
}

/** `uv run` arguments shared by serve and setup */
function uvRun(o: ServiceCommandOptions): string[] {
    return [
        "run",
        "--project",
        o.projectDir,
        "--frozen",
        ...(o.fake ? [] : ["--extra", "gsv", "--extra", "stt", ...(o.settings.emotionModel ? ["--extra", "emotion"] : [])]),
        "--python",
        PYTHON_VERSION,
        "--quiet",
        "phrolova-voice"
    ];
}

function engineArgs(o: ServiceCommandOptions): string[] {
    return [
        "--voice-dir",
        o.voiceDir,
        "--device",
        o.settings.device,
        o.settings.bert ? "--bert" : "--no-bert",
        // her English voice (Rae Lim); Chinese is the service's default
        ...(o.settings.language === "en" ? ["--language", "en"] : [])
    ];
}

/** The file `phrolova-voice setup` writes once a language's voice is downloaded (see voice-service/phrolova_voice/paths.py) */
export function installedFile(language: VoiceLanguage): string {
    return language === "zh" ? "installed.json" : `installed-${language}.json`;
}

/** Where the pre-made lines of a language are recorded */
export function presetsFolder(language: VoiceLanguage): string {
    return language === "zh" ? "presets" : `presets-${language}`;
}

export function serveArgs(o: ServiceCommandOptions & { port: number; parentPid: number }): string[] {
    return [
        ...uvRun(o),
        "serve",
        ...engineArgs(o),
        "--port",
        String(o.port),
        "--parent-pid",
        String(o.parentPid),
        ...(o.settings.emotionModel ? ["--emotion-model"] : []),
        ...(o.fake ? ["--fake"] : [])
    ];
}

export function setupArgs(o: ServiceCommandOptions): string[] {
    return [...uvRun(o), "setup", ...engineArgs(o)];
}

/** Environment for the service: the token, and the Python environment kept next to the models, not in the app */
export function serviceEnv(base: NodeJS.ProcessEnv, voiceDir: string, token: string): NodeJS.ProcessEnv {
    return {
        ...base,
        PHROLOVA_VOICE_TOKEN: token,
        UV_PROJECT_ENVIRONMENT: join(voiceDir, "venv"),
        // Python's compiled files go next to the models too, not into the voice-service folder (inside 弗洛洛.app)
        PYTHONPYCACHEPREFIX: join(voiceDir, "pycache"),
        PYTHONUNBUFFERED: "1",
        PYTORCH_ENABLE_MPS_FALLBACK: "1"
    };
}

/** What the menu says about listening */
export function listenLabel(stt: SttState, hotkey: string): string {
    switch (stt) {
        case "ready":
            return hotkey ? `听你说话：已就绪（${hotkey}）` : "听你说话：已就绪（用输入框里的麦克风）";
        case "downloading":
            return "听你说话：正在下载语音识别模型…";
        case "loading":
            return "听你说话：正在加载…";
        case "error":
            return "听你说话：出错了（看语音日志）";
        case "missing":
            return "听你说话：还没有语音识别模型";
        default:
            return "听你说话：要先打开她的声音";
    }
}

/** What the menu shows for each state */
export function statusLabel(
    state: string,
    message: string | undefined,
    settings: Pick<VoiceSettings, "device" | "bert"> & Partial<Pick<VoiceSettings, "language">>
): string {
    const english = settings.language === "en";
    // BERT only helps Chinese, so it is not loaded for her English voice
    const engine = `${settings.device === "mps" ? "GPU" : "CPU"}${settings.bert && !english ? " · BERT" : ""}`;
    const voice = english ? "她的英文声音" : "她的声音";
    switch (state) {
        case "off":
            return "她的声音已关闭";
        case "no-uv":
            return "需要先装 uv（终端里运行 brew install uv）";
        case "not-installed":
            return `还没下载${voice}`;
        case "installing":
            return english ? "正在下载她的英文声音（约 330 MB）…" : "正在下载她的声音…";
        case "starting":
            return "语音服务启动中…";
        case "loading":
            return `正在加载${voice}（${engine}）…`;
        case "ready":
            return `${voice}已就绪（${engine}）`;
        default:
            return `语音出错：${(message ?? "未知错误").slice(0, 60)}`;
    }
}
