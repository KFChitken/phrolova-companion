// Says the chat's replies out loud, sentence by sentence, and tells the chat core how far she got
// (the bubble shows each sentence when its playback starts; an interrupted reply is logged up to where she stopped).
// Only the window she is in does this: the pet, or her home while she is there.
import type { ChatEvent, PlaybackPhase } from "../../../shared/chat";
import { readingTime } from "../chatUi";
import type { VoicePlayer } from "./player";

export function attachChatVoice(voice: VoicePlayer, voiceOn: () => boolean, here: () => boolean = () => true): void {
    const chat = window.companion.chat;
    let turn = -1;
    chat.onEvent((e: ChatEvent) => {
        if (e.type === "start" && !here()) {
            voice.stop();
            turn = -1;
            return;
        }
        if (e.type === "start") {
            voice.stop(); // a new reply (or her local line) gives way
            turn = e.turnId;
            return;
        }
        if (e.type === "end" && e.turnId === turn && e.reason === "interrupted") {
            voice.stop();
            return;
        }
        if (e.type !== "sentence" || e.turnId !== turn) return;
        const report = (phase: PlaybackPhase, charIndex: number): void =>
            chat.reportPlayback({ turnId: e.turnId, index: e.index, phase, charIndex });
        // Without sound the sentence still gets its turn, for as long as it takes to read it
        const seconds = readingTime(e.display) / 1000;
        const opts = {
            emotion: e.emotion,
            fallbackSeconds: seconds,
            onStart: () => report("start", 0),
            onProgress: (n: number) => report("progress", n),
            // interrupted: the last progress report says where she stopped
            onEnd: (reason: string) => {
                if (reason !== "interrupted") report("end", e.speak.length);
            }
        };
        if (!(voiceOn() && voice.enqueue(e.speak, opts))) voice.enqueueSilent(e.speak, seconds, opts);
    });
}
