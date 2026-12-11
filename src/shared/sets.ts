// 场景道具: stages, rooms and props put on the workshop's stage beside the people. They live in the library's
// 场景道具 folder (a 场景 folder and a 道具 folder in it: which one says what it is), each copied in with its textures.
// A scene stands under everyone (the workshop's own floor and grid go while one is there); a prop stands on the floor
// or is held: it follows a bone of someone on the stage (her right hand, left hand, head or back). A dance's folder
// may hold motions for a stage or a prop (its lights, a microphone): they play on the one whose bones they move.
// Plain data and checks only, so the tests and both processes use it.

import { MAX_CAST } from "./cast.ts";

/** What a set piece is: a scene stands under everyone, a prop is a thing someone holds or puts down */
export type SetKind = "scene" | "prop";

/** The library's folder of them, and its two folders */
export const SET_FOLDER_NAMES: Record<SetKind, string> = { scene: "场景", prop: "道具" };

/** Model files a set piece can be: MMD models, MMD's accessories (.x), glTF */
export const SET_EXTS: readonly string[] = [".pmx", ".pmd", ".x", ".glb", ".gltf"];

/** Up to this many on the stage at once (a stage, a sky, a few things in hands) */
export const MAX_SETS = 12;

/** Where someone holds a prop: the bones it follows, the first the model has */
export type HoldBone = "right" | "left" | "head" | "back";
export const HOLD_BONES: Record<HoldBone, readonly string[]> = {
    right: ["右手首", "右手捩", "右ひじ"],
    left: ["左手首", "左手捩", "左ひじ"],
    head: ["頭", "首"],
    back: ["上半身2", "上半身"]
};
export const HOLD_LABEL: Record<HoldBone, string> = { right: "右手", left: "左手", head: "头上", back: "背上" };
const HOLDS = Object.keys(HOLD_BONES) as HoldBone[];

/** The first of a hold's bones that a model has, or null */
export function holdBoneName(hold: HoldBone, bones: readonly string[] | { has(name: string): boolean }): string | null {
    const has = (n: string): boolean => (Array.isArray(bones) ? bones.includes(n) : (bones as { has(name: string): boolean }).has(n));
    return HOLD_BONES[hold].find(has) ?? null;
}

export type Vec3 = [number, number, number];
export type Quat = [number, number, number, number];

/** A set piece on the stage, as kept between sessions and in combos */
export interface SetMember {
    /** The model's file in 场景道具, "/" between folders: 「场景/某舞台/stage.pmx」 */
    file: string;
    kind: SetKind;
    /** On the floor: where it is in the world. Held: where it is from the bone it follows */
    pos: Vec3;
    rot: Quat;
    scale: number;
    /** Held by someone: her place in the cast (0 = the first) and where on her */
    hold: { actor: number; bone: HoldBone } | null;
    hidden: boolean;
}

const IDENTITY: Quat = [0, 0, 0, 1];

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const finite = (v: unknown, lo: number, hi: number, d: number): number => (typeof v === "number" && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d);

/** A file in 场景道具 as listed: a path from that folder, no "..", nothing hidden, one of the model extensions */
export function setFileName(v: unknown): string | null {
    if (typeof v !== "string" || !v || v.length > 600 || /[\\\u0000]/.test(v)) return null;
    const parts = v.split("/");
    if (parts.length > 8 || parts.some((p) => !p || p === "." || p === ".." || p.startsWith(".") || p.length > 255)) return null;
    const dot = v.lastIndexOf(".");
    return dot > 0 && SET_EXTS.includes(v.slice(dot).toLowerCase()) ? v : null;
}

/** What a file of 场景道具 is, by the folder it is in (場景 / 道具 at the top); elsewhere by its name */
export function setKindOf(file: string): SetKind {
    const top = file.split("/")[0] ?? "";
    if (top === SET_FOLDER_NAMES.scene) return "scene";
    if (top === SET_FOLDER_NAMES.prop) return "prop";
    return STAGE_NAME.test(file) ? "scene" : "prop";
}

/** Names that say a model is a stage or a room */
export const STAGE_NAME = /stage|舞台|ステージ|场景|場景|背景|房间|部屋|room|ルーム|教室|天空|sky|スカイ|地面|floor/i;

export function normalizeSetMember(raw: unknown): SetMember | null {
    const r = obj(raw);
    const file = setFileName(r.file);
    if (!file) return null;
    const kind: SetKind = r.kind === "scene" || r.kind === "prop" ? r.kind : setKindOf(file);
    const p = Array.isArray(r.pos) ? r.pos : [];
    const pos: Vec3 = [0, 1, 2].map((i) => finite(p[i], -5000, 5000, 0)) as Vec3;
    const q = Array.isArray(r.rot) ? r.rot : [];
    let rot: Quat = [0, 1, 2, 3].map((i) => finite(q[i], -1, 1, IDENTITY[i]!)) as Quat;
    const len = Math.hypot(...rot);
    rot = len > 1e-6 ? (rot.map((v) => v / len) as Quat) : [...IDENTITY];
    const h = obj(r.hold);
    const actor = h.actor;
    const bone = h.bone;
    const hold =
        typeof actor === "number" && Number.isInteger(actor) && actor >= 0 && actor < MAX_CAST && HOLDS.includes(bone as HoldBone) ? { actor, bone: bone as HoldBone } : null;
    return { file, kind, pos, rot, scale: finite(r.scale, 0.01, 100, 1), hold, hidden: r.hidden === true };
}

