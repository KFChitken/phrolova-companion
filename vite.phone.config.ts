// Builds the phone page (src/phone) into out/phone, which the Mac's phone service serves.
// It is separate from electron-vite because the phone loads it over the network, in dev mode too.
import { fileURLToPath } from "node:url";

import { defineConfig } from "vite";

const root = fileURLToPath(new URL("./src/phone", import.meta.url));

export default defineConfig({
    root,
    base: "/",
    publicDir: "public",
    // the phone page shares code with the Mac app (her voice player, the listener, the chat types)
    server: { fs: { allow: [fileURLToPath(new URL(".", import.meta.url))] } },
    build: {
        outDir: fileURLToPath(new URL("./out/phone", import.meta.url)),
        emptyOutDir: true,
        // iPhone Safari 16.4+ (home-screen web apps, Web Push) and current Android Chrome
        target: ["safari16.4", "chrome110"],
        assetsInlineLimit: 0,
        rollupOptions: {
            input: { index: `${root}/index.html`, sw: `${root}/sw.ts` },
            output: {
                // the service worker must sit at the root to look after every page
                entryFileNames: (chunk) => (chunk.name === "sw" ? "sw.js" : "assets/[name]-[hash].js")
            }
        }
    }
});
