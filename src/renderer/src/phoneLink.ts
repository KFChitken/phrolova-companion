// The Mac's 「手机」 window: turn the phone service on, see whether Tailscale is ready, the phone's address
// as a QR code, the six-digit pairing code, and the phones already paired.
import qrcode from "qrcode-generator";

import type { CompanionApi } from "../../preload/index";
import type { ProfileView } from "../../shared/life";
import type { PhoneLinkStatus } from "../../shared/phone";

declare global {
    interface Window {
        companion: CompanionApi;
    }
}

const phone = window.companion.phone;
const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

const DOWNLOAD_URL = "https://tailscale.com/download";
/** Where HTTPS certificates are turned on when Tailscale didn't give a direct link */
const DNS_SETTINGS_URL = "https://login.tailscale.com/admin/dns";

let status: PhoneLinkStatus | null = null;
let qrFor = "";

/** The QR code as an SVG drawn from the code's modules (no images, nothing fetched) */
function qrSvg(text: string): string {
    const qr = qrcode(0, "M");
    qr.addData(text);
    qr.make();
    const n = qr.getModuleCount();
    let d = "";
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) d += `M${c} ${r}h1v1h-1z`;
    return `<svg viewBox="0 0 ${n} ${n}" shape-rendering="crispEdges" xmlns="http://www.w3.org/2000/svg"><path fill="#111" d="${d}"/></svg>`;
}

function ago(iso: string | null): string {
    if (!iso) return "还没连过";
    const s = (Date.now() - new Date(iso).getTime()) / 1000;
    if (s < 90) return "刚刚连过";
    if (s < 3600) return `${Math.round(s / 60)} 分钟前连过`;
    if (s < 86400) return `${Math.round(s / 3600)} 小时前连过`;
    return `${Math.round(s / 86400)} 天前连过`;
}

function setDot(el: HTMLElement, kind: "on" | "warn" | "bad" | ""): void {
    el.className = "dot" + (kind ? ` ${kind}` : "");
}

