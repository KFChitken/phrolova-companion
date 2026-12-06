// Her memory, kept as plain files the user can open and edit:
//   人设卡.md                 the character card (written once from the default, then the user's)
//   关于你.md                 facts about the user, rewritten after each conversation
//   我们的关系.md             one paragraph on where the relationship stands
//   日记/YYYY-MM-DD.md        her diary, one file per day
//   聊天记录/YYYY-MM-DD.jsonl  every line said, never rewritten
//   备份/                     the previous version of a file each time memory is reorganised
// A "day" starts at 4 AM local time, so a late-night chat belongs to the evening before.
import { appendFileSync, copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import type { LogEntry } from "../../shared/chat";
import { rankDocuments } from "./search";

export const FILES = {
    persona: "人设卡.md",
    profile: "关于你.md",
    relationship: "我们的关系.md",
    diaryDir: "日记",
    logDir: "聊天记录",
    backupDir: "备份",
    state: ".state.json"
} as const;

export const DEFAULT_PROFILE = "# 关于你\n\n（弗洛洛每次聊完会整理这里，你也可以直接改。）\n\n- 还不知道你的名字。\n";
export const DEFAULT_RELATIONSHIP =
    "# 我们的关系\n\n初识。她刚来到这台电脑上，对你还很陌生：客气，保持距离，不轻易说起自己的事。\n";

const DAY_START_HOUR = 4;

/** The day a moment belongs to (local time, days start at 4 AM), as YYYY-MM-DD */
export function dayKey(date: Date): string {
    const d = new Date(date.getTime() - DAY_START_HOUR * 3600_000);
    const mm = String(d.getMonth() + 1).padStart(2, "0");
    const dd = String(d.getDate()).padStart(2, "0");
    return `${d.getFullYear()}-${mm}-${dd}`;
}

/** The day key `n` days before `day` */
export function shiftDay(day: string, n: number): string {
    const [y, m, d] = day.split("-").map(Number);
    const date = new Date(Date.UTC(y!, m! - 1, d! - n));
    return date.toISOString().slice(0, 10);
}

interface State {
    /** Log entries up to and including this ISO time have been folded into memory */
    consolidatedUpTo: string | null;
    /** How many times she spoke first on a day, for the daily limit */
    proactive?: { day: string; count: number };
}

export class MemoryStore {
    constructor(
        readonly dir: string,
        private readonly defaultPersona: string,
        private readonly now: () => Date = () => new Date()
    ) {}

    /** Creates the folder and the starting files that are missing */
    ensure(): void {
        for (const sub of [FILES.diaryDir, FILES.logDir, FILES.backupDir]) mkdirSync(join(this.dir, sub), { recursive: true });
        this.writeIfMissing(FILES.persona, this.defaultPersona);
        this.writeIfMissing(FILES.profile, DEFAULT_PROFILE);
        this.writeIfMissing(FILES.relationship, DEFAULT_RELATIONSHIP);
    }

    today(): string {
        return dayKey(this.now());
    }

    readPersona(): string {
        return this.read(FILES.persona) ?? this.defaultPersona;
    }
    readProfile(): string {
        return this.read(FILES.profile) ?? DEFAULT_PROFILE;
    }
    readRelationship(): string {
        return this.read(FILES.relationship) ?? DEFAULT_RELATIONSHIP;
    }
    writeProfile(text: string): void {
        this.replace(FILES.profile, text);
    }
    writeRelationship(text: string): void {
        this.replace(FILES.relationship, text);
    }

    // ---- diary ----

    readDiary(day: string): string | null {
        return this.read(join(FILES.diaryDir, `${day}.md`));
    }
    writeDiary(day: string, text: string): void {
        this.replace(join(FILES.diaryDir, `${day}.md`), text);
    }
    listDiaryDays(): string[] {
        return this.listDays(FILES.diaryDir, ".md");
    }

    /** Diaries from the last `days` days (today included), oldest first */
    recentDiaries(days = 7): { day: string; text: string }[] {
        const from = shiftDay(this.today(), days - 1);
        return this.listDiaryDays()
            .filter((d) => d >= from)
            .map((day) => ({ day, text: this.readDiary(day) ?? "" }))
            .filter((d) => d.text.trim());
    }

    /** Older diaries that share the most words with `query` */
    searchDiaries(query: string, opts: { exclude: Set<string>; limit: number }): { day: string; text: string }[] {
        const docs = this.listDiaryDays()
            .filter((day) => !opts.exclude.has(day))
            .map((day) => ({ id: day, text: this.readDiary(day) ?? "" }));
        return rankDocuments(query, docs, opts.limit).map((d) => ({ day: d.id, text: d.text }));
    }

    // ---- chat log ----

    appendLog(entry: LogEntry): void {
        const day = dayKey(new Date(entry.t));
        mkdirSync(join(this.dir, FILES.logDir), { recursive: true });
        appendFileSync(join(this.dir, FILES.logDir, `${day}.jsonl`), JSON.stringify(entry) + "\n", "utf8");
    }

    readLog(day: string): LogEntry[] {
        const raw = this.read(join(FILES.logDir, `${day}.jsonl`));
        if (!raw) return [];
        const out: LogEntry[] = [];
        for (const line of raw.split("\n")) {
            if (!line.trim()) continue;
            try {
                out.push(JSON.parse(line) as LogEntry);
            } catch {
                // A line the user broke by hand: skip it
            }
        }
        return out;
    }

    listLogDays(): string[] {
        return this.listDays(FILES.logDir, ".jsonl");
    }

    /** The last `turns` user/assistant lines across recent days, oldest first */
    recentLog(turns: number): LogEntry[] {
        const out: LogEntry[] = [];
        const days = this.listLogDays().reverse();
        for (const day of days) {
            const entries = this.readLog(day).filter((e) => e.role !== "event");
            out.unshift(...entries);
            if (out.length >= turns) break;
        }
        return out.slice(-turns);
    }

    // ---- what has been folded into memory ----

    /** Log entries not yet folded into memory, oldest first */
    unconsolidated(): LogEntry[] {
        const upTo = this.readState().consolidatedUpTo;
        const fromDay = upTo ? dayKey(new Date(upTo)) : null;
        const out: LogEntry[] = [];
        for (const day of this.listLogDays()) {
            if (fromDay && day < fromDay) continue;
            for (const e of this.readLog(day)) if (!upTo || e.t > upTo) out.push(e);
        }
        return out;
    }

    markConsolidated(upTo: string): void {
        const state = this.readState();
        if (state.consolidatedUpTo && state.consolidatedUpTo >= upTo) return;
        this.writeState({ ...state, consolidatedUpTo: upTo });
    }

    /** Times she spoke first today */
    proactiveCount(): number {
        const p = this.readState().proactive;
        return p && p.day === this.today() ? p.count : 0;
    }

    bumpProactive(): void {
        const state = this.readState();
        this.writeState({ ...state, proactive: { day: this.today(), count: this.proactiveCount() + 1 } });
    }

    // ---- helpers ----

    private readState(): State {
        try {
            return { consolidatedUpTo: null, ...(JSON.parse(readFileSync(join(this.dir, FILES.state), "utf8")) as Partial<State>) };
        } catch {
            return { consolidatedUpTo: null };
        }
    }

    private writeState(state: State): void {
        mkdirSync(this.dir, { recursive: true });
        writeFileSync(join(this.dir, FILES.state), JSON.stringify(state, null, 2), "utf8");
    }

    private read(rel: string): string | null {
        try {
            return readFileSync(join(this.dir, rel), "utf8");
        } catch {
            return null;
        }
    }

    private writeIfMissing(rel: string, text: string): void {
        const p = join(this.dir, rel);
        if (!existsSync(p)) writeFileSync(p, text, "utf8");
    }

    /** Writes a file, first keeping the old version in 备份/ */
    private replace(rel: string, text: string): void {
        const p = join(this.dir, rel);
        if (existsSync(p)) {
            if (readFileSync(p, "utf8") === text) return;
            const stamp = this.now().toISOString().replace(/[:.]/g, "-");
            const name = rel.replace(/[\\/]/g, "_").replace(/\.(md|jsonl)$/, "");
            mkdirSync(join(this.dir, FILES.backupDir), { recursive: true });
            let backup = join(this.dir, FILES.backupDir, `${name}-${stamp}.md`);
            for (let i = 2; existsSync(backup); i++) backup = join(this.dir, FILES.backupDir, `${name}-${stamp}-${i}.md`);
            copyFileSync(p, backup);
        }
        mkdirSync(join(p, ".."), { recursive: true });
        writeFileSync(p, text, "utf8");
    }

    private listDays(sub: string, ext: string): string[] {
        try {
            return readdirSync(join(this.dir, sub))
                .filter((f) => f.endsWith(ext) && /^\d{4}-\d{2}-\d{2}/.test(f))
                .map((f) => f.slice(0, -ext.length))
                .sort();
        } catch {
            return [];
        }
    }
}
