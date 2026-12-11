// The pet's side of talking: the input bar at her feet and what goes in the speech bubble beside her head.
// Replies arrive sentence by sentence; each one is shown on its own, with her expression and action.
// The #bubble element here holds what she is saying; the bubble itself is its own window next to her head
// (so it never covers her face), kept in step with #bubble and with where her mouth is on screen.
// When the voice feature reports playback, the bubble follows the voice instead of its own timer.
import type { Action, BubbleState, ChatEvent, ChatSource, Emotion, HeadAnchor, SendMeta } from "../../shared/chat";

/** What the bubble asks the model on screen to do (null when no model is loaded) */
export interface Actor {
    setEmotion(e: Emotion): void;
    doAction(a: Action): void;
    /** Where her mouth is in the window, for the bubble's tail (null when the model has no head bone) */
    speechAnchor(): HeadAnchor | null;
}

/** Handle for the input bar; the voice feature uses addAccessory / submit for its microphone button */
export interface ChatInputHandle {
    open(): void;
    close(): void;
    isOpen(): boolean;
    /** Put a button (for example a microphone) next to the text box */
    addAccessory(el: HTMLElement): void;
    /** Send text as if it had been typed (for example what speech recognition heard) */
    submit(text: string, source?: ChatSource, meta?: SendMeta): void;
}

export interface ChatUi {
    input: ChatInputHandle;
    /** A local line (poke reactions, the greeting); ignored while she is talking */
    say(text: string, ms?: number): void;
    /**
     * A local line shown as far as she has spoken it out loud; hidden `hideAfterMs` later (null = keep it up).
     * Ignored while she is answering.
     */
    sayPart(text: string, hideAfterMs: number | null): void;
    /** A reply is being written or shown */
    talking(): boolean;
}

interface Queued {
    turnId: number;
    index: number;
    text: string;
    emotion: Emotion;
    action: Action | null;
}

const HIDE_AFTER_MS = 6000;
const THINKING_DELAY_MS = 350;
const VOICE_ACTIVE_MS = 10 * 60_000;

