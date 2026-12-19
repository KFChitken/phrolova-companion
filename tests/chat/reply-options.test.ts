import { describe, expect, it } from "vitest";
import { modelOptions, replyOptions } from "../../src/main/chat/provider";

describe("the request fields of her replies", () => {
    it("on Sonnet she thinks a little first, with room for it, and keeps the fallback on a refusal", () => {
        expect(replyOptions("claude-sonnet-5-5")).toEqual({
            max_tokens: 8000,
            thinking: { type: "adaptive" },
            betas: ["server-side-fallback-2026-07-01"],
            fallbacks: "default"
        });
    });

    it("Sonnet's other work (quick decisions, memory, outings) still answers straight away", () => {
        expect(modelOptions("claude-sonnet-5-5")).toMatchObject({ max_tokens: 2048, thinking: { type: "between_tools" } });
    });

    it("the other models answer as before", () => {
        for (const model of ["claude-opus-5-5", "claude-haiku-5-5"] as const) expect(replyOptions(model)).toEqual(modelOptions(model));
    });
});
