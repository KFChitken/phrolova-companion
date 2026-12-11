// Folders of 姿势 / 动作 that are one dance (see shared/bundle.ts): telling them from ordinary folders, what is in one
// and who dances which file, 「导入 MMD 项目」 (a downloaded dance's folder, each file said to be what it is, copied in
// as one such folder), and the library's own folders: making one, moving files and folders into another. No Electron
// here, so the tests run it directly. The user's files are only ever copied or moved inside the library; nothing is
// deleted.
import { closeSync, copyFileSync, existsSync, fstatSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, renameSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, extname, join, relative, resolve, sep } from "node:path";

import {
    BUNDLE_MAX_FILES,
    type BundleInfo,
    type BundleManifest,
    type BundleRole,
    MANIFEST_NAME,
    normalizeManifest,
    type ProjectFile,
    sameLength
} from "../shared/bundle.ts";
import { MAX_CAST } from "../shared/cast.ts";
import { type FolderPart, type FolderParts, guessParts, matchFaces } from "../shared/dancers.ts";
import { IDLE_FOLDER_NAME } from "../shared/idle.ts";
import { decodeSjis } from "../shared/sjis.ts";
import { modelBoneNames, modelBounds } from "../shared/modelRefs.ts";
import { BODY_BONES, matchSetMotions, SET_EXTS, type SetKind } from "../shared/sets.ts";
import { AUDIO_EXTS, LIBRARY_DEPTH, LIBRARY_LIST_EXT, type LibraryKind, safeFileName, THUMB_EXT } from "../shared/workshop.ts";
import {
    adjustmentOnly,
    besideFile,
    type CompanionFile,
    copiedBeside,
    FACES_MAX,
    isCameraVmd,
    isFaceVmd,
    kindFolder,
    libraryFolder,
    namedCompanions,
    vmdCounts
} from "./workshopFiles.ts";
import { copySetIn, guessSetKind, setBones, setEntry } from "./workshopSets.ts";

const SKIP_FOLDERS = new Set(["__MACOSX"]);

// ---------- the hidden file ----------

export function readManifest(dir: string): BundleManifest | null {
    const f = join(dir, MANIFEST_NAME);
    try {
        if (!existsSync(f) || statSync(f).size > 256 * 1024) return null;
        return normalizeManifest(JSON.parse(readFileSync(f, "utf8")));
    } catch {
        return null;
    }
}

export function writeManifest(dir: string, m: BundleManifest): void {
    writeFileSync(join(dir, MANIFEST_NAME), JSON.stringify({ app: "phrolova-workshop", kind: "folder", version: 1, ...m }, null, 2));
}

// ---------- reading a motion's bones ----------

interface BoneScan {
    /** Last frame of its bone keys */
    frames: number;
    /** Bone names it moves (from its first keys) */
    names: Set<string>;
}

const scans = new Map<string, { key: string; scan: BoneScan | null }>();
const SCAN_KEYS = 400_000;

/** The bones a .vmd moves and its last frame (kept while the file stays the same) */
export function boneScan(file: string): BoneScan | null {
    let fd: number | null = null;
    try {
        fd = openSync(file, "r");
        const st = fstatSync(fd);
        const key = `${st.size}:${st.mtimeMs}`;
        const hit = scans.get(file);
        if (hit && hit.key === key) return hit.scan;
        const head = Buffer.alloc(54);
        let scan: BoneScan | null = null;
        if (readSync(fd, head, 0, 54, 0) === 54 && head.toString("latin1", 0, 20) === "Vocaloid Motion Data") {
            const at = 30 + (head.toString("latin1", 0, 25) === "Vocaloid Motion Data 0002" ? 20 : 10);
            const n = Math.min(head.readUInt32LE(at), SCAN_KEYS, Math.floor((st.size - at - 4) / 111));
            const buf = Buffer.alloc(Math.max(0, n) * 111);
            const got = readSync(fd, buf, 0, buf.length, at + 4);
            const names = new Set<string>();
            let frames = 0;
            for (let i = 0; (i + 1) * 111 <= got; i++) {
                if (names.size < 600) names.add(decodeSjis(buf.subarray(i * 111, i * 111 + 15)));
                frames = Math.max(frames, buf.readUInt32LE(i * 111 + 15));
            }
            scan = { frames, names };
        }
        if (scans.size > 4000) scans.clear();
        scans.set(file, { key, scan });
        return scan;
    } catch {
        return null;
    } finally {
        if (fd !== null) closeSync(fd);
    }
}

