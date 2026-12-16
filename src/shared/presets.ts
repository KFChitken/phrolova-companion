// Her pre-made lines: short reactions (a poke on her head, being carried, hidden, called back…) written ahead of
// time and voiced once on the Mac, so they play at once, cost nothing and never repeat too soon.
//
// Choosing a line is two steps (the design doc's table 「每种情况会有什么情感」):
//   1. What is going on decides which row of the table applies, and that is fixed: she is angry or down, you have
//      been poking her again and again, how close you two are, what she is busy with. Angry, she never teases.
//   2. Within that row a feeling is drawn by its share (so the same thing gets a different answer each time), and
//      then a line with that feeling: lines not said yet in this round first, never one of the last 20 said.
// Plain data and pure functions, shared by the main process (which chooses) and the tests.
import type { Action, Emotion } from "./chat.ts";
import type { SpokenUnit, Viseme } from "./voice.ts";

/** What she shows: one of the 8 voices, or teasing / a little flirting (voiced with the smile or shy clip) */
export type Feel = Emotion | "调侃" | "暧昧";
/** Only a face and a small movement, no words */
export const SILENT = "不出声";
export type Choice = Feel | typeof SILENT;
export type Weights = Partial<Record<Choice, number>>;

/** How close you two are, as she judges it herself when she reorganises her memory */
export type RelStage = "初识" | "熟悉" | "亲近" | "很亲近";
export const REL_STAGES: RelStage[] = ["初识", "熟悉", "亲近", "很亲近"];
export const isRelStage = (v: unknown): v is RelStage => typeof v === "string" && (REL_STAGES as string[]).includes(v);

export type PresetPlace = "pet" | "home" | "study";

/** Where on her a click landed (see shared/touchZone.ts) */
export type TouchZone = "head" | "face" | "headpiece" | "shoulder" | "hand" | "waist" | "leg" | "hem" | "held" | "sensitive" | "any";
export type HeldItem = "baton" | "book" | "cup";
export type DragZone = "lift" | "shake" | "drop" | "on_window" | "window_gone" | "spin";
export type FocusEvent = "focus_start" | "focus_end" | "focus_stop" | "focus_done_open" | "break_end";
/** The time of day a greeting (and her mumbling) is written for */
export type DayZone = "morning" | "day" | "evening" | "night" | "late";
/** The kinds of room she has (shared/study.ts RoomKind) */
export type RoomZone = "study" | "bedroom" | "deck" | "washroom";
/**
 * Her terrace as the sun goes down: golden hour (it is about to set) and, coming in, the blue hour after it set
 * (you came too late to see it). With no lines of their own, the terrace's own (shared/presets.ts zoneFallback)
 */
export type EveningZone = "deck_golden" | "deck_late";
/** Coming into one of her rooms: the room, or her in bed (awake) or in the shower; her terrace at sunset */
export type ArriveZone = RoomZone | "bed" | "shower" | EveningZone;
export type LeaveZone = RoomZone | "deck_golden";
/**
 * The sun just went into the sea with you there: the first sunset you watched together, another one, or (you have
 * not been there long enough for it to count yet) a plain word about it
 */
export type SunsetZone = "first" | "again" | "plain";
/** Back at the computer after 20 minutes to 2 hours, a few hours, a day and more */
export type BackZone = "short" | "hours" | "long";
export type BedtimeStepZone = "soon" | "now" | "late";
export type MusicEvent = "ask" | "paused" | "skipped";
/**
 * Sitting on the top edge of another app's window (shared/ledge.ts): she has sat down there by herself; she sits some
 * other way; the window was flung and she holds on; the window is being carried somewhere with her on it; she was
 * picked up and put back on the edge
 */
export type WindowZone = "sit" | "shift" | "fling" | "ride" | "back";
/**
 * …and on her lycoris wand (shared/wand.ts) besides sitting down, sitting some other way and being flung or carried on
 * it: she calls it up; she is happy and sits her happy way (「撩发侧坐」); she sends it away by herself and hops down;
 * you had her come down
 */
export type WandZone = "call" | "charm" | "close" | "down";
export type PerchZone = WindowZone | WandZone;
/** The things that happen on a window's edge (and on her platform, at the bottom of the screen, on her wand) */
export const PERCH_ZONES: readonly WindowZone[] = ["sit", "shift", "fling", "ride", "back"];
/** The things that happen only on her wand */
export const WAND_ZONES: readonly WandZone[] = ["call", "charm", "close", "down"];
export const isWandZone = (zone: string): zone is WandZone => (WAND_ZONES as readonly string[]).includes(zone);

/** One written line, as in src/main/presets/lines-*.json */
export interface PresetLine {
    id: string;
    cat: string;
    zone: string;
    /** The earliest stage she says it at ("初识" lines only while you are still strangers); any = always */
    stage: RelStage | "any";
    /** The mood row it belongs to; any = the ordinary rows */
    mood: "any" | "生气" | "低落" | "忙";
    feel: Feel;
    /** Which reference clip voices it (and her face while she says it) */
    emotion: Emotion;
    text: string;
    /** The audio file's name under userData/voice/presets (without .flac); same emotion and text share one */
    audio: string;
    place: PresetPlace;
    /** One mouth-shape code per character (tools/presets/build_catalog.py) */
    mouth: string;
    action?: Action;
    /** Poking again and again: the step it belongs to (2, 5, 8) */
    level?: number;
    /** She turns away and ignores you for a while after it */
    turnAway?: boolean;
    item?: HeldItem;
    /** Being held down (not just looked at) */
    press?: boolean;
    /** One of the lines the app had before the library */
    legacy?: boolean;
    /** Busy pokes in her rooms: what she is doing (shared/study.ts activity names: write, read, tea…) */
    activity?: string;
    /** Pointing things out on the terrace: only after dark */
    dark?: boolean;
    /** Sitting on a window: only where she sits on its edge, not with all of her on top of it (「这里的边沿」, 「抓稳了」) */
    edge?: boolean;
    /**
     * On a window (put on it, sitting on it, fallen off it): only about another app's window, not about her own
     * platform (「这扇窗里」, 「借你的窗口」, 「关窗之前」)
     */
    window?: boolean;
    /** Sitting up on something (a window, her platform), not at the bottom of the screen where she stands (「从上面看你」) */
    up?: boolean;
    /**
     * Said only on her lycoris wand (「花开着，我坐着」). On it, a kind of moment with lines of its own there gets only
     * those: the window's (and her platform's) are for where she sits on an edge
     */
    wand?: boolean;
    /** The language it is in (「她说的语言」); zh when not given. English lines have ids "en.…" and their recordings
     *  in voice/presets-en */
    lang?: "zh" | "en";
}