/** How long a sentence stays up when there is no voice */
export function readingTime(text: string): number {
    // an English line (「她说的语言」 English) is read by words: about 0.35 s a word, as 160 ms a character is for Chinese
    const english = !/[\u3040-\u30ff\u3400-\u9fff]/.test(text) && /[A-Za-z]/.test(text);
    const units = english ? (text.match(/[A-Za-z0-9]+(?:'[A-Za-z]+)?/g) ?? []).length * 2.2 : Array.from(text).length;
    return Math.min(7000, Math.max(1500, 900 + 160 * units));
}

export function setupChatUi(els: {
    bubble: HTMLElement;
    form: HTMLFormElement;
    input: HTMLInputElement;
    accessories: HTMLElement;
    hint: HTMLElement;
    actor: () => Actor | null;
    /** Where typed messages come from (the pet, or her home) */
    source?: ChatSource;
    /** Her face when she is not talking (her mood's, or 平静) */
    restingFace?: () => Emotion;
}): ChatUi {
    const api = window.companion.chat;
    const { bubble, form, input, accessories, hint } = els;

    // ---------- bubble ----------

    let queue: Queued[] = [];
    let turnId = -1;
    let turnEnded = true;
    let stepTimer: number | undefined;
    let hideTimer: number | undefined;
    let thinkingTimer: number | undefined;
    let showing: Queued | null = null;
    let lastPlaybackAt = -Infinity;
    const voiceMode = (): boolean => performance.now() - lastPlaybackAt < VOICE_ACTIVE_MS;

    function show(text: string, thinking = false): void {
        window.clearTimeout(hideTimer);
        bubble.textContent = text;
        bubble.classList.toggle("thinking", thinking);
        bubble.classList.add("show");
    }

    function hideLater(ms: number): void {
        window.clearTimeout(hideTimer);
        hideTimer = window.setTimeout(() => {
            bubble.classList.remove("show");
            showing = null;
            els.actor()?.setEmotion(els.restingFace?.() ?? "平静");
        }, ms);
    }

    function display(s: Queued): void {
        window.clearTimeout(thinkingTimer);
        showing = s;
        show(s.text);
        const actor = els.actor();
        actor?.setEmotion(s.emotion);
        if (s.action) actor?.doAction(s.action);
    }

    /** Without voice: show queued sentences one after another */
    function step(): void {
        window.clearTimeout(stepTimer);
        stepTimer = undefined;
        const s = queue.shift();
        if (!s) {
            if (turnEnded && showing) hideLater(HIDE_AFTER_MS);
            return;
        }
        display(s);
        stepTimer = window.setTimeout(step, readingTime(s.text));
    }

    function reset(): void {
        queue = [];
        window.clearTimeout(stepTimer);
        window.clearTimeout(thinkingTimer);
        stepTimer = undefined;
    }

    api.onEvent((e: ChatEvent) => {
        switch (e.type) {
            case "start":
                reset();
                turnId = e.turnId;
                turnEnded = false;
                if (!e.proactive) {
                    thinkingTimer = window.setTimeout(() => {
                        if (turnId === e.turnId && !showing) show("……", true);
                    }, THINKING_DELAY_MS);
                }
                showing = null;
                break;
            case "sentence":
                if (e.turnId !== turnId) break;
                queue.push({ turnId: e.turnId, index: e.index, text: e.display, emotion: e.emotion, action: e.action });
                if (!voiceMode() && stepTimer === undefined) step();
                break;
            case "playback": {
                lastPlaybackAt = performance.now();
                if (e.turnId !== turnId) break;
                if (e.phase === "start") {
                    const i = queue.findIndex((q) => q.index === e.index);
                    if (i >= 0) {
                        const [s] = queue.splice(0, i + 1).slice(-1);
                        display(s!);
                    }
                } else if (e.phase === "end" && turnEnded && queue.length === 0) {
                    hideLater(HIDE_AFTER_MS);
                }
                break;
            }
            case "error":
                if (e.turnId !== turnId) break;
                queue.push({ turnId: e.turnId, index: -1, text: e.fallbackLine, emotion: "平静", action: null });
                if (stepTimer === undefined) step();
                break;
            case "end":
                if (e.turnId !== turnId) break;
                turnEnded = true;
                window.clearTimeout(thinkingTimer);
                if (e.reason === "silent" || (e.reason === "interrupted" && !showing)) {
                    if (bubble.classList.contains("thinking")) bubble.classList.remove("show");
                    break;
                }
                if (e.reason === "interrupted") queue = [];
                if (queue.length === 0 && stepTimer === undefined && showing) hideLater(HIDE_AFTER_MS);
                // In voice mode, a sentence that never got played (the voice failed) is shown by its own timer
                if (voiceMode() && queue.length && stepTimer === undefined) window.setTimeout(() => turnId === e.turnId && step(), 8000);
                break;
        }
    });

    // ---------- the bubble window ----------

    let sentState = "";
    let sentAnchor: HeadAnchor | null = null;

    function sendAnchor(force: boolean): void {
        const a = els.actor()?.speechAnchor() ?? null;
        if (!a) return;
        const moved = !sentAnchor || Math.abs(a.x - sentAnchor.x) + Math.abs(a.y - sentAnchor.y) + Math.abs(a.r - sentAnchor.r) >= 1;
        if (!force && !moved) return;
        sentAnchor = { x: Math.round(a.x), y: Math.round(a.y), r: Math.round(a.r) };
        api.bubbleAnchor(sentAnchor);
    }

    /** Pass on whatever changed #bubble (or the fade-out when she hides), whoever changed it */
    function syncBubble(): void {
        const s: BubbleState = {
            text: bubble.textContent ?? "",
            show: bubble.classList.contains("show"),
            thinking: bubble.classList.contains("thinking"),
            faded: document.body.classList.contains("faded")
        };
        const key = JSON.stringify(s);
        if (key === sentState) return;
        // the position first, so the bubble appears in the right place
        if (s.show) sendAnchor(true);
        sentState = key;
        api.bubbleState(s);
    }
    new MutationObserver(syncBubble).observe(bubble, { attributes: true, attributeFilter: ["class"], childList: true, characterData: true, subtree: true });
    new MutationObserver(syncBubble).observe(document.body, { attributes: true, attributeFilter: ["class"] });
    syncBubble();

    // while it is up, the tail follows her head (idle sway, turning, nodding, being carried)
    const follow = (): void => {
        if (bubble.classList.contains("show")) sendAnchor(false);
        window.requestAnimationFrame(follow);
    };
    window.requestAnimationFrame(follow);

    // ---------- input bar ----------

    function open(): void {
        form.classList.add("show");
        input.focus();
        void api.status().then((s) => {
            hint.style.display = s.hasKey ? "none" : "block";
        });
    }
    function close(): void {
        form.classList.remove("show");
        input.blur();
    }
    function submit(text: string, source: ChatSource = els.source ?? "pet", meta?: SendMeta): void {
        if (!text.trim()) return;
        void api.send(text, source, meta);
    }

    form.addEventListener("submit", (e) => {
        e.preventDefault();
        const text = input.value;
        input.value = "";
        submit(text);
    });
    input.addEventListener("keydown", (e) => {
        // Enter while an input method is composing picks a candidate; it must not send
        if (e.isComposing || e.keyCode === 229) return;
        if (e.key === "Escape") {
            e.preventDefault();
            close();
        } else if (e.key === "Enter") {
            e.preventDefault();
            form.requestSubmit();
        }
    });
    window.addEventListener("blur", () => {
        if (!input.value.trim()) close();
    });
    hint.addEventListener("click", () => api.openWindow("settings"));
    api.onStatus((s) => {
        hint.style.display = s.hasKey ? "none" : "block";
    });
    api.onOpenInput(open);

    let localTimer: number | undefined;
    const talking = (): boolean => !turnEnded || (showing !== null && bubble.classList.contains("show"));

    return {
        input: {
            open,
            close,
            isOpen: () => form.classList.contains("show"),
            addAccessory: (el) => accessories.appendChild(el),
            submit
        },
        say(text: string, ms = 3200): void {
            if (talking()) return;
            show(text);
            window.clearTimeout(localTimer);
            hideLater(ms);
        },
        sayPart(text: string, hideAfterMs: number | null): void {
            if (talking()) return;
            show(text);
            if (hideAfterMs !== null) hideLater(hideAfterMs);
        },
        talking
    };
}
