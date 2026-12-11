// Parts of a model that can be hidden, and which model folders are safe to move to the Trash.
// Pure functions (no Electron / Babylon imports) so they can be unit-tested with plain Node.

import { isBlushOrTearMorph } from "./faceOverlay.ts";
import { outfitChoice, outfitMorphs, readOutfitChoice, type OutfitChoice, type OutfitWardrobe } from "./outfits.ts";

/** A switch built into the model, such as a material change or a grouped outfit change */
export interface PartSwitch {
    name: string;
    /** Materials it changes, for highlighting them in the pet */
    materials: string[];
}

/** What the pet reports after loading a model */
export interface ModelParts {
    /** One key per material, in model order (see partKeys); each one is a part that can be hidden */
    parts: string[];
    /** A rough guess of what each part is (头发, 脸, 衣服/饰品...), same order as parts */
    kinds: string[];
    switches: PartSwitch[];
    /** Mutually exclusive choices declared by the model, such as alternative stockings. */
    variantGroups?: string[][];
    outfitWardrobe?: OutfitWardrobe;
    /** Parts whose material is fully transparent until a switch shows them */
    unseen: string[];
}

/** What the user chose for one model */
export interface PartChoice {
    hidden: string[];
    switchesOn: string[];
    outfit?: OutfitChoice;
}

/** What the hide-parts window shows */
export interface PartsWindowState {
    modelName: string | null;
    /** null while the pet is still loading the model */
    model: ModelParts | null;
    choice: PartChoice;
}

/** The subset of a PMX morph this needs (babylon-mmd's metadata has this shape) */
export interface MorphInfo {
    name: string;
    category?: number;
    /** 0 = group morph, 8 = material morph */
    type: number;
    elements?: readonly { index: number; type: number; diffuse: ArrayLike<number> }[];
    /** Group morphs: the morphs they drive */
    indices?: ArrayLike<number>;
    ratios?: ArrayLike<number>;
}

const GROUP_MORPH = 0;
const MATERIAL_MORPH = 8;
const MULTIPLY = 0;

/**
 * A stable, unique key per material: its name, with " #2", " #3"... added when several materials share a name,
 * and "部件 N" for a material without a name.
 */
export function partKeys(materialNames: readonly string[]): string[] {
    const seen = new Map<string, number>();
    return materialNames.map((name, i) => {
        const base = name.trim() || `部件 ${i + 1}`;
        const n = (seen.get(base) ?? 0) + 1;
        seen.set(base, n);
        return n === 1 ? base : `${base} #${n}`;
    });
}

/** Material indices a material morph makes appear or disappear, or null if it is not such a switch */
function switchedMaterials(m: MorphInfo, materialCount: number): number[] | null {
    if (m.type !== MATERIAL_MORPH || !m.elements?.length) return null;
    // index -1 means "every material" (e.g. "透過"): that hides the whole model, not a part
    if (m.elements.some((e) => e.index < 0 || e.index >= materialCount)) return null;
    const changesOpacity = m.elements.some((e) => (e.type === MULTIPLY ? e.diffuse[3]! < 1 : e.diffuse[3]! !== 0));
    return changesOpacity ? m.elements.map((e) => e.index) : null;
}

/**
 * Automatically detect visibility switches and their groups. A model's wardrobe display frame can also name
 * switches that change geometry or bones, such as taking off stockings or changing from heels to flat feet.
 * `parts` is partKeys() of the model's materials.
 */
export function findPartSwitches(morphs: readonly MorphInfo[], parts: readonly string[], wardrobe: readonly number[] = []): PartSwitch[] {
    const direct = morphs.map((m) => switchedMaterials(m, parts.length));
    const explicit = new Set(wardrobe);
    const out: PartSwitch[] = [];
    const order = new Set([...wardrobe, ...morphs.keys()]);
    for (const i of order) {
        const m = morphs[i];
        if (!m || (wardrobe.length && m.category === 0 && !explicit.has(i))) continue;
        // blushing and tears fade a material in too, but they are her expressions, not something she wears
        if (isBlushOrTearMorph(m.name) && !explicit.has(i)) continue;
        let indices = direct[i];
        if (!indices && m.type === GROUP_MORPH && m.indices && m.indices.length > 0) {
            const used = Array.from(m.indices).filter((_, k) => (m.ratios?.[k] ?? 1) > 0);
            if (explicit.has(i) || (used.length > 0 && used.every((j) => direct[j]))) {
                indices = used.flatMap((j) => direct[j] ?? []);
            }
        }
        if (indices || explicit.has(i)) {
            out.push({ name: m.name, materials: [...new Set((indices ?? []).map((k) => parts[k]!))] });
        }
    }
    return out;
}

/** Keep only parts and switches the model really has, without duplicates, in model order */
export function cleanPartChoice(model: ModelParts, raw: { hidden?: unknown; switchesOn?: unknown; outfit?: unknown }): PartChoice {
    const pick = (list: unknown, known: readonly string[]): string[] => {
        const wanted = new Set(Array.isArray(list) ? list.filter((v): v is string => typeof v === "string") : []);
        return known.filter((k) => wanted.has(k));
    };
    const requested = Array.isArray(raw.switchesOn) ? raw.switchesOn : [];
    const wanted = new Set(requested);
    for (const group of model.variantGroups ?? []) {
        const selected = requested.filter((name) => group.includes(name));
        for (const name of selected) {
            if (name !== selected.at(-1)) wanted.delete(name);
        }
    }
    const hidden = pick(raw.hidden, model.parts);
    const switchesOn = model.switches.map(s => s.name).filter(name => wanted.has(name));
    const wardrobe = model.outfitWardrobe;
    const saved = readOutfitChoice(raw.outfit);
    if (wardrobe && (saved || !switchesOn.length)) {
        const outfit = outfitChoice(wardrobe, saved);
        return { hidden, switchesOn: outfitMorphs(wardrobe, outfit), outfit };
    }
    return { hidden, switchesOn };
}

