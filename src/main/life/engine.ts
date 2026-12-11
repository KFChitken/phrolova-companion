// Her life beside you, step 1: bedtime, the promises she keeps, focus time and getting up from the computer.
// The program decides when; she only decides what to say. Everything she does goes through `LifeOutputs`, so the
// Electron side (notifications, the dimmer, the display) and the tests plug in the same way.
import { readFileSync, writeFileSync } from "node:fs";

import type { ChatEvent, TogetherKind } from "../../shared/chat";
import {
    addStudied,
    type BedtimeProposal,
    durationText,
    type LifeCommand,
    type LifeNotice,
    type LifeSettings,
    type LifeStatus,
    localDate,
    type NoticeKind,
    type NoticeLevel,
    type MoodView,
    prettyAt,
    readMoodValue,
    type Reminder,
    type StudyDays,
    studiedText,
    studyRecord
} from "../../shared/life";
import type { Happening } from "../../shared/presets";
import type { ProactiveCue } from "../chat/prompt";
import { BedtimePlanner, MAX_SNOOZES, type NightState, type NightSummary, nightPlan } from "./bedtime";
import { BreakPlanner, type Focus, type FocusAction, focusedMs } from "./breaks";
import { applyMood, describeMood, type Mood, moodView, strengthNow, temperLimits } from "./mood";
import { addNight, describePreviousNight, previousNight } from "./nights";
import { ReminderBook } from "./reminders";

export interface LifeOutputs {
    /** She speaks first: the turn's id, or null when she can't (mid-reply, no key, over budget, hidden) */
    speak: (cue: ProactiveCue, opts: { count: boolean }) => number | null;
    /**
     * One of her pre-made lines (free, and there without a key): what she said, or null when she couldn't (hidden, at
     * home, mid-reply, the lines are off)
     */
    preset?: (what: Happening) => string | null;
    /** Something to tell you outside the bubble (the desktop shows notify / screen_off ones; the phone gets all) */
    notice: (n: LifeNotice) => void;
    /** How dark the screen should be, 0 = not dimmed */
    dim: (level: number) => void;
    /** Turn the display off once (strict bedtime) */
    screenOff: () => void;
    /** Come over to the middle of the screen */
    comeOver: () => void;
    /**
     * A line in the chat log that her memory picks up ("last night you went to bed at …"). `together`: time you two
     * spent together, kept even when nothing was said; `ended`: that time is over
     */
    logEvent: (text: string, together?: TogetherKind, ended?: boolean) => void;
    /** What the rights page shows changed */
    changed: () => void;
}

export interface LifeDeps {
    /** life-state.json, or null in tests */
    statePath: string | null;
    /** 提醒.json in her memory folder, or null in tests */
    remindersPath: string | null;
    getSettings: () => LifeSettings;
    saveSettings: (s: LifeSettings) => void;
    out: LifeOutputs;
    log?: (message: string) => void;
}

export interface LifeTickInput {
    now: Date;
    /** Seconds since the last keyboard / mouse input */
    idleSec: number;
    /** A meeting app is in front */
    meeting: boolean;
    /** A reply is being written or spoken */
    busy: boolean;
}

interface SavedState {
    night?: NightState | null;
    focus?: Focus | null;
    focusEnded?: Focus | null;
    proposal?: BedtimeProposal | null;
    /** Her mood, as she last set it */
    mood?: Mood | null;
    /** The nights behind you (for her to know how last night went, and the week) */
    nights?: NightSummary[];
    /** Seconds of focus time each day */
    studied?: StudyDays;
}

/** A turn she was asked to speak, and what to do once it is over */
interface PendingTurn {
    kind: NoticeKind;
    level: NoticeLevel;
    /** Said when her own words are not there (she could not speak, or the reply failed) */
    fallback: string;
    text: string;
    screenOff: boolean;
}

