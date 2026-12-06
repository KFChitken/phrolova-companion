import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { characterOf, cleanName, displayName, groupWardrobe, pmxVertexCount } from "../src/shared/wardrobe.ts";
import { scanModels } from "../src/main/modelScan.ts";

const D = "/Users/me/Downloads/";
const who = (p: string) => characterOf(D + p)?.character ?? null;

test("models are placed by character name or by form name", () => {
    assert.equal(who("芬妮-辉耀 疾速耀星/芬妮-辉耀 疾速耀星a1.0.pmx"), "芬妮");
    assert.equal(who("【尘白禁区】咎冠-甜蜜统治_by_神帝宇_677a/咎冠-甜蜜统治（新版）.pmx"), "芬妮"); // 咎冠 is a form of 芬妮
    assert.equal(who("【尘白禁区】辉夜-东流映荷_by_神帝宇_0b48/辉夜-东流映荷.pmx"), "安卡希雅");
    assert.equal(who("【尘白禁区】云篆-点墨化龙/云篆-点墨化龙（光腿版）.pmx"), "辰星");
    assert.equal(who("【尘白禁区】悖谬-清荷雅弈_by_尘白禁区_79af/悖谬-清荷雅弈.pmx"), "琴诺");
    assert.equal(who("【尘白禁区】咎冠-初晴金雪_by_神帝宇_46ee/咎冠-初晴金雪.pmx"), "芬妮"); // not 晴
    assert.equal(who("薇蒂雅-龙舌兰 舞夜与焰/薇蒂雅-龙舌兰 舞夜与焰a1.0.pmx"), "薇蒂雅");
    assert.equal(who("【尘白禁区】瑟瑞斯-斑斓水色_逆兔.ver_极地羽翼_by_神帝宇/seruisi-nitu.pmx"), "瑟瑞斯");
    assert.equal(who("鸣潮_弗洛洛_港风ver/弗洛洛.pmx"), "弗洛洛");
    assert.equal(who("B弗洛洛lz_by_PAX7654_856e/B弗洛洛lz/B弗洛洛lz.pmx"), "弗洛洛");
    assert.equal(who("芙宁娜_荒_by_vk岩_84da/【芙宁娜_荒】材质分离.pmx"), null);
});

test("display names drop download clutter and version numbers", () => {
    assert.equal(cleanName("【尘白禁区】凯茜娅-远曲独舞_by_神帝宇_e28f8e1a4320512103e3960291f5ff86"), "凯茜娅-远曲独舞");
    assert.equal(displayName(D + "芬妮-澄意 夕晖蜜约/芬妮-澄意 夕晖蜜约a1.0.pmx"), "芬妮-澄意 夕晖蜜约");
    assert.equal(displayName(D + "晴-霆光 清光虔愿/晴-霆光 清光虔愿丝袜a1.0.pmx"), "晴-霆光 清光虔愿丝袜");
    assert.equal(displayName(D + "克罗瑞娜/克罗瑞娜a1.0（变身后形态）.pmx"), "克罗瑞娜（变身后形态）");
    assert.equal(displayName(D + "芙提雅-大老师/大老师1.0.pmx"), "芙提雅-大老师");
    assert.equal(displayName(D + "晴-循风谍舞/循风谍舞25.pmx"), "晴-循风谍舞");
    assert.equal(displayName(D + "【尘白禁区】苔丝-秘密约会_腰丝.ver_极地羽翼_by_神帝宇/taisi-yaosi.pmx"), "苔丝-秘密约会 腰丝.ver 极地羽翼");
    assert.equal(displayName(D + "芬妮泳装_by_Colorcat_f93c/芬妮.pmx"), "芬妮泳装");
    assert.equal(displayName(D + "【尘白禁区】云篆-点墨化龙/云篆-点墨化龙（黑丝版）.pmx"), "云篆-点墨化龙（黑丝版）");
});

test("the wardrobe groups Phrolova first, then characters in roster order, then the rest", () => {
    const paths = [
        "芙宁娜_荒_by_vk岩_84da/【芙宁娜_荒】材质分离.pmx",
        "辰星-琼弦 柔倚身畔/辰星-琼弦 柔倚身畔a1.0.pmx",
        "芬妮-澄意/芬妮-澄意a1.0.pmx",
        "弗洛洛/弗洛洛.pmx",
        "安卡希雅-时之重奏 缘音回响/安卡希雅-时之重奏 缘音回响/安卡希雅-时之重奏 缘音回响a2.0.pmx",
        "芬妮-辉耀 疾速耀星/芬妮-辉耀 疾速耀星a1.0.pmx"
    ].map((p) => ({ name: p, path: D + p }));
    const g = groupWardrobe(paths);
    assert.deepEqual(g.phrolova.map((x) => x.label), ["弗洛洛"]);
    assert.deepEqual(g.snowbreak.map((x) => x.character), ["安卡希雅", "芬妮", "辰星"]);
    assert.deepEqual(g.snowbreak[1]!.items.map((x) => x.label), ["澄意", "辉耀 疾速耀星"]);
    assert.deepEqual(g.others.map((x) => x.label), ["【芙宁娜 荒】材质分离"]);
});

/** Start of a PMX file: magic, version 2.0, 8 globals, four empty names, then the vertex count */
function pmxHeader(vertices: number): Buffer {
    const b = Buffer.alloc(4 + 4 + 1 + 8 + 16 + 4 + 64);
    b.write("PMX ", 0, "latin1");
    b.writeFloatLE(2, 4);
    b.writeUInt8(8, 8);
    b.writeInt32LE(vertices, 9 + 8 + 16);
    return b;
}

test("the vertex count is read from a PMX header", () => {
    assert.equal(pmxVertexCount(pmxHeader(0)), 0);
    assert.equal(pmxVertexCount(pmxHeader(1234)), 1234);
    assert.equal(pmxVertexCount(Buffer.from("Pmd\0")), null);
    assert.equal(pmxVertexCount(pmxHeader(5).subarray(0, 20)), null);
});

test("scanning a folder finds models in sub-folders, skips placeholders and identical copies", () => {
    const root = mkdtempSync(join(tmpdir(), "scan-"));
    const model = Buffer.alloc(20 * 1024, 7);
    const put = (rel: string, data: Buffer) => {
        mkdirSync(join(root, rel, ".."), { recursive: true });
        writeFileSync(join(root, rel), data);
    };
    put("a/芬妮.pmx", model);
    put("b/c/晴.PMX", Buffer.alloc(20 * 1024, 3));
    put("b/copy/芬妮.pmx", model); // same bytes again
    put("tex/empty.pmx", pmxHeader(24)); // placeholder: the 24-vertex box texture packs ship
    put(".hidden/x.pmx", model);
    put("node_modules/y.pmx", Buffer.alloc(20 * 1024, 9));
    put("a/readme.txt", Buffer.from("hi"));
    const r = scanModels(root);
    assert.deepEqual(r.found, [join(root, "a/芬妮.pmx"), join(root, "b/c/晴.PMX")]);
    assert.deepEqual(r.duplicates, [join(root, "b/copy/芬妮.pmx")]);
    // already in the wardrobe: still "found" (so it is counted as already there), and its copies are duplicates
    const again = scanModels(root, [join(root, "b/copy/芬妮.pmx")]);
    assert.deepEqual(again.duplicates, [join(root, "a/芬妮.pmx")]);
});
