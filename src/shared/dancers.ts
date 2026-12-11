// Which file of a dance for several people goes to whom. Dances (and pair poses) for two to four people come as one
// .vmd / .vpd per dancer in one folder, told apart by their names: 「A / B」, 「1P / 2P」, 「左 / 右」, or a number.
// The workshop guesses from those; when the names say nothing it goes by name order (and the user swaps by hand).
// Plain strings, no Babylon, so the tests can check it.

import type { SetKind } from "./sets.ts";

export interface FolderPart {
    /** File name without the extension */
    name: string;
    /** From the kind's folder, as the library lists it */
    file: string;
    /** In a folder that is one dance: the dancer it goes to (1 = the first) */
    person?: number;
    /** A stage's or a prop's motion: which of the two it was said to be */
    kind?: SetKind;
    /** A stage's or a prop's motion: the model of 场景道具 it goes on (copied in by 「导入 MMD 项目」) */
    model?: string;
}

/** The files of one folder of 姿势 / 动作 that could go to several people at once */
export interface FolderParts {
    /** Poses and motions that move someone (one per dancer, in a dance for several) */
    bodies: FolderPart[];
    /** Face / lip-sync files */
    faces: FolderPart[];
    /** A camera or music is there too (a dance's set) */
    set: boolean;
    /** The folder is one dance (see shared/bundle.ts): who dances which file is said by `person` */
    bundle?: boolean;
    /** Stages' and props' motions: they play on the stage or prop they move (from 场景道具) */
    sets?: FolderPart[];
}

/** How the names were told apart */
export type PartScheme = "player" | "letter" | "side" | "number" | "order";

export const SCHEME_LABEL: Record<PartScheme, string> = {
    player: "文件名里的 1P / 2P",
    letter: "文件名里的 A / B",
    side: "文件名里的 左 / 右",
    number: "文件名里的编号",
    order: "文件名的顺序"
};

export interface PartGuess {
    scheme: PartScheme;
    /** Indexes into the names, in the order they go to the people (the first one to the first person...) */
    order: number[];
}

const norm = (s: string): string => s.normalize("NFKC").toLowerCase();

/** 1P / 2P / P1 / Player 2 / 1人目 */
function playerKey(name: string): number | null {
    const n = norm(name);
    const m =
        n.match(/(?:^|[^a-z0-9])([1-4])\s*p(?![a-z])/) ??
        n.match(/(?:^|[^a-z0-9])p(?:layer)?\s*([1-4])(?![0-9])/) ??
        n.match(/([1-4])\s*人目/);
    return m ? Number(m[1]) : null;
}

/** A single letter A–D standing on its own: 「dance_A」「モーションB」「A.vmd」 */
function letterKey(name: string): number | null {
    const n = norm(name);
    const all = [...n.matchAll(/(?:^|[^a-z0-9])([a-d])(?![a-z0-9])/g)];
    const last = all[all.length - 1];
    return last ? last[1]!.charCodeAt(0) - 97 : null;
}

/**
 * 左 / 中 / 右 (and left / center / right, L / C / R): 0 left, 1 middle, 2 right, as seen from the front. A name with
 * both 左 and 右 (「左右反転」) says nothing.
 */
function sideKey(name: string): number | null {
    const n = norm(name);
    const left = /左|left|(?:^|[^a-z0-9])l(?![a-z0-9])/.test(n);
    const right = /右|right|(?:^|[^a-z0-9])r(?![a-z0-9])/.test(n);
    const middle = /中央|真ん中|センター|center|centre|中|(?:^|[^a-z0-9])c(?![a-z0-9])/.test(n);
    if (left && right) return null;
    if (left) return 0;
    if (right) return 2;
    if (middle) return 1;
    return null;
}

const CIRCLED = "①②③④⑤⑥⑦⑧⑨";

/** The last number in the name (「dance1」「モーション_02」「③」) */
function numberKey(name: string): number | null {
    const raw = name.normalize("NFC");
    for (const [i, c] of [...CIRCLED].entries()) if (raw.includes(c)) return i + 1;
    const all = [...norm(name).matchAll(/\d+/g)];
    const last = all[all.length - 1];
    return last ? Number(last[0]) : null;
}

const SCHEMES: [Exclude<PartScheme, "order">, (name: string) => number | null][] = [
    ["player", playerKey],
    ["letter", letterKey],
    ["side", sideKey],
    ["number", numberKey]
];

/** The key a name has under a way of telling them apart (null: it has none) */
export function partKey(scheme: PartScheme, name: string): number | null {
    return SCHEMES.find(([s]) => s === scheme)?.[1](name) ?? null;
}

/**
 * The order several dancers' files go to the people: by the first way of telling them apart that gives every name a
 * key of its own, else by name.
 */
export function guessParts(names: readonly string[]): PartGuess {
    const idx = names.map((_, i) => i);
    if (names.length >= 2) {
        for (const [scheme, key] of SCHEMES) {
            const keys = names.map(key);
            if (keys.some((k) => k === null) || new Set(keys).size !== keys.length) continue;
            return { scheme, order: idx.sort((a, b) => keys[a]! - keys[b]!) };
        }
    }
    return { scheme: "order", order: idx.sort((a, b) => names[a]!.localeCompare(names[b]!, "zh", { numeric: true })) };
}

/**
 * Face files that go with the dancers' files, by the same key (「A_lip」 with 「A」): for each face file, the index of
 * the body it goes with, or -1. Only when the bodies were told apart by their names.
 */
export function matchFaces(scheme: PartScheme, bodies: readonly string[], faces: readonly string[]): number[] {
    if (scheme === "order") return faces.map(() => -1);
    const keys = bodies.map((b) => partKey(scheme, b));
    return faces.map((f) => {
        const k = partKey(scheme, f);
        return k === null ? -1 : keys.indexOf(k);
    });
}

/** Folders with this many dancers' files at most are offered 「一键分给大家」 (more is a collection, not one dance) */
export const MAX_PARTS = 6;