const MIN = 60_000;
/** A focus that ran out longer ago than this (the app was closed) is not written down as finished */
const FOCUS_LOG_LATE_MS = 10 * MIN;
/** You count as at the computer when you touched it this recently */
const PRESENT_SEC = 120;
/** A reminder you asked for waits this long for her to finish talking, then it goes out as a notification */
const REMIND_WAIT_MS = 10 * MIN;
/** Something she meant to ask is dropped if you are not around within this long */
const ASK_WAIT_MS = 24 * 60 * MIN;
/** Promises listed in the <context> block */
const CONTEXT_REMINDERS = 6;

const hhmm = (t: number): string => {
    const d = new Date(t);
    return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
};
const shortTime = (t: string): string => t.replace(/^0(\d)/, "$1");

/** "工作日 0:30、周末 1:30" */
export function describeProposal(p: { weekday: string | null; weekend: string | null }): string {
    if (p.weekday && p.weekend && p.weekday === p.weekend) return `每天 ${shortTime(p.weekday)}`;
    return [p.weekday ? `工作日 ${shortTime(p.weekday)}` : null, p.weekend ? `周末 ${shortTime(p.weekend)}` : null].filter(Boolean).join("、");
}

/** The night in a line for her memory */
export function describeNight(n: NightSummary): string {
    const [, m, d] = n.night.split("-").map(Number);
    const parts = [`${m}月${d}日晚上，对方定的睡觉时间是 ${shortTime(n.time)}`];
    if (n.skip) parts.push("对方说了那晚别催");
    if (n.lastActive !== null && n.lastActive > n.bedAt + 5 * MIN) parts.push(`过了点还在用电脑，最后一次是 ${hhmm(n.lastActive)}`);
    else parts.push("按时离开了电脑");
    if (n.nudges) parts.push(`你催了 ${n.nudges} 次`);
    if (n.snoozes) parts.push(`对方推迟了 ${n.snoozes} 次`);
    return `${parts.join("，")}。`;
}

export class LifeEngine {
    readonly bedtime: BedtimePlanner;
    readonly breaks: BreakPlanner;
    readonly reminders: ReminderBook;
    private proposal: BedtimeProposal | null;
    private readonly pending = new Map<number, PendingTurn>();
    /** When each due reminder was first seen waiting */
    private readonly waiting = new Map<string, number>();
    private lastDim = 0;
    private savedJson = "";
    private mood: Mood | null;
    private nights: NightSummary[];
    private studied: StudyDays;

    constructor(private readonly deps: LifeDeps) {
        let saved: SavedState = {};
        if (deps.statePath) {
            try {
                saved = JSON.parse(readFileSync(deps.statePath, "utf8")) as SavedState;
            } catch {
                saved = {};
            }
        }
        this.bedtime = new BedtimePlanner(saved.night ?? null);
        this.breaks = new BreakPlanner({ focus: saved.focus ?? null, focusEnded: saved.focusEnded ?? null });
        this.reminders = new ReminderBook(deps.remindersPath);
        this.proposal = saved.proposal ?? null;
        this.mood = saved.mood ?? null;
        this.nights = Array.isArray(saved.nights) ? saved.nights : [];
        this.studied = saved.studied && typeof saved.studied === "object" ? saved.studied : {};
        this.savedJson = JSON.stringify(this.snapshot());
    }

    private get settings(): LifeSettings {
        return this.deps.getSettings();
    }

    // ---------- every 30 seconds ----------

