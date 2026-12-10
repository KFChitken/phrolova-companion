// Talking to her out loud, in the pet and in her home: the mic button in the input bar and the
// listening shortcut. A tap (or the shortcut) starts listening; by default the sentence ends when you
// press again (so pausing to think never sends it early), or, if chosen in the settings, after a pause.
// Holding the button listens until you let go. Starting to talk stops her mid-sentence. What was heard
// is sent like typed text. With 「常开耳朵」 on, calling her name does the same: a hidden window listens
// (src/wake.ts), and this one shows it and sends what you said after her name, if it sounded like you.
import { cleanHeard, type EndBy, type HeardVoice, heardVoice, inSpokenLanguage, userEmotionFrom, type VadOptions } from "../../../shared/listen";
import { DEFAULT_VOICE, type VoiceStatus } from "../../../shared/voice";
import type { CalledEvent } from "../../../shared/wake";
import type { ChatUi } from "../chatUi";
import { prettyHotkey } from "../hotkey";
import { Listener, type ListenOutcome, type ListenPhase } from "./listen";
import type { VoicePlayer } from "./player";

const api = window.companion;

/** A press shorter than this is a tap: the sentence ends like a shortcut press, not on release */
const TAP_MS = 300;

/** With "press again to send", someone may take a while to start: give up only after this */
const PRESS_NO_SPEECH_MS = 15000;

function placeholder(phase: ListenPhase, endBy: EndBy | null, again: string): string | undefined {
    switch (phase) {
        case "opening":
            return "正在打开麦克风……";
        case "waiting":
            return endBy === "press" ? `说吧，我在听……说完${again}` : "说吧，我在听……";
        case "speech":
            if (endBy === "press") return `在听……说完${again}`;
            return endBy === "release" ? "在听……松开就发" : "在听……";
        case "thinking":
            return "正在听写……";
        default:
            return undefined;
    }
}

const MIC_ICON =
    '<svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true"><path fill="currentColor" d="M12 14a3 3 0 0 0 3-3V5a3 3 0 0 0-6 0v6a3 3 0 0 0 3 3zm5-3a5 5 0 0 1-10 0H5a7 7 0 0 0 6 6.92V21h2v-3.08A7 7 0 0 0 19 11h-2z"/></svg>';

const STYLE = `
#chat-input .accessories > .mic { background: var(--glass); color: var(--ink); border: 1px solid var(--glass-line); display: grid; place-items: center; position: relative; }
#chat-input .accessories > .mic:disabled { opacity: 0.4; cursor: default; }
#chat-input .accessories > .mic.on { background: linear-gradient(135deg, var(--accent), var(--accent-2)); color: #fff; border-color: transparent; }
#chat-input .accessories > .mic.on::after { content: ""; position: absolute; inset: -4px; border-radius: 50%;
  border: 2px solid var(--accent); opacity: calc(0.25 + var(--level, 0) * 0.75); transform: scale(calc(1 + var(--level, 0) * 0.25)); pointer-events: none; }
#chat-input .accessories > .mic.thinking { animation: mic-think 0.9s ease-in-out infinite alternate; }
@keyframes mic-think { from { opacity: 1; } to { opacity: 0.45; } }
#chat-input.listening input::placeholder { color: var(--accent); }
`;

export interface Ears {
    listener: Listener;
    /** Start listening as the shortcut does (tests) */
    listen(): void;
    readonly ready: boolean;
}

export interface EarsOptions {
    chatUi: ChatUi;
    voice: VoicePlayer;
    form: HTMLFormElement;
    input: HTMLInputElement;
    /** False while she is not in this window (the pet while she is at home, the home while paused) */
    here: () => boolean;
}

function readyText(status: VoiceStatus | null): string | null {
    if (!status || status.state === "off") return "先在右键菜单「声音」里打开她的声音，她才听得到你";
    if (status.state !== "ready") return "语音服务还在准备……";
    switch (status.stt) {
        case "ready":
            return null;
        case "downloading":
            return "正在下载语音识别模型（约 160 MB）……";
        case "loading":
            return "语音识别正在加载……";
        case "error":
            return "语音识别出错了，可以在「声音」菜单里打开语音日志看看";
        default:
            return "语音识别还没准备好";
    }
}

