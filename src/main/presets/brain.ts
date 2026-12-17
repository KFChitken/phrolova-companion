// Her pre-made lines, the part that decides: which line for what just happened (the rules are in
// shared/presets.ts), what she has said lately so nothing comes round too soon, how often and where you touched her
// today, and which recordings exist and came out right. No Electron here, so the tests can drive it.
//
// Files, all under userData/voice/presets (never in the repository: the voice model's licence forbids sharing it):
//   <audio>.flac        one recording per distinct (emotion, text), 32 kHz mono, lossless
//                       (the English lines' recordings are in voice/presets-en, made with her English voice)
//   manifest-*.json     what a batch made on the Mac said about each recording (ok, score, what was heard; in either folder)
//   made.json           what this app made since, and the ones you said came out wrong (both languages)
//   plays.json          lines said lately and how often, touches per day, follow-ups today
//   feelings.json       optional: shares for rows of the table, to tune without a new version
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import {
    DEFAULT_PRESETS,
    FEEL_TABLE,
    type Happening,
    isRelStage,
    type MoodNow,
    needFor,
    notePlayed,
    pick,
    type PickContext,
    isWandZone,
    type PerchZone,
    type PlayMemory,
    PRESET_GROUPS,
    type PresetLine,
    type PresetSettings,
    type PresetStatus,
    type Reaction,
    type ReactRequest,
    type WindowZone,
    type RelStage,
    RECENT,
    SILENT,
    SMILING,
    faceOf,
    rowFor,
    tallyText,
    TOUCH_WORDS,
    TouchTracker,
    type Weights
} from "../../shared/presets";
import type { ProactiveCue } from "../chat/prompt";
import type { Doing } from "../../shared/doings";

export const STEM = /^[0-9a-f]{12}$/;
/** Follow-ups (a live word after a pre-made line) a day at most, unless the settings say otherwise */
export const FOLLOW_UPS_PER_DAY = DEFAULT_PRESETS.followUpsPerDay;
/** A touch after this long without one may get a word of her own */
const LONG_AGO_MS = 3 * 3600_000;
/** Rounds this app makes of a recording that keeps coming out wrong, before leaving it to live speech */
export const MAX_ROUNDS = 2;
const KEEP_DAYS = 30;
/** Touches told to her in the next message at most */
const RECENT_TOUCHES = 6;

/** What is known about one recording */
export interface ClipRecord {
    ok: boolean;
    /** Takes it needed (the batch's and this app's) */
    attempts?: number;
    /** Times this app made it */
    rounds?: number;
    score?: number;
    heard?: string;
    seconds?: number;
    /** You said it came out wrong (right-click 「刚才那句没念好」) */
    bad?: boolean;
    at?: string;
}

interface Saved extends PlayMemory {
    /** Touches by day (her day, from 4 AM) and kind */
    days: Record<string, Record<string, number>>;
    followUps?: { day: string; count: number };
    lastTouchAt?: number;
}

/** A touch she can be told about in the next message */
interface Touched {
    at: number;
    what: string;
    said: string | null;
}

export interface BrainDeps {
    dir: string;
    /** Where the English lines' recordings are (voice/presets-en); without it they have none */
    dirEn?: string;
    lines: PresetLine[];
    settings: () => PresetSettings;
    mood: () => MoodNow | null;
    /** How close she thinks you are (null: she hasn't said; strangers then) */
    stage: () => RelStage | null;
    teasing: () => "gradual" | "open";
    /** 「她的脾气」 温和: a long run of pokes doesn't make her turn away */
    mild: () => boolean;
    /** Her voice is on (off: the bubble only) */
    voiceOn: () => boolean;
    /** The language she speaks (「她说的语言」): only lines in it are said, made and counted */
    language?: () => string;
    /** A meeting app is in front: text only */
    meeting: () => boolean;
    /** Her day for a moment (4 AM to 4 AM, as her diary) */
    dayOf: (t: number) => string;
    /** Touched where she said not to, the third time: she is put out */
    onOffended: () => void;
    logEvent: (text: string) => void;
    now?: () => number;
    rand?: () => number;
}