/** What just happened (sent by the window she is in) */
export type Happening =
    | { kind: "poke"; zone: TouchZone; item?: HeldItem }
    | { kind: "press" }
    | { kind: "stare" }
    /** `own`: what she was put on, or fell off (on_window, window_gone), is her own platform, not another app's window */
    | { kind: "drag"; zone: DragZone; own?: boolean }
    | { kind: "hide" }
    | { kind: "show"; awayMs: number }
    | { kind: "outfit" }
    /** She sees you for the first time today (the app starts): what she says goes by the time of day */
    | { kind: "greet" }
    /** You come into her home or one of her rooms (no zone: her home) */
    | { kind: "arrive"; zone?: ArriveZone }
    | { kind: "leave"; zone?: LeaveZone }
    /** You carried her from the desktop to one of her doors and let go: she is in that room now (no zone: the room she walks round) */
    | { kind: "carried"; zone?: RoomZone }
    | { kind: "unreachable" }
    | { kind: "focus"; event: FocusEvent }
    /** Back at the computer after being away (the computer untouched this long) */
    | { kind: "back"; awayMs: number }
    /** You have been sitting too long */
    | { kind: "sit" }
    /** Time for bed: soon, now, late (last counts as late) */
    | { kind: "bedtime"; step: BedtimeStepZone | "last" }
    /** You put bedtime off (「再给我 15 分钟」), or told her not to nag tonight */
    | { kind: "snooze" }
    | { kind: "tonight_off" }
    /** A word to herself on the desktop, now and then */
    | { kind: "mumble" }
    | { kind: "music"; event: MusicEvent }
    /** You opened Wuthering Waves (her own game) */
    | { kind: "game" }
    /** In bed (awake): a poke; asleep or dozing at her desk: woken up */
    | { kind: "bed_poke" }
    | { kind: "woken" }
    /** On the terrace, pointing something out across the bay (灯塔, 钟楼, 教堂, 港口, 灯桩) */
    | { kind: "sight"; name: string; dark: boolean }
    /** On the terrace, the sun just went into the sea with you there */
    | { kind: "sunset"; zone: SunsetZone }
    /**
     * She is off to another of her rooms by herself, you there (shared/whereabouts.ts): why (sunset, shower, bedtime …)
     * and where to (study, bedroom, deck, washroom, walk); her line goes by why, else by where to
     */
    | { kind: "going"; zone: string; to: string }
    /** You invited her somewhere and the chat could not answer for her: she goes (zone: where to, here, or shower = once she is out) … */
    | { kind: "invite_yes"; zone: string }
    /** … or not (zone: asleep, busy, mood, again, any) */
    | { kind: "invite_no"; zone: string }
    /** Sitting on a window's edge on the desktop (the main process notices: main/ledge.ts); top: all of her on top of
     *  the window, not on its edge (her little book says so, and the lines only for its edge drop out); own: on her
     *  own platform, not another app's window (the lines about a window drop out); ground: at the bottom of the
     *  screen, where she stands (the lines about a window, and about being up there, drop out); wand: on her lycoris
     *  wand (with own: her wand's lines where it has them, else her platform's) */
    | { kind: "perch"; zone: PerchZone; top?: boolean; own?: boolean; ground?: boolean; wand?: boolean };

export interface ReactRequest {
    place: PresetPlace;
    what: Happening;
    /** She is busy (writing a score, reading, focus time): pokes get the 「她正忙」 row */
    busy?: boolean;
    /** What she is doing while busy (her own lines for it first) */
    activity?: string;
}

/** What she does about it */
export type Reaction =
    /** She has turned away from you: nothing at all */
    | { kind: "ignored" }
    /** A face and a small movement only (maybe a soft "……" in the bubble) */
    | { kind: "silent"; face: Emotion; action: Action | null; dots: boolean; smile: boolean; turnAwayMs?: number }
    | {
          kind: "line";
          id: string;
          text: string;
          emotion: Emotion;
          feel: Feel;
          action: Action | null;
          mouth: string;
          /** The recorded file to play (null: not made yet, or it came out wrong: say it live, or show it) */
          audio: string | null;
          /** false: the bubble only (her voice is off, a meeting is on) */
          sound: boolean;
          /** The little smile and head tilt of being poked */
          smile: boolean;
          turnAwayMs?: number;
          /** Tell the app when the line is over: she may add a word of her own (a live reply) */
          followUp: boolean;
      };

// ---------- the table: which feelings, how often ----------

/**
 * The design doc's table 「每种情况会有什么情感（大约比例）」, as she feels in an ordinary mood. Rows marked
 * "(app)" are not in the doc: they cover the few situations the doc's table folds into another row.
 * Shares need not add up to 100: they are relative. Overridable from userData/voice/presets/feelings.json.
 */
