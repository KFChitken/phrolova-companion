import { contextBridge, ipcRenderer } from "electron";

import type { AppConfig, ArmPose, PanelState, PetStatus } from "../shared/config";
import type { ModelParts, PartChoice, PartsWindowState } from "../shared/parts";
import type { VoiceStatus } from "../shared/voice";

/** A part (material key) or one of the model's own switches; null = stop blinking */
type PartTarget = { kind: "part" | "switch"; name: string } | null;

// One API shared by the pet window and the tuning panel
const api = {
    /** PHROLOVA_DEBUG=1 启动时为 true */
    debug: process.env["PHROLOVA_DEBUG"] === "1",
    /** 调试：PHROLOVA_DEBUG_VIEW=face 时镜头只拍脸（对比渲染风格用） */
    debugView: process.env["PHROLOVA_DEBUG_VIEW"] ?? "",

    // ---- pet window ----
    getConfig: (): Promise<AppConfig> => ipcRenderer.invoke("config:get"),
    setIgnoreMouse: (ignore: boolean): void => ipcRenderer.send("mouse:ignore", ignore),
    showMenu: (): void => ipcRenderer.send("menu:show"),
    pickModel: (): void => ipcRenderer.send("model:pick"),
    dragStart: (): void => ipcRenderer.send("drag:start"),
    dragMove: (): void => ipcRenderer.send("drag:move"),
    /** `moved` = she was actually carried (not just clicked) */
    dragEnd: (moved: boolean): void => ipcRenderer.send("drag:end", moved),
    onCursor: (cb: (p: { x: number; y: number }) => void): void => {
        ipcRenderer.on("cursor", (_e, p: { x: number; y: number }) => cb(p));
    },
    /** The main process pushes a new arm pose while the panel's sliders move */
    onArmPose: (cb: (pose: ArmPose) => void): void => {
        ipcRenderer.on("arm-pose", (_e, pose: ArmPose) => cb(pose));
    },
    reportStatus: (status: PetStatus): void => ipcRenderer.send("status:report", status),
    /** Where her feet are in the window and how big a scene unit is, for falling and landing */
    reportMetrics: (m: { footRatio: number; worldPerPx: number }): void => ipcRenderer.send("pet:metrics", m),
    /** She finished turning: save the angle */
    reportRotation: (degrees: number): void => ipcRenderer.send("rotation:report", degrees),
    /** Fade-out finished: the main process can hide the window */
    hideReady: (): void => ipcRenderer.send("pet:hidden-ready"),
    onRotateTo: (cb: (degrees: number) => void): void => {
        ipcRenderer.on("pet:rotate-to", (_e, degrees: number) => cb(degrees));
    },
    /** The window moved (screen position of its top-left corner) */
    onPos: (cb: (p: { x: number; y: number }) => void): void => {
        ipcRenderer.on("pet:pos", (_e, p: { x: number; y: number }) => cb(p));
    },
    onAir: (cb: (on: boolean) => void): void => {
        ipcRenderer.on("pet:air", (_e, on: boolean) => cb(on));
    },
    onLand: (cb: (speed: number) => void): void => {
        ipcRenderer.on("pet:land", (_e, speed: number) => cb(speed));
    },
    onHide: (cb: () => void): void => {
        ipcRenderer.on("pet:hide", () => cb());
    },
    onShow: (cb: () => void): void => {
        ipcRenderer.on("pet:show", () => cb());
    },
    openPanel: (): void => ipcRenderer.send("panel:open"),
    /** After loading a model: the parts that can be hidden */
    reportParts: (parts: ModelParts): void => ipcRenderer.send("parts:report", parts),
    onParts: (cb: (choice: PartChoice) => void): void => {
        ipcRenderer.on("pet:parts", (_e, choice: PartChoice) => cb(choice));
    },
    onPartsBlink: (cb: (target: PartTarget) => void): void => {
        ipcRenderer.on("pet:parts-blink", (_e, target: PartTarget) => cb(target));
    },

    // ---- her voice (pet window) ----
    voice: {
        /** Whether the local voice service is ready, where it listens, and the voice settings */
        getStatus: (): Promise<VoiceStatus> => ipcRenderer.invoke("voice:status"),
        onStatus: (cb: (status: VoiceStatus) => void): void => {
            ipcRenderer.on("voice:status", (_e, status: VoiceStatus) => cb(status));
        }
    },

    // ---- tuning panel ----
    panelGet: (): Promise<PanelState> => ipcRenderer.invoke("panel:get"),
    /** Set the current model's own arm pose (applied live) */
    panelSetPose: (pose: ArmPose): void => ipcRenderer.send("panel:set-pose", pose),
    /** Make the current pose the shared setting and drop every model's own pose */
    panelApplyToAll: (): Promise<void> => ipcRenderer.invoke("panel:apply-all"),
    /** Drop the current model's own pose so it uses the shared one again */
    panelUseCommon: (): Promise<void> => ipcRenderer.invoke("panel:use-common"),
    panelShowConfig: (): void => ipcRenderer.send("panel:show-config"),
    onPanelRefresh: (cb: () => void): void => {
        ipcRenderer.on("panel:refresh", () => cb());
    },
    onStatus: (cb: (status: PetStatus | null) => void): void => {
        ipcRenderer.on("status", (_e, status: PetStatus | null) => cb(status));
    },

    // ---- hide-parts window ----
    partsGet: (): Promise<PartsWindowState> => ipcRenderer.invoke("parts:get"),
    /** Save and apply which parts are hidden and which switches are on (current model) */
    partsSet: (choice: PartChoice): void => ipcRenderer.send("parts:set", choice),
    /** Make a part blink on the pet while the mouse is over its row */
    partsBlink: (target: PartTarget): void => ipcRenderer.send("parts:blink", target),
    onPartsRefresh: (cb: () => void): void => {
        ipcRenderer.on("parts:refresh", () => cb());
    }
};

export type CompanionApi = typeof api;

contextBridge.exposeInMainWorld("companion", api);
