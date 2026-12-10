import type { CompanionApi } from "../../preload/index";
import type { Emotion } from "../../shared/chat";
import { armPoseFor, chestFor, partChoiceFor } from "../../shared/config";
import type { MoodView } from "../../shared/life";
import { fileKind } from "../../shared/sense";
import { attachBehavior, type Behavior } from "./behavior";
import { setupChatUi } from "./chatUi";
import { attachParts } from "./modelParts";
import { shrinkPicture } from "./picture";
import { attachFit, startFrame } from "./fit";
import { attachIdle, type IdleDirector } from "./idle";
import { attachMotion, type Motion } from "./motion";
import { applySnowbreakStyle } from "./renderStyle";
import { createStage, loadModel, type Stage } from "./stage";
import type { Motion as MotionT } from "./motion";
import { revealedLength, type VoiceStatus } from "../../shared/voice";
import { attachChatVoice } from "./voice/chatVoice";
import { setupEars } from "./voice/ears";
import { attachMouth } from "./voice/mouth";
import { VoicePlayer } from "./voice/player";

declare global {
    interface Window {
        companion: CompanionApi;
    }
}

const api = window.companion;
const canvas = document.getElementById("stage") as HTMLCanvasElement;
const bubble = document.getElementById("bubble") as HTMLDivElement;
const empty = document.getElementById("empty") as HTMLDivElement;

let currentBehavior: Behavior | null = null;
/** What she does on her own (gestures, conducting, dances); null before she has loaded */
let currentIdle: IdleDirector | null = null;
const chatUi = setupChatUi({
    bubble,
    form: document.getElementById("chat-input") as HTMLFormElement,
    input: document.getElementById("chat-text") as HTMLInputElement,
    accessories: document.getElementById("chat-accessories") as HTMLDivElement,
    hint: document.getElementById("chat-hint") as HTMLDivElement,
    actor: () => currentBehavior,
    restingFace: () => restingFace()
});

// ---------- her mood: her face while she rests, and how she takes a poke ----------

let mood: MoodView | null = null;
/** A mood she clearly shows (strength 2 or more), by how it feels; null = she is just herself */
const moodTone = (): MoodView["tone"] | null => (mood && mood.strength >= 2 && mood.tone !== "calm" ? mood.tone : null);
const RESTING: Record<MoodView["tone"], Emotion> = { cold: "不悦", low: "哀伤", warm: "微笑", calm: "平静" };
function restingFace(): Emotion {
    const tone = moodTone();
    return tone ? RESTING[tone] : "平静";
}
function setMood(next: MoodView | null): void {
    const before = restingFace();
    mood = next;
    if (!chatUi.talking() && restingFace() !== before) currentBehavior?.setEmotion(restingFace());
}
void api.life.status().then((s) => setMood(s.mood ?? null), () => undefined);
api.life.onStatus((s) => setMood(s.mood ?? null));

// 点她时随机说一句（本地台词，不调用 Claude；她正在说话时不插嘴）
const POKE_LINES = [
    "……嗯？你在找我吗。",
    "别急，这一乐章还没有结束。",
    "指挥棒可不是用来戳的。",
    "安静一点，听——旋律还在继续。",
    "你今天的节拍，有点乱呢。"
];

// Carried, dropped, hidden and called back
const DRAG_LINES = ["……要带我去哪？", "慢一点，曲谱会掉的。", "这样被提着，可不太优雅。"];
const LAND_LINES = ["嗯，这里也不错。", "落拍了……下次轻一点。", "这个位置，视野还行。"];
const HIDE_LINES = ["这一段先到这里。", "我去后台调一下音。"];
// Poked while she is put out, or down
const COLD_POKE_LINES = ["……干嘛。", "现在没心情。", "戳也没用。", "……别闹。"];
const LOW_POKE_LINES = ["……嗯。", "让我安静一会儿。", "……我在。"];
const SHOW_LINES = ["……又想听下一乐章了吗。", "我在。"];
const GREETING = "……你来了。";
const pick = (lines: string[]): string => lines[Math.floor(Math.random() * lines.length)]!;
/** Fixed lines are synthesised in the background once her voice is ready, so they play without delay */
const FIXED_LINES = [GREETING, ...POKE_LINES, ...COLD_POKE_LINES, ...LOW_POKE_LINES, ...DRAG_LINES, ...LAND_LINES, ...HIDE_LINES, ...SHOW_LINES];

