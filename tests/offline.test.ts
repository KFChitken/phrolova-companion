import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { formatTime, offlineContext, offlineCost, offlineDisplay, offlineMessages, offlineUsage, validOfflineTurns } from "../src/shared/offline.ts";

describe("talking on the phone while the Mac is away", () => {
    it("shows her reply without its tags, a tag still being written too", () => {
        assert.equal(offlineDisplay("〔平静·点头〕好啊。〔开心〕明天见"), "好啊。明天见");
        assert.equal(offlineDisplay("嗯。〔开"), "嗯。");
        assert.equal(offlineDisplay("〔静默〕"), "");
    });

    it("tells her it is the phone, and the time", () => {
        const now = new Date(2026, 11, 10, 21, 5);
        assert.equal(offlineContext(now, ["Mac 不在"]), `<context>\n现在：${formatTime(now)}\nMac 不在\n对方这条消息是用手机发给你的。\n</context>`);
    });

    it("sends the Mac's conversation, what came after, and the new message (sides alternating, yours first)", () => {
        const now = new Date(2026, 11, 10, 21, 5);
        const at = (h: number, m: number): string => new Date(2026, 11, 10, h, m).toISOString();
        const messages = offlineMessages(
            [
                { role: "assistant", content: "〔平静〕早。" },
                { role: "user", content: "<context>\n现在：…\n</context>\n早" },
                { role: "assistant", content: "〔平静〕早上好。" }
            ],
            [
                { t: at(20, 0), role: "user", text: "我出门了" },
                { t: at(20, 1), role: "event", text: "（桌宠被拖动）" },
                { t: at(20, 1), role: "assistant", text: "路上小心。", raw: "〔关心〕路上小心。" },
                { t: at(20, 30), role: "user", text: "到了" }
            ],
            "在吗",
            now,
            ["Mac 不在"]
        );
        assert.deepEqual(
            messages.map((m) => m.role),
            ["user", "assistant", "user", "assistant", "user"]
        );
        assert.equal(messages[0]!.content, "<context>\n现在：…\n</context>\n早");
        assert.equal(messages[3]!.content, "〔关心〕路上小心。");
        // "到了" and the new message are one message of yours, the latest with the whole context
        assert.equal(messages[4]!.content, `<context>\n现在：${formatTime(new Date(at(20, 30)))}\n</context>\n到了\n${offlineContext(now, ["Mac 不在"])}\n在吗`);
    });

    it("counts tokens and money as the Mac does", () => {
        const u = offlineUsage({ input_tokens: 1000, cache_read_input_tokens: 20000, output_tokens: 100 });
        assert.deepEqual(u, { input: 1000, cacheWrite: 0, cacheRead: 20000, output: 100 });
        assert.deepEqual(offlineUsage({ output_tokens: 250 }, u), { ...u, output: 250 });
        assert.ok(Math.abs(offlineCost({ input: 3, cacheWrite: 3.75, cacheRead: 0.3, output: 15 }, u) - (0.003 + 0.006 + 0.0015)) < 1e-9);
    });

    it("takes back only well-formed lines, in order", () => {
        const now = Date.parse("2026-12-10T21:00:00.000Z");
        const got = validOfflineTurns(
            [
                { id: "bbbbbbbb", t: "2026-12-10T20:01:00.000Z", role: "assistant", text: "好。", raw: "〔平静〕好。", usage: { input: 5, output: -2 }, model: "claude-sonnet-5-5" },
                { id: "aaaaaaaa", t: "2026-12-10T20:00:00.000Z", role: "user", text: "在吗" },
                { id: "short", t: "2026-12-10T20:00:00.000Z", role: "user", text: "x" },
                { id: "cccccccc", t: "2026-11-01T20:00:00.000Z", role: "user", text: "long ago" },
                { id: "dddddddd", t: "2026-12-10T20:00:00.000Z", role: "event", text: "?" },
                { id: "eeeeeeee", t: "2026-12-10T20:00:00.000Z", role: "user", text: "" },
                "nope"
            ],
            now
        );
        assert.deepEqual(got, [
            { id: "aaaaaaaa", t: "2026-12-10T20:00:00.000Z", role: "user", text: "在吗" },
            { id: "bbbbbbbb", t: "2026-12-10T20:01:00.000Z", role: "assistant", text: "好。", raw: "〔平静〕好。", model: "claude-sonnet-5-5", usage: { input: 5, cacheWrite: 0, cacheRead: 0, output: 0 } }
        ]);
        assert.deepEqual(validOfflineTurns({}, now), []);
    });
});
