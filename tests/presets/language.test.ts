// 「她说的语言」 English: the Chinese pre-made lines are not said (none are in English yet); she still reacts
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { type BrainDeps, PresetBrain } from "../../src/main/presets/brain";
import { PRESET_LINES } from "../../src/main/presets/lines";
import { DEFAULT_PRESETS, type Reaction } from "../../src/shared/presets";

function brain(language: () => string): PresetBrain {
    const dir = mkdtempSync(join(tmpdir(), "phrolova-presets-lang-"));
    for (const l of PRESET_LINES) writeFileSync(join(dir, `${l.audio}.flac`), "fLaC");
    let s = 7;
    const deps: BrainDeps = {
        dir,
        lines: PRESET_LINES,
        settings: () => ({ ...DEFAULT_PRESETS, enabled: true }),
        mood: () => null,
        stage: () => "熟悉",
        teasing: () => "gradual",
        mild: () => false,
        voiceOn: () => true,
        language,
        meeting: () => false,
        dayOf: (t) => new Date(t - 4 * 3600_000).toISOString().slice(0, 10),
        onOffended: () => undefined,
        logEvent: () => undefined,
        now: () => Date.parse("2026-12-11T12:00:00Z"),
        rand: () => ((s = (s * 16807) % 2147483647) / 2147483647)
    };
    return new PresetBrain(deps);
}

const kinds = (b: PresetBrain, n: number): Reaction["kind"][] =>
    Array.from({ length: n }, () => b.react({ place: "pet", what: { kind: "hide" } }).kind);

describe("pre-made lines and her language", () => {
    it("says Chinese lines while she speaks Chinese", () => {
        expect(kinds(brain(() => "zh"), 20)).toContain("line");
    });

    it("only reacts (no Chinese line) while she speaks English", () => {
        const ks = kinds(brain(() => "en"), 20);
        expect(ks).not.toContain("line");
        expect(ks.every((k) => k === "silent")).toBe(true);
    });

    it("follows a switch at once", () => {
        let lang = "en";
        const b = brain(() => lang);
        expect(kinds(b, 10)).not.toContain("line");
        lang = "zh";
        expect(kinds(b, 20)).toContain("line");
    });
});