export const FEEL_TABLE: Record<string, Weights> = {
    "poke.初识": { 不悦: 25, 平静: 20, 惊讶: 15, 思考: 10, 微笑: 5, 不出声: 25 },
    "poke.熟悉": { 微笑: 20, 平静: 15, 调侃: 15, 害羞: 10, 不悦: 10, 轻笑: 5, 思考: 5, 不出声: 20 },
    "poke.亲近": { 微笑: 20, 害羞: 15, 调侃: 15, 暧昧: 10, 轻笑: 10, 平静: 10, 不悦: 5, 不出声: 15 },
    "sensitive.初识": { 不悦: 55, 惊讶: 35, 不出声: 10 },
    "sensitive.熟悉": { 不悦: 35, 害羞: 30, 惊讶: 15, 调侃: 15, 不出声: 5 },
    "sensitive.亲近": { 害羞: 30, 调侃: 25, 暧昧: 20, 不悦: 20, 轻笑: 5 },
    /** Again within a few minutes: no teasing, no flirting */
    sensitive_again: { 不悦: 90, 惊讶: 10 },
    /** The third time: she turns away */
    sensitive_third: { 不悦: 100 },
    /** Angry or down, a touch there is simply unwelcome */
    "sensitive.mood": { 不悦: 70, 不出声: 30 },
    "poke_repeat.2": { 不悦: 40, 平静: 30, 调侃: 20, 思考: 10 },
    "poke_repeat.5": { 不悦: 80, 调侃: 20 },
    "poke_repeat.8": { 不悦: 100 },
    "mood.生气": { 不悦: 70, 不出声: 30 },
    "mood.低落": { 哀伤: 40, 平静: 30, 不出声: 30 },
    "mood.忙": { 平静: 40, 不悦: 25, 思考: 15, 不出声: 20 },
    hold: { 思考: 30, 害羞: 25, 不悦: 20, 调侃: 15, 暧昧: 10 },
    "drag.lift": { 惊讶: 35, 不悦: 25, 平静: 20, 调侃: 10, 不出声: 10 },
    "drag.shake": { 惊讶: 50, 不悦: 50 },
    "drag.drop": { 平静: 30, 思考: 25, 不悦: 15, 调侃: 15, 不出声: 15 },
    "drag.on_window": { 平静: 30, 思考: 25, 不悦: 15, 调侃: 15, 不出声: 15 },
    /** (app) the window she stood on went away */
    "drag.window_gone": { 惊讶: 50, 不悦: 40, 不出声: 10 },
    "drag.spin": { 惊讶: 40, 不悦: 40, 轻笑: 20 },
    hide: { 平静: 60, 思考: 20, 调侃: 10, 哀伤: 10 },
    show: { 平静: 40, 微笑: 25, 调侃: 15, 哀伤: 10, 惊讶: 10 },
    outfit: { 思考: 30, 微笑: 25, 害羞: 20, 调侃: 15, 惊讶: 10 },
    greet: { 平静: 45, 微笑: 30, 调侃: 15, 不出声: 10 },
    focus_start: { 平静: 70, 微笑: 30 },
    focus_end: { 微笑: 50, 平静: 50 },
    /** (app) you ended focus time that counted up: done, not given up */
    focus_done_open: { 微笑: 50, 平静: 50 },
    focus_stop: { 平静: 50, 思考: 30, 不悦: 20 },
    break_end: { 平静: 60, 调侃: 20, 不悦: 20 },
    arrive: { 平静: 50, 微笑: 40, 惊讶: 10 },
    leave: { 平静: 60, 哀伤: 25, 微笑: 15 },
    /** (app) carried in through her door from the desktop */
    carried: { 平静: 30, 调侃: 25, 惊讶: 20, 微笑: 15, 不悦: 10 },
    /** (app) she can't walk there */
    unreachable: { 平静: 100 },
    /** (app) in the shower, through the door */
    "arrive.shower": { 平静: 70, 不悦: 30 },
    back: { 平静: 45, 微笑: 30, 调侃: 15, 不出声: 10 },
    sit: { 平静: 50, 不悦: 20, 思考: 20, 调侃: 10 },
    "bedtime.soon": { 平静: 70, 思考: 30 },
    "bedtime.now": { 平静: 50, 不悦: 30, 调侃: 20 },
    "bedtime.late": { 不悦: 70, 平静: 15, 哀伤: 15 },
    snooze: { 不悦: 40, 平静: 40, 哀伤: 20 },
    tonight_off: { 不悦: 40, 平静: 40, 哀伤: 20 },
    /** (more 哀伤 late at night) */
    mumble: { 思考: 40, 平静: 30, 哀伤: 15, 轻笑: 10, 害羞: 5 },
    music: { 平静: 40, 微笑: 30, 思考: 20, 调侃: 10 },
    game: { 调侃: 40, 轻笑: 20, 思考: 20, 平静: 20 },
    bed_poke: { 平静: 40, 不悦: 30, 轻笑: 15, 微笑: 15 },
    woken: { 平静: 70, 不悦: 15, 微笑: 15 },
    sight: { 平静: 70, 微笑: 30 },
    sunset: { 平静: 50, 微笑: 35, 害羞: 15 },
    /** (app) off to another room by herself */
    going: { 平静: 60, 微笑: 25, 思考: 15 },
    /** (app) you invited her somewhere: yes … */
    invite_yes: { 平静: 40, 微笑: 40, 调侃: 20 },
    /** (app) … no */
    invite_no: { 平静: 45, 不悦: 25, 思考: 20, 调侃: 10 },
    /**
     * (app) sitting on a window's edge. No share of saying nothing here: whether she says anything at all is decided
     * before a line is asked for (shared/perchTalk.ts)
     */
    "perch.sit": { 平静: 45, 微笑: 30, 思考: 10, 调侃: 15 },
    "perch.shift": { 平静: 50, 微笑: 20, 思考: 15, 调侃: 15 },
    "perch.fling": { 惊讶: 45, 不悦: 40, 调侃: 15 },
    "perch.ride": { 平静: 35, 微笑: 35, 惊讶: 10, 调侃: 20 },
    "perch.back": { 平静: 45, 微笑: 20, 不悦: 20, 调侃: 15 },
    /**
     * (app) on her wand, her own seat, she is warmer than on a window, and once you are close (亲近) flirts a little
     * (暧昧: its lines are for then; before, its share goes to the others). She calls it up with a beat of her baton …
     */
    "perch.call": { 平静: 35, 微笑: 35, 调侃: 15, 暧昧: 15 },
    /** … sits down on it, sits another way, is carried or flung on it (rowFor: these rows instead of the window's) … */
    "perch.wand.sit": { 平静: 35, 微笑: 35, 调侃: 15, 暧昧: 15 },
    "perch.wand.shift": { 平静: 40, 微笑: 30, 调侃: 15, 暧昧: 15 },
    "perch.wand.ride": { 平静: 30, 微笑: 40, 调侃: 15, 暧昧: 15 },
    "perch.wand.fling": { 惊讶: 40, 不悦: 35, 调侃: 15, 暧昧: 10 },
    /** … she is happy, and sits her happy way (only while she is) … */
    "perch.charm": { 微笑: 40, 害羞: 15, 轻笑: 15, 调侃: 10, 暧昧: 20 },
    /** … she has sat long enough and sends it away herself … */
    "perch.close": { 平静: 40, 微笑: 35, 调侃: 10, 暧昧: 15 },
    /** … you had her come down */
    "perch.down": { 平静: 35, 不悦: 20, 微笑: 20, 调侃: 10, 暧昧: 15 }
};

/** 部位微调: a pat on the head and holding hands are more often shy or smiling; a poke on the cheek more often not welcome */
const ZONE_TILT: Partial<Record<TouchZone, Partial<Record<Choice, number>>>> = {
    head: { 害羞: 1.6, 微笑: 1.4 },
    hand: { 害羞: 1.6, 微笑: 1.4 },
    face: { 不悦: 1.8 },
    held: { 思考: 1.8, 不悦: 1.5 }
};

const TOUCH_KINDS = new Set(["poke", "press", "stare"]);
/** Categories that are a touch on her (her mood rows apply to them on their own) */
const TOUCH_CATS = new Set(["poke", "press", "stare", "hold", "poke_repeat", "sensitive", "sensitive_again", "sensitive_third"]);
const WARM_FEELS: Choice[] = ["微笑", "调侃", "轻笑"];
const CLOSE_FEELS: Choice[] = ["调侃", "暧昧", "微笑", "轻笑", "害羞"];

// ---------- poking again and again, and the places not to touch ----------

