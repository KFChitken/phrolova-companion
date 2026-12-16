// Her own platform (platform.html): draws it as the main process says (src/main/platform.ts), and tells it when you
// drag it or right-click it. Where the pointer is the main process reads itself, as for dragging her.
import type { CompanionApi } from "../../preload/index";
import { SHADOW_PX } from "../../shared/platform";

declare global {
    interface Window {
        companion: CompanionApi;
    }
}

const api = window.companion.platform;
const stand = document.getElementById("stand") as HTMLDivElement;
const top = stand.querySelector(".top") as HTMLDivElement;
const front = stand.querySelector(".front") as HTMLDivElement;
const shadow = stand.querySelector(".shadow") as HTMLDivElement;

api.onView((v) => {
    const { top: t, front: f } = v.size;
    top.style.height = `${t}px`;
    front.style.top = `${t}px`;
    front.style.height = `${f}px`;
    shadow.style.top = `${t + f}px`;
    shadow.style.height = `${SHADOW_PX}px`;
    stand.dataset["look"] = v.look;
    stand.classList.toggle("shown", v.shown);
});

// ---- dragging it: pressed and moved, it goes with the pointer ----
let held = false;
const end = (): void => {
    if (!held) return;
    held = false;
    stand.classList.remove("held");
    api.drag("end");
};
stand.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    // (a press whose release never reached this page: a new hold)
    held = true;
    stand.classList.add("held");
    stand.setPointerCapture(e.pointerId);
    api.drag("start");
});
stand.addEventListener("pointermove", (e) => {
    if (!held) return;
    // the button came up where this page did not see it
    if (!(e.buttons & 1)) return end();
    api.drag("move");
});
stand.addEventListener("pointerup", end);
stand.addEventListener("pointercancel", end);
stand.addEventListener("lostpointercapture", end);
window.addEventListener("blur", end);

// ---- right-click: its menu ----
window.addEventListener("contextmenu", (e) => {
    e.preventDefault();
    end();
    api.menu();
});
