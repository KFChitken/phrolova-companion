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

export const CALL_WIDTH = 720;
export const CALL_HEIGHT = 1280;
export const CALL_FPS = 30;

/** Codecs the phone may ask for, best first: H.264 is decoded in hardware on the iPhone */
export const CALL_CODECS = ["avc1.42E01F", "avc1.4D401F", "vp09.00.10.08", "vp8"] as const;

/** Picture quality steps: the Mac steps down when the connection can't keep up, and back up when it can */
export const CALL_QUALITY = [
    { bitrate: 2_000_000, fps: 30 },
    { bitrate: 1_200_000, fps: 30 },
    { bitrate: 700_000, fps: 24 },
    { bitrate: 400_000, fps: 20 },
    { bitrate: 250_000, fps: 15 }
] as const;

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
export const DEFAULT_BACKGROUND = "night";

export const backgroundFor = (id: string | null | undefined): CallBackground =>
    CALL_BACKGROUNDS.find((b) => b.id === id) ?? CALL_BACKGROUNDS[0]!;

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
 * Which picture quality to use next, from how far behind the connection is (bytes waiting to be sent) and the
 * current step. Steps down at once when it falls behind, and up again only after it has kept up for a while.
 */
export function nextQuality(step: number, backlogBytes: number, calmSeconds: number): number {
    const last = CALL_QUALITY.length - 1;
    if (backlogBytes > 400_000) return Math.min(last, step + 2);
    if (backlogBytes > 150_000) return Math.min(last, step + 1);
    if (backlogBytes < 20_000 && calmSeconds >= 10) return Math.max(0, step - 1);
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