/** Pokes this close together are one run */
export const REPEAT_GAP_MS = 10_000;
/** A second touch where she said not to within this long counts as again */
export const SENSITIVE_WINDOW_MS = 3 * 60_000;
/** How long she keeps her back turned */
export const TURN_AWAY_REPEAT_MS: [number, number] = [30_000, 45_000];
export const TURN_AWAY_SENSITIVE_MS: [number, number] = [60_000, 120_000];

/** What a touch amounts to, once the ones just before it are counted */
export interface TouchStep {
    cat: "poke" | "poke_repeat" | "sensitive" | "sensitive_again" | "sensitive_third";
    /** poke_repeat: 2 (the 2nd to 4th), 5 (5th to 7th), 8 */
    level?: 2 | 5 | 8;
    /** Say something (in a run she only speaks on the 2nd, 3rd, 5th and 8th poke; in between just a face) */
    speak: boolean;
    /** She turns away for this long */
    turnAwayMs?: number;
}

/** Counts pokes in a run and touches where she said not to, and keeps her back turned when it comes to that */
export class TouchTracker {
    private streak = 0;
    private lastPoke = -Infinity;
    private sensitive = 0;
    private lastSensitive = -Infinity;
    private awayUntil = -Infinity;

    /** `mild`: her temper is 温和: a long run of pokes doesn't make her turn away (the places not to touch still do) */
    touch(zone: TouchZone, now: number, rand: () => number = Math.random, mild = false): TouchStep | "ignored" {
        if (now < this.awayUntil) return "ignored";
        const between = (r: [number, number]): number => Math.round(r[0] + (r[1] - r[0]) * rand());
        if (zone === "sensitive") {
            if (now - this.lastSensitive > SENSITIVE_WINDOW_MS) this.sensitive = 0;
            this.lastSensitive = now;
            this.sensitive++;
            if (this.sensitive === 1) return { cat: "sensitive", speak: true };
            if (this.sensitive === 2) return { cat: "sensitive_again", speak: true };
            const ms = between(TURN_AWAY_SENSITIVE_MS);
            this.awayUntil = now + ms;
            this.streak = 0;
            return { cat: "sensitive_third", speak: true, turnAwayMs: ms };
        }
        this.streak = now - this.lastPoke <= REPEAT_GAP_MS ? this.streak + 1 : 1;
        this.lastPoke = now;
        const n = this.streak;
        if (n === 1) return { cat: "poke", speak: true };
        if (n < 5) return { cat: "poke_repeat", level: 2, speak: n <= 3 };
        if (n < 8) return { cat: "poke_repeat", level: 5, speak: n === 5 };
        this.streak = 0;
        if (mild) return { cat: "poke_repeat", level: 5, speak: true };
        const ms = between(TURN_AWAY_REPEAT_MS);
        this.awayUntil = now + ms;
        return { cat: "poke_repeat", level: 8, speak: true, turnAwayMs: ms };
    }

    /** She has her back turned until then (epoch ms), or null */
    turnedAwayUntil(now: number): number | null {
        return now < this.awayUntil ? this.awayUntil : null;
    }

    /** Within the last few minutes she said not to touch there: no teasing for now */
    warned(now: number): boolean {
        return this.sensitive >= 2 && now - this.lastSensitive <= SENSITIVE_WINDOW_MS;
    }
}

// ---------- choosing ----------

export interface MoodNow {
    tone: "cold" | "low" | "warm" | "calm";
    strength: number;
}

export interface PickContext {
    place: PresetPlace;
    stage: RelStage;
    mood: MoodNow | null;
    /** 「她的脾气」 吐槽: gradual = teasing opens up as you get closer; open = from the start */
    teasing: "gradual" | "open";
    busy: boolean;
}

/** What to choose a line for: the situation after counting (a poke may have become the 5th in a run) */
export interface Need {
    cat: string;
    zone: string;
    level?: number;
    item?: HeldItem;
    press?: boolean;
    /** Busy pokes: what she is doing */
    activity?: string;
    /** Pointing things out: it is dark */
    dark?: boolean;
    /** Sitting on a window: all of her is on top of it (no line only for its edge) */
    top?: boolean;
    /** On her own platform, not another app's window (no line about a window) */
    own?: boolean;
    /** At the bottom of the screen (no line about a window, or about being up on one) */
    ground?: boolean;
    /** On her wand (its own lines where it has them; none of them anywhere else) */
    wand?: boolean;
    /** Poking, holding, staring: her mood rows apply in full */
    touch: boolean;
    /** No line for this zone: the lines of this one instead */
    fallback?: string;
}

/** The zone whose lines stand in for one with none (her terrace at sunset: the terrace's own; a sunset: a plain word) */
export function zoneFallback(cat: string, zone: string): string | undefined {
    if ((cat === "arrive" || cat === "leave") && zone.startsWith("deck_")) return "deck";
    if (cat === "sunset" && zone !== "plain") return "plain";
    return undefined;
}

const stageRank = (s: RelStage): number => REL_STAGES.indexOf(s);

/**
 * The table's row for a need, with her mood and how close you are applied; also which mood's lines to use. `all`:
 * the lines there are; angry or down, a situation with lines of its own for that mood (a greeting) takes the mood's row
 */
