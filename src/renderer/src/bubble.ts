// The speech bubble window beside her head: shows what the pet sends and reports its size back,
// so the main process can keep it on the screen.
import type { CompanionApi } from "../../preload/index";

declare global {
    interface Window {
        companion: CompanionApi;
    }
}

const chat = window.companion.chat;
const bubble = document.getElementById("bubble") as HTMLDivElement;
const box = document.getElementById("box") as HTMLDivElement;
const text = document.getElementById("text") as HTMLSpanElement;

chat.onBubble((s) => {
    if (text.textContent !== s.text) text.textContent = s.text;
    bubble.classList.toggle("thinking", s.thinking);
    bubble.classList.toggle("left", s.side === "left");
    bubble.classList.toggle("faded", s.faded);
    bubble.classList.toggle("show", s.show);
});

const report = (): void => chat.bubbleBox({ width: box.offsetWidth, height: box.offsetHeight });
new ResizeObserver(report).observe(box);
report();
