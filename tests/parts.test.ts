import assert from "node:assert/strict";
import { test } from "node:test";

import { cleanPartChoice, findPartSwitches, partKeys, planTrash, trashBlockReason } from "../src/shared/parts.ts";

const mul = (index: number, alpha: number) => ({ index, type: 0, diffuse: [1, 1, 1, alpha] });
const add = (index: number, alpha: number) => ({ index, type: 1, diffuse: [0, 0, 0, alpha] });

test("material morphs that hide or show specific parts are switches", () => {
    const materials = ["脸", "鞋子", "鞋子1", "袖子", "切替パーツ"];
    const switches = findPartSwitches(
        [
            { name: "隐藏鞋子", type: 8, elements: [mul(1, 0), mul(2, 0)] },
            { name: "隐藏袖子", type: 8, elements: [mul(3, 0)] },
            { name: "LUNA切替", type: 8, elements: [add(4, 1)] }, // makes a normally invisible part appear
            { name: "透過", type: 8, elements: [{ index: -1, type: 0, diffuse: [1, 1, 1, 0] }] }, // whole model
            { name: "黒化", type: 8, elements: [{ index: 0, type: 0, diffuse: [0, 0, 0, 1] }] }, // colour only
            { name: "まばたき", type: 1 }, // vertex morph
            { name: "鞋袖全藏", type: 0, indices: [0, 1], ratios: [1, 1] }, // group of two switches
            { name: "表情组合", type: 0, indices: [0, 6], ratios: [1, 1] } // group that also blinks: not a switch
        ],
        materials
    );
    assert.deepEqual(switches, [
        { name: "隐藏鞋子", materials: ["鞋子", "鞋子1"] },
        { name: "隐藏袖子", materials: ["袖子"] },
        { name: "LUNA切替", materials: ["切替パーツ"] },
        { name: "鞋袖全藏", materials: ["鞋子", "鞋子1", "袖子"] }
    ]);
});

test("a wardrobe group exposes the outfit switch and keeps its system material morph internal", () => {
    const morphs = [
        { name: "内部", type: 8, category: 0, elements: [mul(0, 0)] },
        { name: "衣摆", type: 1 },
        { name: "换裙型", type: 0, indices: [0, 1] }
    ];
    assert.deepEqual(findPartSwitches(morphs, ["裙子"], [2]), [{ name: "换裙型", materials: ["裙子"] }]);
});

test("the latest skirt choice replaces the previous one and preserves other accessories", () => {
    const model = {
        parts: [], kinds: [], unseen: [], variantGroups: [["长裙", "短裙"]],
        switches: ["帽子", "长裙", "短裙"].map((name) => ({ name, materials: [] }))
    };
    assert.deepEqual(cleanPartChoice(model, { switchesOn: ["短裙", "帽子", "长裙"] }).switchesOn, ["帽子", "长裙"]);
});

test("every material gets a unique key", () => {
    assert.deepEqual(partKeys(["髪", "服", "髪", "", "髪"]), ["髪", "服", "髪 #2", "部件 4", "髪 #3"]);
});

test("wardrobe display entries expose mixed groups and flat-foot changes in the author's order", () => {
    const morphs = [
        { name: "丝袜消", type: 8, elements: [mul(0, 0)] },
        { name: "勒肉消", type: 1 },
        { name: "平足骨骼", type: 2 },
        { name: "丝袜 OFF", type: 0, indices: [0, 1], ratios: [1, 1] },
        { name: "[Flatfoot]", type: 0, indices: [1, 2], ratios: [1, 1] }
    ];
    assert.deepEqual(findPartSwitches(morphs, ["丝袜"], [4, 3, 4, 99]), [
        { name: "[Flatfoot]", materials: [] },
        { name: "丝袜 OFF", materials: ["丝袜"] },
        { name: "丝袜消", materials: ["丝袜"] }
    ]);
});

