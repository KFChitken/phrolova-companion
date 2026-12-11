// Lines said on the phone while the Mac was away come back by id: a phone that didn't hear the answer sends
// them again, and they are kept once. The ids last seen are kept in userData/phone-offline-seen.json.
import { existsSync, readFileSync, writeFileSync } from "node:fs";

import type { OfflineTurn } from "../../shared/offline.ts";

/** Ids remembered at most (a phone hands back at most a few hundred lines at a time) */
const KEEP = 4000;

export class HandedBack {
    private ids: string[] | null = null;

    constructor(
        private readonly file: string,
        private readonly keep = KEEP
    ) {}

    private load(): string[] {
        if (this.ids) return this.ids;
        let ids: string[] = [];
        try {
            if (existsSync(this.file)) {
                const raw = JSON.parse(readFileSync(this.file, "utf8")) as unknown;
                if (Array.isArray(raw)) ids = raw.filter((x): x is string => typeof x === "string").slice(-this.keep);
            }
        } catch {
            // a damaged file: start again (at worst a line handed back twice shows twice)
        }
        this.ids = ids;
        return ids;
    }

    /** The lines not handed back before (and each once) */
    fresh(turns: readonly OfflineTurn[]): OfflineTurn[] {
        const seen = new Set(this.load());
        const out: OfflineTurn[] = [];
        for (const t of turns) {
            if (seen.has(t.id)) continue;
            seen.add(t.id);
            out.push(t);
        }
        return out;
    }

    /** These lines are in the conversation now */
    remember(turns: readonly OfflineTurn[]): void {
        if (!turns.length) return;
        const ids = this.load();
        ids.push(...turns.map((t) => t.id));
        if (ids.length > this.keep) ids.splice(0, ids.length - this.keep);
        try {
            writeFileSync(this.file, JSON.stringify(ids));
        } catch {
            // kept in memory for this run
        }
    }
}
