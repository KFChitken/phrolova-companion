import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { BedtimePlanner, type BedtimeTick, nightPlan } from "../../src/main/life/bedtime";
import { BreakPlanner } from "../../src/main/life/breaks";
import { ReminderBook } from "../../src/main/life/reminders";
import { cleanDateTime, DEFAULT_LIFE, type LifeSettings, normalizeLife } from "../../src/shared/life";

const bed = (patch: Partial<LifeSettings["bedtime"]> = {}): LifeSettings["bedtime"] => ({ ...DEFAULT_LIFE.bedtime, enabled: true, ...patch });

/** Ticks every 30 seconds from `from` to `to`; idle seconds by time, and the ticks that did something */
function night(p: BedtimePlanner, s: LifeSettings["bedtime"], from: string, to: string, idle: (t: Date) => number = () => 5, extra: { meeting?: boolean } = {}) {
    const out: { at: string; tick: BedtimeTick }[] = [];
    let maxDim = 0;
    for (let t = new Date(from).getTime(); t < new Date(to).getTime(); t += 30_000) {
        const now = new Date(t);
        const tick = p.tick({ now, idleSec: idle(now), meeting: !!extra.meeting, busy: false }, s);
        maxDim = Math.max(maxDim, tick.dim);
        if (tick.step || tick.ended) out.push({ at: `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`, tick });
    }
    return { steps: out, maxDim };
}

