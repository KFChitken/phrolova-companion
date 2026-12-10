// His voiceprint: Breeze reads a few sentences, the voice service turns each into 192 numbers that describe
// the voice (not the words), and their average is kept here, encrypted (safeStorage: on macOS the key is in
// the Keychain), as userData/voiceprint.bin. No recording is kept, and no one else's voiceprint ever is.
// The service gets it at every start and tells each sentence heard: him, someone else, or can't tell.
// No Electron imports (the encryption is passed in), so the tests use it directly.
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";

import { NEED_CLIPS } from "../../shared/voice";
import type { VoiceprintProfile } from "./service";

export { NEED_CLIPS };

export interface Crypt {
    available: () => boolean;
    encrypt: (text: string) => Buffer;
    decrypt: (data: Buffer) => string;
}

export interface StoredVoiceprint extends VoiceprintProfile {
    v: 1;
    clips: number;
    /** How alike his own sentences were (the lowest, 0..1): low means a noisy room or a mixed-up recording */
    consistency: number;
    at: string;
}

function unit(v: number[]): number[] {
    const n = Math.sqrt(v.reduce((a, x) => a + x * x, 0));
    return n > 0 ? v.map((x) => x / n) : v;
}

function dot(a: number[], b: number[]): number {
    let s = 0;
    for (let i = 0; i < Math.min(a.length, b.length); i++) s += a[i]! * b[i]!;
    return s;
}

export function average(clips: number[][]): number[] {
    const units = clips.map(unit);
    const len = units[0]?.length ?? 0;
    const sum = new Array<number>(len).fill(0);
    for (const u of units) for (let i = 0; i < len; i++) sum[i]! += u[i] ?? 0;
    return unit(sum);
}

/**
 * Where "him" ends, from how alike his own sentences were: each one is compared with the average of the others.
 * A sentence of his scoring a bit below the least alike of them still counts as him; well below is someone else.
 */
export function thresholds(clips: number[][]): { you: number; other: number; consistency: number } {
    const loo = clips.map((c, i) => dot(unit(c), average(clips.filter((_, j) => j !== i))));
    const consistency = loo.length ? Math.min(...loo) : 0;
    const you = Math.min(0.6, Math.max(0.35, consistency - 0.15));
    const other = Math.min(0.4, Math.max(0.15, you - 0.2));
    return { you: round(you), other: round(other), consistency: round(consistency) };
}

const round = (x: number): number => Math.round(x * 1000) / 1000;

export type SaveResult = { ok: true; voiceprint: StoredVoiceprint } | { ok: false; why: "too-few" | "inconsistent" | "no-encryption" };

export class VoiceprintStore {
    private cached: StoredVoiceprint | null | undefined;

    constructor(
        private readonly file: string,
        private readonly crypt: Crypt,
        private readonly now: () => Date = () => new Date()
    ) {}

    get(): StoredVoiceprint | null {
        if (this.cached !== undefined) return this.cached;
        this.cached = null;
        if (existsSync(this.file) && this.crypt.available()) {
            try {
                const v = JSON.parse(this.crypt.decrypt(readFileSync(this.file))) as StoredVoiceprint;
                if (v.v === 1 && Array.isArray(v.embedding) && v.embedding.length >= 16) this.cached = v;
            } catch {
                // encrypted by another machine or build: record it again
            }
        }
        return this.cached;
    }

    /** Averages his sentences into his voiceprint and keeps it (nothing is kept when it can't be encrypted) */
    save(clips: number[][]): SaveResult {
        if (clips.length < NEED_CLIPS) return { ok: false, why: "too-few" };
        const t = thresholds(clips);
        // his own sentences hardly alike: a noisy room, or more than one person read them
        if (t.consistency < 0.3) return { ok: false, why: "inconsistent" };
        if (!this.crypt.available()) return { ok: false, why: "no-encryption" };
        const v: StoredVoiceprint = {
            v: 1,
            embedding: average(clips).map(round6),
            you: t.you,
            other: t.other,
            clips: clips.length,
            consistency: t.consistency,
            at: this.now().toISOString()
        };
        writeFileSync(this.file, this.crypt.encrypt(JSON.stringify(v)), { mode: 0o600 });
        this.cached = v;
        return { ok: true, voiceprint: v };
    }

    clear(): void {
        rmSync(this.file, { force: true });
        this.cached = null;
    }
}

const round6 = (x: number): number => Math.round(x * 1e6) / 1e6;