export function setupEars(o: EarsOptions): Ears {
    if (!document.getElementById("ears-style")) {
        const style = document.createElement("style");
        style.id = "ears-style";
        style.textContent = STYLE;
        document.head.appendChild(style);
    }
    let status: VoiceStatus | null = null;
    const defaultPlaceholder = o.input.placeholder;
    let noteTimer: number | undefined;

    const button = document.createElement("button");
    button.type = "button";
    button.className = "mic";
    button.innerHTML = MIC_ICON;
    o.chatUi.input.addAccessory(button);

    const isMac = navigator.platform.toLowerCase().includes("mac");
    const settings = () => status?.settings ?? DEFAULT_VOICE;
    const hotkeyText = () => (settings().listenHotkey ? prettyHotkey(settings().listenHotkey, isMac) : "");

    /** How a tap or the shortcut ends a sentence, and the listening limits that go with it */
    function mode(): { tap: EndBy; vad: Partial<VadOptions> } {
        const s = settings();
        return s.listenEnd === "pause"
            ? { tap: "pause", vad: { endSilenceMs: Math.round(s.listenPause * 1000) } }
            : { tap: "press", vad: { noSpeechMs: PRESS_NO_SPEECH_MS } };
    }

    function showPhase(phase: ListenPhase): void {
        button.classList.toggle("on", phase === "waiting" || phase === "speech" || phase === "opening");
        button.classList.toggle("thinking", phase === "thinking");
        o.form.classList.toggle("listening", phase !== "idle");
        if (phase !== "idle") {
            window.clearTimeout(noteTimer);
            const again = hotkeyText() ? `再按一次 ${hotkeyText()}（或点麦克风）` : "再点一下麦克风";
            o.input.placeholder = placeholder(phase, listener.endBy, again) ?? defaultPlaceholder;
        } else if (!noteTimer) {
            o.input.placeholder = defaultPlaceholder;
        }
    }

    const listener = new Listener({
        endpoint: () => (status?.state === "ready" && status.stt === "ready" ? (status.endpoint ?? null) : null),
        micAccess: () => api.voice.micAccess(),
        onPhase: (phase) => showPhase(phase),
        onLevel: (level) => button.style.setProperty("--level", level.toFixed(2))
    });
    // while you talk to her here, her name isn't listened for (it would be heard in your own sentence)
    listener.watch((phase) => api.voice.listening(phase !== "idle"));

    function refresh(): void {
        const why = readyText(status);
        const hotkey = hotkeyText() ? `（快捷键 ${hotkeyText()}）` : "";
        button.disabled = !!why && !listener.active;
        button.title =
            why ??
            (mode().tap === "press"
                ? `点一下开始说话，说完再点一下发出去；也可以按住说，松开就发${hotkey}`
                : `点一下说话，说完停一下就发出去；也可以按住说，松开就发${hotkey}`);
    }

    /** A short note in the input bar where the placeholder goes */
    function note(text: string, ms = 2600): void {
        window.clearTimeout(noteTimer);
        o.input.placeholder = text;
        noteTimer = window.setTimeout(() => {
            noteTimer = undefined;
            if (!listener.active) o.input.placeholder = defaultPlaceholder;
        }, ms);
    }

    function hush(): void {
        // you started talking: she stops, and an answer she was giving ends there
        if (o.voice.speaking) o.voice.stop("interrupted");
        if (o.chatUi.talking()) api.chat.interrupt("user_speaking");
    }

    function handle(outcome: ListenOutcome): void {
        switch (outcome.kind) {
            case "heard": {
                const text = cleanHeard(outcome.heard.text);
                if (!text || !inSpokenLanguage(outcome.heard.lang)) return note("没听清，再说一次？");
                return send(text, outcome.heard.emotion, heardVoice(outcome.heard));
            }
            case "nothing":
                return note("没听清，再说一次？");
            case "no-mic":
                if (outcome.denied) {
                    note("麦克风没有权限：在系统设置 › 隐私与安全性 › 麦克风里打开", 6000);
                    api.voice.openMicSettings();
                } else {
                    note("没有找到麦克风", 4000);
                }
                return;
            case "error":
                console.warn("[听] 出错了：", outcome.message);
                return note("刚才没听到……再试一次？");
            case "cancelled":
            case "audio":
                return;
        }
    }

    function send(text: string, emotion: string | null, voice: HeardVoice): void {
        o.input.value = "";
        const userEmotion = userEmotionFrom(emotion);
        o.chatUi.input.submit(text, "voice", { ...(userEmotion ? { userEmotion } : {}), voice });
    }

    /** 「常开耳朵」: she heard her name (in the hidden window), then what you said after it */
    let called = false;
    function onCalled(e: CalledEvent): void {
        if (!o.here() || listener.active) return;
        if (e.kind === "hearing" || e.kind === "thinking") {
            called = true;
            window.clearTimeout(noteTimer);
            noteTimer = undefined;
            if (!o.chatUi.input.isOpen()) o.chatUi.input.open();
            o.form.classList.add("listening");
            button.classList.toggle("on", e.kind === "hearing");
            button.classList.toggle("thinking", e.kind === "thinking");
            o.input.placeholder = e.kind === "hearing" ? "我在。说吧……" : "正在听写……";
            return;
        }
        const was = called;
        called = false;
        showPhase("idle");
        switch (e.kind) {
            case "heard": {
                const text = cleanHeard(e.text);
                if (!text || !inSpokenLanguage(e.lang)) return note("没听清，再叫她一次？");
                hush();
                return send(text, e.emotion, e.voice);
            }
            case "not-you":
                return note("听着不像你的声音，她没理");
            case "unsure":
                return note("没听出是不是你……再叫她一次，多说几个字？", 4000);
            case "nothing":
                return was ? note("嗯？没听到后面的话", 2000) : undefined;
            case "error":
                return note("刚才没听到……再叫她一次？");
        }
    }

    function start(endBy: EndBy): void {
        const why = readyText(status);
        if (why) {
            o.chatUi.input.open();
            return note(why, 4000);
        }
        hush();
        if (!o.chatUi.input.isOpen()) o.chatUi.input.open();
        void listener.listen(endBy, mode().vad).then(handle);
    }

    // the button: a tap starts it like the shortcut; or hold it and let go
    let pressedAt = 0;
    let holding = false;
    button.addEventListener("pointerdown", (e) => {
        if (button.disabled || e.button !== 0) return;
        e.preventDefault();
        if (listener.active) {
            // pressed again while listening: that is the end of the sentence
            if (listener.phase === "waiting" || listener.phase === "speech") listener.finish();
            else listener.cancel();
            return;
        }
        pressedAt = performance.now();
        holding = true;
        button.setPointerCapture(e.pointerId);
        start("release");
    });
    const release = (): void => {
        if (!holding) return;
        holding = false;
        if (performance.now() - pressedAt < TAP_MS) {
            listener.endOn(mode().tap);
            if (listener.active) showPhase(listener.phase);
        } else {
            listener.finish();
        }
    };
    button.addEventListener("pointerup", release);
    button.addEventListener("pointercancel", release);

    // the shortcut: start, or (pressed again) end the sentence now
    api.voice.onListen(() => {
        if (!o.here()) return;
        if (listener.active) {
            if (listener.phase === "waiting" || listener.phase === "speech") listener.finish();
            return;
        }
        start(mode().tap);
    });

    api.voice.onCalled(onCalled);

    o.input.addEventListener("keydown", (e) => {
        // typing instead: stop listening
        if (listener.active && e.key !== "Enter") listener.cancel();
    });

    api.voice.onStatus((s) => {
        status = s;
        refresh();
    });
    void api.voice.getStatus().then((s) => {
        status = s;
        refresh();
    });
    refresh();

    return {
        listener,
        listen: () => start(mode().tap),
        get ready() {
            return !readyText(status);
        }
    };
}