    tick(i: LifeTickInput): void {
        const s = this.settings;
        const now = i.now;
        let spoke = false;
        const focusBefore = this.breaks.state.focus;

        // bedtime
        const night = this.bedtime.tick(i, s.bedtime);
        if (night.ended) {
            this.deps.out.logEvent(describeNight(night.ended));
            this.nights = addNight(this.nights, night.ended);
        }
        this.fadeMood(now);
        this.setDim(night.dim);
        if (night.step) {
            const plan = nightPlan(now, s.bedtime);
            const minutesPast = Math.round((now.getTime() - plan.bedAt) / MIN);
            const cue: ProactiveCue = {
                reason: "bedtime",
                step: night.step,
                time: plan.time,
                level: s.bedtime.level,
                minutesPast,
                snoozes: MAX_SNOOZES - this.bedtime.snoozesLeft(now, s.bedtime)
            };
            if (night.comeOver) this.deps.out.comeOver();
            const fallback =
                minutesPast < 0 ? `还有 ${-minutesPast} 分钟就到睡觉时间（${shortTime(plan.time)}）了。` : minutesPast < 5 ? `到睡觉时间（${shortTime(plan.time)}）了，去睡吧。` : `过了睡觉时间（${shortTime(plan.time)}）${minutesPast} 分钟了，该睡了。`;
            const level: NoticeLevel = night.screenOff ? "screen_off" : night.notify ? "notify" : "say";
            spoke = this.say(cue, false, { kind: "bedtime", level, fallback, text: "", screenOff: night.screenOff });
        }

        // promises
        if (!spoke) spoke = this.keepPromises(i);

        // focus and sitting
        const br = this.breaks.tick({ now, idleSec: i.idleSec, sitMinutes: s.sitMinutes, meeting: i.meeting, busy: i.busy || spoke, night: this.bedtime.inWindow(now, s.bedtime) });
        // a focus that ran its full time (not one that ran out long ago while the app was closed)
        if (focusBefore && !this.breaks.state.focus && now.getTime() - focusBefore.until < FOCUS_LOG_LATE_MS) {
            this.deps.out.logEvent(`对方专注满了 ${durationText(focusBefore.minutes)}。`, "focus", true);
            this.noteStudied(focusBefore.minutes * 60, new Date(focusBefore.until));
        }
        if (br.focusEnded) {
            this.say({ reason: "break", kind: "focus_end", minutes: Math.max(1, Math.round(br.focusEnded.minutes)) }, false, {
                kind: "break",
                level: "say",
                fallback: `专注的 ${durationText(br.focusEnded.minutes)}到了，起来歇一下吧。`,
                text: "",
                screenOff: false
            });
        } else if (br.sit !== null) {
            // her own nudge: if she can't say it live, one of her pre-made lines; hidden, nothing else happens
            const turn = this.deps.out.speak({ reason: "break", kind: "sit", minutes: br.sit }, { count: true });
            if (turn === null && !i.busy) this.deps.out.preset?.({ kind: "sit" });
        }
        if (focusBefore !== this.breaks.state.focus) this.deps.out.changed();
        this.save();
    }

    /** Due reminders: one per tick. Returns true when she started speaking */
    private keepPromises(i: LifeTickInput): boolean {
        const now = i.now.getTime();
        const due = this.reminders.due(i.now);
        for (const r of due) {
            const late = now - localDate(r.at).getTime();
            const first = this.waiting.get(r.id) ?? now;
            this.waiting.set(r.id, first);
            if (r.kind === "remind") {
                const fallback = `提醒：${r.text}`;
                if (i.meeting || (i.busy && now - first >= REMIND_WAIT_MS)) {
                    // in a meeting she doesn't speak out loud; a notification is enough
                    this.fired(r, i.now);
                    this.deps.out.notice({ kind: "reminder", text: fallback, level: "notify" });
                    continue;
                }
                if (i.busy) continue;
                this.fired(r, i.now);
                return this.say({ reason: "reminder", kind: "remind", text: r.text, at: r.at, lateMs: late }, false, { kind: "reminder", level: "notify", fallback, text: "", screenOff: false });
            }
            // something she meant to ask: only when you are here, free, and not focusing
            if (now - first > ASK_WAIT_MS) {
                this.fired(r, i.now);
                this.deps.log?.(`[提醒] 「${r.text}」一直没等到你，不问了`);
                continue;
            }
            if (i.idleSec >= PRESENT_SEC || i.busy || i.meeting || this.breaks.focusing(i.now)) continue;
            const turn = this.deps.out.speak({ reason: "reminder", kind: "ask", text: r.text, at: r.at, lateMs: late }, { count: false });
            if (turn === null) continue;
            this.fired(r, i.now);
            this.pending.set(turn, { kind: "reminder", level: "say", fallback: "", text: "", screenOff: false });
            return true;
        }
        return false;
    }

