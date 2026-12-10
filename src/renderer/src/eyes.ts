// The 「她能看到的」 panel (chat.html#eyes): each layer's switch and what she sees through it right now, the pause,
// 让她看一眼 and 陪你看, the 「永远不看」 lists, and what went to the model today (Claude, or 阿里云百炼 while it is used).
import type { CompanionApi } from "../../preload/index";
import { type FileWatchView, LAYER_INFO, type LayerView, SENSE_LAYERS, type SenseLayer, type SenseStatus } from "../../shared/sense";
import type { LifeStatus } from "../../shared/life";
import { acceleratorFrom, prettyHotkey } from "./hotkey";
import { renderLog } from "./rights";

const isMac = navigator.userAgent.includes("Mac");

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

function senseApi(): CompanionApi["sense"] {
    return (window as unknown as { companion: CompanionApi }).companion.sense;
}

const mmss = (sec: number): string => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, "0")}`;

/** The video file she was given, in a line */
function fileText(f: FileWatchView | null): string {
    if (!f) return "";
    const where = f.duration ? `${mmss(f.at)} / ${mmss(f.duration)}` : "";
    switch (f.state) {
        case "starting":
            return `正在打开「${f.name}」`;
        case "watching":
            return `在看「${f.name}」 · ${where} · 记了 ${f.notes} 段笔记`;
        case "writing":
            return `看完「${f.name}」了，在整理想法`;
        case "done":
            return `看完了「${f.name}」`;
        case "failed":
            return `没看成「${f.name}」：${f.note ?? ""}`;
        case "stopped":
            return `「${f.name}」看到 ${mmss(f.at)} 停了${f.note ? `（${f.note}）` : ""}`;
    }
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
    // whose model hears what she sees: the texts say Claude, and 阿里云百炼 while that is in use
    let modelName = "Claude";
    const named = (text: string): string => text.replaceAll("Claude", modelName);
    const nameModel = (provider: string): void => {
        modelName = provider === "bailian" ? "阿里云百炼" : "Claude";
        $("eyes-sub").textContent = `全部默认关；她开口时，才把这一刻的情况随那句话发给 ${modelName}`;
        $("sent-title").textContent = `今天发给 ${modelName} 的`;
    };
    const chatApi = (window as unknown as { companion: CompanionApi }).companion.chat;
    void chatApi.status().then((s) => nameModel(s.provider));
    chatApi.onStatus((s) => nameModel(s.provider));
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

        const noPermission = (["spotify", "browser"] as SenseLayer[]).some((l) => s.layers[l].state === "no_permission");
        $("perm-row").hidden = !noPermission;
        const screenMissing = (st.look && s.screen !== "granted" && s.screen !== "unsupported") || s.layers.hear.state === "no_permission";
        $("screen-row").hidden = !screenMissing;
        $("screen-note").textContent = st.look && s.screen !== "granted" ? "截图要「屏幕录制」权限；听视频要「仅系统录音」。第一次用时 macOS 会问，也可以先在设置里打开。" : "听视频要「仅系统录音」权限。";

        // 让她看一眼 / 陪你看
        $("look-box").hidden = !st.look || !s.supported;
        const hotkey = $<HTMLInputElement>("look-hotkey");
        if (document.activeElement !== hotkey) hotkey.value = st.lookHotkey ? prettyHotkey(st.lookHotkey, isMac) : "（不用）";
        const hk = $("hotkey-note");
        hk.classList.toggle("warn", !s.lookHotkey.ok);
        hk.textContent = s.lookHotkey.ok ? "点一下再按新的组合键；按退格键就不用快捷键" : "这个快捷键被别的软件占了，换一个吧";
        $<HTMLButtonElement>("look-now").disabled = !!s.pausedUntil;
        $<HTMLInputElement>("sense-watch").checked = s.watch.on;
        $<HTMLInputElement>("sense-watch").disabled = !!s.pausedUntil;
        $<HTMLSelectElement>("watch-minutes").value = String(s.watch.minutes);
        $("val-watch").textContent = !s.watch.on
            ? ""
            : s.watch.blocked
              ? `开着 · 现在没看：${s.watch.blocked}`
              : s.watch.title
                ? `开着 · 在看${s.watch.title} · 记了 ${s.watch.notes} 段笔记`
                : "开着";
        const vcap = $<HTMLSelectElement>("video-cap");
        if (!Array.from(vcap.options).some((o) => o.value === String(s.video.capUsd))) vcap.add(new Option(`$${s.video.capUsd}`, String(s.video.capUsd)));
        vcap.value = String(s.video.capUsd);
        $("video-spent").textContent = `陪你看和看视频文件记笔记的钱都算在这里，也算进每天的总上限。今天花了 $${s.video.spentUsd.toFixed(3)}；到了上限就不再记。`;
        $("val-file").textContent = fileText(s.file);
        const watchingFile = !!s.file && ["starting", "watching", "writing"].includes(s.file.state);
        $("file-pick").hidden = watchingFile;
        $("file-stop").hidden = !watchingFile || s.file?.state === "writing";
        const cap = $<HTMLSelectElement>("vision-cap");
        if (!Array.from(cap.options).some((o) => o.value === String(s.vision.capUsd))) cap.add(new Option(`$${s.vision.capUsd}`, String(s.vision.capUsd)));
        cap.value = String(s.vision.capUsd);
        $("vision-spent").textContent = `今天看了 ${s.vision.looks} 次，花了 $${s.vision.spentUsd.toFixed(3)}。到了上限就不再看，聊天照常。`;
        $("eyes-permission").textContent =
            s.launcher && s.launcher !== "弗洛洛"
                ? `现在是从「${s.launcher}」启动的，所以 macOS 问的是「${s.launcher}」能不能控制 Spotify 或浏览器；用 npm run app 打包成「弗洛洛.app」后，才是问她自己。`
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
            $("eye-intro-text").textContent = `「${LAYER_INFO[layer].title}」：${named(LAYER_INFO[layer].intro)}`;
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
    $("open-privacy").addEventListener("click", () => sense.openPrivacy("automation"));
    $("open-screen").addEventListener("click", () => sense.openPrivacy("screen"));

    $("look-now").addEventListener("click", () => void sense.look());
    $<HTMLInputElement>("sense-watch").addEventListener("change", (e) => apply(sense.watch((e.target as HTMLInputElement).checked)));
    $<HTMLSelectElement>("watch-minutes").addEventListener("change", (e) => apply(sense.setSettings({ watchMinutes: Number((e.target as HTMLSelectElement).value) })));
    $<HTMLSelectElement>("vision-cap").addEventListener("change", (e) => apply(sense.setSettings({ visionCapUsd: Number((e.target as HTMLSelectElement).value) })));
    $<HTMLSelectElement>("video-cap").addEventListener("change", (e) => apply(sense.setSettings({ videoCapUsd: Number((e.target as HTMLSelectElement).value) })));
    $("file-pick").addEventListener("click", () => void sense.pickFile().then(() => sense.status().then(render)));
    $("file-stop").addEventListener("click", () => apply(sense.stopFile()));
    const hotkey = $<HTMLInputElement>("look-hotkey");
    hotkey.addEventListener("focus", () => {
        hotkey.value = "按下新的组合键……";
    });
    hotkey.addEventListener("blur", () => {
        if (last) hotkey.value = last.settings.lookHotkey ? prettyHotkey(last.settings.lookHotkey, isMac) : "（不用）";
    });
    hotkey.addEventListener("keydown", (e) => {
        e.preventDefault();
        if (e.key === "Escape") return hotkey.blur();
        if (e.key === "Backspace" || e.key === "Delete") {
            hotkey.blur();
            return apply(sense.setSettings({ lookHotkey: "" }));
        }
        const accel = acceleratorFrom(e, isMac);
        if (!accel) return;
        hotkey.blur();
        apply(sense.setSettings({ lookHotkey: accel }));
    });

    sense.onStatus(render);
    apply(sense.status());

    // what she did on the Mac today (「她能动手的」)
    const life = (window as unknown as { companion: CompanionApi }).companion.life;
    const renderActs = (st: LifeStatus): void => {
        const box = $("eyes-acts");
        renderLog(box, st.actions.today);
        if (!st.actions.today.length) {
            const row = document.createElement("div");
            row.className = "row";
            row.innerHTML = `<div class="label"><span class="note">今天她还没动过手。她能做什么在「她的权利」→「她能动手的」里。</span></div>`;
            box.appendChild(row);
        }
    };
    life.onStatus(renderActs);
    void life.status().then(renderActs);
    // the values move (song position, minutes in an app): ask again now and then while the panel is open
    setInterval(() => {
        if (!document.hidden) apply(sense.status());
    }, 5000);
}
