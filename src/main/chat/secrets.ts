// The API keys: Claude's (userData/api-key.bin) and 阿里云百炼's (userData/bailian-key.bin). Each is encrypted with
// Electron's safeStorage (on macOS the encryption key lives in the Keychain); never written to config.json or the repo.
// ANTHROPIC_API_KEY / DASHSCOPE_API_KEY in the environment work too, for running from a terminal.
import { safeStorage } from "electron";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";

export type KeySource = "saved" | "env";

export class KeyStore {
    constructor(
        private readonly file: string,
        /** The environment variable that may hold the key instead */
        private readonly envVar = "ANTHROPIC_API_KEY"
    ) {}

    get(): { key: string; source: KeySource } | null {
        if (existsSync(this.file) && safeStorage.isEncryptionAvailable()) {
            try {
                const key = safeStorage.decryptString(readFileSync(this.file));
                if (key) return { key, source: "saved" };
            } catch {
                // Encrypted on another machine or by another build: ask for it again
            }
        }
        const env = process.env[this.envVar]?.trim();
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
