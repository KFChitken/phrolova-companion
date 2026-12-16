import { contextBridge, ipcRenderer, webUtils } from "electron";

import type {
    BubbleSide,
    BubbleState,
    ChatContext,
    ChatEvent,
    ChatSettingsPatch,
    ChatSource,
    ChatStatus,
    HeadAnchor,
    InterruptReason,
    LogEntry,
    Playback,
    ProviderId,
    SendMeta
} from "../shared/chat";
import type { ConsentState } from "../shared/actions";
import type { AppConfig, ArmPose, PanelState, PetStatus } from "../shared/config";
import type { ModelExtent, PetFrame } from "../shared/fit";
import type { FlowerPick } from "../shared/flowers";
import type { HomeSettings, RoomLayout } from "../shared/home";
import type { IdleRoom, IdleState } from "../shared/idle";
import type { LifeSettings, LifeStatus, ProfileView } from "../shared/life";
import type { Happening, PresetSettings, PresetStatus, ReactRequest, Reaction } from "../shared/presets";
import type { GiveInput, GiveResult, SenseSettings, SenseStatus } from "../shared/sense";
import type { HomePick, HomeState, Invite, MoveTo, StudyState } from "../main/home";
import type { SkyPlace, Weather } from "../shared/sky";
import type { StudyPrefs } from "../shared/study";
import type { ModelParts, PartChoice, PartsWindowState } from "../shared/parts";
import type { ModelsWindowState } from "../shared/wardrobe";
import type { WearState } from "../shared/roomWear";
import type { CallHome } from "../shared/callHome";
import type { DoorsView } from "../shared/doors";
import type { PlatformView } from "../shared/platform";
import type { CallSetup, PhoneLinkStatus } from "../shared/phone";
import type { EnrolReply, EnrolStep, VoiceSettings, VoiceStatus } from "../shared/voice";
import type { CalledEvent, WakeConfig, WakeResult } from "../shared/wake";
import type { ApproachRequest, ApproachStop } from "../shared/approach";
import type { WalkStyle } from "../shared/walk";
import type { LedgeInfo, LedgeNeed, LedgePose, LedgeReport, LedgeRideEvent, LedgeSpan } from "../shared/ledge";
import type { ChestMode, ChestStrength } from "../shared/chest";
import type { ComboFile, ComboOwnFile, OpenedCombo } from "../shared/combo";
import type { FolderParts } from "../shared/dancers";
import type { ProjectImport, ProjectScan } from "../shared/bundle";
import type { AttachReply, BlushModelReport, LibraryKind, LibraryListing, RecoverReport, SavedTweak, StageCompanion, WorkshopSettings, WorkshopState } from "../shared/workshop";
import type { SetKind } from "../shared/sets";
import type { SetAdded } from "../main/workshopSets";
import type { ImportDone } from "../main/workshop";

/** A part (material key) or one of the model's own switches; null = stop blinking */
type PartTarget = { kind: "part" | "switch"; name: string } | null;

/**
 * Talking with her. The pet, "home", voice and the chat windows all use this one conversation.
 * Every reply arrives as events: start → sentence × n → end (an `error` comes right before an `end` with reason "error").
 */
const chat = {
    /** Send what the user said; resolves to the new turn's id (null if the text was empty) */
    send: (text: string, source: ChatSource = "pet", meta?: SendMeta): Promise<number | null> => ipcRenderer.invoke("chat:send", text, source, meta),
    /** Stop the reply being written or spoken; what was already said is kept, cut where it stopped */
    interrupt: (reason: InterruptReason = "manual"): void => ipcRenderer.send("chat:interrupt", reason),
    /** "Home": where she is and the furniture she can walk to; null when she leaves home */
    setContext: (ctx: ChatContext | null): void => ipcRenderer.send("chat:set-context", ctx),
    /** Voice: playback progress of a sentence (re-broadcast to every window as a `playback` event) */
    reportPlayback: (p: Playback): void => ipcRenderer.send("chat:playback", p),
    onEvent: (cb: (e: ChatEvent) => void): (() => void) => {
        const listener = (_e: unknown, ev: ChatEvent): void => cb(ev);
        ipcRenderer.on("chat:event", listener);
        return () => ipcRenderer.off("chat:event", listener);
    },
    /** The user clicked her (mentioned to Claude in the next message) */
    notePoke: (): void => ipcRenderer.send("chat:poke"),
    /** The pet finished loading; resolves to true when she will greet on her own (skip the local greeting) */
    petReady: (): Promise<boolean> => ipcRenderer.invoke("chat:pet-ready"),
    /** The global shortcut or the menu asks the pet to open the input bar */
    onOpenInput: (cb: () => void): void => {
        ipcRenderer.on("chat:open-input", () => cb());
    },
    /** Pet: what the speech bubble shows (the bubble itself is a separate window beside her head) */
    bubbleState: (s: BubbleState): void => ipcRenderer.send("bubble:state", s),
    /** Pet: where her mouth is in the window, so the bubble's tail can point at it */
    bubbleAnchor: (a: HeadAnchor | null): void => ipcRenderer.send("bubble:anchor", a),
    /** Bubble window: what to show and on which side of her head */
    onBubble: (cb: (s: BubbleState & { side: BubbleSide }) => void): void => {
        ipcRenderer.on("bubble:state", (_e, s: BubbleState & { side: BubbleSide }) => cb(s));
    },
    /** Bubble window: the bubble's size, so it can be kept on the screen */
    bubbleBox: (b: { width: number; height: number }): void => ipcRenderer.send("bubble:box", b),
    status: (): Promise<ChatStatus> => ipcRenderer.invoke("chat:status"),
    onStatus: (cb: (s: ChatStatus) => void): void => {
        ipcRenderer.on("chat:status", (_e, s: ChatStatus) => cb(s));
    },
    setSettings: (patch: ChatSettingsPatch): Promise<ChatStatus> => ipcRenderer.invoke("chat:set-settings", patch),
    /** Checks the key with Claude (free) and saves it encrypted */
    /** Saves a key for Claude (default) or 阿里云百炼, after checking it with the smallest call there is */
    setKey: (key: string, provider: ProviderId = "claude"): Promise<{ ok: boolean; message: string }> => ipcRenderer.invoke("chat:set-key", key, provider),
    clearKey: (provider: ProviderId = "claude"): Promise<ChatStatus> => ipcRenderer.invoke("chat:clear-key", provider),
    /** The flowers she picked for her dressing table (null: she has not yet) */
    flowers: (): Promise<FlowerPick | null> => ipcRenderer.invoke("chat:flowers"),
    historyDays: (): Promise<string[]> => ipcRenderer.invoke("chat:history-days"),
    historyDay: (day: string): Promise<LogEntry[]> => ipcRenderer.invoke("chat:history-day", day),
    openMemory: (): void => ipcRenderer.send("chat:open-memory"),
    openWindow: (kind: "history" | "settings" | "rights" | "eyes"): void => ipcRenderer.send("chat:open-window", kind),
    consolidate: (): Promise<void> => ipcRenderer.invoke("chat:consolidate")
};