const STAGE_WORDS = /stage|舞台|ステージ|场景|場景|背景|light|照明/i;
const PROP_WORDS = /prop|道具|小物|アクセ|mic|マイク|话筒|麦克|扇|fan|剣|sword/i;

/** What a pose / motion / sound file of a dance seems to be */
export function fileWhat(file: string): ProjectFile["what"] | null {
    const ext = extname(file).toLowerCase();
    if (ext === ".vpd") return "pose";
    if (AUDIO_EXTS.includes(ext)) return "audio";
    if (ext === ".txt" || ext === ".md") return "note";
    if (ext !== ".vmd") return null;
    const c = vmdCounts(file);
    if (!c) return null;
    if (isCameraVmd(c)) return "camera";
    if (isFaceVmd(c)) return "face";
    if (c.bones === 0) return c.cameras > 0 ? "camera" : null;
    if (adjustmentOnly(file)) return "adjust";
    const s = boneScan(file);
    if (s && ![...s.names].some((n) => BODY_BONES.includes(n))) return "stage";
    if (s && s.frames === 0) return "pose";
    return "body";
}

// ---------- is this folder one dance? ----------

/** Whether a folder holds folders with poses / motions in them (then it is an ordinary folder) */
function hasPartsFolders(dir: string, exts: readonly string[], depth: number): boolean {
    let entries;
    try {
        entries = readdirSync(dir, { withFileTypes: true });
    } catch {
        return false;
    }
    for (const e of entries) {
        if (!e.isDirectory() || e.name.startsWith(".") || SKIP_FOLDERS.has(e.name)) continue;
        if (containsAny(join(dir, e.name), exts, depth)) return true;
    }
    return false;
}

function containsAny(dir: string, exts: readonly string[], depth: number): boolean {
    let entries;
    try {
        entries = readdirSync(dir, { withFileTypes: true });
    } catch {
        return false;
    }
    for (const e of entries) {
        if (e.name.startsWith(".")) continue;
        if (e.isFile() && exts.includes(extname(e.name).toLowerCase())) return true;
        if (e.isDirectory() && depth > 0 && !SKIP_FOLDERS.has(e.name) && containsAny(join(dir, e.name), exts, depth - 1)) return true;
    }
    return false;
}

/** The files of a folder that make a dance, each with what it is (by the hidden file's word, else by looking) */
interface Sorted {
    bodies: { name: string; frames: number; person?: number }[];
    faces: { name: string; person?: number }[];
    cameras: string[];
    music: string[];
    sets: string[];
    files: string[];
}

function sortFiles(dir: string, kind: "pose" | "motion", manifest: BundleManifest | null): Sorted | null {
    let names: string[];
    try {
        names = readdirSync(dir, { withFileTypes: true })
            .filter((e) => e.isFile() && !e.name.startsWith("."))
            .map((e) => e.name);
    } catch {
        return null;
    }
    const exts = LIBRARY_LIST_EXT[kind];
    const mine = names.filter((n) => exts.includes(extname(n).toLowerCase()));
    if (!mine.length || mine.length > BUNDLE_MAX_FILES) return null;
    const out: Sorted = { bodies: [], faces: [], cameras: [], music: [], sets: [], files: names };
    const roles = manifest?.roles ?? {};
    // what 「配镜头、表情、音乐」 copied for one file (「X 镜头.vmd」) goes with that file, not with the folder
    const copies = new Set(mine.flatMap((n) => copiedBeside(join(dir, n)).map((f) => basename(f))));
    for (const n of names) {
        if (copies.has(n) && !roles[n]) continue;
        const role: BundleRole | undefined = roles[n];
        const ext = extname(n).toLowerCase();
        if (role) {
            if (role.kind === "body") out.bodies.push({ name: n, frames: ext === ".vmd" ? (boneScan(join(dir, n))?.frames ?? 0) : 0, person: role.person });
            else if (role.kind === "face") out.faces.push({ name: n, person: role.person });
            else if (role.kind === "camera") out.cameras.push(n);
            else if (role.kind === "music") out.music.push(n);
            else if (role.kind === "scene" || role.kind === "prop") out.sets.push(n);
            continue;
        }
        if (AUDIO_EXTS.includes(ext)) {
            out.music.push(n);
            continue;
        }
        if (!exts.includes(ext)) continue;
        const what = fileWhat(join(dir, n));
        if (what === "body" || what === "pose") out.bodies.push({ name: n, frames: ext === ".vmd" ? (boneScan(join(dir, n))?.frames ?? 0) : 0 });
        else if (what === "face") out.faces.push({ name: n });
        else if (what === "camera") out.cameras.push(n);
        else if (what === "stage") out.sets.push(n);
    }
    return out;
}

