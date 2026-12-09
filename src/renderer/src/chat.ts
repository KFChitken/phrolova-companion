// The chat history window (#history), the chat settings window (#settings), her rights (#rights) and the bedtime
// snooze bar (#snooze).
import type { CompanionApi } from "../../preload/index";
import { CHAT_MODELS, type ChatEvent, type ChatStatus, JUDGE_MODELS, type LogEntry, MEMORY_MODELS, type ModelId, SPEND_PURPOSES } from "../../shared/chat";
import { LISTEN_PAUSES, STT_BUILT_IN_WORDS, STT_WORDS_MAX, type VoiceStatus } from "../../shared/voice";
import { acceleratorFrom, prettyHotkey } from "./hotkey";
import type { ProfileView, SeenLink } from "../../shared/life";
import { setupEyes } from "./eyes";
import { setupHearing } from "./hearing";
import { setupRights, setupSnooze, showAvatar } from "./rights";

declare global {
    interface Window {
        companion: CompanionApi;
    }
}

const chat = window.companion.chat;
const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

const pad = (n: number): string => String(n).padStart(2, "0");

const modelName = (id: string): string => CHAT_MODELS.find((m) => m.id === id)?.label.replace("（推荐）", "") ?? id;

/** "● 在线 · Claude Sonnet 5.5" under her name */
function presence(el: HTMLElement, s: ChatStatus, typing = false): void {
    el.textContent = "";
    const dot = document.createElement("span");
    dot.className = "dot" + (s.hasKey ? " on" : "");
    const text = typing
        ? "正在输入…"
        : s.keySource === "fake"
          ? "测试模式 · 假回复"
          : s.hasKey
            ? `在线 · ${modelName(s.settings.model)}`
            : "未连接 · 还没有填 API 密钥";
    el.append(dot, text);
}
/** Where a message was sent from, after its time: typed at the Mac says nothing */
const sourceNote = (source: string | undefined): string =>
    source === "voice" ? " · 语音" : source === "phone" ? " · 手机" : source === "call" ? " · 视频通话" : "";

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

    function addMessage(role: "user" | "her", text: string, meta: string): HTMLElement {
        log.querySelector(".empty")?.remove();
        const el = document.createElement("div");
        el.className = `msg ${role}`;
        const t = document.createElement("div");
        t.className = "text";
        t.textContent = text;
        const m = document.createElement("div");
        m.className = "meta";
        m.textContent = meta;
        el.append(t, m);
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
        if (e.role === "user") addMessage("user", e.text, clock(e.t) + sourceNote(e.source));
        else if (e.role === "assistant") {
            const notes = [clock(e.t), e.proactive ? "她主动说的" : "", e.interrupted ? "被打断" : ""].filter(Boolean);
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
        if (e.type === "user") addMessage("user", e.text, clock(now) + sourceNote(e.source));
        else if (e.type === "start") {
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
    $<HTMLFormElement>("send").addEventListener("submit", (e) => {
        e.preventDefault();
        const text = input.value.trim();
        if (!text) return;
        input.value = "";
        if (daySelect.value !== today) void loadDays(today);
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

    const models = $("models");
    for (const m of CHAT_MODELS) {
        const label = document.createElement("label");
        label.className = "row model";
        label.innerHTML = `<input type="radio" name="model" value="${m.id}" /><span class="check"></span><span class="label"><span class="name"></span><span class="note"></span></span>`;
        label.querySelector(".name")!.textContent = m.label;
        label.querySelector(".note")!.textContent = m.note;
        label.querySelector("input")!.addEventListener("change", () => void chat.setSettings({ model: m.id }).then(render));
        models.appendChild(label);
    }

    const memoryModel = $<HTMLSelectElement>("memory-model");
    for (const m of MEMORY_MODELS) {
        const o = document.createElement("option");
        o.value = m.id;
        o.textContent = m.label.replace("（推荐）", "");
        memoryModel.appendChild(o);
    }
    memoryModel.addEventListener("change", () => {
        const id = MEMORY_MODELS.find((m) => m.id === memoryModel.value)?.id;
        if (id) void chat.setSettings({ memoryModel: id }).then(render);
    });

    const judgeSelect = $<HTMLSelectElement>("judge-model");
    for (const m of JUDGE_MODELS) judgeSelect.appendChild(new Option(m.id === "off" ? "不先想" : m.label.replace("Claude ", ""), m.id));
    judgeSelect.addEventListener("change", () => {
        const id = JUDGE_MODELS.find((m) => m.id === judgeSelect.value)?.id;
        if (id) void chat.setSettings({ proactiveJudge: id }).then(render);
    });

    function render(s: ChatStatus): void {
        current = s;
        memoryModel.value = s.settings.memoryModel;
        $("memory-model-note").textContent = MEMORY_MODELS.find((m) => m.id === s.settings.memoryModel)?.note ?? "";
        presence($("settings-sub"), s);
        const keyStatus = $("key-status");
        keyStatus.className = "label " + (s.hasKey ? "ok" : "warn");
        keyStatus.textContent =
            s.keySource === "saved"
                ? "已保存密钥，可以聊天了。"
                : s.keySource === "env"
                  ? "正在使用环境变量 ANTHROPIC_API_KEY 里的密钥。"
                  : s.keySource === "fake"
                    ? "测试模式：用的是写好的假回复，不调用 Claude。"
                    : "还没有填密钥：填好之前，她只会说本地的几句台词。";
        $("clear-key").hidden = s.keySource !== "saved";
        for (const input of Array.from(models.querySelectorAll<HTMLInputElement>("input"))) input.checked = input.value === s.settings.model;
        $<HTMLInputElement>("proactive").checked = s.settings.proactive;
        const hotkey = $<HTMLInputElement>("hotkey");
        if (document.activeElement !== hotkey) hotkey.value = prettyHotkey(s.settings.hotkey, isMac);
        const hk = $("hotkey-msg");
        hk.className = "msgline " + (s.hotkeyOk ? "dim" : "warn");
        hk.textContent = s.hotkeyOk ? "" : "这个快捷键被别的软件占用了，换一个吧。";
        const budget = $<HTMLInputElement>("budget");
        if (document.activeElement !== budget) budget.value = String(s.settings.dailyBudgetUsd);
        $("spend").textContent = `今天 $${s.todayUsd.toFixed(2)} · 本月 $${s.monthUsd.toFixed(2)}（按官方价格估算）`;
        judgeSelect.value = s.settings.proactiveJudge;
        $("judge-note").textContent = judgeNote(s);
        renderSpend($<HTMLTableElement>("spend-detail"), s);
    }

    $("open-rights").addEventListener("click", () => chat.openWindow("rights"));

    // ---- key ----
    const keyInput = $<HTMLInputElement>("key");
    const keyMsg = $("key-msg");
    $("save-key").addEventListener("click", async () => {
        const key = keyInput.value.trim();
        if (!key) return;
        keyMsg.className = "msgline dim";
        keyMsg.textContent = "正在验证……";
        const r = await chat.setKey(key);
        keyMsg.className = "msgline " + (r.ok ? "ok" : "warn");
        keyMsg.textContent = r.message;
        if (r.ok) keyInput.value = "";
        render(await chat.status());
    });
    keyInput.addEventListener("keydown", (e) => {
        if (e.key === "Enter") $("save-key").click();
    });
    $("clear-key").addEventListener("click", async () => {
        render(await chat.clearKey());
        keyMsg.className = "msgline dim";
        keyMsg.textContent = "已删除。";
    });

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
}

if (location.hash !== "#snooze") setupProfile();
/** "Opus 5.5" from "claude-opus-5-5" */
function shortModel(id: ModelId): string {
    const m = /^claude-(\w+)-(\d+)-(\d+)$/.exec(id);
    return m ? `${m[1]![0]!.toUpperCase()}${m[1]!.slice(1)} ${m[2]}.${m[3]}` : id;
}

const PRICE_RANK: Record<ModelId, number> = { "claude-haiku-5-5": 0, "claude-sonnet-5-5": 1, "claude-opus-5-5": 2, "claude-fable-5-2": 3 };

/** The line under 「开口前先想一想」: what the choice costs, and whether it does anything with the chat model chosen */
function judgeNote(s: ChatStatus): string {
    const j = s.settings.proactiveJudge;
    const note = JUDGE_MODELS.find((m) => m.id === j)?.note ?? "";
    if (j !== "off" && PRICE_RANK[j] >= PRICE_RANK[s.settings.model]) return `${note}聊天模型不比它贵，所以现在这一步不起作用。`;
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
