// The phone page's service worker: keeps the page itself (not the conversation API) so it still opens
// when the Mac can't be reached, and shows the last messages it saved.
// (The few service worker types it needs are spelled out here: the project compiles against the DOM library.)
type Extendable = Event & { waitUntil(p: Promise<unknown>): void };
type Fetching = Extendable & { request: Request; respondWith(r: Response | Promise<Response>): void };
interface Scope {
    location: Location;
    skipWaiting(): Promise<void>;
    clients: { claim(): Promise<void> };
    addEventListener(type: "install" | "activate", cb: (e: Extendable) => void): void;
    addEventListener(type: "fetch", cb: (e: Fetching) => void): void;
}
const sw = self as unknown as Scope;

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