export class PresetBrain {
    private readonly now: () => number;
    private readonly rand: () => number;
    private readonly byId = new Map<string, PresetLine>();
    private readonly tracker = new TouchTracker();
    private saved: Saved = { plays: {}, recent: [], days: {} };
    private records: Record<string, ClipRecord> = {};
    private made: Record<string, ClipRecord> = {};
    /** Recordings on disk: stem → size, and the folder each is in */
    private files = new Map<string, number>();
    private where = new Map<string, string>();
    private table: Record<string, Weights> = FEEL_TABLE;
    private recentTouches: Touched[] = [];
    /** Lines the app had her say on her own (not touches), told to the chat once */
    private recentSaid: { at: number; text: string; why: string }[] = [];
    private saveTimer: ReturnType<typeof setTimeout> | null = null;
    /** The last line she said, for 「刚才那句没念好」 */
    private last: { id: string; at: number } | null = null;
    /** Lines waiting for their end to maybe get a follow-up: id → what happened */
    private followable = new Map<string, string>();

    constructor(private readonly deps: BrainDeps) {
        this.now = deps.now ?? Date.now;
        this.rand = deps.rand ?? Math.random;
        for (const l of deps.lines) this.byId.set(l.id, l);
        this.load();
    }

    get dir(): string {
        return this.deps.dir;
    }

    /** The language she speaks now */
    lang(): "zh" | "en" {
        return this.deps.language?.() === "en" ? "en" : "zh";
    }

    /** Where the recordings of the lines in a language go */
    dirFor(lang: "zh" | "en"): string {
        return lang === "en" && this.deps.dirEn ? this.deps.dirEn : this.deps.dir;
    }

    /** The lines in the language she speaks now */
    private linesNow(): PresetLine[] {
        const lang = this.lang();
        return this.deps.lines.filter((l) => (l.lang ?? "zh") === lang);
    }

    // ---------- files ----------

    /** Reads what is on disk: recordings, what the batches said about them, what was said lately */
    load(): void {
        const dir = this.deps.dir;
        this.files.clear();
        this.where.clear();
        this.records = {};
        for (const folder of [dir, ...(this.deps.dirEn ? [this.deps.dirEn] : [])]) {
            try {
                for (const name of readdirSync(folder)) {
                    const m = name.match(/^([0-9a-f]{12})\.flac$/);
                    if (m) {
                        try {
                            this.files.set(m[1]!, statSync(join(folder, name)).size);
                            this.where.set(m[1]!, folder);
                        } catch {
                            // gone meanwhile
                        }
                    } else if (/^manifest-.*\.json$/.test(name)) {
                        Object.assign(this.records, readManifest(readJson(join(folder, name))));
                    }
                }
            } catch {
                // no folder yet: nothing made
            }
        }
        const made = readJson(join(dir, "made.json"));
        this.made = made && typeof made === "object" ? (made as Record<string, ClipRecord>) : {};
        const saved = readJson(join(dir, "plays.json")) as Partial<Saved> | null;
        if (saved && typeof saved === "object") {
            this.saved = {
                plays: saved.plays && typeof saved.plays === "object" ? saved.plays : {},
                recent: Array.isArray(saved.recent) ? saved.recent.filter((a) => typeof a === "string").slice(-RECENT) : [],
                days: saved.days && typeof saved.days === "object" ? saved.days : {},
                ...(saved.followUps ? { followUps: saved.followUps } : {}),
                ...(typeof saved.lastTouchAt === "number" ? { lastTouchAt: saved.lastTouchAt } : {})
            };
        }
        const feelings = readJson(join(dir, "feelings.json"));
        this.table = { ...FEEL_TABLE };
        if (feelings && typeof feelings === "object") {
            for (const [k, v] of Object.entries(feelings as Record<string, unknown>)) {
                if (!v || typeof v !== "object") continue;
                const w: Weights = {};
                for (const [c, n] of Object.entries(v as Record<string, unknown>)) if (typeof n === "number" && n >= 0) (w as Record<string, number>)[c] = n;
                this.table[k] = w;
            }
        }
    }

