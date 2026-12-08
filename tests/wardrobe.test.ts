import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { characterOf, cleanName, displayName, gameChoices, groupByGame, groupTitle, labelInGroup, placeOf, pmxInfo, pmxVertexCount } from "../src/shared/wardrobe.ts";
import { normalizeModelEntry } from "../src/shared/config.ts";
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
    assert.equal(who("芙宁娜_荒_by_vk岩_84da/【芙宁娜_荒】材质分离.pmx"), "芙宁娜"); // 原神 now
    assert.equal(who("Shizuku/Shizuku.pmx"), null);
});

const at = (p: string, info?: Parameters<typeof placeOf>[1], manual?: Parameters<typeof placeOf>[2]) => {
    const r = placeOf(D + p, info, manual);
    return `${r.game}/${r.character ?? "-"}${r.manual ? "（手动）" : ""}`;
};

test("models are placed under their game, then their character", () => {
    assert.equal(at("弗洛洛/弗洛洛.pmx"), "鸣潮/弗洛洛");
    assert.equal(at("Phrolova_Hooded.pmx"), "鸣潮/弗洛洛"); // Latin name, as a whole word
    assert.equal(at("尤诺-SapphireMoon_by_绿豆qwq/尤诺.pmx"), "鸣潮/尤诺");
    assert.equal(at("蕾米埃尔_PMX/蕾米埃尔.pmx"), "绝区零/蕾米埃尔");
    assert.equal(at("芬妮-澄意 夕晖蜜约/芬妮-澄意 夕晖蜜约_开关版.pmx"), "尘白禁区/芬妮");
    assert.equal(at("晴-循风谍舞/循风谍舞25.pmx"), "尘白禁区/晴");
    assert.equal(at("芙宁娜_荒_by_vk岩_84da/【芙宁娜_荒】材质分离.pmx"), "原神/芙宁娜");
    assert.equal(at("八重樱/八重樱.pmx"), "崩坏3/八重樱"); // the longer name wins over 原神's 八重 (神子)
    assert.equal(at("Shizuku/Shizuku.pmx"), "其他/-");
    // a single character only on its own: 雅 (星见雅) is not found in 安卡希雅 or 清荷雅弈
    assert.equal(at("【尘白禁区】悖谬-清荷雅弈_by_尘白禁区_79af/悖谬-清荷雅弈.pmx"), "尘白禁区/琴诺");
    assert.equal(at("雅/雅.pmx"), "绝区零/星见雅");
    // Latin names only as words: "encores" is nobody, "iuno_v2" is 尤诺
    assert.equal(at("encores/dance.pmx"), "其他/-");
    assert.equal(at("iuno_v2/iuno_v2.pmx"), "鸣潮/尤诺");
});

test("which game the files name settles names two games share, and places models we cannot name", () => {
    assert.equal(at("布洛妮娅/布洛妮娅.pmx"), "崩坏：星穹铁道/布洛妮娅");
    assert.equal(at("崩坏3/布洛妮娅/布洛妮娅.pmx"), "崩坏3/布洛妮娅"); // a folder a few levels up
    assert.equal(at("布洛妮娅/布洛妮娅.pmx", { name: "x", nameEn: "", comment: "崩坏3rd 官方模型" }), "崩坏3/布洛妮娅");
    // nobody we know, but the PMX says which game: under it, in 「没认出是谁」
    assert.equal(at("某个模型/model.pmx", { name: "シズク", nameEn: "", comment: "模型来源：鸣潮 / 库洛游戏" }), "鸣潮/-");
    // the file names say nothing: the name inside the PMX
    assert.equal(at("某个模型/model.pmx", { name: "卡提希娅", nameEn: "Cartethyia", comment: "" }), "鸣潮/卡提希娅");
    // the folder's name beats the name inside
    assert.equal(at("弗洛洛/弗洛洛.pmx", { name: "芬妮", nameEn: "", comment: "" }), "鸣潮/弗洛洛");
});

test("set by hand wins, and an empty game means not set", () => {
    assert.equal(at("Shizuku/Shizuku.pmx", undefined, { game: "明日方舟", character: "雫" }), "明日方舟/雫（手动）");
    assert.equal(at("弗洛洛/弗洛洛.pmx", undefined, { game: "鸣潮", character: null }), "鸣潮/-（手动）");
    assert.equal(at("弗洛洛/弗洛洛.pmx", undefined, { game: "  ", character: "x" }), "鸣潮/弗洛洛");
    assert.deepEqual(normalizeModelEntry({ name: "a", path: "/a.pmx", group: { game: " 明日方舟 ", character: "" } }), { name: "a", path: "/a.pmx", group: { game: "明日方舟", character: null } });
    assert.deepEqual(normalizeModelEntry({ name: "a", path: "/a.pmx", group: { game: "", character: "x" } }), { name: "a", path: "/a.pmx" });
    assert.equal(normalizeModelEntry({ name: "a" }), null);
});

