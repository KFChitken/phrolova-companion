// The video call's window. Nobody sees it: it draws her close up, the way the pet looks (her model,
// clothes, hidden parts, render style), on a soft background, and sends the picture and her voice to the phone.
// Her replies in the call are spoken here (silently on the Mac) so her mouth moves with her own voice; the
// voice itself goes to the phone with the picture, on one timeline.
import { Vector3 } from "@babylonjs/core/Maths/math.vector";

import type { CompanionApi } from "../../../preload/index";
import type { ChatEvent, PlaybackPhase } from "../../../shared/chat";
import {
    backgroundFor,
    bitsFor,
    CALL_QUALITY,
    type CallControl,
    type CallSize,
    DEFAULT_DISTANCE,
    floatToPcm16,
    isRoomBackground,
    packAudio,
    packControl,
    packVideo,
    PLAIN_BACKGROUND,
    validDistance
} from "../../../shared/call";
import { type CallHome, callHomeCrop, callHomeOutdoors, callHomePlate } from "../../../shared/callHome";
import { phaseAt, placeForZone } from "../../../shared/sky";
import { armPoseFor, chestFor, partChoiceFor } from "../../../shared/config";
import { attachBehavior, type Behavior } from "../behavior";
import { readingTime } from "../chatUi";
import { attachParts } from "../modelParts";
import { applySnowbreakStyle } from "../renderStyle";
import { createStage, loadIdleMotion, loadModel, type Stage, toLocalUrl } from "../stage";
import { attachMouth } from "../voice/mouth";
import { VoicePlayer } from "../voice/player";

declare global {
    interface Window {
        companion: CompanionApi;
    }
}

const api = window.companion;
const call = api.call;
const canvas = document.getElementById("stage") as HTMLCanvasElement;

const control = (c: CallControl): void => call.send(packControl(c));

// ---------- her voice: to the phone, not the Mac's speakers ----------

const voice = new VoicePlayer({
    audio: (samples, sampleRate, atMs) => call.send(packAudio(atMs, sampleRate, floatToPcm16(samples))),
    cut: (atMs) => control({ type: "cut", at: atMs })
});

// ---------- the picture: her canvas laid over the background, at the size the phone asked for ----------

/** The picture's size: the phone's screen shape, as sharp as its screen (set from the call's setup) */
let size: CallSize = { width: 720, height: 1280 };
const out = document.createElement("canvas");
const g = out.getContext("2d", { alpha: false })!;
let background = backgroundFor(null);

// ---------- her home behind her: a picture of her room, blurred like a phone camera's portrait mode ----------

/** The room of her home the Mac gave (null: none), whether it is shown, and its picture made ready at the call's size */
let home: CallHome | null = null;
let showingRoom = false;
let backdrop: { canvas: HTMLCanvasElement; file: string } | null = null;
/** The picture being made, so a second ask for the same one waits for it */
let making: Promise<boolean> | null = null;

const VIDEO_FILE = /\.(mp4|m4v|mov|webm)$/i;

/** A picture (or the first frame of a looping video) from the Mac's disk, readable into a canvas */
async function readPicture(file: string): Promise<{ source: CanvasImageSource; width: number; height: number; done: () => void }> {
    if (VIDEO_FILE.test(file)) {
        const v = document.createElement("video");
        v.crossOrigin = "anonymous";
        v.muted = true;
        v.preload = "auto";
        await new Promise<void>((ok, fail) => {
            v.addEventListener("loadeddata", () => ok(), { once: true });
            v.addEventListener("error", () => fail(new Error("the video would not load")), { once: true });
            v.src = toLocalUrl(file);
        });
        return { source: v, width: v.videoWidth, height: v.videoHeight, done: () => v.removeAttribute("src") };
    }
    const r = await fetch(toLocalUrl(file));
    if (!r.ok) throw new Error(`no picture (${r.status})`);
    const bmp = await createImageBitmap(await r.blob());
    return { source: bmp, width: bmp.width, height: bmp.height, done: () => bmp.close() };
}

/** The picture for now: the hour's lighting, out of doors the sun's */
function plateNow(h: CallHome): string | null {
    const sky = callHomeOutdoors(h)
        ? { phase: phaseAt(Date.now(), h.place ?? placeForZone(Intl.DateTimeFormat().resolvedOptions().timeZone, -new Date().getTimezoneOffset())).phase, rain: false }
        : null;
    return callHomePlate(h, new Date().getHours(), sky);
}

