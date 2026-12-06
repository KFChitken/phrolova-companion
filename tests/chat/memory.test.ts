import { existsSync, mkdtempSync, readdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { contentHash, dayKey, DEFAULT_PROFILE, MemoryStore, shiftDay } from "../../src/main/chat/memory";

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

describe("files the program ships", () => {
    const fresh = (legacy: string[] = []) => {
        const dir = mkdtempSync(join(tmpdir(), "phrolova-managed-"));
        return { dir, m: new MemoryStore(dir, "# 人设卡\n新版\n", () => at("2026-12-06T20:00:00"), legacy) };
    };

    it("starts with her thoughts and a three-part profile", () => {
        const { m } = store();
        expect(m.readThoughts()).toContain("# 我的心事");
        expect(m.readProfile()).toContain("## 确定的");
        expect(m.readProfile()).toContain("## 我猜的");
        expect(m.readProfile()).toContain("## 存疑的");
    });

    it("replaces a character card nobody edited, keeping the old one in 备份/", () => {
        const old = "# 人设卡\n旧版\n";
        const { dir, m } = fresh([contentHash(old)]);
        writeFileSync(join(dir, "人设卡.md"), old);
        m.ensure();
        expect(m.readPersona()).toContain("新版");
        expect(existsSync(join(dir, "人设卡（新版）.md"))).toBe(false);
        expect(readdirSync(join(dir, "备份")).some((f) => readFileSync(join(dir, "备份", f), "utf8").includes("旧版"))).toBe(true);
    });

    it("never overwrites an edited card: the new one goes beside it, once", () => {
        const { dir, m } = fresh([contentHash("# 人设卡\n旧版\n")]);
        writeFileSync(join(dir, "人设卡.md"), "# 人设卡\n我自己改过的\n");
        m.ensure();
        expect(m.readPersona()).toContain("我自己改过的");
        expect(readFileSync(join(dir, "人设卡（新版）.md"), "utf8")).toContain("新版");
        // The user looked at it and deleted it: not written again for the same version
        unlinkSync(join(dir, "人设卡（新版）.md"));
        m.ensure();
        expect(existsSync(join(dir, "人设卡（新版）.md"))).toBe(false);
        expect(m.readPersona()).toContain("我自己改过的");
    });

    it("updates a file it wrote itself, and offers the next version of one the user changed", () => {
        const { dir, m } = fresh();
        expect(m.syncManaged("她的过去/总览.md", "第一版")).toBe("created");
        expect(m.syncManaged("她的过去/总览.md", "第一版")).toBe("unchanged");
        expect(m.syncManaged("她的过去/总览.md", "第二版")).toBe("updated");
        expect(readFileSync(join(dir, "她的过去", "总览.md"), "utf8")).toBe("第二版");
        writeFileSync(join(dir, "她的过去", "总览.md"), "第二版，加了我的补充");
        expect(m.syncManaged("她的过去/总览.md", "第三版")).toBe("offered");
        expect(m.syncManaged("她的过去/总览.md", "第三版")).toBe("kept");
        expect(readFileSync(join(dir, "她的过去", "总览（新版）.md"), "utf8")).toBe("第三版");
        expect(readFileSync(join(dir, "她的过去", "总览.md"), "utf8")).toContain("我的补充");
        // Once the user copies the new version over, it is tracked again
        writeFileSync(join(dir, "她的过去", "总览.md"), "第三版");
        expect(m.syncManaged("她的过去/总览.md", "第三版")).toBe("unchanged");
        expect(m.syncManaged("她的过去/总览.md", "第四版")).toBe("updated");
    });
});
