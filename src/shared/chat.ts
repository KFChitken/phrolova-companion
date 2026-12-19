// Types shared by the chat core (main process), the pet window, the chat windows, and later the voice
// and "home" features. Everything here is plain data so it can cross IPC.
import type { HeardVoice, SpeakerVerdict } from "./listen.ts";
import type { RoomView } from "./roomAbout.ts";

/** The emotions Claude may tag a sentence with; each maps to facial morphs on her (shared/emotionFaces.ts) */
export const EMOTIONS = [
    "平静",
    "微笑",
    "轻笑",
    "眯眼笑",
    "羞笑",
    "害羞",
    "脸红",
    "期待",
    "得意",
    "惊讶",
    "疑惑",
    "思考",
    "尴尬",
    "无语",
    "皱眉",
    "不悦",
    "生气",
    "哀伤",
    "落泪"
] as const;
export type Emotion = (typeof EMOTIONS)[number];

/**
 * Actions Claude may tag a sentence with. 点头 / 摇头 / 歪头 / 别过脸 are done with head bones; the rest need VMD
 * motions (抬手指挥 is also made in code); 跳舞 is one of her dances; 走过来 / 走开 walk her about
 */
export const ACTIONS = ["点头", "摇头", "歪头", "别过脸", "抬手指挥", "抱臂", "托腮", "行礼", "跳舞", "走过来", "走开"] as const;
export type Action = (typeof ACTIONS)[number];
/** Actions that walk her on the desktop: her rules list them only while she may walk about */
export const WALK_ACTIONS: readonly Action[] = ["走过来", "走开"];

/** Where a message came from: the pet's input bar, her home, a voice message on the Mac, or the phone */
/** Where a message came from: the pet's input bar, her home, speaking at the Mac, typing on the phone, a video call */
export type ChatSource = "pet" | "home" | "voice" | "phone" | "call";
export type InterruptReason = "user_speaking" | "new_message" | "manual";
/** done = finished; interrupted; budget = daily spending cap reached (a local line was shown);
 *  silent = she chose not to speak first; error = an `error` event came right before */
export type EndReason = "done" | "interrupted" | "budget" | "silent" | "error";
export type PlaybackPhase = "start" | "progress" | "end";

export interface SendMeta {
    /** Emotion the speech recogniser heard in the user's voice (a hint, not a fact); older pages send only this */
    userEmotion?: string;
    /** A spoken message: how it sounded and whose voice it was (put into words by src/main/chat/hearing.ts) */
    voice?: HeardVoice;
}

/** What the "home" feature tells the chat core about where she is; null fields = not at home */
export interface ChatContext {
    place: string | null;
    furniture: string[] | null;
    /** In one of her rendered rooms: what is in it, what she does there (shared/roomAbout.ts) */
    room?: RoomView | null;
    /** Her other rooms, where she might go (she picks where she is herself), with what she does in each */
    elsewhere?: ElsewhereRoom[] | null;
}

/** One of her other rooms, by what she calls it (卧室), and the names of what she does there (for 「做=…」) */
export interface ElsewhereRoom {
    label: string;
    canDo: string[];
}

/** Voice playback progress, reported by the voice feature and re-broadcast to every window */
export interface Playback {
    turnId: number;
    index: number;
    phase: PlaybackPhase;
    /** Position in the sentence's `speak` text */
    charIndex?: number;
}

export type ChatEvent =
    /** `picture`: the name of a picture you gave her with it (`text` may then be empty) */
    | { type: "user"; text: string; source: ChatSource; speaker?: SpeakerVerdict; picture?: string }
    /** `source`: where the message she is answering came from (null when she speaks first) */
    | { type: "start"; turnId: number; proactive: boolean; source: ChatSource | null }
    | {
          type: "sentence";
          turnId: number;
          /** 0-based; (turnId, index) is unique */
          index: number;
          /** Text to show: tags removed */
          display: string;
          /** Text to speak: also without stage directions in brackets, emoji and decorative symbols */
          speak: string;
          emotion: Emotion;
          action: Action | null;
          /** A furniture name from the latest setContext, or null */
          goTo: string | null;
          /**
           * Something she does now (a name from the latest setContext's room.canDo), or null; with `goRoom`, what she
           * does there (a name from that room's canDo)
           */
          doIt: string | null;
          /** She goes to another of her rooms (a label from the latest setContext's elsewhere), or null */
          goRoom?: string | null;
      }
    | ({ type: "playback" } & Playback)
    /** She told you about something she read on the web: a link card under her words */
    | { type: "share"; turnId: number; title: string; url: string; source: string }
    | { type: "end"; turnId: number; reason: EndReason }
    | { type: "error"; turnId: number; message: string; fallbackLine: string };

