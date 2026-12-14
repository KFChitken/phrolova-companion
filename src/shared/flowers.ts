// Her flowers on her dressing table (a bedroom's 花_… bunches, each standing in a vase that suits it): she picks which
// herself, when she thinks the day over (main/chat/consolidate.ts), and the room shows the bunch she picked. Until she
// has picked, the first bunch stands there; nothing changes them but her.

/** The kinds the build script makes, in her words, and the vase each stands in (tools/blender/flowers.py) */
export const FLOWER_KINDS: Record<string, { words: string; vase: string }> = {
    雏菊: { words: "白色雏菊", vase: "带把手的奶白小陶罐" },
    满天星: { words: "满天星", vase: "细长颈的青瓷瓶" }
};

/** The kind of flowers a bunch is, from its object's name (花_雏菊 → 雏菊) */
export const flowerKind = (name: string): string =>
    name
        .replace(/^(花|flowers?)[_\s]*/i, "")
        .replace(/\.\d{3}$/, "")
        .trim();

/** A kind in her words (雏菊 → 白色雏菊) */
export const flowerWords = (kind: string): string => FLOWER_KINDS[kind]?.words ?? kind;

/** The vase a kind stands in, in her words (a kind the build script does not know: a plain 小瓶) */
export const flowerVase = (kind: string): string => FLOWER_KINDS[kind]?.vase ?? "小瓶";

/** Her pick, as her memory keeps it */
export interface FlowerPick {
    /** The kind (雏菊, 满天星 …) */
    kind: string;
    /** Why, in her words ("" when she did not say) */
    why: string;
    /** When she put them in (ISO) */
    at: string;
}

/** The most of her reason that is kept */
export const FLOWER_WHY_MAX = 60;

/**
 * What she wrote when she thought it over (「满天星：这几天总下雨，想要安静一点的」) as a pick from `choices` (kinds);
 * null when she left it empty or named none of them (or more than one, and it is not clear which)
 */
export function parseFlowerChoice(raw: unknown, choices: readonly string[]): { kind: string; why: string } | null {
    if (typeof raw !== "string" || !choices.length) return null;
    const text = raw.replace(/\s+/g, " ").trim();
    if (!text) return null;
    const cut = text.search(/[：:，,。；;（(]/);
    const head = (cut >= 0 ? text.slice(0, cut) : text).trim();
    const named = (s: string): string[] => choices.filter((c) => s.includes(c));
    const kind = choices.find((c) => head === c || flowerWords(c) === head) ?? (named(head).length === 1 ? named(head)[0] : named(text).length === 1 ? named(text)[0] : null);
    if (!kind) return null;
    const rest = cut >= 0 && named(head).includes(kind) ? text.slice(cut + 1) : text;
    const why = Array.from(rest.replace(/^[\s：:，,。；;（(]+/, "").replace(/[）)]$/, "").trim()).slice(0, FLOWER_WHY_MAX).join("");
    return { kind, why: why === kind ? "" : why };
}

/** Which of the bunches (object names) stands on her table: the one she picked, else the first; -1 when there are none */
export function bunchFor(names: readonly string[], pick: string | null): number {
    if (!names.length) return -1;
    const i = pick ? names.findIndex((n) => flowerKind(n) === pick) : -1;
    return i >= 0 ? i : 0;
}

/** How many days ago she put them in (by the local calendar: 0 = today); null for a time that cannot be read */
export function flowerAge(at: string, now: Date): number | null {
    const then = new Date(at);
    if (Number.isNaN(then.getTime())) return null;
    const day = (d: Date): number => Math.floor((d.getTime() - d.getTimezoneOffset() * 60_000) / 86_400_000);
    return Math.max(0, day(now) - day(then));
}

/** How long ago, in words (今天 / 昨天 / 3 天前) */
export function agoWords(days: number | null): string {
    if (days === null) return "前些天";
    return days === 0 ? "今天" : days === 1 ? "昨天" : `${days} 天前`;
}
