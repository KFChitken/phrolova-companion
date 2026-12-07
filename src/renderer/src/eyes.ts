// The 「她能看到的」 panel (chat.html#eyes): each layer's switch and what she sees through it right now, the pause,
// the 「永远不看」 lists, and what went to Claude today.
import type { CompanionApi } from "../../preload/index";
import { LAYER_INFO, type LayerView, SENSE_LAYERS, type SenseLayer, type SenseStatus } from "../../shared/sense";

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

function senseApi(): CompanionApi["sense"] {
    return (window as unknown as { companion: CompanionApi }).companion.sense;
}

const hhmm = (iso: string): string => {
    const d = new Date(iso);
    return `${d.getHours()}:${String(d.getMinutes()).padStart(2, "0")}`;
};

const lines = (v: string): string[] =>
    v
        .split(/[\n,，、;；]+/)
        .map((a) => a.trim())
        .filter(Boolean);

function showValue(el: HTMLElement, v: LayerView): void {
    el.classList.remove("muted", "warn");
    switch (v.state) {
        case "ok":
            el.textContent = v.value ?? "";
            break;
        case "off":
            el.textContent = "";
            break;
        case "paused":
            el.textContent = "暂停中";
            el.classList.add("muted");
            break;
        case "no_permission":
        case "broken":
            el.textContent = v.note ?? "读不到";
            el.classList.add("warn");
            break;
        default:
            el.textContent = v.note ?? "";
            el.classList.add("muted");
    }
}

export function setupEyes(): void {
    const sense = senseApi();
    $("eyes").hidden = false;
    document.title = "她能看到的 · 弗洛洛";
    for (const l of SENSE_LAYERS) {
        const note = document.querySelector<HTMLElement>(`[data-note="${l}"]`);
        if (note) note.textContent = LAYER_INFO[l].note;
    }

    let last: SenseStatus | null = null;
    let asking: SenseLayer | null = null;
    const neverApps = $<HTMLTextAreaElement>("never-apps");
    const neverSites = $<HTMLTextAreaElement>("never-sites");

    function render(s: SenseStatus): void {
        last = s;
        const st = s.settings;
        $("eyes-unsupported").hidden = s.supported;
        for (const l of SENSE_LAYERS) {
            const box = $<HTMLInputElement>(`layer-${l}`);
            box.checked = st[l] || asking === l;
            box.disabled = !s.supported;
            showValue($(`val-${l}`), s.layers[l]);
        }
        $("lyrics-row").hidden = !st.spotify;
        $<HTMLInputElement>("sense-lyrics").checked = st.lyrics;
        $("val-lyric").textContent = s.lyric ? `正唱到：${s.lyric}` : "";
        $("safari-row").hidden = !st.browser;
        $<HTMLInputElement>("sense-safari").checked = st.safari;
        $<HTMLInputElement>("sense-proactive").checked = st.proactive;
        $<HTMLInputElement>("sense-remember").checked = st.rememberMusic;
        $("listened").textContent = s.listened.length ? `今天记下的：${s.listened.slice(-6).join("、")}${s.listened.length > 6 ? ` 等 ${s.listened.length} 首` : ""}` : "";
        if (document.activeElement !== neverApps) neverApps.value = st.neverApps.join("\n");
        if (document.activeElement !== neverSites) neverSites.value = st.neverSites.join("\n");

        const anyOn = SENSE_LAYERS.some((l) => st[l]);
        const state = $("eyes-state");
        const pause = $<HTMLButtonElement>("eyes-pause");
        if (s.pausedUntil) {
            state.textContent = `暂停到 ${hhmm(s.pausedUntil)}：这段时间她什么都看不到`;
            pause.textContent = "恢复";
        } else {
            const on = SENSE_LAYERS.filter((l) => st[l]).map((l) => LAYER_INFO[l].title);
            state.textContent = anyOn ? `开着：${on.join("、")}` : "她现在什么都看不到";
            pause.textContent = "暂停 1 小时";
        }
        pause.disabled = !anyOn && !s.pausedUntil;

        const noPermission = SENSE_LAYERS.some((l) => s.layers[l].state === "no_permission");
        $("perm-row").hidden = !noPermission;
        $("eyes-permission").textContent = s.launcher
            ? `现在是从「${s.launcher}」启动的，所以 macOS 问的是「${s.launcher}」能不能控制 Spotify 或浏览器；以后打包成 App，才是问弗洛洛自己。`
            : "";

        const list = $("sent-list");
        list.textContent = "";
        if (!s.sentToday.length) {
            const row = document.createElement("div");
            row.className = "row";
            row.innerHTML = `<div class="label"><span class="note">今天还没有发过。她开口时用到的才会列在这里。</span></div>`;
            list.appendChild(row);
        }
        for (const e of s.sentToday.slice(0, 50)) {
            const row = document.createElement("div");
            row.className = "row sent-item";
            const when = document.createElement("span");
            when.className = "when";
            when.textContent = hhmm(e.t);
            const what = document.createElement("span");
            what.className = "what";
            what.textContent = e.text.replace(/^- /gm, "");
            row.append(when, what);
            list.appendChild(row);
        }
    }

    const apply = (p: Promise<SenseStatus>): void => void p.then(render);

    // turning a layer on the first time: say what she will know and what goes to the cloud
    const intro = $("eye-intro");
    function ask(layer: SenseLayer | null): void {
        asking = layer;
        intro.hidden = !layer;
        if (layer) {
            $("eye-intro-text").textContent = `「${LAYER_INFO[layer].title}」：${LAYER_INFO[layer].intro}`;
            intro.scrollIntoView({ block: "nearest" });
        }
        if (last) render(last);
    }
    $("eye-intro-no").addEventListener("click", () => ask(null));
    $("eye-intro-yes").addEventListener("click", () => {
        const layer = asking;
        if (!layer || !last) return;
        ask(null);
        apply(sense.setSettings({ [layer]: true, introduced: [...new Set([...last.settings.introduced, layer])] }));
    });

    for (const l of SENSE_LAYERS) {
        $<HTMLInputElement>(`layer-${l}`).addEventListener("change", (e) => {
            const on = (e.target as HTMLInputElement).checked;
            if (on && last && !last.settings.introduced.includes(l)) {
                ask(l);
                return;
            }
            if (asking === l) ask(null);
            apply(sense.setSettings({ [l]: on }));
        });
    }
    const flag = (id: string, key: "lyrics" | "safari" | "proactive" | "rememberMusic"): void =>
        $<HTMLInputElement>(id).addEventListener("change", (e) => apply(sense.setSettings({ [key]: (e.target as HTMLInputElement).checked })));
    flag("sense-lyrics", "lyrics");
    flag("sense-safari", "safari");
    flag("sense-proactive", "proactive");
    flag("sense-remember", "rememberMusic");

    neverApps.addEventListener("change", () => apply(sense.setSettings({ neverApps: lines(neverApps.value) })));
    neverSites.addEventListener("change", () => apply(sense.setSettings({ neverSites: lines(neverSites.value) })));

    $("eyes-pause").addEventListener("click", () => apply(sense.pause(last?.pausedUntil ? 0 : 60)));
    $("open-privacy").addEventListener("click", () => sense.openPrivacy());

    sense.onStatus(render);
    apply(sense.status());
    // the values move (song position, minutes in an app): ask again now and then while the panel is open
    setInterval(() => {
        if (!document.hidden) apply(sense.status());
    }, 5000);
}
