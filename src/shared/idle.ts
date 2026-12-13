// What she does on her own while nobody needs her (the desktop pet): a standing loop that changes now and then, a
// small gesture every so often, and once in a while something bigger (conducting, a dance). She looks at you only
// when you come near her or talk to her. Pure (no Electron, no Babylon), so the tests can drive it.
// .ts extensions: the Node test runner loads these files directly
import type { Action } from "./chat.ts";
import type { ModelExtent } from "./fit.ts";
import type { WalkStyle } from "./walk.ts";

/** When she follows the mouse with her eyes: when it comes near her (or you talk to her), always, or never */
export type IdleLook = "near" | "always" | "never";
/** How often she does a small gesture */
export type IdlePace = "quiet" | "normal" | "lively";
/** Big pieces (conducting, dancing): on her own now and then, or only when you ask from the menu */
export type IdleBig = "auto" | "manual";
/** A dance's song: only when you ask her to dance, every time, or never */
export type IdleMusic = "asked" | "always" | "never";

export interface IdleSettings {
    look: IdleLook;
    pace: IdlePace;
    big: IdleBig;
    music: IdleMusic;
    /** Dances that travel move her across the screen and toward you (a stage), instead of keeping her on the spot */
    stage: boolean;
    /** Folder with the 站着 / 小动作 / 跳舞 sub folders; null = 待机动作 in the workshop's 动作 folder */
    folder: string | null;
}

export const DEFAULT_IDLE: IdleSettings = { look: "near", pace: "normal", big: "auto", music: "asked", stage: true, folder: null };

export const IDLE_LOOKS: { id: IdleLook; label: string }[] = [
    { id: "near", label: "鼠标靠近或跟她说话时" },
    { id: "always", label: "一直看" },
    { id: "never", label: "不看" }
];
export const IDLE_PACES: { id: IdlePace; label: string }[] = [
    { id: "quiet", label: "安静（2–4 分钟一次）" },
    { id: "normal", label: "正常（40–90 秒一次）" },
    { id: "lively", label: "活泼（20–40 秒一次）" }
];
export const IDLE_MUSIC: { id: IdleMusic; label: string }[] = [
    { id: "asked", label: "你叫她跳时才放" },
    { id: "always", label: "每次都放" },
    { id: "never", label: "不放" }
];

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const oneOf = <T extends string>(v: unknown, list: { id: T }[] | readonly T[], fallback: T): T => {
    const ids = (list as readonly (T | { id: T })[]).map((x) => (typeof x === "string" ? x : x.id));
    return ids.includes(v as T) ? (v as T) : fallback;
};

/** Fills in missing idle settings and drops values that are not allowed */
export function normalizeIdle(raw: unknown): IdleSettings {
    const r = isObj(raw) ? raw : {};
    return {
        look: oneOf(r["look"], IDLE_LOOKS, DEFAULT_IDLE.look),
        pace: oneOf(r["pace"], IDLE_PACES, DEFAULT_IDLE.pace),
        big: oneOf(r["big"], ["auto", "manual"] as const, DEFAULT_IDLE.big),
        music: oneOf(r["music"], IDLE_MUSIC, DEFAULT_IDLE.music),
        stage: typeof r["stage"] === "boolean" ? r["stage"] : DEFAULT_IDLE.stage,
        folder: typeof r["folder"] === "string" && r["folder"].trim() ? r["folder"] : null
    };
}

// ---------- her motions ----------

/** `walk`: her walking step for the desktop (shared/walk.ts), never played on its own */
export type IdleKind = "stand" | "gesture" | "big" | "walk";

export interface IdleClip {
    /** Unique: "<kind>:<path in the folder>", "single:<path>" for the standing motion picked from the menu, or "builtin:conduct" */
    id: string;
    /** Shown in the menu: the file name without .vmd */
    name: string;
    kind: IdleKind;
    /** The .vmd; null = made in code */
    path: string | null;
    /** A song with the same name beside it */
    music: string | null;
    /** Only late at night (a yawn) */
    night: boolean;
    /** Plays on a loop: standing loops, and gestures whose name says so (ループ / loop) */
    loop: boolean;
}

