// The video call: the Mac draws her in a window nobody sees, encodes the picture, and sends it with her voice to the
// phone over the same connection as the chat (Tailscale Serve, HTTPS). This file is the wire format between the
// two, and the few settings both sides know. Pure code, shared by the main process, the call window, the phone page
// and the tests.
//
// The call stream (GET /api/call/stream) is a sequence of messages, each: kind (1 byte) + length (4 bytes, big
// endian) + that many bytes.
//   kind 0  JSON (CallControl), UTF-8
//   kind 1  a video chunk: key (1 byte, 1 = key frame) + time (8 bytes, float64, ms on the Mac's clock) + the chunk
//   kind 2  her voice: time (8 bytes, float64 ms) + sample rate (4 bytes) + 16-bit little-endian mono PCM
// Times are the call window's performance.now(): the phone plays the picture and the voice on one timeline.

export const CALL_FPS = 30;

/**
 * Codecs the phone may ask for, best first: H.264 (decoded in hardware on the iPhone), High, Main or Baseline
 * profile, level 5.1 (big enough for a phone-sized picture at 30 frames a second); then VP9 and VP8.
 */
export const CALL_CODECS = ["avc1.640033", "avc1.4D4033", "avc1.42E033", "vp09.00.41.08", "vp8"] as const;

/** How sharp the picture is: as sharp as the phone's screen (up to 2560 on the long side), or half that to save data */
export const CALL_SHARPNESS = { sharp: 2560, saver: 1280 } as const;
export type CallSharpness = keyof typeof CALL_SHARPNESS;
export const DEFAULT_SHARPNESS: CallSharpness = "sharp";

export interface CallSize {
    width: number;
    height: number;
}

const down16 = (n: number): number => Math.max(16, Math.floor(n / 16) * 16);

/**
 * The picture's size for a phone screen (CSS pixels and device pixel ratio): upright, the screen's shape, as many
 * pixels as the screen has (up to the sharpness's long side), in multiples of 16.
 */
export function callSize(screen: { width: number; height: number; dpr: number }, sharpness: CallSharpness = DEFAULT_SHARPNESS): CallSize {
    const w = Number.isFinite(screen.width) && screen.width > 0 ? screen.width : 390;
    const h = Number.isFinite(screen.height) && screen.height > 0 ? screen.height : 844;
    const dpr = Number.isFinite(screen.dpr) && screen.dpr > 0 ? Math.min(screen.dpr, 4) : 2;
    const aspect = Math.min(0.75, Math.max(0.4, Math.min(w, h) / Math.max(w, h)));
    const long = Math.min(CALL_SHARPNESS[sharpness] ?? CALL_SHARPNESS.sharp, Math.max(640, Math.max(w, h) * dpr));
    return { width: down16(long * aspect), height: down16(long) };
}

/** A size the phone asked for, if it is one the Mac will draw */
export function validCallSize(size: unknown): CallSize | null {
    const s = size as Partial<CallSize> | null;
    const width = Number(s?.width);
    const height = Number(s?.height);
    if (!Number.isInteger(width) || !Number.isInteger(height) || width % 16 || height % 16) return null;
    if (width < 240 || height < 320 || height > CALL_SHARPNESS.sharp || width > height) return null;
    return { width, height };
}

/**
 * Picture quality steps: the Mac steps down when the connection can't keep up, and back up when it can. Each is a
 * share of the bitrate the picture's size gets at its best (bitsFor).
 */
export const CALL_QUALITY = [
    { share: 1, fps: 30 },
    { share: 0.6, fps: 30 },
    { share: 0.38, fps: 24 },
    { share: 0.22, fps: 20 },
    { share: 0.12, fps: 15 }
] as const;

/** Bits a second for a picture of this size at a quality step: about 0.09 bit a pixel at the best */
export function bitsFor(step: number, size: CallSize): number {
    const q = CALL_QUALITY[Math.max(0, Math.min(CALL_QUALITY.length - 1, step))]!;
    const best = Math.min(12_000_000, Math.max(1_500_000, size.width * size.height * CALL_FPS * 0.09));
    return Math.round(best * q.share);
}

/** How near the camera is: 0 = her face and shoulders, like a video call; 1 = down to her waist; 2 = further */
export const CALL_DISTANCES = ["近", "中", "远"] as const;
export const DEFAULT_DISTANCE = 0;
export const validDistance = (d: unknown): number => (Number.isInteger(d) && (d as number) >= 0 && (d as number) < CALL_DISTANCES.length ? (d as number) : DEFAULT_DISTANCE);

export interface CallBackground {
    id: string;
    name: string;
    /** Top and bottom colours of a soft vertical gradient */
    top: string;
    bottom: string;
}

