// Her own little book of what she did (see shared/doings.ts): one file a day in her memory folder,
//   她做过的事/YYYY-MM-DD.jsonl   a line per thing (walked over, said a line, wrote her score in the study …)
// written by the program, never rewritten. Her next message is told what is new since her last reply; her diary
// gets everything since memory was last reorganised.
import { appendFileSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { type Doing, doingsDiary, doingsLines, isDoing } from "../../shared/doings";
import { dayKey, shiftDay } from "./memory";

export const DOINGS_DIR = "她做过的事";

export class DoingsBook {
    constructor(
        /** Her memory folder */
        private readonly dir: string,
        private readonly now: () => Date = () => new Date()
    ) {}

    /** Something she did just now */
    note(d: Omit<Doing, "t">): void {
        if (!d.text.trim()) return;
        const t = this.now().toISOString();
        try {
            mkdirSync(join(this.dir, DOINGS_DIR), { recursive: true });
            appendFileSync(join(this.dir, DOINGS_DIR, `${dayKey(new Date(t))}.jsonl`), JSON.stringify({ t, ...d }) + "\n", "utf8");
        } catch (err) {
            console.warn(`[她做过的事] 写不进去：${(err as Error).message}`);
        }
    }

    /** What she did after `from` (ISO; null: today and yesterday), oldest first */
    since(from: string | null): Doing[] {
        const today = dayKey(this.now());
        const fromDay = from ? dayKey(new Date(from)) : shiftDay(today, 1);
        let days: string[];
        try {
            days = readdirSync(join(this.dir, DOINGS_DIR))
                .filter((f) => /^\d{4}-\d{2}-\d{2}\.jsonl$/.test(f))
                .map((f) => f.slice(0, 10))
                .filter((d) => d >= fromDay && d <= today)
                .sort();
        } catch {
            return [];
        }
        const out: Doing[] = [];
        for (const day of days) {
            let raw = "";
            try {
                raw = readFileSync(join(this.dir, DOINGS_DIR, `${day}.jsonl`), "utf8");
            } catch {
                continue;
            }
            for (const line of raw.split("\n")) {
                if (!line.trim()) continue;
                try {
                    const d: unknown = JSON.parse(line);
                    if (isDoing(d) && (!from || d.t > from)) out.push(d);
                } catch {
                    // a line broken by hand: skipped
                }
            }
        }
        return out.sort((a, b) => (a.t < b.t ? -1 : a.t > b.t ? 1 : 0));
    }

    /** For her next message (see doingsLines): `since` her last reply, the rest after `upTo` (memory's last fold) */
    lines(since: string | null, upTo: string | null): string[] {
        // today's only: what she did before 4 AM is yesterday, and in her diary or about to be
        const dayStart = this.dayStart();
        const from = upTo && upTo > dayStart ? upTo : dayStart;
        return doingsLines(this.since(from), since && since > from ? since : from, from);
    }

    /** For her diary: everything since `upTo` */
    diary(upTo: string | null): string {
        return doingsDiary(this.since(upTo), upTo);
    }

    /** When her day began (4 AM), as ISO */
    private dayStart(): string {
        const now = this.now();
        const [y, m, d] = dayKey(now).split("-").map(Number);
        return new Date(y!, m! - 1, d!, 4).toISOString();
    }
}