/** Her pre-made lines: what she does about a poke, a drag, being hidden…; their recordings; the settings part */
const presets = {
    react: (req: ReactRequest): Promise<Reaction> => ipcRenderer.invoke("presets:react", req),
    /** The FLAC bytes of a recording (null: not there or not to be played) */
    audio: (stem: string): Promise<Uint8Array | null> => ipcRenderer.invoke("presets:audio", stem),
    /** The line is over: she may add a word of her own (true when she does) */
    followUp: (id: string): Promise<boolean> => ipcRenderer.invoke("presets:follow-up", id),
    status: (): Promise<PresetStatus> => ipcRenderer.invoke("presets:status"),
    onStatus: (cb: (s: PresetStatus) => void): (() => void) => {
        const listener = (_e: unknown, s: PresetStatus): void => cb(s);
        ipcRenderer.on("presets:status", listener);
        return () => ipcRenderer.off("presets:status", listener);
    },
    set: (patch: Partial<PresetSettings>): Promise<PresetStatus> => ipcRenderer.invoke("presets:set", patch),
    /** 开始 / 暂停 making the missing recordings */
    make: (what: "start" | "pause"): Promise<PresetStatus> => ipcRenderer.invoke("presets:make", what),
    /** Read the folder again (recordings copied in by hand) */
    reload: (): Promise<PresetStatus> => ipcRenderer.invoke("presets:reload"),
    openFolder: (): void => ipcRenderer.send("presets:open-folder"),
    /** 「刚才那句没念好」 */
    bad: (): Promise<boolean> => ipcRenderer.invoke("presets:bad"),
    /** A line the app chose for something it noticed (you are back, bedtime…), to be said in this window */
    onPlay: (cb: (p: { what: Happening; reaction: Reaction }) => void): (() => void) => {
        const listener = (_e: unknown, p: { what: Happening; reaction: Reaction }): void => cb(p);
        ipcRenderer.on("presets:play", listener);
        return () => ipcRenderer.off("presets:play", listener);
    }
};

/** Her rights: bedtime, the promises she keeps, focus time (the 「她的权利」 page, the snooze bar, "home") */
const life = {
    status: (): Promise<LifeStatus> => ipcRenderer.invoke("life:status"),
    onStatus: (cb: (s: LifeStatus) => void): (() => void) => {
        const listener = (_e: unknown, s: LifeStatus): void => cb(s);
        ipcRenderer.on("life:status", listener);
        return () => ipcRenderer.off("life:status", listener);
    },
    /** 〔唱歌〕 in a reply: one of her songs to sing (the pet) */
    onSing: (cb: (song: { file: string; name: string }) => void): (() => void) => {
        const listener = (_e: unknown, song: { file: string; name: string }): void => cb(song);
        ipcRenderer.on("life:sing", listener);
        return () => ipcRenderer.off("life:sing", listener);
    },
    setSettings: (
        patch: Partial<Omit<LifeSettings, "bedtime" | "outings" | "actions" | "walk">> & {
            bedtime?: Partial<LifeSettings["bedtime"]>;
            outings?: Partial<LifeSettings["outings"]>;
            actions?: Partial<LifeSettings["actions"]>;
            walk?: Partial<LifeSettings["walk"]>;
        }
    ): Promise<LifeStatus> => ipcRenderer.invoke("life:set-settings", patch),
    /** Forget 「我们听过的歌」 */
    clearSongs: (): Promise<LifeStatus> => ipcRenderer.invoke("life:clear-songs"),
    /** Level 3: macOS puts 弗洛洛 in the Accessibility list and shows it */
    computerPermission: (): Promise<void> => ipcRenderer.invoke("life:computer-permission"),
    /** "再给我 15 分钟": false when no snoozes are left */
    snooze: (): Promise<boolean> => ipcRenderer.invoke("life:snooze"),
    skipTonight: (skip: boolean): Promise<LifeStatus> => ipcRenderer.invoke("life:skip-tonight", skip),
    /** Start focus time for this many minutes (a fraction = seconds), or counting up (`open`); 0 ends it */
    focus: (minutes: number, open?: boolean): Promise<LifeStatus> => ipcRenderer.invoke("life:focus", minutes, open === true),
    /** The focus time that runs: pause, go on, start the round again, or add minutes (extend) */
    focusControl: (action: "pause" | "resume" | "restart" | "extend", minutes?: number): Promise<LifeStatus> =>
        ipcRenderer.invoke("life:focus-control", action, minutes),
    removeReminder: (id: string): Promise<LifeStatus> => ipcRenderer.invoke("life:remove-reminder", id),
    /** Confirm (or turn down) the bedtime she suggested */
    answerProposal: (accept: boolean): Promise<LifeStatus> => ipcRenderer.invoke("life:answer-proposal", accept),
    openRights: (): void => ipcRenderer.send("life:open-rights"),
    /** "现在去逛一圈": resolves when she is back, with what came of it */
    goOut: (): Promise<{ ok: boolean; items: number; costUsd: number; note: string }> => ipcRenderer.invoke("life:go-out"),
    /** Her avatar and signature */
    profile: (): Promise<ProfileView> => ipcRenderer.invoke("life:profile"),
    onProfile: (cb: (p: ProfileView) => void): (() => void) => {
        const listener = (_e: unknown, p: ProfileView): void => cb(p);
        ipcRenderer.on("life:profile", listener);
        return () => ipcRenderer.off("life:profile", listener);
    },
    /** Ask her to pick a new avatar; resolves with what happened */
    newAvatar: (): Promise<string> => ipcRenderer.invoke("life:new-avatar"),
    /** Switch back to an earlier avatar */
    useAvatar: (file: string): Promise<boolean> => ipcRenderer.invoke("life:use-avatar", file),
    /** Open a link she shared, in the browser */
    openLink: (url: string): void => ipcRenderer.send("life:open-link", url),
    /** Open 我的爱好.md, the 她看到的 folder or the 头像 folder */
    open: (what: "hobbies" | "seen" | "avatars"): void => ipcRenderer.send("life:open", what),
    /** Tests (fake chat only): what her next outing "finds", and her thoughts on it */
    testOuting: (script: { browse?: unknown[]; json?: unknown[] }): Promise<boolean> => ipcRenderer.invoke("life:test-outing", script),
    /** Tests (fake Mac only): what her hands were asked to do; a patch sets up the fake Spotify first */
    testHands: (patch?: Record<string, unknown>): Promise<{ calls: string[]; spotify: unknown; systemVolume: number } | null> => ipcRenderer.invoke("life:test-hands", patch),
    /** Tests: the fake mouse and screen of level 3, the card beside her, and the stop hotkey (`hotkey: true` presses it) */
    testComputer: (patch?: Record<string, unknown>): Promise<{ calls: Record<string, unknown>[]; shots: number; consent: unknown; running: string | null; hotkey: string | null } | null> =>
        ipcRenderer.invoke("life:test-computer", patch)
};

