// Finding the old diary entries that matter for what the user just said, without a model:
// Chinese text is compared by overlapping two-character pieces, other text by words.
// Pieces that appear in many entries count for less.

const CJK = /[㐀-鿿豈-﫿]/;

/** Two-character pieces of Chinese runs, plus lowercase words / numbers of 2+ characters */
export function terms(text: string): Set<string> {
    const out = new Set<string>();
    let run = "";
    const flush = (): void => {
        for (let i = 0; i + 1 < run.length; i++) out.add(run.slice(i, i + 2));
        run = "";
    };
    for (const ch of text) {
        if (CJK.test(ch)) run += ch;
        else flush();
    }
    flush();
    for (const w of text.toLowerCase().match(/[a-z0-9]{2,}/g) ?? []) out.add(w);
    return out;
}

/** Pieces too common to mean anything */
const STOP = new Set(["我们", "你们", "他们", "什么", "这个", "那个", "一个", "今天", "没有", "就是", "还是", "可以", "因为", "所以", "然后", "一下", "自己", "知道", "觉得", "不是", "这样", "怎么", "时候"]);

/**
 * Ranks documents by the weighted pieces they share with the query; newer documents win ties.
 * Documents must share at least two pieces, or one rare piece (in at most 2 documents or a fifth of them),
 * to be returned at all.
 */
export function rankDocuments<T extends { id: string; text: string }>(query: string, docs: T[], limit: number): T[] {
    const q = [...terms(query)].filter((t) => !STOP.has(t));
    if (q.length === 0 || docs.length === 0) return [];
    const docTerms = docs.map((d) => terms(d.text));
    const df = new Map<string, number>();
    for (const t of q) df.set(t, docTerms.filter((s) => s.has(t)).length);
    const n = docs.length;
    const rare = Math.max(2, n * 0.2);
    const scored = docs.map((doc, i) => {
        let score = 0;
        let hits = 0;
        let rareHit = false;
        for (const t of q) {
            if (!docTerms[i]!.has(t)) continue;
            hits++;
            score += Math.log(1 + n / df.get(t)!);
            if (df.get(t)! <= rare) rareHit = true;
        }
        return { doc, score, hits, rareHit };
    });
    return scored
        .filter((s) => s.hits >= 2 || s.rareHit)
        .sort((a, b) => b.score - a.score || (a.doc.id < b.doc.id ? 1 : -1))
        .slice(0, limit)
        .map((s) => s.doc);
}
