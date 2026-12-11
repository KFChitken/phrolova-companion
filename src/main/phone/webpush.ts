// Web Push from this Mac straight to the phone's push service (Apple's for an iPhone): no server of ours in
// between and nothing to pay. The phone's page subscribes with the Mac's VAPID public key; the Mac encrypts each
// message for that phone (RFC 8291, aes128gcm) and signs a short JWT that says it is the Mac sending (RFC 8292).
// Node's crypto only: no library. Plain functions, so the tests can check them against the RFC's own example.
import { createCipheriv, createDecipheriv, createECDH, createPrivateKey, generateKeyPairSync, hkdfSync, randomBytes, sign } from "node:crypto";

export interface VapidKeys {
    /** The uncompressed P-256 point (65 bytes), base64url: what the page passes to pushManager.subscribe */
    publicKey: string;
    /** The private scalar (32 bytes), base64url */
    privateKey: string;
}

/** What the page's PushSubscription.toJSON() gives */
export interface PushSubscriptionJson {
    endpoint: string;
    keys: { p256dh: string; auth: string };
}

export const b64url = (b: Uint8Array): string => Buffer.from(b).toString("base64url");
export const fromB64url = (s: string): Buffer => Buffer.from(s, "base64url");

export function generateVapidKeys(): VapidKeys {
    const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
    const pub = publicKey.export({ format: "jwk" });
    const priv = privateKey.export({ format: "jwk" });
    const point = Buffer.concat([Buffer.from([4]), fromB64url(pub.x!), fromB64url(pub.y!)]);
    return { publicKey: b64url(point), privateKey: priv.d! };
}

/** A subscription as the page sent it, checked: a P-256 point and a 16-byte secret */
export function validSubscription(raw: unknown): PushSubscriptionJson | null {
    const r = raw as Partial<PushSubscriptionJson> | null;
    if (!r || typeof r.endpoint !== "string" || !r.keys || typeof r.keys !== "object") return null;
    const { p256dh, auth } = r.keys as Partial<PushSubscriptionJson["keys"]>;
    if (typeof p256dh !== "string" || typeof auth !== "string") return null;
    let url: URL;
    try {
        url = new URL(r.endpoint);
    } catch {
        return null;
    }
    if (r.endpoint.length > 2048 || (url.protocol !== "https:" && url.protocol !== "http:")) return null;
    const point = fromB64url(p256dh);
    if (point.length !== 65 || point[0] !== 4 || fromB64url(auth).length !== 16) return null;
    return { endpoint: r.endpoint, keys: { p256dh, auth } };
}

/** The push services a phone's subscription may point at (anything else would make the Mac post to it) */
export function knownPushService(endpoint: string): boolean {
    try {
        const u = new URL(endpoint);
        if (u.protocol !== "https:") return false;
        const h = u.hostname.toLowerCase();
        return (
            h === "push.apple.com" ||
            h.endsWith(".push.apple.com") ||
            h === "fcm.googleapis.com" ||
            h === "android.googleapis.com" ||
            h.endsWith(".push.services.mozilla.com") ||
            h.endsWith(".notify.windows.com")
        );
    } catch {
        return false;
    }
}

// ---------- RFC 8291: the message, encrypted for one phone ----------

const hkdf = (salt: Uint8Array, ikm: Uint8Array, info: Uint8Array, length: number): Buffer => Buffer.from(hkdfSync("sha256", ikm, salt, info, length));

/** Records are this big; a push message is one record (Apple takes 4 KB at most) */
const RECORD_SIZE = 4096;

/**
 * The aes128gcm body for one subscription. `salt` and `serverPrivate` are for the tests (the RFC's example);
 * normally both are fresh for every message.
 */
export function encryptPush(payload: Uint8Array, sub: PushSubscriptionJson["keys"], opts: { salt?: Uint8Array; serverPrivate?: Uint8Array } = {}): Buffer {
    const uaPublic = fromB64url(sub.p256dh);
    const authSecret = fromB64url(sub.auth);
    const ecdh = createECDH("prime256v1");
    if (opts.serverPrivate) ecdh.setPrivateKey(Buffer.from(opts.serverPrivate));
    else ecdh.generateKeys();
    const asPublic = ecdh.getPublicKey();
    const shared = ecdh.computeSecret(uaPublic);
    const keyInfo = Buffer.concat([Buffer.from("WebPush: info\0"), uaPublic, asPublic]);
    const ikm = hkdf(authSecret, shared, keyInfo, 32);
    const salt = Buffer.from(opts.salt ?? randomBytes(16));
    const cek = hkdf(salt, ikm, Buffer.from("Content-Encoding: aes128gcm\0"), 16);
    const nonce = hkdf(salt, ikm, Buffer.from("Content-Encoding: nonce\0"), 12);
    // the last (only) record ends with 0x02, no padding
    const plain = Buffer.concat([Buffer.from(payload), Buffer.from([2])]);
    if (plain.length + 16 > RECORD_SIZE - 86) throw new Error("push message too long");
    const cipher = createCipheriv("aes-128-gcm", cek, nonce);
    const sealed = Buffer.concat([cipher.update(plain), cipher.final(), cipher.getAuthTag()]);
    const header = Buffer.alloc(21);
    salt.copy(header, 0);
    header.writeUInt32BE(RECORD_SIZE, 16);
    header.writeUInt8(asPublic.length, 20);
    return Buffer.concat([header, asPublic, sealed]);
}