/** 「她能看到的」: what she may see of what you are doing on the Mac */
const sense = {
    status: (): Promise<SenseStatus> => ipcRenderer.invoke("sense:status"),
    onStatus: (cb: (s: SenseStatus) => void): (() => void) => {
        const listener = (_e: unknown, s: SenseStatus): void => cb(s);
        ipcRenderer.on("sense:status", listener);
        return () => ipcRenderer.off("sense:status", listener);
    },
    setSettings: (patch: Partial<SenseSettings>): Promise<SenseStatus> => ipcRenderer.invoke("sense:set-settings", patch),
    /** Pause for this many minutes (0 = resume) */
    pause: (minutes: number): Promise<SenseStatus> => ipcRenderer.invoke("sense:pause", minutes),
    /** System Settings → Privacy & Security → Automation (or 屏幕与系统录音 with "screen") */
    openPrivacy: (which?: "automation" | "screen"): void => ipcRenderer.send("sense:open-privacy", which ?? "automation"),
    openPanel: (): void => ipcRenderer.send("sense:open-panel"),
    /** 让她看一眼: the window you are using; returns her turn's id (null when she didn't look) */
    look: (): Promise<number | null> => ipcRenderer.invoke("sense:look"),
    /** 陪你看 on / off */
    watch: (on: boolean): Promise<SenseStatus> => ipcRenderer.invoke("sense:watch", on),
    /** Tests (fake Mac only): what the "Mac" shows now; returns the status after one look */
    testSet: (state: Record<string, unknown>): Promise<SenseStatus | null> => ipcRenderer.invoke("sense:test-set", state),
    /** Tests (fake Mac only): a line "heard" from a video */
    testHear: (text: string): Promise<SenseStatus | null> => ipcRenderer.invoke("sense:test-hear", text),
    /** Tests (fake Mac only): 陪你看 takes a picture now (`scene` changes the fake picture); `close` writes the notes */
    testWatchNow: (opts?: { scene?: number; close?: boolean }): Promise<SenseStatus | null> => ipcRenderer.invoke("sense:test-watch-now", opts ?? {}),
    /** A video file for her to watch by herself (dropped on her, or picked); why not, when she can't */
    watchFile: (path: string): Promise<{ ok: true } | { ok: false; why: string }> => ipcRenderer.invoke("sense:watch-file", path),
    /** Choose a video file for her to watch */
    pickFile: (): Promise<{ ok: true } | { ok: false; why: string } | null> => ipcRenderer.invoke("sense:pick-file"),
    stopFile: (): Promise<SenseStatus> => ipcRenderer.invoke("sense:stop-file"),
    /** The path of a file dropped on a page ("" for one that isn't a file on this Mac, like a pasted picture) */
    pathOf: (file: File): string => {
        try {
            return webUtils.getPathForFile(file);
        } catch {
            return "";
        }
    },
    /**
     * Hand her a picture (she looks and answers) or a video file (she watches it by herself), with what you wrote.
     * `notify`: say why not in a notification (from the pet, where nothing else can show it)
     */
    give: (input: GiveInput, opts?: { notify?: boolean }): Promise<GiveResult> => ipcRenderer.invoke("sense:give", input, opts ?? {})
};

/** The hidden page that plays a video file she watches by herself: what it sees and hears goes to the main process */
/** The hidden window of 「常开耳朵」 (src/renderer/src/wake.ts) */
const wake = {
    /** Where to send the audio, how sensitive to be, and whether to listen right now */
    onConfig: (cb: (c: WakeConfig) => void): void => {
        ipcRenderer.on("wake:config", (_e, c: WakeConfig) => cb(c));
    },
    ready: (): void => ipcRenderer.send("wake:ready"),
    model: (state: string, error: string | null): void => ipcRenderer.send("wake:model", state, error),
    phase: (phase: "listening" | "hearing" | "thinking"): void => ipcRenderer.send("wake:phase", phase),
    result: (r: WakeResult): void => ipcRenderer.send("wake:result", r),
    micError: (message: string): void => ipcRenderer.send("wake:mic-error", message)
};

const viewing = {
    meta: (m: { duration: number; width: number; height: number }): void => ipcRenderer.send("viewing:meta", m),
    frame: (at: number, data: string): void => ipcRenderer.send("viewing:frame", at, data),
    audio: (at: number, pcm: ArrayBuffer): void => ipcRenderer.send("viewing:audio", at, pcm),
    progress: (at: number): void => ipcRenderer.send("viewing:progress", at),
    done: (): void => ipcRenderer.send("viewing:done"),
    error: (message: string): void => ipcRenderer.send("viewing:error", message)
};

/** The small window beside her for level 3: 允许 / 不要 when she asks, the 停 button while she works */
export type { ConsentState };
const consent = {
    onState: (cb: (s: ConsentState) => void): void => {
        ipcRenderer.on("consent:state", (_e, s: ConsentState) => cb(s));
    },
    answer: (yes: boolean): void => ipcRenderer.send("consent:answer", yes),
    stop: (): void => ipcRenderer.send("consent:stop"),
    /** How tall the card is, so the window fits it (the rest would catch clicks meant for what is behind) */
    size: (height: number): void => ipcRenderer.send("consent:size", height)
};

/** A pose / motion file for the workshop: the file's bytes and the workshop's own .json beside it */
interface WorkshopFile {
    kind: "pose" | "motion";
    name: string;
    data: Uint8Array;
    sidecar: Record<string, unknown> | null;
    companions: StageCompanion[];
    /** The file itself, for a combo to point at */
    ref: string;
    /** A motion: what 「存进这个动作」 kept for it */
    tweak?: SavedTweak | null;
}

