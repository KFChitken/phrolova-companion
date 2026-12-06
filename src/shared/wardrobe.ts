// Grouping the wardrobe by character, and tidy display names for models.
// Pure functions only (no fs), so the Node test runner can load this file directly.

export interface WardrobeItem {
    name: string;
    path: string;
}

export interface CharacterGroup<T extends WardrobeItem = WardrobeItem> {
    /** Character name, e.g. 芬妮; "其他" for models we could not place */
    character: string;
    /** Short label inside the group, e.g. 辉耀 疾速耀星 */
    items: { item: T; label: string }[];
}

export interface WardrobeGroups<T extends WardrobeItem = WardrobeItem> {
    /** Phrolova's own outfits: shown first, at the top level */
    phrolova: { item: T; label: string }[];
    /** Snowbreak characters, in the game's roster order */
    snowbreak: CharacterGroup<T>[];
    /** Anything else (other games, unknown) */
    others: { item: T; label: string }[];
}

export const PHROLOVA = "弗洛洛";
const PHROLOVA_ALIASES = ["弗洛洛", "phrolova", "フロロ"];

/**
 * Snowbreak characters in roster order (numbers 001–018 first, then later ones), each with the
 * names of her forms (型号). A model is placed by the first of these names found in its folder / file name.
 * Source: wiki.biligame.com/sonw/角色 (checked 2026-12-06).
 */
export const SNOWBREAK: { character: string; aliases: string[]; forms: string[] }[] = [
    { character: "安卡希雅", aliases: [], forms: ["辉夜", "时之重奏", "不予显示"] },
    { character: "里芙", aliases: [], forms: ["狂猎", "无限之视"] },
    { character: "妮塔", aliases: [], forms: ["悸响", "四手"] },
    { character: "芙提雅", aliases: [], forms: ["缄默", "小太阳", "炬芯", "驰掣", "大老师"] },
    { character: "茉莉安", aliases: [], forms: ["霄鹰", "雨燕", "幽潮", "绷带小姐"] },
    { character: "晴", aliases: [], forms: ["藏锋", "旧日王牌", "霆光"] },
    { character: "琴诺", aliases: [], forms: ["悖谬"] },
    { character: "芬妮", aliases: [], forms: ["澄意", "辉耀", "黄金狮子", "咎冠"] },
    { character: "肴", aliases: [], forms: ["冬至", "夜天光"] },
    { character: "恩雅", aliases: [], forms: ["澜风", "羽蜕"] },
    { character: "猫汐尔", aliases: [], forms: ["莲驱", "猫猫", "溯影"] },
    { character: "瑟瑞斯", aliases: ["瑟瑞思", "seruisi"], forms: ["瞬刻", "悠游", "小金鱼"] },
    { character: "辰星", aliases: [], forms: ["琼弦", "云篆"] },
    { character: "凯茜娅", aliases: ["凯茜雅"], forms: ["蓝闪", "狂诗", "朝翼"] },
    { character: "伊切尔", aliases: [], forms: ["豹豹"] },
    { character: "苔丝", aliases: ["taisi"], forms: ["绮幻", "魔术师"] },
    { character: "薇蒂雅", aliases: [], forms: ["龙舌兰", "天鹅座"] },
    { character: "胧嫣", aliases: [], forms: ["瑞狐"] },
    { character: "卜卜", aliases: ["bobo"], forms: ["小天师", "灵鉴"] },
    { character: "克罗瑞娜", aliases: [], forms: ["绯月"] },
    { character: "米娅", aliases: [], forms: ["星彩"] },
    { character: "奈莉德", aliases: [], forms: ["冥河代理人"] }
];

const SNOWBREAK_ORDER = new Map(SNOWBREAK.map((c, i) => [c.character, i]));

function parts(path: string): { folder: string; file: string } {
    const segs = path.split(/[\\/]+/).filter(Boolean);
    const file = (segs.pop() ?? "").replace(/\.(pmx|pmd)$/i, "");
    return { folder: segs.pop() ?? "", file };
}

/** Removes download clutter: 【尘白禁区】 tags, "_by_author_hash", version numbers like a1.0 / 2.1 */
export function cleanName(raw: string): string {
    let s = raw;
    s = s.replace(/_by_.*$/i, ""); // 模之屋 download folders: name_by_author_md5
    s = s.replace(/^[【\[](?:尘白禁区|鸣潮)[】\]]/, "");
    s = s.replace(/(?:ver|v)?a?\d+(?:\.\d+)+/gi, ""); // a1.0, 2.1, v1.2
    s = s.replace(/(?<=[\p{Script=Han}])\d+$/u, ""); // 循风谍舞25
    s = s.replace(/[_]+/g, " ").replace(/\s+/g, " ").trim();
    return s.replace(/[-\s]+$/, "");
}

const hasHan = (s: string): boolean => /\p{Script=Han}/u.test(s);

