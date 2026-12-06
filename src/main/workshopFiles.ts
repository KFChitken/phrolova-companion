// The workshop's library folder (~/Documents/弗洛洛工坊/): where each kind of file goes, and the checks that keep
// every read and write inside it. No Electron here, so the tests can run it directly.
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, extname, join, resolve, sep } from "node:path";

import {
    byName,
    LIBRARY_DEPTH,
    LIBRARY_EXT,
    LIBRARY_FOLDERS,
    LIBRARY_KINDS,
    LIBRARY_LIST_EXT,
    type LibraryFolder,
    type LibraryKind,
    safeFileName,
    sortLibrary,
    THUMB_EXT
} from "../shared/workshop.ts";

/** The folder of one kind of file (姿势 / 动作 / 预设 / 截图) */
export function kindFolder(root: string, kind: LibraryKind): string {
    return join(root, LIBRARY_FOLDERS[kind]);
}

export function ensureLibrary(root: string): void {
    for (const kind of LIBRARY_KINDS) mkdirSync(kindFolder(root, kind), { recursive: true });
}

/**
 * Where a library file lives, or null when the name could reach outside its folder (a path, "..", a hidden file).
 * `ext` defaults to the kind's own (.vpd / .vmd / .json / .png); sidecars pass ".json" or ".png".
 */
export function libraryFile(root: string, kind: LibraryKind, name: string, ext: string = LIBRARY_EXT[kind]): string | null {
    if (typeof name !== "string" || !name || name.startsWith(".") || /[/\\\u0000]/.test(name) || name.length > 200) return null;
    const folder = resolve(kindFolder(root, kind));
    const file = resolve(folder, name + ext);
    if (dirname(file) !== folder || !file.startsWith(folder + sep)) return null;
    return file;
}

/** A name for a new file: the typed name made safe, with " 2", " 3"... added when it is taken (unless overwriting) */
export function newFileName(root: string, kind: LibraryKind, typed: string, overwrite: boolean): string {
    const base = safeFileName(typed);
    if (overwrite) return base;
    let name = base;
    for (let i = 2; existsSync(libraryFile(root, kind, name) ?? ""); i++) name = `${base} ${i}`;
    return name;
}

/**
 * A file the library listed, from its path relative to the kind's folder (「WAVEFILE/wavefile_v2.vmd」), or null when
 * the path could reach outside the folder (".." or an absolute path, a hidden file or folder) or is not a kind of
 * file that tab lists. Reading, revealing and moving to the Trash go through this; saving only through libraryFile.
 */
export function libraryEntry(root: string, kind: LibraryKind, rel: string): string | null {
    if (typeof rel !== "string" || !rel || rel.length > 600 || /[\\\u0000]/.test(rel)) return null;
    const parts = rel.split("/");
    if (parts.length > LIBRARY_DEPTH[kind] + 1 || parts.some((p) => !p || p.startsWith(".") || p.length > 255)) return null;
    if (!LIBRARY_LIST_EXT[kind].includes(extname(rel).toLowerCase())) return null;
    const folder = resolve(kindFolder(root, kind));
    const file = resolve(folder, ...parts);
    return file.startsWith(folder + sep) ? file : null;
}

/** The workshop's own .json / .png beside a library file */
export function besideFile(file: string, ext: ".json" | ".png" | ".jpg" | ".jpeg"): string {
    return file.slice(0, file.length - extname(file).length) + ext;
}

/** At most this many files are listed per tab (a whole drive dropped in should not stall the window) */
export const LIBRARY_MAX = 2000;
/** Left out of the walk: what macOS's unzip adds beside the real files */
const SKIP_FOLDERS = new Set(["__MACOSX"]);

export interface LibraryEntry {
    /** File name without the extension */
    name: string;
    /** From the kind's folder, "/" between folders, with the extension */
    rel: string;
    /** The folder part of rel ("" right in the kind's folder) */
    folder: string;
    file: string;
    mtime: number;
}

/**
 * The library's files of one kind: right in the folder and, for poses and motions, in folders inside it (an unzipped
 * download dropped in as it is). Hidden files and links to folders are left out. Not sorted (see sortLibrary).
 */
export function listKind(root: string, kind: LibraryKind): LibraryEntry[] {
    const base = kindFolder(root, kind);
    if (!existsSync(base)) return [];
    const exts = LIBRARY_LIST_EXT[kind];
    const out: LibraryEntry[] = [];
    const walk = (dir: string, folder: string, depth: number): void => {
        let entries;
        try {
            entries = readdirSync(dir, { withFileTypes: true });
        } catch {
            return; // unreadable or vanished
        }
        for (const entry of entries) {
            if (out.length >= LIBRARY_MAX) return;
            const name = entry.name;
            if (name.startsWith(".")) continue;
            const file = join(dir, name);
            if (entry.isDirectory()) {
                if (depth < LIBRARY_DEPTH[kind] && !SKIP_FOLDERS.has(name)) walk(file, folder ? `${folder}/${name}` : name, depth + 1);
                continue;
            }
            const ext = extname(name);
            if (!exts.includes(ext.toLowerCase())) continue;
            try {
                const st = statSync(file);
                if (st.isFile()) out.push({ name: name.slice(0, -ext.length), rel: folder ? `${folder}/${name}` : name, folder, file, mtime: st.mtimeMs });
            } catch {
                // vanished while listing
            }
        }
    };
    walk(base, "", 0);
    return out;
}

/**
 * A folder inside a kind's folder, from its path as listed (「合集/站」; "" is the kind's folder itself), or null when
 * the path could reach outside, is hidden, or is deeper than the library looks.
 */
