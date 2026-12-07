// The phone's audio session (iOS 17+: navigator.audioSession). "playback" lets her voice play even with the silent
// switch on, but Safari refuses the microphone while the page is in it ("AudioSession category is not compatible with
// audio capture", an InvalidStateError). So: "play-and-record" while the microphone is open (a voice message, a call),
// "playback" otherwise once she has been asked to speak, and the browser's own choice before that.

type SessionType = "auto" | "playback" | "transient" | "transient-solo" | "ambient" | "play-and-record";

interface AudioSessionLike {
    type: SessionType;
}

const session = (): AudioSessionLike | null => (navigator as Navigator & { audioSession?: AudioSessionLike }).audioSession ?? null;

let wantsPlayback = false;
let micUsers = 0;

function apply(): void {
    const s = session();
    if (!s) return;
    const want: SessionType = micUsers > 0 ? "play-and-record" : wantsPlayback ? "playback" : "auto";
    try {
        if (s.type !== want) s.type = want;
    } catch {
        // not settable here
    }
}

/** She is about to speak: play like a video would, even with the ring / silent switch on (unless the microphone is open) */
export function preferPlayback(): void {
    wantsPlayback = true;
    apply();
}

/** The microphone is about to open; the function returned says it closed again (calling it twice is harmless) */
export function microphoneOn(): () => void {
    micUsers++;
    apply();
    let done = false;
    return () => {
        if (done) return;
        done = true;
        micUsers = Math.max(0, micUsers - 1);
        apply();
    };
}

/** The session type now, for messages and tests ("" where there is no audio session API) */
export const sessionType = (): string => session()?.type ?? "";