export function rowFor(
    need: Need,
    ctx: PickContext,
    table: Record<string, Weights> = FEEL_TABLE,
    warned = false,
    all: readonly PresetLine[] = []
): { key: string; weights: Weights; lines: PresetLine["mood"] } {
    const strong = ctx.mood && ctx.mood.strength >= 2 ? ctx.mood.tone : null;
    const stage = ctx.stage === "很亲近" ? "亲近" : ctx.stage;
    const moodWord = strong === "cold" ? "生气" : strong === "low" ? "低落" : null;
    let key: string;
    let lines: PresetLine["mood"] = "any";
    if (!TOUCH_CATS.has(need.cat) && moodWord && all.some((l) => l.cat === need.cat && l.mood === moodWord)) {
        key = `mood.${moodWord}`;
        lines = moodWord;
    } else if (need.cat === "poke" || need.cat === "press" || need.cat === "stare") {
        if (strong === "cold") (key = "mood.生气"), (lines = "生气");
        else if (strong === "low") (key = "mood.低落"), (lines = "低落");
        else if (ctx.busy && need.cat === "poke") (key = "mood.忙"), (lines = "忙");
        else key = need.cat === "poke" ? `poke.${stage}` : "hold";
    } else if (need.cat === "sensitive") {
        key = strong === "cold" || strong === "low" ? "sensitive.mood" : warned ? "sensitive_again" : `sensitive.${stage}`;
    } else if (need.cat === "poke_repeat") {
        key = `poke_repeat.${need.level ?? 2}`;
    } else if (need.cat === "drag") {
        key = `drag.${need.zone}`;
    } else if (need.cat === "bedtime") {
        key = `bedtime.${need.zone}`;
    } else if (need.cat === "arrive" && need.zone === "shower") {
        key = "arrive.shower";
    } else if (need.cat === "perch") {
        // on her wand, its own row where it has one
        const wandKey = `perch.wand.${need.zone}`;
        key = need.wand && (table[wandKey] ?? FEEL_TABLE[wandKey]) ? wandKey : `perch.${need.zone}`;
    } else key = need.cat;
    const base = table[key] ?? FEEL_TABLE[key] ?? { 平静: 1 };
    const w: Weights = { ...base };
    const scale = (c: Choice, k: number): void => {
        if (w[c] !== undefined) w[c] = w[c]! * k;
    };
    // the mood rows already are what she feels; the ordinary rows lean with a lighter mood, or a non-touch situation
    if (!key.startsWith("mood.") && key !== "sensitive.mood") {
        const tone = ctx.mood && ctx.mood.strength >= 1 ? ctx.mood.tone : null;
        if (tone === "warm") for (const c of WARM_FEELS) scale(c, 1.5);
        if (tone === "cold") {
            // put out, she never teases or flirts (and angry, she isn't sweet either)
            for (const c of strong ? CLOSE_FEELS : (["调侃", "暧昧"] as Choice[])) w[c] = 0;
            scale("不悦", strong ? 2 : 1.5);
        }
        if (tone === "low") {
            for (const c of ["调侃", "暧昧"] as Choice[]) w[c] = 0;
            scale("哀伤", 2);
            scale("微笑", 0.5);
        }
    }
    if (need.cat === "poke") {
        const tilt = ZONE_TILT[need.zone as TouchZone];
        if (tilt) for (const [c, k] of Object.entries(tilt) as [Choice, number][]) scale(c, k);
    }
    // late at night her mumbling is more often a little sad
    if (need.cat === "mumble" && need.zone === "night") scale("哀伤", 2);
    // teasing from the start: strangers may get a teasing word too
    if (ctx.teasing === "open" && stage === "初识" && (key === "poke.初识" || key === "drag.lift" || key === "hide" || key === "show") && !(ctx.mood?.tone === "cold" || ctx.mood?.tone === "low")) {
        w["调侃"] = Math.max(w["调侃"] ?? 0, 10);
    }
    return { key, weights: w, lines };
}

/** Whether she says a line at this stage ("初识" lines only while strangers; later ones from their stage on) */
export function stageAllows(line: PresetLine, stage: RelStage, teasing: "gradual" | "open"): boolean {
    if (line.stage === "any") return true;
    if (line.stage === "初识") return stage === "初识";
    // teasing from the start: the teasing lines are there from the start
    if (teasing === "open" && line.feel === "调侃") return true;
    return stageRank(stage) >= stageRank(line.stage);
}

/**
 * Lines that fit the need (any feeling); the place's and the zone's own lines are weighted up. Everything else is
 * the zone's own lines or ones written for any zone (no morning greeting at midnight, no bedroom lines in the study)
 */
export function candidates(all: readonly PresetLine[], need: Need, ctx: PickContext, moodLines: PresetLine["mood"]): { line: PresetLine; weight: number }[] {
    const out: { line: PresetLine; weight: number }[] = [];
    const pokeLike = need.cat === "poke" || need.cat === "sensitive" || need.cat === "sensitive_again" || need.cat === "sensitive_third" || need.cat === "poke_repeat" || need.cat === "hold";
    // busy with something she has lines for: those, not the general 「我在忙」 ones
    const ownActivity = moodLines === "忙" && !!need.activity && all.some((l) => l.cat === "poke" && l.mood === "忙" && l.activity === need.activity && (l.place === ctx.place || l.place === "pet"));
    // after dark, what she points out has lines of its own
    const ownDark = need.cat === "sight" && !!need.dark && all.some((l) => l.cat === "sight" && l.zone === need.zone && l.dark && l.place === ctx.place);
    // on her wand, what happens there has lines of its own (said nowhere else)
    const ownWand = need.cat === "perch" && !!need.wand && all.some((l) => l.cat === "perch" && l.zone === need.zone && l.wand && l.place === ctx.place);
    for (const line of all) {
        // the touch lines are her own wherever she is; the rest belong to where they were written for
        if (line.place !== ctx.place && !(pokeLike && line.place === "pet")) continue;
        if (!stageAllows(line, ctx.stage, ctx.teasing)) continue;
        let weight = 1;
        if (line.place !== "pet" && line.place === ctx.place) weight *= 3;
        switch (need.cat) {
            case "poke":
                if (line.cat !== "poke") continue;
                if (need.zone === "held") {
                    if (line.zone !== "held" || (line.item && line.item !== need.item)) continue;
                    if (line.item) weight *= 3;
                } else if (line.zone === need.zone && need.zone !== "any") weight *= 3;
                else if (line.zone !== "any") continue;
                if (line.activity ? line.activity !== need.activity : ownActivity) continue;
                break;
            case "poke_repeat":
                if (line.cat !== "poke_repeat" || (line.level ?? 2) !== (need.level ?? 2)) continue;
                break;
            case "hold":
                if (line.cat !== "hold" || !!line.press !== !!need.press) continue;
                break;
            case "drag":
                if (line.cat !== "drag") continue;
                if (line.zone === need.zone) weight *= need.zone === "on_window" ? 3 : 1;
                else if (!(need.zone === "on_window" && line.zone === "drop")) continue;
                // put on her own platform, or it went away under her: nothing said of a window
                if (line.window && need.own) continue;
                break;
            case "show":
                if (line.cat !== "show") continue;
                if (line.zone === need.zone) weight *= 2;
                else if (line.zone !== "any") continue;
                break;
            default:
                if (line.cat !== need.cat) continue;
                if (line.zone === need.zone && need.zone !== "any") weight *= 3;
                else if (line.zone !== "any") continue;
                if (line.dark ? !need.dark : ownDark) continue;
                if (line.wand ? !need.wand : ownWand) continue;
                // on top of a window, not on its edge: nothing said of the edge, no holding on to it
                if (line.edge && need.top) continue;
                // on her own platform: nothing said of a window
                if (line.window && need.own) continue;
                // at the bottom of the screen: nothing said of a window, nor of looking down from up there
                if ((line.window || line.up) && need.ground) continue;
        }
        // the mood rows have their own lines; the ordinary rows only the ordinary ones
        if (moodLines === "any" ? line.mood !== "any" : line.mood !== moodLines) continue;
        out.push({ line, weight });
    }
    // a mood with no lines of its own for this (dragged while angry): the ordinary lines, with the mood's leaning
    if (!out.length && moodLines !== "any") return candidates(all, need, ctx, "any");
    return out;
}

/**
 * The batches as the app uses them. The first batch's coming-in and going-out lines for her rooms were written for the
 * study (「灯给你留着呢」): since the second batch has lines for each kind of room, they are the study's own
 */
