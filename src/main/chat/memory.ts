// Her memory, kept as plain files the user can open and edit:
//   人设卡.md                 the character card (from the default; a newer default replaces it only if
//                             the user never edited it, otherwise it is put beside it as 人设卡（新版）.md)
//   关于你.md                 what she knows, guesses and doubts about the user, rewritten after each conversation
//   我们的关系.md             where the relationship stands, and why
//   我的心事.md               what is on her own mind: things to ask, things she worries about
//   她的过去/                 her own story, shipped with the program: 总览.md is always in mind, the other
//                             entries come to mind when what is said touches their keywords
//   日记/YYYY-MM-DD.md        her diary, one file per day
//   聊天记录/YYYY-MM-DD.jsonl  every line said, never rewritten
//   备份/                     the previous version of a file each time memory is reorganised
// A "day" starts at 4 AM local time, so a late-night chat belongs to the evening before.
import { createHash } from "node:crypto";
import { appendFileSync, copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import type { LogEntry } from "../../shared/chat";
import { rankDocuments } from "./search";

export const FILES = {
    persona: "人设卡.md",
    profile: "关于你.md",
    relationship: "我们的关系.md",
    thoughts: "我的心事.md",
    pastDir: "她的过去",
    pastOverview: "总览.md",
    diaryDir: "日记",
    logDir: "聊天记录",
    backupDir: "备份",
    state: ".state.json"
} as const;

export const DEFAULT_PROFILE = [
    "# 关于你",
    "",
    "（弗洛洛每次聊完会整理这里，你也可以直接改。写进「确定的」的话她会当真。）",
    "",
    "## 确定的",
    "",
    "- 还不知道你的名字。",
    "",
    "## 我猜的",
    "",
    "## 存疑的",
    ""
].join("\n");
export const DEFAULT_RELATIONSHIP =
    "# 我们的关系\n\n初识。她刚来到这台电脑上，对你还很陌生：客气，保持距离，不轻易说起自己的事。\n";
export const DEFAULT_THOUGHTS = [
    "# 我的心事",
    "",
    "（弗洛洛自己的心思：想问你的事、放在心上的事、没说出口的感受。她每次聊完会改写这里。）",
    "",
    "- 这台电脑的主人是个什么样的人？",
    ""
].join("\n");

/**
 * Hashes of character cards that earlier versions wrote. A 人设卡.md that still matches one of them was
 * never edited, so it is safe to replace with the current default.
 */
export const LEGACY_PERSONA_HASHES = ["4c062d191956fa54", "f26c580c29fee989"];

/** Short hash of a text file, ignoring line endings and surrounding whitespace */
export function contentHash(text: string): string {
    return createHash("sha256").update(text.replace(/\r\n/g, "\n").trim(), "utf8").digest("hex").slice(0, 16);
}

/** What an entry of her past is matched on: its name, title and 关键词 line, or all of it without one */
export function pastIndexText(id: string, text: string): string {
    const keywords = text.match(/^\s*关键词[:：](.*)$/m)?.[1];
    if (!keywords) return `${id}\n${text}`;
    const title = text.match(/^#\s*(.*)$/m)?.[1] ?? "";
    return `${id}\n${title}\n${keywords}`;
}

/** "人设卡.md" -> "人设卡（新版）.md" */
export function newerName(rel: string): string {
    return rel.replace(/(\.md)?$/, "（新版）$1");
}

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
    /** Files that come from the program: hash of the version last written, so an unedited one can be updated */
    managed?: Record<string, string>;
    /** Hash of the newer version last put beside a file the user had edited, so it is offered only once */
    offered?: Record<string, string>;
}

export type ManagedOutcome = "created" | "unchanged" | "updated" | "offered" | "kept";

export class MemoryStore {
    private readonly legacyPersonaHashes: string[];
    private readonly past: Record<string, string>;

    constructor(
        readonly dir: string,
        private readonly defaultPersona: string,
        private readonly now: () => Date = () => new Date(),
        opts: {
            /** Character cards that earlier versions wrote (default: the real ones) */
            legacyPersonaHashes?: string[];
            /** Her past as the program ships it: file name -> text */
            past?: Record<string, string>;
        } = {}
    ) {
        this.legacyPersonaHashes = opts.legacyPersonaHashes ?? LEGACY_PERSONA_HASHES;
        this.past = opts.past ?? {};
    }

    /** Creates the folder and the starting files that are missing, and brings an unedited character card up to date */
    ensure(): void {
        for (const sub of [FILES.diaryDir, FILES.logDir, FILES.backupDir]) mkdirSync(join(this.dir, sub), { recursive: true });
        this.syncManaged(FILES.persona, this.defaultPersona, this.legacyPersonaHashes);
        this.writeIfMissing(FILES.profile, DEFAULT_PROFILE);
        this.writeIfMissing(FILES.relationship, DEFAULT_RELATIONSHIP);
        this.writeIfMissing(FILES.thoughts, DEFAULT_THOUGHTS);
        for (const [name, text] of Object.entries(this.past)) this.syncManaged(join(FILES.pastDir, name), text);
    }

    /**
     * Keeps a file that the program ships (the character card, her past) in step with the program's version
     * without ever overwriting the user's edits:
     * - missing: written;
     * - still what the program last wrote (or an older shipped version): replaced, the old one kept in 备份/;
     * - edited by the user: left alone, and the new version is put beside it as 「…（新版）.md」, once.
     */
    syncManaged(rel: string, text: string, legacyHashes: string[] = []): ManagedOutcome {
        const state = this.readState();
        const managed = { ...state.managed };
        const offered = { ...state.offered };
        const want = contentHash(text);
        const current = this.read(rel);
        let outcome: ManagedOutcome;
        if (current === null) {
            mkdirSync(dirname(join(this.dir, rel)), { recursive: true });
            writeFileSync(join(this.dir, rel), text, "utf8");
            outcome = "created";
        } else {
            const have = contentHash(current);
            if (have === want) outcome = "unchanged";
            else if (have === managed[rel] || legacyHashes.includes(have)) {
                this.replace(rel, text);
                outcome = "updated";
            } else if (offered[rel] === want) outcome = "kept";
            else {
                writeFileSync(join(this.dir, newerName(rel)), text, "utf8");
                offered[rel] = want;
                outcome = "offered";
            }
        }
        if (outcome !== "offered" && outcome !== "kept") {
            managed[rel] = want;
            delete offered[rel];
        }
        this.writeState({ ...this.readState(), managed, offered });
        return outcome;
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
    readThoughts(): string {
        return this.read(FILES.thoughts) ?? DEFAULT_THOUGHTS;
    }
    writeThoughts(text: string): void {
        this.replace(FILES.thoughts, text);
    }

    // ---- her past ----

    /** 她的过去/总览.md, or null when there is none */
    readPastOverview(): string | null {
        const text = this.read(join(FILES.pastDir, FILES.pastOverview));
        return text?.trim() ? text : null;
    }

    /** Every entry of her past but the overview (and not the 「（新版）」 copies offered beside edited ones) */
    listPastEntries(): { id: string; text: string }[] {
        let names: string[];
        try {
            names = readdirSync(join(this.dir, FILES.pastDir));
        } catch {
            return [];
        }
        return names
            .filter((n) => n.endsWith(".md") && n !== FILES.pastOverview && !n.includes("（新版）"))
            .sort()
            .map((n) => ({ id: n.slice(0, -3), text: this.read(join(FILES.pastDir, n)) ?? "" }))
            .filter((e) => e.text.trim());
    }

    /**
     * Entries of her past that what was said touches. Matched on each entry's title and 关键词 line
     * (the whole text when it has none), so a passing word in a long entry doesn't bring it up.
     */
    searchPast(query: string, opts: { exclude: Set<string>; limit: number }): { id: string; text: string }[] {
        const entries = this.listPastEntries().filter((e) => !opts.exclude.has(e.id));
        const index = entries.map((e) => ({ id: e.id, text: pastIndexText(e.id, e.text), entry: e }));
        return rankDocuments(query, index, opts.limit).map((d) => d.entry);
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
        mkdirSync(dirname(p), { recursive: true });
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