/** Make her home's picture ready (again, when the lighting has changed); false: there is none to show */
function makeBackdrop(): Promise<boolean> {
    const h = home;
    const file = h ? plateNow(h) : null;
    if (!h || !file) {
        backdrop = null;
        return Promise.resolve(false);
    }
    if (backdrop?.file === file && backdrop.canvas.width === size.width && backdrop.canvas.height === size.height) return Promise.resolve(true);
    if (making) return making;
    making = (async (): Promise<boolean> => {
        try {
            const pic = await Promise.race([
                readPicture(file),
                new Promise<never>((_ok, fail) => window.setTimeout(() => fail(new Error("timed out")), 20_000))
            ]);
            const { width: w, height: hh } = size;
            const c = document.createElement("canvas");
            c.width = w;
            c.height = hh;
            const x = c.getContext("2d")!;
            const blur = Math.max(4, Math.round(hh / 120));
            const k = callHomeCrop(pic.width, pic.height, w, hh, h.center, blur * 3);
            x.filter = `blur(${blur}px)`;
            x.drawImage(pic.source, k.sx, k.sy, k.sw, k.sh, k.dx, k.dy, k.dw, k.dh);
            x.filter = "none";
            pic.done();
            // a little darker, more so at the bottom where the captions are, so she and the words stand out
            const shade = x.createLinearGradient(0, 0, 0, hh);
            shade.addColorStop(0, "rgba(0,0,0,0.12)");
            shade.addColorStop(0.6, "rgba(0,0,0,0.2)");
            shade.addColorStop(1, "rgba(0,0,0,0.45)");
            x.fillStyle = shade;
            x.fillRect(0, 0, w, hh);
            backdrop = { canvas: c, file };
            return true;
        } catch (err) {
            console.error("[通话] 她的家的底图读不出来", file, err);
            backdrop = null;
            return false;
        } finally {
            making = null;
        }
    })();
    return making;
}

/** Show this background: a room only when its picture is ready (else the plain night); the phone is told which */
async function useBackground(id: string, given?: CallHome | null): Promise<void> {
    if (given !== undefined) home = given;
    showingRoom = isRoomBackground(id) && (await makeBackdrop());
    background = backgroundFor(showingRoom ? PLAIN_BACKGROUND : id);
    sayBackground();
}

/** The background as the phone knows it: the room's own id ("home" asked for the room she is in), or a plain one */
const sayBackground = (): void => control({ type: "background", id: showingRoom && home ? home.id : background.id });

function paintBackground(): void {
    const { width: w, height: h } = size;
    if (showingRoom && backdrop) {
        g.drawImage(backdrop.canvas, 0, 0, w, h);
        return;
    }
    const grad = g.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, background.top);
    grad.addColorStop(1, background.bottom);
    g.fillStyle = grad;
    g.fillRect(0, 0, w, h);
    // a soft light behind her head
    const glow = g.createRadialGradient(w / 2, h * 0.3, 10, w / 2, h * 0.3, w * 0.75);
    glow.addColorStop(0, "rgba(255,255,255,0.10)");
    glow.addColorStop(1, "rgba(255,255,255,0)");
    g.fillStyle = glow;
    g.fillRect(0, 0, w, h);
}

// ---------- encoding ----------

let step = 0;
let codec: string | null = null;
let encoder: VideoEncoder | null = null;
let needKey = true;
let frames = 0;
let lastConfig: CallControl | null = null;

function encoderConfig(c: string): VideoEncoderConfig {
    const q = CALL_QUALITY[step]!;
    return {
        codec: c,
        width: size.width,
        height: size.height,
        bitrate: bitsFor(step, size),
        bitrateMode: "variable",
        framerate: q.fps,
        latencyMode: "realtime",
        ...(c.startsWith("avc1") ? { avc: { format: "avc" as const } } : {})
    };
}

async function chooseCodec(codecs: string[]): Promise<string | null> {
    for (const c of codecs) {
        try {
            if ((await VideoEncoder.isConfigSupported(encoderConfig(c))).supported) return c;
        } catch {
            // not a codec this computer knows
        }
    }
    return null;
}

const base64 = (bytes: Uint8Array): string => {
    let s = "";
    for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return btoa(s);
};

