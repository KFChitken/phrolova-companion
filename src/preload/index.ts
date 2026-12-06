import { contextBridge, ipcRenderer } from "electron";

import type { AppConfig } from "../shared/config";

const api = {
    /** PHROLOVA_DEBUG=1 启动时为 true */
    debug: process.env["PHROLOVA_DEBUG"] === "1",
    /** 调试：PHROLOVA_DEBUG_VIEW=face 时镜头只拍脸（对比渲染风格用） */
    debugView: process.env["PHROLOVA_DEBUG_VIEW"] ?? "",
    getConfig: (): Promise<AppConfig> => ipcRenderer.invoke("config:get"),
    setIgnoreMouse: (ignore: boolean): void => ipcRenderer.send("mouse:ignore", ignore),
    showMenu: (): void => ipcRenderer.send("menu:show"),
    pickModel: (): void => ipcRenderer.send("model:pick"),
    dragStart: (): void => ipcRenderer.send("drag:start"),
    dragMove: (): void => ipcRenderer.send("drag:move"),
    dragEnd: (): void => ipcRenderer.send("drag:end"),
    onCursor: (cb: (p: { x: number; y: number }) => void): void => {
        ipcRenderer.on("cursor", (_e, p: { x: number; y: number }) => cb(p));
    }
};

export type CompanionApi = typeof api;

contextBridge.exposeInMainWorld("companion", api);