/** The workshop window (工坊). Its files live in ~/Documents/弗洛洛工坊/; the main process keeps them inside it. */
const workshop = {
    getState: (): Promise<WorkshopState> => ipcRenderer.invoke("workshop:get"),
    /** What moves a model's chest (shared with the pet); the saved choice comes back, or null if refused */
    setChest: (path: string, mode: ChestMode, strength: ChestStrength): Promise<WorkshopState["petChest"][string] | null> =>
        ipcRenderer.invoke("workshop:set-chest", path, mode, strength),
    saveSettings: (settings: WorkshopSettings): void => ipcRenderer.send("workshop:settings", settings),
    /** 「添加模型…」 (into the wardrobe): resolves to the picked path and the new model list, or null */
    pickModel: (): Promise<{ path: string; models: WorkshopState["models"] } | null> => ipcRenderer.invoke("workshop:pick-model"),
    /** 「管理…」: the 管理模型 window (delete several, put under a game / character) */
    manageModels: (): void => ipcRenderer.send("workshop:manage-models"),
    /** 「刷新脸红」: every wardrobe model through natural blushing again; resolves to what each got */
    refreshBlush: (): Promise<BlushModelReport[]> => ipcRenderer.invoke("workshop:blush-refresh"),
    /** What each wardrobe model got, as last worked out */
    blushList: (): Promise<BlushModelReport[]> => ipcRenderer.invoke("workshop:blush-list"),
    /** Natural blushing on or off for one model; resolves to the list again */
    setBlush: (path: string, on: boolean): Promise<BlushModelReport[]> => ipcRenderer.invoke("workshop:blush-set", path, on),
    /** Progress of 「刷新脸红」 */
    onBlushProgress: (cb: (done: number, total: number) => void): void => {
        ipcRenderer.on("workshop:blush-progress", (_e, done: number, total: number) => cb(done, total));
    },
    /** Open a .vpd / .vmd from anywhere */
    importFile: (): Promise<WorkshopFile | null> => ipcRenderer.invoke("workshop:import"),
    /** The bytes of a file that came with a motion (its camera, face file or music), or of picked music */
    companion: (ref: string): Promise<Uint8Array | null> => ipcRenderer.invoke("workshop:companion", ref),
    /**
     * 「配镜头/表情/音乐…」: pick camera / face / music files for a motion of 动作 (`rel`, as listed), the dance playing
     * (`ref`), or the stage (neither). Null when nothing was picked.
     */
    attach: (target: { rel?: string; ref?: string | null } = {}): Promise<AttachReply | { error: string } | null> => ipcRenderer.invoke("workshop:attach", target),
    /** 「存进这个动作」: keep what was changed while a motion of 动作 (by its ref) played; nothing changed: take it away */
    saveTweak: (ref: string, tweak: SavedTweak): Promise<{ saved: boolean } | { error: "gone" | "outside" }> => ipcRenderer.invoke("workshop:save-tweak", ref, tweak),
    /** 新建文件夹 in 姿势 / 动作 (`parent` "" for the top) */
    mkdir: (kind: LibraryKind, parent: string, name: string): Promise<{ folder: string } | { error: string }> => ipcRenderer.invoke("workshop:mkdir", kind, parent, name),
    /** Move a listed file (with what goes with it) or a folder (`folder` true) into the folder `to` ("" the top) */
    move: (kind: LibraryKind, rel: string, to: string, folder: boolean): Promise<{ moved: string } | { error: string }> => ipcRenderer.invoke("workshop:move", kind, rel, to, folder),
    /** 「当成一个动作」 / 「当成普通文件夹」 */
    markFolder: (kind: LibraryKind, rel: string, as: "bundle" | "folder"): Promise<boolean> => ipcRenderer.invoke("workshop:mark-folder", kind, rel, as),
    /** Whether a folder could be one dance (no folders of poses / motions inside, a few of them in it) */
    couldBundle: (kind: LibraryKind, rel: string): Promise<boolean> => ipcRenderer.invoke("workshop:could-bundle", kind, rel),
    /** 导入 MMD 项目: pick a folder; resolves to its files with a first guess of what each is (null: cancelled) */
    scanProject: (): Promise<ProjectScan | { error: string } | null> => ipcRenderer.invoke("workshop:scan-project"),
    /** Copy the files given a role into a new folder of 动作 */
    importProject: (opts: ProjectImport): Promise<ImportDone | { error: string }> => ipcRenderer.invoke("workshop:import-project", opts),
    /** One folder of a tab ("" for the top): its folders and its own files; pictures come from thumbs() */
    list: (kind: LibraryKind, folder = ""): Promise<LibraryListing | null> => ipcRenderer.invoke("workshop:list", kind, folder),
    /** Small pictures (data: URLs) for listed files, null where there is none */
    thumbs: (kind: LibraryKind, files: string[]): Promise<(string | null)[]> => ipcRenderer.invoke("workshop:thumbs", kind, files),
    /** `file`: a listed item's file (its path from the kind's folder) */
    read: (kind: LibraryKind, file: string): Promise<WorkshopFile | { preset: unknown } | null> => ipcRenderer.invoke("workshop:read", kind, file),
    /** A picture beside a pose / motion from elsewhere that has none (never replaces one); a stage's or prop's picture */
    thumb: (kind: "pose" | "motion" | "set", file: string, png: Uint8Array): Promise<boolean> => ipcRenderer.invoke("workshop:thumb", kind, file, png),
    /** 「＋ 添加场景/道具…」: pick models anywhere; they are copied into 场景道具 (into 场景 / 道具 when `kind` says) */
    addSets: (kind: SetKind | null): Promise<{ added: SetAdded[]; failed: string[] } | null> => ipcRenderer.invoke("workshop:set-add", kind),
    /** Models (or folders of them) dragged in from Finder */
    addSetPaths: (paths: string[], kind: SetKind | null): Promise<{ added: SetAdded[]; failed: string[] }> => ipcRenderer.invoke("workshop:set-add-paths", paths, kind),
    /** 「改成场景 / 改成道具」: the model's folder moves between 场景 and 道具; resolves to where it is now */
    setKind: (rel: string, kind: SetKind): Promise<{ rel: string } | { error: string }> => ipcRenderer.invoke("workshop:set-kind", rel, kind),
    /** Stage / prop motions (the bones each moves): the model of 场景道具 each was made for, or null */
    findSets: (motions: { bones: string[]; kind: SetKind | null }[]): Promise<(string | null)[]> => ipcRenderer.invoke("workshop:set-find", motions),
    /** The path of a file dragged in from Finder ("" when it is not a file on this Mac) */
    pathOf: (file: File): string => {
        try {
            return webUtils.getPathForFile(file);
        } catch {
            return "";
        }
    },
    /** Save a file; resolves to the name it got (" 2" is added when the name is taken, unless overwrite) */
    write: (
        kind: LibraryKind,
        name: string,
        data: Uint8Array,
        opts: { sidecar?: unknown; thumb?: Uint8Array; overwrite?: boolean } = {}
    ): Promise<{ name: string } | { error: string }> => ipcRenderer.invoke("workshop:write", kind, name, data, opts),
    exists: (kind: LibraryKind, name: string): Promise<boolean> => ipcRenderer.invoke("workshop:exists", kind, name),
    /** The dancers' files of a folder of 姿势 / 动作 (for 「一键分给大家」), or null when it is not one dance's */
    parts: (kind: "pose" | "motion", folder: string): Promise<FolderParts | null> => ipcRenderer.invoke("workshop:parts", kind, folder),
    /** 存组合: the combo (files it points at by ref), each person's own files and a picture */
    saveCombo: (
        name: string,
        combo: ComboFile,
        own: ComboOwnFile[],
        opts: { thumb?: Uint8Array; overwrite?: boolean } = {}
    ): Promise<{ name: string } | { error: string }> => ipcRenderer.invoke("workshop:save-combo", name, combo, own, opts),
    /** A combo of the library (`file` as listed), ready to put on the stage */
    readCombo: (file: string): Promise<OpenedCombo | null> => ipcRenderer.invoke("workshop:read-combo", file),
    /**
     * 找回镜头和音乐: the camera and music of 动作's motions (or the one `only`, as listed), copied from their original
     * download in 下载 / 桌面 / 文稿 (`pick`: in a folder the user picks; null when they cancel)
     */
    recover: (opts: { only?: string; pick?: boolean } = {}): Promise<RecoverReport | { error: string } | null> => ipcRenderer.invoke("workshop:recover", opts),
    /** `file`: a listed file, or a folder being browsed (opens it in Finder) */
    reveal: (kind: LibraryKind, file?: string): void => ipcRenderer.send("workshop:reveal", kind, file),
    /** Asks first; moves the file (and its .json / .png / .jpg) to the Trash, never deletes it */
    trash: (kind: LibraryKind, file: string): Promise<boolean> => ipcRenderer.invoke("workshop:trash", kind, file),
    onLibraryChanged: (cb: () => void): void => {
        ipcRenderer.on("workshop:library-changed", () => cb());
    },
    onModels: (cb: (models: WorkshopState["models"]) => void): void => {
        ipcRenderer.on("workshop:models", (_e, models: WorkshopState["models"]) => cb(models));
    },
    /** ⌘Z / ⇧⌘Z (caught by the main process so the app menu does not swallow them) */
    onUndo: (cb: (what: "undo" | "redo") => void): void => {
        ipcRenderer.on("workshop:undo", (_e, what: "undo" | "redo") => cb(what));
    }
};

