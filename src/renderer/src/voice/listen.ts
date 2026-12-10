// Her ears: records one sentence from the microphone and asks the local voice service what was said.
//
// How a sentence ends is up to the caller (see EndBy): a second press, a pause, or letting go of the
// held mic button. Audio never leaves the computer.
import { Downsampler, type EndBy, FRAME_SAMPLES, type Heard, LISTEN_RATE, rms, toPcm16, Vad, type VadOptions } from "../../../shared/listen";

export type ListenPhase = "idle" | "opening" | "waiting" | "speech" | "thinking";

export type ListenOutcome =
    | { kind: "heard"; heard: Heard }
    | { kind: "nothing" } // no speech, or the recognizer heard no words
    | { kind: "cancelled" }
    | { kind: "audio"; audio: Float32Array } // record(): the sentence itself, not sent for recognition
    | { kind: "no-mic"; denied: boolean; message: string }
    | { kind: "error"; message: string };

export interface ListenerOptions {
    /** Where the voice service listens (null when it is not ready) */
    endpoint: () => { url: string; token: string } | null;
    /** Ask the main process for microphone access (macOS asks the user once) */
    micAccess: () => Promise<{ granted: boolean; status: string }>;
    onPhase?: (phase: ListenPhase) => void;
    /** About 50 times a second while listening: 0..1, for a level meter */
    onLevel?: (level: number) => void;
}

export class Listener {
    phase: ListenPhase = "idle";
    private vad: Vad | null = null;
    private frames: Float32Array[] = [];
    private pending = new Float32Array(0);
    private stream: MediaStream | null = null;
    private ctx: AudioContext | null = null;
    private node: ScriptProcessorNode | null = null;
    /** How the sentence ends, when that was decided before the microphone opened (a tap) */
    private endLater: EndBy | null = null;
    /** Only when the audio context could not run at 16 kHz */
    private down: Downsampler | null = null;
    private settle: ((o: ListenOutcome) => void) | null = null;
    private abort: AbortController | null = null;
    /** record(): hand back the audio instead of asking what was said */
    private recordOnly = false;
    /** Bumped on every start and end, so a slow microphone that opens after a cancel is let go */
    private gen = 0;
    private readonly watchers = new Set<(phase: ListenPhase) => void>();

    constructor(private readonly opts: ListenerOptions) {}

    get active(): boolean {
        return this.phase !== "idle";
    }

    /** Also tell `cb` about every phase change, however short (returns a function that stops it) */
    watch(cb: (phase: ListenPhase) => void): () => void {
        this.watchers.add(cb);
        return () => this.watchers.delete(cb);
    }

    private setPhase(phase: ListenPhase): void {
        if (phase === this.phase) return;
        this.phase = phase;
        this.opts.onPhase?.(phase);
        for (const cb of this.watchers) cb(phase);
    }

    /** How the sentence being heard ends (null when not listening) */
    get endBy(): EndBy | null {
        return this.vad?.endBy ?? (this.active ? this.endLater : null);
    }

    /** Record one sentence and hand back its audio (16 kHz), without asking what was said (recording his voiceprint) */
    record(endBy: EndBy = "pause", vad: Partial<VadOptions> = {}): Promise<ListenOutcome> {
        return this.listen(endBy, vad, true);
    }

