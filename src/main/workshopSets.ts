// 场景道具: stages and props copied into the workshop's library (~/Documents/弗洛洛工坊/场景道具/场景 or /道具), each
// with the textures it needs, so it keeps working when the download is moved or deleted. Also which of them a dance's
// stage motion was made for (by the bones it moves). No Electron here, so the tests can run it directly.
import { createHash } from "node:crypto";
import { cp, mkdir } from "node:fs/promises";
import { closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, renameSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, extname, join, relative, resolve, sep } from "node:path";

import { boneFit, FIT_ENOUGH, SET_EXTS, SET_FOLDER_NAMES, type SetKind, STAGE_NAME, setKindOf, textureRefs } from "../shared/sets.ts";
import { type Bounds, modelBoneNames, modelBounds, modelTextureNames } from "../shared/modelRefs.ts";
import { safeFileName } from "../shared/workshop.ts";
import { kindFolder, listKind } from "./workshopFiles.ts";

/** The 场景 and 道具 folders (made when the library is) */
export function ensureSetFolders(root: string): void {
    for (const k of ["scene", "prop"] as SetKind[]) {
        try {
            mkdirSync(join(kindFolder(root, "set"), SET_FOLDER_NAMES[k]), { recursive: true });
        } catch {
            // the library folder itself could not be made: nothing to add to
        }
    }
}

/** A model file of 场景道具 from its path as listed, or null when it could reach outside the folder */
export function setEntry(root: string, rel: string): string | null {
    if (typeof rel !== "string" || !rel || rel.length > 600 || /[\\\u0000]/.test(rel)) return null;
    const parts = rel.split("/");
    if (parts.some((p) => !p || p === ".." || p.startsWith("."))) return null;
    if (!SET_EXTS.includes(extname(rel).toLowerCase())) return null;
    const folder = resolve(kindFolder(root, "set"));
    const file = resolve(folder, ...parts);
    return file.startsWith(folder + sep) ? file : null;
}

/** Folders that are never copied whole: they hold far more than one model's things */
function broadFolder(dir: string): boolean {
    const home = homedir();
    const d = resolve(dir);
    if (d === resolve("/") || d === home || dirname(d) === resolve("/") || d === resolve("/Volumes") || dirname(d) === resolve("/Volumes")) return true;
    return ["Downloads", "Desktop", "Documents", "Library", "Pictures", "Movies", "Music", "下载", "桌面", "文稿"].some((n) => d === join(home, n));
}

/** Whether a folder is small enough to be one model's own (its textures, maybe a few variants): copied whole then */
function ownFolder(dir: string): boolean {
    if (broadFolder(dir)) return false;
    let files = 0;
    let bytes = 0;
    let models = 0;
    const walk = (d: string, depth: number): boolean => {
        let entries;
        try {
            entries = readdirSync(d, { withFileTypes: true });
        } catch {
            return false;
        }
        for (const e of entries) {
            if (e.name.startsWith(".") || e.name === "__MACOSX") continue;
            const p = join(d, e.name);
            if (e.isDirectory()) {
                if (depth >= 4 || !walk(p, depth + 1)) return false;
                continue;
            }
            if (!e.isFile()) continue;
            // a song in it: a dance's whole project, not one model's folder
            if (/\.(wav|mp3|ogg|m4a|flac|aac)$/i.test(e.name)) return false;
            if (++files > 3000) return false;
            if (/\.(pmx|pmd|x|vrm|fbx|blend)$/i.test(e.name) && ++models > 40) return false;
            try {
                bytes += statSync(p).size;
            } catch {
                // vanished
            }
            if (bytes > 3 * 1024 ** 3) return false;
        }
        return true;
    };
    return walk(dir, 0);
}

const sameFile = (a: string, b: string): boolean => {
    try {
        const x = statSync(a);
        const y = statSync(b);
        return x.size === y.size && readFileSync(a).equals(readFileSync(b));
    } catch {
        return false;
    }
};

/** What a model is when it is added at the top of 场景道具: a stage by its name, else by its size (over 3 metres) */
export function guessSetKind(file: string, bounds: Bounds | null): SetKind {
    if (STAGE_NAME.test(basename(file)) || STAGE_NAME.test(basename(dirname(file)))) return "scene";
    if (bounds) {
        const w = bounds.max[0] - bounds.min[0];
        const d = bounds.max[2] - bounds.min[2];
        if (Math.max(w, d) > 40) return "scene";
    }
    return "prop";
}

export interface SetAdded {
    /** The model in 场景道具 (as listed) */
    rel: string;
    kind: SetKind;
    /** It was there already (the same file): nothing was copied */
    existed: boolean;
    /** Textures it points at that were not found beside it */
    missing: string[];
}

/**
 * Copies a model into 场景道具 (into 场景 or 道具: `kind`, else worked out) with what it needs: its whole folder when
 * that folder is its own (small, not 下载 or the like), else the model and the textures it points at, keeping their
 * folders. Never moves or changes the original.
 */
