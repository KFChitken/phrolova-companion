// The small window beside her for level 3 (src/main/actions/consentWindow.ts): her request with 允许 / 不要 and a
// countdown (no answer is no), then what she is doing with a 停手 button.
import type { CompanionApi, ConsentState } from "../../preload/index";

declare global {
    interface Window {
        companion: CompanionApi;
    }
}

const api = window.companion.consent;
const $ = (id: string): HTMLElement => document.getElementById(id)!;

/** ⌃⌥⎋ for "Control+Alt+Escape" */
function keys(accel: string): string {
    const map: Record<string, string> = { Control: "⌃", Ctrl: "⌃", Alt: "⌥", Option: "⌥", Shift: "⇧", Command: "⌘", Cmd: "⌘", CommandOrControl: "⌘", Escape: "⎋", Esc: "⎋" };
    return accel
        .split("+")
        .map((k) => map[k] ?? k.toUpperCase())
        .join("");
}

let countdown: ReturnType<typeof setInterval> | null = null;

api.onState((s: ConsentState) => {
    if (countdown) clearInterval(countdown);
    countdown = null;
    $("ask").hidden = s.mode !== "ask";
    $("work").hidden = s.mode !== "work";
    if (s.mode === "ask") {
        $("ask-title").textContent = s.own ? "弗洛洛想借你的电脑，做她自己的事" : "弗洛洛想帮你动一下电脑";
        $("ask-task").textContent = s.task;
        $("ask-hotkey").textContent = keys(s.hotkey);
        let left = s.seconds;
        const tick = (): void => {
            $("ask-left").textContent = `${left} 秒后当作不要`;
            left--;
        };
        tick();
        countdown = setInterval(tick, 1000);
    } else {
        $("work-title").textContent = s.own ? "弗洛洛在用你的电脑：" : "弗洛洛在帮你：";
        $("work-task").textContent = s.task;
        $("work-step").textContent = `第 ${s.step} 步（最多 ${s.maxSteps}）· 花了 $${s.usd.toFixed(2)} · ${s.last}`;
        $("work-hotkey").textContent = `或按 ${keys(s.hotkey)}`;
    }
    // the window is made to fit the card
    requestAnimationFrame(() => {
        const card = $(s.mode);
        api.size(card.getBoundingClientRect().height + 12);
    });
});

$("yes").addEventListener("click", () => api.answer(true));
$("no").addEventListener("click", () => api.answer(false));
$("stop").addEventListener("click", () => api.stop());
