import type { CompanionApi } from "../../preload/index";
import type { Emotion } from "../../shared/chat";
import { armPoseFor, chestFor, partChoiceFor } from "../../shared/config";
import { DOOR_ENTER_MS } from "../../shared/doors";
import { restingFace as restingFaceOf } from "../../shared/emotionFaces";
import type { MoodView } from "../../shared/life";
import type { Happening } from "../../shared/presets";
import { fileKind } from "../../shared/sense";
import { attachBehavior, type Behavior } from "./behavior";
import { setupChatUi } from "./chatUi";
import { attachParts } from "./modelParts";
import { shrinkPicture } from "./picture";
import { attachFit, measureModel, startFrame } from "./fit";
import { attachIdle, type IdleDirector } from "./idle";
import { attachMotion, type Motion } from "./motion";
import { applySnowbreakStyle } from "./renderStyle";
import { createStage, loadModel, type Stage } from "./stage";
import type { Motion as MotionT } from "./motion";
import { revealedLength, type VoiceStatus } from "../../shared/voice";
import { attachChatVoice } from "./voice/chatVoice";
import { setupEars } from "./voice/ears";
import { attachMouth } from "./voice/mouth";
import { reportSpeaking, VoicePlayer } from "./voice/player";
import { attachPresets } from "./voice/presets";
import { attachSinging } from "./voice/sing";
import { TouchBody, zoneAt } from "./touch";
import { attachWalk, type Walker } from "./walk";
import { attachApproach, type Approacher } from "./approach";
import { attachLedge, type Ledge } from "./ledge";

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
/** Walking on the desktop (set off by the main process); null before she has loaded */
let walker: Walker | null = null;
/** Walking up to you (renderer/approach.ts) */
let approacher: Approacher | null = null;
/** Sitting on the top edge of another app's window (renderer/ledge.ts) */
let ledge: Ledge | null = null;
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
/** Her face while resting: a mood she clearly shows (strength 2 or more) shows in it (shared/emotionFaces.ts) */
const restingFace = (): Emotion => restingFaceOf(mood);
function setMood(next: MoodView | null): void {
    const before = restingFace();
    mood = next;
    if (!chatUi.talking() && restingFace() !== before) currentBehavior?.setEmotion(restingFace());
}
void api.life.status().then((s) => setMood(s.mood ?? null), () => undefined);
api.life.onStatus((s) => setMood(s.mood ?? null));

/** A local line in the bubble, text only (skipped while she is answering) */
const say = (text: string): void => chatUi.say(text);

// ---------- 声音：本地台词说出来，气泡跟着一个字一个字出现 ----------

const voice = new VoicePlayer();
reportSpeaking(voice, (on) => api.voice.speaking(on));
let voiceOn = false;

