// Her wand's prop kit on this computer (main/wand.ts): found in the usual folders, unzipped one folder deeper, or in
// the folder you pick; saved once found; her page is told where it is once each time it starts, and may read only the
// three files of it the wand is made of.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const electron = vi.hoisted(() => {
    const handlers = new Map<string, ((...args: unknown[]) => void)[]>();
    return {
        handlers,
        picked: null as string | null,
        dialogs: 0,
        /** Whose page the messages come from */
        sender: null as unknown,
        emit: (channel: string, ...args: unknown[]) => {
            for (const h of handlers.get(channel) ?? []) h({ sender: electron.sender }, ...args);
        }
    };
});

vi.mock("electron", () => ({
    ipcMain: {
        on: (channel: string, h: (...args: unknown[]) => void) => electron.handlers.set(channel, [...(electron.handlers.get(channel) ?? []), h]),
        removeListener: (channel: string, h: (...args: unknown[]) => void) =>
            electron.handlers.set(
                channel,
                (electron.handlers.get(channel) ?? []).filter((x) => x !== h)
            )
    },
    dialog: {
        showOpenDialog: async () => {
            electron.dialogs++;
            return electron.picked ? { canceled: false, filePaths: [electron.picked] } : { canceled: true, filePaths: [] };
        }
    }
}));

import { DEFAULT_CONFIG, type AppConfig } from "../../src/shared/config";
import { KIT_FILES } from "../../src/shared/wand";
import { isKit, kitIn, setupWand } from "../../src/main/wand";

let base = "";

/** A stand-in kit (its three files, empty) in this folder */
function makeKit(dir: string): string {
    for (const rel of Object.values(KIT_FILES)) {
        mkdirSync(join(dir, rel, ".."), { recursive: true });
        writeFileSync(join(dir, rel), "");
    }
    return dir;
}

function fakePet() {
    const sent: unknown[][] = [];
    return { sent, win: { isDestroyed: () => false, webContents: { send: (...a: unknown[]) => sent.push(a) } } };
}

beforeEach(() => {
    base = mkdtempSync(join(tmpdir(), "wand-kit-"));
    electron.handlers.clear();
    electron.picked = null;
    electron.dialogs = 0;
    electron.sender = null;
});
afterEach(() => rmSync(base, { recursive: true, force: true }));

describe("finding her kit", () => {
    it("is a kit when all three files are there", () => {
        const kit = makeKit(join(base, "弗洛洛套件_by_黑夜鸭_abc"));
        expect(isKit(kit)).toBe(true);
        rmSync(join(kit, KIT_FILES.texture));
        expect(isKit(kit)).toBe(false);
        expect(isKit(join(base, "nowhere"))).toBe(false);
    });

    it("is found in a folder, by its name, or one folder deeper (unzipped into a folder of its own)", () => {
        const downloads = join(base, "Downloads");
        mkdirSync(join(downloads, "其他东西"), { recursive: true });
        expect(kitIn(downloads)).toBe(null);
        const deeper = makeKit(join(downloads, "弗洛洛套件_by_黑夜鸭_abc", "弗洛洛套件_by_黑夜鸭_abc"));
        expect(kitIn(downloads)).toBe(resolve(deeper));
        const direct = makeKit(join(base, "picked"));
        // the folder itself
        expect(kitIn(direct)).toBe(resolve(direct));
        expect(kitIn(join(base, "missing"))).toBe(null);
    });
});

describe("the wand's kit for her page", () => {
    it("looks in the usual folders, saves where it found it, and tells her page once since it started", async () => {
        const config: AppConfig = structuredClone(DEFAULT_CONFIG);
        const saves = vi.fn();
        const pet = fakePet();
        const docs = join(base, "Documents");
        const kit = makeKit(join(docs, "弗洛洛套件_by_黑夜鸭_abc"));
        const wand = setupWand({ getConfig: () => config, saveConfig: saves, getPet: () => pet.win as never, searchIn: () => [join(base, "Downloads"), docs] });
        expect(wand.kit()).toBe(null);
        expect(wand.roots()).toEqual([]);
        expect(await wand.find(false)).toBe(true);
        expect(config.platform.kit).toBe(resolve(kit));
        expect(saves).toHaveBeenCalledTimes(1);
        expect(pet.sent).toEqual([["wand:kit", resolve(kit)]]);
        // only its three files may be read
        expect(wand.roots()).toEqual(Object.values(KIT_FILES).map((rel) => resolve(kit, rel)));
        // found again: not told again until her page starts again
        await wand.find(false);
        expect(pet.sent.length).toBe(1);
        expect(saves).toHaveBeenCalledTimes(1);
        // her page started again with the wand as her platform: it is told again, and has not read it yet
        config.platform.look = "wand";
        // (another window saying so does not count)
        electron.sender = { send: () => {} };
        electron.emit("wand:loaded", true);
        expect(wand.loaded).toBe(false);
        electron.sender = pet.win.webContents;
        electron.emit("wand:loaded", true);
        expect(wand.loaded).toBe(true);
        electron.emit("ledge:info", {});
        expect(wand.loaded).toBe(false);
        await vi.waitFor(() => expect(pet.sent.length).toBe(2));
        electron.emit("wand:loaded", true);
        expect(wand.test.state()).toEqual({ kit: resolve(kit), loaded: true, offered: true });
        wand.dispose();
        expect(electron.handlers.get("ledge:info")).toEqual([]);
    });

    it("not in the usual folders: asks for its folder only when told to, and takes only a folder with the kit in it", async () => {
        const config: AppConfig = structuredClone(DEFAULT_CONFIG);
        const pet = fakePet();
        const wand = setupWand({ getConfig: () => config, saveConfig: () => {}, getPet: () => pet.win as never, searchIn: () => [join(base, "Downloads")] });
        expect(await wand.find(false)).toBe(false);
        expect(electron.dialogs).toBe(0);
        // you pick a folder without it
        electron.picked = join(base, "empty");
        mkdirSync(electron.picked);
        expect(await wand.find(true)).toBe(false);
        expect(config.platform.kit).toBe(null);
        // …then the folder it is in
        const kit = makeKit(join(base, "elsewhere", "弗洛洛套件_by_黑夜鸭_abc"));
        electron.picked = join(base, "elsewhere");
        expect(await wand.find(true)).toBe(true);
        expect(electron.dialogs).toBe(2);
        expect(config.platform.kit).toBe(resolve(kit));
        // a kit saved earlier that has since been moved away is not used
        rmSync(kit, { recursive: true });
        expect(wand.kit()).toBe(null);
        expect(wand.roots()).toEqual([]);
        wand.dispose();
    });
});
