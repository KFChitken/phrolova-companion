import { existsSync, mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { dayKey, DEFAULT_PROFILE, MemoryStore, shiftDay } from "../../src/main/chat/memory";

const at = (s: string): Date => new Date(s);

function store(now = at("2026-12-06T20:00:00")): { m: MemoryStore; dir: string; clock: { now: Date } } {
    const dir = mkdtempSync(join(tmpdir(), "phrolova-mem-"));
    const clock = { now };
    const m = new MemoryStore(dir, "# 人设卡\n测试人设\n", () => clock.now);
    m.ensure();
    return { m, dir, clock };
}

describe("days", () => {
    it("start at 4 AM local time", () => {
        expect(dayKey(at("2026-12-06T03:59:00"))).toBe("2026-12-05");
        expect(dayKey(at("2026-12-06T04:00:00"))).toBe("2026-12-06");
    });
    it("can be shifted across months", () => {
        expect(shiftDay("2026-12-01", 1)).toBe("2026-11-30");
        expect(shiftDay("2026-12-01", -1)).toBe("2026-12-02");
    });
});

describe("MemoryStore", () => {
    it("creates the starting files once and never overwrites them", () => {
        const { m, dir } = store();
        expect(readFileSync(join(dir, "人设卡.md"), "utf8")).toContain("测试人设");
        expect(m.readProfile()).toBe(DEFAULT_PROFILE);
        expect(m.readRelationship()).toContain("初识");
        m.writeProfile("# 关于你\n- 叫 Breeze\n");
        m.ensure();
        expect(m.readProfile()).toContain("Breeze");
    });

    it("keeps the old version in 备份/ whenever a file is rewritten", () => {
        const { m, dir } = store();
        m.writeProfile("# 关于你\n- 第一版\n");
        m.writeProfile("# 关于你\n- 第二版\n");
        m.writeProfile("# 关于你\n- 第二版\n"); // unchanged: no extra backup
        const backups = readdirSync(join(dir, "备份"));
        expect(backups.length).toBe(2);
        expect(backups.some((f) => readFileSync(join(dir, "备份", f), "utf8").includes("第一版"))).toBe(true);
    });

    it("appends chat log lines to the file of their day and reads them back", () => {
        const { m, dir } = store();
        m.appendLog({ t: at("2026-12-06T02:00:00").toISOString(), role: "user", text: "深夜好" });
        m.appendLog({ t: at("2026-12-06T09:00:00").toISOString(), role: "user", text: "早上好" });
        m.appendLog({ t: at("2026-12-06T09:00:05").toISOString(), role: "assistant", text: "……早。", raw: "〔平静〕……早。" });
        expect(m.listLogDays()).toEqual(["2026-12-05", "2026-12-06"]);
        expect(m.readLog("2026-12-06").map((e) => e.text)).toEqual(["早上好", "……早。"]);
        expect(m.recentLog(2).map((e) => e.text)).toEqual(["早上好", "……早。"]);
        expect(m.recentLog(10).length).toBe(3);
        expect(existsSync(join(dir, "聊天记录", "2026-12-05.jsonl"))).toBe(true);
    });

    it("tracks what has been folded into memory", () => {
        const { m } = store();
        const t1 = at("2026-12-06T09:00:00").toISOString();
        const t2 = at("2026-12-06T09:01:00").toISOString();
        m.appendLog({ t: t1, role: "user", text: "一" });
        m.appendLog({ t: t2, role: "user", text: "二" });
        expect(m.unconsolidated().length).toBe(2);
        m.markConsolidated(t1);
        expect(m.unconsolidated().map((e) => e.text)).toEqual(["二"]);
        m.markConsolidated(t2);
        expect(m.unconsolidated()).toEqual([]);
    });

    it("returns the last week of diaries and searches older ones", () => {
        const { m } = store(at("2026-12-10T12:00:00"));
        m.writeDiary("2026-11-01", "# 2026-11-01\n他说起学钢琴的事。");
        m.writeDiary("2026-12-04", "# 2026-12-04\n今天很安静。");
        m.writeDiary("2026-12-10", "# 2026-12-10\n他回来得很晚。");
        expect(m.recentDiaries(7).map((d) => d.day)).toEqual(["2026-12-04", "2026-12-10"]);
        const found = m.searchDiaries("我想重新学钢琴", { exclude: new Set(["2026-12-04", "2026-12-10"]), limit: 3 });
        expect(found.map((d) => d.day)).toEqual(["2026-11-01"]);
    });

    it("counts how often she spoke first today", () => {
        const { m, clock } = store();
        expect(m.proactiveCount()).toBe(0);
        m.bumpProactive();
        m.bumpProactive();
        expect(m.proactiveCount()).toBe(2);
        clock.now = at("2026-12-07T10:00:00");
        expect(m.proactiveCount()).toBe(0);
    });
});