test("only parts and switches the model has are kept", () => {
    const model = { parts: ["髪", "服", "鞋子"], kinds: [], switches: [{ name: "隐藏鞋子", materials: ["鞋子"] }], unseen: [] };
    assert.deepEqual(cleanPartChoice(model, { hidden: ["鞋子", "不存在", 3, "髪", "鞋子"], switchesOn: ["隐藏鞋子", "x"] }), {
        hidden: ["髪", "鞋子"],
        switchesOn: ["隐藏鞋子"]
    });
    assert.deepEqual(cleanPartChoice(model, { hidden: "髪" }), { hidden: [], switchesOn: [] });
});

test("model folders that are safe to move to the Trash", () => {
    const home = "/Users/breeze";
    const ok = { home, otherFiles: ["/Users/breeze/Downloads/芬妮/芬妮.pmx"] };
    assert.equal(trashBlockReason("/Users/breeze/Downloads/弗洛洛_LUNA", ok), null);
    assert.equal(trashBlockReason("/Users/breeze/Downloads/弗洛洛/弗洛洛", ok), null);
    assert.equal(trashBlockReason("/Volumes/T7/models/弗洛洛", ok), null);
    assert.equal(trashBlockReason("D:\\MMD\\弗洛洛", { home: "C:\\Users\\breeze", otherFiles: [], ignoreCase: true }), null);
});

test("big folders, system folders and shared folders are never moved to the Trash", () => {
    const home = "/Users/breeze";
    const opts = { home, otherFiles: ["/Users/breeze/Downloads/芬妮/芬妮_隐藏版.pmx", "/Users/breeze/stuff/motions/idle.vmd"] };
    assert.match(trashBlockReason("/Users/breeze/Downloads", opts)!, /大文件夹/);
    assert.match(trashBlockReason("/Users/breeze/Desktop/", opts)!, /大文件夹/);
    assert.match(trashBlockReason("/Users/breeze", opts)!, /个人文件夹/);
    assert.match(trashBlockReason("/Users", opts)!, /个人文件夹/);
    assert.match(trashBlockReason("/", opts)!, /磁盘/);
    assert.match(trashBlockReason("/Volumes/T7", opts)!, /磁盘/);
    assert.match(trashBlockReason("/tmp", opts)!, /大文件夹/);
    assert.match(trashBlockReason("/Applications/MMD", opts)!, /系统/);
    assert.match(trashBlockReason("/Users/breeze/Library/Caches/x", opts)!, /系统/);
    assert.match(trashBlockReason("C:\\Program Files\\MMD", { home: "C:\\Users\\breeze", otherFiles: [], ignoreCase: true })!, /系统/);
    // the other Fenny variant lives in the same folder
    assert.match(trashBlockReason("/Users/breeze/Downloads/芬妮", opts)!, /芬妮_隐藏版\.pmx/);
    // a parent of the idle motion's folder
    assert.match(trashBlockReason("/Users/breeze/stuff/motions", opts)!, /idle\.vmd/);
});

test("on macOS, letter case and Unicode forms do not get around the rules", () => {
    const opts = { home: "/Users/breeze", otherFiles: ["/Users/breeze/Downloads/ダンス/idle.vmd"], ignoreCase: true };
    assert.match(trashBlockReason("/users/Breeze/downloads", opts)!, /大文件夹/);
    // "ダ" written as タ + combining dakuten (how macOS file names often arrive)
    assert.match(trashBlockReason("/Users/breeze/Downloads/タ\u3099ンス", opts)!, /idle\.vmd/);
});

