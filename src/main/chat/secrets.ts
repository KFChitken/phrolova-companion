// The Claude API key. It is encrypted with Electron's safeStorage (on macOS the encryption key lives in
// the Keychain) and saved as userData/api-key.bin; it is never written to config.json or the repo.
// ANTHROPIC_API_KEY in the environment works too, for running from a terminal.
import { safeStorage } from "electron";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";

export type KeySource = "saved" | "env";

export class KeyStore {
    constructor(private readonly file: string) {}

    get(): { key: string; source: KeySource } | null {
        if (existsSync(this.file) && safeStorage.isEncryptionAvailable()) {
            try {
                const key = safeStorage.decryptString(readFileSync(this.file));
                if (key) return { key, source: "saved" };
            } catch {
                // Encrypted on another machine or by another build: ask for it again
            }
        }
        const env = process.env["ANTHROPIC_API_KEY"]?.trim();
        return env ? { key: env, source: "env" } : null;
    }

    /** Saves a new key; returns false when the system can't encrypt (then nothing is written) */
    set(key: string): boolean {
        if (!safeStorage.isEncryptionAvailable()) return false;
        writeFileSync(this.file, safeStorage.encryptString(key.trim()), { mode: 0o600 });
        return true;
    }

    clear(): void {
        rmSync(this.file, { force: true });
    }
}