export const CALL_BACKGROUNDS: readonly CallBackground[] = [
    { id: "night", name: "夜色", top: "#2a2335", bottom: "#0d0b12" },
    { id: "wine", name: "暗红", top: "#3b1a24", bottom: "#120709" },
    { id: "dawn", name: "晨雾", top: "#d9dde6", bottom: "#a7afbf" },
    { id: "sea", name: "深海", top: "#16324a", bottom: "#060d16" }
];
/** What a room stands in for while its picture loads, and when the Mac has no room to show */
export const PLAIN_BACKGROUND = "night";

export const backgroundFor = (id: string | null | undefined): CallBackground =>
    CALL_BACKGROUNDS.find((b) => b.id === id) ?? CALL_BACKGROUNDS.find((b) => b.id === PLAIN_BACKGROUND)!;

/**
 * Her home behind her (see callHome.ts): "home" = the room she is in now (the phone's first choice), or one room
 * by its id ("room:" and 8 hex digits, made on the Mac from the room's file)
 */
export const HOME_BACKGROUND = "home";
export const DEFAULT_BACKGROUND = HOME_BACKGROUND;
export const isRoomBackground = (id: string | null | undefined): boolean => id === HOME_BACKGROUND || /^room:[0-9a-f]{8}$/.test(id ?? "");

/** One of her rooms a call can show, as the phone's background button names it */
export interface CallRoomOption {
    id: string;
    /** 书房, 卧室, 观景台 (or the room's own name when two are of a kind) */
    label: string;
}

/** The next background on the phone's button: her rooms first, then the plain ones */
export function nextBackground(id: string, rooms: readonly CallRoomOption[]): { id: string; name: string } {
    const list = [...rooms.map((r) => ({ id: r.id, name: r.label })), ...CALL_BACKGROUNDS.map((b) => ({ id: b.id, name: b.name }))];
    const i = list.findIndex((b) => b.id === id);
    return list[(i + 1) % list.length]!;
}

/** How long a pause ends what you said in a call (seconds); the phone page lets you change it */
export const CALL_PAUSES = [1, 1.5, 2, 3] as const;
export const DEFAULT_CALL_PAUSE = 2;

export type CallControl =
    /** The decoder settings for the video that follows (sent again whenever they change) */
    | { type: "config"; codec: string; width: number; height: number; description?: string }
    /** Where the call is: her picture is loading, live, or it failed */
    | { type: "state"; state: "loading" | "live" | "ended"; message?: string }
    /** Her words, to show as a caption from `at` (ms, Mac clock) */
    | { type: "caption"; turnId: number; index: number; text: string; at: number }
    /** Her voice was cut at `at` (you started talking): drop what is queued after it */
    | { type: "cut"; at: number }
    /** The background changed */
    | { type: "background"; id: string };

export const CallKind = { Control: 0, Video: 1, Audio: 2 } as const;
type Kind = (typeof CallKind)[keyof typeof CallKind];

const HEADER = 5;

function frame(kind: Kind, body: Uint8Array): Uint8Array {
    const out = new Uint8Array(HEADER + body.length);
    out[0] = kind;
    new DataView(out.buffer).setUint32(1, body.length);
    out.set(body, HEADER);
    return out;
}

export function packControl(c: CallControl): Uint8Array {
    return frame(CallKind.Control, new TextEncoder().encode(JSON.stringify(c)));
}

export function packVideo(key: boolean, at: number, data: Uint8Array): Uint8Array {
    const body = new Uint8Array(9 + data.length);
    body[0] = key ? 1 : 0;
    new DataView(body.buffer).setFloat64(1, at);
    body.set(data, 9);
    return frame(CallKind.Video, body);
}

export function packAudio(at: number, sampleRate: number, pcm: Uint8Array): Uint8Array {
    const body = new Uint8Array(12 + pcm.length);
    const view = new DataView(body.buffer);
    view.setFloat64(0, at);
    view.setUint32(8, sampleRate);
    body.set(pcm, 12);
    return frame(CallKind.Audio, body);
}

export type CallMessage =
    | { kind: typeof CallKind.Control; control: CallControl }
    | { kind: typeof CallKind.Video; key: boolean; at: number; data: Uint8Array }
    | { kind: typeof CallKind.Audio; at: number; sampleRate: number; pcm: Uint8Array };

/** Cuts a byte stream into messages; feed it the stream's chunks as they arrive */
export class CallReader {
    private buf: Uint8Array = new Uint8Array(0);

