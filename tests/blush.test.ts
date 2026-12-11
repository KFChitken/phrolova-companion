import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { makeTestModel } from "../scripts/make-test-model.mjs";
import { createBlushService } from "../src/main/blush.ts";
import { adaptBlush, BLUSH_ADAPTER_VERSION, blushTexture, blushTexturePath } from "../src/shared/blushAdapt.ts";
import { isBlushOrTearMorph, isFaceOverlayMaterial } from "../src/shared/faceOverlay.ts";
import { findPartSwitches } from "../src/shared/parts.ts";
import {
    addAlpha, type MaterialMorphEntry, type PmxModel, readPmx, vertexPosition, type VertexMorphEntry, withPosition, writePmx
} from "../src/shared/pmxFile.ts";

const dir = mkdtempSync(join(tmpdir(), "blush-"));
const model = (name: string, opts: Parameters<typeof makeTestModel>[1]): Uint8Array => {
    const path = join(dir, `${name}.pmx`);
    makeTestModel(path, opts);
    return new Uint8Array(readFileSync(path));
};
const face = model("face", { face: true, round: true, legs: true });
const flat = model("flat", { face: true });
const plain = model("plain", {});

const morph = (m: PmxModel, name: string) => m.morphs.find((x) => x.name === name);
const material = (m: PmxModel, name: string) => m.materials.findIndex((x) => x.name === name);

test("a PMX written back unchanged is byte for byte the same", () => {
    for (const data of [face, flat, plain]) assert.deepEqual(writePmx(readPmx(data)), data);
});

test("index sizes grow when a model gets more vertices than they can count", () => {
    const written = readPmx(flat);
    assert.ok(written.vertices.length < 255);
    written.globals[2] = 1; // vertex indices in one byte, as small models have them
    const m = readPmx(writePmx(written));
    assert.equal(m.globals[2], 1);
    const v = m.vertices[0]!;
    while (m.vertices.length < 300) m.vertices.push(v);
    m.faces.push(299, 298, 297);
    m.materials[0]!.indexCount += 3;
    const back = readPmx(writePmx(m));
    assert.equal(back.globals[2], 2);
    assert.equal(back.vertices.length, 300);
    assert.deepEqual(back.faces.slice(-3), [299, 298, 297]);
    assert.deepEqual(back.morphs.map((x) => x.entries.length), m.morphs.map((x) => x.entries.length));
});

test("a model with no blush gets a painted one that fades in", () => {
    const r = adaptBlush(face);
    assert.equal(r.report.outcome, "added");
    assert.ok(r.data);
    const before = readPmx(face);
    const m = readPmx(r.data);
    // her own vertices are untouched; the blush layers are new vertices after them
    for (let i = 0; i < before.vertices.length; i++) assert.deepEqual(m.vertices[i], before.vertices[i]);
    assert.ok(m.vertices.length > before.vertices.length);

    const soft = material(m, "頬染め(自动)"), deep = material(m, "頬染め濃(自动)"), lines = material(m, "頬染め線(自动)");
    const faceAt = material(m, "顔");
    assert.deepEqual([soft, deep, lines], [faceAt + 1, faceAt + 2, faceAt + 3], "right after her face skin, before her hair");
    for (const i of [soft, deep, lines]) {
        assert.equal(m.materials[i]!.diffuse[3], 0, "hidden until the morph turns it up");
        assert.ok(m.materials[i]!.indexCount > 0);
        assert.equal(m.materials[i]!.flag & 0x10, 0, "no outline");
    }
    assert.deepEqual(m.textures.slice(-3).sort(), ["deep", "lines", "soft"].map((n) => blushTexturePath(n as "soft")).sort());

    const blush = morph(m, "照れ")!;
    assert.equal(blush.type, 8);
    assert.deepEqual((blush.entries as MaterialMorphEntry[]).map((e) => [e.index, e.op, e.values[3]]), [[soft, 1, 1]]);
    const shyest = morph(m, "照れ2")!;
    assert.deepEqual((shyest.entries as MaterialMorphEntry[]).map((e) => e.index).sort(), [soft, deep, lines].sort());

    // the copies follow her face morphs: a morph that moves her face skin moves its copies the same way
    const smile = morph(m, "あ")!;
    const oldSmile = morph(before, "あ")!;
    assert.ok(smile.entries.length >= oldSmile.entries.length);
    for (const name of ["照れ", "照れ2"]) assert.equal(morph(m, name)!.panel, 4);
    const frame = m.frames.find((f) => f.name === "表情");
    if (frame) assert.ok(frame.items.some((it) => it.type === 1 && m.morphs[it.index]?.name === "照れ"), "shown with her expressions");
});

