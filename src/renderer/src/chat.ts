// The chat history window (#history), the chat settings window (#settings), her rights (#rights) and the bedtime
// snooze bar (#snooze).
import type { CompanionApi } from "../../preload/index";
import {
    BAILIAN_CHAT_MODELS,
    BAILIAN_JUDGE_MODELS,
    BAILIAN_MEMORY_MODELS,
    CHAT_MODELS,
    type ChatEvent,
    type ChatSettingsPatch,
    type ChatStatus,
    effectiveChatSettings,
    HER_LINES,
    JUDGE_MODELS,
    type KeyInfo,
    type LogEntry,
    MEMORY_MODELS,
    type ModelId,
    PROVIDERS,
    type ProviderId,
    shortModelName,
    SPEND_PURPOSES
} from "../../shared/chat";
import { fileKind } from "../../shared/sense";
import { LISTEN_PAUSES, STT_BUILT_IN_WORDS, STT_WORDS_MAX, VOICE_LANGUAGES, type VoiceStatus } from "../../shared/voice";
import type { MumbleOften, PresetGenerate, PresetStatus } from "../../shared/presets";
import { acceleratorFrom, prettyHotkey } from "./hotkey";
import type { ProfileView, SeenLink } from "../../shared/life";
import { setupEyes } from "./eyes";
import { setupHearing } from "./hearing";
import { shrinkPicture } from "./picture";
import { setupRights, setupSnooze, showAvatar } from "./rights";

declare global {
    interface Window {
        companion: CompanionApi;
    }
}

const chat = window.companion.chat;
const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

const pad = (n: number): string => String(n).padStart(2, "0");

const modelName = (id: string): string => [...CHAT_MODELS, ...BAILIAN_CHAT_MODELS].find((m) => m.id === id)?.label.replace("（推荐）", "") ?? id;

/** "● 在线 · Claude Sonnet 5.5" (or "● 在线 · 阿里云百炼 · Qwen3.7-Plus") under her name */
function presence(el: HTMLElement, s: ChatStatus, typing = false): void {
    el.textContent = "";
    const dot = document.createElement("span");
    dot.className = "dot" + (s.hasKey ? " on" : "");
    const text = typing
        ? "正在输入…"
        : s.keySource === "fake"
          ? "测试模式 · 假回复"
          : s.hasKey
            ? `在线 · ${s.provider === "bailian" ? "阿里云百炼 · " : ""}${modelName(effectiveChatSettings(s.settings).model)}`
            : s.provider === "bailian"
              ? "未连接 · 还没有填阿里云百炼的密钥"
              : "未连接 · 还没有填 API 密钥";
    el.append(dot, text);
}
/** Where a message was sent from, after its time: typed at the Mac says nothing */
const sourceNote = (source: string | undefined, offline?: boolean): string =>
    offline ? " · 手机 · Mac 不在时" : source === "voice" ? " · 语音" : source === "phone" ? " · 手机" : source === "call" ? " · 视频通话" : "";