    push(chunk: Uint8Array): CallMessage[] {
        if (this.buf.length) {
            const joined = new Uint8Array(this.buf.length + chunk.length);
            joined.set(this.buf);
            joined.set(chunk, this.buf.length);
            this.buf = joined;
        } else {
            this.buf = chunk;
        }
        const out: CallMessage[] = [];
        let at = 0;
        while (this.buf.length - at >= HEADER) {
            const view = new DataView(this.buf.buffer, this.buf.byteOffset + at);
            const kind = this.buf[at]!;
            const len = view.getUint32(1);
            if (this.buf.length - at - HEADER < len) break;
            const body = this.buf.subarray(at + HEADER, at + HEADER + len);
            at += HEADER + len;
            const m = parse(kind, body);
            if (m) out.push(m);
        }
        // keep only what is left (copied, so the big chunk it came from can go)
        this.buf = at ? this.buf.slice(at) : this.buf;
        return out;
    }
}

function parse(kind: number, body: Uint8Array): CallMessage | null {
    const view = new DataView(body.buffer, body.byteOffset, body.byteLength);
    if (kind === CallKind.Control) {
        try {
            return { kind: CallKind.Control, control: JSON.parse(new TextDecoder().decode(body)) as CallControl };
        } catch {
            return null;
        }
    }
    if (kind === CallKind.Video && body.length >= 9) return { kind: CallKind.Video, key: body[0] === 1, at: view.getFloat64(1), data: body.subarray(9) };
    if (kind === CallKind.Audio && body.length >= 12) return { kind: CallKind.Audio, at: view.getFloat64(0), sampleRate: view.getUint32(8), pcm: body.subarray(12) };
    return null;
}

/** Float samples → 16-bit little-endian PCM */
export function floatToPcm16(samples: Float32Array): Uint8Array {
    const out = new Uint8Array(samples.length * 2);
    const view = new DataView(out.buffer);
    for (let i = 0; i < samples.length; i++) {
        const v = Math.max(-1, Math.min(1, samples[i]!));
        view.setInt16(i * 2, Math.round(v < 0 ? v * 32768 : v * 32767), true);
    }
    return out;
}

/** 16-bit little-endian PCM → float samples */
export function pcm16ToFloat(pcm: Uint8Array): Float32Array<ArrayBuffer> {
    const n = Math.floor(pcm.length / 2);
    const out = new Float32Array(n);
    const view = new DataView(pcm.buffer, pcm.byteOffset, n * 2);
    for (let i = 0; i < n; i++) out[i] = view.getInt16(i * 2, true) / 32768;
    return out;
}

/**
 * Which picture quality to use next, from how far behind the connection is (seconds of picture waiting to be sent)
 * and the current step. Steps down at once when it falls behind, and up again only after it has kept up for a while.
 */
export function nextQuality(step: number, backlogSeconds: number, calmSeconds: number): number {
    const last = CALL_QUALITY.length - 1;
    if (backlogSeconds > 1.5) return Math.min(last, step + 2);
    if (backlogSeconds > 0.5) return Math.min(last, step + 1);
    if (backlogSeconds < 0.08 && calmSeconds >= 8) return Math.max(0, step - 1);
    return step;
}

/**
 * The phone's playback clock: maps the Mac's media times onto the phone's audio clock with a little delay, so
 * late packets still play smoothly. Re-anchors when packets keep arriving too late (the network got slower)
 * or when the delay has grown more than it needs to while she is quiet.
 */
export class CallClock {
    private offset: number | null = null;
    private lates = 0;

    /** Seconds of delay kept for packets that arrive unevenly */
    private delay: number;
    private readonly maxDelay: number;

    constructor(delay = 0.25, maxDelay = 1.2) {
        this.delay = delay;
        this.maxDelay = maxDelay;
    }

    get anchored(): boolean {
        return this.offset !== null;
    }

    /** Where Mac time `atMs` plays on the phone's clock (seconds); anchors on the first packet */
    toLocal(atMs: number, nowSec: number): number {
        if (this.offset === null) this.offset = nowSec + this.delay - atMs / 1000;
        return atMs / 1000 + this.offset;
    }

    /** A packet for Mac time `atMs` arrived at phone time `nowSec`: re-anchor if it keeps coming too late */
    arrived(atMs: number, nowSec: number): void {
        if (this.offset === null) return void this.toLocal(atMs, nowSec);
        const slack = atMs / 1000 + this.offset - nowSec;
        if (slack < 0.02) {
            if (++this.lates >= 3) {
                this.delay = Math.min(this.maxDelay, this.delay * 1.5 + 0.05);
                this.offset = nowSec + this.delay - atMs / 1000;
                this.lates = 0;
            }
        } else {
            this.lates = 0;
        }
    }

    /** Nothing is playing: start the next packet fresh, without the delay built up since */
    reset(): void {
        this.offset = null;
        this.lates = 0;
    }
}
