// The workshop's library folder (~/Documents/弗洛洛工坊/): where each kind of file goes, and the checks that keep
// every read and write inside it. No Electron here, so the tests can run it directly.
import { closeSync, existsSync, fstatSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, extname, join, resolve, sep } from "node:path";

import { AUDIO_EXTS, LIBRARY_DEPTH, LIBRARY_EXT, LIBRARY_FOLDERS, LIBRARY_KINDS, LIBRARY_LIST_EXT, type LibraryKind, safeFileName } from "../shared/workshop.ts";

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
export function besideFile(file: string, ext: ".json" | ".png"): string {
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

// ---------- what comes with a dance ----------

/** How many keyframes of each kind a .vmd holds (read from its counts, not the whole file) */
export interface VmdCounts {
    bones: number;
    morphs: number;
    cameras: number;
}

/**
 * The counts of a .vmd, or null when it is not one. Files from old MMD versions end after the bones or the
 * expressions: what is not there counts as none.
 */
export function vmdCounts(file: string): VmdCounts | null {
    let fd: number | null = null;
    try {
        fd = openSync(file, "r");
        const size = fstatSync(fd).size;
        const head = Buffer.alloc(30);
        if (readSync(fd, head, 0, 30, 0) < 30) return null;
        const sig = head.toString("latin1");
        if (!sig.startsWith("Vocaloid Motion Data")) return null;
        const handle = fd;
        const u32 = (at: number): number | null => {
            if (at + 4 > size) return null;
            const b = Buffer.alloc(4);
            readSync(handle, b, 0, 4, at);
            return b.readUInt32LE(0);
        };
        // version 2 files keep a 20-byte model name, the first version 10
        let at = 30 + (sig.startsWith("Vocaloid Motion Data 0002") ? 20 : 10);
        const bones = u32(at);
        if (bones === null || at + 4 + bones * 111 > size) return null;
        at += 4 + bones * 111;
        const morphs = u32(at) ?? 0;
        at += 4 + morphs * 23;
        const cameras = u32(at) ?? 0;
        return { bones, morphs, cameras };
    } catch {
        return null;
    } finally {
        if (fd !== null) closeSync(fd);
    }
}

/** Only a camera: moves no one */
export const isCameraVmd = (c: VmdCounts): boolean => c.cameras > 0 && c.bones === 0 && c.morphs === 0;
/** Only expressions (a face or lip-sync file made to go with a dance) */
export const isFaceVmd = (c: VmdCounts): boolean => c.morphs > 0 && c.bones === 0 && c.cameras === 0;

export interface CompanionFile {
    kind: "camera" | "face" | "audio";
    name: string;
    ext: string;
    file: string;
}

/** A folder with more files than this is a collection, not one dance: nothing is paired from it */
export const COMPANION_MAX_VMD = 40;
export const COMPANION_MAX_AUDIO = 12;
const CAMERA_WORDS = /camera|カメラ|镜头|鏡頭|cam/i;

/** Words of a file name, for telling which of several files goes with which */
function words(name: string): Set<string> {
    return new Set(
        name
            .toLowerCase()
            .split(/[\s_\-.()（）[\]【】「」·・,，]+/)
            .filter((w) => w.length >= 2)
    );
}

/** Of several candidates, the one whose name looks most like it belongs (`hint`: a word a camera file has) */
function bestMatch(names: string[], opened: string, hint?: RegExp): string | null {
    if (!names.length) return null;
    const mine = words(opened);
    const score = (n: string): number => {
        let s = hint && hint.test(n) ? 10 : 0;
        for (const w of words(n)) if (mine.has(w)) s += 1;
        return s;
    };
    return [...names].sort((a, b) => score(b) - score(a) || a.localeCompare(b, "zh", { numeric: true }))[0]!;
}

/** Files of a folder (not hidden), or null when it cannot be read */
function filesIn(dir: string): string[] | null {
    try {
        return readdirSync(dir, { withFileTypes: true })
            .filter((e) => e.isFile() && !e.name.startsWith("."))
            .map((e) => e.name);
    } catch {
        return null;
    }
}

/** A pack's other folders are looked in only when there are at most this many (a downloads folder is not a pack) */
export const COMPANION_MAX_FOLDERS = 8;

/**
 * What came with a .vmd, the way dances are shared: the camera (a .vmd that only moves the camera), a face file (only
 * expressions; paired only when this is its folder's one body motion, else it may be someone else's), and the music.
 * They are looked for beside it first; a camera or music not there is looked for one folder up and in the folders
 * beside its own (packs that keep モーション / カメラ / 音楽 in folders of their own), unless that folder is `top` or
 * holds many folders. A motion with its own camera keeps it. Nothing is paired from a folder holding a collection.
 */
export function findCompanions(file: string, top?: string): CompanionFile[] {
    const dir = dirname(file);
    const self = basename(file);
    const own = vmdCounts(file);
    if (!own) return [];
    const names = filesIn(dir);
    if (!names) return [];
    const ext = (n: string): string => extname(n).toLowerCase();
    const stem = (n: string): string => n.slice(0, n.length - extname(n).length);
    const vmdsOf = (list: string[]): string[] => list.filter((n) => ext(n) === ".vmd");
    const audiosOf = (list: string[]): string[] => list.filter((n) => AUDIO_EXTS.includes(ext(n)));
    const vmds = vmdsOf(names).filter((n) => n !== self);
    if (vmds.length >= COMPANION_MAX_VMD) return [];
    const counted = (folder: string, list: string[]): { file: string; c: VmdCounts }[] =>
        list.flatMap((n) => {
            const c = vmdCounts(join(folder, n));
            return c ? [{ file: join(folder, n), c }] : [];
        });
    const others = counted(dir, vmds);
    const out: CompanionFile[] = [];
    const add = (kind: CompanionFile["kind"], path: string): void => {
        const n = basename(path);
        out.push({ kind, name: stem(n), ext: ext(n), file: path });
    };
    /** The best of several files (full paths), by their names */
    const pick = (paths: string[], hint?: RegExp): string | null => {
        const best = bestMatch(paths.map((p) => basename(p)), self, hint);
        return best === null ? null : (paths.find((p) => basename(p) === best) ?? null);
    };
    const cameras = (list: { file: string; c: VmdCounts }[]): string[] => list.filter((o) => isCameraVmd(o.c)).map((o) => o.file);
    const audios = (folder: string, list: string[]): string[] => {
        const found = audiosOf(list);
        return found.length <= COMPANION_MAX_AUDIO ? found.map((n) => join(folder, n)) : [];
    };

    let camera = own.cameras === 0 ? pick(cameras(others), CAMERA_WORDS) : null;
    let music = pick(audios(dir, names));
    // the rest of the pack: one folder up, and the folders beside this one
    const up = dirname(dir);
    const wanted = (own.cameras === 0 && !camera) || !music;
    if (wanted && up !== dir && up !== top && up !== homedir() && dirname(up) !== up) {
        let folders: string[] = [];
        try {
            folders = readdirSync(up, { withFileTypes: true })
                .filter((e) => e.isDirectory() && !e.name.startsWith(".") && e.name !== "__MACOSX")
                .map((e) => join(up, e.name));
        } catch {
            folders = [];
        }
        if (folders.length <= COMPANION_MAX_FOLDERS) {
            const near = [up, ...folders.filter((f) => f !== dir)].flatMap((f) => {
                const list = filesIn(f);
                return list && vmdsOf(list).length < COMPANION_MAX_VMD ? [{ f, list }] : [];
            });
            if (own.cameras === 0 && !camera) camera = pick(near.flatMap(({ f, list }) => cameras(counted(f, vmdsOf(list)))), CAMERA_WORDS);
            if (!music) music = pick(near.flatMap(({ f, list }) => audios(f, list)));
        }
    }
    if (camera) add("camera", camera);
    if (own.bones > 0 && !others.some((o) => o.c.bones > 0)) {
        for (const o of others.filter((x) => isFaceVmd(x.c)).slice(0, 3)) add("face", o.file);
    }
    if (music) add("audio", music);
    return out;
}