    /** What is known about a recording: this app's record over the batch's */
    record(stem: string): ClipRecord | null {
        return this.made[stem] ?? this.records[stem] ?? null;
    }

    /**
     * The recording is there and you haven't said it came out wrong. The automatic check's verdict (ok) is kept for
     * information only: on short lines it mostly misses homophones or hears 「……嗯」 as Japanese, and Breeze listened
     * to the first batch's misses and found them fine.
     */
    playable(stem: string): boolean {
        return this.files.has(stem) && !this.record(stem)?.bad;
    }

    audioPath(stem: string): string | null {
        return STEM.test(stem) && this.playable(stem) ? join(this.where.get(stem) ?? this.deps.dir, `${stem}.flac`) : null;
    }

    /** A recording was just made (or made again), in `folder` (the folder for the language she speaks now) */
    noteMade(stem: string, r: { ok: boolean; attempts: number; score?: number; heard?: string; seconds?: number }, size: number, folder = this.dirFor(this.lang())): void {
        const before = this.record(stem);
        this.made[stem] = {
            ok: r.ok,
            attempts: (before?.attempts ?? 0) + r.attempts,
            rounds: (this.made[stem]?.rounds ?? 0) + 1,
            ...(r.score !== undefined ? { score: r.score } : {}),
            ...(r.heard !== undefined ? { heard: r.heard } : {}),
            ...(r.seconds !== undefined ? { seconds: r.seconds } : {}),
            at: new Date(this.now()).toISOString()
        };
        this.files.set(stem, size);
        this.where.set(stem, folder);
        this.writeMade();
    }

    /** 「刚才那句没念好」: the last line's recording is not played again and is made again */
    markLastBad(): PresetLine | null {
        if (!this.last || this.now() - this.last.at > 5 * 60_000) return null;
        const line = this.byId.get(this.last.id);
        if (!line) return null;
        const r = this.record(line.audio);
        this.made[line.audio] = { ...(r ?? { ok: true }), ok: false, bad: true, rounds: 0, at: new Date(this.now()).toISOString() };
        this.writeMade();
        this.last = null;
        return line;
    }

    /** The last line she said, while 「刚才那句没念好」 still applies to it */
    lastLine(): PresetLine | null {
        if (!this.last || this.now() - this.last.at > 5 * 60_000) return null;
        const line = this.byId.get(this.last.id) ?? null;
        return line && this.files.has(line.audio) ? line : null;
    }

    /**
     * Recordings still to make, in order: missing ones first (in the order the lines were written), then ones you said
     * came out wrong and that haven't been made again here too often. Each once, with its text and voice. Only the
     * lines in the language she speaks now: her voice service speaks that one.
     */
    toMake(): { stem: string; text: string; emotion: string }[] {
        const seen = new Set<string>();
        const missing: { stem: string; text: string; emotion: string }[] = [];
        const wrong: { stem: string; text: string; emotion: string }[] = [];
        for (const l of this.linesNow()) {
            if (seen.has(l.audio)) continue;
            seen.add(l.audio);
            const item = { stem: l.audio, text: l.text, emotion: l.emotion };
            if (!this.files.has(l.audio)) missing.push(item);
            else if (!this.playable(l.audio) && (this.made[l.audio]?.rounds ?? 0) < MAX_ROUNDS) wrong.push(item);
        }
        return [...missing, ...wrong];
    }

    private writeMade(): void {
        writeAtomic(join(this.deps.dir, "made.json"), JSON.stringify(this.made, null, 1));
    }