/** Her home (the full-screen room) */
const home = {
    /** Settings, the room, its layout, her motion files and piano pieces */
    getState: (): Promise<HomeState | null> => ipcRenderer.invoke("home:get-state"),
    /** The study (a room rendered ahead of time in Blender): its scene file and your settings for it */
    getStudy: (): Promise<StudyState | null> => ipcRenderer.invoke("home:get-study"),
    saveStudyPrefs: (prefs: StudyPrefs): void => ipcRenderer.send("home:save-study-prefs", prefs),
    /** What she started doing at her desk (her memory of the visit says what she did) */
    studyActivity: (activity: string): void => ipcRenderer.send("home:study-activity", activity),
    /** The roof terrace: places by name (Open-Meteo's search; the name is all that is sent) */
    skyFind: (name: string): Promise<(SkyPlace & { country: string; admin: string })[]> => ipcRenderer.invoke("home:sky-find", name),
    /** The weather at a place now (only its coordinates are sent), or null */
    skyWeather: (place: SkyPlace): Promise<Weather | null> => ipcRenderer.invoke("home:sky-weather", place),
    /** The roof terrace: the sky it shows now (the sun's height, whether it is climbing, rain), for a sunset watched together */
    skyNow: (sky: { elevation: number; rising: boolean; rain: boolean }): void => ipcRenderer.send("home:sky-now", sky),
    /** The sun just went into the sea with you there: `first` / `again` (you watched it together), `plain` (not yet counted) */
    onSunset: (cb: (info: { zone: "first" | "again" | "plain" }) => void): void => {
        ipcRenderer.on("home:sunset", (_e, info?: { zone?: string }) => {
            const zone = info?.zone === "first" || info?.zone === "again" ? info.zone : "plain";
            cb({ zone });
        });
    },
    saveLayout: (layout: RoomLayout): void => ipcRenderer.send("home:save-layout", layout),
    /** Replaces the marked points, furniture and door with the room's own suggested layout, and reloads */
    useSuggested: (): void => ipcRenderer.send("home:use-suggested"),
    setSettings: (patch: Partial<HomeSettings>): Promise<HomeSettings> => ipcRenderer.invoke("home:set-settings", patch),
    /** Open a file / folder dialog; resolves to the path (null = cancelled) */
    pick: (kind: HomePick): Promise<string | null> => ipcRenderer.invoke("home:pick", kind),
    /** Pop up the wardrobe or the rooms menu */
    menu: (which: "wardrobe" | "rooms"): void => ipcRenderer.send("home:menu", which),
    /** She has walked out of the door: close the home */
    left: (): void => ipcRenderer.send("home:left"),
    /** At the end of something she did: does she move on to another room now? (null: she stays) */
    mayGo: (): Promise<MoveTo | null> => ipcRenderer.invoke("home:may-go"),
    /** She goes to another room (by herself, or you asked her and she said yes): the home starts again there */
    move: (to: { path: string; via: "self" | "invite"; why?: string | null; start?: string | null }): void => ipcRenderer.send("home:move", to),
    /** You invited her and the chat can't answer for her: whether she goes, and why not */
    inviteAnswer: (info: { asleep: boolean; busy: boolean; label: string }): Promise<{ yes: boolean; zone: string | null } | null> => ipcRenderer.invoke("home:invite-answer", info),
    /** You invited her in the chat and she said no (`doing`: to do that in the room she is in, not to go anywhere) */
    declined: (label: string, doing: string | null = null): void => ipcRenderer.send("home:declined", label, doing),
    /** What the room this page shows can't have her do, and why (left out of the menu and the chat's list) */
    cannot: (room: string, why: Record<string, string>): void => ipcRenderer.send("home:cannot", room, why),
    /** 「邀请她去…」: you picked where (and what for) in the menu */
    onInvite: (cb: (invite: Invite) => void): void => {
        ipcRenderer.on("home:invite", (_e, invite: Invite) => cb(invite));
    },
    /** The corner window: back to the study (its desktop) / not this time (until you are back in the study) */
    miniBack: (): void => ipcRenderer.send("home:mini-back"),
    miniClose: (): void => ipcRenderer.send("home:mini-close"),
    /** The corner window: you pressed the shortcut to talk to her (type to her there) */
    onMiniTalk: (cb: () => void): void => {
        ipcRenderer.on("home:mini-talk", () => cb());
    },
    /** 出门 (from a menu): walk her to the door */
    onLeave: (cb: () => void): void => {
        ipcRenderer.on("home:leave", () => cb());
    },
    /** You swiped to another desktop (stop drawing) / came back (she walks in again) */
    /**
     * You went to another desktop. `staying`: she stays in her room meanwhile (seen in the corner window);
     * `studying`: because you study together
     */
    onPause: (cb: (info: { staying: boolean; studying: boolean }) => void): void => {
        ipcRenderer.on("home:pause", (_e, info?: { staying?: boolean; studying?: boolean }) => cb({ staying: !!info?.staying, studying: !!info?.studying }));
    },
    /** `carried`: you carried her in through its door from the desktop just now */
    onResume: (cb: (info: { carried: boolean }) => void): void => {
        ipcRenderer.on("home:resume", (_e, info?: { carried?: boolean }) => cb({ carried: !!info?.carried }));
    },
    /** Her clothes, render style or physics changed */
    onReloadModel: (cb: () => void): void => {
        ipcRenderer.on("home:reload-model", () => cb());
    },
    /** What she wears in this room: one of her models (null: as the pet). `changed`: she changes into another model */
    setWearModel: (model: string | null): Promise<{ changed: boolean; wear: WearState } | null> => ipcRenderer.invoke("home:set-wear-model", model),
    /** The parts she has off with a model in this room (null: as the pet has them) */
    setWearParts: (model: string, hidden: string[] | null): Promise<WearState | null> => ipcRenderer.invoke("home:set-wear-parts", model, hidden),
    /** Picked in the room's wardrobe menu: `changed` = she changes into another model (the room loads her again) */
    onWearChanged: (cb: (changed: boolean) => void): void => {
        ipcRenderer.on("home:wear-changed", (_e, changed: unknown) => cb(changed === true));
    },
    /** 「在这里摘掉哪些配件…」 in the room's wardrobe menu */
    onWearParts: (cb: () => void): void => {
        ipcRenderer.on("home:wear-parts", () => cb());
    }
};

/** What she does on her own on the desktop (pet window) */
/** The doors to her rooms while you carry her (doors.html) */
const doors = {
    onView: (cb: (view: DoorsView) => void): void => {
        ipcRenderer.on("doors:view", (_e, view: DoorsView) => cb(view));
    }
};

/** Her own platform (platform.html) */
const platform = {
    onView: (cb: (view: PlatformView) => void): void => {
        ipcRenderer.on("platform:view", (_e, view: PlatformView) => cb(view));
    },
    /** You press on it, move it, let go */
    drag: (phase: "start" | "move" | "end"): void => ipcRenderer.send("platform:drag", phase),
    /** Right-clicked: its menu */
    menu: (): void => ipcRenderer.send("platform:menu")
};