/**
 * Whose models she talks with. Claude can't be used while you are in Hong Kong or mainland China (Anthropic doesn't
 * serve those regions, through any channel): 阿里云百炼 (Alibaba Cloud Model Studio, international site, Singapore) can.
 */
export type ProviderId = "claude" | "bailian";

export const PROVIDERS: { id: ProviderId; label: string; note: string }[] = [
    { id: "claude", label: "Claude", note: "Anthropic 的模型。人在香港、中国大陆时不能用" },
    { id: "bailian", label: "阿里云百炼", note: "国际站新加坡区：Qwen 聊天、看图、上网，Kimi 整理记忆。香港、大陆、美国都能用" }
];

export type ClaudeChatModelId = "claude-sonnet-5-5" | "claude-opus-5-5" | "claude-haiku-5-5";
export type BailianChatModelId = "qwen3.7-plus" | "kimi-k3.1-pro";
export type ChatModelId = ClaudeChatModelId | BailianChatModelId;
/** Models that can fold conversations into memory: the chat models, plus Fable (too slow to start talking) */
export type ClaudeMemoryModelId = ClaudeChatModelId | "claude-fable-5-2";
export type BailianMemoryModelId = "kimi-k3.1-pro" | "qwen3.7-plus";
export type MemoryModelId = ClaudeMemoryModelId | BailianMemoryModelId;
/** Every model the app calls; qwen3.7-flash only works behind the scenes (deciding whether to speak, web searches) */
export type ModelId = MemoryModelId | "qwen3.7-flash";

/** Whose model this is */
export function providerOf(model: ModelId): ProviderId {
    return model.startsWith("claude-") ? "claude" : "bailian";
}

export const CHAT_MODELS: { id: ClaudeChatModelId; label: string; note: string }[] = [
    { id: "claude-sonnet-5-5", label: "Claude Sonnet 5.5（推荐）", note: "开口快（回之前先想一下），中文角色扮演够好" },
    { id: "claude-opus-5-5", label: "Claude Opus 5.5", note: "更细腻，开口慢一些，费用约 2 倍" },
    { id: "claude-haiku-5-5", label: "Claude Haiku 5.5", note: "最便宜，角色味道弱" }
];

export const BAILIAN_CHAT_MODELS: { id: BailianChatModelId; label: string; note: string }[] = [
    { id: "qwen3.7-plus", label: "Qwen3.7-Plus（推荐）", note: "开口快，能看图，约是 Opus 的十分之一价" },
    { id: "kimi-k3.1-pro", label: "Kimi K3.1 Pro", note: "写作分最高，但每句都先想一想，开口慢，约是 Qwen 的 5 倍价" }
];

export const MEMORY_MODELS: { id: ClaudeMemoryModelId; label: string; note: string }[] = [
    { id: "claude-opus-5-5", label: "Claude Opus 5.5（推荐）", note: "Opus：细腻，整理一次约 0.1–0.2 美元。" },
    { id: "claude-fable-5-2", label: "Claude Fable 5.2", note: "Fable：推测和日记最细腻，整理一次约 0.3–0.55 美元，是 Opus 的 2–3 倍。" },
    { id: "claude-sonnet-5-5", label: "Claude Sonnet 5.5", note: "Sonnet：便宜一半，推测和日记粗一些。" },
    { id: "claude-haiku-5-5", label: "Claude Haiku 5.5", note: "Haiku：最便宜，不推荐，记忆会很简略。" }
];

