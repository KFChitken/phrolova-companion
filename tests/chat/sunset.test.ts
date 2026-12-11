// On her terrace as the sun goes down, the chat knows the sunsets you watched together there before, with that
// evening's diary when it is older than the last week's; memory folding is asked to write a sunset into her diary.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { buildConsolidationRequest } from "../../src/main/chat/consolidate";
import { ChatCore } from "../../src/main/chat/core";
import { MemoryStore } from "../../src/main/chat/memory";
import { FakeProvider } from "../../src/main/chat/provider";
import { UsageLedger } from "../../src/main/chat/usage";
import { DEFAULT_CHAT_SETTINGS, worthRemembering } from "../../src/shared/chat";

const cores: ChatCore[] = [];
afterEach(() => {
    for (const c of cores.splice(0)) c.dispose();
});

function setup(sky: { evening: boolean; times: number[] }) {
    const dir = mkdtempSync(join(tmpdir(), "phrolova-sunset-"));
    const now = new Date("2026-12-11T17:40:00");
    const memory = new MemoryStore(dir, "# 人设卡\n测试用的弗洛洛\n", () => now);
    const ledger = new UsageLedger(join(dir, "usage.json"), () => memory.today());
    const provider = new FakeProvider({ replies: ["〔微笑〕嗯。"], jsonReplies: [] });
    const core = new ChatCore({
        memory,
        ledger,
        getProvider: () => provider,
        getSettings: () => ({ ...DEFAULT_CHAT_SETTINGS }),
        emit: () => undefined,
        sunsets: () => sky,
        now: () => now
    });
    core.init();
    cores.push(core);
    return { memory, provider, core };
}

async function contextOf(t: ReturnType<typeof setup>): Promise<string> {
    t.core.send("你看", "home");
    const start = Date.now();
    while (!t.provider.requests.length) {
        if (Date.now() - start > 2000) throw new Error("timed out");
        await new Promise((r) => setTimeout(r, 2));
    }
    const msgs = t.provider.requests[0]!.messages;
    return String(msgs[msgs.length - 1]!.content);
}

describe("sunsets on her terrace in the chat", () => {
    it("tells her how many you watched together and brings back that evening's diary when it is older than a week", async () => {
        const t = setup({ evening: true, times: [new Date("2026-11-02T17:52:00").getTime(), new Date("2026-11-20T17:47:00").getTime()] });
        t.memory.writeDiary("2026-11-20", "# 2026-11-20\n\n今天和他在观景台看了日落，海是紫色的。\n");
        const ctx = await contextOf(t);
        expect(ctx).toContain("你们在观景台一起看过 2 次日落，上一次是 11 月 20 日（21 天前）。");
        expect(ctx).toContain('<diary day="2026-11-20">');
        expect(ctx).toContain("海是紫色的");
    });

    it("leaves the diary out when it is one of the last week's (she has those anyway)", async () => {
        const t = setup({ evening: true, times: [new Date("2026-12-09T17:46:00").getTime()] });
        t.memory.writeDiary("2026-12-09", "# 2026-12-09\n\n一起看了日落。\n");
        const ctx = await contextOf(t);
        expect(ctx).toContain("一起看过 1 次日落，上一次是 12 月 9 日（2 天前）");
        expect(ctx).not.toContain("那天的日记");
    });

    it("says nothing about sunsets outside the evening, or before you have watched one", async () => {
        const a = setup({ evening: false, times: [new Date("2026-11-20T17:47:00").getTime()] });
        expect(await contextOf(a)).not.toContain("日落");
        const b = setup({ evening: true, times: [] });
        expect(await contextOf(b)).not.toContain("日落");
    });

    it("folds a sunset into her memory like other time together, and asks for it in her diary", () => {
        const dir = mkdtempSync(join(tmpdir(), "phrolova-sunset-fold-"));
        const memory = new MemoryStore(dir, "# 人设卡\n测试\n", () => new Date("2026-12-11T18:00:00"));
        const entry = { t: new Date("2026-12-11T17:52:00").toISOString(), role: "event" as const, text: "太阳在 17:46 落进海里，对方在观景台陪你一起看着（你在栏杆边）。这是你们第一次一起看日落。", together: "sunset" as const };
        expect(worthRemembering([entry])).toBe(true);
        const req = buildConsolidationRequest(memory, [entry]);
        expect(req.user).toContain("第一次一起看日落");
        expect(req.system[0]!.text).toContain("你们在观景台一起看了日落，就写下");
    });
});