/** The conducting she does without any file (made in code, see renderer/src/conduct.ts) */
export const CONDUCT: IdleClip = { id: "builtin:conduct", name: "指挥", kind: "big", path: null, music: null, night: false, loop: false };
/** A few bars of it: her hand raised as if conducting, for 「抬手指挥」 in a reply */
export const CONDUCT_SHORT: IdleClip = { id: "builtin:conduct-short", name: "抬手指挥", kind: "gesture", path: null, music: null, night: false, loop: false };
/**
 * Her chin on her hand, thinking, standing (made in code, see renderer/src/chinThink.ts): her hand rests under her chin
 * as in the study, her other hand holds that elbow; for 「托腮」 in a reply
 */
export const CHIN_THINK_CLIP: IdleClip = { id: "builtin:chin", name: "托腮", kind: "gesture", path: null, music: null, night: false, loop: false };
export const BUILTIN_CLIPS = [CONDUCT, CONDUCT_SHORT, CHIN_THINK_CLIP];

/**
 * Her idle folder's name. By default it is in the workshop's 动作 folder, so the workshop lists her idle motions with
 * the rest and plays them on any model; there it pairs music with them only by name, the way she does.
 */
export const IDLE_FOLDER_NAME = "待机动作";

/** Sub folder names for each kind (the first is the one that is created) */
export const IDLE_FOLDERS: Record<IdleKind, string[]> = {
    stand: ["站着", "stand", "standing"],
    gesture: ["小动作", "gesture", "gestures"],
    big: ["跳舞", "大段", "dance", "dances"],
    walk: ["走路", "walk", "walking"]
};
export const MUSIC_EXTENSIONS = [".mp3", ".m4a", ".wav", ".ogg", ".flac", ".aac"];

/**
 * What the workshop's 「找回镜头和音乐」 names the camera and music it copies beside a motion (main/workshopFiles.ts
 * CAMERA_SUFFIX / MUSIC_SUFFIX): 「<motion> 镜头.vmd」 and 「<motion> 音乐.wav」
 */
