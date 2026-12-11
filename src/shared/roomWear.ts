// What she wears in each room of her home. Her home is hers: whatever the pet wears, in a room she is 弗洛洛 —
// one of the wardrobe's 「鸣潮 → 弗洛洛」 models. Each room may have its own (else she wears what she wears as your
// pet), and its own parts taken off (gloves, bag…), kept per model. Pure functions (no fs, no Electron), so the
// Node test runner can load this file directly.

import type { PartChoice } from "./parts.ts";

/** A room's own choice: which of her models (null: what she wears as your pet), and her parts off, per model */
export interface RoomWear {
    model: string | null;
    /** For a model (path): the parts she has off in this room. A model not in here: as you set it for the pet */
    hidden: Record<string, string[]>;
}

export const NO_WEAR: RoomWear = { model: null, hidden: {} };

/** What a room page gets: what she wears there, and what it could be */
export interface WearState {
    /** The model she wears in this room (null: there is none in the wardrobe at all) */
    model: string | null;
    /** Its name in the wardrobe */
    name: string | null;
    /** Her parts in this room (hidden, the model's own switches and look) */
    parts: PartChoice;
    /** The room's parts are its own (not as you set them for the pet) */
    ownParts: boolean;
    /** The room's own choice (model null: as the pet) */
    own: RoomWear;
    /** The models she may wear at home: the wardrobe's 「鸣潮 → 弗洛洛」 ones, in wardrobe order */
    choices: { name: string; path: string }[];
    /** What she wears as your pet, and whether that is one of hers */
    pet: { name: string; path: string; hers: boolean } | null;
}

interface Entry {
    name: string;
    path: string;
}

const MAX_MODELS = 40;
const MAX_PARTS = 300;

/** A room's choice as read from config.json: bad values dropped */
export function normalizeRoomWear(raw: unknown): RoomWear {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { model: null, hidden: {} };
    const r = raw as Record<string, unknown>;
    const model = typeof r["model"] === "string" && r["model"] ? r["model"] : null;
    const hidden: Record<string, string[]> = {};
    const h = r["hidden"];
    if (h && typeof h === "object" && !Array.isArray(h)) {
        for (const [path, list] of Object.entries(h).slice(0, MAX_MODELS)) {
            if (!path || !Array.isArray(list)) continue;
            hidden[path] = [...new Set(list.filter((k): k is string => typeof k === "string" && !!k))].slice(0, MAX_PARTS);
        }
    }
    return { model, hidden };
}

/** Every room's choice, for the rooms there are; a room that has nothing of its own is left out */
export function normalizeWearMap(raw: unknown, rooms: readonly string[]): Record<string, RoomWear> {
    const out: Record<string, RoomWear> = {};
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
    for (const [room, w] of Object.entries(raw as Record<string, unknown>)) {
        if (!rooms.includes(room)) continue;
        const wear = normalizeRoomWear(w);
        if (wear.model || Object.keys(wear.hidden).length) out[room] = wear;
    }
    return out;
}

/**
 * What she wears in a room. The room's own model while it is still one of hers in the wardrobe; otherwise what she
 * wears as your pet, when that is one of hers; otherwise the first of hers. A wardrobe without any of hers (a
 * wardrobe of other characters only) leaves her as the pet is: the home still works.
 * `hers` says whether a model is in 「鸣潮 → 弗洛洛」; `partsOf` is how the pet has a model's parts.
 */
