// The home's settings panel (设置): lighting (presets and sliders, saved with the room), picture quality, and what
// she does (walking about on her own, following you out, her motion files, piano pieces).
import { CLIP_NAMES, type ClipName, type HomeSettings, LIGHT_PRESETS, LIGHT_SLIDERS, type Lighting, musicFor, presetLighting } from "../../../shared/home";
import { isMoveFreq } from "../../../shared/whereabouts";

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

const CLIP_LABELS: Record<ClipName, string> = {
    idle: "站着",
    walk: "走路",
    sitDown: "坐下",
    sitIdle: "坐着",
    standUp: "起身",
    lieDown: "躺下",
    lieIdle: "躺着",
    getUp: "起床",
    piano: "弹琴",
    violinUp: "举起小提琴",
    violin: "拉小提琴",
    violinDown: "放下小提琴"
};

export interface SettingsHost {
    lighting: () => Lighting;
    setLighting: (l: Lighting) => void;
    home: () => HomeSettings;
    /** Saved, and applied where it can be at once (quality and frame rate, her walking about) */
    setHome: (patch: Partial<HomeSettings>) => Promise<void>;
    clips: () => Partial<Record<ClipName, string>>;
    music: () => string[];
    /** This room's file (her coming here by herself is set per room) */
    roomPath: () => string;
    /** Her motion folder changed: reload to pick the files up */
    reload: () => void;
}

export interface SettingsPanel {
    readonly open: boolean;
    toggle(on?: boolean): void;
    refresh(): void;
    /** Shows one of its tabs */
    showTab(tab: "light" | "quality" | "her"): void;
}