    private scheduleSave(): void {
        if (this.saveTimer) return;
        this.saveTimer = setTimeout(() => this.flush(), 2000);
    }

    /** Writes what was said lately and the day's touches now */
    flush(): void {
        if (this.saveTimer) clearTimeout(this.saveTimer);
        this.saveTimer = null;
        const days = Object.keys(this.saved.days).sort();
        for (const d of days.slice(0, Math.max(0, days.length - KEEP_DAYS))) delete this.saved.days[d];
        writeAtomic(join(this.deps.dir, "plays.json"), JSON.stringify(this.saved));
    }

    // ---------- reacting ----------

    private context(busy: boolean): PickContext {
        return {
            place: "pet",
            stage: this.deps.stage() ?? "初识",
            mood: this.deps.mood(),
            teasing: this.deps.teasing(),
            busy
        };
    }

    /** What she does about something that just happened */
    react(req: ReactRequest): Reaction {
        const now = this.now();
        const what = req.what;
        const ctx = { ...this.context(!!req.busy), place: req.place };
        const isTouch = what.kind === "poke" || what.kind === "press" || what.kind === "stare";
        // her back is turned: touches don't reach her (being carried off still does)
        if (isTouch && this.tracker.turnedAwayUntil(now) !== null) return { kind: "ignored" };

        let need = what.kind === "poke" ? null : needFor(what, new Date(now).getHours());
        let speak = true;
        let turnAwayMs: number | undefined;
        let followUp: string | null = null;
        let warned = false;
        const kind = touchKind(what);
        if (what.kind === "poke") {
            const step = this.tracker.touch(what.zone, now, this.rand, this.deps.mild());
            if (step === "ignored") return { kind: "ignored" };
            speak = step.speak;
            turnAwayMs = step.turnAwayMs;
            warned = step.cat === "sensitive_again";
            if (step.cat === "poke") need = { cat: "poke", zone: what.zone, ...(what.item ? { item: what.item } : {}), ...(req.activity ? { activity: req.activity } : {}), touch: true };
            else if (step.cat === "poke_repeat") need = { cat: "poke_repeat", zone: "any", level: step.level ?? 2, touch: true };
            else need = { cat: step.cat, zone: "sensitive", touch: true };
            if (step.cat === "sensitive_third") {
                this.deps.onOffended();
                this.deps.logEvent("对方几分钟内第三次碰你说了别碰的地方，你转过身去不理对方。");
                followUp = "几分钟内第三次碰你不该碰的地方（你已经转过身去不理对方了）";
            } else if (step.level === 8) {
                followUp = turnAwayMs ? "连着戳了你 8 下（你转过身去不理对方了）" : "连着戳了你 8 下";
            } else if (step.cat === "poke" && this.saved.lastTouchAt !== undefined && now - this.saved.lastTouchAt >= LONG_AGO_MS) {
                followUp = `隔了 ${Math.round((now - this.saved.lastTouchAt) / 3600_000)} 个多小时又${TOUCH_WORDS[what.zone] ?? "戳你"}`;
            }
        }
        if (kind) this.count(kind, now, isTouch);

        const settings = this.deps.settings();
        // a line whose recording you said came out wrong is not said at all until it is made again
        const pool = this.linesNow().filter((l) => !this.record(l.audio)?.bad);
        const result = pick(pool, need!, ctx, this.saved, this.rand, this.table, warned || this.tracker.warned(now));
        const rowKey = rowFor(need!, ctx, this.table, warned, pool).key;
        if (!result || !speak || !settings.enabled || "silent" in result) {
            const face = result && "silent" in result ? result.silent : faceOf(topFeel(this.table[rowKey] ?? {}));
            this.noteTouched(kind, now, null);
            return {
                kind: "silent",
                face,
                action: null,
                dots: face !== "平静" && this.rand() < 0.4,
                smile: face === "微笑" || face === "害羞",
                ...(turnAwayMs ? { turnAwayMs } : {})
            };
        }
        const line = result.line;
        notePlayed(this.saved, line);
        this.scheduleSave();
        this.last = { id: line.id, at: now };
        this.noteTouched(kind, now, line.text);
        const canFollow = !!followUp && settings.followUps && this.followUpsLeft() > 0;
        if (canFollow) this.followable.set(line.id, followUp!);
        return {
            kind: "line",
            id: line.id,
            text: line.text,
            emotion: line.emotion,
            feel: line.feel,
            action: line.action ?? null,
            mouth: line.mouth,
            audio: this.playable(line.audio) ? line.audio : null,
            sound: this.deps.voiceOn() && !this.deps.meeting(),
            smile: SMILING.includes(line.feel),
            ...(turnAwayMs ? { turnAwayMs } : {}),
            followUp: canFollow
        };
    }