test("several models leaving together: each folder goes once, shared ones only when everything in them leaves", () => {
    const H = "/Users/breeze";
    const D = `${H}/Downloads`;
    // what is on disk: a folder each, two versions sharing one, one loose in 下载, a pack folder holding two models
    const disk: Record<string, string[]> = {
        [`${D}/弗洛洛`]: [`${D}/弗洛洛/弗洛洛.pmx`],
        [`${D}/云篆-点墨化龙`]: [`${D}/云篆-点墨化龙/光腿版.pmx`, `${D}/云篆-点墨化龙/黑丝版.pmx`],
        [`${D}/合集`]: [`${D}/合集/甲/甲.pmx`, `${D}/合集/乙/乙.pmx`],
        [`${D}/合集/甲`]: [`${D}/合集/甲/甲.pmx`],
        [`${D}/合集/乙`]: [`${D}/合集/乙/乙.pmx`],
        [`${D}/巨大`]: [],
        [D]: [`${D}/直接放的.pmx`]
    };
    const opts = (staying: string[]) => ({
        staying,
        home: H,
        dirname: (p: string) => p.slice(0, p.lastIndexOf("/")),
        exists: (p: string) => p in disk || p === D,
        filesInside: (f: string) => (f === `${D}/巨大` ? null : (disk[f] ?? null))
    });
    const all = [`${D}/弗洛洛/弗洛洛.pmx`, `${D}/云篆-点墨化龙/光腿版.pmx`, `${D}/云篆-点墨化龙/黑丝版.pmx`, `${D}/直接放的.pmx`, `${D}/合集/甲/甲.pmx`, `${D}/合集/乙/乙.pmx`];

    // both versions leave: their folder goes, once
    let plan = planTrash([`${D}/云篆-点墨化龙/光腿版.pmx`, `${D}/云篆-点墨化龙/黑丝版.pmx`], opts(all));
    assert.deepEqual(plan, { folders: [`${D}/云篆-点墨化龙`], blocked: [] });
    // only one of them: the other stays in that folder
    plan = planTrash([`${D}/云篆-点墨化龙/光腿版.pmx`], opts(all));
    assert.deepEqual(plan.folders, []);
    assert.match(plan.blocked[0]!.reason, /黑丝版\.pmx/);
    // loose in 下载: never 下载 itself
    plan = planTrash([`${D}/直接放的.pmx`, `${D}/弗洛洛/弗洛洛.pmx`], opts(all));
    assert.deepEqual(plan.folders, [`${D}/弗洛洛`]);
    assert.match(plan.blocked[0]!.reason, /大文件夹/);
    // a model in a folder and another in a folder inside it: the outer folder goes, and takes the inner one with it
    disk[`${D}/合集`] = [`${D}/合集/封面.pmx`, `${D}/合集/甲/甲.pmx`, `${D}/合集/乙/乙.pmx`];
    plan = planTrash([`${D}/合集/甲/甲.pmx`, `${D}/合集/封面.pmx`], opts([...all, `${D}/合集/封面.pmx`]));
    assert.deepEqual(plan.folders, [`${D}/合集/甲`]); // 乙 stays, so 合集 cannot go
    assert.match(plan.blocked[0]!.reason, /乙\.pmx/);
    plan = planTrash([`${D}/合集/甲/甲.pmx`, `${D}/合集/封面.pmx`, `${D}/合集/乙/乙.pmx`], opts([...all, `${D}/合集/封面.pmx`]));
    assert.deepEqual(plan, { folders: [`${D}/合集`], blocked: [] });
    // the idle motion (or any file the app still uses) keeps a folder
    plan = planTrash([`${D}/弗洛洛/弗洛洛.pmx`], opts([...all, `${D}/弗洛洛/待机.vmd`]));
    assert.match(plan.blocked[0]!.reason, /待机\.vmd/);
    // too big to be one model's folder; gone already
    disk[`${D}/巨大`] = [];
    plan = planTrash([`${D}/巨大/x.pmx`, `${D}/没了/y.pmx`], opts(all));
    assert.deepEqual(plan.blocked.map((b) => b.reason), ["文件夹里东西太多，不像是单独一个模型的文件夹", "文件夹已经不在了"]);
    // macOS: names are not case-sensitive
    plan = planTrash([`${D}/弗洛洛/弗洛洛.PMX`], { ...opts(all), ignoreCase: true });
    assert.deepEqual(plan.folders, [`${D}/弗洛洛`]);
});
