import assert from "node:assert/strict";
import { test } from "node:test";

import { PERCH_AFTER_FLING_MS, PERCH_GAP_MS, PERCH_LET_FINISH_MS, PERCH_OWN_GAP_MS, PERCH_OWN_QUIET_MS, PERCH_SHARE, PerchTalk } from "../src/shared/perchTalk.ts";
import { PERCH_ZONES, WAND_ZONES } from "../src/shared/presets.ts";

/** A seeded random number generator, so a test sees the same draws every run */
function seeded(seed: number): () => number {
    let s = seed >>> 0;
    return () => {
        s = (s * 1664525 + 1013904223) >>> 0;
        return s / 2 ** 32;
    };
}

const QUIET = Infinity;
const T0 = 1_000_000;

test("each thing gets a word about as often as its share, and nothing the rest of the time", () => {
    for (const zone of [...PERCH_ZONES, ...WAND_ZONES]) {
        const rand = seeded(7);
        let said = 0;
        const n = 4000;
        // (a fresh one each time: no gaps in the way)
        for (let i = 0; i < n; i++) if (new PerchTalk(rand).ask(zone, T0, QUIET).say) said++;
        assert.ok(Math.abs(said / n - PERCH_SHARE[zone]) < 0.03, `${zone}: ${said / n} for a share of ${PERCH_SHARE[zone]}`);
    }
    // sitting down and sitting some other way are rare enough that she is not always commenting on herself
    assert.ok(PERCH_SHARE.sit < 0.5 && PERCH_SHARE.shift < PERCH_SHARE.sit);
    // a window flung with her on it always gets a cry
    assert.equal(PERCH_SHARE.fling, 1);
});

test("not again within its gap: the same thing soon after gets nothing, later it may", () => {
    for (const zone of PERCH_ZONES) {
        const talk = new PerchTalk(() => 0);
        assert.equal(talk.ask(zone, T0, QUIET).say, true, zone);
        talk.said(zone, T0);
        assert.equal(talk.ask(zone, T0 + PERCH_GAP_MS[zone] - 1, QUIET).say, false, `${zone} within its gap`);
        // (past the gap of her own doing too, for sitting down and sitting some other way)
        const later = T0 + Math.max(PERCH_GAP_MS[zone], PERCH_OWN_GAP_MS) + 1;
        assert.equal(talk.ask(zone, later, QUIET).say, true, `${zone} after its gap`);
    }
    // only a line she did say counts: asked and refused (she was talking to you), the next time is still open
    const talk = new PerchTalk(() => 0);
    assert.equal(talk.ask("fling", T0, QUIET).say, true);
    assert.equal(talk.ask("fling", T0 + 500, QUIET).say, true);
});

test("sitting down and sitting some other way: her own doing, so no word soon after any line about sitting here, or any line at all", () => {
    const talk = new PerchTalk(() => 0);
    talk.said("ride", T0);
    assert.equal(talk.ask("sit", T0 + PERCH_OWN_GAP_MS - 1, QUIET).say, false);
    assert.equal(talk.ask("shift", T0 + PERCH_OWN_GAP_MS - 1, QUIET).say, false);
    assert.equal(talk.ask("sit", T0 + PERCH_OWN_GAP_MS, QUIET).say, true);
    assert.equal(talk.ask("shift", T0 + PERCH_OWN_GAP_MS, QUIET).say, true);
    // put down on a window by hand she has just said something about being up there: sitting down a moment later, nothing
    const fresh = new PerchTalk(() => 0);
    assert.equal(fresh.ask("sit", T0, 2500).say, false);
    assert.equal(fresh.ask("sit", T0, PERCH_OWN_QUIET_MS - 1).say, false);
    assert.equal(fresh.ask("sit", T0, PERCH_OWN_QUIET_MS).say, true);
    assert.equal(fresh.ask("shift", T0, PERCH_OWN_QUIET_MS - 1).say, false);
});

test("a window flung gets its cry even while she is saying something; carried, she does not talk over herself nor add to a fling", () => {
    const talk = new PerchTalk(() => 0);
    assert.equal(talk.ask("fling", T0, 300).say, true);
    assert.equal(talk.ask("ride", T0, PERCH_LET_FINISH_MS - 1).say, false);
    assert.equal(talk.ask("ride", T0, PERCH_LET_FINISH_MS).say, true);
    talk.said("fling", T0);
    assert.equal(talk.ask("ride", T0 + PERCH_AFTER_FLING_MS - 1, QUIET).say, false);
    assert.equal(talk.ask("ride", T0 + PERCH_AFTER_FLING_MS, QUIET).say, true);
});

test("put back on the edge while she still complains of being picked up: asked again once she has finished, the share drawn once", () => {
    let draws = 0;
    const talk = new PerchTalk(() => {
        draws++;
        return 0;
    });
    const first = talk.ask("back", T0, 1200);
    assert.deepEqual(first, { say: false, retryIn: PERCH_LET_FINISH_MS - 1200 });
    assert.equal(draws, 1);
    // asked again as told: she says it, and no second draw
    assert.deepEqual(talk.ask("back", T0 + PERCH_LET_FINISH_MS - 1200, PERCH_LET_FINISH_MS, true), { say: true });
    assert.equal(draws, 1);
    // still talking then (she said something else meanwhile): nothing, and no third try
    assert.deepEqual(talk.ask("back", T0 + 3000, 400, true), { say: false });
    // the share not coming up, there is nothing to wait for
    const quiet = new PerchTalk(() => 0.99);
    assert.deepEqual(quiet.ask("back", T0, 1200), { say: false });
    // nothing being said, at once
    assert.deepEqual(new PerchTalk(() => 0).ask("back", T0, QUIET), { say: true });
});

test("on her wand: calling it up, her happy way and sending it away are her own doing; coming down when you ask is an answer", () => {
    // called up and sat on: one word for the two at most
    const talk = new PerchTalk(() => 0);
    assert.equal(talk.ask("call", T0, QUIET).say, true);
    talk.said("call", T0);
    assert.equal(talk.ask("sit", T0 + 2500, 2500).say, false);
    assert.equal(talk.ask("sit", T0 + PERCH_OWN_GAP_MS - 1, QUIET).say, false);
    // her happy way, and sending it away, not soon after any word about sitting there, nor any line at all
    assert.equal(talk.ask("charm", T0 + PERCH_OWN_GAP_MS - 1, QUIET).say, false);
    assert.equal(talk.ask("close", T0 + PERCH_OWN_GAP_MS - 1, QUIET).say, false);
    assert.equal(talk.ask("call", T0 + PERCH_OWN_GAP_MS + 1, PERCH_OWN_QUIET_MS - 1).say, false);
    assert.equal(talk.ask("close", T0 + PERCH_OWN_GAP_MS + 1, QUIET).say, true);
    // you had her come down: she answers, though she just said something about sitting there…
    assert.equal(talk.ask("down", T0 + 5000, PERCH_LET_FINISH_MS).say, true);
    // …but not over what she is saying
    assert.equal(new PerchTalk(() => 0).ask("down", T0, PERCH_LET_FINISH_MS - 1).say, false);
    // happy on and off within a few minutes: one word about it
    const happy = new PerchTalk(() => 0);
    happy.said("charm", T0);
    assert.equal(happy.ask("charm", T0 + PERCH_GAP_MS.charm - 1, QUIET).say, false);
    assert.equal(happy.ask("charm", T0 + PERCH_GAP_MS.charm, QUIET).say, true);
    assert.ok(PERCH_GAP_MS.charm >= 3 * 60_000);
});