    private fired(r: Reminder, now: Date): void {
        this.waiting.delete(r.id);
        this.reminders.markFired(r.id, now);
        this.deps.out.changed();
    }

    /**
     * She speaks for one of her rights; if she can't, bedtime gets one of her pre-made lines (its notice then carries
     * her words), and otherwise the notice goes out with the program's own words
     */
    private say(cue: ProactiveCue, count: boolean, p: PendingTurn): boolean {
        const turn = this.deps.out.speak(cue, { count });
        if (turn !== null) {
            this.pending.set(turn, p);
            return true;
        }
        const said = cue.reason === "bedtime" ? (this.deps.out.preset?.({ kind: "bedtime", step: cue.step }) ?? null) : null;
        if (said) {
            if (p.level !== "say") this.deps.out.notice({ kind: p.kind, text: said, level: p.level, action: p.kind === "bedtime" ? "snooze" : undefined });
            if (p.screenOff) this.deps.out.screenOff();
            return true;
        }
        this.fallback(p);
        return false;
    }

    private fallback(p: PendingTurn): void {
        if (!p.fallback) return;
        this.deps.out.notice({ kind: p.kind, text: p.fallback, level: p.level === "say" ? "notify" : p.level, action: p.kind === "bedtime" && p.level !== "say" ? "snooze" : undefined });
        if (p.screenOff) this.deps.out.screenOff();
    }

    private setDim(level: number): void {
        const v = Math.round(level * 100) / 100;
        if (v === this.lastDim) return;
        const was = this.lastDim;
        this.lastDim = v;
        this.deps.out.dim(v);
        if ((was === 0) !== (v === 0)) this.deps.out.changed();
    }

    // ---------- what she says ----------

    /** Her replies: the words of a turn she was asked to speak go out as its notice */
    onChatEvent(e: ChatEvent): void {
        if (e.type === "sentence") {
            const p = this.pending.get(e.turnId);
            if (p) p.text += e.display;
            return;
        }
        if (e.type !== "end") return;
        const p = this.pending.get(e.turnId);
        if (!p) return;
        this.pending.delete(e.turnId);
        // you started talking to her: you have seen it
        if (e.reason === "interrupted") return;
        if (e.reason === "done" && p.text) {
            this.deps.out.notice({ kind: p.kind, text: p.text, level: p.level, turnId: e.turnId, action: p.kind === "bedtime" && p.level !== "say" ? "snooze" : undefined });
            if (p.screenOff) this.deps.out.screenOff();
            return;
        }
        this.fallback(p);
    }

    /** Commands from the tags of her reply; returns the reminders she wrote down */
    onCommands(commands: LifeCommand[], now: Date): Reminder[] {
        const s = this.settings;
        let changed = false;
        const added: Reminder[] = [];
        for (const c of commands) {
            if (c.kind === "remind" || c.kind === "ask") {
                if (!s.reminders) {
                    this.deps.log?.(`[提醒] 「约定和提醒」关着，没记下：${c.text}`);
                    continue;
                }
                const r = this.reminders.add(c.kind, c.at, c.text, now);
                if (r) {
                    changed = true;
                    added.push(r);
                    this.deps.log?.(`[提醒] 记下了：${prettyAt(r.at)} ${r.kind === "remind" ? "提醒" : "问"}「${r.text}」`);
                }
            } else if (c.kind === "bedtime") {
                const cur = s.bedtime;
                if (cur.enabled && (c.weekday ?? cur.weekday) === cur.weekday && (c.weekend ?? cur.weekend) === cur.weekend) continue;
                this.proposal = { weekday: c.weekday, weekend: c.weekend, at: now.toISOString() };
                changed = true;
                this.deps.out.notice({
                    kind: "bedtime",
                    text: `弗洛洛提议你${describeProposal(c)}睡。点这里确认，才算数。`,
                    level: "notify",
                    action: "rights"
                });
            } else if (c.kind === "focus") {
                this.logFocusStart(this.breaks.startFocus(c.minutes, now));
                changed = true;
            } else if (c.kind === "skip_tonight") {
                if (!s.bedtime.enabled) continue;
                this.bedtime.setSkip(now, s.bedtime, true);
                this.setDim(0);
                changed = true;
            } else if (c.kind === "mood" || c.kind === "mood_clear") {
                if (this.setMood(c, now)) changed = true;
            }
        }
        if (changed) {
            this.save();
            this.deps.out.changed();
        }
        return added;
    }

