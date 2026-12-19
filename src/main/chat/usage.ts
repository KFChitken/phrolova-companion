// What talking to her costs: prices per model, and a small ledger of what was spent each day,
// so the daily cap can stop calls and the settings can show the month's total and what today's money went on.
import { readFileSync, writeFileSync } from "node:fs";

import { type ModelId, SPEND_PURPOSES, type SpendLine, type SpendPurpose } from "../../shared/chat";

interface Price {
    input: number;
    /** Writing the cache for five minutes */
    cacheWrite: number;
    /** Writing it for an hour (Claude: twice the input price); models without one keep everything five minutes */
    cacheWrite1h?: number;
    cacheRead: number;
    output: number;
}

/**
 * USD per million tokens (prompts of 100K tokens or fewer, which is always the case here). 阿里云百炼: the international
 * site's Singapore prices (2026-12); writing the cache costs 125% of input there and reading it 10%. Qwen3.7-Flash is
 * dearer once a prompt passes 32K tokens: `above` holds that price.
 */
export const PRICES: Record<ModelId, Price & { above?: Price & { tokens: number } }> = {
    "claude-sonnet-5-5": { input: 2, cacheWrite: 2.5, cacheWrite1h: 4, cacheRead: 0.1, output: 10 },
    "claude-opus-5-5": { input: 4, cacheWrite: 5, cacheWrite1h: 8, cacheRead: 0.2, output: 20 },
    "claude-haiku-5-5": { input: 0.1, cacheWrite: 0.125, cacheWrite1h: 0.2, cacheRead: 0.01, output: 0.5 },
    "claude-fable-5-2": { input: 8, cacheWrite: 10, cacheWrite1h: 16, cacheRead: 0.2, output: 40 },
    "qwen3.7-plus": { input: 0.4, cacheWrite: 0.5, cacheRead: 0.04, output: 1.6 },
    "qwen3.7-flash": {
        input: 0.03,
        cacheWrite: 0.0375,
        cacheRead: 0.003,
        output: 0.13,
        above: { tokens: 32_000, input: 0.1, cacheWrite: 0.125, cacheRead: 0.01, output: 0.4 }
    },
    "kimi-k3.1-pro": { input: 2, cacheWrite: 2, cacheRead: 0.2, output: 10 }
};

export interface TokenUsage {
    input: number;
    /** Tokens written to the cache, both kinds */
    cacheWrite: number;
    /** Of those, the ones kept for an hour (her lines from the game); absent when there were none */
    cacheWrite1h?: number;
    cacheRead: number;
    output: number;
}

export function costOf(model: ModelId, u: TokenUsage): number {
    const base = PRICES[model];
    // usage summed over several requests counts as one big prompt here: a little high, never low
    const p = base.above && u.input + u.cacheWrite + u.cacheRead > base.above.tokens ? base.above : base;
    const hour = Math.min(u.cacheWrite1h ?? 0, u.cacheWrite);
    const writes = (u.cacheWrite - hour) * p.cacheWrite + hour * (p.cacheWrite1h ?? p.cacheWrite);
    return (u.input * p.input + writes + u.cacheRead * p.cacheRead + u.output * p.output) / 1_000_000;
}

/** Days of the by-purpose breakdown kept in the file (the daily totals are kept for good) */
const KEEP_PURPOSE_DAYS = 62;

type PurposeEntry = Omit<SpendLine, "purpose">;

interface LedgerFile {
    /** USD spent per day (YYYY-MM-DD, the same 4 AM day as the memory files) */
    days: Record<string, number>;
    /** The same money by what it was for, per day (files from before 2026-12-09 have none) */
    purposes?: Record<string, Partial<Record<SpendPurpose, PurposeEntry>>>;
}

export interface SpendDetail {
    model?: ModelId;
    usage?: TokenUsage;
    /** Calls this counts as (default 1; 0 for a second request that belongs to a call already counted) */
    calls?: number;
}

const isPurpose = (p: string): p is SpendPurpose => SPEND_PURPOSES.some((x) => x.id === p);

export class UsageLedger {
    private data: LedgerFile = { days: {}, purposes: {} };

    constructor(
        private readonly file: string,
        private readonly today: () => string
    ) {
        try {
            const parsed = JSON.parse(readFileSync(file, "utf8")) as Partial<LedgerFile>;
            if (parsed.days && typeof parsed.days === "object") this.data.days = parsed.days;
            if (parsed.purposes && typeof parsed.purposes === "object") this.data.purposes = parsed.purposes;
        } catch {
            // No ledger yet
        }
    }

    /** Adds money spent, and what it was for */
    add(usd: number, purpose: SpendPurpose, detail: SpendDetail = {}): void {
        if (!(usd > 0)) return;
        const day = this.today();
        this.data.days[day] = (this.data.days[day] ?? 0) + usd;
        const purposes = (this.data.purposes ??= {});
        const byPurpose = (purposes[day] ??= {});
        const e = (byPurpose[purpose] ??= { calls: 0, usd: 0, models: {}, tokens: { input: 0, cacheWrite: 0, cacheRead: 0, output: 0 } });
        const calls = detail.calls ?? 1;
        e.calls += calls;
        e.usd += usd;
        if (detail.model && calls > 0) e.models[detail.model] = (e.models[detail.model] ?? 0) + calls;
        if (detail.usage) {
            e.tokens.input += detail.usage.input;
            e.tokens.cacheWrite += detail.usage.cacheWrite;
            e.tokens.cacheRead += detail.usage.cacheRead;
            e.tokens.output += detail.usage.output;
        }
        const old = Object.keys(purposes).sort().slice(0, -KEEP_PURPOSE_DAYS);
        for (const d of old) delete purposes[d];
        try {
            writeFileSync(this.file, JSON.stringify(this.data, null, 2), "utf8");
        } catch {
            // Losing a ledger write only makes the cap a little late
        }
    }

    /** Prices the tokens a call used and adds them; returns the cost */
    charge(purpose: SpendPurpose, model: ModelId, usage: TokenUsage, calls = 1): number {
        const usd = costOf(model, usage);
        this.add(usd, purpose, { model, usage, calls });
        return usd;
    }

    todayUsd(): number {
        return this.data.days[this.today()] ?? 0;
    }

    /** What one purpose has cost today */
    purposeUsd(purpose: SpendPurpose): number {
        return this.data.purposes?.[this.today()]?.[purpose]?.usd ?? 0;
    }

    monthUsd(): number {
        const month = this.today().slice(0, 7);
        return Object.entries(this.data.days)
            .filter(([d]) => d.startsWith(month))
            .reduce((sum, [, v]) => sum + v, 0);
    }

    /** A day's spending by purpose, biggest first */
    breakdown(day = this.today()): SpendLine[] {
        const byPurpose = this.data.purposes?.[day] ?? {};
        return Object.entries(byPurpose)
            .filter((entry): entry is [SpendPurpose, PurposeEntry] => isPurpose(entry[0]) && !!entry[1] && entry[1].usd > 0)
            .map(([purpose, e]) => ({ purpose, calls: e.calls, usd: e.usd, models: { ...e.models }, tokens: { ...e.tokens } }))
            .sort((a, b) => b.usd - a.usd);
    }
}