export const BAILIAN_MEMORY_MODELS: { id: BailianMemoryModelId; label: string; note: string }[] = [
    { id: "kimi-k3.1-pro", label: "Kimi K3.1 Pro（推荐）", note: "Kimi：写日记最细腻，整理一次约 0.05–0.1 美元。" },
    { id: "qwen3.7-plus", label: "Qwen3.7-Plus", note: "Qwen：便宜五分之四，推测和日记粗一些。" }
];

/**
 * Before she speaks first on her own (startup, you coming back, late at night, something she noticed, 陪你看), a cheaper
 * model thinks it over as her: does she want to say anything? Only a "yes" calls the chat model. "off" = no such step.
 */
export type ClaudeJudgeModelId = "off" | "claude-haiku-5-5" | "claude-sonnet-5-5";
export type BailianJudgeModelId = "off" | "qwen3.7-flash" | "qwen3.7-plus";
export type JudgeModelId = ClaudeJudgeModelId | BailianJudgeModelId;

export const JUDGE_MODELS: { id: ClaudeJudgeModelId; label: string; note: string }[] = [
    { id: "claude-haiku-5-5", label: "Claude Haiku 5.5（推荐）", note: "想一次不到 1 美分。" },
    { id: "claude-sonnet-5-5", label: "Claude Sonnet 5.5", note: "判断更像她，想一次约 3–5 美分。" },
    { id: "off", label: "不先想，直接用聊天模型", note: "每个时机都直接问聊天模型，她不想说也照样花钱。" }
];

export const BAILIAN_JUDGE_MODELS: { id: BailianJudgeModelId; label: string; note: string }[] = [
    { id: "qwen3.7-flash", label: "Qwen3.7-Flash（推荐）", note: "想一次不到 0.1 美分。" },
    { id: "qwen3.7-plus", label: "Qwen3.7-Plus", note: "判断更像她，想一次约 0.5 美分。" },
    { id: "off", label: "不先想，直接用聊天模型", note: "每个时机都直接问聊天模型，她不想说也照样花钱。" }
];

/** The models used while on 阿里云百炼 (the Claude ones stay as they were, for when you switch back) */
export interface BailianModels {
    model: BailianChatModelId;
    memoryModel: BailianMemoryModelId;
    judge: BailianJudgeModelId;
    /** Her outings on the web (her thoughts on what she read use the chat model) */
    outingModel: "qwen3.7-plus" | "qwen3.7-flash";
}

export const DEFAULT_BAILIAN_MODELS: BailianModels = { model: "qwen3.7-plus", memoryModel: "kimi-k3.1-pro", judge: "qwen3.7-flash", outingModel: "qwen3.7-plus" };

export interface ChatSettings {
    /** Model for talking (on Claude; see `bailian` for the other) */
    model: ChatModelId;
    /** Model for folding conversations into memory (one call per conversation, so a slower, finer model is fine) */
    memoryModel: MemoryModelId;
    /** Let her speak first: at startup, when you come back, late at night */
    proactive: boolean;
    /** Global shortcut that opens the input bar (Electron accelerator syntax) */
    hotkey: string;
    /** Stop calling the models for the rest of the day once this much (USD) has been spent */
    dailyBudgetUsd: number;
    /** Which model first decides, as her, whether she wants to speak first (see JudgeModelId) */
    proactiveJudge: JudgeModelId;
    /** Whose models she talks with */
    provider: ProviderId;
    /** You are in Hong Kong (or mainland China): Claude is never called, whatever `provider` says */
    inHongKong: boolean;
    /** The models used on 阿里云百炼 */
    bailian: BailianModels;
    /** Which of her lines from the game she has in front of her in every chat (see HER_LINES) */
    herLines: HerLinesChoice;
}

/**
 * Her lines from the game, for how she sounds: the user keeps them in her memory folder under 游戏原文/ (on their Mac
 * only, never in the repository), a shorter hand-picked file and a fuller one, and picks one in 对话设置 or none.
 */
export type HerLinesChoice = "curated" | "full" | "off";