/** A local line in the bubble, text only (skipped while she is answering) */
const say = (text: string): void => chatUi.say(text);

// ---------- 声音：本地台词说出来，气泡跟着一个字一个字出现 ----------

const voice = new VoicePlayer();
let voiceOn = false;

function applyVoiceStatus(status: VoiceStatus): void {
    voiceOn = status.settings.enabled;
    voice.setVolume(status.settings.volume);
    voice.setEndpoint(status.state === "ready" && status.settings.enabled ? (status.endpoint ?? null) : null);
    if (voice.ready) voice.prewarm(FIXED_LINES);
}

/** A local line, out loud when her voice is ready, otherwise as text (skipped while she is answering) */
function speak(text: string): void {
    if (chatUi.talking()) return;
    const ok = voice.speak(text, {
        onProgress: (spokenEnd) => chatUi.sayPart(text.slice(0, revealedLength(text, spokenEnd)), null),
        onEnd: (reason) => {
            if (reason === "done") chatUi.sayPart(text, 1600);
            else if (reason === "error") say(text);
            else if (!voice.speaking) chatUi.sayPart(bubble.textContent ?? "", 800);
        }
    });
    if (!ok) say(text);
}

/** She is already saying something */
const busy = (): boolean => voice.speaking || bubble.classList.contains("show");

// While she is at home, the home window speaks her replies and listens; the pet steps aside
let atHome = false;
api.onHide(({ quiet }) => {
    if (quiet) atHome = true;
});
api.onShow(() => {
    atHome = false;
});

// Her chat replies: spoken sentence by sentence (or timed silently when her voice is off)
attachChatVoice(voice, () => voiceOn, () => !atHome);

// Talking to her out loud: the mic button and the listening shortcut
const ears = setupEars({
    chatUi,
    voice,
    form: document.getElementById("chat-input") as HTMLFormElement,
    input: document.getElementById("chat-text") as HTMLInputElement,
    here: () => !atHome
});

/** The input bar and the empty-state hint take clicks; everywhere else only her own pixels do */
const isUi = (target: EventTarget | null): boolean => target instanceof Element && !!target.closest(".ui");

// ---------- 鼠标：在她身上才可点击，否则穿透到下面的窗口 ----------