function openEncoder(): void {
    if (!codec) return;
    try {
        encoder?.close();
    } catch {
        // already closed after an error
    }
    const c = codec;
    encoder = new VideoEncoder({
        output: (chunk, meta) => {
            const cfg = meta?.decoderConfig;
            if (cfg) {
                const desc = cfg.description ? new Uint8Array(ArrayBuffer.isView(cfg.description) ? cfg.description.buffer.slice(cfg.description.byteOffset, cfg.description.byteOffset + cfg.description.byteLength) : cfg.description) : null;
                lastConfig = { type: "config", codec: cfg.codec || c, width: size.width, height: size.height, ...(desc?.length ? { description: base64(desc) } : {}) };
                control(lastConfig);
            }
            const data = new Uint8Array(chunk.byteLength);
            chunk.copyTo(data);
            call.send(packVideo(chunk.type === "key", chunk.timestamp / 1000, data));
        },
        error: (err) => {
            console.warn("[通话] 编码出错，重新开始：", err.message);
            encoder = null;
            needKey = true;
            window.setTimeout(openEncoder, 500);
        }
    });
    encoder.configure(encoderConfig(c));
    needKey = true;
}

function encodeFrame(): void {
    if (!encoder || encoder.state !== "configured" || encoder.encodeQueueSize > 2) return;
    const fps = CALL_QUALITY[step]!.fps;
    const frame = new VideoFrame(out, { timestamp: Math.round(performance.now() * 1000) });
    try {
        // a whole picture every 4 seconds (more often costs sharpness; the phone asks for one when it needs it)
        encoder.encode(frame, { keyFrame: needKey || frames % (fps * 4) === 0 });
        needKey = false;
        frames++;
    } finally {
        frame.close();
    }
}

// ---------- framing: close up, like a video call ----------

/** Above and below her head bone, in head sizes, for each distance: near = face and shoulders (her face about 40%) */
const FRAMES = [
    { above: 1.2, below: 1.5 },
    { above: 1.4, below: 2.6 },
    { above: 1.6, below: 4.6 }
] as const;

const restY = (stage: Stage, names: string[]): number | null => {
    const bone = stage.model?.runtimeBones.find((b) => names.includes(b.name));
    return bone ? bone.linkedBone.getAbsoluteInverseBindMatrix().clone().invert().getTranslation().y : null;
};

function frameBust(stage: Stage, distance: number): void {
    const headY = restY(stage, ["頭", "头"]);
    const bounds = stage.mesh?.getHierarchyBoundingVectors(true) ?? null;
    const f = FRAMES[validDistance(distance)]!;
    let top: number;
    let bottom: number;
    if (headY !== null) {
        // the size of her head: from the head bone to the top of her model, kept between 12% and 20% of the head
        // bone's height (a person's head is about that; a hat, a tall hair ornament or a tiny test head stays sane)
        const fromBounds = bounds ? bounds.max.y - headY : 0;
        const headSize = Math.min(headY * 0.2, Math.max(headY * 0.12, fromBounds > 0 ? fromBounds : headY * 0.15));
        top = headY + headSize * f.above;
        bottom = headY - headSize * f.below;
    } else if (bounds) {
        top = bounds.max.y;
        bottom = bounds.min.y + (bounds.max.y - bounds.min.y) * (0.7 - 0.15 * distance);
    } else {
        top = 20;
        bottom = 11;
    }
    const height = top - bottom;
    const centerY = bottom + height / 2;
    const dist = height / 2 / Math.tan(stage.camera.fov / 2);
    stage.camera.position.set(0, centerY, -dist);
    stage.camera.setTarget(new Vector3(0, centerY, 0));
}

// ---------- her replies, said in the call ----------

function speakReplies(behavior: Behavior | null): void {
    let turn = -1;
    let calm: number | undefined;
    api.chat.onEvent((e: ChatEvent) => {
        if (e.type === "start") {
            voice.stop();
            turn = e.turnId;
            window.clearTimeout(calm);
            return;
        }
        if (e.type === "end" && e.turnId === turn) {
            if (e.reason === "interrupted") voice.stop();
            // back to a calm face once she has finished
            const settle = (): void => {
                if (voice.speaking) calm = window.setTimeout(settle, 500);
                else calm = window.setTimeout(() => behavior?.setEmotion("平静"), 1500);
            };
            settle();
            return;
        }
        if (e.type !== "sentence" || e.turnId !== turn) return;
        const report = (phase: PlaybackPhase, charIndex: number): void => api.chat.reportPlayback({ turnId: e.turnId, index: e.index, phase, charIndex });
        const seconds = readingTime(e.display) / 1000;
        const opts = {
            emotion: e.emotion,
            fallbackSeconds: seconds,
            onStart: () => {
                report("start", 0);
                behavior?.setEmotion(e.emotion);
                if (e.action) behavior?.doAction(e.action);
                control({ type: "caption", turnId: e.turnId, index: e.index, text: e.display, at: performance.now() });
            },
            onProgress: (n: number) => report("progress", n),
            onEnd: (reason: string) => {
                if (reason !== "interrupted") report("end", e.speak.length);
            }
        };
        if (!voice.enqueue(e.speak, opts)) voice.enqueueSilent(e.speak, seconds, opts);
    });
}

