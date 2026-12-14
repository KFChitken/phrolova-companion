// The washroom's water, made as it plays (no recordings): the shower behind its glass, the tap, her toothbrush, a
// splash; and her singing in the shower (a song from her songbook: made in her voice on this computer, never sent
// anywhere), heard through the glass and the water. Her sounds' level and the duck under her voice are the study's.
import { audioName, songbook, type StudySoundLevels } from "../../../shared/home";
import { toLocalUrl } from "../stage";
import { seamlessLoop } from "./sounds";

export interface WaterSounds {
    /**
     * Each frame: what can be heard of what she does (wash.ts: tap, shower, splash, brush, 0..1), whether she is
     * talking (the rest goes down under her voice)
     */
    hear(sound: Record<string, number>, talking: boolean): void;
    setLevels(levels: StudySoundLevels): void;
    /** Heard at all (you are in the room) */
    setOn(on: boolean, ms?: number): void;
    /** Her songbook (whole paths) */
    setSongs(files: string[]): void;
    /** Sing one now (a test, or the shower's moment); the song's file, or null if there is none to sing */
    sing(): string | null;
    /** The song she is singing (its name), or null */
    readonly song: string | null;
    /** How loud it all is just now (the root mean square of what goes out, 0..1): tests */
    loudness(): number;
    /** The shower heard is the room's recording (read and playing), not the one made here: tests */
    readonly recorded: boolean;
    dispose(): void;
}

/** The levels of each water sound at its loudest (before her sounds' level); `recorded`: the room's recording of the shower */
const LEVEL = { shower: 0.42, recorded: 1, tap: 0.26, brush: 0.16, splash: 0.34, song: 0.75 };
/** Under her voice */
const DUCK = 0.5;

/**
 * `scale`: how loud all of it is, before her sounds' level (the corner window: quieter, as her other sounds are
 * there). `recordings.shower`: the room's recordings of its shower running (whole paths; sounds.her.shower), one
 * looped in place of the shower made here
 */