export const HER_LINES: { id: HerLinesChoice; label: string; file: string | null }[] = [
    { id: "curated", label: "精选", file: "她说过的话（精选）.md" },
    { id: "full", label: "全部", file: "她说过的话（全部）.md" },
    { id: "off", label: "不带", file: null }
];

/** A change to the chat settings: the 百炼 models can be changed one at a time */
export type ChatSettingsPatch = Partial<Omit<ChatSettings, "bailian">> & { bailian?: Partial<BailianModels> };

export const DEFAULT_CHAT_SETTINGS: ChatSettings = {
    model: "claude-sonnet-5-5",
    memoryModel: "claude-opus-5-5",
    proactive: true,
    hotkey: "Alt+Space",
    dailyBudgetUsd: 5,
    proactiveJudge: "claude-haiku-5-5",
    provider: "claude",
    inHongKong: false,
    bailian: { ...DEFAULT_BAILIAN_MODELS },
    herLines: "curated"
};

/** Whose models are used now: 阿里云百炼 whenever you are in Hong Kong */
export function activeProvider(s: Pick<ChatSettings, "provider" | "inHongKong">): ProviderId {
    return s.inHongKong ? "bailian" : s.provider;
}

/** Claude may be called now (things only Claude can do, like using the computer by itself, are off otherwise) */
export function claudeAllowed(s: Pick<ChatSettings, "provider" | "inHongKong">): boolean {
    return activeProvider(s) === "claude";
}

/**
 * The settings as the chat uses them: `model`, `memoryModel` and `proactiveJudge` are the active provider's, and
 * `provider` is the one actually used (so nothing downstream has to know about the Hong Kong switch)
 */
export function effectiveChatSettings(s: ChatSettings): ChatSettings {
    const provider = activeProvider(s);
    if (provider === "claude") return { ...s, provider };
    return { ...s, provider, model: s.bailian.model, memoryModel: s.bailian.memoryModel, proactiveJudge: s.bailian.judge };
}

/** A small, cheap model of the active provider for quick notes (Haiku on Claude, Qwen3.7-Flash on 百炼) */
export function noteModel(s: Pick<ChatSettings, "provider" | "inHongKong">): "claude-haiku-5-5" | "qwen3.7-flash" {
    return activeProvider(s) === "claude" ? "claude-haiku-5-5" : "qwen3.7-flash";
}

/** A model's short name: "Opus 5.5", "Qwen3.7-Plus", "Kimi K3.1 Pro" */
export function shortModelName(id: string): string {
    const m = /^claude-(\w+)-(\d+)-(\d+)$/.exec(id);
    if (m) return `${m[1]![0]!.toUpperCase()}${m[1]!.slice(1)} ${m[2]}.${m[3]}`;
    const q = /^qwen([\d.]+)-(\w+)$/.exec(id);
    if (q) return `Qwen${q[1]}-${q[2]![0]!.toUpperCase()}${q[2]!.slice(1)}`;
    const k = /^kimi-k([\d.]+)(?:-(\w+))?$/.exec(id);
    if (k) return `Kimi K${k[1]}${k[2] ? ` ${k[2][0]!.toUpperCase()}${k[2].slice(1)}` : ""}`;
    return id;
}

/** One line in a day's chat log (聊天记录/YYYY-MM-DD.jsonl) */
export interface LogEntry {
    /** ISO time */
    t: string;
    role: "user" | "assistant" | "event";
    /** What was shown / said (no tags) */
    text: string;
    /** Assistant only: the reply as Claude wrote it, tags included */
    raw?: string;
    source?: ChatSource;
    interrupted?: boolean;
    proactive?: boolean;
    /** Assistant only: links she shared in this reply (shown as cards under it) */
    links?: { title: string; url: string; source: string }[];
    /** Event only: time you two spent together, which her memory keeps even when nothing was said */
    together?: TogetherKind;
    /** User only: a picture you gave her with the message (its name; the picture itself is not kept) */
    picture?: string;
    /** Said on the phone while the Mac was away (the phone talked to her itself and handed it back) */
    offline?: boolean;
}