const COPIED_CAMERA = " 镜头";
const COPIED_MUSIC = " 音乐";
/** A .vmd named like a dance pack's camera or face file: it moves no body, so it is not one of her motions */
const NOT_A_BODY = /(?:^|[\s_\-.(（【[])(?:镜头|カメラ|camera|face|表情)$/i;

const NIGHT_WORDS = ["哈欠", "あくび", "yawn"];
const LOOP_WORDS = ["ループ", "loop", "循环"];
const lower = (s: string): string => s.toLowerCase();
const has = (name: string, words: string[]): boolean => words.some((w) => lower(name).includes(lower(w)));
const stem = (file: string): string => file.replace(/\.[^./\\]+$/, "");
const ext = (file: string): string => {
    const m = /\.[^./\\]+$/.exec(file);
    return m ? lower(m[0]) : "";
};

/**
 * Her motions from the files of her idle folder. `files` are paths inside the folder with "/" between parts.
 * A file goes by its first folder: 站着 = standing loops, 小动作 = gestures, 跳舞 = big pieces; files at the top are
 * gestures; anything deeper still counts for the folder it is in. A song beside it with the same name goes with it
 * (or 「<name> 音乐」). Cameras and face files (by their names) are left out.
 */
export function idleClipsFrom(files: string[], join: (rel: string) => string = (r) => r): IdleClip[] {
    const songs = new Map<string, string>();
    for (const f of files) {
        if (!MUSIC_EXTENSIONS.includes(ext(f))) continue;
        const name = lower(stem(f));
        // 「<motion> 音乐」 (copied by the workshop) counts too; a song named exactly like the motion comes first
        const copied = name.endsWith(COPIED_MUSIC) ? name.slice(0, -COPIED_MUSIC.length) : null;
        if (copied !== null) {
            if (!songs.has(copied)) songs.set(copied, f);
        } else songs.set(name, f);
    }
    const clips: IdleClip[] = [];
    for (const f of files) {
        if (ext(f) !== ".vmd") continue;
        const parts = f.split("/");
        const name = stem(parts[parts.length - 1]!);
        if (lower(name).endsWith(COPIED_CAMERA) || NOT_A_BODY.test(name)) continue;
        const top = parts.length > 1 ? lower(parts[0]!) : "";
        const kind = (Object.keys(IDLE_FOLDERS) as IdleKind[]).find((k) => IDLE_FOLDERS[k].some((n) => lower(n) === top)) ?? "gesture";
        const song = songs.get(lower(stem(f)));
        clips.push({
            id: `${kind}:${f}`,
            name,
            kind,
            path: join(f),
            music: song ? join(song) : null,
            night: has(name, NIGHT_WORDS),
            loop: kind === "stand" || has(name, LOOP_WORDS)
        });
    }
    return clips.sort((a, b) => a.id.localeCompare(b.id));
}

/** Words in a motion's file name that make it the one for an action in her replies */
const ACTION_WORDS: Partial<Record<Action, string[]>> = {
    抬手指挥: ["抬手指挥", "指挥", "指令", "conduct"],
    抱臂: ["抱臂", "抱手", "腕組", "arms crossed", "crossed arms"],
    托腮: ["托腮", "思考", "考え", "thinking", "pensive"],
    行礼: ["行礼", "鞠躬", "お辞儀", "bow", "curtsy"]
};

/**
 * Gestures that say something (arms crossed looks put out, a hand at her chin looks puzzled): she does them only
 * when she means it, in a reply or a line of hers, never as a random gesture while idle
 */
const ON_CUE: Action[] = ["抱臂", "托腮"];
export const onCue = (clip: IdleClip): boolean => clip.kind === "gesture" && ON_CUE.some((a) => has(clip.name, ACTION_WORDS[a]!));

/**
 * The motion for an action in her replies (抬手指挥 / 抱臂 / 托腮 / 行礼, or 跳舞: one of her dances at random), or
 * null when she has none for it. 托腮 is always the one made in code (her hand under her chin as in the study; Breeze
 * wanted that instead of a finger at her chin): a motion file named for it is not used
 */
export function clipForAction(action: Action, clips: IdleClip[], random: () => number = Math.random): IdleClip | null {
    if (action === "托腮") return CHIN_THINK_CLIP;
    if (action === "跳舞") {
        // a dance from her 跳舞 folder; conducting (built in, or a file of it) is not dancing
        const dances = clips.filter((c) => c.kind === "big" && c.path !== null && !has(c.name, ACTION_WORDS.抬手指挥!));
        return dances.length ? dances[Math.min(dances.length - 1, Math.floor(random() * dances.length))]! : null;
    }
    const words = ACTION_WORDS[action];
    if (!words) return null;
    // a gesture first (short), then a big piece; the first word is the most exact
    for (const w of words) {
        for (const kind of ["gesture", "big"] as const) {
            const c = clips.find((x) => x.kind === kind && has(x.name, [w]));
            if (c) return c;
        }
    }
    return action === "抬手指挥" ? CONDUCT_SHORT : null;
}

/** Conducting: the one made in code, or a motion file named for it */
export const isConducting = (clip: IdleClip): boolean => clip.id === CONDUCT.id || clip.id === CONDUCT_SHORT.id || has(clip.name, ACTION_WORDS.抬手指挥!);

/**
 * What she plays instead while she sits on a window's edge (shared/ledge.ts), or null: only conducting, which is her
 * arms alone, and always the one made in code (a motion file of it may move her hips and feet off the edge). Every
 * other motion is made for standing.
 */
export function seatedClip(clip: IdleClip): IdleClip | null {
    if (!isConducting(clip)) return null;
    return clip.path === null ? clip : clip.kind === "big" ? CONDUCT : CONDUCT_SHORT;
}

/** What the pet gets from the main process: the settings and every motion she has */
export interface IdleState {
    settings: IdleSettings;
    clips: IdleClip[];
    /** The folder the motions come from (shown in the menu) */
    folder: string;
    /** Her walking motion for walking on the desktop (in 走路 there, else the home's 走路.vmd); null = a built-in step */
    walk?: string | null;
    /** Her other walks in 走路 (shared/walk.ts WalkStyle): quick, happy, coming up close; missing = the usual walk */
    walks?: Partial<Record<WalkStyle, string>>;
}

// ---------- when she does what ----------

/** Seconds between gestures, and minutes between big pieces, for each pace */
export const PACE: Record<IdlePace, { gesture: [number, number]; big: [number, number] }> = {
    quiet: { gesture: [120, 240], big: [40, 60] },
    normal: { gesture: [40, 90], big: [15, 25] },
    lively: { gesture: [20, 40], big: [6, 10] }
};
/** She changes the way she stands every this many seconds */
const STAND_CHANGE: [number, number] = [180, 300];
/** A looping gesture lasts this long (seconds) */
const LOOP_GESTURE: [number, number] = [6, 10];
/** A big piece she starts on her own stops after this long (the whole of it when you ask) */
export const AUTO_BIG_MAX_SEC = 60;
/** Big pieces wait for the keyboard and mouse to have been still this long (seconds) */
export const BIG_AFTER_IDLE_SEC = 60;
/** After she was busy (carried, talking, clicked) nothing new starts for this long (ms) */
const RESUME_MS = 3000;
/**
 * Ticks come a few times a second while she is drawn. A gap longer than this (ms) means the clock jumped: the Mac
 * slept, or she was hidden and nothing was drawn. Whatever was due meanwhile is not all done at once on waking (a
 * dance the moment you open the lid): her plans start over from then, as when she first appeared.
 */
export const CLOCK_GAP_MS = 60_000;

/** Late at night and early in the morning she keeps to quiet gestures */
export const isNight = (hour: number): boolean => hour >= 23 || hour < 7;

export interface IdleEnv {
    /** ms */
    now: number;
    /** Local hour, 0–23 */
    hour: number;
    /** Seconds since the keyboard or mouse was last used */
    userIdleSec: number;
    /** A meeting app is in front, or it is focus time */
    quiet: boolean;
    /** Carried, falling, talking, the input bar is open, hidden: nothing new starts */
    busy: boolean;
    /**
     * Sitting on a window's edge: she keeps the way she sits (no other way of standing, none of her standing
     * gestures), and of her big pieces only conducts
     */
    seated?: boolean;
}

/** What to show: `stand` = the standing loop to fade to when nothing else plays; `play` = a gesture / big piece */
export type IdleCommand =
    | { type: "stand"; clip: IdleClip }
    | { type: "play"; clip: IdleClip; music: boolean; seconds: number }
    | { type: "stop" };

const between = (r: () => number, [a, b]: [number, number]): number => a + (b - a) * r();

export class IdlePlanner {
    /** The standing loop now (null = none: the arm pose) */
    stand: IdleClip | null = null;
    /** The gesture / big piece playing now, when it started and when it ends (ms) */
    action: { clip: IdleClip; since: number; until: number; asked: boolean } | null = null;
    private nextGesture: number;
    private nextBig: number;
    private nextStand: number;
    private pausedUntil = 0;
    /** When tick() last ran (ms), to notice the clock jumping */
    private lastTick: number | null = null;
    private lastGesture: string | null = null;
    private lastBig: string | null = null;
    private readonly seconds = new Map<string, number>();
    private clips: IdleClip[];
    private settings: IdleSettings;
    private readonly random: () => number;

    constructor(clips: IdleClip[], settings: IdleSettings, now: number, random: () => number = Math.random) {
        this.clips = clips;
        this.settings = settings;
        this.random = random;
        this.nextGesture = this.nextBig = this.nextStand = now;
        this.plan(now);
        this.stand = this.pick(this.of("stand"), null);
    }

    /** When she next changes her stance, does a gesture and a big piece, counted from now */
    private plan(now: number): void {
        const pace = PACE[this.settings.pace];
        // the first gesture comes a bit sooner than the rest
        this.nextGesture = now + between(this.random, pace.gesture) * 500;
        this.nextBig = now + between(this.random, pace.big) * 60_000;
        this.nextStand = now + between(this.random, STAND_CHANGE) * 1000;
    }

    /** How long a motion lasts, once it is loaded (seconds); the one playing now ends at its real end */
    setSeconds(id: string, seconds: number): void {
        if (!(Number.isFinite(seconds) && seconds > 0)) return;
        const known = this.seconds.get(id);
        this.seconds.set(id, seconds);
        const a = this.action;
        if (a && a.clip.id === id && known !== seconds && !a.clip.loop) a.until = a.since + this.length(a.clip, a.asked) * 1000;
    }

    /** How long a motion plays for when asked now (seconds) */
    secondsFor(clip: IdleClip, asked: boolean): number {
        return this.length(clip, asked);
    }

    /** New settings (pace changes take effect from the next gesture) or motions */
    update(settings: IdleSettings, clips?: IdleClip[]): void {
        this.settings = settings;
        if (clips) {
            this.clips = clips;
            if (this.stand && !clips.some((c) => c.id === this.stand!.id)) this.stand = this.pick(this.of("stand"), null);
        }
    }

    get all(): readonly IdleClip[] {
        return this.clips;
    }

    private of(kind: IdleKind): IdleClip[] {
        return this.clips.filter((c) => c.kind === kind);
    }

    /** A random one, not the same as last time when there is a choice */
    private pick(list: IdleClip[], last: string | null): IdleClip | null {
        if (!list.length) return null;
        const choice = list.length > 1 ? list.filter((c) => c.id !== last) : list;
        return choice[Math.min(choice.length - 1, Math.floor(this.random() * choice.length))]!;
    }

    /** How long to play a motion for (seconds) */
    private length(clip: IdleClip, asked: boolean): number {
        const own = this.seconds.get(clip.id) ?? (clip.kind === "big" ? 20 : 4);
        if (clip.loop) return clip.kind === "big" ? Math.min(AUTO_BIG_MAX_SEC, own * 2) : between(this.random, LOOP_GESTURE);
        return clip.kind === "big" && !asked ? Math.min(own, AUTO_BIG_MAX_SEC) : own;
    }

    private start(clip: IdleClip, now: number, asked: boolean): IdleCommand {
        const seconds = this.length(clip, asked);
        this.action = { clip, since: now, until: now + seconds * 1000, asked };
        if (clip.kind === "gesture") this.lastGesture = clip.id;
        else if (clip.kind === "big") this.lastBig = clip.id;
        const m = this.settings.music;
        const music = !!clip.music && clip.kind === "big" && (m === "always" || (m === "asked" && asked));
        // the next gesture counts from the end of this one
        const pace = PACE[this.settings.pace];
        this.nextGesture = Math.max(this.nextGesture, now + seconds * 1000 + between(this.random, pace.gesture) * 1000);
        return { type: "play", clip, music, seconds };
    }

    /** Call every frame or so: what to change now */
    tick(env: IdleEnv): IdleCommand[] {
        const out: IdleCommand[] = [];
        const { now } = env;
        const gap = this.lastTick === null ? 0 : now - this.lastTick;
        this.lastTick = now;
        if (gap > CLOCK_GAP_MS || gap < -CLOCK_GAP_MS) {
            // the clock jumped (asleep, hidden, or set back): what she was doing is over, and she starts afresh
            if (this.action) {
                this.action = null;
                out.push({ type: "stop" });
            }
            this.plan(now);
            this.pausedUntil = now + RESUME_MS;
            return out;
        }
        if (this.action && now >= this.action.until) {
            this.action = null;
            out.push({ type: "stop" });
        }
        if (env.busy) {
            this.pausedUntil = Math.max(this.pausedUntil, now + RESUME_MS);
            return out;
        }
        if (now < this.pausedUntil || this.action) return out;
        const night = isNight(env.hour);
        const pace = PACE[this.settings.pace];

        if (now >= this.nextStand) {
            this.nextStand = now + between(this.random, STAND_CHANGE) * 1000;
            const stands = this.of("stand");
            if (stands.length > 1 && !env.seated) {
                const next = this.pick(stands, this.stand?.id ?? null);
                if (next) {
                    this.stand = next;
                    out.push({ type: "stand", clip: next });
                }
            }
        }
        if (this.settings.big === "auto" && now >= this.nextBig) {
            const bigs = this.of("big").concat(this.clips.some((c) => c.id === CONDUCT.id) ? [] : [CONDUCT]);
            if (!night && !env.quiet && env.userIdleSec >= BIG_AFTER_IDLE_SEC) {
                // sitting, she does not get up to dance on her own: she conducts where she sits
                const clip = env.seated ? CONDUCT : this.pick(bigs, this.lastBig);
                this.nextBig = now + between(this.random, pace.big) * 60_000;
                if (clip) {
                    out.push(this.start(clip, now, false));
                    return out;
                }
            }
        }
        if (now >= this.nextGesture) {
            const gestures = env.seated ? [] : this.of("gesture").filter((c) => (!c.night || night) && !onCue(c));
            const clip = this.pick(gestures, this.lastGesture);
            if (clip) out.push(this.start(clip, now, false));
            else this.nextGesture = now + between(this.random, pace.gesture) * 1000;
        }
        return out;
    }

    /**
     * You asked from the menu (a random gesture, a random big piece, or one by id), or a reply asked for an action:
     * starts at once, whatever she is doing on her own. null when there is nothing to play.
     */
    request(what: "gesture" | "big" | IdleClip, now: number, opts: { asked?: boolean } = {}): IdleCommand | null {
        const clip = this.choose(what);
        if (!clip) return null;
        this.pausedUntil = 0;
        return this.start(clip, now, opts.asked ?? true);
    }

    /** Which motion a request means (a random gesture, a random big piece, or the one given), without starting it */
    choose(what: "gesture" | "big" | IdleClip): IdleClip | null {
        if (what === "gesture") return this.pick(this.of("gesture").filter((c) => !c.night && !onCue(c)), this.lastGesture) ?? this.pick(this.of("gesture"), null);
        if (what === "big") return this.pick([...this.of("big"), CONDUCT], this.lastBig);
        return what;
    }

    /** You clicked or picked her up: whatever she was doing stops; true when something was playing */
    interrupt(now: number): boolean {
        this.pausedUntil = Math.max(this.pausedUntil, now + RESUME_MS);
        if (!this.action) return false;
        this.action = null;
        return true;
    }
}

// ---------- where she looks ----------

/**
 * How much she follows the mouse (0..1). `near`: the mouse is close to her; `attention`: you are talking to her,
 * just clicked or carried her; `acting`: a gesture or big piece is playing (her own head movement wins then).
 */
export function lookWeight(mode: IdleLook, s: { near: boolean; attention: boolean; acting: boolean }): number {
    if (mode === "never") return 0;
    if (s.attention) return 1;
    if (s.acting) return 0;
    return mode === "always" || s.near ? 1 : 0;
}

/** The mouse is near her: inside her window grown by half its width on every side (window coordinates) */
export function cursorNear(p: { x: number; y: number }, win: { width: number; height: number }): boolean {
    const m = win.width / 2;
    return p.x >= -m && p.x <= win.width + m && p.y >= -m && p.y <= win.height + m;
}

// ---------- fitting a motion to the pet ----------

/** Mouth shapes: a dance's lip sync looks odd without its song, so it is left out */
const LIP_MORPHS = new Set(["あ", "い", "う", "え", "お", "ん", "ワ", "▲", "∧", "□", "ω", "ω□", "a", "i", "u", "e", "o"]);
export const isLipMorph = (name: string): boolean => LIP_MORPHS.has(name.normalize("NFKC")) || LIP_MORPHS.has(name);

/** Bones that move her whole body around the floor */
export const ROOT_BONES = ["全ての親"];
export const CENTER_BONES = ["センター", "グルーブ"];

/**
 * The bones whose keys must lose a dance's travel too when she is kept in place: what the dance moves that hangs from
 * the root rather than from her centre (the foot IK targets). Only the topmost of them that the dance keys, so nothing
 * is moved twice: on a model with 足IK親 above 足ＩＫ (like hers) the dance keys 足ＩＫ, which must follow even
 * though its parent isn't the root; つま先ＩＫ under 足ＩＫ moves with it.
 */
export function pinFollowers(bones: readonly { name: string; parent: string | null }[], keyed: ReadonlySet<string>): Set<string> {
    const parentOf = new Map(bones.map((b) => [b.name, b.parent]));
    const out = new Set<string>();
    for (const name of keyed) {
        if (!parentOf.has(name) || ROOT_BONES.includes(name) || CENTER_BONES.includes(name)) continue;
        let follows = true;
        for (let p = parentOf.get(name) ?? null; p !== null; p = parentOf.get(p) ?? null) {
            // under her centre it moves with her already; under a keyed bone, that one carries it
            if (CENTER_BONES.includes(p) || (!ROOT_BONES.includes(p) && keyed.has(p))) {
                follows = false;
                break;
            }
        }
        if (follows) out.add(name);
    }
    return out;
}

/** A position track as babylon-mmd keeps it (positions: x, y, z per key) */
export interface PositionTrack {
    name: string;
    frameNumbers: ArrayLike<number>;
    positions: { [i: number]: number; readonly length: number };
}

/** Where a track puts a bone sideways at a frame (straight lines between keys) */
export function sideAt(t: PositionTrack, frame: number): [number, number] {
    const f = t.frameNumbers;
    const n = f.length;
    if (!n) return [0, 0];
    if (frame <= f[0]!) return [t.positions[0]!, t.positions[2]!];
    if (frame >= f[n - 1]!) return [t.positions[(n - 1) * 3]!, t.positions[(n - 1) * 3 + 2]!];
    let i = 1;
    while (i < n && f[i]! < frame) i++;
    const k = (frame - f[i - 1]!) / Math.max(1, f[i]! - f[i - 1]!);
    const a = (i - 1) * 3;
    const b = i * 3;
    return [t.positions[a]! + (t.positions[b]! - t.positions[a]!) * k, t.positions[a + 2]! + (t.positions[b + 2]! - t.positions[a + 2]!) * k];
}

/** How far a motion moves her whole body across the floor at most (units) */
export function rootWander(tracks: readonly PositionTrack[]): number {
    let wander = 0;
    for (const t of tracks) {
        if (!ROOT_BONES.includes(t.name) && !CENTER_BONES.includes(t.name)) continue;
        for (let i = 0; i < t.frameNumbers.length; i++) wander = Math.max(wander, Math.hypot(t.positions[i * 3]!, t.positions[i * 3 + 2]!));
    }
    return wander;
}

/** A motion that wanders further than this share of her height gets kept in place (a weight shift stays) */
export const WANDER_LIMIT = 0.08;

/**
 * Keep her in place: a motion's steps across the floor would carry her out of the little window. The whole-body and
 * centre bones lose their sideways movement (up and down stays: crouching, jumping); bones that are not under the
 * centre but follow it (the foot IK targets, `followers`) lose the same amount, so her feet stay under her.
 * Changes the tracks in place; returns how far she would have wandered (units, for the log).
 */
export function keepInPlace(tracks: readonly PositionTrack[], followers: Set<string>): number {
    const wander = rootWander(tracks);
    const centers = tracks.filter((t) => CENTER_BONES.includes(t.name));
    for (const t of tracks.filter((t) => followers.has(t.name))) {
        const shifts: [number, number][] = [];
        for (let i = 0; i < t.frameNumbers.length; i++) {
            let dx = 0;
            let dz = 0;
            for (const c of centers) {
                const [x, z] = sideAt(c, t.frameNumbers[i]!);
                dx += x;
                dz += z;
            }
            shifts.push([dx, dz]);
        }
        shifts.forEach(([dx, dz], i) => {
            t.positions[i * 3] = t.positions[i * 3]! - dx;
            t.positions[i * 3 + 2] = t.positions[i * 3 + 2]! - dz;
        });
    }
    for (const t of tracks) {
        if (!ROOT_BONES.includes(t.name) && !CENTER_BONES.includes(t.name)) continue;
        for (let i = 0; i < t.frameNumbers.length; i++) {
            t.positions[i * 3] = 0;
            t.positions[i * 3 + 2] = 0;
        }
    }
    return wander;
}

// ---------- a stage for dances that travel ----------

/** When a dance walks toward you she gets at most this much bigger (closer to the camera) */
export const STAGE_MAX_SCALE = 1.3;
/** ...and walks away at most this share of the camera's distance (a little smaller, never tiny) */
export const STAGE_MAX_BACK = 0.2;

/** A dance's travel across the floor at every frame: x, z pairs in her own space, root and centre together */
export function travelPath(tracks: readonly PositionTrack[], frames: number): Float32Array {
    const moving = tracks.filter((t) => ROOT_BONES.includes(t.name) || CENTER_BONES.includes(t.name));
    const n = Math.max(0, Math.ceil(frames));
    const out = new Float32Array((n + 1) * 2);
    for (let f = 0; f <= n; f++) {
        let x = 0;
        let z = 0;
        for (const t of moving) {
            const [a, b] = sideAt(t, f);
            x += a;
            z += b;
        }
        out[f * 2] = x;
        out[f * 2 + 1] = z;
    }
    return out;
}

/** The last frame any of these tracks keys */
export function lastKey(tracks: readonly PositionTrack[]): number {
    let last = 0;
    for (const t of tracks) if (t.frameNumbers.length) last = Math.max(last, t.frameNumbers[t.frameNumbers.length - 1]!);
    return last;
}

/** Room on the screen around her in pixels (main process → pet): from her axis to each side, from her feet to the top */
export interface IdleRoom {
    left: number;
    right: number;
    up: number;
    /** The screen's work area */
    width: number;
    height: number;
}

/** Room on the screen around her, in scene units at her own size: from her axis to each side, from her feet up */
export interface StageRoom {
    left: number;
    right: number;
    up: number;
}

/** How much of a dance's travel she keeps (each way multiplied by its factor) and the room the window needs */
export interface StageFit {
    left: number;
    right: number;
    closer: number;
    farther: number;
    /** How much bigger she gets at her closest */
    scale: number;
    /** Room for the window (her own space at her own size): her reach plus the travel, at her closest */
    radius: number;
    top: number;
}

/**
 * How much of a dance's travel fits on the screen. `u`: sideways (+ = screen right), `v`: toward you (+), scene units at
 * each frame; `depth`: how far the camera is. Sideways travel is scaled down only toward an edge it would cross (each
 * side on its own), so near the edge she keeps to the open side. Toward you she comes no closer than makes her
 * STAGE_MAX_SCALE times bigger, or than still fits under the top of the screen; away, no farther than STAGE_MAX_BACK of
 * the camera's distance. `her`: how far her arms reach from her axis and how high she gets, dancing on the spot.
 */
export function fitStage(u: ArrayLike<number>, v: ArrayLike<number>, depth: number, room: StageRoom, her: { reach: number; top: number }): StageFit {
    let right = 0;
    let left = 0;
    let closer = 0;
    let farther = 0;
    for (let i = 0; i < u.length; i++) {
        right = Math.max(right, u[i]!);
        left = Math.max(left, -u[i]!);
    }
    for (let i = 0; i < v.length; i++) {
        closer = Math.max(closer, v[i]!);
        farther = Math.max(farther, -v[i]!);
    }
    const maxScale = Math.max(1, Math.min(STAGE_MAX_SCALE, room.up / Math.max(1e-6, her.top * 1.08)));
    const kCloser = closer > 0 ? Math.min(1, (depth * (1 - 1 / maxScale)) / closer) : 1;
    const kFarther = farther > 0 ? Math.min(1, (depth * STAGE_MAX_BACK) / farther) : 1;
    const scale = depth / Math.max(1e-6, depth - kCloser * closer);
    // at her closest she and her travel look `scale` times bigger
    const side = (space: number, need: number): number => (need > 0 ? Math.max(0, Math.min(1, (space / scale - her.reach * 1.05) / need)) : 1);
    const kRight = side(room.right, right);
    const kLeft = side(room.left, left);
    return {
        left: kLeft,
        right: kRight,
        closer: kCloser,
        farther: kFarther,
        scale,
        radius: (her.reach + Math.max(kRight * right, kLeft * left)) * scale,
        top: her.top * scale
    };
}

/** One frame of the travel as she does it on her stage */
export function onStage(fit: StageFit, u: number, v: number): [number, number] {
    return [u * (u >= 0 ? fit.right : fit.left), v * (v >= 0 ? fit.closer : fit.farther)];
}

/**
 * How far to lift her when she is `closer` units nearer to a camera `height` above her feet and `depth` away, so her
 * feet stay on the same line on screen (closer things otherwise sink below it)
 */
export function stageLift(closer: number, height: number, depth: number): number {
    return depth > 0 ? (height * closer) / depth : 0;
}

/** How high a motion lifts her whole body at most (units): jumps */
export function highestLift(tracks: readonly PositionTrack[]): number {
    let top = 0;
    for (const t of tracks) {
        if (!ROOT_BONES.includes(t.name) && !CENTER_BONES.includes(t.name)) continue;
        for (let i = 0; i < t.frameNumbers.length; i++) top = Math.max(top, t.positions[i * 3 + 1]!);
    }
    return top;
}

/**
 * How far she can reach while dancing, so the window can grow before the dance starts: arms up or out as far as
 * they go from her shoulders, lifted by the dance's highest jump. Never smaller than what she reaches standing.
 */
export function danceExtent(
    standing: ModelExtent,
    arm: { shoulderY: number; shoulderX: number; reach: number },
    lift: number
): ModelExtent {
    const reach = arm.reach * 1.08;
    return {
        top: Math.max(standing.top, arm.shoulderY + reach) + Math.max(0, lift),
        bottom: standing.bottom,
        radius: Math.max(standing.radius, Math.abs(arm.shoulderX) + reach),
        body: standing.body
    };
}