    // ---------- her mood ----------

    /** She set (or let go of) a mood; true when it changed */
    private setMood(c: Extract<LifeCommand, { kind: "mood" | "mood_clear" }>, now: Date): boolean {
        const temper = this.settings.temper;
        const before = this.mood;
        const was = before ? strengthNow(before, now.getTime(), temper) : 0;
        if (c.kind === "mood_clear" && (!before || was <= 0)) {
            this.mood = null;
            return before !== null;
        }
        const next = applyMood(was > 0 ? before : null, c, now.getTime(), temper);
        this.mood = next;
        if (!next) {
            this.deps.out.logEvent(`你「${before!.word}」的心情过去了。`);
        } else if (!before || was <= 0 || before.word !== next.word || was !== next.strength || (c.kind === "mood" && c.reason && c.reason !== before.reason)) {
            const max = temperLimits(temper).max;
            this.deps.out.logEvent(`你的心情：${next.word}（${next.strength}/${max}）${next.reason ? `，因为${next.reason.replace(/^因为/, "")}` : ""}。`);
        }
        return true;
    }

    /** A mood she left alone for long enough is gone */
    private fadeMood(now: Date): void {
        if (!this.mood || strengthNow(this.mood, now.getTime(), this.settings.temper) > 0) return;
        this.deps.out.logEvent(`你「${this.mood.word}」的心情慢慢淡了（很久没再想起它）。`);
        this.mood = null;
        this.deps.out.changed();
    }

    /** Her mood, for reorganising her memory */
    moodText(now: Date): string {
        return describeMood(this.mood, now.getTime(), this.settings.temper)?.replace(/想继续就不用再写.*$/, "") ?? "平常，没有特别的心情。";
    }

    /** What she said about her mood while reorganising her memory (empty = unchanged) */
    applyMoodText(text: string, now: Date): void {
        const c = text.trim() ? readMoodValue(text.trim()) : null;
        if (!c || (c.kind !== "mood" && c.kind !== "mood_clear")) return;
        if (c.kind === "mood" && this.mood && c.word === this.mood.word && !c.face) c.face = this.mood.face;
        if (!this.setMood(c, now)) return;
        this.save();
        this.deps.out.changed();
    }

    moodView(now: Date): MoodView | null {
        return moodView(this.mood, now.getTime(), this.settings.temper);
    }

    /**
     * Touched where she said not to, a third time within minutes (Breeze's rule for the pre-made lines): she is put
     * out. The one place the program sets her mood; she can keep it, change it or let it go like any other.
     * Already angry at least as much: left as it is.
     */
    offended(now: Date): void {
        const cur = this.moodView(now);
        if (cur && cur.tone === "cold" && cur.strength >= 2) return;
        if (!this.setMood({ kind: "mood", word: "被冒犯", strength: 2, reason: "说了别碰那里，还接连碰", face: "不悦" }, now)) return;
        this.save();
        this.deps.out.changed();
    }

    // ---------- buttons on the rights page, the menu and the snooze bar ----------

