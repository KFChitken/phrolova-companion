import { defineConfig } from "electron-vite";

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
        // babylon-mmd 用 new URL(..., import.meta.url) 加载 wasm，不能被预打包
        optimizeDeps: { exclude: ["babylon-mmd"] },
        build: { target: "esnext" }
    }
});
