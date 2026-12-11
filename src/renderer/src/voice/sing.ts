// 〔唱歌〕 in a reply (only with 「她会唱歌」 on): she sings one of the songs in her songbook, made in her voice on
// this computer, once she has finished what she is saying. The song goes through her voice player, so her lips
// move with it, and anything new she says (or your clicking her quiet) stops it.
import type { CompanionApi } from "../../../preload/index";
import { toLocalUrl } from "../stage";
import type { VoicePlayer } from "./player";

export interface SingHost {
    api: CompanionApi;
    voice: VoicePlayer;
    /** Its name in her bubble */
    say: (text: string) => void;
    /** She is still answering (writing or speaking): the song waits */
    busy: () => boolean;
    /** She is here to sing (not away in her home) */
    here: () => boolean;
}

/** How long a song waits for her to finish talking before it is dropped (ms) */
const WAIT_MS = 90_000;

export function attachSinging(h: SingHost): void {
    let latest = 0;
    h.api.life.onSing(({ file, name }) => void sing(file, name));

    async function sing(file: string, name: string): Promise<void> {
        const mine = ++latest;
        let clip: { sampleRate: number; samples: Float32Array<ArrayBuffer> };
        try {
            const data = await (await fetch(toLocalUrl(file))).arrayBuffer();
            const buffer = await new OfflineAudioContext(1, 1, 44100).decodeAudioData(data);
            // one channel, the average of the song's own
            const samples = new Float32Array(buffer.length);
            for (let c = 0; c < buffer.numberOfChannels; c++) {
                const ch = buffer.getChannelData(c);
                for (let i = 0; i < ch.length; i++) samples[i]! += ch[i]! / buffer.numberOfChannels;
            }
            clip = { sampleRate: buffer.sampleRate, samples };
        } catch (err) {
            console.warn("[唱歌] 歌放不了：", file, err);
            return;
        }
        const until = performance.now() + WAIT_MS;
        while (h.busy() && performance.now() < until) await new Promise((r) => window.setTimeout(r, 300));
        if (mine !== latest || h.busy() || !h.here()) return;
        h.say(`♪《${name}》`);
        h.voice.speakRecorded(`♪ ${name}`, clip, []);
    }
}
