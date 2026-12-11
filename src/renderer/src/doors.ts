// The doors to her rooms while you carry her (doors.html): draws what the main process sends.
import type { CompanionApi } from "../../preload/index";
import { DOOR_ENTER_MS } from "../../shared/doors";

declare global {
    interface Window {
        companion: CompanionApi;
    }
}

/** A file on this computer, as the main process serves it (stage.ts toLocalUrl, without loading the 3D engine here) */
const toLocalUrl = (path: string): string => {
    const normalized = path.replace(/\\/g, "/");
    return "mmd-local://file" + (normalized.startsWith("/") ? normalized : "/" + normalized).split("/").map(encodeURIComponent).join("/");
};

const strip = document.getElementById("strip") as HTMLDivElement;
let built = "";
let doors: HTMLDivElement[] = [];
let closing: number | undefined;

window.companion.doors.onView((view) => {
    // the doors themselves only once (their pictures load once); after that only what changes
    const key = JSON.stringify(view.doors);
    if (key !== built) {
        built = key;
        strip.textContent = "";
        doors = view.doors.map((d) => {
            const door = document.createElement("div");
            door.className = "door";
            Object.assign(door.style, { left: `${d.local.x}px`, top: `${d.local.y}px`, width: `${d.local.width}px`, height: `${d.local.height}px` });
            const frame = document.createElement("div");
            frame.className = "frame";
            const way = document.createElement("div");
            way.className = "way";
            if (d.picture) {
                const pic = d.picture.video ? document.createElement("video") : document.createElement("img");
                if (pic instanceof HTMLVideoElement) {
                    pic.muted = true;
                    pic.preload = "auto";
                } else pic.decoding = "async";
                pic.src = toLocalUrl(d.picture.file);
                pic.style.objectPosition = `${Math.round(d.picture.center * 100)}% 45%`;
                // a picture that can't be read: the plain warm doorway
                pic.addEventListener("error", () => pic.remove());
                way.append(pic);
            }
            const leaf = document.createElement("div");
            leaf.className = "leaf";
            const name = document.createElement("div");
            name.className = "name";
            name.textContent = d.name;
            door.append(frame, way, leaf, name);
            if (d.last) {
                const lamp = document.createElement("div");
                lamp.className = "lamp";
                lamp.title = "上次在这里";
                door.append(lamp);
            }
            strip.append(door);
            return door;
        });
    }
    strip.style.opacity = String(view.phase === "enter" ? 1 : view.glow);
    strip.classList.toggle("gone", view.phase === "gone");
    doors.forEach((d, i) => {
        d.classList.toggle("hover", i === view.hover && view.phase === "shown");
        d.classList.toggle("enter", i === view.hover && view.phase === "enter");
    });
    if (view.phase === "enter" && closing === undefined) {
        // she is through: the door closes behind her
        const d = doors[view.hover];
        closing = window.setTimeout(() => d?.classList.add("closing"), DOOR_ENTER_MS);
    }
});