    /** The line is over: the word she may add (a cue for her to speak first), or null */
    followUp(id: string): ProactiveCue | null {
        const what = this.followable.get(id);
        this.followable.delete(id);
        const line = this.byId.get(id);
        if (!what || !line || this.followUpsLeft() <= 0 || !this.deps.settings().followUps) return null;
        return { reason: "touch", what, said: line.text };
    }

    /** She did add a word (the call went through) */
    noteFollowedUp(): void {
        const day = this.deps.dayOf(this.now());
        const f = this.saved.followUps;
        this.saved.followUps = { day, count: (f && f.day === day ? f.count : 0) + 1 };
        this.scheduleSave();
    }

    private followUpsLeft(): number {
        const f = this.saved.followUps;
        const used = f && f.day === this.deps.dayOf(this.now()) ? f.count : 0;
        return (this.deps.settings().followUpsPerDay ?? FOLLOW_UPS_PER_DAY) - used;
    }

    private count(kind: string, now: number, isTouch: boolean): void {
        const day = this.deps.dayOf(now);
        const today = (this.saved.days[day] ??= {});
        today[kind] = (today[kind] ?? 0) + 1;
        if (isTouch) this.saved.lastTouchAt = now;
        this.scheduleSave();
    }

    private noteTouched(kind: string | null, at: number, said: string | null): void {
        if (!kind) return;
        this.recentTouches.push({ at, what: TOUCH_WORDS[kind] ?? kind, said });
        if (this.recentTouches.length > 20) this.recentTouches.shift();
    }

    /** A line the app had her say on her own (see PresetsFeature.say): the chat hears of it with her next message */
    noteSaid(what: Happening, text: string): void {
        const why = saidWhy(what);
        if (!why) return;
        this.recentSaid.push({ at: this.now(), text, why });
        if (this.recentSaid.length > 5) this.recentSaid.shift();
    }

    // ---------- telling her ----------

    /**
     * For the next message's context: where you touched her since the last message and what she said back, and
     * today's count. The recent touches are told once.
     */
    contextLines(): string[] {
        const now = this.now();
        const lines: string[] = [];
        const recent = this.recentTouches.filter((t) => now - t.at < 30 * 60_000);
        this.recentTouches = [];
        if (recent.length) {
            // runs of the same touch with nothing said in between read as one
            const parts: string[] = [];
            let i = 0;
            const shown = recent.slice(-RECENT_TOUCHES * 3);
            while (i < shown.length) {
                const t = shown[i]!;
                let n = 1;
                while (i + n < shown.length && shown[i + n]!.what === t.what) n++;
                const run = shown.slice(i, i + n);
                const said = run.map((r) => r.said).filter((s): s is string => !!s);
                const ago = agoText(now - run[run.length - 1]!.at);
                parts.push(`${n > 1 ? `连着${t.what} ${n} 下` : t.what}（${ago}，${said.length ? `你回了${said.map((s) => `「${s}」`).join("")}` : "你没出声"}）`);
                i += n;
            }
            lines.push(`对方刚才用鼠标碰了你：${parts.slice(-RECENT_TOUCHES).join("；")}。`);
        }
        const said = this.recentSaid.filter((r) => now - r.at < 30 * 60_000).slice(-3);
        this.recentSaid = [];
        if (said.length) lines.push(`你刚才没等对方开口，自己说了：${said.map((r) => `「${r.text}」（${agoText(now - r.at)}，${r.why}）`).join("；")}。`);
        const tally = tallyText(this.saved.days[this.deps.dayOf(now)] ?? {});
        if (tally) lines.push(`今天对方用鼠标：${tally}。`);
        return lines;
    }

