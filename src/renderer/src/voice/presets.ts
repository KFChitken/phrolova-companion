// Her pre-made lines in a window she is in (the pet, her home, the study): tell the main process what just happened,
// then do what it decided: a face and a small movement, or a line, played from its recording (lips and bubble timed
// from the recording itself), said live when the recording isn't there yet, or shown as text when her voice is off.
import type { CompanionApi } from "../../../preload/index";
import type { Action, Emotion } from "../../../shared/chat";
import { type Happening, isEnglishText, type PresetPlace, presetUnits, type Reaction } from "../../../shared/presets";
import { revealedLength, type SpokenUnit } from "../../../shared/voice";
import type { VoicePlayer } from "./player";

export interface PresetHost {
    api: CompanionApi;
    voice: VoicePlayer;
    place: PresetPlace;
    /** Text in her bubble (the whole line, shown for a while) */
    say: (text: string) => void;
    /** Part of a line in her bubble while she says it; hold = ms to keep it after (null: until the next part) */
    sayPart: (text: string, holdMs: number | null) => void;
    /** She is answering you: a pre-made line would talk over her */
    talking: () => boolean;
    /** She is busy (writing a score, reading, your focus time): pokes get 「她正忙」 */
    busy?: () => boolean;
    /** What she is busy with (her own lines for it first), or null */
    activity?: () => string | null;
    face: (e: Emotion) => void;
    /** Her face at rest again (her mood's) */
    rest: () => void;
    action?: (a: Action) => void;
    /** The little smile and head tilt of being poked */
    tilt?: () => void;
    /** She turns her back for a while */
    turnAway?: (ms: number) => void;
}

interface Recording {
    clip: { sampleRate: number; samples: Float32Array<ArrayBuffer> };
    units: SpokenUnit[];
}

const CACHE = 24;

export interface PresetVoice {
    /** Something happened: she reacts (resolves with what she did; null when she let it pass) */
    react: (what: Happening) => Promise<Reaction | null>;
    /** The app noticed something and chose her line already (you are back, bedtime…): she says it */
    play: (what: Happening, r: Reaction) => Promise<void>;
    /** A pre-made line is being said right now */
    speaking: () => boolean;
    /** Resolves once the line being said now has been said (at once when none is), or after `maxMs` anyway */
    finished: (maxMs: number) => Promise<void>;
}

export function attachPresets(h: PresetHost): PresetVoice {
    const cache = new Map<string, Recording>();
    let saying = 0;
    let restTimer: number | undefined;

    async function load(stem: string, text: string, mouth: string): Promise<Recording | null> {
        const hit = cache.get(stem);
        if (hit) {
            cache.delete(stem);
            cache.set(stem, hit);
            return hit;
        }
        const bytes = await h.api.presets.audio(stem).catch(() => null);
        if (!bytes || !bytes.byteLength) return null;
        try {
            // decoded at the file's own rate (32 kHz): the player resamples as it plays
            const decoder = new OfflineAudioContext(1, 32000, 32000);
            const buffer = await decoder.decodeAudioData(bytes.slice().buffer);
            const samples = new Float32Array(buffer.length);
            buffer.copyFromChannel(samples, 0);
            const rec: Recording = { clip: { sampleRate: buffer.sampleRate, samples }, units: presetUnits(text, mouth, samples, buffer.sampleRate) };
            cache.set(stem, rec);
            while (cache.size > CACHE) cache.delete(cache.keys().next().value!);
            return rec;
        } catch (err) {
            console.warn("[预设语音] 解不开录音：", err);
            return null;
        }
    }

    const restSoon = (ms: number): void => {
        window.clearTimeout(restTimer);
        restTimer = window.setTimeout(() => {
            if (!h.talking() && !saying) h.rest();
        }, ms);
    };

    function play(r: Extract<Reaction, { kind: "line" }>, rec: Recording | null): void {
        const token = ++saying;
        const text = r.text;
        const end = (reason: string): void => {
            if (token !== saying) return;
            saying = 0;
            restSoon(1800);
            if (reason === "done" && r.followUp) void h.api.presets.followUp(r.id).catch(() => false);
        };
        const opts = {
            emotion: r.emotion,
            onProgress: (spokenEnd: number) => h.sayPart(text.slice(0, revealedLength(text, spokenEnd)), null),
            onEnd: (reason: string) => {
                if (reason === "done") h.sayPart(text, 1600);
                else if (reason === "error") h.say(text);
                end(reason === "error" ? "done" : reason);
            }
        };
        if (rec) return h.voice.speakRecorded(text, rec.clip, rec.units, opts);
        if (r.sound && h.voice.ready && h.voice.speak(text, opts)) return;
        // text only: the bubble, then the line is over after about as long as it would take to say
        h.say(text);
        const sayMs = isEnglishText(text) ? text.split(/\s+/).filter(Boolean).length * 330 : Array.from(text).length * 180;
        window.setTimeout(() => end("done"), 900 + sayMs);
    }

    async function react(what: Happening): Promise<Reaction | null> {
        if (h.talking()) return null;
        let r: Reaction;
        try {
            const busy = what.kind === "poke" && !!h.busy?.();
            const activity = busy ? (h.activity?.() ?? null) : null;
            r = await h.api.presets.react({ place: h.place, what, ...(busy ? { busy: true } : {}), ...(activity ? { activity } : {}) });
        } catch {
            return null;
        }
        await perform(what, r);
        return r;
    }

    async function perform(what: Happening, r: Reaction): Promise<void> {
        if (h.talking() || r.kind === "ignored") return;
        if (r.turnAwayMs) h.turnAway?.(r.turnAwayMs);
        if (r.kind === "silent") {
            if (r.smile && what.kind === "poke") h.tilt?.();
            h.face(r.face);
            if (r.action) h.action?.(r.action);
            if (r.dots && !saying) h.say("……");
            restSoon(2200);
            return;
        }
        if (r.smile && what.kind === "poke") h.tilt?.();
        h.face(r.emotion);
        if (r.action) h.action?.(r.action);
        const rec = r.sound && r.audio ? await load(r.audio, r.text, r.mouth) : null;
        if (h.talking()) return;
        play(r, rec);
    }

    const finished = (maxMs: number): Promise<void> =>
        new Promise((done) => {
            const until = performance.now() + maxMs;
            const check = (): void => {
                if (!saying || performance.now() >= until) done();
                else window.setTimeout(check, 100);
            };
            check();
        });

    return { react, play: perform, speaking: () => saying > 0, finished };
}
