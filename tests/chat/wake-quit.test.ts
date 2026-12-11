// 「常开耳朵」's hidden window and quitting: Electron's quit closes every window and waits until none is left, so the
// listening window must not open itself again once the app is quitting (it did, and the app could never quit).
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("electron", () => {
    type Handler = (...args: unknown[]) => void;
    class FakeWindow {
        static all: FakeWindow[] = [];
        private readonly handlers = new Map<string, Handler[]>();
        private destroyed = false;
        readonly webContents = { id: FakeWindow.all.length + 1, on: () => undefined, send: () => undefined };
        constructor() {
            FakeWindow.all.push(this);
        }
        on(event: string, fn: Handler): this {
            this.handlers.set(event, [...(this.handlers.get(event) ?? []), fn]);
            return this;
        }
        isDestroyed(): boolean {
            return this.destroyed;
        }
        /** What Electron's quit (or destroy()) does in the end: the window is gone, "closed" goes out */
        destroy(): void {
            if (this.destroyed) return;
            this.destroyed = true;
            for (const fn of this.handlers.get("closed") ?? []) fn();
        }
    }
    const listeners = new Map<string, Handler>();
    return {
        BrowserWindow: FakeWindow,
        ipcMain: {
            listeners,
            on: (channel: string, fn: Handler) => listeners.set(channel, fn),
            removeListener: (channel: string) => listeners.delete(channel)
        }
    };
});

import { BrowserWindow, ipcMain } from "electron";

import { WakeEars } from "../../src/main/voice/wake";
import { normalizeVoice } from "../../src/shared/voice";

type Fake = { isDestroyed(): boolean; destroy(): void; webContents: unknown };
const windows = (): Fake[] => (BrowserWindow as unknown as { all: Fake[] }).all;
const open = (): Fake[] => windows().filter((w) => !w.isDestroyed());
/** The listening page says its spotter is loaded and listening */
const pageReady = (w: Fake): void => {
    const fn = (ipcMain as unknown as { listeners: Map<string, (...a: unknown[]) => void> }).listeners.get("wake:model");
    fn?.({ sender: w.webContents }, "ready", null);
};

function ears(): WakeEars {
    let e: WakeEars | null = null;
    e = new WakeEars({
        settings: () => normalizeVoice({ ears: true }),
        endpoint: () => ({ url: "http://127.0.0.1:1", token: "t" }),
        voiceprint: () => true,
        mic: () => "granted",
        quiet: () => ({ locked: false, call: false, meeting: false, working: false, busy: false }),
        called: () => undefined,
        // as in the app: any change of its status makes the main process look again whether it should listen
        changed: () => e?.sync(),
        preload: "",
        loadPage: () => undefined
    });
    return e;
}

describe("「常开耳朵」 and quitting", () => {
    beforeEach(() => {
        windows().length = 0;
    });

    it("opens its listening window when switched on and ready", () => {
        const e = ears();
        e.sync();
        expect(open()).toHaveLength(1);
        e.dispose();
    });

    it("once the app quits, its window closes and nothing opens it again", () => {
        const e = ears();
        e.sync();
        e.dispose();
        expect(open()).toHaveLength(0);
        e.sync();
        e.retry();
        expect(open()).toHaveLength(0);
        expect(windows()).toHaveLength(1);
        e.dispose(); // twice is fine (will-quit does it again)
        expect(windows()).toHaveLength(1);
    });

    it("a window the quit closes after that does not come back", () => {
        const e = ears();
        e.sync();
        const first = open()[0]!;
        pageReady(first);
        expect(e.status().state).toBe("listening");
        // the quit begins: the ears stand down first (index.ts), then Electron closes what is left
        e.dispose();
        first.destroy();
        expect(open()).toHaveLength(0);
        expect(windows()).toHaveLength(1);
    });

    it("without that, a window closed by the quit reopened itself at once: the bug that kept the app from quitting", () => {
        const e = ears();
        e.sync();
        pageReady(open()[0]!);
        open()[0]!.destroy(); // Electron's quit closing it, ears not told
        expect(open()).toHaveLength(1);
        e.dispose();
    });
});
