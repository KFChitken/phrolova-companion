// Plays her voice: streams audio from the local voice service, schedules it gap-free with Web Audio,
// reports which characters have been heard (for the bubble and the chat log) and computes the mouth shape.
// Lines can be queued: a reply's sentences play back to back, the next one synthesised while the last plays.
import { closedMouth, loudness, mouthTarget, type MouthWeights, shapeAt, smoothMouth } from "../../../shared/lipsync";
import { decodePcm16, silentUnits, splitNdjson, type SpokenUnit, StreamTimeline } from "../../../shared/voice";

export type EndReason = "done" | "interrupted" | "error";

export interface SpeakOptions {
    emotion?: string;
    /** If the voice fails before any sound, keep the line's place in the queue for this long, silently */
    fallbackSeconds?: number;
    /** The line is about to be heard */
    onStart?(): void;
    /** Characters [0, spokenEnd) of the text have been heard */
    onProgress?(spokenEnd: number): void;
    onEnd?(reason: EndReason, detail?: string): void;
}

interface Clip {
    sampleRate: number;
    samples: Float32Array<ArrayBuffer>;
}

/** A synthesised line kept in memory so short fixed lines play instantly the next time */
interface Line {
    clips: Clip[];
    units: SpokenUnit[];
}

class Utterance {
    readonly timeline = new StreamTimeline();
    readonly units: SpokenUnit[] = [];
    readonly sources: AudioBufferSourceNode[] = [];
    readonly abort = new AbortController();
    /** Synthesis requested (or the line was laid out silently) */
    begun = false;
    /** All of its audio is scheduled */
    streamDone = false;
    started = false;
    ended = false;
    progress = 0;
    failed: string | null = null;
    constructor(
        readonly text: string,
        readonly opts: SpeakOptions,
        readonly gain: GainNode,
        /** Seconds to take without sound (voice off or failed); null = synthesise */
        public silentSeconds: number | null,
        /** A recording already in hand (her pre-made lines): played as it is, nothing is synthesised */
        readonly recorded: Line | null = null
    ) {}
}

const MAX_CACHED = 64;
/** Lead time before the first chunk plays, so it is never scheduled in the past */
const LEAD_SECONDS = 0.03;
const FADE_SECONDS = 0.08;

export const cacheKey = (text: string, emotion?: string): string => `${emotion ?? ""}\u0000${text}`;

/** The video call sends her voice to the phone instead of the Mac's speakers */
export interface VoiceTap {
    /** A piece of her voice, to be heard at `atMs` (performance.now() time) */
    audio(samples: Float32Array, sampleRate: number, atMs: number): void;
    /** She was stopped at `atMs`: whatever was sent for after that is not to be heard */
    cut(atMs: number): void;
}

/** Tells the main process while her voice plays (or is about to) here, so 「常开耳朵」 doesn't listen to her own voice */
export function reportSpeaking(voice: { readonly speaking: boolean }, send: (on: boolean) => void, everyMs = 200): void {
    let was = false;
    window.setInterval(() => {
        const now = voice.speaking;
        if (now !== was) send((was = now));
    }, everyMs);
}

export class VoicePlayer {
    /** With a tap, nothing plays on this computer: the audio goes to `tap` (the mouth still moves) */
    constructor(private readonly tap: VoiceTap | null = null) {}

    private ctx: AudioContext | null = null;
    private master: GainNode | null = null;
    private analyser: AnalyserNode | null = null;
    /** Lines being said or waiting, in order; the first one is the one being heard */
    private queue: Utterance[] = [];
    private endpoint: { url: string; token: string } | null = null;
    private volume = 0.7;
    private readonly cache = new Map<string, Line>();
    private mouthNow: MouthWeights = closedMouth();
    private samples = new Float32Array(1024);
    private prewarmQueue: { text: string; emotion?: string }[] = [];
    private prewarmAbort: AbortController | null = null;
    private prewarming = false;
    private lastTickAt = 0;
    private ticker: number | undefined;

    /** Set when the voice service is ready; null when it is off or not ready */
    setEndpoint(endpoint: { url: string; token: string } | null): void {
        const changed = endpoint?.url !== this.endpoint?.url || endpoint?.token !== this.endpoint?.token;
        this.endpoint = endpoint;
        if (!changed) return;
        this.cache.clear(); // another engine setting may sound different
        this.prewarmAbort?.abort();
        if (!endpoint) this.stop("interrupted");
    }

