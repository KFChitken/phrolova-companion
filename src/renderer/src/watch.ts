// The hidden page that plays a video file she watches by herself (src/main/sense/fileview.ts). Nobody sees or hears
// it: the sound goes through the page's audio graph at zero volume, so it can be taken as it plays. It sends:
// - how long the video is, once it is known;
// - a picture (768 wide, JPEG) about every 10 seconds of video and at each change of scene;
// - the sound, as 16 kHz PCM, in pieces of about a second;
// - where it has got to, and when it has ended.
import type { CompanionApi } from "../../preload/index";
import { FRAME_SIDE, FramePicker, THUMB_H, THUMB_W, thumbOf } from "../../shared/frames";

declare global {
    interface Window {
        companion: CompanionApi;
    }
}

const viewing = window.companion.viewing;
const video = document.getElementById("video") as HTMLVideoElement;

const [rawSrc, rawSpeed] = location.hash.slice(1).split("&");
const src = decodeURIComponent(rawSrc ?? "");
const speed = Math.min(2, Math.max(1, Number(rawSpeed) || 1));

const RATE = 16_000;
/** How often (in video time) a picture is looked at to see whether it is worth keeping */
const LOOK_EVERY_MS = 1_000;

const picker = new FramePicker();
const thumbCanvas = document.createElement("canvas");
thumbCanvas.width = THUMB_W;
thumbCanvas.height = THUMB_H;
const thumbCtx = thumbCanvas.getContext("2d", { willReadFrequently: true })!;
const frameCanvas = document.createElement("canvas");
const frameCtx = frameCanvas.getContext("2d")!;

let lastLook = -Infinity;
/** Playing has begun (jumping to the end to learn the length fires "ended" in Chromium even while paused) */
let started = false;
let ended = false;

function sizeFrame(): void {
    const w = video.videoWidth || 16;
    const h = video.videoHeight || 9;
    const scale = Math.min(1, FRAME_SIDE / Math.max(w, h));
    frameCanvas.width = Math.max(2, Math.round(w * scale));
    frameCanvas.height = Math.max(2, Math.round(h * scale));
}

/** A look at the current picture: kept when it's been a while or the scene changed */
function look(): void {
    if (!video.videoWidth) return;
    const at = video.currentTime * 1000;
    if (at - lastLook < LOOK_EVERY_MS) return;
    lastLook = at;
    thumbCtx.drawImage(video, 0, 0, THUMB_W, THUMB_H);
    const thumb = thumbOf(thumbCtx.getImageData(0, 0, THUMB_W, THUMB_H).data as unknown as Uint8Array);
    if (!picker.consider(at, thumb)) return;
    frameCtx.drawImage(video, 0, 0, frameCanvas.width, frameCanvas.height);
    viewing.frame(Math.round(at), frameCanvas.toDataURL("image/jpeg", 0.7));
}

// ---- the sound: through the page's audio graph at zero volume, 16 kHz ----

let audio: AudioContext | null = null;
let pending: Float32Array[] = [];
let pendingLen = 0;
let pendingAt = 0;

function startSound(): void {
    try {
        audio = new AudioContext({ sampleRate: RATE });
        const source = audio.createMediaElementSource(video);
        const take = audio.createScriptProcessor(4096, 1, 1);
        const silent = audio.createGain();
        silent.gain.value = 0;
        take.onaudioprocess = (e) => {
            if (video.paused || ended) return;
            const data = e.inputBuffer.getChannelData(0);
            if (!pendingLen) pendingAt = video.currentTime * 1000;
            pending.push(new Float32Array(data));
            pendingLen += data.length;
            if (pendingLen >= RATE) flushSound();
        };
        source.connect(take);
        take.connect(silent);
        silent.connect(audio.destination);
        void audio.resume();
    } catch (err) {
        // no sound: she watches the pictures only
        console.warn("watch: no sound", err);
        audio = null;
    }
}

function flushSound(): void {
    if (!pendingLen) return;
    const pcm = new Int16Array(pendingLen);
    let o = 0;
    for (const part of pending) {
        for (let i = 0; i < part.length; i++) pcm[o++] = Math.max(-32768, Math.min(32767, Math.round(part[i]! * 32767)));
    }
    viewing.audio(Math.round(pendingAt), pcm.buffer);
    pending = [];
    pendingLen = 0;
}

// ---- playing ----

/**
 * How long the video is. Some files (screen recordings, WebM from a recorder) don't say until their end has been
 * looked at: jump to the end, read it, come back.
 */
function knownDuration(): Promise<number> {
    if (Number.isFinite(video.duration) && video.duration > 0) return Promise.resolve(video.duration);
    return new Promise((resolve) => {
        const finish = (): void => {
            video.removeEventListener("durationchange", check);
            clearTimeout(timer);
            const d = video.duration;
            video.addEventListener("seeked", () => resolve(d), { once: true });
            video.currentTime = 0;
        };
        const check = (): void => {
            if (Number.isFinite(video.duration) && video.duration > 0) finish();
        };
        const timer = setTimeout(finish, 10_000);
        video.addEventListener("durationchange", check);
        video.currentTime = 1e101;
    });
}

// the pictures and the sound are read, which needs the file served for that (the local file protocol says so)
video.crossOrigin = "anonymous";
video.muted = false;
video.preservesPitch = true;
video.addEventListener(
    "loadedmetadata",
    () =>
        void knownDuration().then((duration) => {
            sizeFrame();
            viewing.meta({ duration, width: video.videoWidth, height: video.videoHeight });
            video.playbackRate = speed;
            startSound();
            void video.play().then(
                () => (started = true),
                (err: unknown) => viewing.error((err as Error).message)
            );
        }),
    { once: true }
);
video.addEventListener("resize", sizeFrame);
video.addEventListener("error", () => viewing.error(video.error?.message || `code ${video.error?.code ?? "?"}`));
video.addEventListener("ended", () => {
    if (ended || !started) return;
    ended = true;
    flushSound();
    viewing.done();
});

let lastProgress = -Infinity;
setInterval(() => {
    if (ended || video.paused) return;
    look();
    const at = video.currentTime * 1000;
    if (at - lastProgress >= 5_000) {
        lastProgress = at;
        viewing.progress(Math.round(at));
    }
}, 200);

if (src) video.src = src;
else viewing.error("no file");
