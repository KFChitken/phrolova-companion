// The phone page's service worker: keeps the page itself (not the conversation API) so it still opens
// when the Mac can't be reached, and shows the last messages it saved. It also shows the notifications the Mac
// sends while you are away from it (see src/main/phone/push.ts): every one is shown at once, as iOS requires.
// (The few service worker types it needs are spelled out here: the project compiles against the DOM library.)
import type { PushPayload } from "../shared/phone";

type Extendable = Event & { waitUntil(p: Promise<unknown>): void };
type Fetching = Extendable & { request: Request; respondWith(r: Response | Promise<Response>): void };
type Pushed = Extendable & { data: { json(): unknown; text(): string } | null };
type Clicked = Extendable & { notification: Notification };
interface WindowClient {
    url: string;
    focused: boolean;
    focus(): Promise<WindowClient>;
}
interface Scope {
    location: Location;
    skipWaiting(): Promise<void>;
    clients: {
        claim(): Promise<void>;
        matchAll(o: { type: "window"; includeUncontrolled: boolean }): Promise<WindowClient[]>;
        openWindow(url: string): Promise<WindowClient | null>;
    };
    registration: { showNotification(title: string, options: NotificationOptions): Promise<void> };
    addEventListener(type: "install" | "activate", cb: (e: Extendable) => void): void;
    addEventListener(type: "fetch", cb: (e: Fetching) => void): void;
    addEventListener(type: "push", cb: (e: Pushed) => void): void;
    addEventListener(type: "notificationclick", cb: (e: Clicked) => void): void;
}
const sw = self as unknown as Scope;

// ---------- notifications ----------

sw.addEventListener("push", (e) => {
    let p: Partial<PushPayload> = {};
    try {
        p = (e.data?.json() ?? {}) as Partial<PushPayload>;
    } catch {
        p = { body: e.data?.text() ?? "" };
    }
    // always show something: a push that shows nothing makes iOS take notifications away from the page
    e.waitUntil(
        sw.registration.showNotification(typeof p.title === "string" && p.title ? p.title : "弗洛洛", {
            body: typeof p.body === "string" ? p.body : "",
            tag: typeof p.tag === "string" && p.tag ? p.tag : undefined,
            icon: "/icons/icon-192.png",
            data: { kind: p.kind ?? null }
        })
    );
});

sw.addEventListener("notificationclick", (e) => {
    e.notification.close();
    // her page, where the chat shows what she said (and the card of a link she shared)
    e.waitUntil(
        sw.clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
            const page = list.find((c) => new URL(c.url).origin === sw.location.origin);
            return page ? page.focus() : sw.clients.openWindow("/");
        })
    );
});

// ---------- the page, kept for when the Mac can't be reached ----------

const CACHE = "phrolova-phone-v1";
const SHELL = ["/manifest.webmanifest", "/icons/icon-192.png", "/icons/icon-180.png"];

/** The page and the built files it names (they were fetched before this worker was running, so not kept yet) */
async function keepShell(): Promise<void> {
    const cache = await caches.open(CACHE);
    const page = await fetch("/", { cache: "no-store" });
    if (!page.ok) return;
    const html = await page.clone().text();
    const assets = [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map((m) => m[1]!);
    await cache.put("/", page);
    await cache.addAll([...SHELL, ...assets]);
}

sw.addEventListener("install", (e) => {
    e.waitUntil(keepShell().then(() => sw.skipWaiting()));
});

sw.addEventListener("activate", (e) => {
    e.waitUntil(
        caches
            .keys()
            .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
            .then(() => sw.clients.claim())
    );
});

sw.addEventListener("fetch", (e) => {
    const req = e.request;
    const url = new URL(req.url);
    if (req.method !== "GET" || url.origin !== sw.location.origin || url.pathname.startsWith("/api/")) return;

    // the page: the Mac's newest copy when it answers, else the saved one (Tailscale answers 502 when the app is closed)
    if (req.mode === "navigate") {
        e.respondWith(
            fetch(req)
                .then(async (res) => {
                    if (res.ok) {
                        const copy = res.clone();
                        void caches.open(CACHE).then((c) => c.put("/", copy));
                        return res;
                    }
                    return (await caches.match("/")) ?? res;
                })
                .catch(async () => (await caches.match("/")) ?? Response.error())
        );
        return;
    }

    // built files never change under the same name
    if (url.pathname.startsWith("/assets/")) {
        e.respondWith(
            caches.match(req).then(
                (hit) =>
                    hit ??
                    fetch(req).then((res) => {
                        if (res.ok) {
                            const copy = res.clone();
                            void caches.open(CACHE).then((c) => c.put(req, copy));
                        }
                        return res;
                    })
            )
        );
        return;
    }

    // icons, manifest: the network first, the saved copy when offline
    e.respondWith(
        fetch(req)
            .then((res) => {
                if (res.ok) {
                    const copy = res.clone();
                    void caches.open(CACHE).then((c) => c.put(req, copy));
                }
                return res;
            })
            .catch(async () => (await caches.match(req)) ?? Response.error())
    );
});