/** A picture for the folder's item: one beside its first dancer's file, else any picture in it */
function folderThumb(dir: string, rel: string, s: Sorted): string | null {
    const first = s.bodies[0];
    if (first) {
        const stem = first.name.slice(0, first.name.length - extname(first.name).length);
        for (const x of THUMB_EXT) if (s.files.includes(stem + x)) return `${rel}/${first.name}`;
    }
    const pic = s.files.find((n) => (THUMB_EXT as readonly string[]).includes(extname(n).toLowerCase()));
    return pic ? `${rel}/${pic}` : null;
}

/**
 * The folder `rel` of 姿势 / 动作 as one dance, or null when it is an ordinary folder: it has folders of poses /
 * motions in it, it was said to be one by hand, or (unsaid) what is in it is not one dance: none or more than four
 * dancers, dancers' motions of very different lengths (several separate dances), more than one song.
 */
export function bundleOf(root: string, kind: LibraryKind, rel: string): BundleInfo | null {
    if ((kind !== "pose" && kind !== "motion") || !rel || idleFolder(kind, rel)) return null;
    const dir = libraryFolder(root, kind, rel);
    if (!dir || !existsSync(dir)) return null;
    const manifest = readManifest(dir);
    if (manifest?.as === "folder") return null;
    if (hasPartsFolders(dir, LIBRARY_LIST_EXT[kind], 6)) return null;
    const s = sortFiles(dir, kind, manifest);
    if (!s || !s.bodies.length) return null;
    const marked = manifest?.as === "bundle" || !!manifest?.roles;
    if (!marked && !looksLikeOne(kind, s)) return null;
    // what was copied for its dancers' files (「配镜头、表情、音乐」) counts too
    const named = s.bodies.flatMap((b) => (extname(b.name).toLowerCase() === ".vmd" ? namedCompanions(join(dir, b.name)) : []));
    return {
        people: Math.min(MAX_CAST, s.bodies.length),
        faces: s.faces.length + named.filter((c) => c.kind === "face").length,
        camera: s.cameras.length > 0 || named.some((c) => c.kind === "camera"),
        music: s.music.length > 0 || named.some((c) => c.kind === "audio"),
        sets: s.sets.length,
        thumb: folderThumb(dir, rel, s),
        marked
    };
}

/**
 * Unsaid, whether a folder's files look like one dance (or one pose for a few people): one dancer; or two to four
 * whose names tell them apart (motions: A / B, 1P / 2P, 左 / 右, numbers, or any names with a camera / song beside
 * them, and about as long; poses: 1P / 2P only). More than one song or camera: several dances.
 */
function looksLikeOne(kind: "pose" | "motion", s: Sorted): boolean {
    if (s.bodies.length > MAX_CAST || s.music.length > 1 || s.cameras.length > 1) return false;
    if (s.bodies.length === 1) return true;
    const names = s.bodies.map((b) => b.name.slice(0, b.name.length - extname(b.name).length));
    const scheme = guessParts(names).scheme;
    // pose packs name a pose's variants A / B and its mirrored ones 左 / 右 (L / R): only 1P / 2P says several people
    if (kind === "pose") return scheme === "player";
    if (scheme === "order" && !s.cameras.length && !s.music.length) return false;
    return sameLength(s.bodies.map((b) => b.frames));
}

/** Her idle folder (待机动作) and the folders in it hold her own motions one by one, never one dance */
function idleFolder(kind: LibraryKind, rel: string): boolean {
    return kind === "motion" && rel.split("/")[0] === IDLE_FOLDER_NAME;
}

/** Whether a folder could be one dance (no folders of poses / motions in it, a few of them right in it) */
export function couldBeBundle(root: string, kind: LibraryKind, rel: string): boolean {
    if ((kind !== "pose" && kind !== "motion") || !rel || idleFolder(kind, rel)) return false;
    const dir = libraryFolder(root, kind, rel);
    if (!dir || !existsSync(dir) || hasPartsFolders(dir, LIBRARY_LIST_EXT[kind], 6)) return false;
    const s = sortFiles(dir, kind, null);
    return !!s && s.bodies.length > 0;
}

