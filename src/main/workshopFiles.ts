// The workshop's library folder (~/Documents/弗洛洛工坊/): where each kind of file goes, and the checks that keep
// every read and write inside it. No Electron here, so the tests can run it directly.
import { closeSync, existsSync, fstatSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, extname, join, resolve, sep } from "node:path";

import {
    AUDIO_EXTS,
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
import type { FolderParts } from "../shared/dancers.ts";
import { IDLE_FOLDER_NAME } from "../shared/idle.ts";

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
        const names = new Set(entries.map((e) => e.name.toLowerCase()));
        for (const entry of entries) {
            if (out.length >= LIBRARY_MAX) return;
            const name = entry.name;
            if (name.startsWith(".") || isCopiedCamera(name, names)) continue;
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
    const names = new Set(entries.map((e) => e.name.toLowerCase()));
    for (const e of entries) {
        if (e.name.startsWith(".")) continue;
        if (e.isDirectory()) {
            if (depthLeft > 0 && !SKIP_FOLDERS.has(e.name)) n += countFiles(join(dir, e.name), exts, depthLeft - 1, cap - n);
        } else if (exts.includes(extname(e.name).toLowerCase()) && !isCopiedCamera(e.name, names)) n++;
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
        if (!exts.includes(ext.toLowerCase()) || isCopiedCamera(name, names)) continue;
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

/**
 * What 「找回镜头和音乐」 names the camera and music it copies next to a motion: 「<motion> 镜头.vmd」 and
 * 「<motion> 音乐.wav」. Files named so go with that motion first, wherever it is (even loose in 动作 itself).
 */
export const CAMERA_SUFFIX = " 镜头";
export const MUSIC_SUFFIX = " 音乐";

/**
 * A camera copied for a motion beside it (「<motion> 镜头.vmd」 next to 「<motion>.vmd」): it opens with that motion,
 * so the library does not list it on its own. `names`: the folder's file names, in lower case.
 */
export function isCopiedCamera(name: string, names: Set<string>): boolean {
    const lower = name.toLowerCase();
    const end = `${CAMERA_SUFFIX}.vmd`;
    return lower.endsWith(end) && names.has(`${lower.slice(0, -end.length)}.vmd`);
}

/** What 「找回镜头和音乐」 copied next to a motion (they go to the trash with it) */
export function copiedBeside(file: string): string[] {
    const stem = join(dirname(file), basename(file, extname(file)));
    return [`${stem}${CAMERA_SUFFIX}.vmd`, ...AUDIO_EXTS.map((ext) => `${stem}${MUSIC_SUFFIX}${ext}`)].filter((f) => existsSync(f));
}

/** The camera and music named after a motion (see CAMERA_SUFFIX), when they are there */
export function namedCompanions(file: string): CompanionFile[] {
    const dir = dirname(file);
    const stem = basename(file, extname(file));
    const out: CompanionFile[] = [];
    const camera = join(dir, `${stem}${CAMERA_SUFFIX}.vmd`);
    const counts = existsSync(camera) ? vmdCounts(camera) : null;
    if (counts && isCameraVmd(counts)) out.push({ kind: "camera", name: `${stem}${CAMERA_SUFFIX}`, ext: ".vmd", file: camera });
    for (const ext of AUDIO_EXTS) {
        const music = join(dir, `${stem}${MUSIC_SUFFIX}${ext}`);
        if (existsSync(music)) {
            out.push({ kind: "audio", name: `${stem}${MUSIC_SUFFIX}`, ext, file: music });
            break;
        }
    }
    return out;
}

/** A file in her idle folder (待机动作, in 动作 by default), or in a folder below it */
export function isIdleFile(file: string): boolean {
    return dirname(file).split(/[\\/]/).includes(IDLE_FOLDER_NAME);
}

/**
 * What goes with one of her idle motions: only a song named like it (or what 「找回镜头和音乐」 copied for it), the
 * way the pet pairs them. Her idle folder keeps many unrelated motions side by side, so nothing is guessed from the
 * folders around it (a bow must not get a dance's song).
 */
export function idleCompanions(file: string): CompanionFile[] {
    const out = namedCompanions(file);
    if (out.some((c) => c.kind === "audio")) return out;
    const dir = dirname(file);
    const own = basename(file, extname(file)).toLowerCase();
    const song = (filesIn(dir) ?? []).find(
        (n) => AUDIO_EXTS.includes(extname(n).toLowerCase()) && basename(n, extname(n)).toLowerCase() === own
    );
    if (song) out.push({ kind: "audio", name: basename(song, extname(song)), ext: extname(song).toLowerCase(), file: join(dir, song) });
    return out;
}

/** A pack's other folders are looked in only when there are at most this many (a downloads folder is not a pack) */
export const COMPANION_MAX_FOLDERS = 8;

/**
 * What came with a .vmd, the way dances are shared: the camera (a .vmd that only moves the camera), a face file (only
 * expressions; paired only when this is its folder's one body motion, else it may be someone else's), and the music.
 * They are looked for beside it first; a camera or music not there is looked for one folder up and in the folders
 * beside its own (packs that keep モーション / カメラ / 音楽 in folders of their own), unless that folder is `top` or
 * holds many folders. A motion with its own camera keeps it. Nothing is paired from a folder holding a collection.
 * Her idle motions go by name only (idleCompanions).
 */
export function findCompanions(file: string, top?: string): CompanionFile[] {
    if (isIdleFile(file)) return idleCompanions(file);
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
    // a collection: only what was copied for this one
    if (vmds.length >= COMPANION_MAX_VMD) return namedCompanions(file);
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

    // the camera and music copied for it by 「找回镜头和音乐」 come first
    const named = namedCompanions(file);
    let camera = own.cameras === 0 ? (named.find((c) => c.kind === "camera")?.file ?? pick(cameras(others), CAMERA_WORDS)) : null;
    let music = named.find((c) => c.kind === "audio")?.file ?? pick(audios(dir, names));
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

// ---------- a dance for several people ----------

/** A folder with more pose / motion files than this is a collection, not one dance's (or one pair pose's) files */
export const PARTS_MAX_FILES = 16;

/**
 * The files of one folder of 姿势 / 动作 that could go to several people at once (「一键分给大家」): what moves
 * someone, the face files, and whether a camera or music came with them. Null for the kind's own folder (the user's
 * own files) and for a collection.
 */
export function folderParts(root: string, kind: "pose" | "motion", rel: string): FolderParts | null {
    // her idle folders hold her own motions one after another, not one dance for several people
    if (!rel || (kind === "motion" && rel.split("/")[0] === IDLE_FOLDER_NAME)) return null;
    const dir = libraryFolder(root, kind, rel);
    if (!dir || !existsSync(dir)) return null;
    const names = filesIn(dir);
    if (!names) return null;
    const ext = (n: string): string => extname(n).toLowerCase();
    const exts = LIBRARY_LIST_EXT[kind];
    const mine = names.filter((n) => exts.includes(ext(n))).sort(byName);
    if (mine.length > PARTS_MAX_FILES) return null;
    const out: FolderParts = { bodies: [], faces: [], set: names.some((n) => AUDIO_EXTS.includes(ext(n))) };
    for (const n of mine) {
        const part = { name: n.slice(0, n.length - extname(n).length), file: `${rel}/${n}` };
        if (ext(n) === ".vpd") {
            out.bodies.push(part);
            continue;
        }
        const c = vmdCounts(join(dir, n));
        if (!c) continue;
        if (isCameraVmd(c)) out.set = true;
        else if (isFaceVmd(c)) out.faces.push(part);
        else if (c.bones > 0) out.bodies.push(part);
    }
    return out;
}