    /** The touches on each day since `upTo` (ISO, her memory's last fold), for her diary */
    summarySince(upTo: string | null): string {
        const from = upTo ? this.deps.dayOf(Date.parse(upTo)) : this.deps.dayOf(this.now() - 7 * 86_400_000);
        return Object.keys(this.saved.days)
            .filter((d) => d >= from)
            .sort()
            .map((d) => {
                const t = tallyText(this.saved.days[d]!);
                return t ? `${d}（到现在）：${t}` : "";
            })
            .filter(Boolean)
            .join("\n");
    }

    /** Today's touches by kind */
    today(): Record<string, number> {
        return { ...(this.saved.days[this.deps.dayOf(this.now())] ?? {}) };
    }

    // ---------- the settings window ----------

    status(making: PresetStatus["making"], settings: PresetSettings): PresetStatus {
        const all = this.linesNow();
        const stems = new Set(all.map((l) => l.audio));
        let ready = 0;
        let failed = 0;
        let bytes = 0;
        for (const s of stems) {
            if (this.playable(s)) ready++;
            else if (this.files.has(s)) failed++;
            bytes += this.files.get(s) ?? 0;
        }
        const groups = PRESET_GROUPS.map((g) => {
            const lines = all.filter((l) => g.cats.includes(l.cat));
            return { label: g.label, lines: lines.length, ready: lines.filter((l) => this.playable(l.audio)).length };
        });
        const stage = this.deps.stage();
        return {
            settings,
            lines: all.length,
            clips: stems.size,
            ready,
            failed,
            bytes,
            groups,
            stage: isRelStage(stage) ? stage : null,
            making,
            folder: this.dirFor(this.lang()),
            language: this.lang()
        };
    }
}

// ---------- helpers ----------

/** What a happening counts as in the day's tally (null: not a touch) */
function touchKind(what: Happening): string | null {
    switch (what.kind) {
        case "poke":
            return what.zone;
        case "press":
        case "stare":
        case "outfit":
        case "hide":
        case "bed_poke":
        case "carried":
            return what.kind;
        case "drag":
            return what.zone === "lift" || what.zone === "shake" || what.zone === "spin" ? what.zone : null;
        default:
            return null;
    }
}

function topFeel(w: Weights): Exclude<keyof Weights, typeof SILENT> {
    const top = (Object.entries(w) as [string, number][]).filter(([c, n]) => c !== SILENT && n > 0).sort((a, b) => b[1] - a[1])[0]?.[0];
    return (top ?? "平静") as Exclude<keyof Weights, typeof SILENT>;
}

