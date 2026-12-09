// The study's sounds. The room's own, looped and louder or quieter with the lighting (rain on the window at night,
// the clock ticking, the sea in the afternoon); hers, from what her pose shows (the pen moving on the page, a page
// turned, the cup lifted off its saucer and put back, a sip, a fingertip on the desk); and your music, quietly.
// The room's recordings and hers are short files decoded once (each looped room sound is made seamless here, so
// any recording loops without a click); your music streams. Everything is quieter while she talks.
import type { StudySoundLevels } from "../../../shared/home";
import { type HerSound, roomSoundLevels, type StudySounds, type StudyVariant } from "../../../shared/study";
import { toLocalUrl } from "../stage";
import type { DeskSound } from "./desk";

export interface SoundParts {
    /** The room's sounds and your music */
    room: boolean;
    /** What she does */
    her: boolean;
}

export interface Soundscape {
    /** The lighting changed: the room's sounds move to its levels over `ms` */
    setVariant(variant: StudyVariant | null, ms?: number): void;
    setLevels(levels: StudySoundLevels): void;
    /** Which parts play (fading over `ms`) */
    setParts(parts: SoundParts, ms?: number): void;
    /** Each frame: what can be heard of her pose; `talking` lowers the rest under her voice */
    hear(sound: DeskSound, talking: boolean): void;
    /** One of hers right now; `times` over (the clock striking the hour: its file is one stroke of the bell) */
    play(kind: HerSound, times?: number): void;
    /** Your music: the files to pick from (none = no music) */
    setMusic(files: string[]): void;
    /** What has played (seconds on the page's clock): for recordings, so a video can be given the same sounds */
    readonly log: SoundLogEntry[] | null;
    dispose(): void;
}

export type SoundLogEntry =
    | { t: number; kind: "room"; levels: Record<string, number> }
    | { t: number; kind: "her"; sound: HerSound; file: string; gain: number; rate: number }
    | { t: number; kind: "pen"; level: number };

/** Lower the room and the music to this while she talks */
const DUCK = 0.45;
/** Seconds of each looped recording's end blended into its start */
const SEAM = 1.5;
/** Seconds between the clock's strokes when it strikes the hour */
const STRIKE = 0.97;

/** A recording made to loop without a click: its end blended into its start, codec silence trimmed. Unlike sound
 * (rain, the sea) is blended at constant power; sound that repeats itself in step (a clock's ticks, a loop whose end
 * was made to carry on into its start) at constant loudness, so neither swells nor dips across the seam */
export function seamlessLoop(ctx: BaseAudioContext, buf: AudioBuffer, seam = SEAM): AudioBuffer {
    const ch = buf.numberOfChannels;
    const data = Array.from({ length: ch }, (_, c) => buf.getChannelData(c));
    // the silence a decoder leaves at either end
    const quiet = (i: number): boolean => data.every((d) => Math.abs(d[i]!) < 1e-4);
    let a = 0;
    let b = buf.length;
    while (a < b && quiet(a)) a++;
    while (b > a && quiet(b - 1)) b--;
    const n = b - a;
    const c = Math.min(Math.floor(seam * buf.sampleRate), Math.floor(n / 3));
    if (c < 16) return buf;
    // how alike the start and the end are (0: unrelated, 1: the same sound in step)
    let dot = 0;
    let head = 0;
    let tail = 0;
    for (const d of data) {
        for (let i = 0; i < c; i++) {
            const h = d[a + i]!;
            const t = d[a + n - c + i]!;
            dot += h * t;
            head += h * h;
            tail += t * t;
        }
    }
    const r = head > 0 && tail > 0 ? Math.min(1, Math.max(0, dot / Math.sqrt(head * tail))) : 0;
    const out = ctx.createBuffer(ch, n - c, buf.sampleRate);
    for (let k = 0; k < ch; k++) {
        const src = data[k]!;
        const dst = out.getChannelData(k);
        dst.set(src.subarray(a, a + n - c));
        for (let i = 0; i < c; i++) {
            const x = (i / c) * (Math.PI / 2);
            const s = Math.sin(x);
            const co = Math.cos(x);
            dst[i] = (src[a + i]! * s + src[a + n - c + i]! * co) / Math.sqrt(1 + 2 * r * s * co);
        }
    }
    return out;
}

/** Edge detectors for her one-off sounds: [what, the cue, the level it passes, rising or falling] */
const EDGES: [HerSound, keyof DeskSound, number, "up" | "down"][] = [
    ["page", "page", 0.15, "up"],
    ["cupUp", "cup", 0.04, "up"],
    ["cupDown", "cup", 0.04, "down"],
    ["bookUp", "book", 0.06, "up"],
    ["bookDown", "book", 0.06, "down"],
    ["sip", "sip", 0.6, "up"],
    ["tap", "tap", 0.85, "up"]
];