export function libraryFolder(root: string, kind: LibraryKind, rel: string): string | null {
    const folder = resolve(kindFolder(root, kind));
    if (rel === "") return folder;
    if (typeof rel !== "string" || rel.length > 600 || /[\\\u0000]/.test(rel)) return null;
    const parts = rel.split("/");
    if (parts.length > LIBRARY_DEPTH[kind] || parts.some((p) => !p || p.startsWith(".") || p.length > 255 || SKIP_FOLDERS.has(p))) return null;
    const dir = resolve(folder, ...parts);
    return dir.startsWith(folder + sep) ? dir : null;
}

/** The picture beside a pose / motion: the workshop's own .png, or a pack's .jpg of the same name */
export function thumbBeside(file: string): string | null {
    for (const ext of THUMB_EXT) {
        const pic = besideFile(file, ext);
        if (existsSync(pic)) return pic;
    }
    return null;
}

/** At most this many files are listed in one folder (the biggest folder of a 30,000-pose pack holds about 4,500) */
export const FOLDER_MAX = 8000;

/** Files of a kind in a folder and in the folders inside it, up to the library's depth (no stat: names only) */
function countFiles(dir: string, exts: readonly string[], depthLeft: number, cap = 100_000): number {
    let n = 0;
    let entries;
    try {
        entries = readdirSync(dir, { withFileTypes: true });
    } catch {
        return 0;
    }
    for (const e of entries) {
        if (e.name.startsWith(".")) continue;
        if (e.isDirectory()) {
            if (depthLeft > 0 && !SKIP_FOLDERS.has(e.name)) n += countFiles(join(dir, e.name), exts, depthLeft - 1, cap - n);
        } else if (exts.includes(extname(e.name).toLowerCase())) n++;
        if (n >= cap) break;
    }
    return n;
}

export interface FolderListing {
    /** The folder shown ("" for the kind's folder); "" when the one asked for is gone or not allowed */
    folder: string;
    folders: LibraryFolder[];
    /** Sorted the library's way (loose files newest first, a download's files in name order) */
    files: (LibraryEntry & { hasThumb: boolean })[];
    truncated: boolean;
}

/**
 * One folder of a tab, the way the library browses a big pack: the folders in it (with how many files each holds)
 * and its own files, not everything at once. Presets and screenshots have no folders.
 */
export function listFolder(root: string, kind: LibraryKind, rel: string): FolderListing {
    let folder = LIBRARY_DEPTH[kind] > 0 ? rel : "";
    let dir = libraryFolder(root, kind, folder);
    if (!dir || !existsSync(dir)) {
        folder = "";
        dir = resolve(kindFolder(root, kind));
    }
    const empty: FolderListing = { folder, folders: [], files: [], truncated: false };
    let entries;
    try {
        entries = readdirSync(dir, { withFileTypes: true });
    } catch {
        return empty;
    }
    const exts = LIBRARY_LIST_EXT[kind];
    const depth = folder ? folder.split("/").length : 0;
    const names = new Set(entries.map((e) => e.name.toLowerCase()));
    const folders: LibraryFolder[] = [];
    const files: FolderListing["files"] = [];
    let truncated = false;
    for (const entry of entries) {
        const name = entry.name;
        if (name.startsWith(".")) continue;
        const file = join(dir, name);
        if (entry.isDirectory()) {
            if (depth < LIBRARY_DEPTH[kind] && !SKIP_FOLDERS.has(name)) {
                const count = countFiles(file, exts, LIBRARY_DEPTH[kind] - depth - 1);
                if (count) folders.push({ name, path: folder ? `${folder}/${name}` : name, count });
            }
            continue;
        }
        const ext = extname(name);
        if (!exts.includes(ext.toLowerCase())) continue;
        if (files.length >= FOLDER_MAX) {
            truncated = true;
            continue;
        }
        const base = name.slice(0, -ext.length);
        try {
            const st = statSync(file);
            if (!st.isFile()) continue;
            const hasThumb = kind === "shot" || (kind !== "preset" && THUMB_EXT.some((x) => names.has((base + x).toLowerCase())));
            files.push({ name: base, rel: folder ? `${folder}/${name}` : name, folder, file, mtime: st.mtimeMs, hasThumb });
        } catch {
            // vanished while listing
        }
    }
    folders.sort((a, b) => byName(a.name, b.name));
    return { folder, folders, files: sortLibrary(files), truncated };
}

/** The workshop's .json next to a .vpd / .vmd, if it is one of ours; anything else is ignored */
export function readSidecar(file: string, kind: "pose" | "motion"): Record<string, unknown> | null {
    const json = /\.(vpd|vmd)$/i.test(file) ? besideFile(file, ".json") : file;
    if (json === file || !existsSync(json)) return null;
    try {
        const data = JSON.parse(readFileSync(json, "utf8")) as Record<string, unknown>;
        if (data?.["app"] !== "phrolova-workshop" || data["kind"] !== kind) return null;
        // the .vpd / .vmd was changed elsewhere (MMD) after the workshop saved it: its own data wins
        if (statSync(file).mtimeMs > statSync(json).mtimeMs + 2000) data["stale"] = true;
        return data;
    } catch {
        return null;
    }
}

/** 「截图 2026-12-06 18.30.12」 */
export function shotName(d: Date): string {
    const p = (n: number): string => String(n).padStart(2, "0");
    return `截图 ${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}.${p(d.getMinutes())}.${p(d.getSeconds())}`;
}
