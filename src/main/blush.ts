// Natural blushing for every model in the wardrobe (shared/blushAdapt.ts does the work on the model's bytes).
// The pet, the workshop, her home and the phone call all load models through mmd-local://, so the adapted copy is
// served there: the original file is never changed, the copy is made when a model is loaded and kept in memory for the
// few models in use, and the blush textures are served from a "__blush__" folder that is not really next to the model.
// What each model got (its own blush made to fade, a painted one, or nothing) is kept in a small file for the
// workshop's 「刷新脸红」 list.

import { readFileSync, statSync, writeFileSync } from "node:fs";
import { resolve, sep } from "node:path";
import { crc32, deflateSync } from "node:zlib";
import {
    adaptBlush, BLUSH_ADAPTER_VERSION, BLUSH_TEXTURE_DIR, BLUSH_TEXTURE_NAMES, blushTexture, type BlushReport, type BlushTextureName
} from "../shared/blushAdapt.ts";
import type { BlushModelReport } from "../shared/workshop.ts";

interface Adapted {
    key: string;
    data: Uint8Array | null;
}

/** How many adapted models are kept in memory (the pet's, the workshop's people, her home) */
const KEEP = 4;

export interface BlushService {
    /** The bytes to serve for a wardrobe model's file, or null to serve the file as it is */
    modelBytes: (path: string) => Uint8Array | null;
    /** A blush texture's PNG when `path` ends in __blush__/<version>/<name>.png, else null */
    texture: (path: string) => Uint8Array | null;
    /** What each model got, as last worked out */
    reports: () => Record<string, BlushReport>;
    /** Works every model out again (forgetting the copies in memory); `progress` after each */
    refresh: (models: { path: string; name: string }[], progress: (done: number, total: number) => void) => Promise<BlushModelReport[]>;
}

export function createBlushService(opts: { reportFile: string; isOff: (path: string) => boolean; log?: (line: string) => void }): BlushService {
    const memory = new Map<string, Adapted>();
    let saved: Record<string, BlushReport & { key: string }> = {};
    try {
        const raw = JSON.parse(readFileSync(opts.reportFile, "utf8")) as unknown;
        if (raw && typeof raw === "object") saved = raw as typeof saved;
    } catch {
        // first time
    }
    const save = (): void => {
        try {
            writeFileSync(opts.reportFile, JSON.stringify(saved, null, 1));
        } catch {
            // only the workshop's list needs it
        }
    };
    const keyOf = (path: string): string | null => {
        try {
            const s = statSync(path);
            return `${s.size}-${Math.floor(s.mtimeMs)}-v${BLUSH_ADAPTER_VERSION}`;
        } catch {
            return null;
        }
    };
    const work = (path: string, key: string): Adapted => {
        let result: { report: BlushReport; data: Uint8Array | null };
        try {
            result = adaptBlush(new Uint8Array(readFileSync(path)));
        } catch (e) {
            result = { report: { outcome: "skipped", detail: `出错了（${(e as Error).message}）`, tears: false }, data: null };
        }
        saved[path] = { ...result.report, key };
        save();
        opts.log?.(`blush: ${path} → ${result.report.outcome} (${result.report.detail})`);
        return { key, data: result.data };
    };
    const textures = new Map<string, Uint8Array>();

    return {
        modelBytes: (file) => {
            const path = resolve(file);
            if (!/\.pmx$/i.test(path) || opts.isOff(path)) return null;
            const key = keyOf(path);
            if (!key) return null;
            let hit = memory.get(path);
            if (hit?.key !== key) {
                // known to need nothing: no need to read it
                if (saved[path]?.key === key && (saved[path]!.outcome === "ready" || saved[path]!.outcome === "skipped")) return null;
                hit = work(path, key);
            }
            memory.delete(path);
            memory.set(path, hit);
            while (memory.size > KEEP) memory.delete(memory.keys().next().value!);
            return hit.data;
        },
        texture: (file) => {
            const parts = resolve(file).split(sep);
            const name = parts.at(-1)?.replace(/\.png$/i, "") as BlushTextureName | undefined;
            if (parts.at(-3) !== BLUSH_TEXTURE_DIR || parts.at(-2) !== String(BLUSH_ADAPTER_VERSION) || !name || !BLUSH_TEXTURE_NAMES.includes(name)) return null;
            let png = textures.get(name);
            if (!png) {
                const img = blushTexture(name);
                png = encodePng(img.width, img.height, img.pixels);
                textures.set(name, png);
            }
            return png;
        },
        reports: () => Object.fromEntries(Object.entries(saved).map(([k, { key: _key, ...r }]) => [k, r])),
        refresh: async (models, progress) => {
            memory.clear();
            const out: BlushModelReport[] = [];
            for (const [i, m] of models.entries()) {
                const path = resolve(m.path);
                const key = keyOf(path);
                let report: BlushReport;
                if (!key) report = { outcome: "skipped", detail: "找不到文件", tears: false };
                else if (!/\.pmx$/i.test(path)) report = { outcome: "skipped", detail: "PMD 模型不改", tears: false };
                else {
                    work(path, key);
                    report = saved[path]!;
                }
                const { key: _key, ...clean } = report as BlushReport & { key?: string };
                out.push({ path: m.path, name: m.name, ...clean, off: opts.isOff(path) });
                progress(i + 1, models.length);
                // let the window and the pet breathe between models (each takes a moment)
                await new Promise((r) => setImmediate(r));
            }
            return out;
        }
    };
}

/** An RGBA PNG (8 bits a channel, no filtering) */
export function encodePng(width: number, height: number, rgba: Uint8Array): Uint8Array {
    const raw = Buffer.alloc((width * 4 + 1) * height);
    for (let y = 0; y < height; y++) {
        raw[y * (width * 4 + 1)] = 0;
        Buffer.from(rgba.buffer, rgba.byteOffset + y * width * 4, width * 4).copy(raw, y * (width * 4 + 1) + 1);
    }
    const chunk = (type: string, data: Buffer): Buffer => {
        const len = Buffer.alloc(4);
        len.writeUInt32BE(data.length);
        const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
        const crc = Buffer.alloc(4);
        crc.writeUInt32BE(crc32(body) >>> 0);
        return Buffer.concat([len, body, crc]);
    };
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(width, 0);
    ihdr.writeUInt32BE(height, 4);
    ihdr[8] = 8;
    ihdr[9] = 6;
    return new Uint8Array(Buffer.concat([
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
        chunk("IHDR", ihdr),
        chunk("IDAT", deflateSync(raw)),
        chunk("IEND", Buffer.alloc(0))
    ]));
}