/**
 * Who dances which file of a folder that is one dance: the dancers' files in the order they go to the people (by
 * the hidden file's 「角色 N」, else by their names), with each face file's dancer.
 */
export function bundleParts(root: string, kind: "pose" | "motion", rel: string): FolderParts | null {
    const dir = libraryFolder(root, kind, rel);
    if (!dir || !existsSync(dir)) return null;
    const manifest = readManifest(dir);
    const s = sortFiles(dir, kind, manifest);
    if (!s || !s.bodies.length) return null;
    const part = (name: string, person?: number): FolderPart => ({
        name: name.slice(0, name.length - extname(name).length),
        file: `${rel}/${name}`,
        ...(person ? { person } : {})
    });
    let bodies: FolderPart[];
    let faces: FolderPart[];
    if (s.bodies.every((b) => b.person)) {
        bodies = [...s.bodies].sort((a, b) => a.person! - b.person!).map((b) => part(b.name, b.person));
        faces = s.faces.map((f) => part(f.name, f.person));
    } else {
        const names = s.bodies.map((b) => b.name.slice(0, b.name.length - extname(b.name).length));
        const guess = guessParts(names);
        bodies = guess.order.map((i, k) => part(s.bodies[i]!.name, k + 1));
        const faceNames = s.faces.map((f) => f.name.slice(0, f.name.length - extname(f.name).length));
        const which = matchFaces(guess.scheme, names, faceNames);
        faces = s.faces.map((f, k) => {
            const body = which[k]!;
            // one dancer: her face files are hers; several, unsaid: by the same key in their names, else no one's
            const person = f.person ?? (s.bodies.length === 1 ? 1 : body >= 0 ? guess.order.indexOf(body) + 1 : undefined);
            return part(f.name, person);
        });
    }
    const roles = manifest?.roles ?? {};
    const sets = s.sets.map((n): FolderPart => {
        const role = roles[n]?.kind;
        const model = manifest?.models?.[n];
        return { ...part(n), ...(role === "scene" || role === "prop" ? { kind: role } : {}), ...(model ? { model } : {}) };
    });
    return { bodies, faces, set: s.cameras.length > 0 || s.music.length > 0, bundle: true, sets };
}

/**
 * The camera, face files and music that go with one dancer's file of a folder that is one dance: what was copied for
 * the file itself first, then the folder's camera and song, and the face files of her 角色. Null when the file is not
 * a dancer's file of such a folder (then it is paired as any other).
 */
export function bundleCompanions(root: string, rel: string): CompanionFile[] | null {
    const slash = rel.lastIndexOf("/");
    if (slash < 0) return null;
    const folder = rel.slice(0, slash);
    if (!bundleOf(root, "motion", folder)) return null;
    const dir = libraryFolder(root, "motion", folder);
    const parts = bundleParts(root, "motion", folder);
    if (!dir || !parts) return null;
    const me = parts.bodies.find((b) => b.file === rel);
    if (!me) return null;
    const manifest = readManifest(dir);
    const s = sortFiles(dir, "motion", manifest);
    if (!s) return null;
    const file = join(dir, rel.slice(slash + 1));
    const out = namedCompanions(file);
    const add = (kind: CompanionFile["kind"], name: string): void => {
        const ext = extname(name).toLowerCase();
        out.push({ kind, name: name.slice(0, name.length - ext.length), ext, file: join(dir, name) });
    };
    const own = vmdCounts(file);
    // her own camera keys win over the folder's camera, unless the folder's was said to be its camera by hand
    const camera = s.cameras[0];
    if (camera && !out.some((c) => c.kind === "camera") && (!own?.cameras || manifest?.roles?.[camera]?.kind === "camera")) add("camera", camera);
    const song = s.music[0];
    if (song && !out.some((c) => c.kind === "audio")) add("audio", song);
    for (const f of parts.faces) {
        if (out.filter((c) => c.kind === "face").length >= FACES_MAX) break;
        if (parts.bodies.length > 1 && f.person !== me.person) continue;
        const name = f.file.slice(f.file.lastIndexOf("/") + 1);
        if (!out.some((c) => c.file === join(dir, name))) {
            const ext = extname(name);
            out.push({ kind: "face", name: name.slice(0, name.length - ext.length), ext: ext.toLowerCase(), file: join(dir, name) });
        }
    }
    return out;
}