    get ready(): boolean {
        return !!this.endpoint;
    }

    get speaking(): boolean {
        return this.queue.length > 0;
    }

    setVolume(v: number): void {
        this.volume = Math.min(1, Math.max(0, v));
        if (this.master && !this.tap) this.master.gain.value = this.volume;
    }

    private audio(): AudioContext {
        if (!this.ctx) {
            this.ctx = new AudioContext();
            this.analyser = this.ctx.createAnalyser();
            this.analyser.fftSize = 1024;
            this.master = this.ctx.createGain();
            this.master.gain.value = this.tap ? 0 : this.volume;
            // loudness is measured before the volume, so the mouth moves the same at any volume
            this.analyser.connect(this.master);
            this.master.connect(this.ctx.destination);
        }
        // "suspended" before the first tap, or "interrupted" on a phone after a call or the app was in the background
        if (this.ctx.state !== "running" && this.ctx.state !== "closed") void this.ctx.resume().catch(() => undefined);
        return this.ctx;
    }

    /** Phones only let a page make sound after a tap: call this from one so later lines can play on their own */
    unlock(): void {
        this.audio();
    }

    /** Say `text` now, stopping whatever she was saying. Returns false when the voice is not available */
    speak(text: string, opts: SpeakOptions = {}): boolean {
        if (!this.endpoint || !text.trim()) return false;
        this.stop("interrupted");
        return this.enqueue(text, opts);
    }

    /** Say `text` after the lines already queued. Returns false when the voice is not available */
    enqueue(text: string, opts: SpeakOptions = {}): boolean {
        if (!this.endpoint || !text.trim()) return false;
        this.add(text, opts, null);
        return true;
    }

    /**
     * Say a recorded line now (her pre-made lines), stopping whatever she was saying. `units` time the bubble and her
     * lips. Needs no voice service.
     */
    speakRecorded(text: string, clip: { sampleRate: number; samples: Float32Array<ArrayBuffer> }, units: SpokenUnit[], opts: SpeakOptions = {}): void {
        this.stop("interrupted");
        this.add(text, opts, null, { clips: [clip], units });
    }

    /** Take a line's place in the queue without sound (voice off): progress and end still fire, on a timer */
    enqueueSilent(text: string, seconds: number, opts: SpeakOptions = {}): void {
        this.add(text, opts, Math.max(0.1, seconds));
    }

    private add(text: string, opts: SpeakOptions, silentSeconds: number | null, recorded: Line | null = null): void {
        const ctx = this.audio();
        const gain = ctx.createGain();
        gain.connect(this.analyser!);
        this.queue.push(new Utterance(text, opts, gain, silentSeconds, recorded));
        this.prewarmAbort?.abort();
        this.startTicker();
        this.pump();
    }

    /** Stop talking now (with a short fade so it doesn't click) and drop everything queued */
    stop(reason: EndReason = "interrupted"): void {
        const all = this.queue;
        if (!all.length) return;
        this.queue = [];
        const now = this.ctx?.currentTime ?? 0;
        if (this.tap && all.some((u) => (u.timeline.clockEnd ?? 0) > now)) this.tap.cut(performance.now());
        for (const u of all) {
            u.abort.abort();
            u.gain.gain.setTargetAtTime(0, now, FADE_SECONDS / 4);
            for (const s of u.sources) {
                try {
                    s.stop(now + FADE_SECONDS);
                } catch {
                    // not started yet or already stopped
                }
            }
            window.setTimeout(() => u.gain.disconnect(), (FADE_SECONDS + 0.05) * 1000);
        }
        for (const u of all) this.finish(u, reason);
    }

    /** Synthesise lines in the background while she is quiet, so they play without waiting later */
    prewarm(lines: string[], emotion?: string): void {
        for (const text of lines) {
            if (!this.cache.has(cacheKey(text, emotion)) && !this.prewarmQueue.some((q) => q.text === text)) {
                this.prewarmQueue.push({ text, emotion });
            }
        }
        void this.runPrewarm();
    }

    private async runPrewarm(): Promise<void> {
        if (this.prewarming) return;
        this.prewarming = true;
        try {
            while (this.prewarmQueue.length && this.endpoint && !this.queue.length) {
                const job = this.prewarmQueue[0]!;
                const abort = new AbortController();
                this.prewarmAbort = abort;
                const line = await this.fetchLine(job.text, job.emotion, abort.signal);
                if (this.prewarmAbort === abort) this.prewarmAbort = null;
                if (abort.signal.aborted) break; // she started talking: the job stays queued
                this.prewarmQueue.shift();
                if (line) this.remember(cacheKey(job.text, job.emotion), line);
            }
        } finally {
            this.prewarming = false;
            // she may have finished talking while the cancelled request was still winding down
            if (this.prewarmQueue.length && this.endpoint && !this.queue.length) window.setTimeout(() => void this.runPrewarm(), 0);
        }
    }