test("labels inside a group drop her name and the game's", () => {
    assert.equal(labelInGroup("鸣潮 弗洛洛 港风ver", "弗洛洛", "鸣潮"), "港风ver");
    assert.equal(labelInGroup("弗洛洛", "弗洛洛", "鸣潮"), "默认");
    assert.equal(labelInGroup("B弗洛洛lz", "弗洛洛", "鸣潮"), "B弗洛洛lz");
    assert.equal(labelInGroup("克罗瑞娜（变身后形态）", "克罗瑞娜", "尘白禁区"), "默认（变身后形态）");
    assert.equal(displayName(D + "Phrolova_Hooded.pmx"), "Phrolova Hooded"); // not 「Downloads」
    assert.equal(displayName(D + "蕾米埃尔_PMX/蕾米埃尔.pmx"), "蕾米埃尔");
    assert.equal(groupTitle("鸣潮", "弗洛洛"), "鸣潮 · 弗洛洛");
    assert.equal(groupTitle("鸣潮", null), "鸣潮 · 没认出是谁");
    assert.equal(groupTitle("其他", null), "其他");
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

test("the wardrobe goes by game (鸣潮 first), then character (弗洛洛 first, her default outfit on top)", () => {
    const items = [
        "芙宁娜_荒_by_vk岩_84da/【芙宁娜_荒】材质分离.pmx",
        "辰星-琼弦 柔倚身畔/辰星-琼弦 柔倚身畔a1.0.pmx",
        "芬妮-澄意/芬妮-澄意a1.0.pmx",
        "Shizuku/Shizuku.pmx",
        "鸣潮_弗洛洛_港风ver/弗洛洛.pmx",
        "弗洛洛/弗洛洛.pmx",
        "尤诺-SapphireMoon_by_绿豆qwq/尤诺.pmx",
        "蕾米埃尔_PMX/蕾米埃尔.pmx",
        "安卡希雅-时之重奏 缘音回响/安卡希雅-时之重奏 缘音回响/安卡希雅-时之重奏 缘音回响a2.0.pmx",
        "芬妮-辉耀 疾速耀星/芬妮-辉耀 疾速耀星a1.0.pmx",
        "某个模型/model.pmx"
    ].map((p) => ({ name: p, path: D + p, place: placeOf(D + p, p.startsWith("某个") ? { name: "", nameEn: "", comment: "鸣潮" } : null) }));
    const g = groupByGame(items);
    assert.deepEqual(
        g.map((x) => [x.game, x.total]),
        [["鸣潮", 4], ["尘白禁区", 4], ["绝区零", 1], ["原神", 1], ["其他", 1]]
    );
    assert.deepEqual(g[0]!.characters.map((c) => [c.character, c.items.map((i) => i.label)]), [
        ["弗洛洛", ["默认", "港风ver"]],
        ["尤诺", ["SapphireMoon"]],
        [null, ["某个模型"]]
    ]);
    assert.deepEqual(g[1]!.characters.map((c) => c.character), ["安卡希雅", "芬妮", "辰星"]);
    assert.deepEqual(g[1]!.characters[1]!.items.map((x) => x.label), ["澄意", "辉耀 疾速耀星"]);
    assert.deepEqual(g[4]!.characters.map((c) => [c.character, c.items.map((i) => i.label)]), [[null, ["Shizuku"]]]);
    // games set by hand come after the ones we know, before 其他; their characters are offered in 「归到…」
    const manual = [...items, { name: "x", path: D + "x/x.pmx", place: { game: "明日方舟", character: "阿米娅", manual: true } }];
    assert.deepEqual(groupByGame(manual).map((x) => x.game), ["鸣潮", "尘白禁区", "绝区零", "原神", "明日方舟", "其他"]);
    const choices = gameChoices(manual);
    assert.deepEqual(choices.find((c) => c.game === "明日方舟")?.characters, ["阿米娅"]);
    assert.equal(choices[0]!.game, "鸣潮");
    assert.equal(choices[0]!.characters[0], "弗洛洛");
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

/** A PMX header with its texts, UTF-16 (the usual) or UTF-8 */
function pmxWithTexts(texts: string[], utf8 = false): Buffer {
    const enc = (t: string) => (utf8 ? Buffer.from(t, "utf8") : Buffer.from(t, "utf16le"));
    const head = Buffer.alloc(9 + 8);
    head.write("PMX ", 0, "latin1");
    head.writeFloatLE(2, 4);
    head.writeUInt8(8, 8);
    head.writeUInt8(utf8 ? 1 : 0, 9);
    const parts = texts.map((t) => {
        const b = enc(t);
        const len = Buffer.alloc(4);
        len.writeInt32LE(b.length, 0);
        return Buffer.concat([len, b]);
    });
    return Buffer.concat([head, ...parts, Buffer.alloc(4)]);
}

test("a PMX says its own name and comment", () => {
    assert.deepEqual(pmxInfo(pmxWithTexts(["弗洛洛", "Phrolova", "鸣潮 官方模型\r\n禁止二次配布", ""])), { name: "弗洛洛", nameEn: "Phrolova", comment: "鸣潮 官方模型\n禁止二次配布" });
    assert.deepEqual(pmxInfo(pmxWithTexts(["芬妮", "", "尘白禁区", ""], true)), { name: "芬妮", nameEn: "", comment: "尘白禁区" });
    // the comment cut off by the end of what was read: kept as far as it goes
    const cut = pmxWithTexts(["晴", "", "尘白禁区 晴 循风谍舞", ""]);
    assert.equal(pmxInfo(cut.subarray(0, cut.length - 14))?.comment.startsWith("尘白禁区"), true);
    assert.equal(pmxInfo(Buffer.from("not a model")), null);
});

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