const pixel = new Uint8Array(4);
function isOverModel(stage: Stage, clientX: number, clientY: number): boolean {
    const gl = (stage.engine as unknown as { _gl: WebGL2RenderingContext })._gl;
    const sx = stage.engine.getRenderWidth() / window.innerWidth;
    const sy = stage.engine.getRenderHeight() / window.innerHeight;
    const x = Math.floor(clientX * sx);
    const y = Math.floor(stage.engine.getRenderHeight() - clientY * sy);
    gl.readPixels(x, y, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
    return pixel[3]! > 20;
}

function setupPointer(stage: Stage | null, behavior: Behavior | null, motion: Motion | null): void {
    let ignoring = true;
    let dragging = false;
    let rotating = false;
    let downAt: { x: number; y: number } | null = null;
    let moved = false;
    let lastX = 0;
    let lastT = 0;
    let spin = 0;
    // A single click waits a moment so a double-click (open the input bar) doesn't also count as a poke
    let clickTimer: number | undefined;
    // Moves seen with no button down during a drag, and since when
    let upMoves = 0;
    let upSince = 0;

    const setIgnore = (v: boolean): void => {
        if (v === ignoring) return;
        ignoring = v;
        api.setIgnoreMouse(v);
    };

    window.addEventListener("mousemove", (e) => {
        if (rotating && motion) {
            // ⌥-drag: her front follows the mouse (right = face turns right)
            const now = performance.now();
            const d = (e.screenX - lastX) * 0.5;
            motion.rotateBy(d);
            if (now > lastT) spin = spin * 0.6 + (d / ((now - lastT) / 1000)) * 0.4;
            lastX = e.screenX;
            lastT = now;
            return;
        }
        if (dragging) {
            // the button is no longer down but the release never arrived (it can get lost while the window moves).
            // A few moves in a row over a moment, so one odd synthetic event can't drop her mid-drag.
            if (e.buttons === 0) {
                const now = performance.now();
                if (upMoves === 0) upSince = now;
                if (++upMoves >= 3 && now - upSince >= 120) endPress(e.clientX, e.clientY, e.target, "mouse moved with no button down");
                return;
            }
            upMoves = 0;
            if (!moved && downAt && Math.hypot(e.screenX - downAt.x, e.screenY - downAt.y) > 4) {
                moved = true;
                currentIdle?.interrupt();
                motion?.lift();
                if (!busy() && Math.random() < 0.6) speak(pick(DRAG_LINES));
            }
            api.dragMove();
            return;
        }
        setIgnore(!(isUi(e.target) || (stage && isOverModel(stage, e.clientX, e.clientY))));
    });
    window.addEventListener("mouseleave", () => {
        if (!dragging && !rotating) setIgnore(true);
    });
    // The main process reports the cursor ~30 times a second. On macOS the window gets no mouse-move events while
    // it lets the mouse through and another app is in front, so hovering over her is detected from these reports;
    // otherwise the window would stay click-through and a press on her would go to the window behind.
    let lastCursor = "";
    api.onCursor((p) => {
        if (dragging || rotating) return;
        const key = `${p.x},${p.y}`;
        if (key === lastCursor && ignoring) return;
        lastCursor = key;
        if (p.x < 0 || p.y < 0 || p.x >= window.innerWidth || p.y >= window.innerHeight) {
            setIgnore(true);
            return;
        }
        setIgnore(!(isUi(document.elementFromPoint(p.x, p.y)) || (stage && isOverModel(stage, p.x, p.y))));
    });
    window.addEventListener("mousedown", (e) => {
        if (e.button !== 0 || ignoring || isUi(e.target)) return;
        if (e.altKey && motion) {
            rotating = true;
            lastX = e.screenX;
            lastT = performance.now();
            spin = 0;
            return;
        }
        dragging = true;
        moved = false;
        upMoves = 0;
        downAt = { x: e.screenX, y: e.screenY };
        motion?.grab(e.clientX, e.clientY);
        api.dragStart();
    });
    /** The press on her ended: a drag is over (she falls), or it was a click (poke / double-click opens the input) */
    function endPress(clientX: number, clientY: number, target: EventTarget | null, how: string): void {
        if (!dragging) return;
        dragging = false;
        motion?.release();
        api.dragEnd(moved, how);
        if (!moved && behavior) {
            if (clickTimer !== undefined) {
                window.clearTimeout(clickTimer);
                clickTimer = undefined;
                chatUi.input.open();
            } else {
                clickTimer = window.setTimeout(() => {
                    clickTimer = undefined;
                    currentIdle?.interrupt(); // a click stops a gesture or a dance
                    api.chat.notePoke();
                    const tone = moodTone();
                    if (tone === "cold") {
                        // put out: she looks away instead of tilting her head with a smile
                        behavior.doAction("别过脸");
                        speak(pick(COLD_POKE_LINES));
                    } else if (tone === "low") {
                        speak(pick(LOW_POKE_LINES));
                    } else {
                        behavior.poke();
                        speak(pick(POKE_LINES));
                    }
                }, 250);
            }
        }
        setIgnore(!(isUi(target) || (stage && isOverModel(stage, clientX, clientY))));
    }
    // Keep getting the pointer while it is down, even when it runs ahead of the window being carried
    window.addEventListener("pointerdown", (e) => {
        if (e.button !== 0 || ignoring || isUi(e.target) || !(e.target instanceof Element)) return;
        try {
            e.target.setPointerCapture(e.pointerId);
        } catch {
            // not capturable: the other ways of noticing the release still work
        }
    });
    window.addEventListener("mouseup", (e) => {
        if (rotating) {
            rotating = false;
            // a flick keeps her turning for a moment; a slow release just stops
            if (performance.now() - lastT < 80 && Math.abs(spin) > 60) motion?.spin(spin);
            setIgnore(!(stage && isOverModel(stage, e.clientX, e.clientY)));
            return;
        }
        endPress(e.clientX, e.clientY, e.target, "mouseup");
    });
    // Other signs that the press is over, in case the mouseup itself never arrives
    for (const type of ["pointerup", "pointercancel"] as const) {
        window.addEventListener(type, (e) => {
            if (!rotating) endPress(e.clientX, e.clientY, e.target, type);
        });
    }
    window.addEventListener("blur", () => {
        rotating = false;
        endPress(-1, -1, null, "window lost focus");
    });
    // The main process saw the mouse button come up (macOS) while the page heard nothing
    api.onDragCancel(() => {
        if (!dragging) return;
        dragging = false;
        motion?.release();
    });
    // Trackpad: two fingers left/right over her turns her (like turning a figure on a turntable).
    // With natural scrolling, fingers moving right give a negative deltaX: her front follows the fingers.
    window.addEventListener(
        "wheel",
        (e) => {
            if (!motion || ignoring) return;
            const dx = e.deltaX !== 0 ? e.deltaX : e.shiftKey ? e.deltaY : 0;
            if (dx === 0 || Math.abs(dx) < Math.abs(e.deltaY) * 0.5) return;
            e.preventDefault();
            motion.rotateBy(-dx * 0.35);
        },
        { passive: false }
    );
    window.addEventListener("contextmenu", (e) => {
        e.preventDefault();
        api.showMenu();
    });
    // A picture dropped on her: she looks at it and says something. A video file: she watches it by herself. (The
    // window takes the drop only over her body, as it takes clicks; nothing dropped is ever opened in the window.)
    window.addEventListener("dragover", (e) => {
        e.preventDefault();
        if (e.dataTransfer) e.dataTransfer.dropEffect = e.dataTransfer.types.includes("Files") ? "copy" : "none";
    });
    window.addEventListener("drop", (e) => {
        e.preventDefault();
        const file = e.dataTransfer?.files[0];
        if (file) void giveToHer(file);
    });
    empty.addEventListener("click", () => api.pickModel());
}

/** A file dropped on her: a picture is shrunk here first (the Mac reads what the page can't, like HEIC) */
async function giveToHer(file: File): Promise<void> {
    const path = api.sense.pathOf(file);
    const kind = fileKind(file.name || path) ?? (file.type.startsWith("image/") ? "picture" : null);
    if (kind === "picture") {
        const shrunk = await shrinkPicture(file);
        if (shrunk) return void api.sense.give({ data: shrunk.data, name: file.name }, { notify: true });
    }
    if (path || kind === "picture") void api.sense.give({ path, name: file.name }, { notify: true });
}

/** Hide (fade out, then the main process hides the window) and come back */
function setupHideShow(stage: Stage | null): void {
    api.onHide(({ quiet }) => {
        currentIdle?.pause();
        if (!quiet) speak(pick(HIDE_LINES));
        window.setTimeout(() => {
            document.body.classList.add("faded");
            window.setTimeout(() => {
                api.hideReady();
                // nothing to draw while hidden: stop rendering and physics to save battery
                stage?.engine.stopRenderLoop();
            }, 450);
        }, quiet ? 0 : 900);
    });
    api.onShow(() => {
        if (stage) {
            stage.engine.stopRenderLoop();
            stage.engine.runRenderLoop(() => stage.scene.render());
            // the physics clock jumped while hidden: start hair and clothes from her current pose
            stage.model?.initializePhysics();
        }
        document.body.classList.remove("faded");
        window.setTimeout(() => speak(pick(SHOW_LINES)), 300);
    });
}

// ---------- 启动 ----------

async function boot(): Promise<void> {
    const config = await api.getConfig();
    api.voice.onStatus(applyVoiceStatus);
    applyVoiceStatus(await api.voice.getStatus());
    if (!config.currentModel) {
        empty.style.display = "block";
        setupPointer(null, null, null);
        setupHideShow(null);
        return;
    }

    const stage = await createStage(canvas, { physics: config.physics });
    try {
        await loadModel(stage, config.currentModel, config.physics, chestFor(config, config.currentModel), config.bodyContact);
    } catch (err) {
        console.error(err);
        empty.innerHTML = "模型加载失败：<br />" + String(err) + "<br />右键 →「添加模型」换一个文件";
        empty.style.display = "block";
        api.reportParts({ parts: [], kinds: [], switches: [], unseen: [] });
        setupPointer(null, null, null);
        setupHideShow(stage);
        return;
    }
    // Parts hidden from the "隐藏部件" window, applied before the first frame so they never flash
    const parts = attachParts(stage, partChoiceFor(config, config.currentModel));
    api.reportParts(stage.parts);
    // the window is sized to what shows: hiding wings makes it smaller again
    let fit: { remeasure(): void } | null = null;
    api.onParts((choice) => {
        parts.apply(choice);
        fit?.remeasure();
    });
    api.onPartsBlink((target) => parts.blink(target));

    if (config.renderStyle === "snowbreak") {
        try {
            applySnowbreakStyle(stage);
        } catch (err) {
            console.error("尘白禁区游戏风出错，部分材质可能还是 MMD 原版的样子", err);
        }
    }
    // her standing motions, gestures, conducting and dances (the single standing VMD from the menu is one of them)
    let motionRef: MotionT | null = null;
    const moving = (): boolean => !!motionRef && (motionRef.held > 0.01 || motionRef.air > 0.01 || motionRef.squat > 0.01);
    const idle = await attachIdle(stage, {
        armPose: armPoseFor(config, config.currentModel),
        busy: () => moving() || chatUi.talking() || chatUi.input.isOpen() || atHome,
        attention: () => chatUi.talking() || chatUi.input.isOpen() || voice.speaking || moving()
    }).catch((err: unknown) => {
        console.error("待机动作出错，她只会站着", err);
        return null;
    });
    currentIdle = idle;
    // the size the window had for this model last time (wings, crowns, long hair), so she starts at the right size
    await startFrame(stage);
    const motion = attachMotion(stage, config.rotation);
    motionRef = motion;
    // measured standing: not while she acts, nor while her arms come back from it (a measure then would widen the
    // window for good)
    fit = attachFit(stage, motion, () => idle?.posed ?? false);
    const behavior = attachBehavior(stage, {
        armPose: armPoseFor(config, config.currentModel),
        motion,
        lookWeight: idle ? () => idle.lookWeight() : undefined,
        bodyAction: (a) => idle?.bodyAction(a)
    });
    currentBehavior = behavior;
    if (restingFace() !== "平静") behavior.setEmotion(restingFace());
    const mouth = attachMouth(stage, behavior, voice);
    setupPointer(stage, behavior, motion);
    setupHideShow(stage);
    // She greets on her own when talking is set up; otherwise the local line
    const greeted = await api.chat.petReady().catch(() => false);
    if (!greeted) speak(GREETING);

    // Turning, falling and landing (driven by the main process)
    motion.onRotationSettled((degrees) => api.reportRotation(degrees));
    api.onRotateTo((degrees) => motion.rotateTo(degrees));
    api.onAir((on) => motion.setAir(on));
    api.onLand((speed) => {
        motion.land(speed);
        if (speed > 900 && !busy()) speak(pick(LAND_LINES));
    });
    const sendMetrics = (): void => api.reportMetrics(motion.metrics());
    sendMetrics();
    window.addEventListener("resize", () => window.setTimeout(sendMetrics, 50));
    api.onPetFrame(() => window.setTimeout(sendMetrics, 50));

    // Tuning panel: apply slider changes live, and report status once a second
    api.onArmPose((pose) => {
        behavior.setArmPose(pose);
        idle?.setArmPose(pose);
    });
    const report = (): void =>
        api.reportStatus({
            fps: Math.round(stage.engine.getFps()),
            armBones: behavior.armBones,
            hasIdleMotion: stage.hasIdleMotion,
            missing: behavior.missing,
            chest: stage.chest.why,
            physicsFix: stage.physicsFix || undefined
        });
    report();
    window.setInterval(report, 1000);

    // Debug/tests: let automated tests inspect the live scene
    if (api.debug) (window as unknown as { __phrolova: unknown }).__phrolova = { stage, behavior, motion, parts, chatUi, voice, mouth, speak, ears, idle };
}

void boot();