export function normalizeSets(raw: unknown): SetMember[] {
    if (!Array.isArray(raw)) return [];
    return raw
        .map(normalizeSetMember)
        .filter((m): m is SetMember => !!m)
        .slice(0, MAX_SETS);
}

/** A new set piece, where it goes before it is placed (the window places it once it has loaded) */
export function newSetMember(file: string, kind: SetKind = setKindOf(file)): SetMember {
    return { file, kind, pos: [0, 0, 0], rot: [...IDENTITY], scale: 1, hold: null, hidden: false };
}

/**
 * Whether a prop is a thing to hold (a microphone, a fan, a sword, a cup) rather than one to put down (a chair, a
 * microphone stand): its size in MMD units (12.5 to a metre). Long things must be thin to be held.
 */
export function heldBySize(size: { x: number; y: number; z: number }): boolean {
    const d = [size.x, size.y, size.z].map((v) => (Number.isFinite(v) ? Math.abs(v) : 0)).sort((a, b) => b - a);
    return d[0]! > 0 && d[0]! <= 14 && d[1]! <= 4;
}

// ---------- which stage or prop a motion moves ----------

/** Bones every dancing model has: a motion that moves none of them moves a stage or a prop */
export const BODY_BONES: readonly string[] = ["センター", "グルーブ", "上半身", "下半身", "左足ＩＫ", "右足ＩＫ", "首", "頭", "左腕", "右腕", "全ての親"];

/** A motion (the bones it moves) is a stage's or a prop's: it moves bones, none of them a dancer's */
export function movesNoBody(bones: Iterable<string>): boolean {
    let any = false;
    for (const b of bones) {
        if (BODY_BONES.includes(b)) return false;
        any = true;
    }
    return any;
}

/**
 * Bones nearly every model has: alone they say nothing about which model a motion was made for. A stage's motion
 * moving only these goes on any stage.
 */
const COMMON_BONES = new Set(["全ての親", "センター", "グルーブ", "操作中心", "root", "Root", "ルート", "親"]);

/**
 * How well a motion fits a model, by the bones it moves that the model has: 0 (none of its own bones are there) to 1
 * (all of them are). A motion that moves only common bones (全ての親, センター) fits any model a little (0.25).
 */
export function boneFit(motionBones: Iterable<string>, modelBones: ReadonlySet<string>): number {
    const own: string[] = [];
    let common = 0;
    for (const b of motionBones) {
        if (COMMON_BONES.has(b)) {
            if (modelBones.has(b)) common++;
        } else own.push(b);
    }
    if (!own.length) return common ? 0.25 : 0;
    const hit = own.filter((b) => modelBones.has(b)).length;
    return hit / own.length;
}

/** A motion goes on a model when this much of what it moves is there */
export const FIT_ENOUGH = 0.5;

/**
 * Which model each motion goes on: the best fitting one of its kind first (each model gets one motion), then of any
 * kind. `models`: the set pieces' kinds and bones. Returns, per motion, the model's index or -1.
 */
export function matchSetMotions(motions: readonly { kind: SetKind | null; bones: readonly string[] }[], models: readonly { kind: SetKind; bones: ReadonlySet<string> }[]): number[] {
    const out = motions.map(() => -1);
    const taken = new Set<number>();
    const pairs: { m: number; s: number; fit: number; same: boolean }[] = [];
    motions.forEach((mo, m) => {
        models.forEach((md, s) => {
            const fit = boneFit(mo.bones, md.bones);
            if (fit >= FIT_ENOUGH || (fit > 0 && fit < FIT_ENOUGH && mo.bones.every((b) => COMMON_BONES.has(b)))) pairs.push({ m, s, fit, same: !mo.kind || mo.kind === md.kind });
        });
    });
    // same kind first, then the better fit
    pairs.sort((a, b) => Number(b.same) - Number(a.same) || b.fit - a.fit);
    for (const p of pairs) {
        if (out[p.m]! >= 0 || taken.has(p.s)) continue;
        out[p.m] = p.s;
        taken.add(p.s);
    }
    return out;
}

// ---------- what a set piece needs beside it ----------

/**
 * The files a model points at (its textures), as written in it, made into paths relative to the model's folder with
 * "/" between folders. MMD writes them with "\" and may add a sphere map after a "*" (「tex.png*sph.spa」).
 */
export function textureRefs(raw: readonly string[]): string[] {
    const out = new Set<string>();
    for (const r of raw) {
        for (const piece of r.split("*")) {
            const p = piece.trim().replace(/\\/g, "/").replace(/^\.\//, "");
            if (!p || /^[a-z][a-z0-9+.-]*:/i.test(p) || p.startsWith("/") || p.includes("\u0000")) continue;
            // MMD's own toon pictures (toon01.bmp…) come with MMD, not with the model
            if (/^toon(0[0-9]|10)\.bmp$/i.test(p)) continue;
            out.add(p);
        }
    }
    return [...out];
}