    snooze(now: Date): boolean {
        const ok = this.bedtime.snooze(now, this.settings.bedtime);
        if (ok) {
            this.setDim(0);
            this.save();
            this.deps.out.changed();
            // 「再给我 15 分钟」: she lets you, not quite happily
            this.deps.out.preset?.({ kind: "snooze" });
        }
        return ok;
    }

    setSkipTonight(skip: boolean, now: Date): void {
        const s = this.settings.bedtime;
        if (!s.enabled) return;
        const was = this.bedtime.skipped(now, s);
        this.bedtime.setSkip(now, s, skip);
        if (skip) this.setDim(0);
        this.save();
        this.deps.out.changed();
        if (skip && !was) this.deps.out.preset?.({ kind: "tonight_off" });
    }

    /** For this many minutes (to the second), or counting up (`open`) */
    startFocus(minutes: number, now: Date, open = false): void {
        this.logFocusStart(this.breaks.startFocus(minutes, now, open));
        this.save();
        this.deps.out.changed();
    }

    /** Pause, go on, start the round again, or add minutes to the focus time that is running */
    controlFocus(action: FocusAction, now: Date, minutes?: number): void {
        if (!this.breaks.controlFocus(action, now, minutes)) return;
        this.save();
        this.deps.out.changed();
    }

    endFocus(now = new Date()): void {
        const f = this.breaks.focusing(now);
        const left = this.breaks.focusLeft(now);
        if (!this.breaks.endFocus()) return;
        if (f && left > 0) {
            // the time it ran (a pause does not count)
            const done = focusedMs(f, now.getTime()) / 1000;
            const spent = `${done < 60 ? "" : " "}${studiedText(done)}`;
            this.deps.out.logEvent(
                f.open ? `对方结束了专注，一共专注了${spent}。` : `对方提前结束了专注：原定 ${durationText(f.minutes)}，专注了${spent}。`,
                "focus",
                true
            );
            this.noteStudied(done, now);
        }
        this.save();
        this.deps.out.changed();
    }

    private logFocusStart(f: Focus): void {
        this.deps.out.logEvent(f.open ? "对方开始专注（不定时，学完自己结束），你陪着，不打扰。" : `对方开始专注 ${durationText(f.minutes)}，你陪着，不打扰。`, "focus");
    }

    /** Focus time goes into the record of what you studied */
    private noteStudied(seconds: number, at: Date): void {
        this.studied = addStudied(this.studied, at, seconds);
    }

    removeReminder(id: string, now: Date): void {
        if (this.reminders.remove(id, now)) this.deps.out.changed();
    }

    /** You confirmed (or turned down) the bedtime she suggested */
    answerProposal(accept: boolean): void {
        const p = this.proposal;
        if (!p) return;
        this.proposal = null;
        if (accept) {
            const s = this.settings;
            const next: LifeSettings = { ...s, bedtime: { ...s.bedtime, enabled: true, weekday: p.weekday ?? s.bedtime.weekday, weekend: p.weekend ?? s.bedtime.weekend } };
            this.deps.saveSettings(next);
            this.deps.out.logEvent(`对方确认了你提议的睡觉时间：${describeProposal(next.bedtime)}。`);
        } else {
            this.deps.out.logEvent(`对方没有采用你提议的睡觉时间（${describeProposal(p)}）。`);
        }
        this.save();
        this.deps.out.changed();
    }

    /** Settings changed on the rights page: bedtime switched off clears the dimming */
    settingsChanged(): void {
        // a new bedtime or level is picked up by the next tick (the plan reads the settings each time)
        if (!this.settings.bedtime.enabled) this.setDim(0);
        this.deps.out.changed();
    }

    // ---------- what she knows, and what the page shows ----------