describe("bedtime", () => {
    it("works out tonight's bedtime: weekend nights, after midnight, and the morning after", () => {
        // Monday evening 2026-12-07: weekday 00:30 is Tuesday 00:30
        expect(nightPlan(new Date("2026-12-07T21:00:00"), bed())).toMatchObject({ night: "2026-12-07", time: "00:30", weekend: false });
        expect(new Date(nightPlan(new Date("2026-12-07T21:00:00"), bed()).bedAt).toString()).toBe(new Date("2026-12-08T00:30:00").toString());
        // 2 AM Tuesday still belongs to Monday night
        expect(nightPlan(new Date("2026-12-08T02:00:00"), bed()).night).toBe("2026-12-07");
        // Friday night uses the weekend time
        expect(nightPlan(new Date("2026-12-11T22:00:00"), bed())).toMatchObject({ time: "01:30", weekend: true });
        // a bedtime before midnight
        expect(new Date(nightPlan(new Date("2026-12-07T20:00:00"), bed({ weekday: "23:00" })).bedAt).getHours()).toBe(23);
    });

    it("the serious level: half an hour before, at bedtime, 20 minutes past with dimming, an hour past", () => {
        const p = new BedtimePlanner();
        const { steps, maxDim } = night(p, bed(), "2026-12-07T23:50:00", "2026-12-08T02:00:00");
        expect(steps.map((s) => [s.at, s.tick.step, s.tick.notify, s.tick.comeOver, s.tick.screenOff])).toEqual([
            ["00:00", "soon", false, false, false],
            ["00:30", "now", false, true, false],
            ["00:50", "late", true, false, false],
            ["01:30", "last", true, false, false]
        ]);
        expect(maxDim).toBeCloseTo(0.4, 2);
        expect(p.nudges(new Date("2026-12-08T01:40:00"), bed())).toBe(4);
    });

    it("dims from 15% to 40% over 20 minutes, and stops while you are away", () => {
        const p = new BedtimePlanner();
        night(p, bed(), "2026-12-07T23:50:00", "2026-12-08T00:50:30");
        const at = (t: string, idle = 5) => p.tick({ now: new Date(t), idleSec: idle, meeting: false, busy: false }, bed()).dim;
        expect(at("2026-12-08T00:51:00")).toBeCloseTo(0.15 + 0.25 / 20, 2);
        expect(at("2026-12-08T01:00:00")).toBeCloseTo(0.275, 2);
        expect(at("2026-12-08T01:05:00", 400)).toBe(0); // away 6+ minutes: no dimming
        expect(at("2026-12-08T01:20:00")).toBeCloseTo(0.4, 2);
    });

    it("gentle only talks; strict turns the display off at the last step", () => {
        const g = night(new BedtimePlanner(), bed({ level: "gentle" }), "2026-12-07T23:50:00", "2026-12-08T02:00:00");
        expect(g.steps.map((s) => s.tick.step)).toEqual(["soon", "now"]);
        expect(g.maxDim).toBe(0);
        const s = night(new BedtimePlanner(), bed({ level: "strict" }), "2026-12-07T23:50:00", "2026-12-08T02:00:00");
        expect(s.steps.map((x) => [x.tick.step, x.tick.screenOff])).toEqual([
            ["soon", false],
            ["now", false],
            ["late", false],
            ["last", true]
        ]);
    });

    it("skips the steps you were away for, and starts with the late step when you come back an hour past", () => {
        const p = new BedtimePlanner();
        // away from 23:50 to 01:35
        const { steps } = night(p, bed(), "2026-12-07T23:50:00", "2026-12-08T02:00:00", (t) => (t < new Date("2026-12-08T01:35:00") ? 9999 : 5));
        expect(steps.map((s) => [s.at, s.tick.step])).toEqual([
            ["01:35", "late"],
            ["01:45", "last"]
        ]);
    });

    it("never talks over a meeting", () => {
        const { steps, maxDim } = night(new BedtimePlanner(), bed(), "2026-12-07T23:50:00", "2026-12-08T02:00:00", () => 5, { meeting: true });
        expect(steps).toEqual([]);
        expect(maxDim).toBe(0);
    });

    it("snoozing undims for 15 minutes and pushes the last step back; two at most", () => {
        const p = new BedtimePlanner();
        const s = bed();
        night(p, s, "2026-12-07T23:50:00", "2026-12-08T00:51:00");
        expect(p.snooze(new Date("2026-12-08T00:51:00"), s)).toBe(true);
        expect(p.tick({ now: new Date("2026-12-08T00:55:00"), idleSec: 5, meeting: false, busy: false }, s).dim).toBe(0);
        expect(p.snooze(new Date("2026-12-08T01:10:00"), s)).toBe(true);
        expect(p.snooze(new Date("2026-12-08T01:11:00"), s)).toBe(false);
        expect(p.snoozesLeft(new Date("2026-12-08T01:11:00"), s)).toBe(0);
        // two snoozes: the last step comes 30 minutes later than 01:30
        const { steps } = night(p, s, "2026-12-08T01:11:00", "2026-12-08T02:30:00");
        expect(steps.map((x) => [x.at, x.tick.step])).toEqual([["02:00", "last"]]);
    });

    it("「今晚别管我」 stops tonight only, and the night is summed up the next day", () => {
        const p = new BedtimePlanner();
        const s = bed();
        p.setSkip(new Date("2026-12-07T22:00:00"), s, true);
        expect(night(p, s, "2026-12-07T23:50:00", "2026-12-08T02:00:00").steps).toEqual([]);
        expect(p.skipped(new Date("2026-12-08T01:00:00"), s)).toBe(true);
        // the next evening: a fresh night, and a summary of the last one
        const next = night(p, s, "2026-12-08T23:50:00", "2026-12-09T00:01:00");
        expect(next.steps[0]!.tick.ended).toMatchObject({ night: "2026-12-07", skip: true, nudges: 0 });
        expect(next.steps[0]!.tick.ended!.lastActive).toBe(new Date("2026-12-08T01:59:30").getTime() - 5000);
        expect(next.steps.map((x) => x.tick.step).filter(Boolean)).toEqual(["soon"]);
    });

    it("turning it off forgets the night", () => {
        const p = new BedtimePlanner();
        night(p, bed(), "2026-12-07T23:50:00", "2026-12-08T00:55:00");
        const off = p.tick({ now: new Date("2026-12-08T00:56:00"), idleSec: 5, meeting: false, busy: false }, bed({ enabled: false }));
        expect(off).toMatchObject({ step: null, dim: 0 });
        expect(p.state).toBeNull();
    });
});