export function setupSettings(host: SettingsHost): SettingsPanel {
    const panel = $("settings-panel");
    let open = false;

    // ---- tabs ----
    const tabs = Array.from(panel.querySelectorAll<HTMLButtonElement>(".tabs button"));
    const showTab = (tab: string): void => {
        for (const x of tabs) x.classList.toggle("on", x.dataset["tab"] === tab);
        for (const id of ["light", "quality", "her"]) $(`tab-${id}`).classList.toggle("show", id === tab);
    };
    for (const t of tabs) t.addEventListener("click", () => showTab(t.dataset["tab"] ?? "light"));
    $("settings-close").addEventListener("click", () => toggle(false));

    // ---- lighting ----
    const presets = $("light-presets");
    for (const p of LIGHT_PRESETS) {
        const b = document.createElement("button");
        b.textContent = p.label;
        b.dataset["preset"] = p.id;
        b.addEventListener("click", () => host.setLighting(presetLighting(p.id, host.lighting().separate)));
        presets.appendChild(b);
    }
    const sliders = $("light-sliders");
    const inputs = new Map<string, { input: HTMLInputElement; value: HTMLElement }>();
    let group: string | undefined;
    for (const s of LIGHT_SLIDERS) {
        if (s.group && s.group !== group) {
            const h = document.createElement("h4");
            h.textContent = s.group;
            sliders.appendChild(h);
            if (s.group === "氛围") {
                const note = document.createElement("div");
                note.className = "note";
                note.textContent = "投影、角落暗影、虚化越多越吃显卡；卡的话先关这几个。窗和屏幕发光要先在「布置 → 标发光的东西」里点出来。";
                sliders.appendChild(note);
            }
        }
        group = s.group;
        const row = document.createElement("div");
        row.className = "slider";
        const label = document.createElement("span");
        label.textContent = s.label;
        const input = document.createElement("input");
        input.type = "range";
        input.min = String(s.min);
        input.max = String(s.max);
        input.step = String(s.step);
        input.id = `light-${s.key}`;
        const value = document.createElement("span");
        value.className = "v";
        input.addEventListener("input", () => {
            host.setLighting({ ...host.lighting(), [s.key]: Number(input.value), preset: "custom" });
            value.textContent = format(s.key, Number(input.value));
        });
        row.append(label, input, value);
        sliders.appendChild(row);
        inputs.set(s.key, { input, value });
    }
    $<HTMLInputElement>("light-separate").addEventListener("change", (e) => {
        host.setLighting({ ...host.lighting(), separate: (e.target as HTMLInputElement).checked });
    });

    // ---- quality ----
    for (const el of Array.from(panel.querySelectorAll<HTMLInputElement>('input[name="quality"]'))) {
        el.addEventListener("change", () => void host.setHome({ quality: el.value === "high" ? "high" : "standard" }));
    }
    for (const el of Array.from(panel.querySelectorAll<HTMLInputElement>('input[name="fps"]'))) {
        el.addEventListener("change", () => void host.setHome({ fps: Number(el.value) }));
    }

    // ---- her ----
    $<HTMLInputElement>("her-autonomy").addEventListener("change", (e) => void host.setHome({ autonomy: (e.target as HTMLInputElement).checked }));
    $<HTMLInputElement>("her-minutes").addEventListener("change", (e) => void host.setHome({ autonomyMinutes: Number((e.target as HTMLInputElement).value) }));
    $<HTMLInputElement>("her-follow").addEventListener("change", (e) => void host.setHome({ followOut: (e.target as HTMLInputElement).checked }));
    // where she is at home: she picks her room herself (off = the old way), how often she moves, whether she comes here
    $<HTMLInputElement>("her-place").addEventListener("change", (e) => void host.setHome({ herChooses: (e.target as HTMLInputElement).checked }));
    for (const b of Array.from($("her-moves-row").querySelectorAll<HTMLButtonElement>("button")))
        b.addEventListener("click", () => {
            const v = b.dataset["moves"];
            if (isMoveFreq(v)) void host.setHome({ herMoves: v });
        });
    $<HTMLInputElement>("her-visits").addEventListener("change", (e) => {
        const on = (e.target as HTMLInputElement).checked;
        void host.setHome({ visits: { ...host.home().visits, [host.roomPath()]: on } });
    });
    $("her-motions").addEventListener("click", async () => {
        if (await window.companion.home.pick("motion-folder")) host.reload();
    });
    $("her-music").addEventListener("click", async () => {
        if (await window.companion.home.pick("music-folder")) host.reload();
    });

    function format(key: string, v: number): string {
        if (key === "sunAngle" || key === "sunHeight") return `${Math.round(v)}°`;
        if (key === "warmth") return v > 0.05 ? "暖" : v < -0.05 ? "冷" : "中";
        return v.toFixed(2);
    }

    function refresh(): void {
        const l = host.lighting();
        for (const b of Array.from(presets.querySelectorAll<HTMLButtonElement>("button"))) b.classList.toggle("on", b.dataset["preset"] === l.preset);
        for (const s of LIGHT_SLIDERS) {
            const el = inputs.get(s.key)!;
            el.input.value = String(l[s.key]);
            el.value.textContent = format(s.key, l[s.key]);
        }
        $<HTMLInputElement>("light-separate").checked = l.separate;
        const h = host.home();
        for (const el of Array.from(panel.querySelectorAll<HTMLInputElement>('input[name="quality"]'))) el.checked = el.value === h.quality;
        for (const el of Array.from(panel.querySelectorAll<HTMLInputElement>('input[name="fps"]'))) el.checked = Number(el.value) === h.fps;
        $<HTMLInputElement>("her-autonomy").checked = h.autonomy;
        $<HTMLInputElement>("her-minutes").value = String(h.autonomyMinutes);
        $<HTMLInputElement>("her-follow").checked = h.followOut;
        $<HTMLInputElement>("her-place").checked = h.herChooses;
        $("her-moves-row").hidden = !h.herChooses;
        $("her-visits-row").hidden = !h.herChooses;
        for (const b of Array.from($("her-moves-row").querySelectorAll<HTMLButtonElement>("button"))) b.classList.toggle("on", b.dataset["moves"] === h.herMoves);
        // this room (walked about in, not one of the rendered ones) is not one she comes to unless you tick it
        $<HTMLInputElement>("her-visits").checked = h.visits[host.roomPath()] ?? false;
        const clips = host.clips();
        const found = CLIP_NAMES.filter((c) => clips[c]).map((c) => CLIP_LABELS[c]);
        const missing = CLIP_NAMES.filter((c) => !clips[c]).map((c) => CLIP_LABELS[c]);
        $("her-motions-status").textContent = !h.motionFolder
            ? "还没选。没有动作文件时，她用程序自带的简单姿势走路、坐下和躺下。"
            : `${h.motionFolder}\n找到：${found.join("、") || "（没有）"}${missing.length ? `；没有：${missing.join("、")}（用自带姿势代替）` : ""}`;
        const violin = musicFor(host.music(), "violin").length;
        $("her-music-status").textContent = !h.musicFolder
            ? "还没选。她弹琴、拉小提琴时只有动作，没有声音。文件名带「小提琴」或 violin 的曲子在她拉小提琴时放，其余在弹钢琴时放。"
            : `${h.musicFolder}\n钢琴 ${musicFor(host.music(), "piano").length} 首，小提琴 ${violin} 首${violin ? "" : "（文件名带「小提琴」或 violin 的才算）"}`;
    }

    function toggle(on = !open): void {
        open = on;
        panel.classList.toggle("show", open);
        $("btn-settings").classList.toggle("on", open);
        if (open) refresh();
    }

    return {
        get open() {
            return open;
        },
        toggle,
        refresh,
        showTab
    };
}