test("the copies of her skin get every face morph of the vertex they copy", () => {
    const before = readPmx(flat);
    const m = readPmx(adaptBlush(flat).data!);
    const n = before.vertices.length;
    // which original each copy came from: same weights and normal, position a hair in front
    for (const mo of m.morphs.filter((x) => x.type === 1)) {
        const orig = before.morphs.find((x) => x.name === mo.name)!;
        const moved = new Set((orig.entries as VertexMorphEntry[]).map((e) => e.index));
        for (const e of mo.entries as VertexMorphEntry[]) {
            if (e.index < n) assert.ok(moved.has(e.index));
        }
    }
    assert.ok(m.vertices.length > n);
});

test("a blush tucked inside the head is moved out once and fades in with its own texture", () => {
    // her blush as many models have it: two quads hidden in the head that 照れ slides out over the cheeks
    const m = readPmx(face);
    const eyeY = 16.9, d = 0.8;
    const base = m.vertices[m.faces[m.materials.slice(0, 1).reduce((s, x) => s + x.indexCount, 0)]!]!;
    const first = m.vertices.length;
    const offsets: VertexMorphEntry[] = [];
    for (const side of [-1, 1]) {
        for (const [x, y] of [[0.2, 0.15], [0.9, 0.15], [0.9, -0.15], [0.2, -0.15]] as const) {
            const shown = [side * x * d, eyeY - 0.42 * d + y * d, -1.2];
            const hidden = [shown[0]! * 0.1, shown[1]!, 0.3];
            offsets.push({ index: m.vertices.length, offset: [shown[0]! - hidden[0]!, 0, shown[2]! - hidden[2]!] });
            m.vertices.push(withPosition(base, hidden));
        }
    }
    const quads = [0, 4].flatMap((o) => [first + o, first + o + 1, first + o + 2, first + o, first + o + 2, first + o + 3]);
    m.faces.push(...quads);
    m.materials.push({ ...m.materials[1]!, name: "表情", indexCount: quads.length });
    m.morphs.push({ name: "照れ", nameEn: "blush", panel: 4, type: 1, entries: offsets });
    const data = writePmx(m);

    const r = adaptBlush(data);
    assert.equal(r.report.outcome, "own");
    const out = readPmx(r.data!);
    const soft = material(out, "頬染め(自动)");
    assert.equal(soft, out.materials.length - 1, "drawn last: its see-through edges must not hide her hair");
    assert.equal(out.materials[soft]!.indexCount, quads.length);
    assert.equal(out.materials[material(out, "表情")]!.indexCount, 0, "taken out of where it was");
    assert.equal(out.materials[soft]!.texture, m.materials[1]!.texture, "its own texture");
    // moved to where 照れ showed it
    const p = vertexPosition(out.vertices[first]!);
    assert.ok(Math.abs(p[2] - -1.2) < 1e-4);
    const blush = morph(out, "照れ")!;
    assert.equal(blush.type, 8);
    assert.deepEqual((blush.entries as MaterialMorphEntry[]).map((e) => e.index), [soft]);
    assert.ok(!out.morphs.some((x) => x.name === "照れ(原)"), "the pop-out itself is gone, not kept beside it");
});

test("models that already fade, or have no face, are left as they are", () => {
    const once = adaptBlush(face).data!;
    const again = adaptBlush(once);
    assert.equal(again.report.outcome, "ready");
    assert.equal(again.data, null);
    const none = adaptBlush(plain);
    assert.equal(none.report.outcome, "skipped");
    assert.equal(none.data, null);
    assert.equal(adaptBlush(new Uint8Array([1, 2, 3])).report.outcome, "skipped");
});

test("an old 照れ that is not a blush is kept as 照れ(原), so group morphs that use 照れ get the new one", () => {
    const m = readPmx(face);
    // a manga mark: a tiny piece by one eye, not a blush over both cheeks
    const base = m.vertices[0]!;
    const first = m.vertices.length;
    for (const [x, y] of [[0.5, 17], [0.55, 17], [0.55, 17.05]]) m.vertices.push(withPosition(base, [x, y, 0.2]));
    m.faces.push(first, first + 1, first + 2);
    m.materials.push({ ...m.materials[1]!, name: "記号", indexCount: 3 });
    m.morphs.push({ name: "照れ", nameEn: "", panel: 4, type: 1, entries: [0, 1, 2].map((k) => ({ index: first + k, offset: [0, 0, -0.5] })) });
    const at = m.morphs.length - 1;
    m.morphs.push({ name: "恥ずかしい", nameEn: "", panel: 4, type: 0, entries: [{ index: at, ratio: 1 }] });
    const out = readPmx(adaptBlush(writePmx(m)).data!);
    assert.equal(out.morphs[at]!.name, "照れ");
    assert.equal(out.morphs[at]!.type, 8);
    assert.equal(morph(out, "照れ(原)")!.type, 1);
    assert.equal(morph(out, "恥ずかしい")!.entries[0]!.index, at);
});

