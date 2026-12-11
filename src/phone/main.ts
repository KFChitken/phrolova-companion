// The phone page: pair once with the six-digit code, then chat with her like in the Mac's chat window.
// Her replies stream in sentence by sentence; her voice and voice messages go through the Mac's voice
// service. When the Mac can't be reached, the last messages stay readable and the page keeps trying.
import "./style.css";

import type { ChatEvent, LogEntry } from "../shared/chat";
import { cleanHeard, type EndBy, heardVoice, type HeardVoice, inSpokenLanguage, userEmotionFrom } from "../shared/listen";
import { deviceNameFrom, type HistoryDayResponse, type HistoryResponse, type PairResponse, type PhoneStatus } from "../shared/phone";
import type { LifeNotice } from "../shared/life";
import { setupNotify } from "./notify";
import { OfflineChat } from "./offline";
import { fileKind, type GiveResult } from "../shared/sense";
import { toSpeakText } from "../main/chat/text";
import { Listener, type ListenOutcome, type ListenPhase } from "../renderer/src/voice/listen";
import { VoicePlayer } from "../renderer/src/voice/player";
import { shrinkPicture, toBase64 } from "../renderer/src/picture";
import { api, ApiError, auth, readEvents } from "./api";
import { callPause, callSharpness, PhoneCall, setCallPause, setCallSharpness } from "./call";
import { microphoneOn, preferPlayback } from "./session";

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const pad = (n: number): string => String(n).padStart(2, "0");
const clock = (iso: string): string => {
    const d = new Date(iso);
    return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
};
const sourceNote = (source: string | undefined, offline?: boolean): string =>
    offline ? " · Mac 不在时" : source === "voice" ? " · 语音" : source === "phone" ? " · 手机" : source === "call" ? " · 视频通话" : "";

const READ_KEY = "phrolova.phone.readAloud";
const AVATAR_KEY = "phrolova.phone.avatar";
const CACHE_KEY = "phrolova.phone.cache";
/** Her bag is fetched again this long after the Mac's last reply (so the phone has the conversation as it is) */
const PACK_AFTER_REPLY_MS = 8000;
/** …and at least this often while the Mac is there */
const PACK_EVERY_MS = 60 * 60_000;
/** No data (not even the keep-alive) for this long: the stream is dead, reconnect */
const STALE_MS = 40_000;
/** With "press again to send", someone may take a while to start */
const PRESS_NO_SPEECH_MS = 15_000;
/** A press shorter than this is a tap: the sentence ends on the next tap, not on letting go */
const TAP_MS = 300;