export async function copySetIn(root: string, src: string, kind?: SetKind, opts: { keepOut?: string } = {}): Promise<SetAdded | { error: string }> {
    const ext = extname(src).toLowerCase();
    if (!SET_EXTS.includes(ext)) return { error: `「${basename(src)}」不是模型文件（能放 .pmx .pmd .x .glb .gltf）` };
    let data: Uint8Array;
    try {
        if (!statSync(src).isFile()) return { error: `「${basename(src)}」不是文件` };
        data = new Uint8Array(readFileSync(src));
    } catch {
        return { error: `「${basename(src)}」读不了` };
    }
    const setTop = resolve(kindFolder(root, "set"));
    const full = resolve(src);
    // already in 场景道具: nothing to copy
    if (full.startsWith(setTop + sep)) {
        const rel = relative(setTop, full).split(sep).join("/");
        return { rel, kind: setKindOf(rel), existed: true, missing: [] };
    }
    const modelDir = dirname(full);
    const refs = textureRefs(modelTextureNames(ext, data));
    // textures above the model's folder (「../tex/a.png」): the folder copied starts that much higher (two at most)
    const up = Math.min(2, Math.max(0, ...refs.map((r) => r.split("/").findIndex((p) => p !== ".."))));
    let base = modelDir;
    // never above (or the whole of) the folder an import was picked from: that is the dance's, not the model's
    const out = opts.keepOut ? resolve(opts.keepOut) : null;
    for (let i = 0; i < up && !broadFolder(dirname(base)) && (!out || dirname(base).startsWith(out)); i++) base = dirname(base);
    const k: SetKind = kind ?? guessSetKind(full, modelBounds(ext, data));
    const parent = join(setTop, SET_FOLDER_NAMES[k]);
    await mkdir(parent, { recursive: true });
    const whole = (!out || base.startsWith(out + sep)) && ownFolder(base);
    const inside = relative(base, full).split(sep).join("/");
    const stem = basename(full, extname(full));
    const want = safeFileName(whole ? basename(base) : stem) || "模型";
    // the same model copied before: that one
    for (let i = 1; i < 100; i++) {
        const name = `${want}${i > 1 ? ` ${i}` : ""}`;
        const there = join(parent, name);
        if (!existsSync(there)) break;
        const same = join(there, ...inside.split("/"));
        if (existsSync(same) && sameFile(same, full)) return { rel: `${SET_FOLDER_NAMES[k]}/${name}/${inside}`, kind: k, existed: true, missing: [] };
    }
    let name = want;
    for (let i = 2; existsSync(join(parent, name)); i++) name = `${want} ${i}`;
    const dest = join(parent, name);
    const missing: string[] = [];
    try {
        if (whole) {
            await cp(base, dest, { recursive: true, errorOnExist: true, filter: (s) => !basename(s).startsWith(".") && basename(s) !== "__MACOSX" });
        } else {
            await mkdir(dirname(join(dest, inside)), { recursive: true });
            await cp(full, join(dest, inside));
        }
        for (const r of refs) {
            const from = resolve(modelDir, ...r.split("/"));
            if (!from.startsWith(base + sep)) {
                missing.push(r);
                continue;
            }
            const to = join(dest, relative(base, from));
            if (existsSync(to)) continue;
            if (!existsSync(from)) {
                // MMD finds a texture whatever the case of its name: so does a Mac's disk, usually
                missing.push(r);
                continue;
            }
            if (!whole) {
                await mkdir(dirname(to), { recursive: true });
                await cp(from, to);
            }
        }
    } catch (e) {
        return { error: `复制「${basename(src)}」没成功：${e instanceof Error ? e.message : String(e)}` };
    }
    return { rel: `${SET_FOLDER_NAMES[k]}/${name}/${inside}`, kind: k, existed: false, missing };
}

// ---------- which model a stage motion goes on ----------

const boneCache = new Map<string, { key: string; bones: string[] }>();

/** A model's bones, read once (kept by its size and time) */
export function setBones(file: string): string[] {
    try {
        const st = statSync(file);
        const key = `${st.size}:${st.mtimeMs}`;
        const hit = boneCache.get(file);
        if (hit?.key === key) return hit.bones;
        const ext = extname(file).toLowerCase();
        const bones = ext === ".pmx" || ext === ".pmd" ? modelBoneNames(ext, readHead(file)) : [];
        if (boneCache.size > 2000) boneCache.clear();
        boneCache.set(file, { key, bones });
        return bones;
    } catch {
        return [];
    }
}

/** The whole file (models are read whole: the bones come after the vertices) */
function readHead(file: string): Uint8Array {
    const fd = openSync(file, "r");
    try {
        const size = statSync(file).size;
        const buf = Buffer.alloc(size);
        readSync(fd, buf, 0, size, 0);
        return new Uint8Array(buf.buffer, buf.byteOffset, size);
    } finally {
        closeSync(fd);
    }
}

/**
 * For each stage / prop motion (the bones it moves, and what it was said to be), the model of 场景道具 it fits best,
 * or null: the stage it was made for, when that stage was added.
 */