export function createWaterSounds(levels: StudySoundLevels, scale = 1, recordings: { shower?: string[] } = {}): WaterSounds {
    const ctx = new AudioContext();
    const out = ctx.createGain();
    out.gain.value = 0;
    out.connect(ctx.destination);
    const meter = ctx.createAnalyser();
    meter.fftSize = 2048;
    out.connect(meter);
    const heardBuf = new Float32Array(meter.fftSize);
    let lv = levels;
    let on = false;
    let ducked = false;
    let songs: string[] = [];
    let disposed = false;

    // two seconds of noise, looped: every water sound is a colour of it
    const noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    {
        const d = noise.getChannelData(0);
        // a little pinker than white (water is not hiss)
        let b = 0;
        for (let i = 0; i < d.length; i++) {
            const w = Math.random() * 2 - 1;
            b = 0.97 * b + 0.03 * w;
            d[i] = w * 0.55 + b * 2.2;
        }
    }
    const loop = (): AudioBufferSourceNode => {
        const s = ctx.createBufferSource();
        s.buffer = noise;
        s.loop = true;
        s.loopStart = Math.random();
        s.start(0, Math.random() * 2);
        return s;
    };
    const filter = (type: BiquadFilterType, f: number, q = 0.7): BiquadFilterNode => {
        const b = ctx.createBiquadFilter();
        b.type = type;
        b.frequency.value = f;
        b.Q.value = q;
        return b;
    };
    const gain = (v = 0): GainNode => {
        const g = ctx.createGain();
        g.gain.value = v;
        return g;
    };
    const chain = (...nodes: AudioNode[]): void => {
        for (let i = 0; i < nodes.length - 1; i++) nodes[i]!.connect(nodes[i + 1]!);
    };

    // the shower: a hiss of falling water (behind glass, so not too bright) and its patter on the tray under it
    const showerHiss = gain();
    chain(loop(), filter("highpass", 500), filter("lowpass", 5200), showerHiss);
    const showerPatter = gain();
    chain(loop(), filter("bandpass", 260, 0.6), showerPatter);
    // (the hiss and the patter are each as loud as the water runs: the two together go out as they are)
    const shower = gain(1);
    showerHiss.connect(shower);
    showerPatter.connect(shower);
    shower.connect(out);
    // the room's own recording of it, once it is read (made to loop: its end carried into its start)
    const showerTake = gain();
    showerTake.connect(out);
    let recorded = false;
    const takes = recordings.shower ?? [];
    if (takes.length) {
        const file = takes[Math.floor(Math.random() * takes.length)]!;
        void fetch(toLocalUrl(file))
            .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(`${r.status}`))))
            .then((data) => ctx.decodeAudioData(data))
            .then((buf) => {
                if (disposed) return;
                const s = ctx.createBufferSource();
                s.buffer = seamlessLoop(ctx, buf);
                s.loop = true;
                s.connect(showerTake);
                s.start(0, Math.random() * s.buffer.duration);
                recorded = true;
            })
            .catch((err: unknown) => console.warn("[洗漱间] 淋浴的录音读不了：", file, err));
    }

    // the tap: a narrower rush, with a little gurgle in the bowl
    const tap = gain();
    const tapRush = gain(0.8);
    chain(loop(), filter("bandpass", 1700, 0.9), tapRush, tap);
    const gurgle = filter("bandpass", 620, 5);
    const gurgleGain = gain(0.5);
    chain(loop(), gurgle, gurgleGain, tap);
    tap.connect(out);

    // her toothbrush: a soft high scrub, back and forth
    const brush = gain();
    chain(loop(), filter("bandpass", 4600, 1.4), brush, out);

    // a splash: a burst of the tap's noise, quickly gone
    const splash = (): void => {
        const s = ctx.createBufferSource();
        s.buffer = noise;
        const g = gain();
        chain(s, filter("bandpass", 1100 + Math.random() * 500, 0.8), g, out);
        const t = ctx.currentTime;
        const k = LEVEL.splash * (0.7 + Math.random() * 0.3);
        g.gain.setValueAtTime(0, t);
        g.gain.linearRampToValueAtTime(k, t + 0.02);
        g.gain.exponentialRampToValueAtTime(0.001, t + 0.45);
        s.start(t, Math.random() * 1.5);
        s.stop(t + 0.5);
    };

    // her singing: through the glass (its high end gone), in the small tiled room (a short bright echo)
    const songIn = gain();
    const songLow = filter("lowpass", 2600, 0.5);
    const songDry = gain(0.75);
    const songWet = gain(0.5);
    const room = ctx.createConvolver();
    {
        // a tiled room's echo: a second and a bit of noise dying away, its high end dying faster
        const n = Math.round(ctx.sampleRate * 1.3);
        const ir = ctx.createBuffer(2, n, ctx.sampleRate);
        for (let c = 0; c < 2; c++) {
            const d = ir.getChannelData(c);
            let lp = 0;
            for (let i = 0; i < n; i++) {
                const t = i / ctx.sampleRate;
                lp += (Math.random() * 2 - 1 - lp) * (0.6 - 0.45 * Math.min(1, t / 1.3));
                d[i] = lp * Math.exp(-t * 4.2);
            }
        }
        room.buffer = ir;
    }
    const songOut = gain();
    chain(songIn, songLow, songDry, songOut);
    chain(songLow, room, songWet, songOut);
    songOut.connect(out);
    let song: { name: string; source: AudioBufferSourceNode } | null = null;
    let loading = false;

    const ramp = (p: AudioParam, v: number, s = 0.08): void => {
        const t = ctx.currentTime;
        p.cancelScheduledValues(t);
        p.setValueAtTime(p.value, t);
        p.linearRampToValueAtTime(v, t + s);
    };
    const level = (): number => (lv.on && on ? lv.her * scale : 0);
    let quietSince = 0;
    let lastSplash = 0;
    let brushPhase = 0;
    let lastTime = performance.now();
    let wobble = 0;

    const stopSong = (fade = 2): void => {
        if (!song) return;
        const s = song.source;
        song = null;
        ramp(songOut.gain, 0, fade);
        window.setTimeout(() => {
            try {
                s.stop();
            } catch {
                /* already over */
            }
            s.disconnect();
        }, fade * 1000 + 100);
    };

    return {
        get song() {
            return song?.name ?? null;
        },
        get recorded() {
            return recorded;
        },
        hear(s, talking) {
            if (disposed) return;
            const now = performance.now();
            const dt = Math.min(0.1, (now - lastTime) / 1000);
            lastTime = now;
            ducked = talking;
            const k = level() * (talking ? DUCK : 1);
            ramp(out.gain, k > 0 ? 1 : 0, 0.3);
            const water = s["shower"] ?? 0;
            const tapOn = s["tap"] ?? 0;
            // the shower's water is not steady: it sways a little as she moves under it
            wobble += dt * (0.7 + Math.random() * 0.6);
            const sway = 0.85 + 0.15 * Math.sin(wobble * 2.1) * Math.sin(wobble * 0.73 + 1);
            // (as loud as you set it in the mixer; the room's recording, once read, instead of the one made here)
            const showerMix = lv.mix["her:shower"] ?? 1;
            const made = recorded ? 0 : water * LEVEL.shower * k * showerMix;
            ramp(showerHiss.gain, made * sway);
            ramp(showerPatter.gain, made * 0.8 * (2 - sway));
            ramp(showerTake.gain, recorded ? water * LEVEL.recorded * k * showerMix : 0);
            ramp(tap.gain, tapOn * LEVEL.tap * k);
            gurgle.frequency.value = 520 + 220 * Math.sin(now / 370) * Math.sin(now / 1130);
            brushPhase += dt * 3.2 * 2 * Math.PI;
            const scrub = Math.abs(Math.sin(brushPhase));
            ramp(brush.gain, (s["brush"] ?? 0) * LEVEL.brush * k * scrub * scrub, 0.03);
            if ((s["splash"] ?? 0) > 0.5 && now - lastSplash > 350 && k > 0) {
                lastSplash = now;
                splash();
            }
            // her song is heard only while the shower runs (she stops when the water does)
            if (song) {
                if (water < 0.2) stopSong(1.5);
                else ramp(songOut.gain, LEVEL.song * (talking ? 0.35 : 1) * water, 0.4);
            }
            // nothing to hear for a while: let the audio hardware rest
            const any = k > 0 && (water > 0.01 || tapOn > 0.01 || (s["brush"] ?? 0) > 0.01 || !!song);
            if (any) {
                quietSince = 0;
                if (ctx.state === "suspended") void ctx.resume();
            } else if (!quietSince) quietSince = now;
            else if (now - quietSince > 4000 && ctx.state === "running") void ctx.suspend();
        },
        setLevels(next) {
            lv = next;
        },
        setOn(next, ms = 800) {
            on = next;
            if (next) return;
            // gone now: away from her room it is no longer drawn, so nothing else turns the water down (it went on
            // under the corner window's own); then the audio hardware rests
            ramp(out.gain, 0, ms / 1000);
            stopSong(ms / 1000);
            window.setTimeout(() => {
                if (!on && !disposed && ctx.state === "running") void ctx.suspend();
            }, ms + 200);
        },
        setSongs(files) {
            songs = songbook(files);
        },
        sing() {
            if (!songs.length || song || loading || disposed) return null;
            const file = songs[Math.floor(Math.random() * songs.length)]!;
            loading = true;
            void fetch(toLocalUrl(file))
                .then((r) => r.arrayBuffer())
                .then((data) => ctx.decodeAudioData(data))
                .then((buf) => {
                    loading = false;
                    if (disposed) return;
                    const source = ctx.createBufferSource();
                    source.buffer = buf;
                    source.connect(songIn);
                    songOut.gain.value = 0;
                    source.start();
                    song = { name: audioName(file), source };
                    source.addEventListener("ended", () => {
                        if (song?.source === source) song = null;
                        source.disconnect();
                    });
                })
                .catch((err) => {
                    loading = false;
                    console.warn("[洗漱间] 歌放不了：", file, err);
                });
            return file;
        },
        loudness() {
            if (ctx.state !== "running") return 0;
            meter.getFloatTimeDomainData(heardBuf);
            let sum = 0;
            for (const x of heardBuf) sum += x * x;
            return Math.sqrt(sum / heardBuf.length);
        },
        dispose() {
            disposed = true;
            stopSong(0.1);
            void ctx.close();
        }
    };
}