export function shippedLines(batches: readonly (readonly PresetLine[])[]): PresetLine[] {
    return batches.flat().map((l) => (l.place === "study" && l.zone === "any" && (l.cat === "arrive" || l.cat === "leave") ? { ...l, zone: "study" } : l));
}

/** How often each line has been said, and the last 20 said (by their audio, so a shared clip counts once) */
export interface PlayMemory {
    plays: Record<string, number>;
    recent: string[];
}
export const RECENT = 20;

/**
 * Picks a feeling by the row's shares (feelings with no line here drop out; the share of saying nothing stays as it
 * is), then a line with it: not one of the last 20, the least said in this round first.
 */
export function pick(
    all: readonly PresetLine[],
    need: Need,
    ctx: PickContext,
    memory: PlayMemory,
    rand: () => number = Math.random,
    table: Record<string, Weights> = FEEL_TABLE,
    warned = false
): { line: PresetLine; row: string } | { silent: Emotion; row: string } | null {
    const row = rowFor(need, ctx, table, warned, all);
    const pool = candidates(all, need, ctx, row.lines);
    if (!pool.length && need.fallback) {
        const { fallback, ...rest } = need;
        return pick(all, { ...rest, zone: fallback }, ctx, memory, rand, table, warned);
    }
    const byFeel = new Map<Choice, { line: PresetLine; weight: number }[]>();
    for (const c of pool) {
        const list = byFeel.get(c.line.feel) ?? [];
        list.push(c);
        byFeel.set(c.line.feel, list);
    }
    const total = Object.values(row.weights).reduce((a, b) => a + (b ?? 0), 0);
    const silentShare = total > 0 ? (row.weights[SILENT] ?? 0) / total : 0;
    let feels = (Object.entries(row.weights) as [Choice, number][]).filter(([c, w]) => c !== SILENT && w > 0 && byFeel.has(c));
    // a feeling whose every line was said lately sits this one out, so the last 20 never come round again
    const recent = new Set(memory.recent);
    const unsaid = feels.filter(([c]) => byFeel.get(c)!.some((x) => !recent.has(x.line.audio)));
    if (unsaid.length) feels = unsaid;
    const face = (): Emotion => {
        // a face for saying nothing: the row's strongest feeling, as a face
        const top = (Object.entries(row.weights) as [Choice, number][]).filter(([c, w]) => c !== SILENT && w > 0).sort((a, b) => b[1] - a[1])[0]?.[0];
        return faceOf(top ?? "平静");
    };
    if (!feels.length) {
        // none of the row's feelings has a line here: say nothing if the row allows it, else whatever fits
        if (silentShare > 0) return { silent: face(), row: row.key };
        return pool.length ? { line: chooseLine(pool, memory, rand), row: row.key } : null;
    }
    if (rand() < silentShare) return { silent: face(), row: row.key };
    const sum = feels.reduce((a, [, w]) => a + w, 0);
    let r = rand() * sum;
    let feel = feels[feels.length - 1]![0];
    for (const [c, w] of feels) {
        if ((r -= w) < 0) {
            feel = c;
            break;
        }
    }
    return { line: chooseLine(byFeel.get(feel)!, memory, rand), row: row.key };
}

/** Not one of the last 20 said (unless every one is), then the least said, then by weight */
export function chooseLine(list: readonly { line: PresetLine; weight: number }[], memory: PlayMemory, rand: () => number = Math.random): PresetLine {
    const recent = new Map(memory.recent.map((a, i) => [a, i]));
    let fresh = list.filter((c) => !recent.has(c.line.audio));
    if (!fresh.length) {
        // all said lately: the one said longest ago
        const oldest = Math.min(...list.map((c) => recent.get(c.line.audio) ?? -1));
        fresh = list.filter((c) => (recent.get(c.line.audio) ?? -1) === oldest);
    }
    const least = Math.min(...fresh.map((c) => memory.plays[c.line.id] ?? 0));
    const round = fresh.filter((c) => (memory.plays[c.line.id] ?? 0) === least);
    const sum = round.reduce((a, c) => a + c.weight, 0);
    let r = rand() * sum;
    for (const c of round) if ((r -= c.weight) < 0) return c.line;
    return round[round.length - 1]!.line;
}

/** Remember that a line was said */
export function notePlayed(memory: PlayMemory, line: PresetLine): void {
    memory.plays[line.id] = (memory.plays[line.id] ?? 0) + 1;
    memory.recent = [...memory.recent.filter((a) => a !== line.audio), line.audio].slice(-RECENT);
}

/** Her face for a feeling (teasing is a smug little smile, a little flirting is shy) */
export function faceOf(c: Choice): Emotion {
    if (c === "调侃") return "得意";
    if (c === "暧昧") return "害羞";
    if (c === SILENT) return "平静";
    return c;
}

/** Feelings that come with the little smile and head tilt of being poked */
export const SMILING: Choice[] = ["微笑", "轻笑", "害羞", "调侃", "暧昧", "平静"];

/** The need for a happening that is not a touch on her (`hour`: her clock, for greetings and mumbling) */
export function needFor(what: Exclude<Happening, { kind: "poke" }>, hour: number = new Date().getHours()): Need {
    switch (what.kind) {
        case "press":
            return { cat: "hold", zone: "any", press: true, touch: true };
        case "stare":
            return { cat: "hold", zone: "any", press: false, touch: true };
        case "drag":
            return { cat: "drag", zone: what.zone, ...(what.own ? { own: true } : {}), touch: false };
        case "show":
            return { cat: "show", zone: showZone(what.awayMs), touch: false };
        case "focus":
            return { cat: what.event, zone: "any", touch: false };
        case "greet":
            return { cat: "greet", zone: dayZone(hour), touch: false };
        case "mumble":
            return { cat: "mumble", zone: dayZone(hour) === "late" ? "night" : dayZone(hour), touch: false };
        case "arrive":
        case "leave": {
            const zone = what.zone ?? "any";
            const fallback = zoneFallback(what.kind, zone);
            return { cat: what.kind, zone, touch: false, ...(fallback ? { fallback } : {}) };
        }
        case "carried":
            return { cat: "carried", zone: what.zone ?? "any", touch: false };
        case "sunset": {
            const fallback = zoneFallback("sunset", what.zone);
            return { cat: "sunset", zone: what.zone, touch: false, ...(fallback ? { fallback } : {}) };
        }
        case "going":
            return { cat: "going", zone: what.zone, touch: false, ...(what.to !== what.zone ? { fallback: what.to } : {}) };
        case "invite_yes":
        case "invite_no":
            return { cat: what.kind, zone: what.zone, touch: false };
        case "back":
            return { cat: "back", zone: backZone(what.awayMs), touch: false };
        case "bedtime":
            return { cat: "bedtime", zone: what.step === "last" ? "late" : what.step, touch: false };
        case "music":
            return { cat: "music", zone: what.event, touch: false };
        case "sight":
            return { cat: "sight", zone: what.name, dark: what.dark, touch: false };
        case "perch":
            return {
                cat: "perch",
                zone: what.zone,
                ...(what.top ? { top: true } : {}),
                ...(what.own ? { own: true } : {}),
                ...(what.ground ? { ground: true } : {}),
                ...(what.wand ? { wand: true } : {}),
                touch: false
            };
        default:
            return { cat: what.kind, zone: "any", touch: false };
    }
}