const idle = {
    /** Her settings and every motion in her idle folder */
    get: (): Promise<IdleState> => ipcRenderer.invoke("idle:get"),
    /** Settings changed in the menu, or files were added to / removed from the folder */
    onState: (cb: (s: IdleState) => void): void => {
        ipcRenderer.on("idle:state", (_e, s: IdleState) => cb(s));
    },
    /** Room on the screen around her (px): from her axis to each side of the screen, from her feet to its top */
    room: (): Promise<IdleRoom | null> => ipcRenderer.invoke("idle:room"),
    /** Every few seconds: how long the keyboard and mouse have been still, and whether to keep quiet */
    onEnv: (cb: (e: { idleSec: number; quiet: boolean; hour?: number }) => void): void => {
        ipcRenderer.on("idle:env", (_e, e: { idleSec: number; quiet: boolean; hour?: number }) => cb(e));
    },
    /** The menu asks for a motion: "gesture", "big" or a motion's id */
    onDo: (cb: (what: string) => void): void => {
        ipcRenderer.on("idle:do", (_e, what: string) => cb(what));
    },
    /** Room she needs while conducting or dancing (null = done) */
    reportExtent: (e: ModelExtent | null): void => ipcRenderer.send("idle:extent", e),
    /** A dance or her conducting started (for her little book of what she did) */
    did: (id: string, name: string): void => ipcRenderer.send("idle:did", id, name)
};