function render(s: PhoneLinkStatus): void {
    status = s;
    $<HTMLInputElement>("enabled").checked = s.settings.enabled;
    $<HTMLInputElement>("keep-awake").checked = s.settings.keepAwake;
    $("when-on").hidden = !s.settings.enabled;

    // header line
    const sub = $("sub");
    sub.textContent = "";
    const dot = document.createElement("span");
    const online = s.devices.filter((d) => d.online).length;
    const ready = s.settings.enabled && s.serving && s.tailscale === "ready";
    setDot(dot, ready ? "on" : s.settings.enabled ? "warn" : "");
    sub.append(
        dot,
        !s.settings.enabled
            ? "关着 · 手机找不到她"
            : ready
              ? online
                  ? `手机在线 · ${online} 台`
                  : "准备好了 · 等手机来连"
              : "还差一步"
    );
    if (!s.settings.enabled) return;

    // Tailscale
    const tsDot = $("ts-dot");
    let text = "";
    let note = s.message ?? "";
    let action: { label: string; button: string; url: string } | null = null;
    if (!s.serving) {
        setDot(tsDot, "bad");
        text = "手机服务没有开起来";
    } else if (s.tailscale === "missing") {
        setDot(tsDot, "warn");
        text = "这台 Mac 还没装 Tailscale";
        note = "免费的个人版就够用。装好、登录后点「再看看」。";
        action = { label: "从官网下载 Mac 版（也可以在 App Store 搜 Tailscale）", button: "去下载", url: DOWNLOAD_URL };
    } else if (s.tailscale === "stopped") {
        setDot(tsDot, "warn");
        text = "Tailscale 没有打开或还没登录";
        note = (s.message ? s.message + "。" : "") + "在菜单栏的 Tailscale 图标里登录并连接，然后点「再看看」。";
    } else if (s.tailscale === "no-https") {
        setDot(tsDot, "warn");
        text = "还差一步：给你的 Tailscale 打开 HTTPS";
        note = "手机只在 https 地址下才允许用麦克风。打开后这里会自己变好，也可以点「再看看」。";
        action = { label: "在 Tailscale 网站上点「Enable」", button: "打开设置页", url: s.enableUrl ?? DNS_SETTINGS_URL };
    } else if (s.tailscale === "error") {
        setDot(tsDot, "bad");
        text = "Tailscale 设置没成功";
    } else {
        setDot(tsDot, "on");
        text = "连好了：手机可以打开下面的地址";
        note = "";
    }
    $("ts-text").textContent = text;
    $("ts-note").textContent = note;
    $("ts-action-row").hidden = !action;
    if (action) {
        $("ts-action-label").textContent = action.label;
        $("ts-action").textContent = action.button;
        $("ts-action").dataset["url"] = action.url;
    }
    const showCmd = !!s.manualCommand && (s.tailscale === "error" || s.tailscale === "no-https");
    $("ts-cmd-row").hidden = !showCmd;
    if (showCmd) $("ts-cmd").textContent = s.manualCommand;

    $("address").hidden = !ready || !s.url;
    $("phone-steps").hidden = !ready || s.devices.length > 0;
    if (ready && s.url) {
        $("url").textContent = s.url;
        if (qrFor !== s.url) {
            $("qr").innerHTML = qrSvg(s.url);
            qrFor = s.url;
        }
    }

    // pairing
    $<HTMLButtonElement>("pair").disabled = !ready;
    $("pair-row").hidden = !!s.pairing;
    $("pair-box").hidden = !s.pairing;
    if (s.pairing) $("code").textContent = `${s.pairing.code.slice(0, 3)} ${s.pairing.code.slice(3)}`;
    tick();

    renderOffline(s);

    // paired phones
    const list = $("devices");
    list.textContent = "";
    if (!s.devices.length) {
        const row = document.createElement("div");
        row.className = "row empty";
        row.textContent = "还没有";
        list.append(row);
    }
    for (const d of s.devices) {
        const row = document.createElement("div");
        row.className = "row device";
        const label = document.createElement("div");
        label.className = "label";
        const name = document.createElement("span");
        name.className = "name";
        name.textContent = d.name;
        const sub = document.createElement("span");
        sub.className = "note" + (d.online ? " online" : "");
        sub.textContent = d.online ? "● 现在开着" : ago(d.lastSeenAt);
        label.append(name, sub);
        const btn = document.createElement("button");
        btn.className = "btn danger";
        btn.textContent = "解除配对";
        btn.title = "这台手机要重新输入配对码才能再连";
        btn.addEventListener("click", () => void phone.unpair(d.id).then(render));
        row.append(label, btn);
        list.append(row);
    }
}

/** 「Mac 不在时」: which key the phone uses, or why it can't now */
function renderOffline(s: PhoneLinkStatus): void {
    const which = s.settings.offlineKey;
    const blocked = s.offline.blocked;
    setDot($("off-dot"), !which ? "" : blocked ? "warn" : "on");
    $("off-text").textContent = !which ? "关着" : blocked ? "开着，但现在用不了" : which === "own" ? "开着 · 用手机单独的钥匙" : "开着 · 用 Mac 这把钥匙";
    $("off-note").textContent = !which ? "Mac 不在时手机上就聊不了" : (blocked ?? "手机下次连上 Mac 时拿到，之后 Mac 不在也能打字聊");
    $("off-stop").hidden = !which;
    $("key-label").textContent = which === "own" ? "换一把钥匙" : which === "mac" ? "改成单独的钥匙（推荐）" : "给手机一把单独的 Claude 钥匙";
    const backToOwn = which === "mac" && s.offline.ownKey;
    $("off-mac-row").hidden = which === "mac" && !backToOwn;
    $("off-mac").textContent = backToOwn ? "用回单独那把" : "用 Mac 这把";
    $("off-mac").dataset["use"] = backToOwn ? "own" : "mac";
    const daily = $<HTMLSelectElement>("off-daily");
    if (document.activeElement !== daily) daily.value = String(s.settings.offlineDailyUsd);
}

