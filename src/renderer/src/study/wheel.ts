// A scrolling number wheel (hours, minutes, seconds), like a clock app's timer: scroll it with a trackpad or a
// mouse wheel, drag it, click a number, or use the arrow keys. The middle row is the value.

const ROW = 26;

export interface Wheel {
    readonly el: HTMLElement;
    get(): number;
    /** Show this value (scrolling to it, smoothly or at once); does not call onChange */
    set(v: number, smooth?: boolean): void;
}

/** 0..max; `onChange` once the wheel has settled on a new value */
export function makeWheel(max: number, unit: string, onChange: (v: number) => void, pad = 2): Wheel {
    const el = document.createElement("div");
    el.className = "wheel";
    const track = document.createElement("div");
    track.className = "track";
    track.tabIndex = 0;
    track.setAttribute("role", "spinbutton");
    track.setAttribute("aria-valuemin", "0");
    track.setAttribute("aria-valuemax", String(max));
    track.setAttribute("aria-label", unit);
    const items: HTMLElement[] = [];
    track.append(spacer());
    for (let i = 0; i <= max; i++) {
        const it = document.createElement("div");
        it.className = "item";
        it.textContent = String(i).padStart(pad, "0");
        it.addEventListener("click", () => go(i, true));
        items.push(it);
        track.append(it);
    }
    track.append(spacer());
    const label = document.createElement("span");
    label.className = "unit";
    label.textContent = unit;
    el.append(track, label);

    let value = 0;
    let shown = -1;
    let settle: number | undefined;
    // scrolling there ourselves: the rows it passes on the way are not values (a slow frame could take one)
    let target: number | null = null;
    let targetUntil = 0;
    const scrollTo = (v: number, smooth: boolean): void => {
        target = v;
        targetUntil = performance.now() + 1500;
        track.scrollTo({ top: v * ROW, behavior: smooth ? "smooth" : "auto" });
    };
    const clamp = (v: number): number => Math.max(0, Math.min(max, Math.round(v)));
    const mark = (v: number): void => {
        if (v === shown) return;
        items[shown]?.classList.remove("sel");
        items[v]?.classList.add("sel");
        shown = v;
        track.setAttribute("aria-valuenow", String(v));
    };
    const commit = (v: number): void => {
        mark(v);
        if (v === value) return;
        value = v;
        onChange(v);
    };
    function go(v: number, smooth: boolean): void {
        v = clamp(v);
        scrollTo(v, smooth);
        commit(v);
    }
    // dragged or flicked: follow while it moves, take the value once it stops
    track.addEventListener("scroll", () => {
        if (target !== null) {
            if (Math.abs(track.scrollTop - target * ROW) >= 1 && performance.now() < targetUntil) return;
            target = null;
        }
        mark(clamp(track.scrollTop / ROW));
        window.clearTimeout(settle);
        settle = window.setTimeout(() => commit(clamp(track.scrollTop / ROW)), 110);
    });
    // a mouse wheel notch is one step; a trackpad's small movements add up to a step a row
    let carry = 0;
    track.addEventListener(
        "wheel",
        (e) => {
            e.preventDefault();
            const dy = e.deltaMode === 1 ? e.deltaY * ROW : e.deltaY;
            if (Math.abs(dy) >= 40 && Number.isInteger(dy)) {
                carry = 0;
                go(value + Math.sign(dy), true);
                return;
            }
            carry += dy;
            const steps = Math.trunc(carry / ROW);
            if (steps) {
                carry -= steps * ROW;
                go(value + steps, true);
            }
        },
        { passive: false }
    );
    track.addEventListener("keydown", (e) => {
        if (e.key === "ArrowUp" || e.key === "ArrowDown") {
            e.preventDefault();
            go(value + (e.key === "ArrowDown" ? 1 : -1), true);
        }
    });

    return {
        el,
        get: () => value,
        set(v, smooth = false) {
            value = clamp(v);
            window.clearTimeout(settle);
            scrollTo(value, smooth);
            mark(value);
        }
    };
}

function spacer(): HTMLElement {
    const d = document.createElement("div");
    d.className = "pad";
    return d;
}