function applyVoiceStatus(status: VoiceStatus): void {
    voiceOn = status.settings.enabled;
    voice.setVolume(status.settings.volume);
    voice.setEndpoint(status.state === "ready" && status.settings.enabled ? (status.endpoint ?? null) : null);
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

// ---------- 预设台词：点她、拎她、藏起叫回……她的反应由主进程按心情和关系挑，录好的声音直接播 ----------

/** Her shapes for telling where a click landed (built when her model loads) */
let touchBody: TouchBody | null = null;
let petMotion: MotionT | null = null;
/** Her back is turned (poked too often, touched where she said not to): her turn is not saved meanwhile */
let turnedAway = false;

function turnAway(ms: number): void {
    const m = petMotion;
    if (!m || turnedAway) return;
    // sitting on a window's edge she does not get up to turn her back: she turns her face away
    if (ledge?.active) return void currentBehavior?.doAction("别过脸");
    turnedAway = true;
    const before = (-m.yaw * 180) / Math.PI;
    // a step or two away from the mouse first (when she may walk about), then her back to you; back again after.
    // Her skirt swings out as she turns: room for it
    void api.walk
        .stepAway()
        .catch(() => false)
        .then((stepped) => {
            walker?.roomFor(3000);
            m.rotateTo(before + 160);
            window.setTimeout(() => {
                walker?.roomFor(3000);
                m.rotateTo(before);
                window.setTimeout(() => {
                    turnedAway = false;
                    if (stepped) api.walk.stepBack();
                }, 1500);
            }, ms);
        });
}

const presetVoice = attachPresets({
    api,
    voice,
    place: "pet",
    say,
    sayPart: (text, hold) => chatUi.sayPart(text, hold),
    talking: () => chatUi.talking(),
    face: (e) => currentBehavior?.setEmotion(e),
    rest: () => currentBehavior?.setEmotion(restingFace()),
    action: (a) => currentBehavior?.doAction(a),
    tilt: () => currentBehavior?.poke(),
    turnAway
});
const react = (what: Happening): void => {
    // touched or carried: she has been noticed (she doesn't come looking for you for a while)
    if (what.kind === "poke" || what.kind === "press" || what.kind === "stare" || (what.kind === "drag" && what.zone !== "window_gone")) api.walk.attended();
    void presetVoice.react(what);
};
// lines the app chose itself (you are back, bedtime when she can't speak live, a word to herself…)
api.presets.onPlay(({ what, reaction }) => void presetVoice.play(what, reaction));
// 〔唱歌〕: one of her songs, after she has said her piece (on the desktop only for now)
attachSinging({ api, voice, say, busy: () => voice.speaking || chatUi.talking(), here: () => !atHome });

// While she is at home, the home window speaks her replies and listens; the pet steps aside
let atHome = false;
api.onHide(({ quiet, away }) => {
    // walked off the screen by herself: not at home, she just isn't here
    if (quiet && !away) atHome = true;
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
    /**
     * The mouse is on her. Sitting on a window's edge, her legs hang over that window's title bar: there the mouse
     * goes through her to the window (its buttons, dragging it), and only what is above the edge is hers
     */
    const onHer = (x: number, y: number): boolean => {
        if (!stage || !isOverModel(stage, x, y)) return false;
        const line = ledge?.clickLine() ?? null;
        return line === null || y <= line + 2;
    };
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
    // Held down on her without moving: 「按住你不放」 (then the release is not a poke)
    let holdTimer: number | undefined;
    let held = false;
    // Carried and shaken left and right: the times the direction turned, and whether she said so this time
    let lastDx = 0;
    let turns: number[] = [];
    let shook = false;
    // The cursor resting on her face or head for a while (moving a little: you are there, looking at her)
    let hover: { since: number; moves: number; x: number; y: number } | null = null;
    let lastStare = -Infinity;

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
                window.clearTimeout(holdTimer);
                currentIdle?.interrupt();
                // on her wand you carry her on it: she stays sitting, nothing of her swings from your hand
                if (!ledge?.onWand) {
                    motion?.lift();
                    // carried off the edge she sat on: her legs let go
                    ledge?.lifted();
                    react({ kind: "drag", zone: "lift" });
                }
            }
            if (moved && !shook) {
                // three quick changes of direction within a second and a bit: she is being shaken
                const dx = e.movementX;
                if (Math.abs(dx) >= 6) {
                    if (lastDx && Math.sign(dx) !== Math.sign(lastDx)) {
                        const now = performance.now();
                        turns = [...turns.filter((t) => now - t < 1200), now];
                        if (turns.length >= 3) {
                            shook = true;
                            react({ kind: "drag", zone: "shake" });
                        }
                    }
                    lastDx = dx;
                }
            }
            api.dragMove();
            return;
        }
        setIgnore(!(isUi(e.target) || onHer(e.clientX, e.clientY)));
        noteHover(e.clientX, e.clientY);
    });
    /** The cursor is at x, y over the window (or off her): counts toward 「盯着你看」 */
    function noteHover(x: number, y: number): void {
        if (!stage || ignoring || dragging || rotating) {
            hover = null;
            return;
        }
        const zone = zoneAt(stage, touchBody, x, y);
        if (zone !== "head" && zone !== "face") {
            hover = null;
            return;
        }
        const now = performance.now();
        if (!hover) hover = { since: now, moves: 0, x, y };
        else if (x !== hover.x || y !== hover.y) {
            hover.moves++;
            hover.x = x;
            hover.y = y;
        }
        if (now - hover.since > 6000 && hover.moves >= 3 && now - lastStare > 180_000) {
            lastStare = now;
            hover = null;
            react({ kind: "stare" });
        }
    }
    window.addEventListener("mouseleave", () => {
        if (!dragging && !rotating) setIgnore(true);
    });
    // The main process reports the cursor ~30 times a second. On macOS the window gets no mouse-move events while
    // it lets the mouse through and another app is in front, so hovering over her is detected from these reports;
    // otherwise the window would stay click-through and a press on her would go to the window behind.
    let lastCursor = "";
    let lastLook = 0;
    api.onCursor((p) => {
        if (dragging || rotating) return;
        const key = `${p.x},${p.y}`;
        // a cursor that stays put: she still sways, tilts her head when poked and turns under it, so look again
        // now and then (or clicking the same spot again could go through to the window behind)
        const now = performance.now();
        if (key === lastCursor && ignoring && now - lastLook < 250) return;
        lastCursor = key;
        lastLook = now;
        if (p.x < 0 || p.y < 0 || p.x >= window.innerWidth || p.y >= window.innerHeight) {
            setIgnore(true);
            hover = null;
            walker?.noteCursor(p, false);
            approacher?.noteCursor(p);
            return;
        }
        setIgnore(!(isUi(document.elementFromPoint(p.x, p.y)) || onHer(p.x, p.y)));
        noteHover(p.x, p.y);
        // (her legs let the mouse through, but the mouse busy there is busy behind her all the same)
        walker?.noteCursor(p, !ignoring || (ledge?.overLegs(p) ?? false));
        approacher?.noteCursor(p);
    });
    window.addEventListener("mousedown", (e) => {
        if (e.button !== 0 || ignoring || isUi(e.target)) return;
        // walked up to you: she isn't carried off from there; a click is a poke (twice: the input bar)
        if (approacher?.active) {
            const zone = stage ? zoneAt(stage, touchBody, e.clientX, e.clientY) : "any";
            if (clickTimer !== undefined) {
                window.clearTimeout(clickTimer);
                clickTimer = undefined;
                chatUi.input.open();
            } else {
                clickTimer = window.setTimeout(() => {
                    clickTimer = undefined;
                    approacher?.poked();
                    react({ kind: "poke", zone });
                }, 250);
            }
            return;
        }
        // (sitting on a window's edge she is not turned by hand: her turn is the way she sits. On her wand she is, with it)
        if (e.altKey && motion && (!ledge?.active || ledge.turnable)) {
            rotating = true;
            lastX = e.screenX;
            lastT = performance.now();
            spin = 0;
            return;
        }
        dragging = true;
        moved = false;
        upMoves = 0;
        held = false;
        shook = false;
        turns = [];
        lastDx = 0;
        hover = null;
        downAt = { x: e.screenX, y: e.screenY };
        motion?.grab(e.clientX, e.clientY);
        api.dragStart();
        window.clearTimeout(holdTimer);
        holdTimer = window.setTimeout(() => {
            if (!dragging || moved || !behavior) return;
            held = true;
            currentIdle?.interrupt();
            react({ kind: "press" });
        }, 1200);
    });
    /** The press on her ended: a drag is over (she falls), or it was a click (poke / double-click opens the input) */
    function endPress(clientX: number, clientY: number, target: EventTarget | null, how: string): void {
        if (!dragging) return;
        dragging = false;
        window.clearTimeout(holdTimer);
        motion?.release();
        api.dragEnd(moved, how);
        if (!moved && behavior && !held) {
            // where on her, as she stands at the moment of the click
            const zone = stage && clientX >= 0 ? zoneAt(stage, touchBody, clientX, clientY) : "any";
            if (clickTimer !== undefined) {
                window.clearTimeout(clickTimer);
                clickTimer = undefined;
                walker?.halt();
                chatUi.input.open();
            } else {
                clickTimer = window.setTimeout(() => {
                    clickTimer = undefined;
                    currentIdle?.interrupt(); // a click stops a gesture or a dance
                    react({ kind: "poke", zone });
                }, 250);
            }
        }
        setIgnore(!(isUi(target) || onHer(clientX, clientY)));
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
            if (performance.now() - lastT < 80 && Math.abs(spin) > 60) {
                motion?.spin(spin);
                // spun hard: 「把你转晕」
                if (Math.abs(spin) > 900) react({ kind: "drag", zone: "spin" });
            }
            setIgnore(!onHer(e.clientX, e.clientY));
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
            if (!motion || ignoring || (ledge?.active && !ledge.turnable)) return;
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
    /**
     * Out of sight, she lets go of the window's edge she sat on: she is back on her feet when she is shown again (and
     * sits down again by herself). One more frame is drawn so that her hair and clothes start from standing, not from
     * the sitting pose her bones would still hold. On her wand she stays on it (it goes wherever she goes), unless she
     * goes into her home (`keepWand` false).
     */
    const offTheEdge = (keepWand: boolean): void => {
        if (!ledge || (ledge.phase === "off" && ledge.below() === 0)) return;
        if (keepWand && ledge.onWand) return;
        ledge.reset();
        stage?.scene.render();
    };
    api.onHide(({ quiet, door }) => {
        currentIdle?.pause();
        if (door) {
            // carried to one of her doors and let go: she gets smaller and smaller into it (her line comes in the room)
            document.body.style.transformOrigin = `${Math.round(door.x)}px ${Math.round(door.y)}px`;
            document.body.classList.add("going-in");
            window.setTimeout(() => {
                offTheEdge(false);
                api.hideReady();
                stage?.engine.stopRenderLoop();
            }, DOOR_ENTER_MS);
            return;
        }
        if (!quiet) react({ kind: "hide" });
        window.setTimeout(() => {
            document.body.classList.add("faded");
            window.setTimeout(() => {
                offTheEdge(true);
                api.hideReady();
                // nothing to draw while hidden: stop rendering and physics to save battery
                stage?.engine.stopRenderLoop();
            }, 450);
        }, quiet ? 0 : 900);
    });
    api.onShow(({ awayMs, fromHome }) => {
        if (stage) {
            stage.engine.stopRenderLoop();
            stage.engine.runRenderLoop(() => stage.scene.render());
            // the physics clock jumped while hidden: start hair and clothes from her current pose
            stage.model?.initializePhysics();
        }
        if (document.body.classList.contains("going-in")) {
            // back from her home: full size at once (it was faded out), then she fades in as always
            document.body.classList.add("faded", "no-anim");
            document.body.classList.remove("going-in");
            void document.body.offsetWidth;
            document.body.classList.remove("no-anim");
            document.body.style.transformOrigin = "";
        }
        document.body.classList.remove("faded");
        // out of her home with you: she has just seen you off there (or follows you to this desktop), so not 「终于想起我了」
        if (!fromHome) window.setTimeout(() => react({ kind: "show", awayMs }), 300);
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
        busy: () => moving() || chatUi.talking() || chatUi.input.isOpen() || atHome || (approacher?.active ?? false) || (ledge?.moving ?? false),
        attention: () => chatUi.talking() || chatUi.input.isOpen() || voice.speaking || moving()
    }).catch((err: unknown) => {
        console.error("待机动作出错，她只会站着", err);
        return null;
    });
    currentIdle = idle;
    // her chin on her hand (托腮) keeps her arms off her own skin: keeping her arms out of her body gives way to it
    // (and to the way she sits on a window's edge: her hands rest on her own legs there)
    stage.armsPosed = () => Math.max(idle?.armsPosed() ?? 0, ledge?.armsPosed() ?? 0);
    // the size the window had for this model last time (wings, crowns, long hair), so she starts at the right size
    await startFrame(stage);
    const motion = attachMotion(stage, config.rotation);
    motionRef = motion;
    // where her feet are in the window, for the main process; picked up from sitting on a window's edge, her legs
    // hang straight under where she sat: her feet are that much lower until her window is fitted again
    const sendMetrics = (): void => {
        const m = motion.metrics();
        const below = ledge?.below() ?? 0;
        api.reportMetrics(below > 0 && stage.view ? { ...m, footRatio: Math.min(1, m.footRatio + below / stage.view.height) } : m);
    };
    // measured standing: not while she acts, nor while her arms come back from it (a measure then would widen the
    // window for good), nor while she sits on a window's edge
    fit = attachFit(stage, motion, () => (idle?.posed ?? false) || (ledge !== null && (ledge.phase !== "off" || ledge.below() > 0)));
    const behavior = attachBehavior(stage, {
        armPose: armPoseFor(config, config.currentModel),
        motion,
        // walking up to you she looks at you, not at the mouse
        lookWeight: () => (approacher?.active ? 0 : (idle?.lookWeight() ?? 1)),
        // 〔走过来〕〔走开〕 in a reply walk her on the desktop; the rest are motions of her whole body
        bodyAction: (a) => (a === "走过来" || a === "走开" ? api.walk.ask(a) : idle?.bodyAction(a)),
        // her chin on her hand (托腮): her head rests there, only her eyes follow you
        headHeld: () => idle?.headHeld() ?? 0,
        // (sitting on a window's edge goes under walking up to you: she leans toward you and waves from where she sits)
        poseLayer: (ctx) => {
            walker?.poseLayer(ctx);
            ledge?.poseLayer(ctx);
            approacher?.poseLayer(ctx);
        },
        // walking up to you, the visit's face; startled on a window that was flung; walking in a happy mood, she smiles
        faceLayer: () => approacher?.face() ?? ledge?.face() ?? walker?.face() ?? null
    });
    currentBehavior = behavior;
    let armNow = armPoseFor(config, config.currentModel);
    walker = attachWalk(stage, {
        motion,
        idle,
        armPose: () => armNow,
        // (sitting on a window's edge she does not walk: the main process has her on her feet first)
        held: () => moving() || (ledge !== null && ledge.phase !== "off"),
        busy: () => chatUi.talking() || chatUi.input.isOpen() || atHome || turnedAway || (idle?.acting ?? false) || (approacher?.active ?? false),
        // typing to her stops a walk; the bar opened by her name (listening for what you say) doesn't
        inputOpen: () => chatUi.input.isOpen() && !document.getElementById("chat-input")?.classList.contains("listening"),
        reach: () => measureModel(stage)?.radius ?? null
    });
    approacher = attachApproach(stage, {
        motion,
        idle,
        armPose: () => armNow,
        inputOpen: () => chatUi.input.isOpen(),
        typing: () => {
            if (!chatUi.input.isOpen()) return false;
            const text = document.getElementById("chat-text") as HTMLInputElement | null;
            return !!text?.value.trim() || !!document.getElementById("chat-input")?.classList.contains("listening");
        },
        talking: () => chatUi.talking(),
        seated: () => ledge?.active ?? false
    });
    ledge = attachLedge(stage, {
        motion,
        idle,
        refuse: () =>
            atHome
                ? "她在家里"
                : chatUi.input.isOpen()
                  ? "输入栏开着"
                  : turnedAway
                    ? "正背过身去"
                    : walker?.turning
                      ? "在走动"
                      : approacher?.turning
                        ? "在走近你"
                        : idle?.posed
                          ? "在做动作"
                          : null,
        lookWeight: () => idle?.lookWeight() ?? 1,
        visiting: () => approacher?.active ?? false,
        metricsChanged: sendMetrics
    });
    // she came over to find you: a tilt of her head and a little 「……」 (nothing said aloud, nothing spent)
    api.walk.onPeek(() => {
        behavior.doAction("歪头");
        if (!chatUi.talking() && !chatUi.input.isOpen()) say("……");
    });
    if (restingFace() !== "平静") behavior.setEmotion(restingFace());
    const mouth = attachMouth(stage, behavior, voice);
    setupPointer(stage, behavior, motion);
    setupHideShow(stage);
    touchBody = TouchBody.of(stage.model);
    petMotion = motion;
    // She greets on her own when talking is set up; otherwise a pre-made line (about her new clothes, if you just
    // dressed her in another outfit)
    const wore = await api.outfitChanged().catch(() => false);
    const greeted = await api.chat.petReady().catch(() => false);
    if (!greeted) react(wore ? { kind: "outfit" } : { kind: "greet" });

    // Turning, falling and landing (driven by the main process). Turned away from you, or turned for a walk, her turn
    // isn't saved. Turned round on her wand, that turn is her wand's: kept for when she sits on it again
    motion.onRotationSettled((degrees) => {
        if (ledge?.turnable) {
            if (!turnedAway && !approacher?.turning) api.wand.turned(degrees);
            return;
        }
        if (!turnedAway && !walker?.turning && !approacher?.turning && !ledge?.turning) api.reportRotation(degrees);
    });
    // 转身 from the menu; sitting on a window's edge her turn is the way she sits, and the one you picked is for when
    // she stands again. On her wand she turns round now, and it with her
    api.onRotateTo((degrees) => {
        if (ledge?.turnable) motion.rotateTo(degrees);
        else if (ledge?.turnLater(degrees)) api.reportRotation(degrees);
        else motion.rotateTo(degrees);
    });
    api.onAir((on) => motion.setAir(on));
    api.onLand((speed, where) => {
        motion.land(speed);
        // the window she stood on went away under her; or you put her down somewhere (on a window, or hard). Put back
        // on the edge she sat on, what she says is about that, once she sits (the main process asks: main/ledge.ts)
        // (her own platform, put on it or gone from under her: what she says is not about a window)
        const own = where.own ? { own: true } : {};
        if (where.cause === "gone") react({ kind: "drag", zone: "window_gone", ...own });
        else if (where.cause === "drop" && !where.seated && (where.on === "window" || speed > 600)) react({ kind: "drag", zone: where.on === "window" ? "on_window" : "drop", ...own });
    });
    sendMetrics();
    window.addEventListener("resize", () => window.setTimeout(sendMetrics, 50));
    api.onPetFrame(() => window.setTimeout(sendMetrics, 50));

    // Tuning panel: apply slider changes live, and report status once a second
    api.onArmPose((pose) => {
        armNow = pose;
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
    if (api.debug) (window as unknown as { __phrolova: unknown }).__phrolova = { stage, behavior, motion, parts, chatUi, voice, mouth, speak, ears, idle, presetVoice, walker, approacher, ledge, zoneAt: (x: number, y: number) => zoneAt(stage, touchBody, x, y), onHer: (x: number, y: number) => isOverModel(stage, x, y), turnedAway: () => turnedAway, turnAway, measure: () => measureModel(stage) };
}

void boot();