    private async fetchLine(text: string, emotion: string | undefined, signal: AbortSignal): Promise<Line | null> {
        const line: Line = { clips: [], units: [] };
        try {
            await this.request(text, emotion, signal, (clip, units) => {
                if (clip) line.clips.push(clip);
                line.units.push(...units);
            });
            return line;
        } catch {
            return null;
        }
    }

    /** POST /tts/stream and hand each chunk over as it arrives */
    private async request(
        text: string,
        emotion: string | undefined,
        signal: AbortSignal,
        onChunk: (clip: Clip | null, units: SpokenUnit[]) => void
    ): Promise<void> {
        const ep = this.endpoint;
        if (!ep) throw new Error("voice not ready");
        const res = await fetch(`${ep.url}/tts/stream`, {
            method: "POST",
            headers: { "Content-Type": "application/json", "X-Voice-Token": ep.token },
            body: JSON.stringify(emotion ? { text, emotion } : { text }),
            signal
        });
        if (!res.ok || !res.body) throw new Error(`voice service: HTTP ${res.status}`);
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let rest = "";
        let ended = false;
        for (;;) {
            const { value, done } = await reader.read();
            if (done) break;
            const parsed = splitNdjson(rest + decoder.decode(value, { stream: true }));
            rest = parsed.rest;
            for (const m of parsed.messages) {
                if (m.type === "audio") {
                    const samples = decodePcm16(m.pcm);
                    onChunk(samples.length ? { sampleRate: m.sampleRate, samples } : null, m.subtitles);
                } else if (m.type === "error") {
                    throw new Error(m.message);
                } else {
                    ended = true;
                }
            }
        }
        if (!ended) throw new Error("voice service: the stream stopped early");
    }

    /** Start synthesising the next queued line once the ones before it are fully scheduled (one at a time) */
    private pump(): void {
        for (const u of this.queue) {
            if (!u.begun) {
                u.begun = true;
                this.begin(u);
            }
            if (!u.streamDone) return;
        }
    }

    private begin(u: Utterance): void {
        if (u.silentSeconds !== null) return this.layOutSilently(u, u.silentSeconds);
        if (u.recorded) {
            for (const clip of u.recorded.clips) this.schedule(u, clip);
            u.units.push(...u.recorded.units);
            u.streamDone = true;
            return;
        }
        const key = cacheKey(u.text, u.opts.emotion);
        const cached = this.cache.get(key);
        if (cached) {
            this.cache.delete(key);
            this.cache.set(key, cached); // most recently used last
            for (const clip of cached.clips) this.schedule(u, clip);
            u.units.push(...cached.units);
            u.streamDone = true;
            return;
        }
        void this.stream(u, key);
    }

    private layOutSilently(u: Utterance, seconds: number): void {
        const ctx = this.audio();
        const at = Math.max(ctx.currentTime + LEAD_SECONDS, this.endOfLinesBefore(u));
        u.silentSeconds = seconds;
        u.timeline.add(seconds, at);
        u.units.push(...silentUnits(u.text, seconds));
        u.streamDone = true;
    }

    private async stream(u: Utterance, key: string): Promise<void> {
        const line: Line = { clips: [], units: [] };
        try {
            await this.request(u.text, u.opts.emotion, u.abort.signal, (clip, units) => {
                if (u.ended) return;
                if (clip) {
                    line.clips.push(clip);
                    this.schedule(u, clip);
                }
                line.units.push(...units);
                u.units.push(...units);
            });
            this.remember(key, line);
        } catch (err) {
            if (u.abort.signal.aborted) return;
            console.warn("[声音] 合成失败：", String(err));
            if (!line.clips.length && u.opts.fallbackSeconds !== undefined) {
                this.layOutSilently(u, u.opts.fallbackSeconds);
            } else if (!line.clips.length) {
                u.failed = String(err);
            }
        }
        u.streamDone = true;
        this.pump();
    }

    private remember(key: string, line: Line): void {
        if (!line.clips.length) return;
        this.cache.set(key, line);
        while (this.cache.size > MAX_CACHED) this.cache.delete(this.cache.keys().next().value!);
    }

