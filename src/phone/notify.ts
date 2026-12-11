// Notifications on this phone: turning them on (iOS asks once, and only for a page added to the Home Screen),
// which kinds to get, and telling the Mac when the page goes to the background (no notification is sent while
// the page is in front: it shows there anyway).
import { api, ApiError, auth } from "./api";
import { PUSH_KINDS, type PushKind, type PushState } from "../shared/phone";

const $ = <T extends HTMLElement = HTMLElement>(id: string): T => document.getElementById(id) as T;

/** "BPx…" (base64url) → the bytes pushManager.subscribe takes */
function keyBytes(key: string): Uint8Array<ArrayBuffer> {
    const b64 = key.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (key.length % 4)) % 4);
    const raw = atob(b64);
    const out = new Uint8Array(new ArrayBuffer(raw.length));
    for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
    return out;
}

const sameKey = (a: ArrayBuffer | null, key: string): boolean => {
    if (!a) return false;
    const want = keyBytes(key);
    const got = new Uint8Array(a);
    return got.length === want.length && got.every((v, i) => v === want[i]);
};

const standalone = (): boolean => matchMedia("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true;
const isApple = (): boolean => /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
const supported = (): boolean => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
const permission = (): NotificationPermission => ("Notification" in window ? Notification.permission : "default");

export interface NotifySettings {
    /** The Mac says it can send notifications (or not): show or hide the section */
    show: (canPush: boolean) => void;
    /** Read the Mac's side again (after connecting) */
    refresh: () => void;
}

export function setupNotify(toast: (m: string, ms?: number) => void): NotifySettings {
    const title = $("push-title");
    const group = $("push-group");
    const btn = $<HTMLButtonElement>("push-btn");
    const note = $("push-note");
    const kindsBox = $("push-kinds");
    let state: PushState | null = null;
    let busy = false;

    const switches = new Map<PushKind, HTMLInputElement>();
    for (const k of PUSH_KINDS) {
        const row = document.createElement("div");
        row.className = "row";
        const label = document.createElement("div");
        label.className = "label";
        label.textContent = k.label;
        const sw = document.createElement("label");
        sw.className = "switch";
        const input = document.createElement("input");
        input.type = "checkbox";
        input.id = `push-${k.id}`;
        input.addEventListener("change", () => {
            api<PushState>("/api/push/kinds", { kinds: { [k.id]: input.checked } })
                .then((s) => {
                    state = s;
                    render();
                })
                .catch(() => {
                    input.checked = !input.checked;
                    toast("没改成：连不上 Mac");
                });
        });
        sw.append(input, document.createElement("span"));
        row.append(label, sw);
        kindsBox.appendChild(row);
        switches.set(k.id, input);
    }

    function render(): void {
        const on = !!state?.subscribed && permission() === "granted";
        btn.textContent = on ? "关掉" : "打开";
        btn.classList.toggle("primary", !on);
        kindsBox.hidden = !on;
        for (const [id, input] of switches) input.checked = !!state?.kinds[id];
        if (!supported() || (isApple() && !standalone())) {
            note.textContent = "要先在 Safari 里点「分享 → 添加到主屏幕」，从主屏幕打开她，再到这里打开通知。";
            btn.disabled = true;
        } else if (permission() === "denied") {
            note.textContent = "通知被关掉了：到 iPhone 的「设置 → 通知 → 弗洛洛」里打开，再回来点「打开」。";
            btn.disabled = false;
        } else {
            note.textContent = on
                ? "你离开 Mac 几分钟、而且这里没开着时，她会推到手机上。Mac 要开着（合盖会睡）。"
                : "催睡、约好的提醒、她分享的东西：你不在 Mac 前时推到手机上。";
            btn.disabled = !state;
        }
    }

    function refresh(): void {
        if (group.hidden || !auth.token()) return;
        api<PushState>("/api/push")
            .then((s) => {
                state = s;
                render();
            })
            .catch(() => render());
    }

    async function turnOn(): Promise<void> {
        // the question has to come straight from the tap (iOS), before anything else is waited for
        const answer = await Notification.requestPermission();
        if (answer !== "granted") {
            render();
            return toast(answer === "denied" ? "没有允许通知：可以在 iPhone 设置里再打开" : "没有打开通知");
        }
        if (!state) return;
        const reg = await navigator.serviceWorker.ready;
        let sub = await reg.pushManager.getSubscription();
        // made with another Mac's key (paired again with a new Mac): start over
        if (sub && !sameKey(sub.options.applicationServerKey, state.key)) {
            await sub.unsubscribe().catch(() => undefined);
            sub = null;
        }
        sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(state.key) });
        state = await api<PushState>("/api/push/subscribe", { subscription: sub.toJSON(), kinds: state.kinds });
        toast("通知打开了。你不在 Mac 前时，她会推到这里。", 3500);
    }

    async function turnOff(): Promise<void> {
        const reg = await navigator.serviceWorker.ready;
        const sub = await reg.pushManager.getSubscription();
        await sub?.unsubscribe().catch(() => undefined);
        state = await api<PushState>("/api/push/unsubscribe", {});
        toast("通知关掉了");
    }

    btn.addEventListener("click", () => {
        if (busy) return;
        busy = true;
        const on = !!state?.subscribed && permission() === "granted";
        (on ? turnOff() : turnOn())
            .catch((err: unknown) => {
                const why = err instanceof ApiError ? (err.status === 0 ? "连不上 Mac" : `Mac 没接受（${err.code || err.status}）`) : (err as Error)?.name || "出错了";
                toast(`通知没打开：${why}`, 4000);
            })
            .finally(() => {
                busy = false;
                render();
            });
    });

    // the page in front or not: the Mac sends notifications only while it isn't
    const presence = (visible: boolean): void => {
        const token = auth.token();
        if (!token) return;
        void fetch("/api/presence", {
            method: "POST",
            keepalive: true,
            headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
            body: JSON.stringify({ visible })
        }).catch(() => undefined);
    };
    document.addEventListener("visibilitychange", () => {
        presence(!document.hidden);
        if (document.hidden) return;
        clearShown();
        // back from the Settings app, perhaps with notifications allowed
        if (!group.hidden) render();
    });
    window.addEventListener("pagehide", () => presence(false));

    /** Opening her page: the notifications already read go away from the lock screen */
    function clearShown(): void {
        if (!("serviceWorker" in navigator)) return;
        void navigator.serviceWorker.ready
            .then((reg) => reg.getNotifications())
            .then((list) => list.forEach((n) => n.close()))
            .catch(() => undefined);
    }
    clearShown();

    return {
        show: (canPush) => {
            title.hidden = !canPush;
            group.hidden = !canPush;
            if (canPush && !state) refresh();
        },
        refresh
    };
}
