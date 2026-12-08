// 找回镜头、表情和音乐: the user kept only a dance's motion in 动作 and left the rest of the download out. The download
// is usually still there, unzipped in 下载 / 桌面 / 文稿 or as a .zip: the motion's original is found by its bytes
// (same size and content; in a .zip, an entry of the same size and CRC-32), and the camera, face files and music that
// sat beside it (looked for the way an opened dance's are) are copied next to the motion in 动作, named after it
// (「<motion> 镜头.vmd」, 「<motion> 表情.vmd」, 「<motion> 音乐.wav」), so they open with it from then on. Where they
// came from is never changed. No Electron here, so the tests can run it directly.
import { closeSync, constants, copyFileSync, existsSync, fstatSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, readSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, extname, join, resolve, sep } from "node:path";
import { crc32, inflateRawSync } from "node:zlib";

import { AUDIO_EXTS } from "../shared/workshop.ts";
import {
    CAMERA_SUFFIX,
    COMPANION_MAX_VMD,
    faceFileName,
    FACES_MAX,
    findCompanions,
    isCameraVmd,
    kindFolder,
    listKind,
    MUSIC_SUFFIX,
    namedCompanions,
    readSidecar,
    vmdCounts
} from "./workshopFiles.ts";

/** Entries (files and folders) looked at in one search at most: a whole disk is not walked */
export const SEARCH_MAX_ENTRIES = 400_000;
/** How many folders deep the search goes */
export const SEARCH_DEPTH = 8;
/** Folders never walked: what macOS and tools keep, and bundles that look like folders */
const SKIP_DIRS = new Set(["node_modules", "__MACOSX", "Library", "Applications", "System"]);
const BUNDLE = /\.(app|photoslibrary|musiclibrary|tvlibrary|bundle|framework|pkg|xcodeproj)$/i;
/** Bytes taken out of one .zip at most (its motions and music) */
const ZIP_MAX_BYTES = 800 * 1024 * 1024;
/** One file out of a .zip at most this big (a whole song as WAV fits) */
const ZIP_MAX_ENTRY = 400 * 1024 * 1024;

export interface SearchIndex {
    /** .vmd files by their size */
    vmds: Map<number, string[]>;
    zips: string[];
    /** The folders searched (a pack's camera is never looked for above one of them) */
    roots: string[];
    /** The search stopped at SEARCH_MAX_ENTRIES */
    capped: boolean;
    /** Folders to search that could not be read (macOS asks before an app may read 下载 / 桌面 / 文稿) */
    unreadable: string[];
    /** .rar / .7z files seen: what is in them cannot be looked at */
    archives: number;
}

const inside = (file: string, dir: string): boolean => file === dir || file.startsWith(dir.endsWith(sep) ? dir : dir + sep);

/** Every .vmd (by size) and .zip in the folders, not in `exclude` (the library itself), hidden files left out */
export function buildIndex(roots: string[], exclude: string[]): SearchIndex {
    const skip = exclude.map((d) => resolve(d));
    const index: SearchIndex = { vmds: new Map(), zips: [], roots: roots.map((r) => resolve(r)), capped: false, unreadable: [], archives: 0 };
    let seen = 0;
    const walk = (dir: string, depth: number): void => {
        if (index.capped) return;
        let entries;
        try {
            entries = readdirSync(dir, { withFileTypes: true });
        } catch {
            if (depth === 0 && existsSync(dir)) index.unreadable.push(dir);
            return;
        }
        for (const e of entries) {
            if (++seen > SEARCH_MAX_ENTRIES) {
                index.capped = true;
                return;
            }
            if (e.name.startsWith(".")) continue;
            const path = join(dir, e.name);
            if (e.isDirectory()) {
                if (depth < SEARCH_DEPTH && !SKIP_DIRS.has(e.name) && !BUNDLE.test(e.name) && !skip.some((s) => inside(path, s))) walk(path, depth + 1);
                continue;
            }
            if (!e.isFile()) continue;
            const ext = extname(e.name).toLowerCase();
            if (ext === ".zip") index.zips.push(path);
            else if (ext === ".rar" || ext === ".7z") index.archives++;
            else if (ext === ".vmd") {
                try {
                    const size = statSync(path).size;
                    const list = index.vmds.get(size);
                    if (list) list.push(path);
                    else index.vmds.set(size, [path]);
                } catch {
                    // vanished
                }
            }
        }
    };
    for (const r of index.roots) if (!skip.some((s) => inside(r, s))) walk(r, 0);
    return index;
}

