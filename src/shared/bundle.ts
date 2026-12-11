// A folder of 姿势 / 动作 that is one dance (or one pose for a few people) with everything that goes with it: each
// dancer's motion, face files, the camera, the music, a stage's or a prop's motion, the author's notes. The library
// shows such a folder as one item. A folder with no folders of poses / motions inside it is taken for one when what
// is in it looks like one dance (one to four dancers whose motions are about as long, at most one song); a small
// hidden file in it (.workshop.json) can say otherwise either way, and says what each file is when the folder was
// made by 「导入 MMD 项目」. Plain data and checks only, so the tests and both processes use it.

import { MAX_CAST } from "./cast.ts";
import { setFileName } from "./sets.ts";

/** The hidden file in a folder that says what it is */
export const MANIFEST_NAME = ".workshop.json";

/** What one file of a dance's folder is (person: 1 = the first dancer) */
export type BundleRole =
    | { kind: "body"; person: number }
    | { kind: "face"; person: number }
    | { kind: "camera" }
    | { kind: "music" }
    | { kind: "scene" }
    | { kind: "prop" }
    | { kind: "note" }
    | { kind: "skip" };

export type RoleKind = BundleRole["kind"];

export interface BundleManifest {
    /** Set by hand (right-click): one dance, or an ordinary folder; unset: worked out from what is in it */
    as?: "bundle" | "folder";
    /** What each file is, by its name in the folder (from 「导入 MMD 项目」) */
    roles?: Record<string, BundleRole>;
    /** The folder it was imported from (its name only) */
    source?: string;
    /** A stage's or prop's motion (its name in the folder) → the model of 场景道具 it goes on (copied in by the import) */
    models?: Record<string, string>;
}

const ROLE_KINDS: readonly RoleKind[] = ["body", "face", "camera", "music", "scene", "prop", "note", "skip"];

export function normalizeRole(raw: unknown): BundleRole | null {
    if (!raw || typeof raw !== "object") return null;
    const r = raw as Record<string, unknown>;
    const kind = r["kind"];
    if (typeof kind !== "string" || !ROLE_KINDS.includes(kind as RoleKind)) return null;
    if (kind === "body" || kind === "face") {
        const p = r["person"];
        if (typeof p !== "number" || !Number.isInteger(p) || p < 1 || p > MAX_CAST) return null;
        return { kind, person: p };
    }
    return { kind } as BundleRole;
}

export function normalizeManifest(raw: unknown): BundleManifest | null {
    if (!raw || typeof raw !== "object") return null;
    const r = raw as Record<string, unknown>;
    if (r["app"] !== "phrolova-workshop" || r["kind"] !== "folder") return null;
    const out: BundleManifest = {};
    if (r["as"] === "bundle" || r["as"] === "folder") out.as = r["as"];
    if (r["roles"] && typeof r["roles"] === "object") {
        const roles: Record<string, BundleRole> = {};
        for (const [name, role] of Object.entries(r["roles"] as Record<string, unknown>).slice(0, 400)) {
            const n = normalizeRole(role);
            if (n && name && name.length <= 255 && !/[\\/]/.test(name)) roles[name] = n;
        }
        out.roles = roles;
    }
    if (typeof r["source"] === "string") out.source = r["source"].slice(0, 255);
    if (r["models"] && typeof r["models"] === "object") {
        const models: Record<string, string> = {};
        for (const [name, model] of Object.entries(r["models"] as Record<string, unknown>).slice(0, 100)) {
            const file = setFileName(model);
            if (file && name && name.length <= 255 && !/[\\/]/.test(name)) models[name] = file;
        }
        out.models = models;
    }
    return out;
}

/** What a folder that is one dance holds (shown on its item) */
export interface BundleInfo {
    /** Dancers (one motion or pose each) */
    people: number;
    faces: number;
    camera: boolean;
    music: boolean;
    /** Stages' and props' motions (they play on the stage or prop they move) */
    sets: number;
    /** A file whose picture stands for the folder (from the kind's folder), or null */
    thumb: string | null;
    /** Said by hand or by an import, not worked out */
    marked: boolean;
}

/** Leaf folders with more pose / motion files than this are collections: not even looked at */
export const BUNDLE_MAX_FILES = 16;

/**
 * Whether the dancers' motions are about as long as each other (a dance for several: one file per dancer, all of the
 * same song). `frames`: each one's last frame (0 for a pose).
 */
export function sameLength(frames: readonly number[]): boolean {
    if (frames.length < 2) return true;
    const max = Math.max(...frames);
    const min = Math.min(...frames);
    return max - min <= Math.max(90, max * 0.15);
}

// ---------- 导入 MMD 项目 ----------

/** One file of a picked folder, with what it seems to be */
export interface ProjectFile {
    /** From the picked folder, "/" between folders */
    rel: string;
    name: string;
    ext: string;
    size: number;
    /** What it seems to be: a motion (bones), only expressions, a camera, a sound, a text, a stage's or prop's model… */
    what: "body" | "face" | "camera" | "adjust" | "stage" | "pose" | "audio" | "note" | "model";
    /** Last frame (motions) */
    frames: number;
    guess: BundleRole;
}

export interface ProjectScan {
    /** A handle for the picked folder (the window never sees its path) */
    token: string;
    name: string;
    files: ProjectFile[];
    /** Files that are not taken (the dancers' own models, pictures, MMD's own project file…), by extension */
    left: Record<string, number>;
}

/** 「导入 MMD 项目」: what each file was chosen to be, by its rel */
export interface ProjectImport {
    token: string;
    /** The folder it becomes in 动作 */
    name: string;
    /** The folder of 动作 it goes in ("" its top) */
    into: string;
    roles: Record<string, BundleRole>;
}

export const ROLE_LABEL: Record<RoleKind, string> = {
    body: "角色动作",
    face: "表情",
    camera: "镜头",
    music: "音乐",
    scene: "场景",
    prop: "道具",
    note: "说明",
    skip: "不要"
};

/** A role as the import sheet shows it: 「角色 2」, 「表情（角色 1）」, 「镜头」 */
export function roleText(r: BundleRole): string {
    if (r.kind === "body") return `角色 ${r.person}`;
    if (r.kind === "face") return `表情（角色 ${r.person}）`;
    return ROLE_LABEL[r.kind];
}

/** The same choice as the import sheet's dropdown value, and back */
export function roleValue(r: BundleRole): string {
    return r.kind === "body" || r.kind === "face" ? `${r.kind}:${r.person}` : r.kind;
}
export function roleFromValue(v: string): BundleRole | null {
    const [kind, p] = v.split(":");
    return normalizeRole({ kind, ...(p ? { person: Number(p) } : {}) });
}