const ROOM_WORDS: Record<string, string> = { study: "书房", bedroom: "卧室", deck: "观景台", washroom: "洗漱间" };
/** When she said a line about sitting on a window's edge, for her little book */
const PERCH_WHEN: Record<WindowZone, string> = {
    sit: "在窗口上沿坐下时",
    shift: "在窗口上沿换坐法时",
    fling: "坐着的窗口被对方猛甩时",
    ride: "坐着的窗口被对方拖着走时",
    back: "被对方拎起来又放回窗沿时"
};
/** …the same when all of her is on top of the window (put back by hand she is always on its edge) */
const PERCH_WHEN_TOP: Partial<Record<WindowZone, string>> = { sit: "在窗口顶上坐下时", shift: "在窗口顶上换姿势时" };
/** …on her own platform (main/platform.ts), not another app's window */
const PERCH_WHEN_OWN: Record<WindowZone, string> = {
    sit: "在自己的台子边上坐下时",
    shift: "在自己的台子上换坐法时",
    fling: "坐着的台子被对方猛甩时",
    ride: "坐着的台子被对方拖着走时",
    back: "被对方拎起来又放回自己的台子上时"
};
const PERCH_WHEN_OWN_TOP: Partial<Record<WindowZone, string>> = { sit: "在自己的台子上坐下时", shift: "在自己的台子上换姿势时" };
/** …at the bottom of the screen, where she stands (nothing moves under her there: only sitting down and changing how) */
const PERCH_WHEN_GROUND: Partial<Record<WindowZone, string>> = { sit: "在屏幕最下沿坐下时", shift: "在屏幕最下沿换坐法时" };
const PERCH_WHEN_GROUND_TOP: Partial<Record<WindowZone, string>> = { sit: "在屏幕最下面就地坐下时", shift: "在屏幕最下面换姿势时" };
/** …on her lycoris wand (nobody puts her back on it: carried, she goes with it) */
const PERCH_WHEN_WAND: Record<PerchZone, string> = {
    sit: "召唤法杖坐上去时",
    shift: "在法杖上换坐法时",
    fling: "坐着的法杖被对方猛甩时",
    ride: "被对方连人带杖拖着飘时",
    back: "被对方放回法杖上时",
    call: "召唤法杖时",
    charm: "在法杖上心情好、撩着头发笑时",
    close: "自己收起法杖跳下来时",
    down: "对方让你从法杖上下来时"
};
const ARRIVE_WORDS: Record<string, string> = { bed: "对方进卧室时（你在床上）", shower: "对方进洗漱间时（你在淋浴）" };

/**
 * A pre-made line she said, for her little book of what she did (shared/doings.ts); null for a touch (the touches
 * have lines of their own). A line the app had her say on her own is told already (see `noteSaid`)
 */
export function doingOf(what: Happening, text: string): Omit<Doing, "t"> | null {
    if (touchKind(what) !== null || what.kind === "poke") return null;
    const when = ((): string => {
        switch (what.kind) {
            case "arrive":
                return !what.zone ? "对方来家里看你时" : (ARRIVE_WORDS[what.zone] ?? `对方来${ROOM_WORDS[what.zone] ?? "房间"}看你时`);
            case "leave":
                return what.zone ? `对方要离开${ROOM_WORDS[what.zone] ?? "房间"}时` : "对方要离开家时";
            case "show":
                return "对方把你叫出来时";
            case "unreachable":
                return "去不了对方指的地方时";
            case "focus":
                return what.event === "focus_start" ? "专注时间开始时" : what.event === "break_end" ? "休息结束时" : "专注时间结束时";
            case "woken":
                return "被叫醒时";
            case "sight":
                return `指着${what.name}给对方看时`;
            case "drag":
                return "被对方拎着时";
            case "going":
                return "自己去别的房间前";
            case "invite_yes":
                return "对方请你去别处，你答应时";
            case "invite_no":
                return "对方请你去别处，你没去时";
            case "perch":
                if (what.wand || isWandZone(what.zone)) return PERCH_WHEN_WAND[what.zone];
                if (what.ground) return (what.top ? PERCH_WHEN_GROUND_TOP[what.zone] : PERCH_WHEN_GROUND[what.zone]) ?? PERCH_WHEN[what.zone];
                if (what.own) return (what.top ? PERCH_WHEN_OWN_TOP[what.zone] : undefined) ?? PERCH_WHEN_OWN[what.zone];
                return (what.top ? PERCH_WHEN_TOP[what.zone] : undefined) ?? PERCH_WHEN[what.zone];
            default:
                return saidWhy(what) ? `${saidWhy(what)!.split("：")[0]}，` : "";
        }
    })();
    return { text: `${when}说了「${text}」`, gist: "说了句话", ...(saidWhy(what) ? { told: true } : {}) };
}