test("material morphs keep pointing at the same materials after the blush materials go in", () => {
    const before = readPmx(face);
    const out = readPmx(adaptBlush(face).data!);
    for (const mo of before.morphs.filter((x) => x.type === 8)) {
        const after = morph(out, mo.name)!;
        const names = (e: MaterialMorphEntry[], m: PmxModel) => e.map((x) => (x.index < 0 ? "*" : m.materials[x.index]!.name));
        assert.deepEqual(names(after.entries as MaterialMorphEntry[], out), names(mo.entries as MaterialMorphEntry[], before));
    }
});

test("the painted textures: colour on the cheeks, nothing at the edges", () => {
    for (const name of ["soft", "deep", "lines"] as const) {
        const t = blushTexture(name, 128);
        assert.equal(t.pixels.length, t.width * t.height * 4);
        const alpha = (x: number, y: number) => t.pixels[(Math.floor(y * t.height) * t.width + Math.floor(x * t.width)) * 4 + 3]!;
        assert.equal(alpha(0.01, 0.01), 0);
        assert.equal(alpha(0.99, 0.99), 0);
        let most = 0;
        for (let i = 3; i < t.pixels.length; i += 4) most = Math.max(most, t.pixels[i]!);
        assert.ok(most > 100, `${name} has colour`);
    }
    assert.equal(addAlpha(1).length, 28);
});

test("blush and tears are expressions, not outfit switches or parts to hide", () => {
    assert.ok(isFaceOverlayMaterial("頬染め(自动)"));
    assert.ok(isFaceOverlayMaterial("頬染め"));
    assert.ok(!isFaceOverlayMaterial("顔"));
    assert.ok(isBlushOrTearMorph("照れ2"));
    assert.ok(!isBlushOrTearMorph("隐藏鞋子"));
    const morphs = [
        { name: "照れ", type: 8, elements: [{ index: 1, type: 1, diffuse: [0, 0, 0, 1] }] },
        { name: "隐藏鞋子", type: 8, elements: [{ index: 0, type: 0, diffuse: [1, 1, 1, 0] }] }
    ];
    assert.deepEqual(findPartSwitches(morphs, ["鞋子", "頬染め(自动)"]).map((s) => s.name), ["隐藏鞋子"]);
});

test("the main process serves the blushing copy and its textures, and nothing when turned off", async () => {
    const path = join(dir, "served.pmx");
    writeFileSync(path, face);
    const off = new Set<string>();
    const service = createBlushService({ reportFile: join(dir, "blush.json"), isOff: (p) => off.has(p) });
    const bytes = service.modelBytes(path);
    assert.ok(bytes);
    assert.equal(readPmx(bytes).morphs.find((x) => x.name === "照れ")!.type, 8);
    assert.equal(service.reports()[path]!.outcome, "added");
    assert.equal(service.modelBytes(join(dir, "plain.pmx")), null);
    assert.equal(service.reports()[join(dir, "plain.pmx")]!.outcome, "skipped");

    const png = service.texture(join(dir, "__blush__", String(BLUSH_ADAPTER_VERSION), "lines.png"))!;
    assert.deepEqual([...png.subarray(1, 4)], [0x50, 0x4e, 0x47]);
    assert.equal(service.texture(join(dir, "__blush__", String(BLUSH_ADAPTER_VERSION), "other.png")), null);
    assert.equal(service.texture(join(dir, "lines.png")), null);

    off.add(path);
    assert.equal(service.modelBytes(path), null);
    off.clear();
    // a changed file is worked out again
    utimesSync(path, new Date(), new Date(Date.now() + 5000));
    assert.ok(service.modelBytes(path));

    const progress: number[] = [];
    const list = await service.refresh([{ path, name: "她" }, { path: join(dir, "gone.pmx"), name: "没了" }], (done) => progress.push(done));
    assert.deepEqual(progress, [1, 2]);
    assert.deepEqual(list.map((r) => [r.name, r.outcome]), [["她", "added"], ["没了", "skipped"]]);
    // what was found is kept for next time
    const again = createBlushService({ reportFile: join(dir, "blush.json"), isOff: () => false });
    assert.equal(again.reports()[path]!.outcome, "added");
});