describe("focus and getting up", () => {
    const tick = (b: BreakPlanner, t: string, idleSec = 5, extra: Partial<Parameters<BreakPlanner["tick"]>[0]> = {}) =>
        b.tick({ now: new Date(t), idleSec, sitMinutes: 90, meeting: false, busy: false, night: false, ...extra });

    it("calls you when focus time is up, unless you already stepped away", () => {
        const b = new BreakPlanner();
        b.startFocus(25, new Date("2026-12-07T10:00:00"));
        expect(b.focusing(new Date("2026-12-07T10:10:00"))).not.toBeNull();
        expect(tick(b, "2026-12-07T10:10:00").focusEnded).toBeNull();
        expect(tick(b, "2026-12-07T10:25:00", 5, { busy: true }).focusEnded).toBeNull(); // waits for her to finish
        expect(tick(b, "2026-12-07T10:25:30").focusEnded).toMatchObject({ minutes: 25 });
        expect(tick(b, "2026-12-07T10:26:00").focusEnded).toBeNull();

        const away = new BreakPlanner();
        away.startFocus(25, new Date("2026-12-07T10:00:00"));
        expect(tick(away, "2026-12-07T10:25:00", 600).focusEnded).toBeNull();
        expect(tick(away, "2026-12-07T10:30:00").focusEnded).toBeNull();
    });

    it("focus can be paused (the time left stays), go on, start again from its full length, or get more minutes", () => {
        const b = new BreakPlanner();
        b.startFocus(25, new Date("2026-12-07T10:00:00"));
        expect(b.controlFocus("pause", new Date("2026-12-07T10:10:00"))).toBe(true);
        expect(b.controlFocus("pause", new Date("2026-12-07T10:11:00"))).toBe(false);
        // paused long past its end: still focus time, still 15 minutes left, and nothing is announced
        expect(b.focusing(new Date("2026-12-07T11:00:00"))).not.toBeNull();
        expect(b.focusLeft(new Date("2026-12-07T11:00:00"))).toBe(15 * 60_000);
        expect(tick(b, "2026-12-07T11:00:00").focusEnded).toBeNull();
        expect(b.controlFocus("resume", new Date("2026-12-07T11:00:00"))).toBe(true);
        expect(b.focusLeft(new Date("2026-12-07T11:05:00"))).toBe(10 * 60_000);
        expect(b.controlFocus("extend", new Date("2026-12-07T11:05:00"), 5)).toBe(true);
        expect(b.focusing(new Date("2026-12-07T11:05:00"))).toMatchObject({ minutes: 30 });
        expect(b.focusLeft(new Date("2026-12-07T11:05:00"))).toBe(15 * 60_000);
        expect(tick(b, "2026-12-07T11:19:30").focusEnded).toBeNull();
        expect(tick(b, "2026-12-07T11:20:00").focusEnded).toMatchObject({ minutes: 30 });

        const again = new BreakPlanner();
        again.startFocus(50, new Date("2026-12-07T10:00:00"));
        again.controlFocus("pause", new Date("2026-12-07T10:20:00"));
        expect(again.controlFocus("restart", new Date("2026-12-07T10:30:00"))).toBe(true);
        expect(again.focusLeft(new Date("2026-12-07T10:30:00"))).toBe(50 * 60_000);
        // nothing running: nothing to do
        expect(new BreakPlanner().controlFocus("pause", new Date("2026-12-07T10:00:00"))).toBe(false);
    });

    it("focus is set to the second, from a minute to four hours; counting up runs until it is ended", () => {
        const b = new BreakPlanner();
        expect(b.startFocus(25.508, new Date("2026-12-07T10:00:00")).minutes).toBeCloseTo(25.5, 6);
        expect(b.startFocus(0.2, new Date("2026-12-07T10:00:00")).minutes).toBe(1);
        expect(b.startFocus(999, new Date("2026-12-07T10:00:00")).minutes).toBe(240);
        const up = b.startFocus(0, new Date("2026-12-07T10:00:00"), true);
        expect(up).toMatchObject({ open: true, minutes: 240 });
        expect(b.controlFocus("extend", new Date("2026-12-07T10:10:00"), 5)).toBe(false);
        expect(tick(b, "2026-12-07T13:59:30").focusEnded).toBeNull();
        expect(b.focusing(new Date("2026-12-07T13:59:30"))).not.toBeNull();
    });

    it("ending focus by hand says nothing", () => {
        const b = new BreakPlanner();
        b.startFocus(50, new Date("2026-12-07T10:00:00"));
        expect(b.endFocus()).toBe(true);
        expect(tick(b, "2026-12-07T11:00:00").focusEnded).toBeNull();
    });

    it("tells you to get up after 90 minutes without a break, and again after another 90", () => {
        const b = new BreakPlanner();
        const said: string[] = [];
        for (let t = new Date("2026-12-07T09:00:00").getTime(); t < new Date("2026-12-07T13:00:00").getTime(); t += 30_000) {
            const d = new Date(t);
            const r = b.tick({ now: d, idleSec: 5, sitMinutes: 90, meeting: false, busy: false, night: false });
            if (r.sit !== null) said.push(`${d.getHours()}:${String(d.getMinutes()).padStart(2, "0")} ${r.sit}`);
        }
        expect(said).toEqual(["10:30 90", "12:00 180"]);
    });

    it("a five-minute break starts the count again; off, at night and while focusing it says nothing", () => {
        const b = new BreakPlanner();
        // at the computer from 9:00, away 10:00 to 10:07, then back
        const said: string[] = [];
        for (let t = new Date("2026-12-07T09:00:00").getTime(); t < new Date("2026-12-07T11:40:00").getTime(); t += 30_000) {
            const d = new Date(t);
            const away = d >= new Date("2026-12-07T10:00:00") && d < new Date("2026-12-07T10:07:00");
            const idle = away ? (t - new Date("2026-12-07T10:00:00").getTime()) / 1000 : 5;
            const r = b.tick({ now: d, idleSec: idle, sitMinutes: 90, meeting: false, busy: false, night: false });
            if (r.sit !== null) said.push(`${d.getHours()}:${String(d.getMinutes()).padStart(2, "0")} ${r.sit}`);
        }
        expect(said).toEqual(["11:37 90"]);

        const sits = (b2: BreakPlanner, extra: Partial<Parameters<BreakPlanner["tick"]>[0]>): number[] => {
            const out: number[] = [];
            for (let t = new Date("2026-12-07T09:00:00").getTime(); t < new Date("2026-12-07T11:00:00").getTime(); t += 30_000) {
                const r = b2.tick({ now: new Date(t), idleSec: 5, sitMinutes: 90, meeting: false, busy: false, night: false, ...extra });
                if (r.sit !== null) out.push(r.sit);
            }
            return out;
        };
        expect(sits(new BreakPlanner(), {})).toEqual([90]);
        expect(sits(new BreakPlanner(), { sitMinutes: 0 })).toEqual([]);
        expect(sits(new BreakPlanner(), { night: true })).toEqual([]);
        expect(sits(new BreakPlanner(), { meeting: true })).toEqual([]);
        const focus = new BreakPlanner();
        focus.startFocus(150, new Date("2026-12-07T09:00:00"));
        expect(sits(focus, {})).toEqual([]);
    });
});

