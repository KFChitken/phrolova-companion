// Layered outfits are declared in a PMX display frame, so the same file works when renamed or moved.
export const OUTFIT_FRAME = "Companion wardrobe v1\n";
export interface OutfitItem { id: string; label: string }
export interface OutfitPart extends OutfitItem { defaultOn?: boolean }
export interface OutfitRule { morph: string; look?: string[]; all?: string[]; none?: string[] }
export interface OutfitWardrobe {
    looks: (OutfitItem & { parts: OutfitPart[] })[];
    bra: OutfitItem[];
    briefs: OutfitItem[];
    defaultLook: string;
    defaultBra?: string;
    defaultBriefs?: string;
    rules: OutfitRule[];
}
export interface OutfitChoice {
    look: string;
    bra: string | null;
    briefs: string | null;
    /** Items whose state differs from that look's initial state. */
    changed: Record<string, string[]>;
}

function record(v: unknown): v is Record<string, unknown> {
    return !!v && typeof v === "object" && !Array.isArray(v);
}
const strings = (v: unknown): v is string[] => Array.isArray(v) && v.every(k => typeof k === "string");
const items = (v: unknown): v is OutfitItem[] => Array.isArray(v) && v.every(
    x => record(x) && typeof x.id === "string" && x.id.length > 0 && typeof x.label === "string" && x.label.length > 0
) && new Set(v.map(x => x.id)).size === v.length;

/** Reject an incomplete or stale recipe as a whole and keep the original PMX controls available. */
export function readOutfitWardrobe(englishFrameName: string | undefined, morphNames: Set<string>): OutfitWardrobe | undefined {
    if (!englishFrameName?.startsWith(OUTFIT_FRAME)) return;
    try {
        const w: unknown = JSON.parse(englishFrameName.slice(OUTFIT_FRAME.length));
        if (!record(w) || !items(w.looks) || !w.looks.length || !items(w.bra) || !items(w.briefs) || !Array.isArray(w.rules)) return;
        const looks = w.looks;
        if (!looks.every(l => "parts" in l && items(l.parts) && l.parts.every(p => !("defaultOn" in p) || typeof p.defaultOn === "boolean"))) return;
        if (!looks.some(l => l.id === w.defaultLook)) return;
        for (const [key, values] of [["defaultBra", w.bra], ["defaultBriefs", w.briefs]] as const) {
            if (w[key] != null && !values.some(i => i.id === w[key])) return;
        }
        const typedLooks = looks as OutfitWardrobe["looks"];
        const lookIds = new Set(typedLooks.map(l => l.id));
        const partIds = new Set(typedLooks.flatMap(l => l.parts.map(p => p.id)));
        for (const i of [...w.bra, ...w.briefs]) {
            if (partIds.has(i.id)) return;
            partIds.add(i.id);
        }
        const knownList = (x: unknown, allowed: Set<string>) => x === undefined || (strings(x) && x.every(k => allowed.has(k)));
        if (!w.rules.every(r => record(r) && typeof r.morph === "string" && morphNames.has(r.morph) &&
            knownList(r.look, lookIds) && knownList(r.all, partIds) && knownList(r.none, partIds))) return;
        return w as unknown as OutfitWardrobe;
    } catch { return; }
}

/** Read persisted settings even before the PMX has loaded. Model-specific IDs are checked on load. */
export function readOutfitChoice(v: unknown): OutfitChoice | undefined {
    if (!record(v) || typeof v.look !== "string") return;
    const changed = Object.fromEntries(Object.entries(record(v.changed) ? v.changed : {}).filter(
        (pair): pair is [string, string[]] => strings(pair[1])
    ));
    return { look: v.look, bra: typeof v.bra === "string" ? v.bra : null, briefs: typeof v.briefs === "string" ? v.briefs : null, changed };
}

export function outfitChoice(w: OutfitWardrobe, value?: OutfitChoice): OutfitChoice {
    const choose = (v: string | null | undefined, list: OutfitItem[], base?: string) =>
        v === null ? null : list.find(i => i.id === v)?.id ?? base ?? null;
    const changed: [string, string[]][] = [];
    for (const l of w.looks) {
        const delta = new Set(value && Object.hasOwn(value.changed, l.id) ? value.changed[l.id] : []);
        const valid = l.parts.filter(p => delta.has(p.id)).map(p => p.id);
        if (valid.length) changed.push([l.id, valid]);
    }
    return {
        look: w.looks.find(l => l.id === value?.look)?.id ?? w.defaultLook,
        bra: choose(value?.bra, w.bra, w.defaultBra), briefs: choose(value?.briefs, w.briefs, w.defaultBriefs),
        changed: Object.fromEntries(changed)
    };
}
export function wearingPart(selection: OutfitChoice, p: OutfitPart): boolean {
    return (p.defaultOn !== false) !== (Object.hasOwn(selection.changed, selection.look) && selection.changed[selection.look].includes(p.id));
}
export function outfitMorphs(w: OutfitWardrobe, selection: OutfitChoice): string[] {
    const look = w.looks.find(l => l.id === selection.look)!;
    const worn = new Set(look.parts.filter(p => wearingPart(selection, p)).map(p => p.id));
    if (selection.bra) worn.add(selection.bra);
    if (selection.briefs) worn.add(selection.briefs);
    return [...new Set(w.rules.filter(r =>
        (!r.look || r.look.includes(look.id)) && (!r.all || r.all.every(id => worn.has(id))) &&
        (!r.none || r.none.every(id => !worn.has(id)))
    ).map(r => r.morph))];
}