// ---------- start ----------

async function boot(): Promise<void> {
    const setup = await call.setup();
    step = Math.max(0, Math.min(CALL_QUALITY.length - 1, setup.quality));
    size = { width: setup.width, height: setup.height };
    out.width = size.width;
    out.height = size.height;
    home = setup.home ?? null;
    showingRoom = isRoomBackground(setup.background) && (await makeBackdrop());
    background = backgroundFor(showingRoom ? PLAIN_BACKGROUND : setup.background);
    let distance = setup.distance ?? DEFAULT_DISTANCE;
    control({ type: "state", state: "loading" });

    const applyVoice = (st: Awaited<ReturnType<typeof api.voice.getStatus>>): void =>
        voice.setEndpoint(st.state === "ready" ? (st.endpoint ?? null) : null);
    api.voice.onStatus(applyVoice);
    applyVoice(await api.voice.getStatus());

    codec = await chooseCodec(setup.codecs);
    if (!codec) {
        control({ type: "state", state: "ended", message: "这台 Mac 编不出你手机能播的视频格式" });
        return call.ready(false, "no codec");
    }

    const config = await api.getConfig();
    let stage: Stage | null = null;
    let behavior: Behavior | null = null;
    // calling from one of her rooms: she wears what she wears there (chosen as the call begins), else the pet's
    const herModel = (showingRoom ? home?.wear?.model : null) ?? config.currentModel;
    if (herModel) {
        try {
            stage = await createStage(canvas, { physics: config.physics, resolution: size.width / Math.max(1, canvas.clientWidth), manualLoop: true });
            await loadModel(stage, herModel, config.physics, chestFor(config, herModel), config.bodyContact);
            attachParts(stage, showingRoom && home?.wear?.model === herModel ? home.wear.parts : partChoiceFor(config, herModel));
            if (config.renderStyle === "snowbreak") {
                try {
                    applySnowbreakStyle(stage);
                } catch (err) {
                    console.error("[通话] 尘白禁区游戏风出错", err);
                }
            }
            // standing while you talk: one of her standing motions (the one picked from the menu first)
            const stands = ((await api.idle.get().catch(() => null))?.clips ?? []).filter((c) => c.kind === "stand" && c.path);
            const stand = stands.find((c) => c.id.startsWith("single:")) ?? stands[Math.floor(Math.random() * stands.length)];
            if (stand?.path) await loadIdleMotion(stage, stand.path).catch((err: unknown) => console.error("[通话] 待机动作加载失败", err));
            frameBust(stage, distance);
            const camera = stage.camera;
            behavior = attachBehavior(stage, { armPose: armPoseFor(config, herModel), lookAt: () => camera.position });
            attachMouth(stage, behavior, voice);
        } catch (err) {
            console.error("[通话] 模型加载失败", err);
            control({ type: "state", state: "ended", message: "她的模型没能载入" });
            return call.ready(false, String(err));
        }
    }
    speakReplies(behavior);

    call.onQuality((next) => {
        if (next === step) return;
        step = next;
        if (encoder && codec) {
            encoder.configure(encoderConfig(codec));
            needKey = true;
        }
    });
    call.onKeyframe(() => {
        needKey = true;
    });
    call.onViewer(() => {
        if (lastConfig) control(lastConfig);
        control({ type: "state", state: "live" });
        sayBackground();
        needKey = true;
    });
    call.onBackground((id, given) => void useBackground(id, given));
    // the light changes with the hours (and out of doors with the sun): her home's picture follows it
    window.setInterval(() => {
        if (showingRoom) void makeBackdrop();
    }, 5 * 60_000);
    call.onFraming((d) => {
        distance = validDistance(d);
        if (stage) frameBust(stage, distance);
    });

    openEncoder();
    const draw = (): void => {
        if (stage) stage.scene.render();
        paintBackground();
        if (stage) g.drawImage(canvas, 0, 0, size.width, size.height);
        encodeFrame();
    };
    if (stage) stage.engine.runRenderLoop(draw);
    else window.setInterval(draw, 1000 / CALL_QUALITY[step]!.fps);
    control({ type: "state", state: "live" });
    sayBackground();
    call.ready(true);

    if (api.debug) (window as unknown as { __phrolovaCall: unknown }).__phrolovaCall = { stage, behavior, voice, codec: () => codec, step: () => step, out };
}

void boot().catch((err) => {
    console.error("[通话] 启动失败", err);
    call.ready(false, String(err));
});