const isIos = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const standalone = (): boolean => matchMedia("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true;

// ---------- fitting the screen (the keyboard shrinks the visual viewport on iPhone) ----------

function fitViewport(): void {
    const vv = window.visualViewport;
    if (!vv) return;
    const fit = (): void => {
        document.documentElement.style.setProperty("--app-h", `${Math.round(vv.height)}px`);
        $("app").style.transform = vv.offsetTop ? `translateY(${vv.offsetTop}px)` : "";
    };
    vv.addEventListener("resize", fit);
    vv.addEventListener("scroll", fit);
    fit();
}

// ---------- her avatar ----------

/** Shows the avatar she picked on the Mac in every 「弗」 circle; null: the 「弗」 placeholder. Remembered for offline */
function showAvatar(key: string | null): void {
    if (key) localStorage.setItem(AVATAR_KEY, key);
    else localStorage.removeItem(AVATAR_KEY);
    for (const el of Array.from(document.querySelectorAll<HTMLElement>(".avatar"))) {
        if (el.dataset["key"] === (key ?? "")) continue;
        el.dataset["key"] = key ?? "";
        el.classList.remove("has-img");
        el.textContent = "弗";
        if (!key) continue;
        const img = new Image();
        img.alt = "";
        img.addEventListener("load", () => {
            if (el.dataset["key"] !== key) return;
            el.textContent = "";
            el.appendChild(img);
            el.classList.add("has-img");
        });
        img.src = `/avatar.png?v=${encodeURIComponent(key)}`;
    }
}

// ---------- pairing ----------

function showPair(message = ""): void {
    $("chat").hidden = true;
    closeSheet();
    $("pair").hidden = false;
    $("install-hint").hidden = !(isIos && !standalone());
    $("pair-msg").textContent = message;
}

function setupPairing(onPaired: () => void): void {
    const input = $<HTMLInputElement>("pair-code");
    const btn = $<HTMLButtonElement>("pair-btn");
    input.addEventListener("input", () => {
        const digits = input.value.replace(/\D/g, "").slice(0, 6);
        input.value = digits.length > 3 ? `${digits.slice(0, 3)} ${digits.slice(3)}` : digits;
        $("pair-msg").textContent = "";
    });
    $<HTMLFormElement>("pair-form").addEventListener("submit", (e) => {
        e.preventDefault();
        const code = input.value.replace(/\D/g, "");
        if (code.length !== 6) {
            $("pair-msg").textContent = "是 6 位数字";
            return;
        }
        btn.disabled = true;
        api<PairResponse>("/api/pair", { code, name: deviceNameFrom(navigator.userAgent) })
            .then((r) => {
                auth.save(r);
                input.value = "";
                onPaired();
            })
            .catch((err: unknown) => {
                const e = err instanceof ApiError ? err : new ApiError(0, "offline");
                $("pair-msg").textContent =
                    e.status === 403
                        ? "数字不对，再看一眼 Mac 上的"
                        : e.status === 409
                          ? "Mac 上还没有显示配对码（或已经过期），先在 Mac 上点「配对新手机」"
                          : e.status === 429
                            ? "试得太多了，等一分钟再试"
                            : "连不上 Mac：确认手机上的 Tailscale 开着，Mac 上「手机能找到她」也开着";
            })
            .finally(() => (btn.disabled = false));
    });
}

// ---------- the chat ----------

interface Cache {
    day: string;
    entries: LogEntry[];
}

/** A card under her words for a link she shared: title and site; opens in Safari */
function linkCard(link: { title: string; url: string; source: string }): HTMLElement {
    const card = document.createElement("a");
    card.className = "link-card";
    card.target = "_blank";
    card.rel = "noopener noreferrer";
    let host = "";
    try {
        const u = new URL(link.url);
        // only web pages: a card never opens anything else
        if (u.protocol === "https:" || u.protocol === "http:") card.href = u.href;
        host = u.hostname.replace(/^www\./, "");
    } catch {
        host = "";
    }
    const icon = document.createElement("span");
    icon.className = "lc-icon";
    icon.textContent = "↗";
    const body = document.createElement("span");
    body.className = "lc-body";
    const title = document.createElement("span");
    title.className = "lc-title";
    title.textContent = link.title || host || link.url;
    const source = document.createElement("span");
    source.className = "lc-source";
    source.textContent = [link.source, host].filter((v, i, a) => v && a.indexOf(v) === i).join(" · ");
    body.append(title, source);
    card.append(icon, body);
    return card;
}

function setupChat(): { start: () => void; stop: () => void } {
    const log = $("log");
    const input = $<HTMLInputElement>("text");
    const sendBtn = $<HTMLButtonElement>("send-btn");
    const form = $<HTMLFormElement>("send");
    const mic = $<HTMLButtonElement>("mic");
    const readBtn = $<HTMLButtonElement>("read-aloud");
    const readToggle = $<HTMLInputElement>("read-toggle");
    const callBtn = $<HTMLButtonElement>("call-btn");
    const notify = setupNotify((m, ms) => toast(m, ms));
    /** Talking here while the Mac is away */
    const offline = new OfflineChat();
    /** Her reply being written on the phone (the Mac is away) */
    let offlineBusy: AbortController | null = null;
    /** The last try to reach the Mac failed (or the stream ended): the phone may talk to her on its own */
    let macAway = false;
    let packTimer: number | undefined;
    let syncTimer: number | undefined;

    let status: PhoneStatus | null = null;
    let online = false;
    let connecting = false;
    let today = "";
    let viewing = ""; // the day shown; "" = today
    let days: string[] = [];
    /** The turn she is answering right now, if any */
    let activeTurn: number | null = null;
    /** Turns that started from this phone (read aloud when that is on) */
    const phoneTurns = new Set<number>();
    /** Her reply being written, per turn: the bubble and what to say aloud */
    const live = new Map<number, { el: HTMLElement; speak: string; emotion: string | undefined }>();
    /** Events that came in while the day's history was loading */
    let pending: ChatEvent[] | null = null;
    let lastRenderedUser: { text: string; at: number } | null = null;
    let conn: AbortController | null = null;
    let retry: number | undefined;
    let backoff = 1000;
    let lastDataAt = 0;
    let toastTimer: number | undefined;
    let lastPackAt = 0;
    let speakingEl: HTMLElement | null = null;
    let cacheTimer: number | undefined;
    /** Today's conversation as the phone knows it, kept for when the Mac can't be reached */
    let todayEntries: LogEntry[] = [];
    /** Her replies being written, for that copy (whatever day is shown) */
    const replies = new Map<number, { text: string; proactive: boolean; links?: NonNullable<LogEntry["links"]> }>();

    // ---- her voice ----
    const voice = new VoicePlayer();
    voice.setVolume(1);
    const voiceEndpoint = (): { url: string; token: string } | null =>
        online && status?.voice ? { url: "/api/voice", token: auth.token() ?? "" } : null;
    let readAloud = localStorage.getItem(READ_KEY) === "1";
    const unlock = (): void => {
        voice.unlock();
        // iOS: play even with the ring / silent switch on, like a video would (only once she is actually asked to speak)
        preferPlayback();
    };
    document.addEventListener("pointerdown", () => voice.unlock(), { once: true, capture: true });

    function setReadAloud(on: boolean): void {
        readAloud = on;
        localStorage.setItem(READ_KEY, on ? "1" : "0");
        readBtn.setAttribute("aria-pressed", String(on));
        readBtn.title = on ? "正在自动念她的回复（点一下关掉）" : "自动念她的回复";
        readToggle.checked = on;
        if (on) unlock();
        else voice.stop();
    }
    readBtn.addEventListener("click", () => setReadAloud(!readAloud));
    readToggle.addEventListener("change", () => setReadAloud(readToggle.checked));

    function markSpeaking(el: HTMLElement | null): void {
        speakingEl?.querySelector(".speak")?.classList.remove("on");
        speakingEl = el;
        el?.querySelector(".speak")?.classList.add("on");
    }

    /** The speaker button under one of her messages */
    function speakButton(el: HTMLElement, getText: () => { speak: string; emotion?: string }): void {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "speak";
        btn.textContent = "▶ 听";
        btn.addEventListener("click", () => {
            unlock();
            if (speakingEl === el && voice.speaking) {
                voice.stop();
                markSpeaking(null);
                return;
            }
            const { speak, emotion } = getText();
            if (!speak.trim()) return;
            voice.setEndpoint(voiceEndpoint());
            markSpeaking(el);
            const ok = voice.speak(speak, { emotion, onEnd: () => speakingEl === el && markSpeaking(null) });
            if (!ok) {
                markSpeaking(null);
                toast("她的声音现在用不了（Mac 上的「声音」可能没开）");
            }
        });
        el.querySelector(".meta")!.appendChild(btn);
    }

    // ---- the log ----
    const atBottom = (): boolean => log.scrollHeight - log.scrollTop - log.clientHeight < 60;
    const scrollDown = (): void => {
        log.scrollTop = log.scrollHeight;
    };

    /** `picture`: the name of a picture that came with it; `url`: the picture itself, when it was sent from this phone */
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
                img.addEventListener("load", () => scrollDown());
                box.appendChild(img);
                el.appendChild(box);
            } else {
                // the picture itself is not kept: only its name
                const tag = document.createElement("div");
                tag.className = "pic-tag";
                tag.textContent = `🖼 ${picture || "图片"}`;
                el.appendChild(tag);
            }
        }
        const m = document.createElement("div");
        m.className = "meta";
        const time = document.createElement("span");
        time.textContent = meta;
        m.appendChild(time);
        if (text || picture === undefined) {
            const t = document.createElement("div");
            t.className = "text";
            t.textContent = text;
            el.appendChild(t);
        }
        el.appendChild(m);
        log.appendChild(el);
        if (role === "user") lastRenderedUser = { text, at: Date.now() };
        return el;
    }

    function addEvent(text: string): HTMLElement {
        log.querySelector(".empty")?.remove();
        const el = document.createElement("div");
        el.className = "event";
        el.textContent = text;
        log.appendChild(el);
        return el;
    }

    /**
     * Something she tells you outside the chat. Her own words are in the chat already (the notice names their
     * turn); what she couldn't say comes as the app's words. At bedtime: 「再给我 15 分钟」.
     */
    function showNotice(n: LifeNotice): void {
        // a shared link is a card under her words; a bedtime she suggested is confirmed on the Mac
        if (viewing || n.kind === "share" || n.action === "rights") return;
        const snooze = n.action === "snooze" && !!status?.canSnooze;
        if (n.turnId !== undefined && !snooze) return;
        const follow = atBottom();
        const el = addEvent("");
        el.classList.add("notice");
        if (n.turnId === undefined) {
            const text = document.createElement("div");
            text.className = "notice-text";
            text.textContent = n.text;
            const when = document.createElement("div");
            when.className = "notice-time";
            when.textContent = clock(new Date().toISOString());
            el.append(text, when);
        }
        if (snooze) {
            const btn = document.createElement("button");
            btn.type = "button";
            btn.className = "btn";
            btn.textContent = "再给我 15 分钟";
            btn.addEventListener("click", () => {
                btn.disabled = true;
                api<{ ok: boolean; left: number }>("/api/life/snooze", {})
                    .then((r) => toast(r.ok ? `好，再给你 15 分钟${r.left > 0 ? `（今晚还能推迟 ${r.left} 次）` : ""}` : "今晚不能再推迟了", 3500))
                    .catch(() => {
                        btn.disabled = false;
                        toast("连不上 Mac");
                    });
            });
            el.appendChild(btn);
        }
        if (follow) scrollDown();
    }

    function renderEntry(e: LogEntry): void {
        if (e.role === "user") addMessage("user", e.text, clock(e.t) + sourceNote(e.source, e.offline), e.picture);
        else if (e.role === "assistant") {
            const notes = [clock(e.t), e.proactive ? "她主动说的" : "", e.interrupted ? "被打断" : "", e.offline ? "Mac 不在时" : ""].filter(Boolean);
            const el = addMessage("her", e.text, notes.join(" · "));
            for (const link of e.links ?? []) el.insertBefore(linkCard(link), el.querySelector(".meta"));
            const emotion = /〔([^·〕]+)/.exec(e.raw ?? "")?.[1];
            speakButton(el, () => ({ speak: toSpeakText(e.text), emotion }));
        } else addEvent(`${clock(e.t)} ${e.text}`);
    }

    function renderDay(day: string, entries: LogEntry[]): void {
        live.clear();
        markSpeaking(null);
        log.textContent = "";
        const divider = document.createElement("div");
        divider.className = "divider";
        const label = document.createElement("span");
        label.textContent = day === today ? `今天 · ${day}` : day;
        divider.appendChild(label);
        log.appendChild(divider);
        if (!entries.length) {
            const el = document.createElement("div");
            el.className = "empty";
            el.textContent = day === today ? "今天还没有说过话。在下面和她说点什么吧。" : "这一天没有记录。";
            log.appendChild(el);
            return;
        }
        for (const e of entries) renderEntry(e);
        scrollDown();
    }

    function saveCache(entries: LogEntry[]): void {
        todayEntries = entries;
        try {
            localStorage.setItem(CACHE_KEY, JSON.stringify({ day: today, entries: entries.slice(-200) } satisfies Cache));
        } catch {
            // storage full: fine, the cache is only for when the Mac can't be reached
        }
    }

    /** Adds what just happened to the saved copy of today straight away (the Mac may be gone a moment later) */
    function rememberForLater(e: ChatEvent): void {
        const t = new Date().toISOString();
        if (e.type === "user") {
            saveCache([...todayEntries, { t, role: "user", text: e.text, source: e.source, ...(e.picture !== undefined ? { picture: e.picture } : {}) }]);
        } else if (e.type === "start") {
            replies.set(e.turnId, { text: "", proactive: e.proactive });
        } else if (e.type === "sentence") {
            const r = replies.get(e.turnId) ?? { text: "", proactive: false };
            r.text += e.display;
            replies.set(e.turnId, r);
        } else if (e.type === "share") {
            const r = replies.get(e.turnId);
            if (r) (r.links ??= []).push({ title: e.title, url: e.url, source: e.source });
        } else if (e.type === "end") {
            const r = replies.get(e.turnId);
            replies.delete(e.turnId);
            if (r?.text) {
                const entry: LogEntry = { t, role: "assistant", text: r.text };
                if (r.proactive) entry.proactive = true;
                if (e.reason === "interrupted") entry.interrupted = true;
                if (r.links?.length) entry.links = r.links;
                saveCache([...todayEntries, entry]);
            }
            // then take the Mac's own record of it (cut where her voice stopped, and so on)
            refreshCacheSoon();
        }
    }

    /** After a reply, keep the saved copy of today current (the Mac writes the log when the reply is done) */
    function refreshCacheSoon(): void {
        window.clearTimeout(cacheTimer);
        cacheTimer = window.setTimeout(() => {
            if (!online || !today) return;
            api<HistoryDayResponse>(`/api/history/${today}`)
                .then((d) => saveCache([...d.entries, ...offline.unsent()]))
                .catch(() => undefined);
        }, 2500);
    }

    function showCache(): void {
        try {
            const c = JSON.parse(localStorage.getItem(CACHE_KEY) ?? "null") as Cache | null;
            if (c?.day) {
                today = today || c.day;
                todayEntries = c.entries ?? [];
                renderDay(c.day, todayEntries);
            }
        } catch {
            // nothing cached
        }
    }

    /** Today's conversation from the Mac (after connecting, and when coming back to today) */
    async function loadToday(): Promise<void> {
        pending = pending ?? [];
        try {
            const h = await api<HistoryResponse>("/api/history");
            today = h.today;
            days = [...h.days].reverse();
            if (!days.includes(today)) days.unshift(today);
            if (viewing && viewing !== today) return;
            viewing = "";
            const d = await api<HistoryDayResponse>(`/api/history/${today}`);
            // what was said on the phone while the Mac was away and isn't handed back yet
            const entries = [...d.entries, ...offline.unsent()];
            renderDay(today, entries);
            saveCache(entries);
        } catch (err) {
            if (err instanceof ApiError && err.status === 401) return unpaired();
        } finally {
            const queued = pending ?? [];
            pending = null;
            for (const e of queued) {
                // the history may already hold a message sent just before it was read
                if (e.type === "user" && lastRenderedUser?.text === e.text && Date.now() - lastRenderedUser.at < 15_000) continue;
                applyEvent(e);
            }
            renderBanner();
        }
    }

    async function showPastDay(day: string): Promise<void> {
        closeSheet();
        if (day === today) {
            viewing = "";
            await loadToday();
            return;
        }
        viewing = day;
        renderBanner();
        try {
            const d = await api<HistoryDayResponse>(`/api/history/${day}`);
            if (viewing === day) renderDay(day, d.entries);
        } catch {
            toast("现在读不到这一天的记录");
        }
    }

    // ---- live events ----
    function handle(e: ChatEvent): void {
        // the header knows whether she is writing, whatever day is shown
        if (e.type === "start") activeTurn = e.turnId;
        if (e.type === "end" && e.turnId === activeTurn) activeTurn = null;
        if (e.type === "start" && e.source === "phone") phoneTurns.add(e.turnId);
        if (e.type === "end") refreshPackSoon();
        renderPresence();
        updateSendButton();
        if (pending) return void pending.push(e);
        applyEvent(e);
    }

    function applyEvent(e: ChatEvent): void {
        // read aloud even while an old day is shown
        if (e.type === "sentence" && readAloud && phoneTurns.has(e.turnId)) {
            voice.setEndpoint(voiceEndpoint());
            voice.enqueue(e.speak, { emotion: e.emotion });
        }
        if (e.type === "end" && e.reason === "interrupted" && phoneTurns.has(e.turnId)) voice.stop();
        rememberForLater(e);
        if (e.type === "end") phoneTurns.delete(e.turnId);
        if (viewing) return;

        const follow = atBottom();
        const now = new Date().toISOString();
        if (e.type === "user") {
            // the picture just sent from this phone shows as itself
            const url = e.picture !== undefined && sentPicture?.name === e.picture ? sentPicture.url : undefined;
            if (url) sentPicture = null;
            addMessage("user", e.text, clock(now) + sourceNote(e.source), e.picture, url);
        } else if (e.type === "start") {
            const el = addMessage("her", "…", clock(now) + (e.proactive ? " · 她主动说的" : ""));
            el.classList.add("typing");
            live.set(e.turnId, { el, speak: "", emotion: undefined });
        } else if (e.type === "sentence") {
            let turn = live.get(e.turnId);
            if (!turn) {
                turn = { el: addMessage("her", "", clock(now)), speak: "", emotion: undefined };
                live.set(e.turnId, turn);
            }
            if (turn.el.classList.contains("typing")) {
                turn.el.classList.remove("typing");
                turn.el.querySelector(".text")!.textContent = "";
                const t = turn;
                speakButton(t.el, () => ({ speak: t.speak, emotion: t.emotion }));
            }
            turn.el.querySelector(".text")!.textContent += e.display;
            turn.speak += e.speak;
            turn.emotion ??= e.emotion;
        } else if (e.type === "share") {
            const turn = live.get(e.turnId);
            if (turn) turn.el.insertBefore(linkCard({ title: e.title, url: e.url, source: e.source }), turn.el.querySelector(".meta"));
        } else if (e.type === "end") {
            const turn = live.get(e.turnId);
            if (turn?.el.classList.contains("typing")) turn.el.remove(); // she chose to say nothing
            else if (turn && e.reason === "interrupted") turn.el.querySelector(".meta span")!.textContent += " · 被打断";
            live.delete(e.turnId);
        } else if (e.type === "error") {
            addEvent(`${clock(now)} 出错：${e.message}`);
        }
        if (follow) scrollDown();
    }

    // ---- header, banner, buttons ----
    function renderPresence(): void {
        const el = $("presence");
        el.textContent = "";
        const dot = document.createElement("span");
        let text: string;
        if (!online && offlineBusy) {
            dot.className = "dot on";
            text = "正在输入…";
        } else if (!online && macAway && offline.pack()) {
            dot.className = offline.spentUp() ? "dot warn" : "dot on";
            text = offline.spentUp() ? "Mac 不在 · 今天手机上的额度用完了" : "Mac 不在 · 她在手机上跟你打字";
        } else if (!online) {
            dot.className = connecting ? "dot warn" : "dot";
            text = connecting ? "正在连 Mac……" : "她现在不在 · 连不上 Mac";
        } else if (!status?.hasKey) {
            dot.className = "dot warn";
            text = "Mac 上还没填 API 密钥";
        } else if (activeTurn !== null) {
            dot.className = "dot on";
            text = "正在输入…";
        } else if (status.todayUsd >= status.dailyBudgetUsd) {
            dot.className = "dot warn";
            text = "今天的花费到上限了";
        } else {
            dot.className = "dot on";
            text = "在线";
        }
        el.append(dot, text);
    }

    function renderBanner(): void {
        const banner = $("banner");
        const action = $("banner-action");
        banner.classList.remove("offline");
        action.textContent = "";
        action.onclick = null;
        if (viewing) {
            banner.hidden = false;
            $("banner-text").textContent = `在看 ${viewing} 的聊天`;
            action.textContent = "回到今天";
            action.onclick = () => void showPastDay(today);
        } else if (!online && macAway && offline.pack()) {
            banner.hidden = false;
            banner.classList.add("offline");
            $("banner-text").textContent = "Mac 不在：她在手机上跟你打字（听不到语音、看不到图片）。Mac 回来后这段话会交回给它。";
            action.textContent = "重连 Mac";
            action.onclick = () => connect();
        } else if (!online && !connecting) {
            banner.hidden = false;
            banner.classList.add("offline");
            $("banner-text").textContent = "Mac 睡着了、没开，或者没开「手机能找到她」。下面是上次的消息。";
            action.textContent = "重试";
            action.onclick = () => connect();
        } else {
            banner.hidden = true;
        }
    }

    function renderStatus(): void {
        const hasVoice = online && !!status?.voice;
        // the ▶ 听 buttons under her messages show only while her voice works
        document.body.classList.toggle("voice", hasVoice);
        readBtn.hidden = !hasVoice;
        $("read-row").hidden = !hasVoice;
        mic.hidden = !(online && status?.stt);
        attBtn.hidden = !(online && status?.canGive);
        callBtn.hidden = !(online && status?.canCall);
        notify.show(!!status?.canPush);
        $("cost").textContent = status ? `$${status.todayUsd.toFixed(2)}（每天上限 $${status.dailyBudgetUsd.toFixed(2)}，和 Mac 上共用）` : "—";
        $("device-name").textContent = status?.device || auth.device() || "这台手机";
        voice.setEndpoint(voiceEndpoint());
        renderPresence();
        updateSendButton();
    }

    function updateSendButton(): void {
        const stopping = (activeTurn !== null || offlineBusy !== null) && !input.value.trim() && !listener.active && !attached;
        sendBtn.classList.toggle("stopping", stopping);
        sendBtn.title = stopping ? "让她停下" : "发送";
        sendBtn.disabled = !online && !(macAway && offline.pack());
        input.disabled = false;
    }

    function toast(text: string, ms = 2800): void {
        const el = $("toast");
        el.textContent = text;
        el.hidden = false;
        window.clearTimeout(toastTimer);
        toastTimer = window.setTimeout(() => (el.hidden = true), ms);
    }

    // ---- sending ----
    async function send(text: string, meta?: { userEmotion?: string; voice?: HeardVoice }): Promise<void> {
        if (!online && macAway && offline.pack()) return sendHere(text);
        if (!online) return toast("连不上 Mac，等她回来再发");
        voice.stop();
        if (viewing) {
            viewing = "";
            void loadToday();
        }
        try {
            await api("/api/send", { text, ...meta });
        } catch (err) {
            if (err instanceof ApiError && err.status === 401) return unpaired();
            if (!input.value) input.value = text;
            toast("没发出去，再试一次？");
        }
    }

    /** The Mac is away: she answers on the phone (typed only; the lines go back to the Mac when it is there again) */
    async function sendHere(text: string): Promise<void> {
        if (offlineBusy) {
            if (!input.value) input.value = text;
            return toast("她还在打字，等她说完");
        }
        if (offline.spentUp()) {
            if (!input.value) input.value = text;
            return toast("今天手机自己聊的额度用完了，等 Mac 回来", 4000);
        }
        voice.stop();
        const before = todayEntries;
        const t = new Date().toISOString();
        addMessage("user", text, clock(t) + sourceNote("phone", true));
        saveCache([...before, { t, role: "user", text, source: "phone", offline: true }]);
        const el = addMessage("her", "…", clock(t) + " · Mac 不在时");
        el.classList.add("typing");
        scrollDown();
        const ac = new AbortController();
        offlineBusy = ac;
        renderPresence();
        updateSendButton();
        const r = await offline.ask(
            text,
            before,
            (shown) => {
                if (!shown) return;
                const follow = atBottom();
                el.classList.remove("typing");
                el.querySelector(".text")!.textContent = shown;
                if (follow) scrollDown();
            },
            ac.signal
        );
        offlineBusy = null;
        const done = new Date().toISOString();
        if (!r.text) el.remove();
        else {
            el.classList.remove("typing");
            el.querySelector(".text")!.textContent = r.text;
            el.querySelector(".meta span")!.textContent = clock(done) + " · Mac 不在时" + (r.ok ? "" : " · 被打断");
            saveCache([...todayEntries, { t: done, role: "assistant", text: r.text, source: "phone", offline: true, ...(r.ok ? {} : { interrupted: true }) }]);
        }
        if (!r.ok && r.why) addEvent(`${clock(done)} ${r.why}`);
        scrollDown();
        renderPresence();
        renderBanner();
        updateSendButton();
        // the Mac came back meanwhile
        if (online) void syncOffline();
    }

    /** Hands the lines said here back to the Mac, then shows the day as the Mac has it (tries again while it can't) */
    async function syncOffline(): Promise<void> {
        window.clearTimeout(syncTimer);
        if (!online || !offline.said().length) return;
        const done = await offline.handBack();
        if (online) void loadToday();
        if (done) void offline.refresh();
        else if (online) syncTimer = window.setTimeout(() => void syncOffline(), 5000);
    }

    /** Her bag again soon (the Mac just said something), if the phone may keep one */
    function refreshPackSoon(): void {
        if (!status?.canOffline) return;
        window.clearTimeout(packTimer);
        packTimer = window.setTimeout(() => {
            if (online && status?.canOffline) void offline.refresh();
        }, PACK_AFTER_REPLY_MS);
    }

    // ---- a picture or a video for her: chosen with the button, it goes with the next message ----
    const attBtn = $<HTMLButtonElement>("att-btn");
    const attFile = $<HTMLInputElement>("att-file");
    let attached: { kind: "picture" | "video"; file: File; url: string | null } | null = null;
    /** The picture just sent, to show in its bubble when the message comes back from the Mac */
    let sentPicture: { name: string; url: string } | null = null;
    /** A video on its way to the Mac */
    let uploading: XMLHttpRequest | null = null;

    function showAttach(a: NonNullable<typeof attached>, note: string, progress: number | null = null): void {
        const thumb = $("att-thumb");
        thumb.textContent = "";
        if (a.url) {
            const img = document.createElement("img");
            img.alt = "";
            img.src = a.url;
            thumb.appendChild(img);
        } else thumb.textContent = "▶";
        $("att-name").textContent = a.file.name || (a.kind === "picture" ? "图片" : "视频");
        $("att-note").textContent = note;
        $("att-bar").hidden = progress === null;
        $("att-progress").style.width = `${Math.round((progress ?? 0) * 100)}%`;
        $("attach").hidden = false;
    }

    function detach(): void {
        if (attached?.url && sentPicture?.url !== attached.url) URL.revokeObjectURL(attached.url);
        attached = null;
        $("attach").hidden = true;
        updateSendButton();
    }

    const megabytes = (n: number): string => (n >= 1024 ** 3 ? `${(n / 1024 ** 3).toFixed(1)} GB` : `${Math.max(0.1, n / 1024 ** 2).toFixed(1)} MB`);

    attBtn.addEventListener("click", () => {
        if (uploading) return toast("上一个视频还在传");
        attFile.click();
    });
    attFile.addEventListener("change", () => {
        const file = attFile.files?.[0];
        attFile.value = "";
        if (!file) return;
        const kind = fileKind(file.name) ?? (file.type.startsWith("image/") ? "picture" : file.type.startsWith("video/") ? "video" : null);
        if (!kind) return toast("她看得了图片和视频，这个文件她打不开");
        detach();
        attached = { kind, file, url: kind === "picture" ? URL.createObjectURL(file) : null };
        showAttach(
            attached,
            kind === "picture"
                ? "发送后她会看这张图，说几句"
                : `发送后传到 Mac（${megabytes(file.size)}${file.size > 200 * 1024 ** 2 ? "，用流量的话有点大" : ""}），她自己看完再跟你说`
        );
        updateSendButton();
    });
    $("att-x").addEventListener("click", () => {
        if (uploading) {
            uploading.abort();
            return;
        }
        detach();
    });

    async function sendPicture(a: NonNullable<typeof attached>, text: string): Promise<void> {
        showAttach(a, "正在给她……");
        const shrunk = await shrinkPicture(a.file);
        if (!shrunk) {
            detach();
            if (text && !input.value) input.value = text;
            return toast("这张图片打不开，换一张试试？");
        }
        const name = a.file.name || "图片";
        if (a.url) sentPicture = { name, url: a.url };
        attached = null;
        $("attach").hidden = true;
        updateSendButton();
        try {
            const r = await api<{ turnId?: number | null; ok?: false; why?: string }>("/api/send", { text, picture: { data: toBase64(shrunk.data), name } });
            if (r.ok === false) throw new Error(r.why ?? "");
        } catch (err) {
            sentPicture = null;
            if (a.url) URL.revokeObjectURL(a.url);
            if (err instanceof ApiError && err.status === 401) return unpaired();
            if (text && !input.value) input.value = text;
            const why = err instanceof ApiError ? "" : (err as Error).message;
            toast(why ? `图片没给她：${why}` : "没发出去，再试一次？", 4000);
        }
    }

    function uploadVideo(file: File, onProgress: (f: number) => void): Promise<GiveResult | "cancelled" | "unpaired"> {
        return new Promise((resolve) => {
            const xhr = new XMLHttpRequest();
            uploading = xhr;
            xhr.open("POST", `/api/video?name=${encodeURIComponent(file.name)}`);
            xhr.setRequestHeader("Authorization", `Bearer ${auth.token() ?? ""}`);
            xhr.setRequestHeader("Content-Type", "application/octet-stream");
            xhr.upload.onprogress = (e) => {
                if (e.lengthComputable && e.total) onProgress(e.loaded / e.total);
            };
            const done = (r: GiveResult | "cancelled" | "unpaired"): void => {
                uploading = null;
                resolve(r);
            };
            xhr.onload = () => {
                if (xhr.status === 401) return done("unpaired");
                try {
                    const r = JSON.parse(xhr.responseText) as GiveResult;
                    if (r && typeof r === "object" && "ok" in r) return done(r);
                } catch {
                    // not an answer from the Mac
                }
                done({ ok: false, why: xhr.status === 413 ? "视频太大了" : "Mac 那边没收好" });
            };
            xhr.onerror = () => done({ ok: false, why: "传到一半断了" });
            xhr.onabort = () => done("cancelled");
            xhr.send(file);
        });
    }

    async function sendVideo(a: NonNullable<typeof attached>, text: string): Promise<void> {
        const name = a.file.name || "视频.mp4";
        try {
            const check = await api<{ ok: boolean; why?: string }>("/api/video/check", { name, size: a.file.size });
            if (!check.ok) {
                if (text && !input.value) input.value = text;
                return toast(`她现在看不了：${check.why ?? ""}`, 4000);
            }
        } catch (err) {
            if (err instanceof ApiError && err.status === 401) return unpaired();
            return toast(err instanceof ApiError && err.status === 404 ? "Mac 上的 App 还不能收视频，更新一下" : "连不上 Mac，等她回来再发");
        }
        showAttach(a, `正在传到 Mac… 0%`, 0);
        updateSendButton();
        const r = await uploadVideo(a.file, (f) => showAttach(a, `正在传到 Mac… ${Math.round(f * 100)}%${f >= 1 ? "，等她打开" : ""}`, f));
        detach();
        if (r === "unpaired") return unpaired();
        if (r === "cancelled") {
            if (text && !input.value) input.value = text;
            return toast("不传了");
        }
        if (!r.ok) {
            if (text && !input.value) input.value = text;
            return toast(`她没看「${name}」：${r.why}`, 5000);
        }
        toast(`她开始看「${name}」了${r.kind === "video" ? `，大约 ${r.minutes} 分钟看完` : ""}，看完会跟你说`, 5000);
        if (text) void send(text);
    }

    form.addEventListener("submit", (e) => {
        e.preventDefault();
        unlock();
        const text = input.value.trim();
        if (attached && !uploading) {
            if (!online) return toast("连不上 Mac，等她回来再发");
            const a = attached;
            input.value = "";
            voice.stop();
            if (viewing) {
                viewing = "";
                void loadToday();
            }
            void (a.kind === "picture" ? sendPicture(a, text) : sendVideo(a, text));
            return;
        }
        if (!text) {
            if (offlineBusy) offlineBusy.abort();
            else if (activeTurn !== null) {
                voice.stop();
                void api("/api/interrupt", {}).catch(() => undefined);
            }
            return;
        }
        input.value = "";
        updateSendButton();
        void send(text);
    });
    input.addEventListener("input", () => {
        if (listener.active) listener.cancel();
        updateSendButton();
    });

    // ---- voice messages: tap, talk, tap again to send (or hold and let go) ----
    const listener = new Listener({
        endpoint: () => (online && status?.stt ? { url: "/api/voice", token: auth.token() ?? "" } : null),
        // the browser asks for the microphone itself
        micAccess: async () => ({ granted: true, status: "granted" }),
        onPhase: (phase) => showListening(phase),
        onLevel: (level) => mic.style.setProperty("--level", level.toFixed(2))
    });
    const placeholder = input.placeholder;

    // ---- the video call ----
    let callToastTimer: number | undefined;
    const call = new PhoneCall(
        {
            view: $("call"),
            video: $<HTMLCanvasElement>("call-video"),
            status: $("call-status"),
            timer: $("call-timer"),
            her: $("cap-her"),
            me: $("cap-me"),
            mute: $<HTMLButtonElement>("call-mute"),
            captions: $<HTMLButtonElement>("call-cc"),
            background: $<HTMLButtonElement>("call-bg"),
            distance: $<HTMLButtonElement>("call-near"),
            hangUp: $<HTMLButtonElement>("call-end"),
            toast: (text) => {
                const el = $("call-toast");
                el.textContent = text;
                el.hidden = false;
                window.clearTimeout(callToastTimer);
                callToastTimer = window.setTimeout(() => (el.hidden = true), 2600);
            }
        },
        {
            closed: (message) => {
                if (message) toast(message, 4500);
            },
            unpaired: () => unpaired(),
            rooms: () => status?.callRooms ?? []
        }
    );
    // for the smoke test (and a look into a bad call from Safari's inspector)
    (window as unknown as { __phoneCall?: PhoneCall }).__phoneCall = call;
    callBtn.addEventListener("click", () => {
        if (!online) return toast("连不上 Mac，等她回来再打");
        if (!status?.canCall) return toast("Mac 上还没有选她的模型");
        if (!status.stt) toast("Mac 上的听写还没准备好：她暂时听不到你", 3500);
        voice.stop();
        listener.cancel();
        void call.start();
    });
    const pauseSelect = $<HTMLSelectElement>("call-pause");
    pauseSelect.value = String(callPause());
    pauseSelect.addEventListener("change", () => setCallPause(Number(pauseSelect.value)));
    const sharpSelect = $<HTMLSelectElement>("call-sharp");
    sharpSelect.value = callSharpness();
    sharpSelect.addEventListener("change", () => setCallSharpness(sharpSelect.value === "saver" ? "saver" : "sharp"));

    function showListening(phase: ListenPhase): void {
        mic.classList.toggle("on", phase === "opening" || phase === "waiting" || phase === "speech");
        mic.classList.toggle("thinking", phase === "thinking");
        form.classList.toggle("listening", phase !== "idle");
        input.placeholder =
            phase === "opening"
                ? "正在打开麦克风……"
                : phase === "waiting"
                  ? listener.endBy === "release"
                      ? "说吧，松开就发"
                      : "说吧，我在听……说完再点一下麦克风"
                  : phase === "speech"
                    ? listener.endBy === "release"
                        ? "在听……松开就发"
                        : "在听……说完再点一下麦克风"
                    : phase === "thinking"
                      ? "正在听写……"
                      : placeholder;
        updateSendButton();
    }

    function heard(outcome: ListenOutcome): void {
        switch (outcome.kind) {
            case "heard": {
                const text = cleanHeard(outcome.heard.text);
                if (!text || !inSpokenLanguage(outcome.heard.lang)) return toast("没听清，再说一次？");
                const userEmotion = userEmotionFrom(outcome.heard.emotion);
                void send(text, { ...(userEmotion ? { userEmotion } : {}), voice: heardVoice(outcome.heard) });
                return;
            }
            case "nothing":
                return toast("没听清，再说一次？");
            case "no-mic":
                return toast(
                    outcome.denied
                        ? isIos
                            ? "麦克风没有权限：在「设置」里找到 Safari（或这个 App）打开麦克风"
                            : "麦克风没有权限：在浏览器设置里允许这个网站用麦克风"
                        : "没有找到麦克风",
                    6000
                );
            case "error":
                console.warn("[听] 出错了：", outcome.message);
                return toast("刚才没听到……再试一次？");
            case "cancelled":
            case "audio":
                return;
        }
    }

    function startListening(endBy: EndBy): void {
        unlock();
        voice.stop();
        if (activeTurn !== null) void api("/api/interrupt", {}).catch(() => undefined);
        // (holding the button never gives up on its own; after a tap, nothing said for a while does)
        // (Safari refuses the microphone while the page plays like a video: switch for as long as it listens)
        const micOff = microphoneOn();
        void listener.listen(endBy, { noSpeechMs: PRESS_NO_SPEECH_MS }).then((outcome) => {
            micOff();
            heard(outcome);
        });
    }

    let pressedAt = 0;
    let holding = false;
    mic.addEventListener("pointerdown", (e) => {
        e.preventDefault();
        if (listener.active) {
            if (listener.phase === "waiting" || listener.phase === "speech") listener.finish();
            else listener.cancel();
            return;
        }
        pressedAt = performance.now();
        holding = true;
        mic.setPointerCapture(e.pointerId);
        startListening("release");
    });
    const release = (): void => {
        if (!holding) return;
        holding = false;
        if (performance.now() - pressedAt < TAP_MS) {
            listener.endOn("press");
            if (listener.active) showListening(listener.phase);
        } else {
            listener.finish();
        }
    };
    mic.addEventListener("pointerup", release);
    mic.addEventListener("pointercancel", release);
    mic.addEventListener("contextmenu", (e) => e.preventDefault());

    // ---- the sheet: past days, read aloud, unpair ----
    $("more").addEventListener("click", () => {
        // notifications may have been allowed in Settings since, or the Mac's side changed
        notify.refresh();
        const list = $("days");
        list.textContent = "";
        if (!days.length) {
            const row = document.createElement("div");
            row.className = "row dim";
            row.textContent = online ? "还没有记录" : "连上 Mac 才能看";
            list.appendChild(row);
        }
        for (const d of days) {
            const row = document.createElement("div");
            row.className = "row" + ((viewing || today) === d ? " current" : "");
            row.textContent = d === today ? `今天（${d}）` : d;
            row.addEventListener("click", () => void showPastDay(d));
            list.appendChild(row);
        }
        renderStatus();
        const unpair = $("unpair");
        unpair.classList.remove("confirm");
        unpair.textContent = "解除配对";
        $("sheet").hidden = false;
        $("sheet-back").hidden = false;
    });
    $("sheet-back").addEventListener("click", closeSheet);
    $("unpair").addEventListener("click", () => {
        const btn = $("unpair");
        if (!btn.classList.contains("confirm")) {
            btn.classList.add("confirm");
            btn.textContent = "再点一下确认";
            return;
        }
        void api("/api/unpair", {})
            .catch(() => undefined)
            .finally(() => unpaired("已解除配对。要再用的话，在 Mac 上点「配对新手机」。"));
    });

    // ---- the connection ----
    function connect(): void {
        window.clearTimeout(retry);
        conn?.abort();
        const ac = new AbortController();
        conn = ac;
        connecting = true;
        renderPresence();
        renderBanner();
        let watchdog: number | undefined;
        const kick = (): void => {
            lastDataAt = Date.now();
            window.clearTimeout(watchdog);
            watchdog = window.setTimeout(() => ac.abort(), STALE_MS);
        };
        readEvents(ac.signal, {
            onOpen: () => {
                online = true;
                connecting = false;
                macAway = false;
                backoff = 1000;
                kick();
                // what was said here while the Mac was away goes back first, so the day shows it in its place
                pending = pending ?? [];
                void offline.handBack().then((done) => {
                    void loadToday();
                    if (!done) syncTimer = window.setTimeout(() => void syncOffline(), 5000);
                    else if (status?.canOffline !== false) {
                        lastPackAt = Date.now();
                        void offline.refresh();
                    }
                });
                notify.refresh();
            },
            onData: kick,
            onEvent: (e) => {
                if (e.type === "status") {
                    status = e.status;
                    showAvatar(e.status.avatar);
                    // the Mac says whether the phone may keep her bag (a fresh one each time it connects)
                    if (!e.status.canOffline) offline.drop();
                    else if (!offline.pack()) {
                        lastPackAt = Date.now();
                        void offline.refresh();
                    }
                    renderStatus();
                } else if (e.type === "notice") showNotice(e.notice);
                else handle(e.event);
            }
        })
            .catch((err: unknown) => {
                if (err instanceof ApiError && err.status === 401) unpaired();
            })
            .finally(() => {
                window.clearTimeout(watchdog);
                if (conn !== ac) return; // replaced by a newer connection
                conn = null;
                online = false;
                connecting = false;
                macAway = true;
                activeTurn = null;
                listener.cancel();
                renderStatus();
                renderBanner();
                if (!auth.token()) return;
                retry = window.setTimeout(connect, backoff);
                backoff = Math.min(backoff * 2, 30_000);
            });
    }

    function stop(): void {
        window.clearTimeout(retry);
        const c = conn;
        conn = null;
        c?.abort();
        online = false;
        voice.stop();
    }

    // coming back to the app: the stream was likely cut while the phone slept
    const wake = (): void => {
        if (document.hidden || !auth.token()) return;
        if (!conn || Date.now() - lastDataAt > STALE_MS) {
            backoff = 1000;
            connect();
        }
    };
    document.addEventListener("visibilitychange", wake);
    document.addEventListener("visibilitychange", () => {
        if (document.hidden && online && status?.canOffline && Date.now() - lastPackAt > 5 * 60_000) {
            lastPackAt = Date.now();
            void offline.refresh();
        }
    });
    window.setInterval(() => {
        if (online && status?.canOffline && Date.now() - lastPackAt > PACK_EVERY_MS) {
            lastPackAt = Date.now();
            void offline.refresh();
        }
    }, 5 * 60_000);
    window.addEventListener("online", wake);
    window.addEventListener("pageshow", wake);

    return {
        start: () => {
            $("pair").hidden = true;
            $("chat").hidden = false;
            setReadAloud(readAloud);
            showCache();
            renderStatus();
            connect();
        },
        stop
    };
}

function closeSheet(): void {
    $("sheet").hidden = true;
    $("sheet-back").hidden = true;
}

let chat: { start: () => void; stop: () => void } | null = null;

function unpaired(message = "这台手机在 Mac 上被解除了配对，再配一次就好。"): void {
    chat?.stop();
    auth.clear();
    localStorage.removeItem(CACHE_KEY);
    showPair(message);
}

fitViewport();
showAvatar(localStorage.getItem(AVATAR_KEY));
// before pairing too: the Mac says whether she has an avatar without a token
void api<{ avatar?: string | null }>("/api/ping")
    .then((r) => showAvatar(r.avatar ?? null))
    .catch(() => undefined);
chat = setupChat();
setupPairing(() => chat!.start());
if (auth.token()) chat.start();
else showPair();

// works offline too: the last messages stay readable when the Mac can't be reached
if ("serviceWorker" in navigator) {
    void navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch((err) => console.warn("[phone] service worker", err));
}
