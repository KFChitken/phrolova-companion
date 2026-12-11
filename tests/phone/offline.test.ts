import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { HandedBack } from "../../src/main/phone/offline";
import type { OfflineTurn } from "../../src/shared/offline";

const turn = (id: string): OfflineTurn => ({ id, t: "2026-12-10T20:00:00.000Z", role: "user", text: id });

describe("lines handed back from the phone", () => {
    it("keeps each line once, across restarts", () => {
        const file = join(mkdtempSync(join(tmpdir(), "phrolova-offline-")), "seen.json");
        const a = new HandedBack(file);
        const first = a.fresh([turn("aaaaaaaa"), turn("bbbbbbbb"), turn("aaaaaaaa")]);
        expect(first.map((t) => t.id)).toEqual(["aaaaaaaa", "bbbbbbbb"]);
        a.remember(first);
        expect(a.fresh([turn("bbbbbbbb"), turn("cccccccc")]).map((t) => t.id)).toEqual(["cccccccc"]);
        // a new run reads them back
        expect(new HandedBack(file).fresh([turn("aaaaaaaa"), turn("dddddddd")]).map((t) => t.id)).toEqual(["dddddddd"]);
    });

    it("remembers only the newest ids, and a damaged file is a fresh start", () => {
        const file = join(mkdtempSync(join(tmpdir(), "phrolova-offline-")), "seen.json");
        const a = new HandedBack(file, 3);
        a.remember(["11111111", "22222222", "33333333", "44444444"].map(turn));
        expect(JSON.parse(readFileSync(file, "utf8"))).toEqual(["22222222", "33333333", "44444444"]);
        expect(a.fresh([turn("11111111")])).toHaveLength(1);
        writeFileSync(file, "{nope");
        expect(new HandedBack(file).fresh([turn("22222222")])).toHaveLength(1);
    });
});
