// The files of a combo (组合) in the library: the combo itself (组合/<name>.json, with a picture beside it), the folder
// of the same name holding each person's own pose and keyframes, and where the dances, cameras and music it points at
// are. No Electron here, so the tests can run it directly.
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { basename, extname, isAbsolute, join, relative, resolve, sep } from "node:path";

import { type ComboFile, comboFileName, type ComboOwnFile, type ComboSpot, type LinkRole, normalizeCombo, type OpenedFile } from "../shared/combo.ts";
import { AUDIO_EXTS } from "../shared/workshop.ts";
import { besideFile, kindFolder, libraryEntry, libraryFile, readSidecar } from "./workshopFiles.ts";

/** What each kind of file a combo points at may be */
export const LINK_EXTS: Record<LinkRole, readonly string[]> = { dance: [".vmd"], face: [".vmd"], camera: [".vmd"], music: AUDIO_EXTS, set: [".vmd"] };

/** The folder beside a combo that holds its people's own files (null: a name that could reach outside 组合) */
export function comboFolder(root: string, name: string): string | null {
    const json = libraryFile(root, "combo", name);
    return json ? json.slice(0, json.length - ".json".length) : null;
}

/** Where a file is, for a combo: in 姿势 / 动作 by its path from there (the library may move), else its whole path */
export function spotOf(root: string, file: string): ComboSpot {
    const abs = resolve(file);
    for (const kind of ["motion", "pose"] as const) {
        const folder = resolve(kindFolder(root, kind));
        if (abs.startsWith(folder + sep)) return { library: kind, file: relative(folder, abs).split(sep).join("/") };
    }
    return { path: abs };
}

/** The file a combo points at, when it is still there and is the kind of file it should be (else null) */
export function fileOfSpot(root: string, spot: ComboSpot, exts: readonly string[]): string | null {
    let file: string;
    if ("library" in spot) {
        const folder = resolve(kindFolder(root, spot.library));
        const parts = spot.file.split("/");
        if (parts.some((p) => !p || p.startsWith(".") || p.includes("\\"))) return null;
        file = resolve(folder, ...parts);
        if (!file.startsWith(folder + sep)) return null;
    } else if ("path" in spot) {
        if (!isAbsolute(spot.path)) return null;
        file = resolve(spot.path);
    } else return null;
    if (!exts.includes(extname(file).toLowerCase())) return null;
    try {
        return statSync(file).isFile() ? file : null;
    } catch {
        return null;
    }
}

/**
 * Writes a combo: its .json, its picture, and each person's own files in the folder beside it (the caller has moved
 * an old folder of that name to the Trash). `combo` points at files by spots, not refs.
 */
export function writeCombo(root: string, name: string, combo: ComboFile, own: ComboOwnFile[], thumb?: Uint8Array): void {
    const json = libraryFile(root, "combo", name);
    const dir = comboFolder(root, name);
    if (!json || !dir) throw new Error("bad name");
    const written = new Set<string>();
    if (own.length) mkdirSync(dir, { recursive: true });
    for (const f of own) {
        const n = comboFileName(f.name, [".vpd", ".vmd"]);
        if (!n || !(f.data instanceof Uint8Array)) continue;
        const file = join(dir, n);
        writeFileSync(file, f.data);
        if (f.sidecar) writeFileSync(besideFile(file, ".json"), JSON.stringify(f.sidecar, null, 2));
        written.add(n);
    }
    // a person whose file did not make it is saved without it
    const people = combo.people.map((p) => ({ ...p, pose: p.pose && written.has(p.pose) ? p.pose : null, keys: p.keys && written.has(p.keys) ? p.keys : null }));
    writeFileSync(json, JSON.stringify({ ...combo, people }, null, 2));
    if (thumb instanceof Uint8Array) writeFileSync(besideFile(json, ".png"), thumb);
}

/** A combo of the library (`rel` as listed), cleaned, and the folder of its people's own files */
export function readCombo(root: string, rel: string): { name: string; combo: ComboFile; dir: string } | null {
    const file = libraryEntry(root, "combo", rel);
    if (!file || !existsSync(file)) return null;
    try {
        const combo = normalizeCombo(JSON.parse(readFileSync(file, "utf8")));
        if (!combo) return null;
        return { name: basename(file, ".json"), combo, dir: file.slice(0, file.length - ".json".length) };
    } catch {
        return null;
    }
}

/** One person's own pose (.vpd) or keyframes (.vmd) from the combo's folder, with the workshop's .json beside it */
export function readOwnFile(dir: string, name: string | null, kind: "pose" | "motion"): OpenedFile | null {
    const n = comboFileName(name, kind === "pose" ? [".vpd"] : [".vmd"]);
    if (!n) return null;
    const file = join(dir, n);
    try {
        return { name: n.slice(0, n.length - extname(n).length), data: new Uint8Array(readFileSync(file)), sidecar: readSidecar(file, kind) };
    } catch {
        return null;
    }
}
