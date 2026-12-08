// Finds every MMD model in a folder (and its sub-folders), for "add all models in a folder".
import { createHash } from "node:crypto";
import { closeSync, openSync, readdirSync, readFileSync, readSync, statSync } from "node:fs";
import { join } from "node:path";
import { type PmxInfo, pmxInfo, pmxVertexCount, SKIP_DIRS } from "../shared/wardrobe.ts";

/**
 * True for a PMX that is only a stand-in (texture packs ship an "empty.pmx": a 24-vertex box), or a file that cannot
 * be read. Real character models have thousands of vertices.
 */
function isPlaceholder(path: string): boolean {
    let fd: number | undefined;
    try {
        fd = openSync(path, "r");
        const head = Buffer.alloc(64 * 1024);
        const n = readSync(fd, head, 0, head.length, 0);
        const vertices = pmxVertexCount(head.subarray(0, n));
        return vertices !== null && vertices < MIN_VERTICES;
    } catch {
        return true;
    } finally {
        if (fd !== undefined) closeSync(fd);
    }
}

const MIN_VERTICES = 100;

/** How deep to look below the chosen folder: download folders nest a few levels, not more */
const MAX_DEPTH = 6;

export interface ScanResult {
    /** Model files found, one per distinct file (byte-identical copies are listed once) */
    found: string[];
    /** Byte-identical copies that were left out, e.g. the same model extracted twice */
    duplicates: string[];
}

/**
 * Lists the .pmx / .pmd files under `root`, sorted by path. Placeholder files (tiny "empty.pmx") are skipped, and
 * when the same file sits in several places only the first one (by path) is kept. `known` = files already in the
 * wardrobe: copies of those count as duplicates too.
 */
export function scanModels(root: string, known: string[] = []): ScanResult {
    const files: string[] = [];
    const walk = (dir: string, depth: number): void => {
        let entries;
        try {
            entries = readdirSync(dir, { withFileTypes: true });
        } catch {
            return; // unreadable folder: skip it
        }
        for (const e of entries) {
            if (e.name.startsWith(".")) continue;
            const p = join(dir, e.name);
            if (e.isDirectory()) {
                if (depth < MAX_DEPTH && !SKIP_DIRS.has(e.name) && !e.name.endsWith(".app")) walk(p, depth + 1);
            } else if (e.isFile() && /\.(pmx|pmd)$/i.test(e.name)) {
                if (!isPlaceholder(p)) files.push(p);
            }
        }
    };
    walk(root, 0);
    files.sort((a, b) => a.localeCompare(b));

    const seen = new Map<string, string>();
    const keyOf = (p: string): string | null => {
        try {
            const buf = readFileSync(p);
            return `${buf.length}:${createHash("sha1").update(buf).digest("hex")}`;
        } catch {
            return null;
        }
    };
    for (const p of known) {
        const k = keyOf(p);
        if (k && !seen.has(k)) seen.set(k, p);
    }
    const found: string[] = [];
    const duplicates: string[] = [];
    for (const p of files) {
        if (known.includes(p)) {
            found.push(p);
            continue;
        }
        const k = keyOf(p);
        if (k && seen.has(k)) duplicates.push(p);
        else {
            if (k) seen.set(k, p);
            found.push(p);
        }
    }
    return { found, duplicates };
}

/** What each model file says about itself, read once per version of the file (size + time it was changed) */
const infoCache = new Map<string, { key: string; info: PmxInfo | null }>();

/**
 * The name, English name and comment in a model file's header (the first 64 KB: enough for any comment worth
 * reading), or null for a file that is gone or not a model. Cheap to call again: the file is only stat'ed.
 */
export function readModelInfo(path: string): PmxInfo | null {
    let key: string;
    try {
        const st = statSync(path);
        key = `${st.size}:${st.mtimeMs}`;
    } catch {
        infoCache.delete(path);
        return null;
    }
    const known = infoCache.get(path);
    if (known?.key === key) return known.info;
    let info: PmxInfo | null = null;
    let fd: number | undefined;
    try {
        fd = openSync(path, "r");
        const head = Buffer.alloc(64 * 1024);
        const n = readSync(fd, head, 0, head.length, 0);
        info = pmxInfo(head.subarray(0, n));
    } catch {
        info = null;
    } finally {
        if (fd !== undefined) closeSync(fd);
    }
    infoCache.set(path, { key, info });
    return info;
}