/** Right-click 「当成一个动作 / 当成普通文件夹」: said by hand in the folder's hidden file */
export function markFolder(root: string, kind: LibraryKind, rel: string, as: "bundle" | "folder"): boolean {
    const dir = libraryFolder(root, kind, rel);
    if (!dir || !existsSync(dir) || !rel) return false;
    const m = readManifest(dir) ?? {};
    writeManifest(dir, { ...m, as });
    return true;
}

// ---------- 导入 MMD 项目 ----------

const PROJECT_MAX_FILES = 300;
const PROJECT_DEPTH = 3;

/** Models an MMD project can bring for its stage and props (glTF is not MMD's) */
const PROJECT_MODEL_EXTS = [".pmx", ".pmd", ".x"];
const PROJECT_MODEL_MAX = 400 * 1024 * 1024;

/** A model of a picked folder: a stage or a prop (by its name and size), or null for a dancer's own model */
function setModelKind(file: string, size: number): SetKind | null {
    if (size <= 0 || size > PROJECT_MODEL_MAX) return null;
    const ext = extname(file).toLowerCase();
    let data: Uint8Array;
    try {
        data = new Uint8Array(readFileSync(file));
    } catch {
        return null;
    }
    // not really a model (a broken download): left out like the files it does not know
    const magic = Buffer.from(data.subarray(0, 4)).toString("latin1");
    if ((ext === ".pmx" && magic !== "PMX ") || (ext === ".pmd" && !magic.startsWith("Pmd")) || (ext === ".x" && magic !== "xof ")) return null;
    try {
        if (ext !== ".x") {
            const bones = new Set(modelBoneNames(ext, data));
            if (BODY_BONES.filter((b) => bones.has(b)).length >= 4) return null;
        }
        return guessSetKind(file, modelBounds(ext, data));
    } catch {
        return null;
    }
}

/** The files of a picked folder (and the folders in it), with what each seems to be and a first guess of its role */
export function scanProject(dir: string): { files: ProjectFile[]; left: Record<string, number> } {
    const found: ProjectFile[] = [];
    const left: Record<string, number> = {};
    const walk = (d: string, prefix: string, depth: number): void => {
        let entries;
        try {
            entries = readdirSync(d, { withFileTypes: true });
        } catch {
            return;
        }
        entries.sort((a, b) => a.name.localeCompare(b.name, "zh", { numeric: true }));
        for (const e of entries) {
            if (found.length >= PROJECT_MAX_FILES) return;
            if (e.name.startsWith(".") || SKIP_FOLDERS.has(e.name)) continue;
            const full = join(d, e.name);
            const rel = prefix ? `${prefix}/${e.name}` : e.name;
            if (e.isDirectory()) {
                if (depth < PROJECT_DEPTH) walk(full, rel, depth + 1);
                continue;
            }
            if (!e.isFile()) continue;
            const ext = extname(e.name).toLowerCase();
            if (PROJECT_MODEL_EXTS.includes(ext)) {
                // a stage's or prop's model comes too (into 场景道具); a dancer's own model is left where it is
                let size = 0;
                try {
                    size = statSync(full).size;
                } catch {
                    continue;
                }
                const kind = setModelKind(full, size);
                if (!kind) {
                    left[ext] = (left[ext] ?? 0) + 1;
                    continue;
                }
                found.push({ rel, name: e.name.slice(0, e.name.length - ext.length), ext, size, what: "model", frames: 0, guess: { kind } });
                continue;
            }
            const what = fileWhat(full);
            if (!what) {
                const k = ext || "（无扩展名）";
                left[k] = (left[k] ?? 0) + 1;
                continue;
            }
            let size = 0;
            try {
                size = statSync(full).size;
            } catch {
                continue;
            }
            const frames = ext === ".vmd" && (what === "body" || what === "stage" || what === "adjust") ? (boneScan(full)?.frames ?? 0) : 0;
            found.push({ rel, name: e.name.slice(0, e.name.length - ext.length), ext, size, what, frames, guess: { kind: "skip" } });
        }
    };
    walk(dir, "", 0);
    guessRoles(found);
    return { files: found, left };
}

/**
 * First guesses: dancers in the order their names say (A/B, 1P/2P, 左/右, numbers), each face file with the dancer of
 * the same key (or the only one), the first camera and the first song, stage-like motions as 场景 or 道具 by name,
 * the author's notes kept; adjustment-bone motions, second cameras and songs left out.
 */