    /** Lines for the <context> block of each message */
    context(now: Date): string[] {
        const s = this.settings;
        const lines: string[] = [];
        const mood = describeMood(this.mood, now.getTime(), s.temper);
        if (mood) lines.push(mood);
        const last = previousNight(now, s.bedtime, this.nights, this.bedtime.current(now, s.bedtime));
        if (last) lines.push(describePreviousNight(last, this.nights));
        const focus = this.breaks.focusing(now);
        const left = Math.max(1, Math.round(this.breaks.focusLeft(now) / MIN));
        const done = focus ? studiedText(focusedMs(focus, now.getTime()) / 1000) : "";
        if (focus?.open) lines.push(`对方正在专注做事（不定时，已经 ${done}${focus.pausedAt != null ? "，暂停了一下" : ""}）。对方不找你时，不要打扰。`);
        else if (focus?.pausedAt != null) lines.push(`对方的专注暂停了一下，还剩约 ${left} 分钟（一共 ${durationText(focus.minutes)}）。`);
        else if (focus) lines.push(`对方正在专注做事，还剩约 ${left} 分钟（一共 ${durationText(focus.minutes)}）。对方不找你时，不要打扰。`);
        if (s.bedtime.enabled && this.bedtime.inWindow(now, s.bedtime)) {
            const plan = nightPlan(now, s.bedtime);
            const t = Math.round((now.getTime() - plan.bedAt) / MIN);
            lines.push(`对方今晚的睡觉时间是 ${shortTime(plan.time)}（${t < 0 ? `还有 ${-t} 分钟` : t === 0 ? "就是现在" : `已经过了 ${t} 分钟`}）。`);
            if (this.bedtime.skipped(now, s.bedtime)) lines.push("对方说过今晚别催睡觉，你答应了：今晚不再催对方去睡。别的话想说就说。");
        }
        const pending = this.reminders.pending().slice(0, CONTEXT_REMINDERS);
        if (pending.length) {
            lines.push(`你记着的约定：${pending.map((r) => `${prettyAt(r.at)} ${r.kind === "remind" ? "提醒" : "想问"}「${r.text}」`).join("；")}。`);
        }
        if (this.proposal) lines.push(`你提议的睡觉时间（${describeProposal(this.proposal)}）还在等对方确认。`);
        return lines;
    }

    /** What the rights page shows (the outings and actions parts come from their own keepers) */
    status(now: Date): Omit<LifeStatus, "outings" | "actions"> {
        const s = this.settings;
        const focus = this.breaks.focusing(now);
        return {
            settings: s,
            reminders: this.reminders.pending(),
            proposal: this.proposal,
            // paused, it ends as long from now as was left
            focusUntil: focus ? new Date(now.getTime() + this.breaks.focusLeft(now)).toISOString() : null,
            focusPausedLeft: focus?.pausedAt != null ? this.breaks.focusLeft(now) : null,
            focusTotal: focus ? focus.minutes * MIN : null,
            focusOpen: !!focus?.open,
            studied: studyRecord(this.studied, now),
            skipTonight: this.bedtime.skipped(now, s.bedtime),
            tonight: s.bedtime.enabled ? nightPlan(now, s.bedtime).time : null,
            snoozesLeft: this.bedtime.snoozesLeft(now, s.bedtime),
            dimming: this.lastDim > 0,
            mood: this.moodView(now)
        };
    }

    focusing(now: Date): boolean {
        return !!this.breaks.focusing(now);
    }

    // ---------- saving ----------

    private snapshot(): SavedState {
        return {
            night: this.bedtime.state,
            focus: this.breaks.state.focus,
            focusEnded: this.breaks.state.focusEnded,
            proposal: this.proposal,
            mood: this.mood,
            nights: this.nights,
            studied: this.studied
        };
    }

    private save(): void {
        const json = JSON.stringify(this.snapshot());
        if (json === this.savedJson) return;
        this.savedJson = json;
        if (!this.deps.statePath) return;
        try {
            writeFileSync(this.deps.statePath, JSON.stringify(this.snapshot(), null, 2), "utf8");
        } catch (err) {
            this.deps.log?.(`[权利] 保存状态失败：${(err as Error).message}`);
        }
    }
}
