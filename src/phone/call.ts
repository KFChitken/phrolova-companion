// The video call on the phone: her picture and voice come from the Mac over the call stream (see shared/call.ts)
// and play on one timeline, so her mouth moves with her voice. You talk to her through the microphone: a pause
// ends what you said (2 seconds by default), the Mac hears it, and she answers. Starting to talk while she speaks
// stops her. Nothing of the camera is used.
import {
    CALL_CODECS,
    CALL_DISTANCES,
    CallClock,
    type CallControl,
    CallKind,
    type CallMessage,
    CallReader,
    type CallSharpness,
    type CallSize,
    callSize,
    DEFAULT_BACKGROUND,
    DEFAULT_CALL_PAUSE,
    DEFAULT_DISTANCE,
    DEFAULT_SHARPNESS,
    HOME_BACKGROUND,
    nextBackground,
    pcm16ToFloat,
    validDistance
} from "../shared/call";
import { cleanHeard, Downsampler, FRAME_SAMPLES, type Heard, heardVoice, type HeardVoice, inSpokenLanguage, LISTEN_RATE, rms, toPcm16, userEmotionFrom, Vad } from "../shared/listen";
import { api, ApiError, auth } from "./api";
import { microphoneOn } from "./session";

const PAUSE_KEY = "phrolova.phone.callPause";
// (a new name: a background picked before her home could be shown starts at her home once)
const BG_KEY = "phrolova.phone.callBg";
const CAPTIONS_KEY = "phrolova.phone.captions";
const SHARP_KEY = "phrolova.phone.callSharpness";
const DISTANCE_KEY = "phrolova.phone.callDistance";

export const callPause = (): number => Number(localStorage.getItem(PAUSE_KEY)) || DEFAULT_CALL_PAUSE;
export const setCallPause = (s: number): void => localStorage.setItem(PAUSE_KEY, String(s));
export const callSharpness = (): CallSharpness => (localStorage.getItem(SHARP_KEY) === "saver" ? "saver" : DEFAULT_SHARPNESS);
export const setCallSharpness = (s: CallSharpness): void => localStorage.setItem(SHARP_KEY, s);

/** The picture's size for this phone's screen */
export const screenCallSize = (): CallSize =>
    callSize({ width: window.innerWidth, height: window.innerHeight, dpr: window.devicePixelRatio || 2 }, callSharpness());

/** Codecs this phone can decode at this size, best first (empty: no video calls here) */
export async function decodableCodecs(size: CallSize): Promise<string[]> {
    if (typeof VideoDecoder === "undefined") return [];
    const out: string[] = [];
    for (const codec of CALL_CODECS) {
        try {
            if ((await VideoDecoder.isConfigSupported({ codec, codedWidth: size.width, codedHeight: size.height })).supported) out.push(codec);
        } catch {
            // unknown here
        }
    }
    return out;
}

const fromBase64 = (s: string): Uint8Array => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const authHeaders = (): Record<string, string> => ({ Authorization: `Bearer ${auth.token() ?? ""}` });

