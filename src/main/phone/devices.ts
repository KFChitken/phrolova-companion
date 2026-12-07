// Phones allowed to talk to her, and the one-time pairing code that lets a new phone in.
//
// A phone gets a long random token when it pairs; only a hash of it is stored (phone-devices.json in the
// app's data folder), so the file alone can't be used to get in. The pairing code is six digits, shown on
// the Mac, good for ten minutes and five wrong tries.
import { createHash, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

export interface Device {
    id: string;
    name: string;
    /** sha256 of the token, hex */
    tokenHash: string;
    createdAt: string;
    lastSeenAt: string | null;
}

const hash = (token: string): string => createHash("sha256").update(token).digest("hex");

/** Don't rewrite the file for every request: a phone's "last seen" is saved at most this often */
const SEEN_WRITE_MS = 5 * 60_000;

export class DeviceStore {
    private devices: Device[] = [];
    private lastWrite = 0;

    constructor(
        private readonly file: string,
        private readonly now: () => Date = () => new Date()
    ) {
        try {
            const raw = JSON.parse(readFileSync(file, "utf8")) as { devices?: unknown };
            if (Array.isArray(raw.devices)) {
                this.devices = raw.devices.filter(
                    (d): d is Device =>
                        !!d && typeof d === "object" && typeof (d as Device).id === "string" && typeof (d as Device).tokenHash === "string"
                );
            }
        } catch {
            // no phones yet
        }
    }

    list(): Device[] {
        return this.devices.map((d) => ({ ...d }));
    }

    /** A new phone: returns its token (shown to the phone once, never stored) */
    add(name: string): { device: Device; token: string } {
        const token = randomBytes(32).toString("base64url");
        const clean = name.replace(/[\u0000-\u001f]/g, "").trim().slice(0, 40) || "手机";
        const device: Device = {
            id: randomBytes(6).toString("hex"),
            name: clean,
            tokenHash: hash(token),
            createdAt: this.now().toISOString(),
            lastSeenAt: this.now().toISOString()
        };
        this.devices.push(device);
        this.save();
        return { device: { ...device }, token };
    }

    /** The phone this token belongs to, or null */
    check(token: string | null | undefined): Device | null {
        if (!token || token.length < 20 || token.length > 200) return null;
        const h = Buffer.from(hash(token), "hex");
        const found = this.devices.find((d) => {
            const other = Buffer.from(d.tokenHash, "hex");
            return other.length === h.length && timingSafeEqual(other, h);
        });
        if (!found) return null;
        found.lastSeenAt = this.now().toISOString();
        if (this.now().getTime() - this.lastWrite > SEEN_WRITE_MS) this.save();
        return { ...found };
    }

    remove(id: string): boolean {
        const before = this.devices.length;
        this.devices = this.devices.filter((d) => d.id !== id);
        if (this.devices.length === before) return false;
        this.save();
        return true;
    }

    private save(): void {
        this.lastWrite = this.now().getTime();
        mkdirSync(dirname(this.file), { recursive: true });
        const tmp = `${this.file}.tmp`;
        writeFileSync(tmp, JSON.stringify({ devices: this.devices }, null, 2), { encoding: "utf8", mode: 0o600 });
        renameSync(tmp, this.file);
    }
}

export const PAIR_MINUTES = 10;
const MAX_TRIES = 5;

/** The six-digit code a new phone types in */
export class Pairing {
    private current: { code: string; expiresAt: number; tries: number } | null = null;

    constructor(private readonly now: () => number = () => Date.now()) {}

    /** Shows a new code (the old one stops working) */
    start(): { code: string; expiresAt: number } {
        const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
        this.current = { code, expiresAt: this.now() + PAIR_MINUTES * 60_000, tries: 0 };
        return { code, expiresAt: this.current.expiresAt };
    }

    stop(): void {
        this.current = null;
    }

    /** The code being shown, if it is still good */
    active(): { code: string; expiresAt: number } | null {
        if (this.current && this.current.expiresAt <= this.now()) this.current = null;
        return this.current ? { code: this.current.code, expiresAt: this.current.expiresAt } : null;
    }

    /** Uses the code up when it matches; too many wrong tries end it */
    take(code: string): "ok" | "wrong" | "none" {
        const cur = this.active() && this.current;
        if (!cur) return "none";
        const clean = String(code).replace(/\s/g, "");
        if (/^\d{6}$/.test(clean) && timingSafeEqual(Buffer.from(clean), Buffer.from(cur.code))) {
            this.current = null;
            return "ok";
        }
        cur.tries++;
        if (cur.tries >= MAX_TRIES) this.current = null;
        return "wrong";
    }
}