const clock = (iso: string): string => {
    const d = new Date(iso);
    return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

/** Her avatar in every window's header, and her signature beside her name in the chat history */
function setupProfile(): void {
    const life = window.companion.life;
    const apply = (p: ProfileView): void => {
        for (const el of Array.from(document.querySelectorAll<HTMLElement>("header .avatar"))) showAvatar(el, p);
        const sig = document.getElementById("signature");
        if (sig) sig.textContent = p.signature ?? "";
    };
    life.onProfile(apply);
    void life.profile().then(apply);
}

/** A card under her words for a link she shared: title and site; opens in the browser */
function linkCard(link: SeenLink): HTMLElement {
    const card = document.createElement("button");
    card.type = "button";
    card.className = "link-card";
    card.title = link.url;
    const icon = document.createElement("span");
    icon.className = "lc-icon";
    icon.textContent = "↗";
    const body = document.createElement("span");
    body.className = "lc-body";
    const title = document.createElement("span");
    title.className = "lc-title";
    title.textContent = link.title;
    const source = document.createElement("span");
    source.className = "lc-source";
    let host = "";
    try {
        host = new URL(link.url).hostname.replace(/^www\./, "");
    } catch {
        host = "";
    }
    source.textContent = [link.source, host].filter((v, i, a) => v && a.indexOf(v) === i).join(" · ");
    body.append(title, source);
    card.append(icon, body);
    card.addEventListener("click", () => window.companion.life.openLink(link.url));
    return card;
}

// ---------- chat history ----------

function setupHistory(): void {
    $("history").hidden = false;
    document.title = "聊天记录 · 弗洛洛";
    const log = $("log");
    const daySelect = $<HTMLSelectElement>("day");
    const presenceEl = $("presence");
    let today = "";
    let status: ChatStatus | null = null;
    let typing = false;
    /** Her reply currently being written, per turn */
    const live = new Map<number, HTMLElement>();
    const showPresence = (): void => {
        if (status) presence(presenceEl, status, typing);
    };
    void chat.status().then((s) => {
        status = s;
        showPresence();
    });
    chat.onStatus((s) => {
        status = s;
        showPresence();
    });

    const atBottom = (): boolean => log.scrollHeight - log.scrollTop - log.clientHeight < 40;
    const scrollDown = (): void => {
        log.scrollTop = log.scrollHeight;
    };

    /** `picture`: the name of a picture that came with it; `url`: the picture itself, when it was sent from here */
    function addMessage(role: "user" | "her", text: string, meta: string, picture?: string, url?: string): HTMLElement {
        log.querySelector(".empty")?.remove();
        const el = document.createElement("div");
        el.className = `msg ${role}`;
        if (picture !== undefined) {
            if (url) {
                const box = document.createElement("div");
                box.className = "pic";
                const img = document.createElement("img");
                img.alt = picture;
                img.src = url;
                img.addEventListener("load", () => {
                    if (atBottom() || log.scrollHeight - log.scrollTop - log.clientHeight < img.height + 60) scrollDown();
                });
                box.appendChild(img);
                el.appendChild(box);
            } else {
                // the picture itself is not kept: only its name
                const tag = document.createElement("div");
                tag.className = "pic-tag";
                tag.textContent = `🖼 ${picture || "图片"}`;
                tag.title = "给她看过的图片（图没有保存）";
                el.appendChild(tag);
            }
        }
        const m = document.createElement("div");
        m.className = "meta";
        m.textContent = meta;
        if (text || picture === undefined) {
            const t = document.createElement("div");
            t.className = "text";
            t.textContent = text;
            el.appendChild(t);
        }
        el.appendChild(m);
        log.appendChild(el);
        return el;
    }

    function addEvent(text: string): void {
        log.querySelector(".empty")?.remove();
        const el = document.createElement("div");
        el.className = "event";
        el.textContent = text;
        log.appendChild(el);
    }

    function renderEntry(e: LogEntry): void {
        if (e.role === "user") addMessage("user", e.text, clock(e.t) + sourceNote(e.source, e.offline), e.picture);
        else if (e.role === "assistant") {
            const notes = [clock(e.t), e.proactive ? "她主动说的" : "", e.interrupted ? "被打断" : "", e.offline ? "在手机上，Mac 不在时" : ""].filter(Boolean);
            const el = addMessage("her", e.text, notes.join(" · "));
            for (const link of e.links ?? []) el.insertBefore(linkCard(link), el.querySelector(".meta"));
        } else addEvent(`${clock(e.t)} ${e.text}`);
    }

    async function showDay(day: string): Promise<void> {
        live.clear();
        log.textContent = "";
        const divider = document.createElement("div");
        divider.className = "divider";
        const label = document.createElement("span");
        label.textContent = day === today ? `今天 · ${day}` : day;
        divider.appendChild(label);
        log.appendChild(divider);
        const entries = day ? await chat.historyDay(day) : [];
        if (entries.length === 0) {
            const el = document.createElement("div");
            el.className = "empty";
            el.textContent = day === today || !day ? "还没有说过话。在她身上双击，或者在下面输入。" : "这一天没有记录。";
            log.appendChild(el);
            return;
        }
        for (const e of entries) renderEntry(e);
        scrollDown();
    }

    async function loadDays(select?: string): Promise<void> {
        const days = (await chat.historyDays()).reverse();
        const now = new Date(Date.now() - 4 * 3600_000); // days start at 4 AM, like the memory files
        today = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
        if (!days.includes(today)) days.unshift(today);
        daySelect.textContent = "";
        for (const d of days) {
            const o = document.createElement("option");
            o.value = d;
            o.textContent = d === today ? `今天（${d}）` : d;
            daySelect.appendChild(o);
        }
        daySelect.value = select && days.includes(select) ? select : today;
        await showDay(daySelect.value);
    }

    daySelect.addEventListener("change", () => void showDay(daySelect.value));
    $("open-memory").addEventListener("click", () => chat.openMemory());

    // Live: only while today's page is open
    chat.onEvent((e: ChatEvent) => {
        if (e.type === "start" || e.type === "end") {
            typing = e.type === "start";
            showPresence();
        }
        if (daySelect.value !== today) return;
        const follow = atBottom();
        const now = new Date().toISOString();
        if (e.type === "user") {
            // the picture you just sent from this window shows as itself (it is gone once the window closes)
            const url = e.picture !== undefined && sentPicture && sentPicture.name === e.picture ? sentPicture.url : undefined;
            if (url) sentPicture = null;
            addMessage("user", e.text, clock(now) + sourceNote(e.source), e.picture, url);
        } else if (e.type === "start") {
            // A "typing" bubble until her first sentence arrives
            const el = addMessage("her", "…", clock(now) + (e.proactive ? " · 她主动说的" : ""));
            el.classList.add("typing");
            live.set(e.turnId, el);
        } else if (e.type === "sentence") {
            let el = live.get(e.turnId);
            if (!el) {
                el = addMessage("her", "", clock(now));
                live.set(e.turnId, el);
            }
            if (el.classList.contains("typing")) {
                el.classList.toggle("typing", false);
                el.querySelector(".text")!.textContent = "";
            }
            el.querySelector(".text")!.textContent += e.display;
        } else if (e.type === "share") {
            const el = live.get(e.turnId);
            if (el) el.insertBefore(linkCard({ title: e.title, url: e.url, source: e.source }), el.querySelector(".meta"));
        } else if (e.type === "end") {
            const el = live.get(e.turnId);
            // She stayed silent: take the typing bubble away
            if (el?.classList.contains("typing")) el.parentElement?.removeChild(el);
            else if (el && e.reason === "interrupted") el.querySelector(".meta")!.textContent += " · 被打断";
            live.delete(e.turnId);
        } else if (e.type === "error") {
            addEvent(`${clock(now)} 出错：${e.message}`);
        }
        if (follow) scrollDown();
    });

    const input = $<HTMLInputElement>("text");
    const sense = window.companion.sense;

    // ---- a picture or a video for her: dropped in, pasted, or chosen; it goes with the next message ----
    let attached: { kind: "picture" | "video"; file: File; path: string; url: string | null } | null = null;
    /** The picture just sent from here, to show in its bubble when the message comes back */
    let sentPicture: { name: string; url: string } | null = null;

    function detach(): void {
        if (attached?.url && sentPicture?.url !== attached.url) URL.revokeObjectURL(attached.url);
        attached = null;
        $("attach").hidden = true;
    }

    function attach(file: File): void {
        const path = sense.pathOf(file);
        const kind = fileKind(file.name || path) ?? (file.type.startsWith("image/") ? "picture" : file.type.startsWith("video/") ? "video" : null);
        if (!kind) return addEvent(`她看得了图片和视频，「${file.name || "这个文件"}」她打不开`);
        if (kind === "video" && !path) return addEvent("这个视频要先存成文件，再拖进来");
        detach();
        const url = kind === "picture" ? URL.createObjectURL(file) : null;
        attached = { kind, file, path, url };
        const thumb = $("att-thumb");
        thumb.textContent = "";
        if (url) {
            const img = document.createElement("img");
            img.alt = "";
            img.src = url;
            thumb.appendChild(img);
        } else thumb.textContent = "▶";
        $("att-name").textContent = file.name || (kind === "picture" ? "粘贴的图片" : "视频");
        $("att-note").textContent =
            kind === "picture" ? "发送后她会看这张图，说几句（约一两美分，图不保存）" : "发送后她自己在后台看完，再跟你说（按视频长短花费，算在看视频的上限里）";
        $("attach").hidden = false;
        input.focus();
    }

    async function sendAttached(a: NonNullable<typeof attached>, text: string): Promise<void> {
        const name = a.file.name || (a.kind === "picture" ? "粘贴的图片" : "视频");
        if (a.kind === "picture") {
            const shrunk = await shrinkPicture(a.file);
            if (a.url) sentPicture = { name, url: a.url };
            const r = await sense.give(shrunk ? { data: shrunk.data, name, text } : { path: a.path, name, text });
            if (!r.ok) {
                sentPicture = null;
                if (a.url) URL.revokeObjectURL(a.url);
                addEvent(`${clock(new Date().toISOString())} 图片没给她：${r.why}`);
                if (text && !input.value) input.value = text;
            }
            return;
        }
        addEvent(`${clock(new Date().toISOString())} 把「${name}」给她看……`);
        const r = await sense.give({ path: a.path, name, text });
        if (r.ok && r.kind === "video") addEvent(`她开始看「${name}」了，大约 ${r.minutes} 分钟看完，看完会跟你说`);
        else if (!r.ok) {
            addEvent(`她没看「${name}」：${r.why}`);
            if (text && !input.value) input.value = text;
        }
        if (atBottom()) scrollDown();
    }

    $("att-btn").addEventListener("click", () => $<HTMLInputElement>("att-file").click());
    $<HTMLInputElement>("att-file").addEventListener("change", (e) => {
        const el = e.target as HTMLInputElement;
        const file = el.files?.[0];
        if (file) attach(file);
        el.value = "";
    });
    $("att-x").addEventListener("click", () => {
        detach();
        input.focus();
    });
    // dropped anywhere on the window (never opened in it)
    const veil = $("drop-veil");
    let dragDepth = 0;
    const hasFiles = (e: DragEvent): boolean => !!e.dataTransfer?.types.includes("Files");
    document.addEventListener("dragenter", (e) => {
        if (!hasFiles(e)) return;
        dragDepth++;
        veil.hidden = false;
    });
    document.addEventListener("dragleave", () => {
        dragDepth = Math.max(0, dragDepth - 1);
        if (!dragDepth) veil.hidden = true;
    });
    document.addEventListener("dragover", (e) => {
        e.preventDefault();
        if (e.dataTransfer) e.dataTransfer.dropEffect = hasFiles(e) ? "copy" : "none";
    });
    document.addEventListener("drop", (e) => {
        e.preventDefault();
        dragDepth = 0;
        veil.hidden = true;
        const file = e.dataTransfer?.files[0];
        if (file) attach(file);
    });
    // a screenshot on the clipboard (⌘⇧⌃4), pasted
    document.addEventListener("paste", (e) => {
        const file = Array.from(e.clipboardData?.files ?? []).find((f) => f.type.startsWith("image/"));
        if (!file) return;
        e.preventDefault();
        attach(file);
    });

    $<HTMLFormElement>("send").addEventListener("submit", (e) => {
        e.preventDefault();
        const text = input.value.trim();
        const a = attached;
        if (!text && !a) return;
        input.value = "";
        if (daySelect.value !== today) void loadDays(today);
        if (a) {
            attached = null;
            $("attach").hidden = true;
            void sendAttached(a, text);
            return;
        }
        void chat.send(text, "pet");
    });
    input.addEventListener("keydown", (e) => {
        // Enter that picks an input-method candidate must not send
        if ((e.isComposing || e.keyCode === 229) && e.key === "Enter") e.preventDefault();
    });

    void loadDays();
    input.focus();
}

// ---------- settings ----------

function setupSettings(): void {
    $("settings").hidden = false;
    document.title = "对话设置 · 弗洛洛";
    const isMac = navigator.platform.toLowerCase().includes("mac");
    let current: ChatStatus | null = null;

    // ---- whose models: 「我在香港」 and the provider ----
    const providers = $("providers");
    for (const p of PROVIDERS) {
        const label = document.createElement("label");
        label.className = "row model provider";
        label.dataset["provider"] = p.id;
        label.innerHTML = `<input type="radio" name="provider" value="${p.id}" /><span class="check"></span><span class="label"><span class="name"></span><span class="note"></span></span>`;
        label.querySelector(".name")!.textContent = p.label;
        label.querySelector(".note")!.textContent = p.note;
        label.querySelector("input")!.addEventListener("change", () => void chat.setSettings({ provider: p.id }).then(render));
        providers.appendChild(label);
    }
    $<HTMLInputElement>("in-hk").addEventListener("change", (e) => void chat.setSettings({ inHongKong: (e.target as HTMLInputElement).checked }).then(render));

    // ---- models: the lists of whichever provider is in use (the other provider's choices are kept for later) ----
    const models = $("models");
    const memoryModel = $<HTMLSelectElement>("memory-model");
    const judgeSelect = $<HTMLSelectElement>("judge-model");
    let listed: ProviderId | null = null;
    const set = (patch: ChatSettingsPatch): void => void chat.setSettings(patch).then(render);
    function fillModels(provider: ProviderId): void {
        if (listed === provider) return;
        listed = provider;
        models.replaceChildren();
        const chatModels = provider === "bailian" ? BAILIAN_CHAT_MODELS : CHAT_MODELS;
        for (const m of chatModels) {
            const label = document.createElement("label");
            label.className = "row model";
            label.innerHTML = `<input type="radio" name="model" value="${m.id}" /><span class="check"></span><span class="label"><span class="name"></span><span class="note"></span></span>`;
            label.querySelector(".name")!.textContent = m.label;
            label.querySelector(".note")!.textContent = m.note;
            label.querySelector("input")!.addEventListener("change", () =>
                set(provider === "bailian" ? { bailian: { model: m.id as (typeof BAILIAN_CHAT_MODELS)[number]["id"] } } : { model: m.id })
            );
            models.appendChild(label);
        }
        memoryModel.replaceChildren(...(provider === "bailian" ? BAILIAN_MEMORY_MODELS : MEMORY_MODELS).map((m) => new Option(m.label.replace("（推荐）", ""), m.id)));
        judgeSelect.replaceChildren(
            ...(provider === "bailian" ? BAILIAN_JUDGE_MODELS : JUDGE_MODELS).map((m) => new Option(m.id === "off" ? "不先想" : m.label.replace("Claude ", "").replace("（推荐）", ""), m.id))
        );
    }
    memoryModel.addEventListener("change", () => {
        if (listed === "bailian") {
            const id = BAILIAN_MEMORY_MODELS.find((m) => m.id === memoryModel.value)?.id;
            if (id) set({ bailian: { memoryModel: id } });
        } else {
            const id = MEMORY_MODELS.find((m) => m.id === memoryModel.value)?.id;
            if (id) set({ memoryModel: id });
        }
    });
    judgeSelect.addEventListener("change", () => {
        if (listed === "bailian") {
            const id = BAILIAN_JUDGE_MODELS.find((m) => m.id === judgeSelect.value)?.id;
            if (id) set({ bailian: { judge: id } });
        } else {
            const id = JUDGE_MODELS.find((m) => m.id === judgeSelect.value)?.id;
            if (id) set({ proactiveJudge: id });
        }
    });

    // ---- her lines from the game: which file, if any ----
    const herLines = $<HTMLSelectElement>("her-lines");
    herLines.replaceChildren(...HER_LINES.map((h) => new Option(h.label, h.id)));
    herLines.addEventListener("change", () => {
        const id = HER_LINES.find((h) => h.id === herLines.value)?.id;
        if (id) set({ herLines: id });
    });

    /** What a key's status line says */
    function keyText(info: KeyInfo, provider: ProviderId, s: ChatStatus): string {
        const using = s.provider === provider;
        if (provider === "claude" && s.settings.inHongKong) return info.has ? "已保存；「我在香港」开着，现在不用" : "「我在香港」开着，现在不用";
        if (info.source === "saved") return using ? "已保存，正在用" : "已保存";
        if (info.source === "env") return `正在用环境变量 ${provider === "bailian" ? "DASHSCOPE_API_KEY" : "ANTHROPIC_API_KEY"} 里的密钥`;
        return using ? "还没有填：填好之前，她只会说本地的几句台词" : "还没有填";
    }

    function render(s: ChatStatus): void {
        current = s;
        const used = effectiveChatSettings(s.settings);
        fillModels(s.provider);
        // whose models
        $<HTMLInputElement>("in-hk").checked = s.settings.inHongKong;
        $("hk-note").textContent = s.settings.inHongKong
            ? "开着：完全不调用 Claude（人在香港、中国大陆时 Anthropic 不让用），聊天、整理记忆、上网都用阿里云百炼；以后加上的「她自己点电脑」也不会用。回去以后关上就行。"
            : "到了香港或中国大陆就打开：完全不调用 Claude，全部换成阿里云百炼。";
        for (const row of Array.from(providers.querySelectorAll<HTMLElement>(".provider"))) {
            const id = row.dataset["provider"] as ProviderId;
            const input = row.querySelector("input")!;
            input.checked = id === s.provider;
            const locked = id === "claude" && s.settings.inHongKong;
            input.disabled = locked;
            row.classList.toggle("locked", locked);
        }
        // keys
        presence($("settings-sub"), s);
        const keyStatus = $("key-status");
        const bailianStatus = $("bailian-key-status");
        if (s.keySource === "fake") {
            keyStatus.className = bailianStatus.className = "note ok";
            keyStatus.textContent = bailianStatus.textContent = "测试模式：用的是写好的假回复，不调用 Claude 和百炼。";
        } else {
            keyStatus.className = "note " + (s.keys.claude.has ? "ok" : s.provider === "claude" ? "warn" : "dim");
            keyStatus.textContent = keyText(s.keys.claude, "claude", s);
            bailianStatus.className = "note " + (s.keys.bailian.has ? "ok" : s.provider === "bailian" ? "warn" : "dim");
            bailianStatus.textContent = keyText(s.keys.bailian, "bailian", s);
        }
        $("clear-key").hidden = s.keys.claude.source !== "saved";
        $("clear-bailian-key").hidden = s.keys.bailian.source !== "saved";
        $("key-group-claude").classList.toggle("inactive", s.provider !== "claude");
        $("key-group-bailian").classList.toggle("inactive", s.provider !== "bailian");
        $<HTMLInputElement>("key").disabled = $<HTMLButtonElement>("save-key").disabled = s.settings.inHongKong;
        // models
        for (const input of Array.from(models.querySelectorAll<HTMLInputElement>("input"))) input.checked = input.value === used.model;
        memoryModel.value = used.memoryModel;
        $("memory-model-note").textContent = [...MEMORY_MODELS, ...BAILIAN_MEMORY_MODELS].find((m) => m.id === used.memoryModel)?.note ?? "";
        $<HTMLInputElement>("proactive").checked = s.settings.proactive;
        const hotkey = $<HTMLInputElement>("hotkey");
        if (document.activeElement !== hotkey) hotkey.value = prettyHotkey(s.settings.hotkey, isMac);
        const hk = $("hotkey-msg");
        hk.className = "msgline " + (s.hotkeyOk ? "dim" : "warn");
        hk.textContent = s.hotkeyOk ? "" : "这个快捷键被别的软件占用了，换一个吧。";
        const budget = $<HTMLInputElement>("budget");
        if (document.activeElement !== budget) budget.value = String(s.settings.dailyBudgetUsd);
        $("spend").textContent = `今天 $${s.todayUsd.toFixed(2)} · 本月 $${s.monthUsd.toFixed(2)}（按官方价格估算）`;
        judgeSelect.value = used.proactiveJudge;
        $("judge-note").textContent = judgeNote(s);
        herLines.value = s.settings.herLines;
        $("her-lines-note").textContent = herLinesNote(s);
        renderSpend($<HTMLTableElement>("spend-detail"), s);
    }

    $("open-rights").addEventListener("click", () => chat.openWindow("rights"));

    // ---- keys ----
    for (const [provider, ids] of [
        ["claude", { input: "key", save: "save-key", clear: "clear-key", msg: "key-msg" }],
        ["bailian", { input: "bailian-key", save: "save-bailian-key", clear: "clear-bailian-key", msg: "bailian-key-msg" }]
    ] as const) {
        const input = $<HTMLInputElement>(ids.input);
        const msg = $(ids.msg);
        $(ids.save).addEventListener("click", async () => {
            const key = input.value.trim();
            if (!key) return;
            msg.className = "msgline dim";
            msg.textContent = "正在验证……";
            const r = await chat.setKey(key, provider);
            msg.className = "msgline " + (r.ok ? "ok" : "warn");
            msg.textContent = r.message;
            if (r.ok) input.value = "";
            render(await chat.status());
        });
        input.addEventListener("keydown", (e) => {
            if (e.key === "Enter") $(ids.save).click();
        });
        $(ids.clear).addEventListener("click", async () => {
            render(await chat.clearKey(provider));
            msg.className = "msgline dim";
            msg.textContent = "已删除。";
        });
    }

    // ---- speaking ----
    $<HTMLInputElement>("proactive").addEventListener("change", (e) => {
        void chat.setSettings({ proactive: (e.target as HTMLInputElement).checked }).then(render);
    });
    const hotkey = $<HTMLInputElement>("hotkey");
    hotkey.addEventListener("focus", () => {
        hotkey.value = "按下新的组合键……（Esc 取消）";
    });
    hotkey.addEventListener("blur", () => {
        if (current) hotkey.value = prettyHotkey(current.settings.hotkey, isMac);
    });
    hotkey.addEventListener("keydown", (e) => {
        e.preventDefault();
        if (e.key === "Escape") return hotkey.blur();
        const accel = acceleratorFrom(e, isMac);
        if (!accel) return;
        hotkey.blur();
        void chat.setSettings({ hotkey: accel }).then(render);
    });

    // ---- budget ----
    $<HTMLInputElement>("budget").addEventListener("change", (e) => {
        const v = Number((e.target as HTMLInputElement).value);
        if (Number.isFinite(v) && v >= 0) void chat.setSettings({ dailyBudgetUsd: v }).then(render);
    });

    // ---- memory ----
    $("open-memory-2").addEventListener("click", () => chat.openMemory());
    $("consolidate").addEventListener("click", async () => {
        const msg = $("memory-msg");
        msg.className = "msgline dim";
        msg.textContent = "正在整理……";
        await chat.consolidate();
        msg.textContent = "整理好了（没有新对话时不会改动）。";
        render(await chat.status());
    });

    chat.onStatus(render);
    void chat.status().then(render);

    // ---- listening shortcut (a voice setting, shown here next to the other shortcut) ----
    const voice = window.companion.voice;
    const listenHotkey = $<HTMLInputElement>("listen-hotkey");
    let voiceStatus: VoiceStatus | null = null;
    const renderListen = (s: VoiceStatus): void => {
        voiceStatus = s;
        if (document.activeElement !== listenHotkey) listenHotkey.value = s.settings.listenHotkey ? prettyHotkey(s.settings.listenHotkey, isMac) : "（未设置）";
        const msg = $("listen-hotkey-msg");
        msg.className = "msgline " + (s.listenHotkeyOk === false ? "warn" : "dim");
        msg.textContent = s.listenHotkeyOk === false ? "开口说话的快捷键被别的软件占用了，换一个吧。" : "";
        voiceLanguage.value = s.settings.language;
        $("voice-language-note").textContent =
            s.settings.language === "en" && (s.state === "installing" || s.state === "not-installed")
                ? s.state === "installing"
                    ? "（正在下载英文声音……）"
                    : "（英文声音还没下载）"
                : "";
        listenEnd.value = s.settings.listenEnd;
        $("listen-end-note").textContent =
            s.settings.listenEnd === "press"
                ? "说完再按一次快捷键或点一下麦克风才发出去，中间停多久都不会被打断"
                : "说完停一会儿就自动发出去，不用再按";
        $("listen-pause-row").style.display = s.settings.listenEnd === "pause" ? "" : "none";
        if (!LISTEN_PAUSES.includes(s.settings.listenPause) && !listenPause.querySelector(`option[value="${s.settings.listenPause}"]`)) {
            listenPause.append(new Option(`${s.settings.listenPause} 秒`, String(s.settings.listenPause)));
        }
        listenPause.value = String(s.settings.listenPause);
        if (document.activeElement !== sttWords) sttWords.value = s.settings.sttWords;
    };
    // ---- names she should spell right in what she hears ----
    const sttWords = $<HTMLTextAreaElement>("stt-words");
    sttWords.maxLength = STT_WORDS_MAX;
    $("stt-built-in").textContent = `已经认得：${STT_BUILT_IN_WORDS.join("、")}。`;
    let wordsTimer: number | undefined;
    const saveWords = (): void => {
        window.clearTimeout(wordsTimer);
        if (voiceStatus && sttWords.value === voiceStatus.settings.sttWords) return;
        void voice.setSettings({ sttWords: sttWords.value }).then(renderListen);
    };
    sttWords.addEventListener("input", () => {
        window.clearTimeout(wordsTimer);
        wordsTimer = window.setTimeout(saveWords, 800);
    });
    sttWords.addEventListener("change", saveWords);
    const voiceLanguage = $<HTMLSelectElement>("voice-language");
    for (const l of VOICE_LANGUAGES) voiceLanguage.append(new Option(l.label, l.value));
    voiceLanguage.addEventListener("change", () => {
        void voice.setSettings({ language: voiceLanguage.value === "en" ? "en" : "zh" }).then(renderListen);
    });
    const listenEnd = $<HTMLSelectElement>("listen-end");
    const listenPause = $<HTMLSelectElement>("listen-pause");
    for (const sec of LISTEN_PAUSES) listenPause.append(new Option(`${sec} 秒`, String(sec)));
    listenEnd.addEventListener("change", () => {
        void voice.setSettings({ listenEnd: listenEnd.value === "pause" ? "pause" : "press" }).then(renderListen);
    });
    listenPause.addEventListener("change", () => {
        void voice.setSettings({ listenPause: Number(listenPause.value) }).then(renderListen);
    });
    listenHotkey.addEventListener("focus", () => {
        listenHotkey.value = "按下新的组合键……（Esc 取消）";
    });
    listenHotkey.addEventListener("blur", () => {
        if (voiceStatus) renderListen(voiceStatus);
    });
    listenHotkey.addEventListener("keydown", (e) => {
        e.preventDefault();
        if (e.key === "Escape") return listenHotkey.blur();
        const accel = acceleratorFrom(e, isMac);
        if (!accel) return;
        listenHotkey.blur();
        void voice.setSettings({ listenHotkey: accel }).then(renderListen);
    });
    voice.onStatus(renderListen);
    void voice.getStatus().then(renderListen);

    setupHearing();
    setupPresetSettings();
}

/** 「预设语音」: her pre-made lines on or off, a word of her own after some, the recordings and making the missing ones */
function setupPresetSettings(): void {
    const presets = window.companion.presets;
    const on = $<HTMLInputElement>("presets-on");
    const follow = $<HTMLInputElement>("presets-follow");
    const perDay = $<HTMLInputElement>("presets-per-day");
    const generate = $<HTMLSelectElement>("presets-generate");
    const mumble = $<HTMLSelectElement>("presets-mumble");
    const start = $<HTMLButtonElement>("presets-start");
    let last: PresetStatus | null = null;
    const mb = (bytes: number): string => (bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${Math.max(0, bytes / 1e6).toFixed(bytes < 1e7 ? 1 : 0)} MB`);
    function render(s: PresetStatus): void {
        last = s;
        on.checked = s.settings.enabled;
        follow.checked = s.settings.followUps;
        follow.disabled = !s.settings.enabled;
        // (not while you are typing in it)
        if (document.activeElement !== perDay) perDay.value = String(s.settings.followUpsPerDay);
        perDay.disabled = !s.settings.enabled || !s.settings.followUps;
        mumble.value = s.settings.mumble;
        mumble.disabled = !s.settings.enabled;
        generate.value = s.settings.generate;
        const missing = s.clips - s.ready - s.failed;
        $("presets-count").textContent =
            (s.language === "en" ? "英文：" : "") +
            `${s.lines} 句台词，${s.ready}/${s.clips} 段录音，${mb(s.bytes)}` +
            (missing > 0 ? `；还缺 ${missing} 段（先用她的实时语音说，语音没开就只出字）` : "") +
            (s.failed > 0 ? `；${s.failed} 段你标了没念好，等着重做` : "");
        const table = $<HTMLTableElement>("presets-groups");
        table.replaceChildren();
        for (const g of s.groups) {
            const tr = table.insertRow();
            if (g.ready < g.lines) tr.className = "short";
            const a = tr.insertCell();
            a.textContent = g.label;
            const b = tr.insertCell();
            b.className = "num";
            b.textContent = g.ready < g.lines ? `${g.ready}/${g.lines} 句有录音` : `${g.lines} 句`;
        }
        const m = s.making;
        const making = $("presets-making");
        if (m.state === "running") making.textContent = `正在补：「${m.current ?? ""}」，还剩 ${m.left} 段${m.done ? `，这次补了 ${m.done} 段` : ""}`;
        else if (m.left === 0) making.textContent = "都录好了";
        else making.textContent = `还剩 ${m.left} 段 · ${m.why}`;
        const busy = m.state === "running" || (m.state === "waiting" && m.why === "马上开始");
        start.textContent = busy ? "暂停" : "开始补";
        start.disabled = m.left === 0 && !busy;
    }
    on.addEventListener("change", () => void presets.set({ enabled: on.checked }).then(render));
    follow.addEventListener("change", () => void presets.set({ followUps: follow.checked }).then(render));
    perDay.addEventListener("change", () => {
        const n = Number(perDay.value);
        if (Number.isFinite(n) && perDay.value.trim() !== "") void presets.set({ followUpsPerDay: n }).then(render);
        else if (last) perDay.value = String(last.settings.followUpsPerDay);
    });
    generate.addEventListener("change", () => void presets.set({ generate: generate.value as PresetGenerate }).then(render));
    mumble.addEventListener("change", () => void presets.set({ mumble: mumble.value as MumbleOften }).then(render));
    start.addEventListener("click", () => {
        const running = last?.making.state === "running" || (last?.making.state === "waiting" && last.making.why === "马上开始");
        void presets.make(running ? "pause" : "start").then(render);
    });
    $("presets-folder").addEventListener("click", () => presets.openFolder());
    presets.onStatus(render);
    void presets.status().then(render);
    // what is being made changes on its own: look again now and then while the window is open
    window.setInterval(() => void presets.status().then(render), 5000);
}

if (location.hash !== "#snooze") setupProfile();
/** "Opus 5.5" from "claude-opus-5-5", "Qwen3.7-Plus" from "qwen3.7-plus" */
const shortModel = (id: ModelId): string => shortModelName(id);

/** Cheapest first, by price per token (to tell whether thinking it over first saves anything) */
const PRICE_RANK: Record<ModelId, number> = {
    "qwen3.7-flash": 0,
    "claude-haiku-5-5": 1,
    "qwen3.7-plus": 2,
    "claude-sonnet-5-5": 3,
    "kimi-k3.1-pro": 3,
    "claude-opus-5-5": 4,
    "claude-fable-5-2": 5
};

/** The line under 「开口前先想一想」: what the choice costs, and whether it does anything with the chat model chosen */
/** Whether the picked file of her lines is there: without it nothing is sent */
function herLinesNote(s: ChatStatus): string {
    const choice = s.settings.herLines;
    const file = HER_LINES.find((h) => h.id === choice)?.file;
    if (choice === "off" || !file) return "现在不带。";
    return s.herLinesKept[choice] ? `现在带的是「${file}」。` : `「游戏原文」里还没有「${file}」，现在什么都没带。`;
}

function judgeNote(s: ChatStatus): string {
    const used = effectiveChatSettings(s.settings);
    const j = used.proactiveJudge;
    const note = [...JUDGE_MODELS, ...BAILIAN_JUDGE_MODELS].find((m) => m.id === j)?.note ?? "";
    if (j !== "off" && PRICE_RANK[j] >= PRICE_RANK[used.model]) return `${note}聊天模型不比它贵，所以现在这一步不起作用。`;
    return note;
}

/** Today's spending by purpose: what it was for, how many calls, which models, how much */
function renderSpend(table: HTMLTableElement, s: ChatStatus): void {
    table.replaceChildren();
    const row = (cells: { text: string; cls?: string }[], title?: string, cls?: string): void => {
        const tr = table.insertRow();
        if (cls) tr.className = cls;
        if (title) tr.title = title;
        for (const c of cells) {
            const td = tr.insertCell();
            td.textContent = c.text;
            if (c.cls) td.className = c.cls;
        }
    };
    const n = (v: number): string => v.toLocaleString("en-US");
    for (const line of s.todaySpend) {
        const label = SPEND_PURPOSES.find((p) => p.id === line.purpose)?.label ?? line.purpose;
        const models = Object.entries(line.models)
            .filter(([, c]) => (c ?? 0) > 0)
            .map(([id, c]) => (Object.keys(line.models).length > 1 ? `${shortModel(id as ModelId)}×${c}` : shortModel(id as ModelId)))
            .join("、");
        const t = line.tokens;
        row(
            [{ text: label }, { text: `${line.calls} 次`, cls: "num" }, { text: models, cls: "model" }, { text: `$${line.usd.toFixed(2)}`, cls: "usd" }],
            `输入 ${n(t.input)} · 写缓存 ${n(t.cacheWrite)} · 读缓存 ${n(t.cacheRead)} · 输出 ${n(t.output)} token`
        );
    }
    // money spent today before the ledger kept purposes (the day this version was installed)
    const rest = s.todayUsd - s.todaySpend.reduce((sum, l) => sum + l.usd, 0);
    if (rest >= 0.005) row([{ text: "更新前，没分用途" }, { text: "", cls: "num" }, { text: "", cls: "model" }, { text: `$${rest.toFixed(2)}`, cls: "usd" }], undefined, "old");
    if (!table.rows.length) {
        const td = table.insertRow().insertCell();
        td.className = "empty-line";
        td.textContent = "今天还没花钱。";
    }
}

if (location.hash === "#settings") setupSettings();
else if (location.hash === "#rights") setupRights();
else if (location.hash === "#eyes") setupEyes();
else if (location.hash === "#snooze") setupSnooze();
else setupHistory();