export function createSoundscape(
    dir: string,
    sounds: StudySounds | null,
    levels: StudySoundLevels,
    opts: { record?: boolean; herGain?: number; clock?: () => number } = {}
): Soundscape {
    const ctx = new AudioContext();
    const join = (file: string): string => toLocalUrl(dir.replace(/[\\/]+$/, "") + "/" + file);
    const master = ctx.createGain();
    master.connect(ctx.destination);
    const roomBus = ctx.createGain();
    const herBus = ctx.createGain();
    roomBus.connect(master);
    herBus.connect(master);
    roomBus.gain.value = 0;
    herBus.gain.value = 0;
    const log: SoundLogEntry[] | null = opts.record ? [] : null;
    // her clock (seconds): a recording draws frames far slower than they play, and its sounds must match them
    const now = opts.clock ?? ((): number => performance.now() / 1000);

    let lv = levels;
    let parts: SoundParts = { room: false, her: false };
    let ducked = false;
    let disposed = false;

    // ---------- decoding (each file once) ----------
    const buffers = new Map<string, Promise<AudioBuffer | null>>();
    const load = (file: string, loop: boolean): Promise<AudioBuffer | null> => {
        const key = `${loop ? "loop" : "once"}:${file}`;
        let p = buffers.get(key);
        if (!p) {
            p = fetch(join(file))
                .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(`${r.status}`))))
                .then((data) => ctx.decodeAudioData(data))
                .then((buf) => (loop ? seamlessLoop(ctx, buf) : buf))
                .catch((err: unknown) => {
                    console.warn(`[书房] 声音读不了：${file}`, err);
                    return null;
                });
            buffers.set(key, p);
        }
        return p;
    };

    // ---------- the room's sounds ----------
    interface Bed {
        gain: GainNode;
        source: AudioBufferSourceNode | null;
        starting: boolean;
        target: number;
        stopTimer: number | undefined;
    }
    const beds = new Map<string, Bed>();
    let variant: StudyVariant | null = null;

    const bedTo = (id: string, file: string, level: number, ms: number): void => {
        let bed = beds.get(id);
        if (!bed) {
            if (level <= 0) return;
            const gain = ctx.createGain();
            gain.gain.value = 0;
            gain.connect(roomBus);
            bed = { gain, source: null, starting: false, target: 0, stopTimer: undefined };
            beds.set(id, bed);
        }
        const b = bed;
        b.target = level;
        window.clearTimeout(b.stopTimer);
        const t = ctx.currentTime;
        b.gain.gain.cancelScheduledValues(t);
        b.gain.gain.setValueAtTime(b.gain.gain.value, t);
        b.gain.gain.linearRampToValueAtTime(level, t + Math.max(0.05, ms / 1000));
        if (level > 0 && !b.source && !b.starting) {
            b.starting = true;
            void load(file, true).then((buf) => {
                b.starting = false;
                if (!buf || disposed || b.source || b.target <= 0) return;
                const src = ctx.createBufferSource();
                src.buffer = buf;
                src.loop = true;
                src.connect(b.gain);
                // somewhere in the recording, so two rooms (or two visits) do not start the same way
                src.start(0, Math.random() * buf.duration);
                b.source = src;
            });
        } else if (level <= 0 && b.source) {
            // silent now: stop it once it has faded out
            b.stopTimer = window.setTimeout(() => {
                if (b.target > 0) return;
                b.source?.stop();
                b.source?.disconnect();
                b.source = null;
            }, ms + 500);
        }
    };

    const applyVariant = (ms: number): void => {
        const want = roomSoundLevels(sounds, variant);
        log?.push({ t: now(), kind: "room", levels: want });
        for (const [id, s] of Object.entries(sounds?.room ?? {})) bedTo(id, s.file, want[id] ?? 0, ms);
    };

    // ---------- the levels ----------
    const ramp = (p: AudioParam, v: number, ms: number): void => {
        const t = ctx.currentTime;
        p.cancelScheduledValues(t);
        p.setValueAtTime(p.value, t);
        p.linearRampToValueAtTime(v, t + Math.max(0.03, ms / 1000));
    };
    const roomLevel = (): number => (lv.on && parts.room ? lv.room : 0) * (ducked ? DUCK : 1);
    const herLevel = (): number => (lv.on && parts.her ? lv.her * (opts.herGain ?? 1) : 0);
    const musicLevel = (): number => (lv.on && lv.musicOn && parts.room ? lv.music : 0) * (ducked ? DUCK : 1);
    const applyLevels = (ms: number): void => {
        ramp(roomBus.gain, roomLevel(), ms);
        ramp(herBus.gain, herLevel(), ms);
        musicTo(musicLevel(), ms);
        const anything = roomLevel() > 0 || herLevel() > 0 || musicLevel() > 0;
        if (anything && ctx.state === "suspended") void ctx.resume();
        // nothing to hear: let the audio hardware rest once everything has faded
        if (!anything) window.setTimeout(() => roomLevel() + herLevel() + musicLevel() === 0 && !disposed && void ctx.suspend(), ms + 300);
    };

    // ---------- hers ----------
    const playOnce = (kind: HerSound, times = 1): void => {
        const files = sounds?.her[kind];
        // the clock striking is the room's, not hers; and its bell is the same bell each stroke
        const clock = kind === "chime";
        const bus = clock ? roomBus : herBus;
        if (!files?.length || (clock ? roomLevel() : herLevel()) <= 0) return;
        const file = files[Math.floor(Math.random() * files.length)]!;
        void load(file, false).then((buf) => {
            if (!buf || disposed) return;
            const at = ctx.currentTime;
            const t = now();
            for (let i = 0; i < Math.max(1, Math.min(12, Math.round(times))); i++) {
                const src = ctx.createBufferSource();
                src.buffer = buf;
                const rate = clock ? 1 : 0.94 + Math.random() * 0.12;
                const g = ctx.createGain();
                g.gain.value = clock ? 1 : 0.8 + Math.random() * 0.2;
                src.playbackRate.value = rate;
                src.connect(g);
                g.connect(bus);
                src.start(at + i * STRIKE);
                src.onended = () => g.disconnect();
                log?.push({ t: t + i * STRIKE, kind: "her", sound: kind, file, gain: g.gain.value, rate });
            }
        });
    };

    // the pen: its recording loops quietly under a gate that opens while her pen moves on the page
    const penGain = ctx.createGain();
    penGain.gain.value = 0;
    penGain.connect(herBus);
    let penSource: AudioBufferSourceNode | null = null;
    let penStarting = false;
    let penIdle = 0;
    let penLevel = 0;
    let penLogged = 0;
    const pen = (level: number): void => {
        const file = sounds?.her.pen?.[0];
        if (!file) return;
        if (level > 0 && !penSource && !penStarting) {
            penStarting = true;
            void load(file, true).then((buf) => {
                penStarting = false;
                if (!buf || disposed || penSource) return;
                penSource = ctx.createBufferSource();
                penSource.buffer = buf;
                penSource.loop = true;
                penSource.connect(penGain);
                penSource.start(0, Math.random() * buf.duration);
            });
        }
        const t = ctx.currentTime;
        // quick to start, a little slower to stop (the pen leaving the paper)
        penGain.gain.setTargetAtTime(level, t, level > penLevel ? 0.012 : 0.04);
        if (log && Math.abs(level - penLogged) > 0.05) {
            log.push({ t: now(), kind: "pen", level });
            penLogged = level;
        }
        penLevel = level;
        // not writing for a while: stop the loop
        if (level > 0) penIdle = 0;
        else if (penSource && ++penIdle > 600) {
            penSource.stop();
            penSource.disconnect();
            penSource = null;
        }
    };

    let last: DeskSound | null = null;

    // ---------- your music ----------
    const audio = new Audio();
    audio.volume = 0;
    let music: string[] = [];
    let lastPiece = "";
    let musicTarget = 0;
    let musicTimer: number | undefined;
    const nextPiece = (): void => {
        if (!music.length) return;
        const choices = music.length > 1 ? music.filter((f) => f !== lastPiece) : music;
        lastPiece = choices[Math.floor(Math.random() * choices.length)]!;
        audio.src = toLocalUrl(lastPiece);
        void audio.play().catch(() => undefined);
    };
    audio.addEventListener("ended", () => window.setTimeout(nextPiece, 2500));
    audio.addEventListener("error", () => window.setTimeout(nextPiece, 4000));
    function musicTo(v: number, ms: number): void {
        musicTarget = music.length ? v : 0;
        window.clearInterval(musicTimer);
        if (musicTarget > 0 && audio.paused) {
            if (!audio.src) nextPiece();
            else void audio.play().catch(() => undefined);
        }
        const from = audio.volume;
        const steps = Math.max(1, Math.round(ms / 50));
        let i = 0;
        musicTimer = window.setInterval(() => {
            i++;
            audio.volume = Math.min(1, Math.max(0, from + ((musicTarget - from) * i) / steps));
            if (i >= steps) {
                window.clearInterval(musicTimer);
                if (musicTarget <= 0) audio.pause();
            }
        }, 50);
    }

    applyLevels(0);

    return {
        setVariant(v, ms = 4000) {
            variant = v;
            applyVariant(ms);
        },
        setLevels(next) {
            lv = next;
            applyLevels(250);
        },
        setParts(next, ms = 1500) {
            parts = next;
            applyLevels(ms);
        },
        hear(s, talking) {
            if (talking !== ducked) {
                ducked = talking;
                applyLevels(talking ? 300 : 1200);
            }
            pen(parts.her ? s.pen : 0);
            if (last && parts.her) {
                for (const [kind, cue, level, way] of EDGES) {
                    const a = last[cue];
                    const b = s[cue];
                    if (way === "up" ? a < level && b >= level : a > level && b <= level) playOnce(kind);
                }
            }
            last = { ...s };
        },
        play(kind, times) {
            playOnce(kind, times);
        },
        setMusic(files) {
            const changed = files.join("\n") !== music.join("\n");
            music = files;
            if (changed) {
                audio.pause();
                audio.removeAttribute("src");
                lastPiece = "";
            }
            musicTo(musicLevel(), 600);
        },
        log,
        dispose() {
            disposed = true;
            window.clearInterval(musicTimer);
            audio.pause();
            void ctx.close();
        }
    };
}