// One API shared by the pet window and the tuning panel
const api = {
    /** PHROLOVA_DEBUG=1 启动时为 true */
    debug: process.env["PHROLOVA_DEBUG"] === "1",
    /** 调试：PHROLOVA_DEBUG_VIEW=face 时镜头只拍脸（对比渲染风格用） */
    debugView: process.env["PHROLOVA_DEBUG_VIEW"] ?? "",

    // ---- pet window ----
    getConfig: (): Promise<AppConfig> => ipcRenderer.invoke("config:get"),
    /** You just dressed her in another outfit (asked once by the reloaded pet) */
    outfitChanged: (): Promise<boolean> => ipcRenderer.invoke("pet:outfit-changed"),
    setIgnoreMouse: (ignore: boolean): void => ipcRenderer.send("mouse:ignore", ignore),
    showMenu: (): void => ipcRenderer.send("menu:show"),
    pickModel: (): void => ipcRenderer.send("model:pick"),
    dragStart: (): void => ipcRenderer.send("drag:start"),
    dragMove: (): void => ipcRenderer.send("drag:move"),
    /** `moved` = she was actually carried (not just clicked) */
    dragEnd: (moved: boolean, how: string): void => ipcRenderer.send("drag:end", moved, how),
    /** The main process ended a drag on its own (the mouse button was seen to be up) */
    onDragCancel: (cb: () => void): void => {
        ipcRenderer.on("drag:cancel", () => cb());
    },
    onCursor: (cb: (p: { x: number; y: number }) => void): void => {
        ipcRenderer.on("cursor", (_e, p: { x: number; y: number }) => cb(p));
    },
    /** The main process pushes a new arm pose while the panel's sliders move */
    onArmPose: (cb: (pose: ArmPose) => void): void => {
        ipcRenderer.on("arm-pose", (_e, pose: ArmPose) => cb(pose));
    },
    reportStatus: (status: PetStatus): void => ipcRenderer.send("status:report", status),
    /** Where her feet are in the window and how big a scene unit is, for falling and landing */
    reportMetrics: (m: { footRatio: number; worldPerPx: number }): void => ipcRenderer.send("pet:metrics", m),
    /** How far the model reaches (posed), so the window can grow around wings, crowns, long hair */
    reportExtent: (e: ModelExtent): void => ipcRenderer.send("pet:extent", e),
    /** The part of the scene the window shows now (null = the plain framing) */
    getPetFrame: (): Promise<PetFrame | null> => ipcRenderer.invoke("pet:get-frame"),
    onPetFrame: (cb: (frame: PetFrame | null) => void): void => {
        ipcRenderer.on("pet:frame", (_e, frame: PetFrame | null) => cb(frame));
    },
    /** She finished turning: save the angle */
    reportRotation: (degrees: number): void => ipcRenderer.send("rotation:report", degrees),
    /** Fade-out finished: the main process can hide the window */
    hideReady: (): void => ipcRenderer.send("pet:hidden-ready"),
    onRotateTo: (cb: (degrees: number) => void): void => {
        ipcRenderer.on("pet:rotate-to", (_e, degrees: number) => cb(degrees));
    },
    /** The window moved (screen position of its top-left corner) */
    onPos: (cb: (p: { x: number; y: number; jump?: boolean }) => void): void => {
        ipcRenderer.on("pet:pos", (_e, p: { x: number; y: number; jump?: boolean }) => cb(p));
    },
    onAir: (cb: (on: boolean) => void): void => {
        ipcRenderer.on("pet:air", (_e, on: boolean) => cb(on));
    },
    /**
     * She landed: how fast, on a window or the bottom of the screen, and why she fell. `seated`: let go over the edge
     * she was picked up from, she came down on it by her seat and sits there again. `own`: what she landed on (or,
     * fallen because it went away, what she fell from) is her own platform, not another app's window
     */
    onLand: (cb: (speed: number, where: { on: "window" | "ground"; cause: "drop" | "gone" | "settle" | "hop"; seated?: boolean; own?: boolean }) => void): void => {
        ipcRenderer.on("pet:land", (_e, speed: number, where?: { on: "window" | "ground"; cause: "drop" | "gone" | "settle" | "hop"; seated?: boolean; own?: boolean }) =>
            cb(speed, where ?? { on: "ground", cause: "settle" })
        );
    },
    /** Walking on the desktop (main/walk.ts moves the window): turn and step, and answer with her pace (px/s; 0 = not now) */
    walk: {
        onStart: (cb: (w: { id: number; dir: 1 | -1; asked: boolean; style?: WalkStyle }) => void): void => {
            ipcRenderer.on("walk:start", (_e, w: { id: number; dir: 1 | -1; asked: boolean; style?: WalkStyle }) => cb(w));
        },
        onStop: (cb: () => void): void => {
            ipcRenderer.on("walk:stop", () => cb());
        },
        ready: (id: number, pxPerSec: number): void => ipcRenderer.send("walk:ready", id, pxPerSec),
        /** Walking or turning round: her window makes room for her skirt swinging out (and gives it back) */
        room: (on: boolean): void => ipcRenderer.send("walk:room", on),
        /** How far her skirt and hair swung out from her turning axis (scene units), for the room next time */
        reach: (r: number): void => ipcRenderer.send("walk:reach", r),
        /** The mouse is busy behind her */
        aside: (): void => ipcRenderer.send("walk:aside"),
        /** You clicked her or opened the input bar: she stops where she is */
        halt: (): void => ipcRenderer.send("walk:halt"),
        /** She came over to find you and is there now: a look at you */
        onPeek: (cb: () => void): void => {
            ipcRenderer.on("walk:peek", () => cb());
        },
        /** You touched her, carried her or poked her: she counts as noticed */
        attended: (): void => ipcRenderer.send("walk:attended"),
        /** Her reply said 〔走过来〕 or 〔走开〕 */
        ask: (what: "走过来" | "走开"): void => ipcRenderer.send("walk:ask", what),
        /** Poked until she turns her back: a step or two away first (false: she stays where she is) */
        stepAway: (): Promise<boolean> => ipcRenderer.invoke("walk:step-away") as Promise<boolean>,
        /** She turned round again: back to where she stood */
        stepBack: (): void => ipcRenderer.send("walk:step-back")
    },
    /** Walking up to you (main/approach.ts grows her window; renderer/approach.ts walks, zooms and makes faces) */
    approach: {
        onStart: (cb: (r: ApproachRequest) => void): void => {
            ipcRenderer.on("approach:start", (_e, r: ApproachRequest) => cb(r));
        },
        /** "leave": go back now (typing, a menu); "abort": back at once, no walk (carried off, hidden) */
        onStop: (cb: (why: ApproachStop) => void): void => {
            ipcRenderer.on("approach:stop", (_e, why: ApproachStop) => cb(why));
        },
        /** The window that holds the whole walk (null: she stays where she is) */
        window: (id: number, rect: { x: number; y: number; width: number; height: number } | null): void => ipcRenderer.send("approach:window", id, rect),
        /** Back where she was: her window can shrink back */
        done: (id: number): void => ipcRenderer.send("approach:done", id)
    },
    /**
     * Sitting on the top edge of another app's window (shared/ledge.ts; main/ledge.ts decides when, renderer/ledge.ts
     * works out the pose and plays the way down and up)
     */
    ledge: {
        /** Once her model is loaded: can she sit at all, and how much room below the window's line that takes */
        info: (info: LedgeInfo): void => ipcRenderer.send("ledge:info", info),
        /** Where she is in sitting down / getting up (also when she lets go on her own: picked up, the window gone) */
        report: (r: LedgeReport): void => ipcRenderer.send("ledge:report", r),
        /** Sitting, she was asked for a motion that needs her on her feet ("stand") or at the bottom of the screen ("ground") */
        need: (kind: LedgeNeed, clipId: string): void => ipcRenderer.send("ledge:need", kind, clipId),
        /** Seated, the window under her was flung, or is being carried somewhere (once a drag): she may say something */
        ride: (what: LedgeRideEvent): void => ipcRenderer.send("ledge:ride", what),
        /**
         * Sit down, this way. `caught`: she was let go with her legs still hanging in front of this window and has
         * come down with her seat on its edge: no standing first, the pose comes back where she is. `turn`: onto her
         * wand, how far round you turned her on it last time (degrees)
         */
        onSit: (cb: (m: { id: number; pose: LedgePose; span: LedgeSpan | null; caught: boolean; turn?: number }) => void): void => {
            ipcRenderer.on("ledge:sit", (_e, m: { id: number; pose: LedgePose; span?: LedgeSpan | null; caught?: boolean; turn?: unknown }) =>
                cb({ id: m.id, pose: m.pose, span: m.span ?? null, caught: !!m.caught, ...(typeof m.turn === "number" && Number.isFinite(m.turn) ? { turn: m.turn } : {}) })
            );
        },
        /** Another way of sitting, where she is */
        onPose: (cb: (m: { pose: LedgePose }) => void): void => {
            ipcRenderer.on("ledge:pose", (_e, m: { pose: LedgePose }) => cb(m));
        },
        onStand: (cb: (m: { id: number }) => void): void => {
            ipcRenderer.on("ledge:stand", (_e, m: { id: number }) => cb(m));
        },
        /** Off at once, no way up (her window was hidden or she is somewhere else now) */
        onReset: (cb: () => void): void => {
            ipcRenderer.on("ledge:reset", () => cb());
        },
        /** The window under her: its top edge's ends from her middle, and how tall it is (px) */
        onSpan: (cb: (span: LedgeSpan) => void): void => {
            ipcRenderer.on("ledge:span", (_e, span: LedgeSpan) => cb(span));
        }
    },
    /** Her lycoris wand (shared/wand.ts): drawn by her page from her prop kit on the Mac */
    wand: {
        /** Where her kit's folder is (null: not found): her page reads the wand from it */
        onKit: (cb: (dir: string | null) => void): void => {
            ipcRenderer.on("wand:kit", (_e, dir: unknown) => cb(typeof dir === "string" && dir ? dir : null));
        },
        /** Her page read it (true) or could not (false) */
        loaded: (ok: boolean): void => ipcRenderer.send("wand:loaded", ok),
        /** You turned her round on it and let her be: how far round (degrees), kept for the next time she sits on it */
        turned: (degrees: number): void => ipcRenderer.send("wand:turned", degrees)
    },
    /**
     * `quiet`: she went home, so she fades out without a goodbye line. `away`: she walked off the screen herself.
     * `door`: you carried her to one of her doors and let go: she goes in there (where in the window), getting
     * smaller as she goes
     */
    onHide: (cb: (opts: { quiet: boolean; away: boolean; door: { x: number; y: number } | null }) => void): void => {
        ipcRenderer.on("pet:hide", (_e, opts?: { quiet?: boolean; away?: boolean; door?: { x?: unknown; y?: unknown } }) => {
            const d = opts?.door;
            cb({ quiet: !!opts?.quiet, away: !!opts?.away, door: d && typeof d.x === "number" && typeof d.y === "number" ? { x: d.x, y: d.y } : null });
        });
    },
    /** She is shown again after `awayMs` hidden; `fromHome`: she came out of her home with you (not called back) */
    onShow: (cb: (info: { awayMs: number; fromHome: boolean }) => void): void => {
        ipcRenderer.on("pet:show", (_e, info?: { awayMs?: number; fromHome?: boolean }) => cb({ awayMs: Number(info?.awayMs) || 0, fromHome: !!info?.fromHome }));
    },
    openPanel: (): void => ipcRenderer.send("panel:open"),
    /** After loading a model: the parts that can be hidden */
    reportParts: (parts: ModelParts): void => ipcRenderer.send("parts:report", parts),
    onParts: (cb: (choice: PartChoice) => void): void => {
        ipcRenderer.on("pet:parts", (_e, choice: PartChoice) => cb(choice));
    },
    onPartsBlink: (cb: (target: PartTarget) => void): void => {
        ipcRenderer.on("pet:parts-blink", (_e, target: PartTarget) => cb(target));
    },

    idle,
    doors,
    platform,
    presets,

    // ---- her voice and her ears (pet, home, chat settings) ----
    voice: {
        /** Whether the local voice service is ready, where it listens, and the voice settings */
        getStatus: (): Promise<VoiceStatus> => ipcRenderer.invoke("voice:status"),
        onStatus: (cb: (status: VoiceStatus) => void): void => {
            ipcRenderer.on("voice:status", (_e, status: VoiceStatus) => cb(status));
        },
        setSettings: (change: Partial<VoiceSettings>): Promise<VoiceStatus> => ipcRenderer.invoke("voice:set", change),
        /** Ask for the microphone (macOS asks the user once) */
        micAccess: (): Promise<{ granted: boolean; status: string }> => ipcRenderer.invoke("voice:mic-access"),
        /** System Settings › Privacy › Microphone */
        openMicSettings: (): void => ipcRenderer.send("voice:open-mic-settings"),
        /** Recording his voiceprint: start, one sentence (16 kHz 16-bit PCM), finish (saves it) or cancel */
        enrol: (step: EnrolStep): Promise<EnrolReply> => ipcRenderer.invoke("voice:enrol", step),
        clearVoiceprint: (): Promise<VoiceStatus> => ipcRenderer.invoke("voice:voiceprint-clear"),
        /** The voiceprint model failed to download or load: try again */
        retryVoiceprintModel: (): Promise<VoiceStatus> => ipcRenderer.invoke("voice:voiceprint-retry"),
        /** Forget how he usually sounds (start learning again) */
        forgetHearing: (): Promise<VoiceStatus> => ipcRenderer.invoke("voice:hearing-forget"),
        /** The listening shortcut was pressed: start listening in this window */
        onListen: (cb: () => void): void => {
            ipcRenderer.on("voice:listen", () => cb());
        },
        /** You are talking to her in this window (the mic button or the shortcut): her name isn't listened for meanwhile */
        listening: (on: boolean): void => ipcRenderer.send("voice:listening", on),
        /** Her voice is playing in this window: her name isn't listened for meanwhile (she might say it) */
        speaking: (on: boolean): void => ipcRenderer.send("voice:speaking", on),
        /** 「常开耳朵」: she heard her name ("hearing", "thinking"), and what came of it */
        onCalled: (cb: (e: CalledEvent) => void): void => {
            ipcRenderer.on("voice:called", (_e, e: CalledEvent) => cb(e));
        }
    },

    // ---- tuning panel ----
    panelGet: (): Promise<PanelState> => ipcRenderer.invoke("panel:get"),
    /** Set the current model's own arm pose (applied live) */
    panelSetPose: (pose: ArmPose): void => ipcRenderer.send("panel:set-pose", pose),
    /** Make the current pose the shared setting and drop every model's own pose */
    panelApplyToAll: (): Promise<void> => ipcRenderer.invoke("panel:apply-all"),
    /** Drop the current model's own pose so it uses the shared one again */
    panelUseCommon: (): Promise<void> => ipcRenderer.invoke("panel:use-common"),
    panelShowConfig: (): void => ipcRenderer.send("panel:show-config"),
    onPanelRefresh: (cb: () => void): void => {
        ipcRenderer.on("panel:refresh", () => cb());
    },
    onStatus: (cb: (status: PetStatus | null) => void): void => {
        ipcRenderer.on("status", (_e, status: PetStatus | null) => cb(status));
    },

    // ---- 管理模型 window ----
    models: {
        get: (): Promise<ModelsWindowState> => ipcRenderer.invoke("models:get"),
        /** Asks first (a dialog); resolves to false when cancelled */
        remove: (paths: string[]): Promise<boolean> => ipcRenderer.invoke("models:remove", paths),
        /** Put models under a game / character by hand; null = work it out from their names again */
        setGroup: (paths: string[], group: { game: string; character: string | null } | null): void => ipcRenderer.send("models:set-group", paths, group),
        reveal: (path: string): void => ipcRenderer.send("models:reveal", path),
        addFiles: (): Promise<void> => ipcRenderer.invoke("models:add-files"),
        addFolder: (): Promise<void> => ipcRenderer.invoke("models:add-folder"),
        onRefresh: (cb: () => void): void => {
            ipcRenderer.on("models:refresh", () => cb());
        }
    },

    // ---- hide-parts window ----
    partsGet: (): Promise<PartsWindowState> => ipcRenderer.invoke("parts:get"),
    /** Save and apply which parts are hidden and which switches are on (current model) */
    partsSet: (choice: PartChoice): void => ipcRenderer.send("parts:set", choice),
    /** Make a part blink on the pet while the mouse is over its row */
    partsBlink: (target: PartTarget): void => ipcRenderer.send("parts:blink", target),
    onPartsRefresh: (cb: () => void): void => {
        ipcRenderer.on("parts:refresh", () => cb());
    },

    chat,
    life,
    sense,
    viewing,
    wake,
    consent,
    home,
    workshop,

    // ---- the 「手机」 window: talking with her from the phone ----
    phone: {
        status: (): Promise<PhoneLinkStatus> => ipcRenderer.invoke("phone:status"),
        onStatus: (cb: (s: PhoneLinkStatus) => void): void => {
            ipcRenderer.on("phone:status", (_e, s: PhoneLinkStatus) => cb(s));
        },
        /** 「手机能找到她」 */
        setEnabled: (on: boolean): Promise<PhoneLinkStatus> => ipcRenderer.invoke("phone:set-enabled", on),
        setKeepAwake: (on: boolean): Promise<PhoneLinkStatus> => ipcRenderer.invoke("phone:set-keep-awake", on),
        /** Look at Tailscale again (after installing it, logging in or turning HTTPS on) */
        refresh: (): Promise<PhoneLinkStatus> => ipcRenderer.invoke("phone:refresh"),
        /** Show a new six-digit code for a new phone */
        startPairing: (): Promise<PhoneLinkStatus> => ipcRenderer.invoke("phone:pair-start"),
        stopPairing: (): Promise<PhoneLinkStatus> => ipcRenderer.invoke("phone:pair-stop"),
        unpair: (id: string): Promise<PhoneLinkStatus> => ipcRenderer.invoke("phone:unpair", id),
        /** Talking on the phone while the Mac is away: a key only the phone uses (checked, then saved) */
        offlineKey: (key: string): Promise<{ ok: boolean; message: string; status: PhoneLinkStatus }> => ipcRenderer.invoke("phone:offline-key", key),
        /** "mac": the phone uses the Mac's own key; "own": the saved phone key again; null: off (the phone key is deleted) */
        offlineUse: (which: "mac" | "own" | null): Promise<PhoneLinkStatus> => ipcRenderer.invoke("phone:offline-use", which),
        offlineDaily: (usd: number): Promise<PhoneLinkStatus> => ipcRenderer.invoke("phone:offline-daily", usd),
        /** Tailscale's download / settings pages only */
        openUrl: (url: string): void => ipcRenderer.send("phone:open-url", url),
        copy: (text: string): void => ipcRenderer.send("phone:copy", text)
    },

    // ---- the video call's window (nobody sees it: it draws her for the phone) ----
    call: {
        /** What the phone can decode, the background, the starting quality */
        setup: (): Promise<CallSetup> => ipcRenderer.invoke("call:setup"),
        /** A message for the phone's call stream (see shared/call.ts) */
        send: (bytes: Uint8Array): void => ipcRenderer.send("call:send", bytes),
        /** The window is ready to draw, or could not load her */
        ready: (ok: boolean, message?: string): void => ipcRenderer.send("call:ready", ok, message),
        onQuality: (cb: (step: number) => void): void => {
            ipcRenderer.on("call:quality", (_e, step: number) => cb(step));
        },
        onKeyframe: (cb: () => void): void => {
            ipcRenderer.on("call:keyframe", () => cb());
        },
        /** The background changed; her home comes with it (read again on the Mac) when it is 「她的家」 */
        onBackground: (cb: (id: string, home?: CallHome | null) => void): void => {
            ipcRenderer.on("call:background", (_e, id: string, home?: CallHome | null) => cb(id, home));
        },
        /** How near the camera is (CALL_DISTANCES) */
        onFraming: (cb: (distance: number) => void): void => {
            ipcRenderer.on("call:framing", (_e, distance: number) => cb(distance));
        },
        /** A phone (re)connected: say the decoder settings again */
        onViewer: (cb: () => void): void => {
            ipcRenderer.on("call:viewer", () => cb());
        }
    }
};

export type CompanionApi = typeof api;

contextBridge.exposeInMainWorld("companion", api);
