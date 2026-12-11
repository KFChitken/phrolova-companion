// Status broadcasts to every window: a window whose page is already gone must not cut short the work that broadcasts
// (the merge smoke once failed when switching her voice off right after the settings page was closed).
import { describe, expect, it, vi } from "vitest";

vi.mock("electron", () => {
    class FakeWindow {
        static all: FakeWindow[] = [];
        sent: unknown[] = [];
        pageGone = false;
        windowGone = false;
        throws = false;
        readonly webContents = {
            isDestroyed: () => this.pageGone,
            send: (channel: string, payload: unknown) => {
                if (this.throws || this.pageGone) throw new TypeError("Object has been destroyed");
                this.sent.push([channel, payload]);
            }
        };
        constructor() {
            FakeWindow.all.push(this);
        }
        isDestroyed(): boolean {
            return this.windowGone;
        }
        static getAllWindows(): FakeWindow[] {
            return FakeWindow.all;
        }
    }
    return { BrowserWindow: FakeWindow };
});

import { BrowserWindow } from "electron";
import { broadcast } from "../../src/main/broadcast";

type Fake = { sent: unknown[]; pageGone: boolean; windowGone: boolean; throws: boolean };

describe("broadcast", () => {
    it("reaches every open window and skips ones whose window or page is gone, without throwing", () => {
        const make = (): Fake => new (BrowserWindow as unknown as new () => Fake)();
        const open = make();
        const pageGone = make();
        pageGone.pageGone = true;
        const windowGone = make();
        windowGone.windowGone = true;
        const failing = make();
        failing.throws = true;
        const after = make();

        expect(() => broadcast("voice:status", { state: "off" })).not.toThrow();
        expect(open.sent).toEqual([["voice:status", { state: "off" }]]);
        expect(after.sent).toEqual([["voice:status", { state: "off" }]]);
        expect(pageGone.sent).toEqual([]);
        expect(windowGone.sent).toEqual([]);
    });
});