/** The pairing code's countdown */
function tick(): void {
    const p = status?.pairing;
    if (!p) return;
    const left = Math.max(0, Math.round((p.expiresAt - Date.now()) / 1000));
    $("countdown").textContent = left > 0 ? `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")} 后失效` : "已失效";
    if (left === 0) void phone.status().then(render);
}

$<HTMLInputElement>("enabled").addEventListener("change", (e) => {
    const on = (e.target as HTMLInputElement).checked;
    void phone.setEnabled(on).then(render);
});
$<HTMLInputElement>("keep-awake").addEventListener("change", (e) => {
    void phone.setKeepAwake((e.target as HTMLInputElement).checked).then(render);
});
$("ts-refresh").addEventListener("click", () => {
    $("ts-text").textContent = "正在看……";
    void phone.refresh().then(render);
});
$("ts-action").addEventListener("click", (e) => {
    const url = (e.currentTarget as HTMLElement).dataset["url"];
    if (url) phone.openUrl(url);
});
$("ts-copy-cmd").addEventListener("click", () => {
    if (status?.manualCommand) phone.copy(status.manualCommand);
    $("ts-copy-cmd").textContent = "已复制";
    setTimeout(() => ($("ts-copy-cmd").textContent = "复制"), 1500);
});
$("copy-url").addEventListener("click", () => {
    if (status?.url) phone.copy(status.url);
    $("copy-url").textContent = "已复制";
    setTimeout(() => ($("copy-url").textContent = "复制地址"), 1500);
});
$("pair").addEventListener("click", () => void phone.startPairing().then(render));
$("off-save").addEventListener("click", () => {
    const input = $<HTMLInputElement>("off-key");
    const msg = $("off-msg");
    const save = $<HTMLButtonElement>("off-save");
    if (!input.value.trim()) return void input.focus();
    msg.className = "note";
    msg.textContent = "正在检查这把钥匙……";
    save.disabled = true;
    void phone
        .offlineKey(input.value)
        .then((r) => {
            msg.className = "note " + (r.ok ? "ok" : "bad");
            msg.textContent = r.message;
            if (r.ok) input.value = "";
            render(r.status);
        })
        .finally(() => (save.disabled = false));
});
$("off-key").addEventListener("keydown", (e) => {
    if (e.key === "Enter") $("off-save").click();
});
$("off-mac").addEventListener("click", (e) => {
    const use = (e.currentTarget as HTMLElement).dataset["use"] === "own" ? "own" : "mac";
    $("off-msg").textContent = "";
    void phone.offlineUse(use).then(render);
});
$("off-stop").addEventListener("click", () => {
    $("off-msg").textContent = "";
    void phone.offlineUse(null).then(render);
});
$<HTMLSelectElement>("off-daily").addEventListener("change", (e) => {
    void phone.offlineDaily(Number((e.target as HTMLSelectElement).value)).then(render);
});
$("pair-cancel").addEventListener("click", () => void phone.stopPairing().then(render));

phone.onStatus(render);
void phone.status().then(render);

// her avatar in the header, as in the chat windows (the phone gets the same picture)
const showProfile = (p: ProfileView): void => {
    const el = document.querySelector<HTMLElement>("header .avatar");
    if (!el) return;
    el.textContent = "";
    el.classList.toggle("has-img", !!p.avatar);
    if (!p.avatar) return void (el.textContent = "弗");
    const img = document.createElement("img");
    img.src = p.avatar;
    img.alt = "";
    el.appendChild(img);
};
window.companion.life.onProfile(showProfile);
void window.companion.life.profile().then(showProfile);
setInterval(tick, 1000);
// while something is missing, look at Tailscale again now and then (installing / logging in happens elsewhere)
setInterval(() => {
    if (status?.settings.enabled && status.tailscale !== "ready" && !document.hidden) void phone.refresh().then(render);
}, 8000);
// "x 分钟前连过" stays current
setInterval(() => status && render(status), 60_000);