/** A readable name for a model, from its folder and file names */
export function displayName(path: string): string {
    const { folder: rawFolder, file: rawFile } = parts(path);
    const folder = cleanName(rawFolder);
    const file = cleanName(rawFile);
    if (!folder) return file || rawFile;
    if (!file || !hasHan(file)) return folder; // bobo2.1, taisi-yaosi
    if (!hasHan(folder)) return file; // models/芬妮.pmx
    const bare = (x: string): string => x.replace(/[-\s·]+/g, "");
    if (bare(file).includes(bare(folder))) return file; // 晴-霆光 清光虔愿 / 晴-霆光 清光虔愿丝袜
    if (bare(folder).includes(bare(file))) return folder; // 芙提雅-大老师 / 大老师1.0
    // neither holds the other: the file name says more, unless it is too short to mean anything (芬妮泳装 / 芬妮)
    return [...file].length >= 4 ? file : folder;
}

/** Who made it (from "_by_author_" download folders) or which version, to tell two same-named models apart */
export function sourceHint(path: string): string {
    const { folder, file } = parts(path);
    const by = /_by_([^_]+)/.exec(folder)?.[1];
    if (by) return by;
    const ver = /a?\d+(?:\.\d+)+/i.exec(file)?.[0];
    return ver ?? file;
}

/** Which character a model is; null when we cannot tell */
export function characterOf(path: string): { game: "phrolova" | "snowbreak"; character: string } | null {
    const { folder, file } = parts(path);
    const hay = `${folder}/${file}`.normalize("NFKC").toLowerCase();
    if (PHROLOVA_ALIASES.some((a) => hay.includes(a.toLowerCase()))) return { game: "phrolova", character: PHROLOVA };
    // the earliest name in the string wins: "芬妮-辉耀" is 芬妮, "辉夜-东流映荷" is 安卡希雅
    let best: { at: number; character: string } | null = null;
    for (const c of SNOWBREAK) {
        for (const n of [c.character, ...c.aliases, ...c.forms]) {
            const at = hay.indexOf(n.toLowerCase());
            if (at >= 0 && (!best || at < best.at)) best = { at, character: c.character };
        }
    }
    return best ? { game: "snowbreak", character: best.character } : null;
}

/** Label inside a character's group: the leading character name is dropped (芬妮-辉耀 疾速耀星 → 辉耀 疾速耀星) */
export function labelInGroup(name: string, character: string): string {
    const c = SNOWBREAK.find((x) => x.character === character);
    for (const n of [character, ...(c?.aliases ?? [])]) {
        if (name.startsWith(n)) {
            const rest = name.slice(n.length).replace(/^[-\s·]+/, "");
            if (!rest) return "默认";
            return /^[（(]/.test(rest) ? `默认${rest}` : rest; // 克罗瑞娜（变身后形态）

        }
    }
    return name;
}

/** Splits the wardrobe into Phrolova first, then Snowbreak characters, then everything else */
export function groupWardrobe<T extends WardrobeItem>(items: T[]): WardrobeGroups<T> {
    const out: WardrobeGroups<T> = { phrolova: [], snowbreak: [], others: [] };
    const byChar = new Map<string, CharacterGroup<T>>();
    for (const item of items) {
        const who = characterOf(item.path);
        const name = displayName(item.path);
        if (!who) out.others.push({ item, label: name });
        else if (who.game === "phrolova") out.phrolova.push({ item, label: name });
        else {
            let g = byChar.get(who.character);
            if (!g) byChar.set(who.character, (g = { character: who.character, items: [] }));
            g.items.push({ item, label: labelInGroup(name, who.character) });
        }
    }
    const byLabel = (a: { label: string }, b: { label: string }): number => a.label.localeCompare(b.label, "zh-Hans-CN");
    out.snowbreak = [...byChar.values()].sort((a, b) => SNOWBREAK_ORDER.get(a.character)! - SNOWBREAK_ORDER.get(b.character)!);
    for (const g of out.snowbreak) {
        g.items.sort(byLabel);
        markSameNames(g.items);
    }
    markSameNames(out.phrolova);
    markSameNames(out.others);
    out.others.sort(byLabel);
    return out;
}

/** Two entries with the same label get who made them / their version added, e.g. 澄意 夕晖蜜约（尘白禁区） */
function markSameNames(list: { item: WardrobeItem; label: string }[]): void {
    const count = new Map<string, number>();
    for (const x of list) count.set(x.label, (count.get(x.label) ?? 0) + 1);
    for (const x of list) if (count.get(x.label)! > 1) x.label = `${x.label}（${sourceHint(x.item.path)}）`;
}

/** Folder names never worth scanning for models */
export const SKIP_DIRS = new Set(["node_modules", ".git", "__MACOSX", ".Trash"]);
/**
 * Number of vertices in a PMX file, from its header (the first few KB are enough); null when it is not a PMX file
 * we can read (e.g. an old .pmd).
 */
export function pmxVertexCount(head: Uint8Array): number | null {
    const view = new DataView(head.buffer, head.byteOffset, head.byteLength);
    const magic = String.fromCharCode(...head.subarray(0, 4));
    if (magic !== "PMX ") return null;
    try {
        const globals = view.getUint8(8);
        let at = 9 + globals;
        for (let i = 0; i < 4; i++) at += 4 + view.getInt32(at, true); // name, English name, comment, English comment
        return view.getInt32(at, true);
    } catch {
        return null; // header longer than what was read
    }
}