/** Folder separator handling without node:path, so this also runs in the renderer */
function split(path: string, ignoreCase = false): string[] {
    const p = path.normalize("NFC").replace(/\\/g, "/").replace(/\/+$/, "");
    return (ignoreCase ? p.toLowerCase() : p).split("/");
}

const startsWith = (path: string[], prefix: string[]): boolean => prefix.length <= path.length && prefix.every((part, i) => part === path[i]);

/** Top-level folders of the system: nothing in them is a model folder of the user's */
const SYSTEM_ROOTS = ["Applications", "Library", "System", "usr", "bin", "sbin", "etc", "var", "private", "opt", "Windows", "Program Files", "Program Files (x86)", "ProgramData"];

/**
 * Why a model's folder must not be moved to the Trash together with the model, or null if it may.
 * Refused: a disk or volume root and top-level folders, system folders, the home folder and anything above it,
 * folders directly in the home folder (Downloads, Desktop, Documents…), the home Library, and folders that hold any
 * other file the app uses or another model / motion file (`otherFiles`).
 * `ignoreCase` for macOS and Windows, whose file names are not case-sensitive.
 */
export function trashBlockReason(folder: string, opts: { home: string; otherFiles: string[]; ignoreCase?: boolean }): string | null {
    const ic = opts.ignoreCase ?? false;
    const f = split(folder, ic);
    const home = split(opts.home, ic);
    const fold = (s: string): string => (ic ? s.toLowerCase() : s);
    const name = split(folder).pop() ?? "";
    // f[0] is "" for "/x/y" and the drive ("c:") for "C:/x/y", so f[1] is always the top-level folder
    if (f.length <= 1 || (f.length <= 3 && f[1] === fold("Volumes"))) return "这是整块磁盘";
    if (startsWith(home, f)) return "这是你的个人文件夹";
    if (!startsWith(f, home) && SYSTEM_ROOTS.some((r) => fold(r) === f[1])) return "这是系统文件夹";
    if (f.length <= 2) return `「${name}」是系统里的大文件夹`;
    if (f.length === home.length + 1 && startsWith(f, home)) return `「${name}」是个人文件夹下的大文件夹`;
    if (startsWith(f, [...home, fold("Library")]) || startsWith(f, [...home, fold("AppData")])) return "这是系统文件夹";
    const inside = opts.otherFiles.find((p) => {
        const c = split(p, ic);
        return c.length > f.length && startsWith(c, f);
    });
    if (inside) return `这个文件夹里还有别的模型或动作（${split(inside).pop()}），一起扔会把它也扔掉`;
    return null;
}

/** Several models leaving the wardrobe together: which folders may go to the Trash, and why the others may not */
export interface TrashPlan {
    /** Folders to move (each once; one inside another that goes is left to it) */
    folders: string[];
    /** Models whose folder stays, with the reason */
    blocked: { path: string; reason: string }[];
}

/**
 * The Trash plan for removing `paths` together: a folder may go when nothing in it stays behind (models that stay in
 * the wardrobe, the idle motion, other model / motion files that are not among `paths`) and trashBlockReason allows it.
 * Two of the models in one folder: the folder goes once. `filesInside` lists the PMX / PMD / VMD files below a folder,
 * or null when it is too big or too deep to be one model's folder.
 */
export function planTrash(
    paths: string[],
    opts: {
        staying: string[];
        home: string;
        ignoreCase?: boolean;
        dirname: (p: string) => string;
        exists: (p: string) => boolean;
        filesInside: (folder: string) => string[] | null;
    }
): TrashPlan {
    const ic = opts.ignoreCase ?? false;
    const key = (p: string): string => split(p, ic).join("/");
    const leaving = new Set(paths.map(key));
    const ok: string[] = [];
    const blocked: { path: string; reason: string }[] = [];
    for (const path of paths) {
        const folder = opts.dirname(path);
        let reason: string | null;
        if (!opts.exists(folder)) reason = "文件夹已经不在了";
        else {
            const files = opts.filesInside(folder);
            if (!files) reason = "文件夹里东西太多，不像是单独一个模型的文件夹";
            else {
                const otherFiles = [...opts.staying.filter((p) => !leaving.has(key(p))), ...files.filter((f) => !leaving.has(key(f)))];
                reason = trashBlockReason(folder, { home: opts.home, otherFiles, ignoreCase: ic });
            }
        }
        if (reason) blocked.push({ path, reason });
        else if (!ok.some((f) => key(f) === key(folder))) ok.push(folder);
    }
    const inside = (a: string, b: string): boolean => {
        const pa = split(a, ic);
        const pb = split(b, ic);
        return pa.length > pb.length && startsWith(pa, pb);
    };
    return { folders: ok.filter((f) => !ok.some((g) => g !== f && inside(f, g))), blocked };
}
