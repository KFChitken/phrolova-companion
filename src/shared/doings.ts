// What she did by herself (walked about the desktop, said one of her pre-made lines, wrote her score in her study,
// danced while you were away …), kept for her so she knows it the next time you talk. The program writes it down; she
// is told what is new since her last reply, the rest of today in a line, and her diary gets the lot. Whether she
// mentions any of it is up to her.

export interface Doing {
    /** When (ISO) */
    t: string;
    /** What she did, in her words to herself (「在桌面上闲逛」, 「对方进卧室时说了「……」」) */
    text: string;
    /**
     * Doings of one group in a row read as one line: 「在书房里：写谱、喝茶 ×2」 (the group is the line's head, e.g.
     * 「在书房里」). None: a line of its own
     */
    group?: string;
    /** For the day's summary, a few words instead of `text` (a line she said: 「说了句话」) */
    gist?: string;
    /** She is already told of it some other way (a line the app had her say is in the touches' lines): only the day's summary and her diary list it */
    told?: boolean;
}

export const isDoing = (d: unknown): d is Doing => {
    const o = d as Partial<Doing> | null;
    return !!o && typeof o.t === "string" && typeof o.text === "string" && !!o.text && (o.group === undefined || typeof o.group === "string");
};

/** At most this many lines of what she did since her last reply (the latest) */
export const DOINGS_SINCE_LINES = 6;
/** The rest of today in one line of about this many characters */
export const DOINGS_EARLIER_CHARS = 60;
/** Her diary gets at most this many lines */
export const DOINGS_DIARY_LINES = 40;

export const hhmm = (t: string): string => {
    const d = new Date(t);
    return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
};

/** A run of doings as one line: its time, its group, and what was done (the same thing again: ×n) */
export interface DoingLine {
    t: string;
    group: string | null;
    items: { text: string; n: number }[];
}

/** Runs of the same group become one line each; a thing done again in a run is counted, not repeated */
export function mergeDoings(list: readonly Doing[]): DoingLine[] {
    const out: DoingLine[] = [];
    for (const d of list) {
        const last = out[out.length - 1];
        if (last && d.group && last.group === d.group) {
            const same = last.items.find((i) => i.text === d.text);
            if (same) same.n++;
            else last.items.push({ text: d.text, n: 1 });
            continue;
        }
        out.push({ t: d.t, group: d.group ?? null, items: [{ text: d.text, n: 1 }] });
    }
    return out;
}

const itemText = (i: { text: string; n: number }): string => (i.n > 1 ? `${i.text} ×${i.n}` : i.text);

export function lineText(l: DoingLine): string {
    const what = l.items.map(itemText).join("、");
    return `${hhmm(l.t)} ${l.group ? `${l.group}：${what}` : what}`;
}

/**
 * For her next message: what she did since her last reply (`since`, ISO; null: no reply yet), not told some other way,
 * the latest few; and the rest of today not in her diary yet (after `upTo`) in a line
 */
export function doingsLines(list: readonly Doing[], since: string | null, upTo: string | null): string[] {
    const after = (t: string, from: string | null): boolean => !from || t > from;
    const fresh = list.filter((d) => after(d.t, since) && !d.told);
    const earlier = list.filter((d) => after(d.t, upTo) && !after(d.t, since));
    const lines: string[] = [];
    const merged = mergeDoings(fresh);
    if (merged.length) {
        const shown = merged.slice(-DOINGS_SINCE_LINES);
        lines.push("你上次回话以后自己做过的事（程序记的；记得就好，想提才提，不用一件件交代）：");
        if (merged.length > shown.length) lines.push(`- （更早还有 ${merged.length - shown.length} 件）`);
        lines.push(...shown.map((l) => `- ${lineText(l)}`));
    }
    const gist = gistOf(earlier);
    if (gist) lines.push(`今天早些时候你还${gist}（还没写进日记）。`);
    return lines;
}

/** Doings in a few words: 「在书房里写谱、喝茶；在桌面上闲逛 ×3；说了句话 ×4」 (about DOINGS_EARLIER_CHARS at most) */
export function gistOf(list: readonly Doing[]): string {
    if (!list.length) return "";
    const groups = new Map<string, Map<string, number>>();
    for (const d of list) {
        const key = d.group ?? "";
        const g = groups.get(key) ?? new Map<string, number>();
        const what = d.gist ?? d.text;
        g.set(what, (g.get(what) ?? 0) + 1);
        groups.set(key, g);
    }
    const parts = [...groups].map(([group, items]) => `${group}${[...items].map(([text, n]) => itemText({ text, n })).join("、")}`);
    let out = "";
    for (const p of parts) {
        const next = out ? `${out}；${p}` : p;
        if (Array.from(next).length > DOINGS_EARLIER_CHARS) return out ? `${out} 等` : `${Array.from(p).slice(0, DOINGS_EARLIER_CHARS).join("")}…`;
        out = next;
    }
    return out;
}

/** For her diary: everything since `upTo`, a line per run (the latest DOINGS_DIARY_LINES) */
export function doingsDiary(list: readonly Doing[], upTo: string | null): string {
    const merged = mergeDoings(list.filter((d) => !upTo || d.t > upTo));
    return merged
        .slice(-DOINGS_DIARY_LINES)
        .map((l) => `- ${lineText(l)}`)
        .join("\n");
}
