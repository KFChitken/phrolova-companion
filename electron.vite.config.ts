import { fileURLToPath } from "node:url";

import { defineConfig } from "electron-vite";

const page = (name: string): string => fileURLToPath(new URL(`./src/renderer/${name}.html`, import.meta.url));

export default defineConfig({
    main: {},
    preload: {
        build: {
            rollupOptions: {
                output: { format: "cjs", entryFileNames: "[name].cjs" }
            }
        }
    },
    renderer: {
        // babylon-mmd 用 new URL(..., import.meta.url) 加载 wasm，不能被预打包；
        // @babylonjs/core 也必须一起排除，否则开发模式下会出现两份 Babylon（着色器注册到另一份里，报 '<' 语法错误）
        optimizeDeps: { exclude: ["babylon-mmd", "@babylonjs/core", "@babylonjs/loaders", "@babylonjs/addons"] },
        build: {
            target: "esnext",
            // Pages: the pet itself, the tuning panel, the hide-parts window, 管理模型, the chat history / chat settings windows,
            // the speech bubble beside her head, the doors to her rooms while you carry her, her own platform on the desktop,
            // her full-screen home (a room she walks round, or a study rendered in Blender), the workshop and the 「手机」 window
            rollupOptions: {
                input: {
                    index: page("index"),
                    panel: page("panel"),
                    parts: page("parts"),
                    models: page("models"),
                    chat: page("chat"),
                    bubble: page("bubble"),
                    doors: page("doors"),
                    platform: page("platform"),
                    home: page("home"),
                    study: page("study"),
                    workshop: page("workshop"),
                    phonelink: page("phonelink"),
                    call: page("call"),
                    watch: page("watch"),
                    wake: page("wake"),
                    consent: page("consent")
                }
            }
        }
    }
});