    /** Where the lines queued before `u` end on the audio clock */
    private endOfLinesBefore(u: Utterance): number {
        let end = 0;
        for (const other of this.queue) {
            if (other === u) break;
            end = Math.max(end, other.timeline.clockEnd ?? 0);
        }
        return end;
    }

    private schedule(u: Utterance, clip: Clip): void {
        const ctx = this.audio();
        const buffer = ctx.createBuffer(1, clip.samples.length, clip.sampleRate);
        buffer.copyToChannel(clip.samples, 0);
        const src = ctx.createBufferSource();
        src.buffer = buffer;
        src.connect(u.gain);
        // back to back with what comes before; if this chunk came late, as soon as possible
        const at = Math.max(ctx.currentTime + LEAD_SECONDS, u.timeline.clockEnd ?? this.endOfLinesBefore(u));
        src.start(at);
        u.timeline.add(buffer.duration, at);
        this.tap?.audio(clip.samples, clip.sampleRate, performance.now() + (at - ctx.currentTime) * 1000);
        u.sources.push(src);
    }

    private finish(u: Utterance, reason: EndReason, detail?: string): void {
        if (u.ended) return;
        u.ended = true;
        const i = this.queue.indexOf(u);
        if (i >= 0) this.queue.splice(i, 1);
        if (reason === "done") u.opts.onProgress?.(u.text.length);
        u.opts.onEnd?.(reason, detail);
        if (reason === "error") console.warn("[声音] 播放失败：", detail);
        if (this.queue.length) this.pump();
        else void this.runPrewarm();
    }

    /** Ticks come from the render loop (mouth.ts); this timer covers frames that don't render (no model, hidden) */
    private startTicker(): void {
        if (this.ticker !== undefined) return;
        this.ticker = window.setInterval(() => {
            const now = performance.now();
            if (now - this.lastTickAt > 120) this.tick(Math.min(0.1, (now - this.lastTickAt) / 1000));
            if (!this.queue.length && this.mouthNow.a + this.mouthNow.i + this.mouthNow.u + this.mouthNow.e + this.mouthNow.o === 0) {
                window.clearInterval(this.ticker);
                this.ticker = undefined;
            }
        }, 50);
    }

    /** Call once per frame: fires start / progress / end and updates the mouth */
    tick(dt: number): void {
        this.lastTickAt = performance.now();
        const ctx = this.ctx;
        if (!ctx) return;
        const clock = ctx.currentTime;
        while (this.queue.length) {
            const u = this.queue[0]!;
            if (u.failed !== null && u.streamDone && u.timeline.clockEnd === null) {
                this.finish(u, "error", u.failed);
                continue;
            }
            this.advance(u, clock);
            const end = u.timeline.clockEnd;
            if (u.streamDone && (end === null || clock >= end)) {
                this.finish(u, "done");
                continue;
            }
            break;
        }

        const u = this.queue[0];
        let target = closedMouth();
        if (u?.started && u.silentSeconds === null) {
            let level = 0;
            if (this.analyser) {
                if (this.samples.length !== this.analyser.fftSize) this.samples = new Float32Array(this.analyser.fftSize);
                this.analyser.getFloatTimeDomainData(this.samples);
                let sum = 0;
                for (let i = 0; i < this.samples.length; i++) sum += this.samples[i]! * this.samples[i]!;
                level = loudness(Math.sqrt(sum / this.samples.length));
            }
            const shape = shapeAt(u.units, u.timeline.streamTimeAt(clock));
            target = mouthTarget(shape.viseme, shape.closed, level);
        }
        this.mouthNow = smoothMouth(this.mouthNow, target, dt);
    }

    /** Fire start and progress for the line being heard */
    private advance(u: Utterance, clock: number): void {
        const start = u.timeline.clockStart;
        if (!u.started && start !== null && clock >= start - 0.01) {
            u.started = true;
            u.opts.onStart?.();
        }
        if (!u.started) return;
        const t = u.timeline.streamTimeAt(clock);
        let spoken = u.progress;
        for (const unit of u.units) if (unit.start <= t && unit.endIndex > spoken) spoken = unit.endIndex;
        if (spoken > u.progress) {
            u.progress = spoken;
            u.opts.onProgress?.(spoken);
        }
    }

    /** Current mouth morph weights (updated by tick) */
    mouth(): MouthWeights {
        return this.mouthNow;
    }
}
