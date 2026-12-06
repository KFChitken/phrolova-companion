import { describe, expect, it } from "vitest";

import { acceleratorFrom, prettyHotkey } from "../../src/renderer/src/hotkey";

const key = (code: string, mods: Partial<Record<"ctrlKey" | "metaKey" | "altKey" | "shiftKey", boolean>> = {}) => ({
    code,
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    shiftKey: false,
    ...mods
});

describe("acceleratorFrom", () => {
    it("builds Electron accelerators", () => {
        expect(acceleratorFrom(key("Space", { altKey: true }), true)).toBe("Alt+Space");
        expect(acceleratorFrom(key("KeyP", { metaKey: true, shiftKey: true }), true)).toBe("Command+Shift+P");
        expect(acceleratorFrom(key("F8"), true)).toBe("F8");
    });
    it("needs a modifier unless it is a function key, and ignores lone modifiers", () => {
        expect(acceleratorFrom(key("KeyA"), true)).toBeNull();
        expect(acceleratorFrom(key("AltLeft", { altKey: true }), true)).toBeNull();
    });
    it("shows Mac symbols", () => {
        expect(prettyHotkey("Alt+Space", true)).toBe("⌥空格");
        expect(prettyHotkey("Command+Shift+P", true)).toBe("⌘⇧P");
    });
});