/** The other way round, as the phone does it (the tests read what the Mac sent with this) */
export function decryptPush(body: Uint8Array, uaPrivate: Uint8Array, authSecret: Uint8Array): Buffer {
    const b = Buffer.from(body);
    const salt = b.subarray(0, 16);
    const idLen = b.readUInt8(20);
    const asPublic = b.subarray(21, 21 + idLen);
    const sealed = b.subarray(21 + idLen);
    const ecdh = createECDH("prime256v1");
    ecdh.setPrivateKey(Buffer.from(uaPrivate));
    const uaPublic = ecdh.getPublicKey();
    const shared = ecdh.computeSecret(asPublic);
    const keyInfo = Buffer.concat([Buffer.from("WebPush: info\0"), uaPublic, asPublic]);
    const ikm = hkdf(authSecret, shared, keyInfo, 32);
    const cek = hkdf(salt, ikm, Buffer.from("Content-Encoding: aes128gcm\0"), 16);
    const nonce = hkdf(salt, ikm, Buffer.from("Content-Encoding: nonce\0"), 12);
    const decipher = createDecipheriv("aes-128-gcm", cek, nonce);
    decipher.setAuthTag(sealed.subarray(sealed.length - 16));
    const plain = Buffer.concat([decipher.update(sealed.subarray(0, sealed.length - 16)), decipher.final()]);
    // strip the padding back to the delimiter
    let end = plain.length - 1;
    while (end >= 0 && plain[end] === 0) end--;
    if (end < 0 || plain[end] !== 2) throw new Error("not the last record");
    return plain.subarray(0, end);
}

// ---------- RFC 8292: who is sending ----------

/** The JWT the push service checks: signed with the Mac's VAPID key, for that push service's origin */
export function vapidToken(audience: string, subject: string, keys: VapidKeys, expiresAt: number): string {
    const enc = (o: object): string => b64url(Buffer.from(JSON.stringify(o)));
    const unsigned = `${enc({ typ: "JWT", alg: "ES256" })}.${enc({ aud: audience, exp: Math.floor(expiresAt / 1000), sub: subject })}`;
    const point = fromB64url(keys.publicKey);
    const key = createPrivateKey({
        format: "jwk",
        key: { kty: "EC", crv: "P-256", d: keys.privateKey, x: b64url(point.subarray(1, 33)), y: b64url(point.subarray(33, 65)) }
    });
    const signature = sign("sha256", Buffer.from(unsigned), { key, dsaEncoding: "ieee-p1363" });
    return `${unsigned}.${b64url(signature)}`;
}

export type PushFetch = (url: string, init: { method: "POST"; headers: Record<string, string>; body: Uint8Array }) => Promise<{ status: number; text: () => Promise<string> }>;

export interface PushSendResult {
    status: number;
    /** The subscription is gone (unsubscribed, the app removed): forget it */
    gone: boolean;
    /** The push service's reason, when it refused */
    reason?: string;
}

/** Tokens are kept for a while: Apple asks not to make a new one more than once an hour */
const TOKEN_LIFE_MS = 12 * 3600_000;
const TOKEN_REUSE_MS = 6 * 3600_000;

/** Sends messages; keeps one signed token per push service for a few hours */
export class PushSender {
    private tokens = new Map<string, { token: string; madeAt: number }>();
    private readonly keys: () => VapidKeys;
    private readonly fetcher: PushFetch;
    private readonly now: () => number;

    constructor(keys: () => VapidKeys, fetcher: PushFetch, now: () => number = Date.now) {
        this.keys = keys;
        this.fetcher = fetcher;
        this.now = now;
    }

    async send(sub: PushSubscriptionJson, subject: string, payload: object, opts: { ttl?: number; urgency?: "normal" | "high"; topic?: string } = {}): Promise<PushSendResult> {
        const audience = new URL(sub.endpoint).origin;
        const keys = this.keys();
        const t = this.now();
        let kept = this.tokens.get(`${audience} ${subject}`);
        if (!kept || t - kept.madeAt > TOKEN_REUSE_MS) {
            kept = { token: vapidToken(audience, subject, keys, t + TOKEN_LIFE_MS), madeAt: t };
            this.tokens.set(`${audience} ${subject}`, kept);
        }
        const headers: Record<string, string> = {
            "Content-Type": "application/octet-stream",
            "Content-Encoding": "aes128gcm",
            TTL: String(opts.ttl ?? 3600),
            Urgency: opts.urgency ?? "normal",
            Authorization: `vapid t=${kept.token}, k=${keys.publicKey}`
        };
        if (opts.topic) headers["Topic"] = opts.topic.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 32);
        const body = encryptPush(Buffer.from(JSON.stringify(payload)), sub.keys);
        const res = await this.fetcher(sub.endpoint, { method: "POST", headers, body });
        if (res.status >= 200 && res.status < 300) return { status: res.status, gone: false };
        let reason: string | undefined;
        try {
            const text = await res.text();
            reason = (JSON.parse(text) as { reason?: string }).reason ?? text.slice(0, 200);
        } catch {
            // no body
        }
        return { status: res.status, gone: res.status === 404 || res.status === 410, reason };
    }
}
