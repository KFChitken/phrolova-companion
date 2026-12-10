// 「常开耳朵」's hidden window: keeps the microphone open while it is switched on, and hands the audio to
// WakeEar (shared/wake.ts), which sends it to the local voice service in short pieces to listen for her name.
// Nothing is recorded: the audio is looked at and dropped, except the one sentence after her name.
import { Downsampler, type Heard, LISTEN_RATE, toPcm16 } from "../../shared/listen";
import { WakeEar, type WakeConfig, type WakeIo } from "../../shared/wake";

const api = window.companion.wake;

let config: WakeConfig | null = null;
/** A new spotter stream per window: the service keeps one per session */
const session = `ears-${Math.random().toString(36).slice(2, 10)}`;

function endpoint(): { url: string; token: string } {
    const ep = config?.endpoint;
    if (!ep) throw new Error("voice service not ready");
    return ep;
}

const io: WakeIo = {
    async feed(pcm) {
        const ep = endpoint();
        const res = await fetch(`${ep.url}/wake/feed?session=${session}&sensitivity=${config?.sensitivity ?? "normal"}`, {
            method: "POST",
            headers: { "Content-Type": "application/octet-stream", "X-Voice-Token": ep.token },
            body: pcm,
            signal: AbortSignal.timeout(5000)
        });
        if (!res.ok) throw new Error(`wake answered ${res.status}`);
        return (await res.json()) as { state: string; error: string | null; hits: string[] };
    },
    async reset() {
        const ep = endpoint();
        await fetch(`${ep.url}/wake/reset?session=${session}`, {
            method: "POST",
            headers: { "X-Voice-Token": ep.token },
            signal: AbortSignal.timeout(5000)
        });
    },
    async recognise(audio) {
        const ep = endpoint();
        const res = await fetch(`${ep.url}/stt?rate=${LISTEN_RATE}`, {
            method: "POST",
            headers: { "Content-Type": "application/octet-stream", "X-Voice-Token": ep.token },
            body: toPcm16(audio),
            signal: AbortSignal.timeout(20_000)
        });
        if (!res.ok) throw new Error(`speech recognition answered ${res.status}`);
        return (await res.json()) as Heard;
    },
    now: () => Date.now()
};

const ear = new WakeEar(io, {
    onModel: (state, error) => api.model(state, error),
    onPhase: (phase) => api.phase(phase),
    onResult: (r) => api.result(r)
});

async function open(): Promise<void> {
    // a fresh start for the spotter (and another try, if its model failed to download last time)
    await io.reset().catch(() => undefined);
    try {
        const stream = await navigator.mediaDevices.getUserMedia({
            audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true }
        });
        let ctx: AudioContext;
        let source: MediaStreamAudioSourceNode;
        try {
            ctx = new AudioContext({ sampleRate: LISTEN_RATE });
            source = ctx.createMediaStreamSource(stream);
        } catch {
            ctx = new AudioContext();
            source = ctx.createMediaStreamSource(stream);
        }
        const down = ctx.sampleRate === LISTEN_RATE ? null : new Downsampler(ctx.sampleRate);
        if (ctx.state !== "running") void ctx.resume().catch(() => undefined);
        // a ScriptProcessor needs no worklet module (which the page's security policy would have to allow)
        const node = ctx.createScriptProcessor(2048, 1, 1);
        node.onaudioprocess = (e) => {
            if (!config?.endpoint) return;
            const raw = e.inputBuffer.getChannelData(0);
            ear.push(Float32Array.from(down ? down.push(raw) : raw));
        };
        source.connect(node);
        node.connect(ctx.destination); // silent: nothing is written to the output
        // the window closing (ears off) stops the stream with it
        window.addEventListener("beforeunload", () => {
            ear.stop();
            for (const t of stream.getTracks()) t.stop();
        });
    } catch (err) {
        api.micError((err as Error).message);
    }
}

api.onConfig((c) => {
    const first = !config;
    config = c;
    ear.paused = c.paused;
    if (first) void open();
});
api.ready();