/** Morning 5–11, day 11–17, evening 17–22, night 22–2, the small hours 2–5 */
export function dayZone(hour: number): DayZone {
    if (hour >= 5 && hour < 11) return "morning";
    if (hour >= 11 && hour < 17) return "day";
    if (hour >= 17 && hour < 22) return "evening";
    if (hour >= 22 || hour < 2) return "night";
    return "late";
}

/** Away under 2 hours, under a day, or longer */
export function backZone(awayMs: number): BackZone {
    if (awayMs < 2 * 3600_000) return "short";
    if (awayMs < 24 * 3600_000) return "hours";
    return "long";
}

/** Away at least this long and she says something when you are back */
export const BACK_AFTER_MS = 20 * 60_000;

/** Hidden for a few minutes, a few hours, or a day and more */
export function showZone(awayMs: number): "minutes" | "hours" | "days" {
    if (awayMs < 60 * 60_000) return "minutes";
    if (awayMs < 18 * 3600_000) return "hours";
    return "days";
}

// ---------- touches today, in words ----------

/** What each kind of touch is called when she is told about it */
export const TOUCH_WORDS: Record<string, string> = {
    head: "摸你的头",
    face: "戳你的脸",
    headpiece: "碰你的头饰",
    shoulder: "拍你的肩",
    hand: "牵你的手",
    waist: "碰你的腰",
    leg: "碰你的腿",
    hem: "拽你的衣摆",
    held: "碰你手里的东西",
    sensitive: "碰你不该碰的地方",
    any: "戳你",
    press: "按住你不放",
    stare: "盯着你看",
    lift: "把你拎起来",
    shake: "拎着你甩",
    spin: "把你转得太快",
    outfit: "给你换衣服",
    hide: "把你藏起来",
    bed_poke: "在你躺着时戳你",
    carried: "把你拎回了家"
};

/** Short names for the day's tally (「今天：摸头 12 次、牵手 3 次」) */
const TALLY_WORDS: Record<string, string> = {
    head: "摸头",
    face: "戳脸",
    headpiece: "碰头饰",
    shoulder: "拍肩",
    hand: "牵手",
    waist: "碰腰",
    leg: "碰腿",
    hem: "拽衣摆",
    held: "碰你手里的东西",
    sensitive: "碰到不该碰的地方",
    any: "戳你",
    press: "按住你",
    stare: "盯着你看",
    lift: "把你拎起来",
    shake: "甩你",
    spin: "把你转晕",
    outfit: "给你换衣服",
    hide: "把你藏起来",
    bed_poke: "躺着时戳你",
    carried: "拎你回家"
};

/** 「摸头 12 次、牵手 3 次、碰到不该碰的地方 1 次」, the most first; "" when nothing happened */
export function tallyText(tally: Record<string, number>): string {
    return Object.entries(tally)
        .filter(([k, n]) => n > 0 && TALLY_WORDS[k])
        .sort((a, b) => b[1] - a[1])
        .map(([k, n]) => `${TALLY_WORDS[k]} ${n} 次`)
        .join("、");
}

// ---------- settings ----------

/** ask = asks once before making lines on its own; idle = when the Mac is plugged in and left alone; manual = only on 「开始」 */
export type PresetGenerate = "ask" | "idle" | "manual";
/** How often she says a word to herself on the desktop */
export type MumbleOften = "off" | "rare" | "some" | "often";
/** About this many minutes apart (while you are at the computer and not talking to her) */
export const MUMBLE_MINUTES: Record<Exclude<MumbleOften, "off">, number> = { rare: 120, some: 45, often: 20 };
const isMumbleOften = (v: unknown): v is MumbleOften => v === "off" || v === "rare" || v === "some" || v === "often";

export interface PresetSettings {
    /** She reacts with her pre-made lines; off: only a face and a small movement */
    enabled: boolean;
    generate: PresetGenerate;
    /** Now and then, after a pre-made line, she adds a word of her own (a live reply, a few cents) */
    followUps: boolean;
    /** At most this many of those a day (1–20) */
    followUpsPerDay: number;
    /** She says a word to herself now and then */
    mumble: MumbleOften;
}

export const DEFAULT_PRESETS: PresetSettings = { enabled: true, generate: "ask", followUps: true, followUpsPerDay: 3, mumble: "some" };

export function normalizePresets(raw: unknown): PresetSettings {
    const r = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
    return {
        enabled: r["enabled"] !== false,
        generate: r["generate"] === "idle" || r["generate"] === "manual" ? r["generate"] : "ask",
        followUps: r["followUps"] !== false,
        followUpsPerDay:
            typeof r["followUpsPerDay"] === "number" && Number.isFinite(r["followUpsPerDay"]) ? Math.min(20, Math.max(1, Math.round(r["followUpsPerDay"]))) : DEFAULT_PRESETS.followUpsPerDay,
        mumble: isMumbleOften(r["mumble"]) ? r["mumble"] : DEFAULT_PRESETS.mumble
    };
}

/** Situations the settings list by name, with the categories they cover */
export const PRESET_GROUPS: { label: string; cats: string[] }[] = [
    { label: "点她（按部位）", cats: ["poke"] },
    { label: "不该碰的地方", cats: ["sensitive", "sensitive_again", "sensitive_third"] },
    { label: "连着点", cats: ["poke_repeat"] },
    { label: "按住、盯着", cats: ["hold"] },
    { label: "拖、甩、放下", cats: ["drag"] },
    { label: "坐在窗口和法杖上", cats: ["perch"] },
    { label: "藏起和叫回", cats: ["hide", "show"] },
    { label: "换衣服", cats: ["outfit"] },
    { label: "见面和你回来", cats: ["greet", "back"] },
    { label: "她的家和房间", cats: ["arrive", "carried", "leave", "unreachable", "bed_poke", "woken", "sight", "sunset", "going", "invite_yes", "invite_no"] },
    { label: "书房里一起专注", cats: ["focus_start", "focus_end", "focus_stop", "focus_done_open", "break_end"] },
    { label: "提醒和催睡", cats: ["sit", "bedtime", "snooze", "tonight_off"] },
    { label: "自己嘀咕", cats: ["mumble"] },
    { label: "放歌和游戏", cats: ["music", "game"] }
];