export function guessRoles(files: ProjectFile[]): void {
    const bodies = files.filter((f) => f.what === "body" || f.what === "pose");
    const guess = guessParts(bodies.map((b) => b.name));
    guess.order.forEach((i, k) => {
        bodies[i]!.guess = k < MAX_CAST ? { kind: "body", person: k + 1 } : { kind: "skip" };
    });
    const faces = files.filter((f) => f.what === "face");
    const which = matchFaces(
        guess.scheme,
        bodies.map((b) => b.name),
        faces.map((f) => f.name)
    );
    faces.forEach((f, k) => {
        const body = which[k]!;
        const person = body >= 0 ? guess.order.indexOf(body) + 1 : 1;
        f.guess = person <= MAX_CAST ? { kind: "face", person } : { kind: "skip" };
    });
    let camera = false;
    let music = false;
    for (const f of files) {
        if (f.what === "camera") {
            f.guess = camera ? { kind: "skip" } : { kind: "camera" };
            camera = true;
        } else if (f.what === "audio") {
            // a 「off vocal」 / 「inst」 / 「カラオケ」 track is the second choice
            f.guess = music ? { kind: "skip" } : { kind: "music" };
            music = true;
        } else if (f.what === "stage") {
            f.guess = PROP_WORDS.test(f.name) && !STAGE_WORDS.test(f.name) ? { kind: "prop" } : { kind: "scene" };
        } else if (f.what === "note") f.guess = { kind: "note" };
        else if (f.what === "adjust") f.guess = { kind: "skip" };
    }
    // a song with the dance's name rather than an 「off vocal」 one, when there are two
    const songs = files.filter((f) => f.what === "audio");
    if (songs.length > 1) {
        const plain = songs.find((s) => !/off\s*vocal|inst|karaoke|カラオケ|伴奏/i.test(s.name));
        if (plain) for (const s of songs) s.guess = s === plain ? { kind: "music" } : { kind: "skip" };
    }
}

/** A name for a new file or folder in `dir` that is not taken: 「名字」, 「名字 2」… */
function freeName(dir: string, stem: string, ext: string, taken: Set<string>): string {
    for (let i = 1; ; i++) {
        const n = `${stem}${i > 1 ? ` ${i}` : ""}${ext}`;
        if (!taken.has(n.toLowerCase()) && !existsSync(join(dir, n))) {
            taken.add(n.toLowerCase());
            return n;
        }
    }
}

/**
 * 「导入 MMD 项目」: the files given a role are copied (never moved) into a new folder of 动作 (`into` it), with a hidden
 * file saying what each one is. Resolves to the new folder (from 动作).
 */
export async function importProject(
    root: string,
    src: string,
    opts: { name: string; into: string; roles: Record<string, BundleRole> }
): Promise<{ folder: string; copied: number; models: number; failed: string[] }> {
    const parent = libraryFolder(root, "motion", opts.into) ?? resolve(kindFolder(root, "motion"));
    mkdirSync(parent, { recursive: true });
    const name = freeName(parent, safeFileName(opts.name) || "MMD 项目", "", new Set());
    const dest = join(parent, name);
    mkdirSync(dest);
    const taken = new Set<string>();
    const roles: Record<string, BundleRole> = {};
    let copied = 0;
    const base = resolve(src);
    const models: { rel: string; kind: SetKind; bones: Set<string> }[] = [];
    const failed: string[] = [];
    for (const [rel, role] of Object.entries(opts.roles)) {
        if (role.kind === "skip") continue;
        const from = resolve(base, rel);
        if (!from.startsWith(base + sep) || !existsSync(from)) continue;
        const ext = extname(from);
        if (SET_EXTS.includes(ext.toLowerCase())) {
            // a stage's or prop's model goes into 场景道具 (with its textures), not into the dance's folder
            if (role.kind !== "scene" && role.kind !== "prop") continue;
            const added = await copySetIn(root, from, role.kind, { keepOut: base });
            if ("error" in added) {
                failed.push(added.error);
                continue;
            }
            const file = setEntry(root, added.rel);
            models.push({ rel: added.rel, kind: added.kind, bones: new Set(file ? setBones(file) : []) });
            if (!added.existed) copied++;
            continue;
        }
        const target = freeName(dest, safeFileName(basename(from, ext)) || "文件", ext.toLowerCase(), taken);
        copyFileSync(from, join(dest, target));
        roles[target] = role;
        copied++;
    }
    // each stage / prop motion goes with the model it moves (opening the dance puts that model on the stage)
    const motions = Object.entries(roles).filter(([n, r]) => (r.kind === "scene" || r.kind === "prop") && extname(n).toLowerCase() === ".vmd");
    const links: Record<string, string> = {};
    if (motions.length && models.length) {
        const match = matchSetMotions(
            motions.map(([n, r]) => ({ kind: r.kind as SetKind, bones: stageMotionBones(join(dest, n)) })),
            models
        );
        motions.forEach(([n], i) => {
            const m = models[match[i]!];
            if (m) links[n] = m.rel;
        });
    }
    writeManifest(dest, { as: "bundle", roles, source: basename(base), ...(Object.keys(links).length ? { models: links } : {}) });
    const top = resolve(kindFolder(root, "motion"));
    return { folder: relative(top, dest).split(sep).join("/"), copied, models: models.length, failed };
}

