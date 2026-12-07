// The promises she keeps: reminders you asked for, and things she means to ask you about later.
// Kept in her memory folder as 提醒.json, so you can see and edit them like her other notes.
import { readFileSync, writeFileSync } from "node:fs";

import { localDate, type Reminder } from "../../shared/life";

/** Never more than this many waiting at once (a reply that went wrong can't fill the list) */
export const MAX_PENDING = 40;
/** Reminders brought up longer ago than this are dropped from the file */
const KEEP_FIRED_MS = 14 * 24 * 3600_000;
/** A reminder made for a time already this far gone is refused (she misread the date) */
const PAST_GRACE_MS = 5 * 60_000;

const isReminder = (v: unknown): v is Reminder => {
    const r = v as Reminder;
    return (
        !!r &&
        typeof r.id === "string" &&
        typeof r.text === "string" &&
        typeof r.at === "string" &&
        /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(r.at) &&
        (r.kind === "remind" || r.kind === "ask")
    );
};

export class ReminderBook {
    private items: Reminder[] = [];
    private seq = 0;

    constructor(private readonly file: string | null) {
        if (!file) return;
        try {
            const raw = JSON.parse(readFileSync(file, "utf8")) as unknown;
            const list = Array.isArray(raw) ? raw : Array.isArray((raw as { reminders?: unknown })?.reminders) ? (raw as { reminders: unknown[] }).reminders : [];
            this.items = list.filter(isReminder);
        } catch {
            this.items = [];
        }
    }

    /** Not yet brought up, soonest first */
    pending(): Reminder[] {
        return this.items.filter((r) => !r.firedAt).sort((a, b) => a.at.localeCompare(b.at));
    }

    /** Adds one; null when it is refused (in the past, a duplicate, or the list is full) */
    add(kind: Reminder["kind"], at: string, text: string, now: Date): Reminder | null {
        text = text.trim();
        if (!text || localDate(at).getTime() < now.getTime() - PAST_GRACE_MS) return null;
        const pending = this.pending();
        if (pending.length >= MAX_PENDING) return null;
        // the same thing at the same time, said twice in a reply or in two replies
        if (pending.some((r) => r.at === at && r.kind === kind && similar(r.text, text))) return null;
        const r: Reminder = { id: `${now.getTime().toString(36)}-${(++this.seq).toString(36)}`, at, text, kind, createdAt: now.toISOString() };
        this.items.push(r);
        this.save(now);
        return r;
    }

    remove(id: string, now: Date): boolean {
        const before = this.items.length;
        this.items = this.items.filter((r) => r.id !== id);
        if (this.items.length === before) return false;
        this.save(now);
        return true;
    }

    /** Waiting ones whose time has come, soonest first */
    due(now: Date): Reminder[] {
        const t = now.getTime();
        return this.pending().filter((r) => localDate(r.at).getTime() <= t);
    }

    markFired(id: string, now: Date): void {
        const r = this.items.find((x) => x.id === id);
        if (!r || r.firedAt) return;
        r.firedAt = now.toISOString();
        this.save(now);
    }

    private save(now: Date): void {
        // brought up a while ago: no longer worth keeping
        this.items = this.items.filter((r) => !r.firedAt || now.getTime() - Date.parse(r.firedAt) < KEEP_FIRED_MS);
        if (!this.file) return;
        try {
            writeFileSync(this.file, JSON.stringify({ reminders: this.items }, null, 2), "utf8");
        } catch (err) {
            console.warn(`[提醒] 保存失败：${(err as Error).message}`);
        }
    }
}

/** Same text apart from punctuation and spaces */
function similar(a: string, b: string): boolean {
    const norm = (s: string): string => s.replace(/[\s，。,.!！?？、]/g, "");
    return norm(a) === norm(b);
}