/**
 * What she is doing in one of her rooms that makes a poke an interruption, and how often it does (writing, reading,
 * brushing her teeth: always; having tea or gazing at the sea: half the time, else an ordinary poke)
 */
export const BUSY_ACTIVITIES: Record<string, number> = {
    write: 1,
    read: 1,
    comb: 1,
    brush: 1,
    wash: 1,
    tea: 0.5,
    tap: 0.5,
    hair: 0.5,
    flowers: 0.5,
    gaze: 0.5,
    stars: 0.5,
    lean: 0.5
};

/** The game that is her own world (Wuthering Waves), by the app's name or bundle id */
export function isHerGame(app: { name?: string | null; bundleId?: string | null }): boolean {
    const name = (app.name ?? "").toLowerCase();
    const id = (app.bundleId ?? "").toLowerCase();
    return /wuthering|鸣潮|鳴潮|명조/.test(name) || /wuthering|kurogame|kurogames/.test(id);
}

/** The library as the settings window shows it */
export interface PresetStatus {
    settings: PresetSettings;
    /** Lines written */
    lines: number;
    /** Distinct recordings they need, how many are on disk and fine, and their size */
    clips: number;
    ready: number;
    /** You said these came out wrong (「刚才那句没念好」): not said until made again */
    failed: number;
    bytes: number;
    groups: { label: string; lines: number; ready: number }[];
    /** How close she thinks you are (null: she hasn't said yet) */
    stage: RelStage | null;
    making: {
        /** running = making one now; waiting = would, once the Mac is plugged in and left alone; off = not now */
        state: "running" | "waiting" | "off";
        /** Why it waits or doesn't run, in words */
        why: string;
        /** Recordings still to make in this go, and done in it */
        left: number;
        done: number;
        current: string | null;
    };
    folder: string;
    /** The language she speaks now: the counts and the folder are for its lines */
    language: "zh" | "en";
}

// ---------- lips and the bubble for a recording ----------

const VISEMES: Record<string, Viseme> = { a: "a", i: "i", u: "u", e: "e", o: "o", n: "n" };

/** An English line (no Chinese characters, some Latin letters): her lips move once per word */
export function isEnglishText(text: string): boolean {
    return !/[\u3400-\u9fff\uf900-\ufaff]/.test(text) && /[A-Za-z]/.test(text);
}

/** About how many syllables a written English word has (its groups of vowel letters), at least one */
function syllables(word: string): number {
    const w = word.toLowerCase().replace(/[^a-z]/g, "").replace(/(?:[^laeiouy]es|ed|[^laeiouy]e)$/, "").replace(/^y/, "");
    return Math.max(1, w.match(/[aeiouy]{1,2}/g)?.length ?? 1);
}

/**
 * Timing for each character of a recorded line, from the recording itself: the characters are spread evenly over
 * the parts of it that have sound (pauses at commas and 「……」 stay closed), each with the mouth shape it was written
 * with. An English line is timed by word instead, a word's share going by its syllables. Good enough for a short
 * line, and it needs no voice model running.
 */
export function presetUnits(text: string, mouth: string, samples: Float32Array, sampleRate: number): SpokenUnit[] {
    const chars = Array.from(text);
    const codes = Array.from(mouth);
    const sayable = (i: number): boolean => (codes.length === chars.length ? codes[i] !== "-" : /[\p{L}\p{N}]/u.test(chars[i]!));
    // what is said, in order: one character each (Chinese), or one word each (English: runs of sayable characters)
    const pieces: { from: number; to: number; weight: number }[] = [];
    const english = isEnglishText(text);
    chars.forEach((_c, i) => {
        if (!sayable(i)) return;
        const last = pieces[pieces.length - 1];
        if (english && last && last.to === i) last.to = i + 1;
        else pieces.push({ from: i, to: i + 1, weight: 1 });
    });
    if (english) for (const p of pieces) p.weight = syllables(chars.slice(p.from, p.to).join(""));
    const frame = Math.max(1, Math.round(sampleRate * 0.02));
    const n = Math.floor(samples.length / frame);
    const rms = new Float32Array(n);
    let peak = 0;
    for (let f = 0; f < n; f++) {
        let s = 0;
        for (let k = f * frame; k < (f + 1) * frame; k++) s += samples[k]! * samples[k]!;
        rms[f] = Math.sqrt(s / frame);
        peak = Math.max(peak, rms[f]!);
    }
    const seconds = samples.length / sampleRate;
    // the parts with sound: louder than a tenth of the peak, gaps under 0.12 s bridged
    const threshold = Math.max(0.008, peak * 0.1);
    let spans: [number, number][] = [];
    for (let f = 0; f < n; f++) {
        if (rms[f]! < threshold) continue;
        const last = spans[spans.length - 1];
        if (last && f - last[1] <= 6) last[1] = f + 1;
        else spans.push([f, f + 1]);
    }
    spans = spans.filter((s) => s[1] - s[0] >= 3);
    const toSec = (f: number): number => f * frame / sampleRate;
    let voiced = spans.map(([a, b]) => [toSec(a), toSec(b)] as [number, number]);
    if (!voiced.length) voiced = [[0, seconds]];
    const total = voiced.reduce((a, [s, e]) => a + (e - s), 0);
    // stream time at a point `x` (0..total) along the sounding parts
    const at = (x: number): number => {
        for (const [s, e] of voiced) {
            if (x < e - s - 1e-9) return s + x;
            x -= e - s;
        }
        return voiced[voiced.length - 1]![1];
    };
    // string offsets (a character can be two UTF-16 units)
    const offsets: number[] = [];
    let o = 0;
    for (const c of chars) {
        offsets.push(o);
        o += c.length;
    }
    offsets.push(o);
    const units: SpokenUnit[] = [];
    const weights = pieces.reduce((a, p) => a + p.weight, 0);
    const step = weights ? total / weights : 0;
    let done = 0;
    pieces.forEach((p, k) => {
        const code = codes.length === chars.length ? codes[p.from]! : "a";
        const start = at(done * step);
        done += p.weight;
        let end = at(done * step);
        // a character (or word) never spans a pause: it ends where its sounding part ends
        for (const [s, e] of voiced) if (start >= s && start < e) end = Math.min(end, e);
        units.push({
            seq: k,
            index: offsets[p.from]!,
            endIndex: offsets[p.to]!,
            text: chars.slice(p.from, p.to).join(""),
            start,
            end: Math.max(end, start + 0.01),
            viseme: VISEMES[code.toLowerCase()] ?? null,
            closeFirst: code !== code.toLowerCase()
        });
    });
    return units;
}