// ---------- .zip files (read as they are, nothing unpacked where they are) ----------

export interface ZipEntry {
    /** Path inside the .zip, "/" between folders */
    name: string;
    method: number;
    flags: number;
    crc: number;
    size: number;
    packed: number;
    offset: number;
}

/** Names in a .zip: UTF-8 when it says so, else what Japanese (Shift_JIS) or Chinese (GBK) Windows wrote */
function zipName(bytes: Buffer, utf8: boolean): string {
    if (utf8) return bytes.toString("utf8");
    try {
        return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch {
        const sj = new TextDecoder("shift_jis").decode(bytes);
        return sj.includes("�") ? new TextDecoder("gbk").decode(bytes) : sj;
    }
}

/** The files of a .zip, from its central directory (null: not a .zip this can read, such as a ZIP64 one) */
export function zipEntries(file: string): ZipEntry[] | null {
    let fd: number | null = null;
    try {
        fd = openSync(file, "r");
        const size = fstatSync(fd).size;
        const tailLen = Math.min(size, 65_557);
        const tail = Buffer.alloc(tailLen);
        readSync(fd, tail, 0, tailLen, size - tailLen);
        let eocd = -1;
        for (let i = tailLen - 22; i >= 0; i--) {
            if (tail.readUInt32LE(i) === 0x06054b50) {
                eocd = i;
                break;
            }
        }
        if (eocd < 0) return null;
        const count = tail.readUInt16LE(eocd + 10);
        const cdSize = tail.readUInt32LE(eocd + 12);
        const cdOffset = tail.readUInt32LE(eocd + 16);
        if (count === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff || cdOffset + cdSize > size) return null;
        const cd = Buffer.alloc(cdSize);
        readSync(fd, cd, 0, cdSize, cdOffset);
        const out: ZipEntry[] = [];
        let at = 0;
        for (let n = 0; n < count && at + 46 <= cd.length; n++) {
            if (cd.readUInt32LE(at) !== 0x02014b50) break;
            const flags = cd.readUInt16LE(at + 8);
            const nameLen = cd.readUInt16LE(at + 28);
            const extraLen = cd.readUInt16LE(at + 30);
            const commentLen = cd.readUInt16LE(at + 32);
            const name = zipName(cd.subarray(at + 46, at + 46 + nameLen), (flags & 0x800) !== 0).replace(/\\/g, "/");
            out.push({
                name,
                method: cd.readUInt16LE(at + 10),
                flags,
                crc: cd.readUInt32LE(at + 16),
                packed: cd.readUInt32LE(at + 20),
                size: cd.readUInt32LE(at + 24),
                offset: cd.readUInt32LE(at + 42)
            });
            at += 46 + nameLen + extraLen + commentLen;
        }
        return out;
    } catch {
        return null;
    } finally {
        if (fd !== null) closeSync(fd);
    }
}

/** One file's bytes out of a .zip (stored or deflated, not encrypted), or null */
export function zipRead(file: string, e: ZipEntry): Buffer | null {
    if (e.flags & 1 || e.size > ZIP_MAX_ENTRY || (e.method !== 0 && e.method !== 8)) return null;
    let fd: number | null = null;
    try {
        fd = openSync(file, "r");
        const head = Buffer.alloc(30);
        readSync(fd, head, 0, 30, e.offset);
        if (head.readUInt32LE(0) !== 0x04034b50) return null;
        const start = e.offset + 30 + head.readUInt16LE(26) + head.readUInt16LE(28);
        const packed = Buffer.alloc(e.packed);
        readSync(fd, packed, 0, e.packed, start);
        const data = e.method === 0 ? packed : inflateRawSync(packed);
        return data.length === e.size && crc32(data) === e.crc ? data : null;
    } catch {
        return null;
    } finally {
        if (fd !== null) closeSync(fd);
    }
}

/** A path inside a .zip as plain folder names, or null when it could reach outside (「../」, an absolute path) */
function safeParts(name: string): string[] | null {
    const parts = name.split("/").filter((p) => p !== "");
    if (!parts.length || name.startsWith("/") || /^[a-z]:/i.test(name) || parts.some((p) => p === "." || p === ".." || p.includes("\u0000"))) return null;
    return parts;
}

// ---------- finding and copying ----------

/** What a dance lacks: a camera (unless it has its own), music, face files (only some dances come with them) */
export interface Need {
    camera: boolean;
    music: boolean;
    face: boolean;
}

export interface Found {
    camera: string | null;
    music: string | null;
    faces: string[];
    /** Where the original was: a folder, or a .zip */
    from: string;
}

/** The last frame a .vmd's bones and expressions reach (0: a pose kept as a .vmd), or null when it is not one */
export function lastFrame(data: Buffer): number | null {
    if (data.length < 30 || !data.toString("latin1", 0, 25).startsWith("Vocaloid Motion Data")) return null;
    let at = 30 + (data.toString("latin1", 0, 25) === "Vocaloid Motion Data 0002" ? 20 : 10);
    const count = (): number | null => (at + 4 <= data.length ? data.readUInt32LE(at) : null);
    let last = 0;
    const bones = count();
    if (bones === null || at + 4 + bones * 111 > data.length) return null;
    for (let i = 0; i < bones; i++) last = Math.max(last, data.readUInt32LE(at + 4 + i * 111 + 15));
    at += 4 + bones * 111;
    const morphs = count() ?? 0;
    if (at + 4 + morphs * 23 > data.length) return last;
    for (let i = 0; i < morphs; i++) last = Math.max(last, data.readUInt32LE(at + 4 + i * 23 + 15));
    return last;
}

/**
 * A dance that may have come with a camera and music: not a pose kept as a .vmd, a camera or a face file, nor the
 * user's own motion, made in the workshop (its .json beside it).
 */
export function downloadedDance(file: string): boolean {
    const c = vmdCounts(file);
    if (!c || c.bones === 0 || isCameraVmd(c) || readSidecar(file, "motion")) return false;
    try {
        return !!lastFrame(readFileSync(file));
    } catch {
        return false;
    }
}

/** What a motion of the library still lacks (null: not a downloaded dance, or it has everything) */
export function lacking(file: string, top: string): Need | null {
    return downloadedDance(file) ? missing(file, top) : null;
}

/** What a dance lacks: a camera (unless it has its own), music and face files, beside it or copied for it */
function missing(file: string, top: string): Need | null {
    const c = vmdCounts(file);
    if (!c) return null;
    const own = dirname(resolve(file)) === resolve(top) ? namedCompanions(file) : findCompanions(file, top);
    const need = {
        camera: c.cameras === 0 && !own.some((x) => x.kind === "camera"),
        music: !own.some((x) => x.kind === "audio"),
        // a dance with expressions of its own does not look for a face file
        face: c.morphs === 0 && !own.some((x) => x.kind === "face")
    };
    return need.camera || need.music || need.face ? need : null;
}

/** Only face files were wanted (most dances come without one: not finding any is no loss) */
const faceOnlyNeed = (n: Need): boolean => !n.camera && !n.music;

/** Words of a file name (lower case, two letters or more) */
function nameWords(file: string): string[] {
    return basename(file, extname(file))
        .toLowerCase()
        .split(/[\s_\-.()（）[\]【】「」·・,，]+/)
        .filter((w) => w.length >= 2);
}

/** Two file names that look like one dance's: one holds the other, or they share a word */
function related(a: string, b: string): boolean {
    const x = basename(a, extname(a)).toLowerCase();
    const y = basename(b, extname(b)).toLowerCase();
    if (x.includes(y) || y.includes(x)) return true;
    const mine = new Set(nameWords(a));
    return nameWords(b).some((w) => mine.has(w));
}

/**
 * The camera and music beside an original (looked for as for an opened dance, never above `top`). Loose in a searched
 * folder itself (a .vmd right in 下载), what lies around it is anyone's: only files named like it count.
 */
function besideOriginal(original: string, top: string, need: Need, loose: boolean): Omit<Found, "from"> {
    const found = findCompanions(original, top).filter((c) => !loose || related(c.file, original));
    return {
        camera: need.camera ? (found.find((c) => c.kind === "camera")?.file ?? null) : null,
        music: need.music ? (found.find((c) => c.kind === "audio")?.file ?? null) : null,
        faces: need.face ? found.filter((c) => c.kind === "face").map((c) => c.file) : []
    };
}

const anything = (f: Omit<Found, "from">): boolean => !!f.camera || !!f.music || f.faces.length > 0;

/** The root of the search a file is in (a pack's camera is never looked for above it) */
function rootOf(index: SearchIndex, file: string): string | undefined {
    return index.roots.filter((r) => inside(file, r)).sort((a, b) => b.length - a.length)[0];
}

/**
 * The camera and music of a motion's original, found in the index's folders or .zips. `zipCache` keeps each .zip's
 * list for a whole batch. Files from a .zip are taken out into a folder of `work` (removed afterwards by the caller).
 */
export function findOriginal(
    file: string,
    need: Need,
    index: SearchIndex,
    work: string,
    zipCache: Map<string, ZipEntry[] | null>
): Found | null {
    const data = readFileSync(file);
    const self = resolve(file);
    for (const original of index.vmds.get(data.length) ?? []) {
        if (resolve(original) === self) continue;
        try {
            if (!readFileSync(original).equals(data)) continue;
        } catch {
            continue;
        }
        const root = rootOf(index, original) ?? dirname(original);
        const got = besideOriginal(original, root, need, dirname(resolve(original)) === root);
        if (anything(got)) return { ...got, from: dirname(original) };
    }
    const crc = crc32(data);
    for (const zip of index.zips) {
        let entries = zipCache.get(zip);
        if (entries === undefined) {
            entries = zipEntries(zip);
            zipCache.set(zip, entries);
        }
        if (!entries) continue;
        for (const match of entries.filter((e) => e.size === data.length && e.crc === crc && extname(e.name).toLowerCase() === ".vmd")) {
            const parts = safeParts(match.name);
            if (!parts) continue;
            const folderOf = (p: string[]): string => p.slice(0, -1).join("/");
            const wanted = (e: ZipEntry): string[] | null => {
                const p = safeParts(e.name);
                const ext = extname(e.name).toLowerCase();
                return p && !e.name.endsWith("/") && (ext === ".vmd" || AUDIO_EXTS.includes(ext)) ? p : null;
            };
            // a collection of motions: nothing in it goes with one of them
            const home = folderOf(parts);
            if (entries.filter((e) => wanted(e) && extname(e.name).toLowerCase() === ".vmd" && folderOf(safeParts(e.name)!) === home).length > COMPANION_MAX_VMD) continue;
            // its folder, the folder above and the folders beside it: what a pack keeps its camera and music in
            const packParts = parts.length > 2 ? parts.slice(0, -2) : [];
            const pack = packParts.join("/");
            const out = mkdtempSync(join(work, "zip-"));
            const tree = join(out, "zip");
            let total = 0;
            for (const e of entries) {
                const p = wanted(e);
                if (!p) continue;
                const depth = p.length - 1 - packParts.length;
                if ((depth !== 0 && depth !== 1) || p.slice(0, packParts.length).join("/") !== pack) continue;
                if (total + e.size > ZIP_MAX_BYTES) continue;
                const bytes = zipRead(zip, e);
                if (!bytes) continue;
                total += bytes.length;
                const dest = join(tree, ...p);
                if (!inside(resolve(dest), resolve(tree))) continue;
                mkdirSync(dirname(dest), { recursive: true });
                writeFileSync(dest, bytes);
            }
            const original = join(tree, ...parts);
            if (!existsSync(original)) continue;
            const got = besideOriginal(original, out, need, false);
            if (anything(got)) return { ...got, from: zip };
        }
    }
    return null;
}

/** Copies a found camera / music / face files next to the motion, named after it; an existing file is never replaced */
export function copyBeside(file: string, found: Omit<Found, "from">): { camera: string | null; music: string | null; faces: string[] } {
    const dir = dirname(file);
    const stem = basename(file, extname(file));
    const put = (src: string | null, name: string): string | null => {
        if (!src) return null;
        const dest = join(dir, name);
        try {
            copyFileSync(src, dest, constants.COPYFILE_EXCL);
            return name;
        } catch {
            return null;
        }
    };
    return {
        camera: put(found.camera, `${stem}${CAMERA_SUFFIX}.vmd`),
        music: found.music ? put(found.music, `${stem}${MUSIC_SUFFIX}${extname(found.music).toLowerCase()}`) : null,
        faces: found.faces
            .slice(0, FACES_MAX)
            .map((f, i) => put(f, faceFileName(stem, i + 1)))
            .filter((n): n is string => !!n)
    };
}

export interface RecoverResult {
    /** From 动作, as the library lists it */
    motion: string;
    name: string;
    /** What was copied next to it (file names), null when nothing of that kind */
    camera: string | null;
    music: string | null;
    faces: string[];
    /** Where it came from (a folder or a .zip), when found */
    from: string | null;
}

export interface RecoverSummary {
    results: RecoverResult[];
    /** Dances that had a camera and music already (and no face file to be found) */
    complete: number;
    /** The search stopped early (too many files) */
    capped: boolean;
    /** Folders that could not be read */
    unreadable: string[];
    /** .rar / .7z files in the folders (not looked into) */
    archives: number;
}

/**
 * 找回镜头和音乐 for the motions of 动作 (or the one `only`, as listed): each that lacks a camera or music gets them
 * from its original, if it is found in `roots`. The library itself is not searched.
 */
export function recoverCompanions(library: string, roots: string[], only?: string): RecoverSummary {
    const top = resolve(kindFolder(library, "motion"));
    const motions = listKind(library, "motion").filter((m) => !only || m.rel === only);
    const todo: { m: (typeof motions)[number]; need: Need }[] = [];
    let complete = 0;
    for (const m of motions) {
        if (!downloadedDance(m.file)) continue;
        const need = missing(m.file, top);
        if (need) todo.push({ m, need });
        else complete++;
    }
    const summary: RecoverSummary = { results: [], complete, capped: false, unreadable: [], archives: 0 };
    if (!todo.length) return summary;
    const index = buildIndex(roots, [library]);
    summary.capped = index.capped;
    summary.unreadable = index.unreadable;
    summary.archives = index.archives;
    const work = mkdtempSync(join(tmpdir(), "phrolova-recover-"));
    const zipCache = new Map<string, ZipEntry[] | null>();
    try {
        for (const { m, need } of todo) {
            let found: ReturnType<typeof findOriginal> = null;
            try {
                found = findOriginal(m.file, need, index, work, zipCache);
            } catch {
                found = null;
            }
            const copied = found ? copyBeside(m.file, found) : { camera: null, music: null, faces: [] };
            const got = !!copied.camera || !!copied.music || copied.faces.length > 0;
            // it had its camera and music, and its download came without a face file: nothing was missing
            if (!got && faceOnlyNeed(need)) summary.complete++;
            else summary.results.push({ motion: m.rel, name: m.name, ...copied, from: got && found ? found.from : null });
        }
    } finally {
        rmSync(work, { recursive: true, force: true });
    }
    return summary;
}
