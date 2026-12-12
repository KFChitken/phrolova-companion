import { describe, expect, it } from "vitest";

import { type ProactiveInput, ProactiveScheduler } from "../../src/main/chat/proactive";

const base = (now: string, idleSec: number, extra: Partial<ProactiveInput> = {}): ProactiveInput => ({
    now: new Date(now),
    idleSec,
    enabled: true,
    busy: false,
    lastChatAt: null,
    ...extra
});

/** The user keeps using the computer: one tick a minute from `from` up to (not including) `to` */
function activeBetween(s: ProactiveScheduler, from: string, to: string, extra: Partial<ProactiveInput> = {}): unknown[] {
    const out: unknown[] = [];
    for (let t = new Date(from).getTime(); t < new Date(to).getTime(); t += 60_000) {
        const d = s.tick({ ...base(new Date(t).toISOString(), 5), ...extra, now: new Date(t) });
        if (d) out.push(d);
    }
    return out;
}

describe("ProactiveScheduler", () => {
    it("greets once at startup", () => {
        const s = new ProactiveScheduler();
        expect(s.startup(base("2026-12-06T10:00:00", 5))).toEqual({ reason: "startup" });
        expect(s.startup(base("2026-12-06T10:00:00", 5))).toBeNull();
    });

    it("says something when the user comes back after 30+ minutes", () => {
        const s = new ProactiveScheduler();
        s.startup(base("2026-12-06T10:00:00", 5, { enabled: false }));
        expect(s.tick(base("2026-12-06T10:20:00", 1000))).toBeNull(); // away, not back yet
        const back = s.tick(base("2026-12-06T11:00:00", 10));
        expect(back?.reason).toBe("return");
        expect(back?.reason === "return" && back.awayMs).toBeGreaterThan(30 * 60_000);
    });

    it("does not come back for short breaks, while busy, or when turned off", () => {
        const s = new ProactiveScheduler();
        s.startup(base("2026-12-06T10:00:00", 0, { enabled: false }));
        expect(s.tick(base("2026-12-06T10:10:00", 5))).toBeNull(); // a 10-minute break
        expect(s.tick(base("2026-12-06T11:00:00", 5, { busy: true }))).toBeNull();
        expect(s.tick(base("2026-12-06T12:00:00", 5, { enabled: false }))).toBeNull();
        expect(s.tick(base("2026-12-06T14:00:00", 5))).toEqual({ reason: "return", awayMs: 2 * 3600_000 });
    });

    it("notices every return after 20+ minutes, whether she may speak or not (for her pre-made lines), once each", () => {
        const s = new ProactiveScheduler();
        s.startup(base("2026-12-06T10:00:00", 0, { enabled: false }));
        s.tick(base("2026-12-06T10:10:00", 5));
        expect(s.takeReturn()).toBeNull(); // a 10-minute break
        expect(s.tick(base("2026-12-06T10:40:00", 5, { enabled: false }))).toBeNull();
        expect(s.takeReturn()).toBe(30 * 60_000);
        expect(s.takeReturn()).toBeNull();
        // she greets live, and the return is still told (the caller skips her pre-made line then)
        expect(s.tick(base("2026-12-06T12:00:00", 5))?.reason).toBe("return");
        expect(s.takeReturn()).toBe(80 * 60_000);
        s.tick(base("2026-12-06T12:01:00", 5));
        expect(s.takeReturn()).toBeNull();
    });

    it("has no daily limit: every return after 30 minutes away gets her hello, 20 minutes apart at least", () => {
        const s = new ProactiveScheduler();
        s.startup(base("2026-12-06T08:00:00", 0));
        const said: string[] = [];
        for (let h = 9; h <= 20; h++) {
            // an hour at the computer, then 40 minutes away
            s.tick(base(`2026-12-06T${String(h).padStart(2, "0")}:00:00`, 5));
            const d = s.tick(base(`2026-12-06T${String(h).padStart(2, "0")}:40:00`, 5));
            if (d) said.push(d.reason);
        }
        expect(said).toHaveLength(12);
        expect(said.every((r) => r === "return")).toBe(true);
        // but never twice within 20 minutes
        const t = new ProactiveScheduler();
        expect(t.startup(base("2026-12-06T08:00:00", 3600))?.reason).toBe("startup"); // started while you were away
        expect(t.tick(base("2026-12-06T08:10:00", 5))).toBeNull(); // back 10 minutes later: too soon after her hello
    });

    it("speaks once after 1 AM if the user is still up and quiet", () => {
        const s = new ProactiveScheduler();
        s.startup(base("2026-12-06T23:30:00", 0, { enabled: false }));
        const talked = { lastChatAt: new Date("2026-12-07T01:00:00") };
        expect(activeBetween(s, "2026-12-06T23:31:00", "2026-12-07T01:00:00", { lastChatAt: new Date("2026-12-06T23:50:00") })).toEqual([]);
        // Just talked at 1:00: wait until it has been quiet for 20 minutes
        expect(activeBetween(s, "2026-12-07T01:00:00", "2026-12-07T01:20:00", talked)).toEqual([]);
        expect(activeBetween(s, "2026-12-07T01:20:00", "2026-12-07T03:00:00", talked)).toEqual([{ reason: "late_night" }]);
    });

    it("keeps 20 minutes between two openings", () => {
        const s = new ProactiveScheduler();
        expect(s.startup(base("2026-12-07T01:00:00", 0))).toEqual({ reason: "startup" });
        expect(activeBetween(s, "2026-12-07T01:01:00", "2026-12-07T01:20:00")).toEqual([]);
        expect(activeBetween(s, "2026-12-07T01:20:00", "2026-12-07T01:22:00")).toEqual([{ reason: "late_night" }]);
    });

    it("leaves the 1 AM line to bedtime when bedtime is on, and keeps quiet while you focus", () => {
        const s = new ProactiveScheduler();
        s.startup(base("2026-12-06T23:30:00", 0, { enabled: false }));
        expect(activeBetween(s, "2026-12-06T23:31:00", "2026-12-07T03:00:00", { lateNight: false })).toEqual([]);
        const f = new ProactiveScheduler();
        expect(f.startup(base("2026-12-06T10:00:00", 0, { quiet: true }))).toBeNull();
        expect(f.tick(base("2026-12-06T11:00:00", 5, { quiet: true }))).toBeNull();
    });
    it("time in her home with her is not time away, however still you sit there, nor is coming out of it", () => {
        const s = new ProactiveScheduler();
        s.startup(base("2026-12-06T10:00:00", 0, { enabled: false }));
        // in her home from 10:01, reading on paper: the computer untouched for 50 minutes
        for (let m = 1; m <= 50; m++) {
            const at = new Date(new Date("2026-12-06T10:00:00").getTime() + m * 60_000).toISOString();
            expect(s.tick(base(at, (m - 1) * 60, { withHer: true }))).toBeNull();
        }
        expect(s.takeReturn()).toBeNull();
        // out of her home to the desktop: not coming back
        expect(s.tick(base("2026-12-06T10:51:00", 5))).toBeNull();
        expect(s.takeReturn()).toBeNull();
    });

    it("away from her home (the screen locked, the computer asleep) is still away", () => {
        const s = new ProactiveScheduler();
        s.startup(base("2026-12-06T10:00:00", 0, { enabled: false }));
        expect(s.tick(base("2026-12-06T10:01:00", 5, { withHer: true }))).toBeNull();
        // the screen locked for 40 minutes: not with her
        expect(s.tick(base("2026-12-06T10:20:00", 19 * 60))).toBeNull();
        expect(s.tick(base("2026-12-06T10:41:00", 5, { withHer: true }))).toEqual({ reason: "return", awayMs: 40 * 60_000 - 5000 });
        // asleep with her home open: no ticks for an hour, so not time with her
        expect(s.tick(base("2026-12-06T11:42:00", 5, { withHer: true, enabled: false }))).toBeNull();
        expect(s.takeReturn()).toBe(61 * 60_000);
    });
});