/** Characters of `heard` that also appear in `said`, as a share: her own voice coming back through the microphone */
export function echoOf(heard: string, said: string): number {
    const h = Array.from(heard.replace(/[\s，。！？、…,.!?~～“”"'‘’]/g, ""));
    if (!h.length) return 0;
    const pool = new Map<string, number>();
    for (const c of said) pool.set(c, (pool.get(c) ?? 0) + 1);
    let hit = 0;
    for (const c of h) {
        const n = pool.get(c) ?? 0;
        if (n > 0) {
            hit++;
            pool.set(c, n - 1);
        }
    }
    return hit / h.length;
}

interface Scheduled {
    src: AudioBufferSourceNode;
    start: number;
    end: number;
}

interface Ui {
    view: HTMLElement;
    video: HTMLCanvasElement;
    status: HTMLElement;
    timer: HTMLElement;
    her: HTMLElement;
    me: HTMLElement;
    mute: HTMLButtonElement;
    captions: HTMLButtonElement;
    background: HTMLButtonElement;
    distance: HTMLButtonElement;
    hangUp: HTMLButtonElement;
    toast: (text: string) => void;
}

export interface CallHooks {
    /** The call view closed (hung up here or on the Mac, or it failed), with why when it wasn't you */
    closed: (message?: string) => void;
    /** The phone was unpaired on the Mac */
    unpaired: () => void;
    /** The room the Mac shows behind her for 「她的家」 (null: none) */
    home: () => string | null;
}

export class PhoneCall {
    private ctx: AudioContext | null = null;
    private gain: GainNode | null = null;
    private clock = new CallClock();
    private reader = new CallReader();
    private decoder: VideoDecoder | null = null;
    private waitingKey = true;
    private frames: { frame: VideoFrame; at: number }[] = [];
    private drawn = false;
    private scheduled: Scheduled[] = [];
    private herEnd = 0;
    private herRecent: { text: string; at: number }[] = [];
    private conn: AbortController | null = null;
    private retry: number | undefined;
    private backoff = 1000;
    private raf = 0;
    private startedAt = 0;
    private open = false;
    private codecs: string[] = [];
    private ears: CallEars;
    private wakeLock: { release(): Promise<void> } | null = null;
    private captionTimer: number | undefined;
    private meTimer: number | undefined;
    private bg = localStorage.getItem(BG_KEY) || DEFAULT_BACKGROUND;
    private keyAskedAt = 0;
    /** The Mac has her drawn and listening */
    private live = false;
    /** Ends the microphone's hold on the audio session */
    private micOff: (() => void) | null = null;
    /** What came and went in this call (for the tests, and for looking into a bad call) */
    readonly stats = { codec: "", size: "", offered: [] as string[], video: 0, drawn: 0, audio: 0, captions: [] as string[], sent: [] as string[] };
    private size: CallSize = { width: 720, height: 1280 };
    private distance = validDistance(Number(localStorage.getItem(DISTANCE_KEY) ?? DEFAULT_DISTANCE));

    constructor(
        private readonly ui: Ui,
        private readonly hooks: CallHooks
    ) {
        this.ears = new CallEars({
            speaking: () => this.herSpeaking(),
            ready: () => this.live,
            onBargeIn: () => {
                // you started talking: she stops (the Mac cuts her voice; this hushes what is already here)
                void api("/api/interrupt", {}).catch(() => undefined);
                this.hush();
            },
            onHeard: (text, emotion, voice) => this.heard(text, emotion, voice),
            onLevel: (v) => ui.mute.style.setProperty("--level", String(v))
        });
        ui.hangUp.addEventListener("click", () => this.hangUp());
        ui.mute.addEventListener("click", () => {
            const muted = !this.ears.muted;
            this.ears.setMuted(muted);
            ui.mute.setAttribute("aria-pressed", String(muted));
            ui.toast(muted ? "静音了：她听不到你" : "她能听到你了");
        });
        ui.captions.addEventListener("click", () => {
            const off = !ui.view.classList.contains("no-captions");
            ui.view.classList.toggle("no-captions", off);
            ui.captions.setAttribute("aria-pressed", String(!off));
            localStorage.setItem(CAPTIONS_KEY, off ? "off" : "on");
        });
        ui.distance.addEventListener("click", () => {
            this.distance = (this.distance + 1) % CALL_DISTANCES.length;
            localStorage.setItem(DISTANCE_KEY, String(this.distance));
            this.showDistance();
            ui.toast(["近一点：像视频通话", "中间：到她的腰", "远一点"][this.distance]!);
            void api("/api/call/framing", { distance: this.distance }).catch(() => undefined);
        });
        this.showDistance();
        ui.background.addEventListener("click", () => {
            const room = this.hooks.home();
            const next = nextBackground(this.bg, !!room);
            this.bg = next.id;
            localStorage.setItem(BG_KEY, next.id);
            ui.toast(`背景：${next.id === HOME_BACKGROUND ? `${next.name}（${room}）` : next.name}`);
            void api("/api/call/background", { id: next.id }).catch(() => undefined);
        });
        const off = localStorage.getItem(CAPTIONS_KEY) === "off";
        ui.view.classList.toggle("no-captions", off);
        ui.captions.setAttribute("aria-pressed", String(!off));
        document.addEventListener("visibilitychange", () => {
            if (!this.open) return;
            // the phone stops the page in the background: let go of everything, and come back when it shows again
            if (document.hidden) this.suspend();
            else this.resume();
        });
    }

    get active(): boolean {
        return this.open;
    }

    private showDistance(): void {
        const label = this.ui.distance.querySelector(".label");
        if (label) label.textContent = CALL_DISTANCES[this.distance]!;
    }

    /** From a tap: sound and the microphone may only start from one on a phone */
    async start(): Promise<void> {
        if (this.open) return;
        this.ctx ??= new AudioContext();
        void this.ctx.resume().catch(() => undefined);
        if (!this.gain) {
            this.gain = this.ctx.createGain();
            this.gain.connect(this.ctx.destination);
        }
        this.size = screenCallSize();
        this.codecs = await decodableCodecs(this.size);
        this.stats.offered = [...this.codecs];
        if (!this.codecs.length) return this.hooks.closed("这台手机的浏览器播不了视频（要 iOS 16.4 以上）");
        this.open = true;
        this.ui.view.hidden = false;
        this.ui.view.classList.remove("live");
        this.ears.setMuted(false);
        this.ui.mute.setAttribute("aria-pressed", "false");
        this.setStatus("正在接通……");
        this.ui.her.textContent = "";
        this.ui.me.textContent = "";
        this.startedAt = 0;
        this.ui.timer.textContent = "";
        void this.keepAwake();
        // Safari only opens the microphone in a "play-and-record" audio session
        this.micOff = microphoneOn();
        const mic = await this.ears.start(callPause());
        if (!mic.ok && !mic.cancelled && this.open) {
            this.ui.toast(mic.denied ? "没有麦克风权限：她听不到你（在设置里允许后重新打）" : `麦克风打不开（${mic.error ?? "?"}）：她听不到你`);
        }
        this.connect();
        this.raf = requestAnimationFrame(this.draw);
    }

    hangUp(): void {
        if (!this.open) return;
        void api("/api/call/end", {}).catch(() => undefined);
        this.close();
    }

    private close(message?: string): void {
        if (!this.open) return;
        this.open = false;
        this.stopMedia();
        this.ears.stop();
        this.micOff?.();
        this.micOff = null;
        cancelAnimationFrame(this.raf);
        void this.wakeLock?.release().catch(() => undefined);
        this.wakeLock = null;
        this.ui.view.hidden = true;
        this.hooks.closed(message);
    }

    private suspend(): void {
        this.stopMedia();
        this.ears.stop();
        void this.wakeLock?.release().catch(() => undefined);
        this.wakeLock = null;
    }

    private resume(): void {
        void this.ctx?.resume().catch(() => undefined);
        this.setStatus("正在重新接通……");
        void this.keepAwake();
        void this.ears.start(callPause());
        this.backoff = 1000;
        this.connect();
    }

    private stopMedia(): void {
        window.clearTimeout(this.retry);
        this.conn?.abort();
        this.conn = null;
        this.hush();
        this.resetVideo();
        this.clock.reset();
        this.reader = new CallReader();
        this.live = false;
    }

    private resetVideo(): void {
        try {
            if (this.decoder && this.decoder.state !== "closed") this.decoder.close();
        } catch {
            // already closed
        }
        this.decoder = null;
        this.waitingKey = true;
        for (const f of this.frames) f.frame.close();
        this.frames = [];
    }

    private async keepAwake(): Promise<void> {
        const wl = (navigator as Navigator & { wakeLock?: { request(type: "screen"): Promise<{ release(): Promise<void> }> } }).wakeLock;
        try {
            this.wakeLock = (await wl?.request("screen")) ?? null;
        } catch {
            // not offered here: the screen may dim on its own
        }
    }

    // ---- the connection ----

    private connect(): void {
        window.clearTimeout(this.retry);
        this.conn?.abort();
        const ac = new AbortController();
        this.conn = ac;
        void this.run(ac)
            .catch((err: unknown) => {
                if (ac.signal.aborted) return;
                if (err instanceof ApiError && err.status === 401) return this.hooks.unpaired();
                if (err instanceof ApiError && err.status === 409) return this.close("Mac 上还没有选她的模型");
                console.warn("[call]", err);
            })
            .finally(() => {
                if (this.conn !== ac) return; // replaced, or hung up
                this.conn = null;
                if (!this.open || document.hidden) return;
                this.setStatus("连接断了，正在重连……");
                this.retry = window.setTimeout(() => this.connect(), this.backoff);
                this.backoff = Math.min(this.backoff * 2, 15_000);
            });
    }

    private async run(ac: AbortController): Promise<void> {
        await api("/api/call/start", { codecs: this.codecs, background: this.bg, size: this.size, distance: this.distance });
        const res = await fetch("/api/call/stream", { headers: authHeaders(), signal: ac.signal, cache: "no-store" });
        if (!res.ok || !res.body) throw new ApiError(res.status, "stream");
        const reader = res.body.getReader();
        for (;;) {
            const { value, done } = await reader.read();
            if (done) break;
            for (const m of this.reader.push(value)) this.handle(m);
            if (!this.open) break;
        }
    }

    private handle(m: CallMessage): void {
        const ctx = this.ctx!;
        if (m.kind === CallKind.Control) return this.control(m.control);
        if (m.kind === CallKind.Video) {
            this.stats.video++;
            this.clock.arrived(m.at, ctx.currentTime);
            const dec = this.decoder;
            if (!dec || dec.state !== "configured") return;
            if (this.waitingKey && !m.key) return this.askKey();
            this.waitingKey = false;
            try {
                dec.decode(new EncodedVideoChunk({ type: m.key ? "key" : "delta", timestamp: Math.round(m.at * 1000), data: m.data }));
            } catch {
                this.waitingKey = true;
                this.askKey();
            }
            return;
        }
        // her voice
        this.stats.audio++;
        this.clock.arrived(m.at, ctx.currentTime);
        const samples = pcm16ToFloat(m.pcm);
        if (!samples.length || !this.gain) return;
        const buffer = ctx.createBuffer(1, samples.length, m.sampleRate);
        buffer.copyToChannel(samples, 0);
        const src = ctx.createBufferSource();
        src.buffer = buffer;
        src.connect(this.gain);
        const start = Math.max(ctx.currentTime + 0.01, this.clock.toLocal(m.at, ctx.currentTime));
        src.start(start);
        const end = start + buffer.duration;
        this.scheduled.push({ src, start, end });
        this.herEnd = Math.max(this.herEnd, end);
        src.onended = () => {
            const i = this.scheduled.findIndex((s) => s.src === src);
            if (i >= 0) this.scheduled.splice(i, 1);
        };
    }

    private control(c: CallControl): void {
        const ctx = this.ctx!;
        if (c.type === "config") {
            this.stats.codec = c.codec;
            this.stats.size = `${c.width}×${c.height}`;
            // the canvas is the picture's own size (the page scales it to the screen)
            if (this.ui.video.width !== c.width || this.ui.video.height !== c.height) {
                this.ui.video.width = c.width;
                this.ui.video.height = c.height;
            }
            this.resetVideo();
            const dec = new VideoDecoder({
                output: (frame) => {
                    this.frames.push({ frame, at: frame.timestamp / 1000 });
                    // far behind (the phone was busy): keep only the newest pictures
                    // (a decoder has only so many pictures to hand out: holding on to many stops it)
                    while (this.frames.length > 12) this.frames.shift()!.frame.close();
                },
                error: (err) => {
                    console.warn("[call] decoder", err.message);
                    this.decoder = null;
                    this.waitingKey = true;
                    this.askKey();
                }
            });
            dec.configure({
                codec: c.codec,
                codedWidth: c.width,
                codedHeight: c.height,
                optimizeForLatency: true,
                ...(c.description ? { description: fromBase64(c.description) } : {})
            });
            this.decoder = dec;
            this.waitingKey = true;
        } else if (c.type === "state") {
            this.live = c.state === "live";
            if (c.state === "loading") this.setStatus("她在准备……");
            else if (c.state === "ended") this.close(c.message);
        } else if (c.type === "caption") {
            const at = this.clock.toLocal(c.at, ctx.currentTime);
            this.stats.captions.push(c.text);
            this.herRecent = [...this.herRecent.filter((r) => Date.now() - r.at < 20_000), { text: c.text, at: Date.now() }];
            window.setTimeout(() => this.showHer(c.text), Math.max(0, (at - ctx.currentTime) * 1000));
        } else if (c.type === "cut") {
            const at = this.clock.toLocal(c.at, ctx.currentTime);
            this.cutFrom(at);
        } else if (c.type === "background") {
            this.bg = c.id;
        }
    }

    private askKey(): void {
        const now = Date.now();
        if (now - this.keyAskedAt < 1000) return;
        this.keyAskedAt = now;
        void api("/api/call/keyframe", {}).catch(() => undefined);
    }

    // ---- her voice ----

    herSpeaking(): boolean {
        return !!this.ctx && this.ctx.currentTime < this.herEnd;
    }

    /** Stop everything of her voice from `at` (phone clock) on */
    private cutFrom(at: number): void {
        const now = this.ctx?.currentTime ?? 0;
        const from = Math.max(now, at);
        for (const s of this.scheduled) {
            try {
                if (s.start >= from) s.src.stop();
                else if (s.end > from) s.src.stop(from);
            } catch {
                // already stopped
            }
        }
        this.herEnd = Math.min(this.herEnd, from);
    }

    /** Silence her at once */
    private hush(): void {
        this.cutFrom(0);
        this.scheduled = [];
    }

    // ---- what you said ----

    private async heard(text: string, emotion: string | undefined, voice: HeardVoice): Promise<void> {
        // her own voice coming back through the microphone (no headphones) is not you talking
        const said = this.herRecent.map((r) => r.text).join("");
        if (said && echoOf(text, said) >= 0.75) return;
        this.showMe(text);
        this.stats.sent.push(text);
        try {
            await api("/api/send", { text, via: "call", ...(emotion ? { userEmotion: emotion } : {}), voice });
        } catch (err) {
            if (err instanceof ApiError && err.status === 401) return this.hooks.unpaired();
            this.ui.toast("没发出去：和 Mac 的连接断了");
        }
    }

    private showHer(text: string): void {
        this.ui.her.textContent = text;
        this.ui.her.classList.add("show");
        window.clearTimeout(this.captionTimer);
        this.captionTimer = window.setTimeout(() => this.ui.her.classList.remove("show"), Math.max(4000, text.length * 350));
    }

    private showMe(text: string): void {
        this.ui.me.textContent = text;
        this.ui.me.classList.add("show");
        window.clearTimeout(this.meTimer);
        this.meTimer = window.setTimeout(() => this.ui.me.classList.remove("show"), 4000);
    }

    // ---- the picture ----

    private setStatus(text: string): void {
        this.ui.status.textContent = text;
        this.ui.status.hidden = false;
    }

    private readonly draw = (): void => {
        if (!this.open) return;
        this.raf = requestAnimationFrame(this.draw);
        const ctx = this.ctx;
        if (!ctx || !this.frames.length || !this.clock.anchored) return;
        const latency = (ctx as AudioContext & { outputLatency?: number }).outputLatency ?? 0;
        const now = ctx.currentTime - latency;
        // the newest picture that is due; older ones are done with
        let pick = -1;
        for (let i = 0; i < this.frames.length; i++) {
            if (this.clock.toLocal(this.frames[i]!.at, ctx.currentTime) <= now) pick = i;
            else break;
        }
        if (pick < 0) return;
        for (let i = 0; i < pick; i++) this.frames[i]!.frame.close();
        const { frame } = this.frames[pick]!;
        this.frames.splice(0, pick + 1);
        const g = this.ui.video.getContext("2d");
        g?.drawImage(frame, 0, 0, this.ui.video.width, this.ui.video.height);
        frame.close();
        this.stats.drawn++;
        if (!this.drawn || this.ui.status.textContent) {
            this.drawn = true;
            this.ui.status.hidden = true;
            this.ui.status.textContent = "";
            this.ui.view.classList.add("live");
            this.startedAt ||= Date.now();
        }
        const s = Math.floor((Date.now() - this.startedAt) / 1000);
        this.ui.timer.textContent = `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
    };
}

/**
 * The microphone for the whole call: always listening (unless muted), a pause ends what you said, and starting to
 * talk while she speaks stops her. While she speaks it takes longer, louder speech to count, so her own voice
 * leaking from the speaker doesn't stop her.
 */
class CallEars {
    muted = false;
    private stream: MediaStream | null = null;
    private ctx: AudioContext | null = null;
    private node: ScriptProcessorNode | null = null;
    private down: Downsampler | null = null;
    private vad: Vad | null = null;
    private frames: Float32Array[] = [];
    /** Frames dropped from the front of `frames` while nothing was being said */
    private dropped = 0;
    private pending = new Float32Array(0);
    private pause = DEFAULT_CALL_PAUSE;
    private loudWhileSpeaking = 0;
    private bargedIn = false;
    private gen = 0;

    constructor(
        private readonly o: {
            speaking: () => boolean;
            /** She is there to hear it: what is said before the Mac has her ready is not sent */
            ready: () => boolean;
            onBargeIn: () => void;
            onHeard: (text: string, emotion: string | undefined, voice: HeardVoice) => void;
            onLevel: (level: number) => void;
        }
    ) {}

    async start(pauseSeconds: number): Promise<{ ok: boolean; denied?: boolean; cancelled?: boolean; error?: string }> {
        this.stop();
        this.pause = pauseSeconds;
        const gen = ++this.gen;
        try {
            const stream = await navigator.mediaDevices.getUserMedia({
                audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true }
            });
            if (gen !== this.gen) {
                for (const t of stream.getTracks()) t.stop();
                return { ok: false, cancelled: true };
            }
            this.stream = stream;
            let source: MediaStreamAudioSourceNode;
            try {
                this.ctx = new AudioContext({ sampleRate: LISTEN_RATE });
                source = this.ctx.createMediaStreamSource(stream);
            } catch {
                void this.ctx?.close().catch(() => undefined);
                this.ctx = new AudioContext();
                source = this.ctx.createMediaStreamSource(stream);
            }
            this.down = this.ctx.sampleRate === LISTEN_RATE ? null : new Downsampler(this.ctx.sampleRate);
            if (this.ctx.state !== "running") void this.ctx.resume().catch(() => undefined);
            this.node = this.ctx.createScriptProcessor(1024, 1, 1);
            this.node.onaudioprocess = (e) => this.onAudio(e.inputBuffer.getChannelData(0));
            source.connect(this.node);
            this.node.connect(this.ctx.destination);
            this.fresh();
            return { ok: true };
        } catch (err) {
            if (gen !== this.gen) return { ok: false, cancelled: true };
            const name = (err as Error).name;
            console.warn("[call] microphone", name, (err as Error).message);
            return { ok: false, denied: name === "NotAllowedError" || name === "SecurityError", error: name };
        }
    }

    stop(): void {
        this.gen++;
        if (this.node) {
            this.node.onaudioprocess = null;
            this.node.disconnect();
        }
        this.node = null;
        for (const t of this.stream?.getTracks() ?? []) t.stop();
        this.stream = null;
        void this.ctx?.close().catch(() => undefined);
        this.ctx = null;
        this.vad = null;
        this.o.onLevel(0);
    }

    setMuted(on: boolean): void {
        this.muted = on;
        for (const t of this.stream?.getAudioTracks() ?? []) t.enabled = !on;
        this.fresh();
        this.o.onLevel(0);
    }

    private fresh(): void {
        this.vad = new Vad("pause", { endSilenceMs: this.pause * 1000, noSpeechMs: 24 * 3600_000, maxMs: 30_000 });
        this.frames = [];
        this.dropped = 0;
        this.pending = new Float32Array(0);
        this.loudWhileSpeaking = 0;
        this.bargedIn = false;
    }

    private onAudio(raw: Float32Array): void {
        if (!this.vad || this.muted) return;
        if (!this.o.ready()) {
            if (this.frames.length) this.fresh();
            return;
        }
        const input = this.down ? this.down.push(raw) : raw;
        const buf = new Float32Array(this.pending.length + input.length);
        buf.set(this.pending);
        buf.set(input, this.pending.length);
        let at = 0;
        for (; at + FRAME_SAMPLES <= buf.length; at += FRAME_SAMPLES) this.onFrame(buf.slice(at, at + FRAME_SAMPLES));
        this.pending = buf.slice(at);
    }

    private onFrame(frame: Float32Array): void {
        const vad = this.vad;
        if (!vad) return;
        this.frames.push(frame);
        const level = rms(frame);
        this.o.onLevel(Math.min(1, level * 8));
        const phase = vad.push(level);
        if (phase === "waiting") {
            // nothing said yet: keep only the last half second
            if (this.frames.length > 50) {
                const n = this.frames.length - 25;
                this.frames.splice(0, n);
                this.dropped += n;
            }
            return;
        }
        if (phase === "speech") {
            if (this.bargedIn) return;
            if (!this.o.speaking()) {
                this.bargedIn = true; // she is quiet: nothing to stop
                return;
            }
            // while she talks: half a second of clearly louder speech
            this.loudWhileSpeaking = level > Math.max(0.03, vad.thresholds().start * 2) ? this.loudWhileSpeaking + 1 : 0;
            if (this.loudWhileSpeaking >= 25) {
                this.bargedIn = true;
                this.o.onBargeIn();
            }
            return;
        }
        if (phase === "done") {
            const from = Math.max(0, vad.start - this.dropped);
            const to = Math.max(from, vad.end - this.dropped);
            const parts = this.frames.slice(from, to);
            const audio = new Float32Array(parts.length * FRAME_SAMPLES);
            parts.forEach((f, i) => audio.set(f, i * FRAME_SAMPLES));
            this.fresh();
            void this.recognise(audio);
            return;
        }
        this.fresh(); // "nothing": start over
    }

    private async recognise(audio: Float32Array): Promise<void> {
        try {
            const res = await fetch(`/api/voice/stt?rate=${LISTEN_RATE}`, {
                method: "POST",
                headers: { ...authHeaders(), "Content-Type": "application/octet-stream" },
                body: toPcm16(audio),
                signal: AbortSignal.timeout(20_000)
            });
            if (!res.ok) return;
            const heard = (await res.json()) as Heard;
            const text = cleanHeard(heard.text ?? "");
            if (!text || !inSpokenLanguage(heard.lang)) return;
            this.o.onHeard(text, userEmotionFrom(heard.emotion), heardVoice(heard));
        } catch {
            // not heard: the Mac's listening is busy or the connection blinked
        }
    }
}
