// Plays her voice: streams audio from the local voice service, schedules it gap-free with Web Audio,
// reports which characters have been heard (for the bubble) and computes the mouth shape every frame.
import { closedMouth, loudness, mouthTarget, type MouthWeights, shapeAt, smoothMouth } from "../../../shared/lipsync";
import { decodePcm16, splitNdjson, type SpokenUnit, StreamTimeline } from "../../../shared/voice";

export type EndReason = "done" | "interrupted" | "error";

export interface SpeakOptions {
    emotion?: string;
    /** The first audio is about to be heard */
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
    started = false;
    ended = false;
    streamDone = false;
    progress = 0;
    constructor(
        readonly text: string,
        readonly opts: SpeakOptions,
        readonly gain: GainNode
    ) {}
}

const MAX_CACHED = 64;
/** Lead time before the first chunk plays, so it is never scheduled in the past */
const LEAD_SECONDS = 0.03;
const FADE_SECONDS = 0.08;

export const cacheKey = (text: string, emotion?: string): string => `${emotion ?? ""}\u0000${text}`;

export class VoicePlayer {
    private ctx: AudioContext | null = null;
    private master: GainNode | null = null;
    private analyser: AnalyserNode | null = null;
    private current: Utterance | null = null;
    private endpoint: { url: string; token: string } | null = null;
    private volume = 0.7;
    private readonly cache = new Map<string, Line>();
    private mouthNow: MouthWeights = closedMouth();
    private samples = new Float32Array(1024);
    private prewarmQueue: { text: string; emotion?: string }[] = [];
    private prewarmAbort: AbortController | null = null;
    private prewarming = false;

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
        return !!this.current;
    }

    setVolume(v: number): void {
        this.volume = Math.min(1, Math.max(0, v));
        if (this.master) this.master.gain.value = this.volume;
    }

    private audio(): AudioContext {
        if (!this.ctx) {
            this.ctx = new AudioContext();
            this.analyser = this.ctx.createAnalyser();
            this.analyser.fftSize = 1024;
            this.master = this.ctx.createGain();
            this.master.gain.value = this.volume;
            // loudness is measured before the volume, so the mouth moves the same at any volume
            this.analyser.connect(this.master);
            this.master.connect(this.ctx.destination);
        }
        if (this.ctx.state === "suspended") void this.ctx.resume();
        return this.ctx;
    }

    /** Start saying `text`; stops whatever she was saying. Returns false when the voice is not available */
    speak(text: string, opts: SpeakOptions = {}): boolean {
        if (!this.endpoint || !text.trim()) return false;
        this.stop("interrupted");
        this.prewarmAbort?.abort();
        const ctx = this.audio();
        const gain = ctx.createGain();
        gain.connect(this.analyser!);
        const u = new Utterance(text, opts, gain);
        this.current = u;
        const key = cacheKey(text, opts.emotion);
        const cached = this.cache.get(key);
        if (cached) {
            this.cache.delete(key);
            this.cache.set(key, cached); // most recently used last
            for (const clip of cached.clips) this.schedule(u, clip);
            u.units.push(...cached.units);
            u.streamDone = true;
            if (!cached.clips.length) this.finish(u, "done");
        } else {
            void this.stream(u, key);
        }
        return true;
    }

    /** Stop talking now (with a short fade so it doesn't click) */
    stop(reason: EndReason = "interrupted"): void {
        const u = this.current;
        if (!u) return;
        u.abort.abort();
        if (this.ctx) {
            const now = this.ctx.currentTime;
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
        this.finish(u, reason);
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
            while (this.prewarmQueue.length && this.endpoint && !this.current) {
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
            if (this.prewarmQueue.length && this.endpoint && !this.current) window.setTimeout(() => void this.runPrewarm(), 0);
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
            u.streamDone = true;
            this.remember(key, line);
            if (!line.clips.length) this.finish(u, "done");
        } catch (err) {
            if (!u.abort.signal.aborted) this.finish(u, "error", String(err));
        }
    }

    private remember(key: string, line: Line): void {
        if (!line.clips.length) return;
        this.cache.set(key, line);
        while (this.cache.size > MAX_CACHED) this.cache.delete(this.cache.keys().next().value!);
    }

    private schedule(u: Utterance, clip: Clip): void {
        const ctx = this.audio();
        const buffer = ctx.createBuffer(1, clip.samples.length, clip.sampleRate);
        buffer.copyToChannel(clip.samples, 0);
        const src = ctx.createBufferSource();
        src.buffer = buffer;
        src.connect(u.gain);
        // back to back with the previous chunk; if this one came late, as soon as possible
        const at = Math.max(ctx.currentTime + LEAD_SECONDS, u.timeline.clockEnd ?? 0);
        src.start(at);
        u.timeline.add(buffer.duration, at);
        u.sources.push(src);
    }

    private finish(u: Utterance, reason: EndReason, detail?: string): void {
        if (u.ended) return;
        u.ended = true;
        if (this.current === u) this.current = null;
        if (reason === "done") u.opts.onProgress?.(u.text.length);
        u.opts.onEnd?.(reason, detail);
        if (reason === "error") console.warn("[声音] 播放失败：", detail);
        if (!this.current) void this.runPrewarm();
    }

    /** Call once per frame: fires start / progress / end and updates the mouth */
    tick(dt: number): void {
        const u = this.current;
        const ctx = this.ctx;
        if (!u || !ctx) {
            this.mouthNow = smoothMouth(this.mouthNow, closedMouth(), dt);
            return;
        }
        const clock = ctx.currentTime;
        const firstStart = u.timeline.clockEnd === null ? null : u.timeline.clockEnd - u.timeline.duration;
        if (!u.started && firstStart !== null && clock >= firstStart - 0.01) {
            u.started = true;
            u.opts.onStart?.();
        }
        const t = u.timeline.streamTimeAt(clock);
        let spoken = u.progress;
        for (const unit of u.units) if (unit.start <= t && unit.endIndex > spoken) spoken = unit.endIndex;
        if (spoken > u.progress) {
            u.progress = spoken;
            u.opts.onProgress?.(spoken);
        }

        let level = 0;
        if (this.analyser && u.started) {
            if (this.samples.length !== this.analyser.fftSize) this.samples = new Float32Array(this.analyser.fftSize);
            this.analyser.getFloatTimeDomainData(this.samples);
            let sum = 0;
            for (let i = 0; i < this.samples.length; i++) sum += this.samples[i]! * this.samples[i]!;
            level = loudness(Math.sqrt(sum / this.samples.length));
        }
        const shape = shapeAt(u.units, t);
        this.mouthNow = smoothMouth(this.mouthNow, mouthTarget(shape.viseme, shape.closed, level), dt);

        const end = u.timeline.clockEnd;
        if (u.streamDone && end !== null && clock >= end) this.finish(u, "done");
    }

    /** Current mouth morph weights (updated by tick) */
    mouth(): MouthWeights {
        return this.mouthNow;
    }
}
