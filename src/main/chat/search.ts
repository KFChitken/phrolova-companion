// Finding the old diary entries (and notes, and entries of her past) that matter for what the user just said, without
// a model: Chinese text is compared by overlapping two-character pieces, other text by words. Pieces that appear in
// many entries count for less, and an entry has to share at least one rare piece to come up at all.

const CJK = /[㐀-鿿豈-﫿]/;

/**
 * Characters that make a two-character piece mean nothing on its own: particles (的了吗呢…), 是, and pronouns, so
 * 「我想」「他说」「去了」「是的」 never count as something two texts share.
 */
const LOOSE = /[的了吗呢吧啊呀哦嗯哈啦嘛是我你他她它]/;

/** Two-character pieces of Chinese runs (none with a particle or pronoun), plus lowercase words / numbers of 2+ characters */
export function terms(text: string): Set<string> {
    const out = new Set<string>();
    let run = "";
    const flush = (): void => {
        for (let i = 0; i + 1 < run.length; i++) {
            const piece = run.slice(i, i + 2);
            if (!LOOSE.test(piece)) out.add(piece);
        }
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

/** Pieces too common to mean anything, and her own name (she is in every diary of hers) */
const STOP = new Set([
    ...["什么", "这个", "那个", "一个", "今天", "没有", "可以", "因为", "所以", "然后", "一下", "自己", "知道", "觉得", "这样", "怎么", "时候"],
    ...["弗洛", "洛洛", "对方", "已经", "现在", "刚才", "最近", "后来", "之后", "以后", "以前", "之前", "晚上", "早上", "明天", "昨天"],
    ...["在这", "这里", "那里", "还在", "还有", "不过", "如果", "这么", "那么", "一点", "有点", "一些", "有些", "很多", "一直", "一样"],
    ...["一次", "第一", "一起", "起来", "出来", "回来", "出去", "好像", "感觉", "应该", "可能", "其实", "东西", "事情", "时间", "说话"],
    ...["聊天", "看看", "不会", "不要", "不用", "没事", "怎样", "哪里", "谢谢"]
]);

/**
 * Ranks documents by the weighted pieces they share with the query; newer documents (larger ids) win ties.
 * A document must share at least one rare piece (in at most 2 documents or a fifth of them) to be returned at all:
 * a few common pieces in common is not "about the same thing".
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
        let rareHit = false;
        for (const t of q) {
            if (!docTerms[i]!.has(t)) continue;
            score += Math.log(1 + n / df.get(t)!);
            if (df.get(t)! <= rare) rareHit = true;
        }
        return { doc, score, rareHit };
    });
    return scored
        .filter((s) => s.rareHit)
        .sort((a, b) => b.score - a.score || (a.doc.id < b.doc.id ? 1 : -1))
        .slice(0, limit)
        .map((s) => s.doc);
}

/** The words on a 「关键词：」 line (separated by 、，, ; or spaces), or null when the text has no such line */
export function keywordLine(text: string): string[] | null {
    const line = text.match(/^\s*关键词[:：](.*)$/m)?.[1];
    if (!line?.trim()) return null;
    return line
        .split(/[、，,;；\s]+/)
        .map((k) => k.trim())
        .filter(Boolean);
}

/**
 * Whether `text` says `word` as a whole. Single characters never count (「琴」「王」 are in too many words); letters
 * and numbers only count standing alone, so 2.5 is found in 「2.5 的剧情」 but not in 「92.5 分」.
 */
export function mentions(text: string, word: string): boolean {
    if (Array.from(word).length < 2) return false;
    const t = text.toLowerCase();
    const w = word.toLowerCase();
    const openStart = /^[a-z0-9]/.test(w);
    const openEnd = /[a-z0-9]$/.test(w);
    for (let i = t.indexOf(w); i >= 0; i = t.indexOf(w, i + 1)) {
        const before = t.slice(Math.max(0, i - 1), i);
        const after = t.slice(i + w.length, i + w.length + 2);
        if (openStart && /[a-z0-9.]/.test(before)) continue;
        if (openEnd && /^([a-z0-9]|\.[0-9])/.test(after)) continue;
        return true;
    }
    return false;
}
