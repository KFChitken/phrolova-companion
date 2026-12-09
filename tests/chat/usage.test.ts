import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { costOf, UsageLedger } from "../../src/main/chat/usage";

describe("costOf", () => {
    it("prices each kind of token", () => {
        // 10K fresh input + 1K cache write + 100K cache read + 1K output on Sonnet 5.5
        const usd = costOf("claude-sonnet-5-5", { input: 10_000, cacheWrite: 1_000, cacheRead: 100_000, output: 1_000 });
        expect(usd).toBeCloseTo(0.02 + 0.0025 + 0.01 + 0.01, 6);
        expect(costOf("claude-opus-5-5", { input: 1_000_000, cacheWrite: 0, cacheRead: 0, output: 0 })).toBe(4);
        // Fable 5.2 for memory: twice Opus per token
        expect(costOf("claude-fable-5-2", { input: 1_000_000, cacheWrite: 0, cacheRead: 0, output: 1_000_000 })).toBe(48);
    });
});

describe("UsageLedger", () => {
    it("adds up today and this month, and remembers across restarts", () => {
        const file = join(mkdtempSync(join(tmpdir(), "phrolova-usage-")), "chat-usage.json");
        let day = "2026-11-30";
        const a = new UsageLedger(file, () => day);
        a.add(1, "reply");
        day = "2026-12-01";
        a.add(0.25, "reply");
        a.add(0.5, "memory");
        a.add(-3, "reply"); // ignored
        expect(a.todayUsd()).toBeCloseTo(0.75);
        expect(a.monthUsd()).toBeCloseTo(0.75);
        const b = new UsageLedger(file, () => day);
        expect(b.todayUsd()).toBeCloseTo(0.75);
        day = "2026-12-02";
        expect(b.todayUsd()).toBe(0);
        expect(b.monthUsd()).toBeCloseTo(0.75);
    });

    it("keeps each day's spending by purpose: calls, models, tokens and money", () => {
        const file = join(mkdtempSync(join(tmpdir(), "phrolova-usage-")), "chat-usage.json");
        const day = "2026-12-09";
        const a = new UsageLedger(file, () => day);
        const u = { input: 1000, cacheWrite: 20_000, cacheRead: 10_000, output: 300 };
        const usd = a.charge("reply", "claude-opus-5-5", u);
        expect(usd).toBeCloseTo((1000 * 4 + 20_000 * 5 + 10_000 * 0.2 + 300 * 20) / 1e6, 9);
        a.charge("reply", "claude-opus-5-5", u);
        a.charge("judge", "claude-haiku-5-5", { input: 15_000, cacheWrite: 0, cacheRead: 0, output: 40 });
        a.add(0.2, "outing", { model: "claude-sonnet-5-5", usage: { input: 60_000, cacheWrite: 0, cacheRead: 0, output: 3000 } });
        // her thoughts after the outing: same outing, no new call
        a.add(0.05, "outing", { model: "claude-opus-5-5", calls: 0 });
        const lines = new UsageLedger(file, () => day).breakdown();
        expect(lines.map((l) => l.purpose)).toEqual(["outing", "reply", "judge"]);
        const reply = lines.find((l) => l.purpose === "reply")!;
        expect(reply.calls).toBe(2);
        expect(reply.usd).toBeCloseTo(usd * 2, 9);
        expect(reply.models).toEqual({ "claude-opus-5-5": 2 });
        expect(reply.tokens).toEqual({ input: 2000, cacheWrite: 40_000, cacheRead: 20_000, output: 600 });
        const outing = lines.find((l) => l.purpose === "outing")!;
        expect(outing).toMatchObject({ calls: 1, models: { "claude-sonnet-5-5": 1 } });
        expect(outing.usd).toBeCloseTo(0.25, 9);
        // the daily total is still the sum of everything
        expect(a.todayUsd()).toBeCloseTo(lines.reduce((s, l) => s + l.usd, 0), 9);
    });

    it("reads a ledger written before purposes were kept, and keeps its totals", () => {
        const file = join(mkdtempSync(join(tmpdir(), "phrolova-usage-")), "chat-usage.json");
        writeFileSync(file, JSON.stringify({ days: { "2026-12-08": 5.25 } }), "utf8");
        let day = "2026-12-08";
        const a = new UsageLedger(file, () => day);
        expect(a.todayUsd()).toBeCloseTo(5.25);
        expect(a.breakdown()).toEqual([]);
        day = "2026-12-09";
        a.add(0.1, "memory", { model: "claude-opus-5-5" });
        const saved = JSON.parse(readFileSync(file, "utf8"));
        expect(saved.days).toEqual({ "2026-12-08": 5.25, "2026-12-09": 0.1 });
        expect(saved.purposes["2026-12-09"].memory.calls).toBe(1);
        expect(a.monthUsd()).toBeCloseTo(5.35);
    });
});