    /** Listen for one sentence, until it ends the way `endBy` says */
    async listen(endBy: EndBy = "pause", vad: Partial<VadOptions> = {}, recordOnly = false): Promise<ListenOutcome> {
        if (this.active) this.cancel();
        this.endLater = null;
        this.recordOnly = recordOnly;
        if (!recordOnly) {
            const ep = this.opts.endpoint();
            if (!ep) return { kind: "error", message: "voice service not ready" };
            // the recognizer is loaded on first use: start loading it while you speak
            fetch(`${ep.url}/stt/warm`, { method: "POST", headers: { "X-Voice-Token": ep.token } }).catch(() => undefined);
        }
        const gen = ++this.gen;
        this.setPhase("opening");
        const done = new Promise<ListenOutcome>((resolve) => (this.settle = resolve));
        try {
            const access = await this.opts.micAccess();
            if (gen !== this.gen) return done; // cancelled meanwhile
            if (!access.granted) {
                this.end({ kind: "no-mic", denied: true, message: access.status });
                return done;
            }
            const stream = await navigator.mediaDevices.getUserMedia({
                audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true }
            });
            if (gen !== this.gen) {
                for (const t of stream.getTracks()) t.stop();
                return done;
            }
            this.stream = stream;
            // the context runs at 16 kHz: the browser resamples the microphone for us. Where it can't
            // (some phone browsers only run at the hardware rate), we bring it down ourselves.
            let source: MediaStreamAudioSourceNode;
            try {
                this.ctx = new AudioContext({ sampleRate: LISTEN_RATE });
                source = this.ctx.createMediaStreamSource(this.stream);
            } catch {
                void this.ctx?.close().catch(() => undefined);
                this.ctx = new AudioContext();
                source = this.ctx.createMediaStreamSource(this.stream);
            }
            this.down = this.ctx.sampleRate === LISTEN_RATE ? null : new Downsampler(this.ctx.sampleRate);
            if (this.ctx.state !== "running") void this.ctx.resume().catch(() => undefined);
            // a ScriptProcessor needs no worklet module (which the page's security policy would have to allow)
            this.node = this.ctx.createScriptProcessor(1024, 1, 1);
            this.node.onaudioprocess = (e) => this.onAudio(e.inputBuffer.getChannelData(0));
            source.connect(this.node);
            this.node.connect(this.ctx.destination); // silent: we never write to the output
            this.vad = new Vad(this.endLater ?? endBy, vad);
            this.endLater = null;
            this.frames = [];
            this.pending = new Float32Array(0);
            this.setPhase("waiting");
        } catch (err) {
            if (gen !== this.gen) return done;
            const e = err as Error;
            const denied = e.name === "NotAllowedError" || e.name === "SecurityError";
            this.end(denied || e.name === "NotFoundError" ? { kind: "no-mic", denied, message: e.message } : { kind: "error", message: e.message });
        }
        return done;
    }

    /** The key or button was pressed again, or the button let go: what has been said so far is the sentence */
    finish(): void {
        if (!this.vad || (this.phase !== "waiting" && this.phase !== "speech")) return;
        this.decide(this.vad.finish());
    }

    /** It was a tap on the button, not a hold: end the sentence like that instead */
    endOn(by: EndBy): void {
        // the button can be let go before the microphone has opened: remember it for then
        if (this.vad) this.vad.endOn(by);
        else if (this.active) this.endLater = by;
    }

    /** Stop without asking what was said */
    cancel(): void {
        this.abort?.abort();
        this.end({ kind: "cancelled" });
    }

    private onAudio(raw: Float32Array): void {
        if (!this.vad || (this.phase !== "waiting" && this.phase !== "speech")) return;
        const input = this.down ? this.down.push(raw) : raw;
        // cut into 20 ms frames
        const buf = new Float32Array(this.pending.length + input.length);
        buf.set(this.pending);
        buf.set(input, this.pending.length);
        let at = 0;
        for (; at + FRAME_SAMPLES <= buf.length; at += FRAME_SAMPLES) {
            const frame = buf.slice(at, at + FRAME_SAMPLES);
            this.frames.push(frame);
            const level = rms(frame);
            this.opts.onLevel?.(Math.min(1, level * 8));
            const phase = this.vad.push(level);
            if (phase === "speech") this.setPhase("speech");
            if (phase === "done" || phase === "nothing") return this.decide(phase);
        }
        this.pending = buf.slice(at);
    }

    private decide(phase: string): void {
        const vad = this.vad;
        this.stopMic();
        if (!vad || phase !== "done") return this.end({ kind: "nothing" });
        const parts = this.frames.slice(vad.start, vad.end);
        const audio = new Float32Array(parts.length * FRAME_SAMPLES);
        parts.forEach((f, i) => audio.set(f, i * FRAME_SAMPLES));
        this.frames = [];
        if (this.recordOnly) return this.end({ kind: "audio", audio });
        void this.recognise(audio);
    }

    private async recognise(audio: Float32Array): Promise<void> {
        const ep = this.opts.endpoint();
        if (!ep) return this.end({ kind: "error", message: "voice service not ready" });
        this.setPhase("thinking");
        const abort = new AbortController();
        this.abort = abort;
        try {
            const res = await fetch(`${ep.url}/stt?rate=${LISTEN_RATE}`, {
                method: "POST",
                headers: { "Content-Type": "application/octet-stream", "X-Voice-Token": ep.token },
                body: toPcm16(audio),
                signal: AbortSignal.any([abort.signal, AbortSignal.timeout(20_000)])
            });
            if (!res.ok) throw new Error(`speech recognition answered ${res.status}`);
            const heard = (await res.json()) as Heard;
            this.end(heard.text.trim() ? { kind: "heard", heard } : { kind: "nothing" });
        } catch (err) {
            if (abort.signal.aborted) return; // cancelled: already settled
            this.end({ kind: "error", message: (err as Error).message });
        } finally {
            if (this.abort === abort) this.abort = null;
        }
    }

    private stopMic(): void {
        if (this.node) {
            this.node.onaudioprocess = null;
            this.node.disconnect();
        }
        this.node = null;
        for (const t of this.stream?.getTracks() ?? []) t.stop();
        this.stream = null;
        void this.ctx?.close().catch(() => undefined);
        this.ctx = null;
        this.down = null;
        this.vad = null;
        this.opts.onLevel?.(0);
    }

    private end(outcome: ListenOutcome): void {
        this.gen++;
        this.stopMic();
        this.frames = [];
        this.setPhase("idle");
        const settle = this.settle;
        this.settle = null;
        settle?.(outcome);
    }
}