// ---------- the library's own folders ----------

/** 新建文件夹 in a folder of 姿势 / 动作 ("" its top); resolves to the new folder (from the kind's folder) */
export function makeFolder(root: string, kind: LibraryKind, parent: string, typed: string): string | { error: string } {
    if (kind !== "pose" && kind !== "motion") return { error: "这一页没有文件夹" };
    const dir = parent ? libraryFolder(root, kind, parent) : resolve(kindFolder(root, kind));
    if (!dir || !existsSync(dir)) return { error: "那个文件夹找不到了" };
    if (parent && parent.split("/").length >= LIBRARY_DEPTH[kind]) return { error: "文件夹已经套得太深了" };
    if (!typed.trim()) return { error: "名字不能为空" };
    const name = safeFileName(typed.trim());
    if (existsSync(join(dir, name))) return { error: `「${name}」已经有了` };
    mkdirSync(join(dir, name));
    return parent ? `${parent}/${name}` : name;
}

/**
 * Move a listed file (with what goes with it: its .json and picture, the camera / face / music copied for it, its
 * 调整) or a folder into another folder of the same tab. Nothing is replaced: a name already there is refused.
 */
export function moveInto(root: string, kind: LibraryKind, rel: string, to: string, folder: boolean): { moved: string } | { error: string } {
    if (kind !== "pose" && kind !== "motion") return { error: "这一页不能挪" };
    const top = resolve(kindFolder(root, kind));
    const from = folder ? libraryFolder(root, kind, rel) : resolve(top, rel);
    const destDir = to ? libraryFolder(root, kind, to) : top;
    if (!from || !destDir || !from.startsWith(top + sep) || !existsSync(from) || !existsSync(destDir)) return { error: "找不到了" };
    if (resolve(dirname(from)) === resolve(destDir)) return { error: "已经在这个文件夹里了" };
    if (folder && (resolve(destDir) === resolve(from) || resolve(destDir).startsWith(resolve(from) + sep))) return { error: "不能挪进它自己里面" };
    const depth = (p: string): number => (p ? p.split("/").length : 0);
    if (folder && depth(to) + 1 + maxDepth(from) > LIBRARY_DEPTH[kind]) return { error: "挪过去文件夹会套得太深" };
    const go = folder
        ? [from]
        : [from, ...([".json", ".png", ".jpg", ".jpeg"] as const).map((x) => besideFile(from, x)).filter((f) => existsSync(f)), ...copiedBeside(from)];
    const clash = go.find((f) => existsSync(join(destDir, basename(f))));
    if (clash) return { error: `那里已经有「${basename(clash)}」了` };
    for (const f of go) renameSync(f, join(destDir, basename(f)));
    const moved = relative(top, join(destDir, basename(from))).split(sep).join("/");
    return { moved };
}

/** How many folders deep a folder goes */
function maxDepth(dir: string, limit = 10): number {
    if (limit <= 0) return 0;
    let deepest = 0;
    try {
        for (const e of readdirSync(dir, { withFileTypes: true })) {
            if (e.isDirectory() && !e.name.startsWith(".")) deepest = Math.max(deepest, 1 + maxDepth(join(dir, e.name), limit - 1));
        }
    } catch {
        // unreadable: count it flat
    }
    return deepest;
}

/** The bones a stage or prop motion moves (to find the model it was made for) */
export function stageMotionBones(file: string): string[] {
    return [...(boneScan(file)?.names ?? [])].filter((n) => !!n);
}
