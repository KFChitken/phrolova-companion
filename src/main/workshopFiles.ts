// The workshop's library folder (~/Documents/弗洛洛工坊/): where each kind of file goes, and the checks that keep
// every read and write inside it. No Electron here, so the tests can run it directly.
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, extname, join, resolve, sep } from "node:path";

import { LIBRARY_EXT, LIBRARY_FOLDERS, LIBRARY_KINDS, type LibraryKind, safeFileName } from "../shared/workshop.ts";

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

/** The library's files of one kind, newest first (names without the extension) */
export function listKind(root: string, kind: LibraryKind): { name: string; file: string; mtime: number }[] {
    const folder = kindFolder(root, kind);
    if (!existsSync(folder)) return [];
    const ext = LIBRARY_EXT[kind];
    const out: { name: string; file: string; mtime: number }[] = [];
    for (const entry of readdirSync(folder)) {
        if (entry.startsWith(".") || extname(entry).toLowerCase() !== ext) continue;
        const file = join(folder, entry);
        try {
            const st = statSync(file);
            if (st.isFile()) out.push({ name: entry.slice(0, -ext.length), file, mtime: st.mtimeMs });
        } catch {
            // vanished while listing
        }
    }
    return out.sort((a, b) => b.mtime - a.mtime);
}

/** The workshop's .json next to a .vpd / .vmd, if it is one of ours; anything else is ignored */
export function readSidecar(file: string, kind: "pose" | "motion"): Record<string, unknown> | null {
    const json = file.replace(/\.(vpd|vmd)$/i, ".json");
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
