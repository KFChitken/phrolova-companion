import { mkdtempSync } from "node:fs";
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
        a.add(1);
        day = "2026-12-01";
        a.add(0.25);
        a.add(0.5);
        a.add(-3); // ignored
        expect(a.todayUsd()).toBeCloseTo(0.75);
        expect(a.monthUsd()).toBeCloseTo(0.75);
        const b = new UsageLedger(file, () => day);
        expect(b.todayUsd()).toBeCloseTo(0.75);
        day = "2026-12-02";
        expect(b.todayUsd()).toBe(0);
        expect(b.monthUsd()).toBeCloseTo(0.75);
    });
});