/** A message with a picture, in words (for her memory and the history she reads): 「（发来一张图片「猫.png」）好看吗」 */
export function withPicture(text: string, picture: string | undefined): string {
    if (picture === undefined) return text;
    return `（发来一张图片${picture ? `「${picture}」` : ""}，图没有留下）${text}`;
}

/**
 * Time spent together: a visit to her study, a stretch of focus time she kept you company through, a video you
 * watched together (陪你看) or one you gave her to watch, a sunset you watched together from her terrace
 */
export type TogetherKind = "study" | "focus" | "watch" | "sunset";

/**
 * Whether entries not yet in her memory are worth a call to fold them in: something you said, or time you spent
 * together (her own lines and other events alone teach her nothing new)
 */
export function worthRemembering(entries: readonly LogEntry[]): boolean {
    return entries.some((e) => e.role === "user" || (e.role === "event" && !!e.together));
}

export interface HistoryDay {
    day: string;
    entries: LogEntry[];
}

/** What a call was for, in the spending ledger (chat-usage.json) */
export type SpendPurpose = "reply" | "proactive" | "judge" | "memory" | "outing" | "lookup" | "vision" | "video" | "computer" | "avatar";

export const SPEND_PURPOSES: { id: SpendPurpose; label: string }[] = [
    { id: "reply", label: "回你的话" },
    { id: "proactive", label: "她主动开口" },
    { id: "judge", label: "想要不要开口" },
    { id: "vision", label: "看画面" },
    { id: "video", label: "看视频记笔记" },
    { id: "computer", label: "用鼠标键盘帮你做事" },
    { id: "memory", label: "整理记忆" },
    { id: "outing", label: "出门上网" },
    { id: "lookup", label: "去查东西" },
    { id: "avatar", label: "挑头像" }
];

/** One purpose's spending on one day */
export interface SpendLine {
    purpose: SpendPurpose;
    /** Calls made (an outing counts once, however many requests it took) */
    calls: number;
    usd: number;
    /** Calls per model */
    models: Partial<Record<ModelId, number>>;
    tokens: { input: number; cacheWrite: number; cacheRead: number; output: number };
}

/** Whether a provider's key is there, and where it comes from */
export interface KeyInfo {
    has: boolean;
    source: "saved" | "env" | null;
}

export interface ChatStatus {
    /** The active provider has a key (or this is the test mode) */
    hasKey: boolean;
    /** Where the active provider's key comes from */
    keySource: "saved" | "env" | "fake" | null;
    /** Whose models are used now (阿里云百炼 whenever 「我在香港」 is on) */
    provider: ProviderId;
    /** Each provider's key */
    keys: Record<ProviderId, KeyInfo>;
    /** As saved (the Claude models stay in `model` etc. while on 百炼; see effectiveChatSettings) */
    settings: ChatSettings;
    todayUsd: number;
    monthUsd: number;
    /** Today's spending by purpose, biggest first (lines with nothing spent are left out) */
    todaySpend: SpendLine[];
    memoryDir: string;
    /** False when the shortcut could not be registered (taken by another app) */
    hotkeyOk: boolean;
    /** Which of the files of her lines from the game are in her memory folder now (with something in them) */
    herLinesKept: Record<Exclude<HerLinesChoice, "off">, boolean>;
}

export function isEmotion(s: string): s is Emotion {
    return (EMOTIONS as readonly string[]).includes(s);
}

export function isAction(s: string): s is Action {
    return (ACTIONS as readonly string[]).includes(s);
}

/** What the speech bubble shows: the pet sends it to the main process, which passes it to the bubble window */
export interface BubbleState {
    text: string;
    show: boolean;
    /** The "……" while she is thinking */
    thinking: boolean;
    /** The pet is fading out (hiding) */
    faded: boolean;
}

/**
 * Where her mouth is in the pet window (CSS pixels from its top-left corner), and how far to the side of it
 * the bubble's tail stops so the bubble stays clear of her face and hair
 */
export interface HeadAnchor {
    x: number;
    y: number;
    r: number;
}

/** Which side of her head the bubble is on (as seen on screen) */
export type BubbleSide = "left" | "right";
