// Small DOM helpers for the workshop's panels: rows with a slider and its number, checkboxes, choices, colours.

type Props<K extends keyof HTMLElementTagNameMap> = Omit<Partial<HTMLElementTagNameMap[K]>, "style"> & {
    cls?: string;
    data?: Record<string, string>;
    style?: string;
};

export function el<K extends keyof HTMLElementTagNameMap>(
    tag: K,
    props: Props<K> = {} as Props<K>,
    ...children: (Node | string | null | undefined | false)[]
): HTMLElementTagNameMap[K] {
    const node = document.createElement(tag);
    const { cls, data, style, ...rest } = props;
    if (cls) node.className = cls;
    if (style) node.style.cssText = style;
    if (data) for (const [k, v] of Object.entries(data)) node.dataset[k] = v;
    Object.assign(node, rest);
    for (const c of children) if (c !== null && c !== undefined && c !== false) node.append(c);
    return node;
}

export function section(title: string, ...children: (Node | null | false)[]): HTMLElement {
    return el("div", { cls: "section" }, el("h3", { textContent: title }), ...children);
}

export function note(text: string, warn = false): HTMLElement {
    return el("div", { cls: warn ? "note warn" : "note", textContent: text });
}

export interface SliderOpts {
    min: number;
    max: number;
    step?: number;
    /** How the number beside it reads */
    format?: (v: number) => string;
    /** Called on every move */
    input: (v: number) => void;
    /** A gesture starts / ends (undo steps) */
    begin?: () => void;
    end?: () => void;
    title?: string;
    /** A number box instead of the plain read-out (type a value) */
    numberBox?: boolean;
}

export interface SliderRow {
    row: HTMLElement;
    input: HTMLInputElement;
    set(v: number): void;
}

export function slider(label: string, value: number, o: SliderOpts): SliderRow {
    const fmt = o.format ?? ((v: number) => (Math.abs(v) >= 10 ? v.toFixed(0) : v.toFixed(2)));
    const input = el("input", { type: "range", min: String(o.min), max: String(o.max), step: String(o.step ?? 0.01), value: String(value) });
    const box = o.numberBox
        ? el("input", { type: "number", min: String(o.min), max: String(o.max), step: String(o.step ?? 0.01), value: fmt(value) })
        : el("span", { cls: "val", textContent: fmt(value) });
    const row = el("div", { cls: "row", title: o.title ?? "" }, el("label", { cls: "name", textContent: label, title: label }), input, box);
    const show = (v: number): void => {
        if (box instanceof HTMLInputElement) {
            if (document.activeElement !== box) box.value = fmt(v);
        } else box.textContent = fmt(v);
    };
    let active = false;
    input.addEventListener("pointerdown", () => {
        active = true;
        o.begin?.();
    });
    const finish = (): void => {
        if (!active) return;
        active = false;
        o.end?.();
    };
    input.addEventListener("pointerup", finish);
    input.addEventListener("change", finish);
    input.addEventListener("input", () => {
        if (!active) o.begin?.();
        const v = Number(input.value);
        show(v);
        o.input(v);
        if (!active) o.end?.();
    });
    if (box instanceof HTMLInputElement) {
        box.addEventListener("change", () => {
            const v = Math.min(o.max, Math.max(o.min, Number(box.value)));
            if (!Number.isFinite(v)) return;
            input.value = String(v);
            o.begin?.();
            o.input(v);
            o.end?.();
        });
    }
    return {
        row,
        input,
        set(v: number): void {
            if (active) return;
            input.value = String(v);
            show(v);
        }
    };
}

export function checkbox(label: string, checked: boolean, change: (on: boolean) => void, title = ""): HTMLLabelElement {
    const input = el("input", { type: "checkbox", checked });
    input.addEventListener("change", () => change(input.checked));
    return el("label", { cls: "check", title }, input, label);
}

export function choice<T extends string | number>(
    label: string,
    value: T,
    options: { value: T; label: string }[],
    change: (v: T) => void
): HTMLElement {
    const select = el("select");
    for (const o of options) select.append(el("option", { value: String(o.value), textContent: o.label, selected: o.value === value }));
    select.addEventListener("change", () => {
        const picked = options.find((o) => String(o.value) === select.value);
        if (picked) change(picked.value);
    });
    return el("div", { cls: "row" }, el("label", { cls: "name", textContent: label }), select);
}

export function colorRow(label: string, value: string, change: (hex: string) => void): HTMLElement {
    const input = el("input", { type: "color", value });
    input.addEventListener("input", () => change(input.value));
    return el("div", { cls: "row" }, el("label", { cls: "name", textContent: label }), input);
}

export function buttons(items: { label: string; title?: string; on?: boolean; click: () => void; id?: string }[]): HTMLElement {
    return el(
        "div",
        { cls: "btns" },
        ...items.map((b) => {
            const button = el("button", { textContent: b.label, title: b.title ?? "", cls: b.on ? "on" : "" });
            if (b.id) button.id = b.id;
            button.addEventListener("click", b.click);
            return button;
        })
    );
}

let toastTimer = 0;
/** A note over the view for a while; `action` adds a button to it (「撤销」), which closes it */
export function toast(text: string, ms = 2600, action?: { label: string; run: () => void }): void {
    const t = document.getElementById("toast");
    if (!t) return;
    t.textContent = text;
    t.classList.toggle("act", !!action);
    if (action) {
        const b = el("button", { textContent: action.label });
        b.addEventListener("click", () => {
            t.classList.remove("show");
            action.run();
        });
        t.append(b);
    }
    t.classList.add("show");
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => t.classList.remove("show"), ms);
}