export function findSetsFor(root: string, motions: { bones: string[]; kind: SetKind | null }[]): (string | null)[] {
    if (!motions.length) return [];
    const models = listKind(root, "set")
        .filter((e) => /\.(pmx|pmd)$/i.test(e.rel))
        .slice(0, 400)
        .map((e) => ({ rel: e.rel, kind: setKindOf(e.rel), bones: new Set(setBones(e.file)) }));
    return motions.map((m) => {
        let best: { rel: string; score: number } | null = null;
        for (const md of models) {
            const fit = boneFit(m.bones, md.bones);
            if (fit < FIT_ENOUGH) continue;
            const score = fit + (m.kind && m.kind === md.kind ? 0.01 : 0);
            if (!best || score > best.score) best = { rel: md.rel, score };
        }
        return best?.rel ?? null;
    });
}

/**
 * A picture that stands for a model: the folder's preview (サムネ, 预览, preview…). A picture named like the model is
 * not taken: it is often one of its textures.
 */
export function setPicture(file: string): string | null {
    const dir = dirname(file);
    let names: string[];
    try {
        names = readdirSync(dir);
    } catch {
        return null;
    }
    const pics = names.filter((n) => /\.(png|jpe?g)$/i.test(n) && !n.startsWith("."));
    const preview = pics.find((n) => /preview|サムネ|thumb|预览|預覽|缩略|封面|cover|screenshot/i.test(n));
    return preview ? join(dir, preview) : null;
}

/** Where the picture taken of a model on the stage is kept (a hidden folder of 场景道具, by the model's path) */
export function setThumbFile(root: string, rel: string): string {
    return join(kindFolder(root, "set"), ".thumbs", `${createHash("sha1").update(rel).digest("hex").slice(0, 20)}.png`);
}

/** The model files in a folder (dropped on the page), not looking far */
export function modelsIn(dir: string, depth: number, cap = 40): string[] {
    const out: string[] = [];
    const walk = (d: string, left: number): void => {
        let entries;
        try {
            entries = readdirSync(d, { withFileTypes: true });
        } catch {
            return;
        }
        for (const e of entries) {
            if (out.length >= cap || e.name.startsWith(".") || e.name === "__MACOSX") continue;
            const p = join(d, e.name);
            if (e.isDirectory()) {
                if (left > 0) walk(p, left - 1);
            } else if (e.isFile() && SET_EXTS.includes(extname(e.name).toLowerCase())) out.push(p);
        }
    };
    walk(dir, depth);
    return out;
}

/**
 * The folder a model of 场景道具 came in (copied in with its textures), when nothing else is in it: the highest folder
 * above the model (below 场景 / 道具) that holds no other model. Null: the model sits loose.
 */
export function setFolderOf(root: string, rel: string): string | null {
    const file = setEntry(root, rel);
    if (!file || !existsSync(file)) return null;
    const top = resolve(kindFolder(root, "set"));
    const parts = rel.split("/");
    // 「场景/某舞台/tex/…」: from the folder right below 场景 (or the top) down to the model's own
    const start = parts[0] === SET_FOLDER_NAMES.scene || parts[0] === SET_FOLDER_NAMES.prop ? 1 : 0;
    for (let i = start + 1; i < parts.length; i++) {
        const dir = join(top, ...parts.slice(0, i));
        if (modelsIn(dir, 6, 2).length === 1) return dir;
    }
    return null;
}

/**
 * 「改成场景 / 改成道具」: the model's own folder (with its textures) moves between 场景 and 道具, its picture with it.
 * A model sharing its folder with others is not moved (its textures would stay behind).
 */
export function moveSetKind(root: string, rel: string, kind: SetKind): { rel: string } | { error: string } {
    const file = setEntry(root, rel);
    if (!file || !existsSync(file)) return { error: "找不到了" };
    const parts = rel.split("/");
    if (parts[0] === SET_FOLDER_NAMES[kind]) return { error: `已经在「${SET_FOLDER_NAMES[kind]}」里了` };
    const own = setFolderOf(root, rel);
    if (!own) return { error: "它和别的模型在同一个文件夹里，单挪它会丢贴图：在访达里把整个文件夹挪进「场景」或「道具」" };
    const parent = join(kindFolder(root, "set"), SET_FOLDER_NAMES[kind]);
    mkdirSync(parent, { recursive: true });
    const want = basename(own);
    let name = want;
    for (let i = 2; existsSync(join(parent, name)); i++) name = `${want} ${i}`;
    const dest = join(parent, name);
    try {
        renameSync(own, dest);
    } catch (e) {
        return { error: `挪不动：${e instanceof Error ? e.message : String(e)}` };
    }
    const moved = `${SET_FOLDER_NAMES[kind]}/${name}/${relative(own, file).split(sep).join("/")}`;
    try {
        const pic = setThumbFile(root, rel);
        if (existsSync(pic)) renameSync(pic, setThumbFile(root, moved));
    } catch {
        // a picture is taken again next time
    }
    return { rel: moved };
}
