// 「她说的语言」: she says the pre-made lines in the language she speaks. The English ones (ids "en.…") have their
// recordings in voice/presets-en; the Chinese ones in voice/presets. Making, counting and the folder follow her language.
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { type BrainDeps, PresetBrain } from "../../src/main/presets/brain";
import { PRESET_LINES } from "../../src/main/presets/lines";
import { DEFAULT_PRESETS, type PresetLine, type PresetStatus, type Reaction } from "../../src/shared/presets";

const MAKING: PresetStatus["making"] = { state: "off", why: "", left: 0, done: 0, current: null };

const ZH = PRESET_LINES.filter((l) => (l.lang ?? "zh") === "zh");
const EN = PRESET_LINES.filter((l) => l.lang === "en");

function brain(language: () => string, opts: { zh?: PresetLine[]; en?: PresetLine[] } = {}): { b: PresetBrain; dir: string; dirEn: string } {
    const root = mkdtempSync(join(tmpdir(), "phrolova-presets-lang-"));
    const dir = join(root, "presets");
    const dirEn = join(root, "presets-en");
    for (const [folder, lines] of [[dir, opts.zh ?? ZH], [dirEn, opts.en ?? EN]] as const) {
        mkdirSync(folder, { recursive: true });
        for (const l of lines) writeFileSync(join(folder, `${l.audio}.flac`), "fLaC");
    }
    let s = 7;
    const deps: BrainDeps = {
        dir,
        dirEn,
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
    return { b: new PresetBrain(deps), dir, dirEn };
}

const said = (b: PresetBrain, n: number): Extract<Reaction, { kind: "line" }>[] =>
    Array.from({ length: n }, () => b.react({ place: "pet", what: { kind: "hide" } })).filter(
        (r): r is Extract<Reaction, { kind: "line" }> => r.kind === "line"
    );
const han = /[㐀-鿿]/;

describe("pre-made lines and her language", () => {
    it("ships every Chinese line in English too, with its own id", () => {
        expect(EN.length).toBe(ZH.length);
        const ids = new Set(PRESET_LINES.map((l) => l.id));
        expect(ids.size).toBe(PRESET_LINES.length);
        for (const l of ZH) expect(ids.has(`en.${l.id}`)).toBe(true);
    });

    it("says Chinese lines while she speaks Chinese, English ones while she speaks English", () => {
        const zh = said(brain(() => "zh").b, 30);
        expect(zh.length).toBeGreaterThan(0);
        expect(zh.every((r) => han.test(r.text) && !r.id.startsWith("en."))).toBe(true);
        const en = said(brain(() => "en").b, 30);
        expect(en.length).toBeGreaterThan(0);
        expect(en.every((r) => !han.test(r.text) && r.id.startsWith("en."))).toBe(true);
    });

    it("plays an English line's recording from presets-en", () => {
        const { b, dirEn } = brain(() => "en");
        const r = said(b, 30)[0]!;
        expect(r.audio).not.toBeNull();
        expect(b.audioPath(r.audio!)).toBe(join(dirEn, `${r.audio}.flac`));
    });

    it("an English line not recorded yet is still said (live, in her English voice)", () => {
        const r = said(brain(() => "en", { en: [] }).b, 30);
        expect(r.length).toBeGreaterThan(0);
        expect(r.every((x) => x.audio === null && !han.test(x.text))).toBe(true);
    });

    it("follows a switch at once", () => {
        let lang = "en";
        const { b } = brain(() => lang);
        expect(said(b, 20).every((r) => r.id.startsWith("en."))).toBe(true);
        lang = "zh";
        expect(said(b, 20).every((r) => !r.id.startsWith("en."))).toBe(true);
    });

    it("makes, counts and opens the lines of the language she speaks", () => {
        let lang = "zh";
        const { b, dir, dirEn } = brain(() => lang, { en: EN.slice(0, 10) });
        expect(b.toMake()).toEqual([]);
        let st = b.status(MAKING, DEFAULT_PRESETS);
        expect([st.language, st.folder, st.lines, st.ready]).toEqual(["zh", dir, ZH.length, new Set(ZH.map((l) => l.audio)).size]);
        lang = "en";
        const todo = b.toMake();
        expect(todo.length).toBe(new Set(EN.map((l) => l.audio)).size - 10);
        expect(todo.every((t) => !han.test(t.text))).toBe(true);
        st = b.status(MAKING, DEFAULT_PRESETS);
        expect([st.language, st.folder, st.lines, st.ready]).toEqual(["en", dirEn, EN.length, 10]);
        // made by the English voice service, which writes to presets-en
        const next = todo[0]!;
        writeFileSync(join(dirEn, `${next.stem}.flac`), "fLaC");
        b.noteMade(next.stem, { ok: true, attempts: 1 }, 4);
        expect(b.audioPath(next.stem)).toBe(join(dirEn, `${next.stem}.flac`));
        expect(b.toMake().length).toBe(todo.length - 1);
        expect(existsSync(join(dir, "made.json"))).toBe(true);
    });
});