export function resolveWear(o: {
    own: RoomWear;
    models: readonly Entry[];
    hers: (path: string) => boolean;
    current: string | null;
    partsOf: (path: string) => PartChoice;
}): WearState {
    const choices = o.models.filter((m) => o.hers(m.path)).map((m) => ({ name: m.name, path: m.path }));
    const inWardrobe = (p: string | null): p is string => !!p && o.models.some((m) => m.path === p);
    const petEntry = inWardrobe(o.current) ? o.models.find((m) => m.path === o.current)! : null;
    const pet = petEntry ? { name: petEntry.name, path: petEntry.path, hers: o.hers(petEntry.path) } : null;
    const ownModel = o.own.model && choices.some((c) => c.path === o.own.model) ? o.own.model : null;
    const model = ownModel ?? (pet && (pet.hers || !choices.length) ? pet.path : (choices[0]?.path ?? o.current ?? null));
    const name = model ? (o.models.find((m) => m.path === model)?.name ?? null) : null;
    const usual = model ? o.partsOf(model) : { hidden: [], switchesOn: [] };
    const roomHidden = model ? o.own.hidden[model] : undefined;
    const parts: PartChoice = roomHidden ? { ...usual, hidden: [...roomHidden] } : usual;
    return { model, name, parts, ownParts: !!roomHidden, own: { model: ownModel, hidden: o.own.hidden }, choices, pet };
}

/** The 「跟桌宠一样」 choice, naming what she would wear here by it (not what she wears now, when the room has its own) */
export function followLabel(w: WearState): string {
    if (!w.pet) return "跟桌宠一样";
    if (w.pet.hers || !w.choices.length) return `跟桌宠一样（${w.pet.name}）`;
    return `跟桌宠一样（桌宠现在穿的不是她，这里穿${w.choices[0].name}）`;
}

/** The room's choice after picking a model (null: as the pet) */
export const wearWithModel = (own: RoomWear, model: string | null): RoomWear => ({ model, hidden: { ...own.hidden } });

/** The room's choice after setting the parts she has off with a model (null: back to how the pet has them) */
export function wearWithParts(own: RoomWear, model: string, hidden: readonly string[] | null): RoomWear {
    const next = { ...own.hidden };
    if (hidden) next[model] = [...new Set(hidden)];
    else delete next[model];
    return { model: own.model, hidden: next };
}

/** Words for a part (a material's name) the room's list shows beside it: 手套 for UP_Glove. null: none known */
const PART_WORDS: [RegExp, string][] = [
    [/glove|手袋|手套/i, "手套"],
    [/mask|面具|仮面|マスク/i, "面具"],
    [/hairpin|hair_?pin|髪飾|发饰|髮飾|发夹|ヘアピン/i, "发饰"],
    [/ear|耳/i, "耳饰"],
    [/flower|花/i, "花"],
    [/bag|包|バッグ|ポーチ/i, "包"],
    [/belt|ベルト|腰带|皮带/i, "腰带"],
    [/shoe|boot|heel|靴|鞋|ブーツ|ヒール/i, "鞋"],
    [/sock|stocking|tights|ソックス|ストッキング|袜|襪/i, "袜子"],
    [/hat|cap|帽/i, "帽子"],
    [/ribbon|リボン|蝴蝶结|缎带/i, "缎带"],
    [/wing|翼|羽/i, "翅膀"],
    [/necklace|choker|neck|首|领|領/i, "领子"],
    [/nail|爪|指甲/i, "指甲"],
    [/metal|sliver|silver|金属|金屬/i, "金属件"],
    [/dress|skirt|ドレス|スカート|裙/i, "裙子"],
    [/star|星/i, "星星"],
    [/glass|眼镜|眼鏡|メガネ/i, "眼镜"],
    [/coat|jacket|cloak|cape|外套|マント|披风/i, "外套"]
];
// "Up_"/"Down_" (her top and her skirt) say no more than where
const PLACE_WORDS: [RegExp, string][] = [
    [/^up_?$/i, "上身"],
    [/^down_?$/i, "下身"]
];

export function partWords(name: string): string | null {
    const bare = name.replace(/ #\d+$/, "").trim();
    for (const [re, w] of PLACE_WORDS) if (re.test(bare)) return w;
    // "Up_Dressin": the inside of her dress
    const inner = /in$/i.test(bare) && /dress/i.test(bare);
    for (const [re, w] of PART_WORDS) if (re.test(bare)) return inner ? `${w}内侧` : w;
    return null;
}