describe("reminders", () => {
    it("keeps them in a file, refuses past times and duplicates, and comes due in order", () => {
        const dir = mkdtempSync(join(tmpdir(), "phrolova-life-"));
        const file = join(dir, "提醒.json");
        const now = new Date("2026-12-07T10:00:00");
        const book = new ReminderBook(file);
        expect(book.add("remind", "2026-12-07T15:00", "交作业", now)).not.toBeNull();
        expect(book.add("remind", "2026-12-07T15:00", "交作业。", now)).toBeNull();
        expect(book.add("ask", "2026-12-07T12:00", "面试怎么样", now)).not.toBeNull();
        expect(book.add("remind", "2026-12-06T15:00", "昨天的事", now)).toBeNull();
        expect(book.pending().map((r) => r.text)).toEqual(["面试怎么样", "交作业"]);
        expect(book.due(new Date("2026-12-07T13:00:00")).map((r) => r.text)).toEqual(["面试怎么样"]);
        book.markFired(book.pending()[0]!.id, new Date("2026-12-07T13:00:00"));
        const again = new ReminderBook(file);
        expect(again.pending().map((r) => r.text)).toEqual(["交作业"]);
        expect(JSON.parse(readFileSync(file, "utf8")).reminders).toHaveLength(2);
        expect(again.remove(again.pending()[0]!.id, now)).toBe(true);
        expect(again.pending()).toEqual([]);
    });

    it("reads dates with or without a year", () => {
        const now = new Date("2026-12-07T10:00:00");
        expect(cleanDateTime("2026-12-08 15:00", now)).toBe("2026-12-08T15:00");
        expect(cleanDateTime("12-08 9:05", now)).toBe("2026-12-08T09:05");
        expect(cleanDateTime("2026-02-30 15:00", now)).toBeNull();
    });
});

describe("life settings", () => {
    it("fills in what is missing and drops what is not allowed", () => {
        expect(normalizeLife(undefined)).toEqual(DEFAULT_LIFE);
        const n = normalizeLife({ bedtime: { enabled: true, level: "loud", weekday: "0:45", weekend: "25:99", quietApps: ["zoom.us", " zoom.us ", 3] }, sitMinutes: 999, teasing: "open" });
        expect(n.bedtime).toEqual({ enabled: true, level: "serious", weekday: "00:45", weekend: "01:30", quietApps: ["zoom.us"] });
        expect(n.sitMinutes).toBe(240);
        expect(n.teasing).toBe("open");
        expect(n.reminders).toBe(true);
    });
});