/** What a line the app started was about, for the chat (null: nothing to tell) */
function saidWhy(what: Happening): string | null {
    switch (what.kind) {
        case "greet":
            return "跟对方打招呼";
        case "back":
            return "对方离开电脑一阵又回来了";
        case "sit":
            return "提醒对方别坐太久";
        case "bedtime":
            return "催对方睡觉";
        case "snooze":
            return "对方说再晚一点睡";
        case "tonight_off":
            return "对方说今晚别催";
        case "mumble":
            return "自言自语";
        case "game":
            return "对方打开了鸣潮";
        case "music":
            return what.event === "ask"
                ? "你在问对方要不要听歌：对方答应了就放一首你挑的，没答应就别放"
                : what.event === "paused"
                  ? "对方把你放的歌暂停了"
                  : "对方把你放的歌切掉了";
        default:
            return null;
    }
}

function agoText(ms: number): string {
    if (ms < 60_000) return "刚刚";
    return `${Math.round(ms / 60_000)} 分钟前`;
}

function readJson(path: string): unknown {
    try {
        return JSON.parse(readFileSync(path, "utf8"));
    } catch {
        return null;
    }
}

function writeAtomic(path: string, text: string): void {
    try {
        mkdirSync(join(path, ".."), { recursive: true });
        writeFileSync(path + ".tmp", text, "utf8");
        renameSync(path + ".tmp", path);
    } catch (err) {
        console.warn(`[预设语音] 写不了 ${path}：${(err as Error).message}`);
    }
}

/**
 * A batch's manifest, whatever its shape: { stem: record }, { clips | stems | items: … }, or a list of records with
 * an audio / stem field. Unknown shapes give nothing (the recordings then simply count as fine).
 */
export function readManifest(raw: unknown): Record<string, ClipRecord> {
    const out: Record<string, ClipRecord> = {};
    const take = (stem: unknown, v: unknown): void => {
        if (typeof stem !== "string" || !STEM.test(stem) || !v || typeof v !== "object") return;
        const r = v as Record<string, unknown>;
        out[stem] = {
            ok: r["ok"] !== false,
            ...(typeof r["attempts"] === "number" ? { attempts: r["attempts"] } : {}),
            ...(typeof r["score"] === "number" ? { score: r["score"] } : {}),
            ...(typeof r["heard"] === "string" ? { heard: r["heard"] } : {}),
            ...(typeof r["seconds"] === "number" ? { seconds: r["seconds"] } : {})
        };
    };
    const walk = (v: unknown, depth: number): void => {
        if (depth > 2 || !v || typeof v !== "object") return;
        if (Array.isArray(v)) {
            for (const item of v) if (item && typeof item === "object") take((item as Record<string, unknown>)["audio"] ?? (item as Record<string, unknown>)["stem"], item);
            return;
        }
        for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
            if (STEM.test(k)) take(k, val);
            else if (val && typeof val === "object") walk(val, depth + 1);
        }
    };
    walk(raw, 0);
    return out;
}

/** The library's file for a stem exists (for the generator, which writes through the voice service) */
export function presetFileSize(dir: string, stem: string): number | null {
    const p = join(dir, `${stem}.flac`);
    try {
        return existsSync(p) ? statSync(p).size : null;
    } catch {
        return null;
    }
}

/** A line's id → the line (for the IPC that names lines) */
export function catalog(raw: unknown): PresetLine[] {
    const lines = (raw as { lines?: unknown })?.lines;
    return Array.isArray(lines) ? (lines as PresetLine[]) : [];
}
