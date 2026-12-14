import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { DEFAULT_ACTIONS, normalizeActions, spotifyUri, type ActionSettings } from "../../src/shared/actions";
import type { ChatSource } from "../../src/shared/chat";
import { DEFAULT_LIFE, type LifeNotice } from "../../src/shared/life";
import { DEFAULT_SENSE } from "../../src/shared/sense";
import { fakeFindSong, findSong, pickItunes, readOdesli } from "../../src/main/actions/find";
import {
    asString,
    type BrowserTab,
    closeTabsScript,
    dateLines,
    eventScript,
    fakeHands,
    inTabsScript,
    parseInTabs,
    parseSpotifyNow,
    parseTabs,
    PAUSE_JS,
    reminderScript,
    spotifyOpScript,
    spotifyPlayScript,
    SPOTIFY_NOW_SCRIPT,
    tabRef,
    tabsScript
} from "../../src/main/actions/hands";
import { ActionKeeper, aboutMusic, OWN_PLAYS_PER_DAY } from "../../src/main/actions/keeper";
import { MusicLibrary, splitQuery } from "../../src/main/actions/library";
import { actionRules, lifeRules } from "../../src/main/chat/prompt";
import { parseSentence, readSeek, readVolume } from "../../src/main/chat/text";
import { BROWSERS, SEP } from "../../src/main/sense/probes";

const NOW = new Date("2026-12-09T20:00:00");
const cmds = (raw: string) => parseSentence(raw, null, NOW).commands;

describe("her action tags", () => {
    it("reads music tags and leaves nothing of them in the sentence", () => {
        const p = parseSentence("〔微笑·放歌=晴天 - 周杰伦〕听这个吧。", null, NOW);
        expect(p.display).toBe("听这个吧。");
        expect(p.emotion).toBe("微笑");
        expect(p.commands).toEqual([{ kind: "play", what: "晴天 - 周杰伦" }]);
        expect(cmds("〔平静·放歌=《Lacrimosa》〕")).toEqual([{ kind: "play", what: "Lacrimosa" }]);
        expect(cmds("〔平静·放歌=spotify:track:4uLU6hMCjMI75M1A2tKUQC〕")).toEqual([{ kind: "play", what: "spotify:track:4uLU6hMCjMI75M1A2tKUQC" }]);
        expect(cmds("〔平静·歌单=安静〕")).toEqual([{ kind: "playlist", mood: "安静" }]);
        expect(cmds("〔平静·暂停〕好。")).toEqual([{ kind: "player", op: "pause" }]);
        expect(cmds("〔平静·下一首〕")).toEqual([{ kind: "player", op: "next" }]);
        expect(cmds("〔平静·继续放〕")).toEqual([{ kind: "player", op: "resume" }]);
        expect(cmds("〔平静·上一首〕")).toEqual([{ kind: "player", op: "previous" }]);
        expect(cmds("〔平静·随机=开〕")).toEqual([{ kind: "player", op: "shuffle_on" }]);
        expect(cmds("〔平静·循环=关〕")).toEqual([{ kind: "player", op: "repeat_off" }]);
        expect(cmds("〔平静·跳到=1:30〕")).toEqual([{ kind: "seek", sec: 90 }]);
        // square brackets that are just her two words are a tag too, like the others
        expect(parseSentence("［暂停］", null, NOW).commands).toEqual([{ kind: "player", op: "pause" }]);
    });

    it("reads volumes, links, apps, Do Not Disturb and calendar events", () => {
        expect(cmds("〔平静·音量=40〕")).toEqual([{ kind: "volume", target: "spotify", value: 40, relative: false }]);
        expect(cmds("〔平静·音量=+10〕")).toEqual([{ kind: "volume", target: "spotify", value: 10, relative: true }]);
        expect(cmds("〔平静·电脑音量=-15〕")).toEqual([{ kind: "volume", target: "system", value: -15, relative: true }]);
        expect(cmds("〔平静·音量=300〕")).toEqual([]);
        const long = "https://www.bilibili.com/video/BV1xx411c7mD?p=2&vd_source=0123456789abcdef0123456789abcdef&spm_id_from=333.1007.tianma.1-1-1.click";
        const p = parseSentence(`〔平静·打开=${long}〕给你开了。`, null, NOW);
        expect(p.commands).toEqual([{ kind: "open", what: long }]);
        expect(p.display).toBe("给你开了。");
        expect(cmds("〔平静·打开=备忘录〕")).toEqual([{ kind: "open", what: "备忘录" }]);
        expect(cmds("〔平静·勿扰〕")).toEqual([{ kind: "dnd", on: true }]);
        expect(cmds("〔平静·勿扰=关〕")).toEqual([{ kind: "dnd", on: false }]);
        expect(cmds("〔平静·日历=2026-12-10 15:00 看牙〕")).toEqual([{ kind: "calendar", at: "2026-12-10T15:00", minutes: 60, text: "看牙" }]);
        expect(cmds("〔平静·日历=12-10 15:00 组会，90分钟〕")).toEqual([{ kind: "calendar", at: "2026-12-10T15:00", minutes: 90, text: "组会" }]);
        expect(cmds("〔平静·日历=12-10 15:00 考试 2小时〕")).toEqual([{ kind: "calendar", at: "2026-12-10T15:00", minutes: 120, text: "考试" }]);
        expect(cmds("〔平静·日历=明天 看牙〕")).toEqual([]);
    });

    it("reads the browser tags: a web video paused or played again, a tab closed", () => {
        expect(cmds("〔平静·网页视频=暂停〕停了。")).toEqual([{ kind: "web_media", op: "pause" }]);
        expect(cmds("〔平静·网页视频=继续〕")).toEqual([{ kind: "web_media", op: "resume" }]);
        expect(cmds("〔平静·网页视频=快进〕")).toEqual([]);
        expect(cmds("〔平静·关标签〕关了。")).toEqual([{ kind: "close_tab", match: null }]);
        expect(cmds("〔平静·关标签=「B站」〕")).toEqual([{ kind: "close_tab", match: "B站" }]);
        expect(parseSentence("〔平静·关标签=bilibili〕好。", null, NOW).display).toBe("好。");
    });

    it("volume and time words", () => {
        expect(readVolume("大一点")).toEqual({ value: 10, relative: true });
        expect(readVolume("小点")).toEqual({ value: -10, relative: true });
        expect(readVolume("55%")).toEqual({ value: 55, relative: false });
        expect(readVolume("响")).toBeNull();
        expect(readSeek("2:05")).toBe(125);
        expect(readSeek("1:02:03")).toBe(3723);
        expect(readSeek("1分30秒")).toBe(90);
        expect(readSeek("45秒")).toBe(45);
        expect(readSeek("90")).toBe(90);
        expect(readSeek("副歌")).toBeNull();
    });
});

describe("her action settings", () => {
    it("fills in defaults and cleans what you typed", () => {
        expect(normalizeActions(undefined)).toEqual(DEFAULT_ACTIONS);
        expect(DEFAULT_LIFE.actions).toEqual(DEFAULT_ACTIONS);
        const a = normalizeActions({
            music: false,
            ownMusic: "play",
            maxVolume: 140,
            playlists: [
                { mood: " 安静 ", uri: "https://open.spotify.com/playlist/37i9dQZF1DX4sWSpwq3LiO?si=abc" },
                { mood: "学习", uri: "not a link" },
                { mood: "", uri: "spotify:playlist:37i9dQZF1DX8NTLI2TtZa6" }
            ],
            apps: ["备忘录", " 备忘录 ", "", "Notes"],
            dndOn: "  勿扰开  ",
            remindersApp: true
        });
        expect(a.music).toBe(false);
        expect(a.ownMusic).toBe("play");
        expect(a.maxVolume).toBe(100);
        expect(a.playlists).toEqual([{ mood: "安静", uri: "spotify:playlist:37i9dQZF1DX4sWSpwq3LiO" }]);
        expect(a.apps).toEqual(["备忘录", "Notes"]);
        expect(a.dndOn).toBe("勿扰开");
        expect(a.remindersApp).toBe(true);
        expect(a.calendar).toBe(false);
        expect(a.webMedia).toBe(true);
        expect(a.closeTabs).toBe(true);
        expect(normalizeActions({ webMedia: false, closeTabs: false })).toMatchObject({ webMedia: false, closeTabs: false });
        expect(normalizeActions({ ownMusic: "sometimes" }).ownMusic).toBe("ask");
    });

    it("turns Spotify links into URIs", () => {
        expect(spotifyUri("https://open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC?si=x")).toBe("spotify:track:4uLU6hMCjMI75M1A2tKUQC");
        expect(spotifyUri("https://open.spotify.com/intl-ja/album/1DFixLWuPkv3KT3TnV35m3")).toBe("spotify:album:1DFixLWuPkv3KT3TnV35m3");
        expect(spotifyUri("spotify:playlist:37i9dQZF1DX4sWSpwq3LiO")).toBe("spotify:playlist:37i9dQZF1DX4sWSpwq3LiO");
        expect(spotifyUri("https://example.com/track/4uLU6hMCjMI75M1A2tKUQC")).toBeNull();
        expect(spotifyUri("晴天")).toBeNull();
    });
});

describe("the scripts her hands run", () => {
    it("quotes what she wrote and never uses the variable names AppleScript chokes on", () => {
        expect(asString('a "b" \\ c\nd')).toBe('"a \\"b\\" \\\\ c d"');
        const all = [SPOTIFY_NOW_SCRIPT, spotifyPlayScript("spotify:track:abc"), spotifyOpScript("pause"), spotifyOpScript({ seek: 90 }), spotifyOpScript({ volume: 140 }), reminderScript("交作业", NOW), eventScript('看"牙"', NOW, 90, "工作")];
        for (const s of all) expect(s).not.toMatch(/\bset (st|nd|rd|th) to\b/);
        expect(spotifyPlayScript("spotify:track:abc")).toContain('play track "spotify:track:abc"');
        expect(spotifyOpScript({ volume: 140 })).toContain("set sound volume to 100");
        expect(spotifyOpScript("next")).toContain("next track");
        expect(eventScript('看"牙"', NOW, 90, "工作")).toContain('summary:"看\\"牙\\""');
        expect(eventScript("看牙", NOW, 90, "工作")).toContain('first calendar whose name is "工作"');
        expect(eventScript("看牙", NOW, 90, "")).not.toContain("whose name is");
        expect(dateLines("dueAt", NOW)).toContain(`set time of dueAt to ${20 * 3600}`);
        expect(dateLines("dueAt", NOW).indexOf("set day of dueAt to 1")).toBeLessThan(dateLines("dueAt", NOW).indexOf("set month of dueAt"));
    });

    it("the browser scripts: tabs listed front window first, fixed JavaScript, closing; ids are checked", () => {
        const [chrome, , , arc, safari] = BROWSERS;
        for (const b of [chrome!, arc!, safari!]) {
            const all = [tabsScript(b), inTabsScript(b, [], PAUSE_JS), closeTabsScript(b, [])];
            for (const x of all) expect(x).not.toMatch(/\bset (st|nd|rd|th) to\b/);
            expect(tabsScript(b)).toContain(`if application "${b.app}" is not running then return "not_running"`);
        }
        expect(tabsScript(chrome!)).toContain("mode of w");
        expect(tabsScript(arc!)).toContain("incognito of w");
        expect(tabsScript(safari!)).toContain("current tab of w");
        const RS = "\u001e";
        const out = ["1" + SEP + "11" + SEP + "normal" + SEP + "1" + SEP + "雨 - YouTube" + SEP + "https://www.youtube.com/watch?v=x" + SEP + "0", "2" + SEP + "21" + SEP + "incognito" + SEP + "1" + SEP + "秘密" + SEP + "https://a.example" + SEP + "1", ""].join(RS) + "\n";
        const tabs = parseTabs(out);
        expect(tabs).toEqual([
            { window: "1", tab: "11", private: "no", active: true, title: "雨 - YouTube", url: "https://www.youtube.com/watch?v=x", order: 0 },
            { window: "2", tab: "21", private: "yes", active: true, title: "秘密", url: "https://a.example", order: 1 }
        ]);
        expect(tabRef(chrome!, tabs[0]!)).toBe("tab id 11 of window id 1");
        // nothing she could slip a script into
        expect(tabRef(chrome!, { ...tabs[0]!, tab: '1" & (do shell script "x") & "' })).toBeNull();
        expect(tabRef(safari!, { ...tabs[0]!, tab: "3" })).toBe("tab 3 of window id 1");
        expect(tabRef(arc!, { ...tabs[0]!, tab: "AB-12", window: "W1" })).toBe('tab id "AB-12" of window id "W1"');
        const js = inTabsScript(chrome!, [tabs[0]!], PAUSE_JS);
        expect(js).toContain("execute (tab id 11 of window id 1) javascript ");
        expect(js).toContain("m.pause()");
        expect(inTabsScript(safari!, [{ ...tabs[0]!, tab: "2" }], PAUSE_JS)).toContain("do JavaScript ");
        expect(parseInTabs(["ok:2", "err:12 Executing JavaScript through AppleScript is turned off.", ""].join(RS), 3)).toEqual({ results: ["2", null, null], jsOff: true });
        // Safari's tabs close by place, the last first
        const close = closeTabsScript(safari!, [{ ...tabs[0]!, tab: "2" }, { ...tabs[0]!, tab: "5" }]);
        expect(close.indexOf("tab 5 of")).toBeLessThan(close.indexOf("tab 2 of"));
    });

    it("reads what Spotify says", () => {
        expect(parseSpotifyNow("not_running\n")).toEqual({ running: false, playing: false, volume: null, track: null });
        expect(parseSpotifyNow(`stopped${SEP}55`)).toEqual({ running: true, playing: false, volume: 55, track: null });
        expect(parseSpotifyNow(["playing", "62", "spotify:track:x", "晴天", "周杰伦"].join(SEP))).toEqual({ running: true, playing: true, volume: 62, track: { id: "spotify:track:x", title: "晴天", artist: "周杰伦" } });
    });
});

describe("我们听过的歌", () => {
    const track = (id: string, pos: number, playing = true, title = "晴天", artist = "周杰伦") => ({ id, title, artist, playing, positionSec: pos, durationSec: 269 });

    it("counts a song after half a minute, a loop again, and keeps the time of day", () => {
        const dir = mkdtempSync(join(tmpdir(), "lib-"));
        const clock = { now: new Date("2026-12-09T21:00:00") };
        const lib = new MusicLibrary(join(dir, "听过的歌.json"), () => clock.now);
        expect(lib.observe(track("spotify:track:a", 10))).toBe(false);
        expect(lib.observe(track("spotify:track:a", 20, false))).toBe(false);
        expect(lib.observe(track("spotify:track:a", 31))).toBe(true);
        expect(lib.observe(track("spotify:track:a", 60))).toBe(false);
        // looped back to the start
        expect(lib.observe(track("spotify:track:a", 3))).toBe(false);
        expect(lib.observe(track("spotify:track:a", 40))).toBe(true);
        // local files and made-up ids aren't kept
        expect(lib.observe(track("spotify:local:x", 100))).toBe(false);
        expect(lib.observe({ ...track("晴天\u0000周杰伦", 100) })).toBe(false);
        lib.observe(track("spotify:track:b", 40, true, "Lacrimosa", "Mozart"));
        expect(lib.size).toBe(2);
        const saved = JSON.parse(readFileSync(join(dir, "听过的歌.json"), "utf8")) as { songs: { id: string; plays: number; parts: number[] }[] };
        expect(saved.songs.find((s) => s.id === "spotify:track:a")).toMatchObject({ plays: 2, parts: [0, 0, 2, 0] });
        // read back
        const again = new MusicLibrary(join(dir, "听过的歌.json"), () => clock.now);
        expect(again.size).toBe(2);
        expect(again.find("晴天")?.id).toBe("spotify:track:a");
        expect(again.find("晴天 - 周杰伦")?.id).toBe("spotify:track:a");
        expect(again.find("《晴天》周杰伦")?.id).toBe("spotify:track:a");
        expect(again.find("晴天 - 五月天")).toBeNull();
        expect(again.find("lacrimosa by mozart")?.id).toBe("spotify:track:b");
        expect(again.find("稻香")).toBeNull();
        again.noteByHer("spotify:track:c", "稻香", "周杰伦");
        expect(again.describe(again.find("稻香")!)).toContain("你放过 1 次");
        expect(again.describe(again.find("晴天")!)).toBe("《晴天》— 周杰伦：放过 2 次，最近 12月9日");
        again.clear();
        expect(again.size).toBe(0);
    });

    it("how long you listened each day, songs heard through, and the summary for her memory", () => {
        const dir = mkdtempSync(join(tmpdir(), "lib-"));
        const clock = { now: new Date("2026-12-09T21:00:00") };
        const lib = new MusicLibrary(join(dir, "听过的歌.json"), () => clock.now);
        const heard = (id: string, title: string, artist: string, sec: number, whole: boolean) => lib.noteListen({ id, title, artist, heardSec: sec, whole, at: clock.now.getTime() });
        expect(lib.summary()).toBeNull();
        // plays: half a minute each time through
        for (let i = 0; i < 5; i++) {
            lib.observe(track("spotify:track:a", 3));
            lib.observe(track("spotify:track:a", 40));
        }
        for (let i = 0; i < 2; i++) {
            lib.observe(track("spotify:track:b", 3, true, "Lacrimosa", "Mozart"));
            lib.observe(track("spotify:track:b", 40, true, "Lacrimosa", "Mozart"));
        }
        heard("spotify:track:a", "晴天", "周杰伦", 269, true);
        heard("spotify:track:a", "晴天", "周杰伦", 100, false);
        expect(lib.todaySec()).toBe(369);
        // her day starts at 4 AM
        clock.now = new Date("2026-12-10T05:00:00");
        expect(lib.todaySec()).toBe(0);
        heard("spotify:track:b", "Lacrimosa", "Mozart", 1800, false);
        clock.now = new Date("2026-12-11T20:00:00");
        const sum = lib.summary()!;
        expect(sum).toContain("- 最常听的歌（从 12月9日 开始记）：《晴天》— 周杰伦（5 次，完整听完 1 次）；《Lacrimosa》— Mozart（2 次）");
        // an artist needs a few plays to count
        expect(sum).toContain("- 最常听的歌手：周杰伦（5 次）\n");
        // today isn't in it (her memory is made once a day); days before the first one aren't either
        expect(sum).toContain("- 最近 2 天（12月9日 才开始记）每天听了多久：12月10日 30 分钟、12月9日 6 分钟；一共 36 分钟，平均每天约 18 分钟");
        expect(lib.describe(lib.find("晴天")!)).toBe("《晴天》— 周杰伦：放过 5 次（完整听完 1 次），多在晚上，最近 12月9日");
        // read back after a restart; cleared with the songs
        const again = new MusicLibrary(join(dir, "听过的歌.json"), () => clock.now);
        expect(again.summary()).toBe(sum);
        again.clear();
        expect(again.summary()).toBeNull();
    });

    it("splits what she wrote into a title and an artist", () => {
        expect(splitQuery("晴天 - 周杰伦")).toEqual({ title: "晴天", artist: "周杰伦" });
        expect(splitQuery("晴天—周杰伦")).toEqual({ title: "晴天", artist: "周杰伦" });
        expect(splitQuery("Lacrimosa by Mozart")).toEqual({ title: "Lacrimosa", artist: "Mozart" });
        expect(splitQuery("《晴天》周杰伦")).toEqual({ title: "晴天", artist: "周杰伦" });
        expect(splitQuery("Anti-Hero")).toEqual({ title: "Anti-Hero", artist: "" });
    });
});

describe("finding a song she never heard here", () => {
    const itunes = {
        resultCount: 3,
        results: [
            { kind: "song", trackId: 1, trackName: "晴天 (Live)", artistName: "周杰倫" },
            { kind: "song", trackId: 2, trackName: "晴天", artistName: "周杰倫" },
            { kind: "music-video", trackId: 3, trackName: "晴天", artistName: "周杰倫" }
        ]
    };

    it("picks the song asked for", () => {
        expect(pickItunes(itunes, "晴天")?.id).toBe(2);
        expect(pickItunes(itunes, "晴天 - 五月天")).toBeNull();
        expect(pickItunes({ results: [{ kind: "song", trackId: 9, trackName: "Something Else", artistName: "X" }] }, "晴天")).toBeNull();
        expect(pickItunes("nonsense", "晴天")).toBeNull();
    });

    it("reads song.link's Spotify link", () => {
        const odesli = {
            entitiesByUniqueId: { "SPOTIFY_SONG::abcDEF123456": { title: "晴天", artistName: "Jay Chou" } },
            linksByPlatform: { spotify: { url: "https://open.spotify.com/track/abcDEF123456", nativeAppUriDesktop: "spotify:track:abcDEF123456", entityUniqueId: "SPOTIFY_SONG::abcDEF123456" } }
        };
        expect(readOdesli(odesli)).toEqual({ uri: "spotify:track:abcDEF123456", title: "晴天", artist: "Jay Chou" });
        expect(readOdesli({ linksByPlatform: { spotify: { url: "https://open.spotify.com/track/abcDEF123456" } } })?.uri).toBe("spotify:track:abcDEF123456");
        expect(readOdesli({ linksByPlatform: { appleMusic: { url: "x" } } })).toBeNull();
    });

    it("tries the stores in turn, then song.link", async () => {
        const asked: string[] = [];
        const fetchJson = async (url: string) => {
            asked.push(url);
            if (url.includes("itunes.apple.com") && url.includes("country=TW")) return { status: 200, json: async () => ({ results: [] }) };
            if (url.includes("itunes.apple.com")) return { status: 200, json: async () => itunes };
            return { status: 200, json: async () => ({ linksByPlatform: { spotify: { nativeAppUriDesktop: "spotify:track:abcDEF123456" } } }) };
        };
        expect(await findSong("晴天 - 周杰倫", fetchJson)).toEqual({ uri: "spotify:track:abcDEF123456", title: "晴天", artist: "周杰倫" });
        expect(asked[0]).toContain("country=TW");
        expect(asked[1]).toContain("country=HK");
        expect(asked[2]).toContain("song.link");
        expect(asked[2]).toContain("id=2");
        const down = async () => ({ status: 503, json: async () => ({}) });
        expect(await findSong("晴天", down)).toBeNull();
    });
});

// ---------- the keeper ----------

function setup(over: Partial<ActionSettings> = {}, opts: { meeting?: boolean; supported?: boolean; recent?: string } = {}) {
    const dir = mkdtempSync(join(tmpdir(), "act-"));
    const settings: ActionSettings = { ...DEFAULT_ACTIONS, ...over };
    const sense = { ...DEFAULT_SENSE, neverSites: ["bank.example.com"] };
    const clock = { now: new Date("2026-12-09T21:00:00") };
    const { hands, state } = fakeHands();
    const notices: LifeNotice[] = [];
    const marks: string[] = [];
    const busy = { voice: false };
    const meeting = { on: !!opts.meeting };
    const library = new MusicLibrary(join(dir, "听过的歌.json"), () => clock.now);
    const events: string[] = [];
    const heard: string[] = [];
    const keeper = new ActionKeeper({
        settings: () => settings,
        sense: () => sense,
        hands,
        find: fakeFindSong,
        library,
        statePath: join(dir, "actions-state.json"),
        supported: opts.supported ?? true,
        meeting: () => meeting.on,
        voiceBusy: () => busy.voice,
        notice: (n) => notices.push(n),
        mark: (k) => marks.push(k),
        changed: () => undefined,
        logEvent: (text) => events.push(text),
        onHerSong: (e) => heard.push(e),
        recentBrowser: () => opts.recent ?? null,
        now: () => clock.now,
        pollMs: 5,
        checkMs: 1
    });
    let turn = 0;
    /** One of her replies: start, the tags of each sentence, end */
    async function reply(tags: string[], o: { proactive?: boolean; source?: ChatSource; end?: "done" | "interrupted"; keepBusy?: boolean } = {}) {
        const id = ++turn;
        keeper.onChatEvent({ type: "start", turnId: id, proactive: !!o.proactive, source: o.proactive ? null : (o.source ?? "pet") });
        for (const t of tags) keeper.onCommands(parseSentence(t, null, clock.now).commands, id);
        keeper.onChatEvent({ type: "end", turnId: id, reason: o.end ?? "done" });
        if (!o.keepBusy) await keeper.settle();
        return id;
    }
    return { keeper, state, notices, marks, busy, meeting, settings, clock, library, reply, dir, events, heard };
}

describe("what she does when you ask", () => {
    it("plays a song you listened to, after she has finished speaking", async () => {
        const t = setup();
        t.library.observe({ id: "spotify:track:sunny", title: "晴天", artist: "周杰伦", playing: true, positionSec: 40, durationSec: 269 });
        t.busy.voice = true;
        const id = await t.reply(["〔微笑·放歌=晴天〕听这个吧。"], { keepBusy: true });
        expect(id).toBe(1);
        await new Promise((r) => setTimeout(r, 30));
        // still talking: nothing yet
        expect(t.state.calls).toEqual([]);
        t.busy.voice = false;
        await t.keeper.settle();
        expect(t.state.calls[0]).toBe("play spotify:track:sunny");
        expect(t.marks).toContain("note");
        const st = t.keeper.status();
        expect(st.today).toHaveLength(1);
        expect(st.today[0]).toMatchObject({ ok: true });
        // she hears how it went, once
        expect(t.keeper.contextLines(null)[0]).toContain("你刚才动手的结果");
        expect(t.keeper.contextLines(null)).toEqual([]);
    });

    it("looks up a song it doesn't know; without looking up, opens Spotify's search page", async () => {
        const t = setup();
        await t.reply(["〔平静·放歌=稻香 - 周杰伦〕"]);
        expect(t.state.calls[0]).toMatch(/^play spotify:track:/);
        expect(t.library.find("稻香")?.byHer).toBe(1);
        // her diary will know
        expect(t.events).toEqual(["你给对方放了《稻香》— 周杰伦。"]);
        await t.reply(["〔平静·放歌=找不到的歌〕"]);
        expect(t.state.calls.at(-1)).toBe(`open spotify:search:${encodeURIComponent("找不到的歌")}`);
        expect(t.keeper.status().today.at(-1)).toMatchObject({ ok: false });
        expect(t.keeper.status().today.at(-1)?.note).toContain("搜索页");
        const off = setup({ findNew: false });
        await off.reply(["〔平静·放歌=稻香〕"]);
        expect(off.state.calls).toEqual([`open spotify:search:${encodeURIComponent("稻香")}`]);
    });

    it("plays your playlist for a mood", async () => {
        const t = setup({ playlists: [{ mood: "安静", uri: "spotify:playlist:quiet0001" }] });
        await t.reply(["〔平静·歌单=安静〕"]);
        expect(t.state.calls).toEqual(["play spotify:playlist:quiet0001"]);
        await t.reply(["〔平静·歌单=热闹〕"]);
        expect(t.keeper.status().today.at(-1)?.note).toContain("有：安静");
    });

    it("keeps the volume under your cap; turning it down is always fine", async () => {
        const t = setup({ maxVolume: 60, maxSystemVolume: 50 });
        t.state.spotify = { running: true, playing: true, volume: 40, track: null };
        await t.reply(["〔平静·音量=90〕"]);
        expect(t.state.calls).toEqual(["volume 60"]);
        await t.reply(["〔平静·音量=-30〕"]);
        expect(t.state.calls.at(-1)).toBe("volume 30");
        t.state.spotify.volume = 80; // you set it yourself
        await t.reply(["〔平静·音量=+10〕"]);
        expect(t.state.calls.at(-1)).toBe("volume 30"); // nothing new
        expect(t.keeper.status().today.at(-1)?.note).toContain("上限是 60");
        await t.reply(["〔平静·音量=70〕"]);
        expect(t.state.calls.at(-1)).toBe("volume 70");
        t.state.systemVolume = 20;
        await t.reply(["〔平静·电脑音量=+50〕"]);
        expect(t.state.calls.at(-1)).toBe("system-volume 50");
    });

    it("opens pages and the apps on your list; asks you about others; never the dangerous ones", async () => {
        const t = setup();
        await t.reply(["〔平静·打开=https://www.bilibili.com/video/BV1xx〕"]);
        expect(t.state.calls).toEqual(["open https://www.bilibili.com/video/BV1xx"]);
        await t.reply(["〔平静·打开=bank.example.com/login〕"]);
        expect(t.state.calls).toHaveLength(1);
        expect(t.keeper.status().today.at(-1)?.note).toContain("永远不看");
        await t.reply(["〔平静·打开=备忘录〕"]);
        expect(t.state.calls.at(-1)).toBe("app com.apple.Notes");
        await t.reply(["〔平静·打开=微信〕"]);
        expect(t.state.calls.at(-1)).toBe("app com.apple.Notes");
        expect(t.notices.at(-1)).toMatchObject({ kind: "action", action: "rights", level: "notify" });
        expect(t.notices.at(-1)?.text).toContain("微信");
        await t.reply(["〔平静·打开=终端〕"]);
        expect(t.state.calls.at(-1)).toBe("app com.apple.Notes");
        expect(t.keeper.status().today.at(-1)?.note).toContain("不能开");
        const allowed = setup({ apps: ["终端", "Notes"] });
        await allowed.reply(["〔平静·打开=终端〕", "〔平静·打开=备忘录〕"]);
        // Terminal stays out even when listed; Notes by its English name covers 备忘录
        expect(allowed.state.calls).toEqual(["app com.apple.Notes"]);
    });

    it("Do Not Disturb only through your shortcut; Calendar and Reminders only when you said so", async () => {
        const t = setup();
        await t.reply(["〔平静·勿扰〕"]);
        expect(t.state.calls).toEqual([]);
        expect(t.keeper.status().today.at(-1)?.note).toContain("快捷指令");
        await t.reply(["〔平静·日历=12-10 15:00 看牙〕"]);
        expect(t.state.calls).toEqual([]);
        const on = setup({ dndOn: "勿扰开", dndOff: "勿扰关", calendar: true, calendarName: "生活", remindersApp: true });
        await on.reply(["〔平静·勿扰〕", "〔平静·勿扰=关〕", "〔平静·日历=12-10 15:00 看牙，30分钟〕"]);
        expect(on.state.calls).toEqual(["shortcut 勿扰开", "shortcut 勿扰关", `event ${new Date("2026-12-10T15:00:00").toISOString()} 30 生活 看牙`]);
        await on.keeper.syncReminder({ id: "r1", kind: "remind", at: "2026-12-10T09:00", text: "交作业", createdAt: "" });
        await on.keeper.syncReminder({ id: "r2", kind: "ask", at: "2026-12-10T09:00", text: "面试怎么样", createdAt: "" });
        expect(on.state.calls.at(-1)).toBe(`reminder ${new Date("2026-12-10T09:00:00").toISOString()} 交作业`);
        expect(on.state.calls.filter((c) => c.startsWith("reminder"))).toHaveLength(1);
        await t.keeper.syncReminder({ id: "r1", kind: "remind", at: "2026-12-10T09:00", text: "交作业", createdAt: "" });
        expect(t.state.calls).toEqual([]);
    });

    it("music switched off, or not a Mac: nothing happens and she is told", async () => {
        const t = setup({ music: false, systemVolume: false, openLinks: false });
        await t.reply(["〔平静·放歌=晴天〕", "〔平静·电脑音量=10〕", "〔平静·打开=https://example.com〕"]);
        expect(t.state.calls).toEqual([]);
        const told = t.keeper.contextLines(null)[0]!;
        expect(told).toContain("没让你动 Spotify");
        expect(told).toContain("没让你调电脑的音量");
        expect(told).toContain("没让你打开网页");
        const elsewhere = setup({}, { supported: false });
        await elsewhere.reply(["〔平静·暂停〕"]);
        expect(elsewhere.state.calls).toEqual([]);
    });

    it("a permission macOS hasn't given comes to you as a notification", async () => {
        const t = setup();
        t.state.fail.play = "没有控制「Spotify」的权限：在 系统设置 → 隐私与安全性 → 自动化 里打开";
        await t.reply(["〔平静·放歌=spotify:track:abcdefgh1234〕"]);
        expect(t.notices).toHaveLength(1);
        expect(t.notices[0]!.text).toContain("权限");
        expect(t.marks).toEqual([]);
    });

    it("music waiting for her voice goes on when you say something; an interrupted reply plays nothing", async () => {
        const t = setup();
        t.busy.voice = true;
        await t.reply(["〔平静·放歌=spotify:track:abcdefgh1234〕"], { keepBusy: true });
        await new Promise((r) => setTimeout(r, 20));
        expect(t.state.calls).toEqual([]);
        t.keeper.onChatEvent({ type: "user", text: "谢谢", source: "pet" });
        await t.keeper.settle();
        expect(t.state.calls).toEqual(["play spotify:track:abcdefgh1234"]);
        const cut = setup();
        await cut.reply(["〔平静·放歌=spotify:track:abcdefgh1234〕"], { end: "interrupted" });
        expect(cut.state.calls).toEqual([]);
        expect(cut.keeper.status().today[0]?.note).toContain("打断");
        // pausing doesn't wait
        const pause = setup();
        pause.state.spotify = { running: true, playing: true, volume: 50, track: null };
        pause.busy.voice = true;
        await pause.reply(["〔平静·暂停〕"], { keepBusy: true });
        await pause.keeper.settle();
        expect(pause.state.calls).toEqual(["op pause"]);
    });
});

describe("your browser (level 2)", () => {
    const tab = (window: string, id: string, title: string, url: string, more: Partial<BrowserTab> & { playing?: boolean; started?: boolean } = {}) => ({
        window,
        tab: id,
        private: "no" as const,
        active: false,
        title,
        url,
        order: 0,
        ...more
    });

    it("pauses the videos playing in your browser's tabs and plays those again; never in private windows or on sites she never looks at", async () => {
        const t = setup();
        t.state.browsers["Google Chrome"] = [
            tab("1", "11", "雨 - YouTube", "https://www.youtube.com/watch?v=x", { active: true, playing: true }),
            tab("1", "12", "新闻", "https://news.example.com/", {}),
            tab("2", "21", "秘密", "https://www.bilibili.com/video/BV1", { private: "yes", playing: true, order: 1 }),
            tab("1", "13", "网银", "https://bank.example.com/", { playing: true })
        ];
        await t.reply(["〔平静·网页视频=暂停〕"]);
        expect(t.state.calls).toEqual(["js pause Google Chrome 11,12"]);
        expect(t.keeper.status().today.at(-1)).toMatchObject({ ok: true, what: "暂停了网页里在放的视频（1 个标签）" });
        expect(t.marks).toEqual(["act"]);
        await t.reply(["〔平静·网页视频=继续〕"]);
        expect(t.state.calls.at(-1)).toBe("js resume Google Chrome 11");
        expect(t.keeper.status().today.at(-1)).toMatchObject({ ok: true });
        // nothing paused by her: the tab in front plays again if its video was started before
        t.state.browsers["Google Chrome"]![0]!.playing = false;
        t.state.browsers["Google Chrome"]![0]!.started = true;
        await t.reply(["〔平静·网页视频=继续〕"]);
        expect(t.state.calls.at(-1)).toBe("js play Google Chrome 11");
        expect(t.keeper.status().today.at(-1)).toMatchObject({ ok: true, what: "让 Chrome 里的视频接着放了" });
        await t.reply(["〔平静·网页视频=暂停〕"]);
        await t.reply(["〔平静·网页视频=暂停〕"]);
        expect(t.keeper.status().today.at(-1)?.note).toContain("没有在放的视频");
    });

    it("tells you how to let scripts into the browser when it doesn't; switched off, nothing happens", async () => {
        const t = setup();
        t.state.browsers["Safari"] = [tab("1", "1", "雨", "https://www.youtube.com/", { active: true, playing: true })];
        t.state.jsOff = ["Safari"];
        await t.reply(["〔平静·网页视频=暂停〕"]);
        expect(t.notices).toHaveLength(1);
        expect(t.notices[0]!.text).toContain("允许 Apple 事件中的 JavaScript");
        const off = setup({ webMedia: false, closeTabs: false });
        off.state.browsers["Safari"] = [tab("1", "1", "雨", "https://www.youtube.com/", { active: true, playing: true })];
        await off.reply(["〔平静·网页视频=暂停〕", "〔平静·关标签〕"]);
        expect(off.state.calls).toEqual([]);
        const told = off.keeper.contextLines(null)[0]!;
        expect(told).toContain("没让你暂停或播放网页里的视频");
        expect(told).toContain("没让你关浏览器的标签");
        const none = setup();
        await none.reply(["〔平静·网页视频=暂停〕"]);
        expect(none.keeper.status().today.at(-1)?.note).toBe("没有开着的浏览器");
    });

    it("closes the tab in front of the browser you used last, or the tabs with your words in them (ten at most)", async () => {
        const t = setup({}, { recent: "com.apple.Safari" });
        t.state.browsers["Google Chrome"] = [tab("1", "11", "知乎", "https://www.zhihu.com/", { active: true })];
        t.state.browsers["Safari"] = [tab("1", "1", "雨 - YouTube", "https://www.youtube.com/", { active: true, private: "unknown" }), tab("1", "2", "地图", "https://maps.example/", { private: "unknown" })];
        await t.reply(["〔平静·关标签〕"]);
        expect(t.state.calls).toEqual(["close Safari 1"]);
        // Safari can't say whether a window is private: no title
        expect(t.keeper.status().today.at(-1)?.what).toBe("关掉了 Safari 前面的标签");

        const many = setup();
        many.state.browsers["Google Chrome"] = [
            ...Array.from({ length: 12 }, (_, i) => tab("1", String(100 + i), `B站视频 ${i}`, `https://www.bilibili.com/video/${i}`, { active: i === 0 })),
            tab("1", "200", "B站私信", "https://message.bilibili.com/", { private: "yes" }),
            tab("1", "201", "Gmail", "https://mail.example.com/", {})
        ];
        many.state.browsers["Safari"] = [tab("1", "1", "知乎", "https://www.zhihu.com/", { active: true })];
        await many.reply(["〔平静·关标签=bilibili〕"]);
        expect(many.state.calls).toEqual([`close Google Chrome ${Array.from({ length: 10 }, (_, i) => 100 + i).join(",")}`]);
        const done = many.keeper.status().today.at(-1)!;
        expect(done.what).toContain("关掉了 10 个标签：「B站视频 0」");
        expect(done.what).toContain("还有 2 个没关");
        // two browsers and no word: she asks which
        await many.reply(["〔平静·关标签〕"]);
        expect(many.keeper.status().today.at(-1)?.note).toContain("开着好几个浏览器");
        await many.reply(["〔平静·关标签=淘宝〕"]);
        expect(many.keeper.status().today.at(-1)?.note).toContain("没找到");
    });

    it("never when she speaks first", async () => {
        const t = setup();
        t.state.browsers["Google Chrome"] = [tab("1", "11", "雨", "https://www.youtube.com/", { active: true, playing: true })];
        await t.reply(["〔平静·网页视频=暂停〕", "〔平静·关标签〕"], { proactive: true });
        expect(t.state.calls).toEqual([]);
    });
});

describe("what she does on her own", () => {
    it("asks first by default: a song in a turn where she speaks first isn't played", async () => {
        const t = setup();
        await t.reply(["〔微笑·放歌=晴天〕"], { proactive: true });
        expect(t.state.calls).toEqual([]);
        expect(t.keeper.contextLines(null)[0]).toContain("先问对方");
        const never = setup({ ownMusic: "off" });
        await never.reply(["〔微笑·放歌=晴天〕"], { proactive: true });
        expect(never.state.calls).toEqual([]);
    });

    it("「直接放」: twice a day at most, not in a meeting, a call, or over music already playing", async () => {
        const t = setup({ ownMusic: "play" });
        await t.reply(["〔微笑·放歌=spotify:track:aaaaaaaa1111〕"], { proactive: true });
        expect(t.state.calls).toEqual(["play spotify:track:aaaaaaaa1111"]);
        expect(t.events[0]).toMatch(/^你自己放了.*给对方听。$/);
        // something is playing now
        await t.reply(["〔微笑·放歌=spotify:track:bbbbbbbb2222〕"], { proactive: true });
        expect(t.state.calls).toHaveLength(1);
        expect(t.keeper.status().today.at(-1)?.note).toContain("已经在听歌");
        t.state.spotify.playing = false;
        await t.reply(["〔微笑·放歌=spotify:track:bbbbbbbb2222〕"], { proactive: true });
        expect(t.state.calls).toHaveLength(2);
        t.state.spotify.playing = false;
        await t.reply(["〔微笑·放歌=spotify:track:cccccccc3333〕"], { proactive: true });
        expect(t.state.calls).toHaveLength(2);
        expect(t.keeper.status().ownPlays).toBe(OWN_PLAYS_PER_DAY);
        // what you ask for doesn't count
        await t.reply(["〔微笑·放歌=spotify:track:cccccccc3333〕"]);
        expect(t.state.calls).toHaveLength(3);
        // a new day
        t.clock.now = new Date("2026-12-10T21:00:00");
        t.state.spotify.playing = false;
        t.meeting.on = true;
        await t.reply(["〔微笑·放歌=spotify:track:dddddddd4444〕"], { proactive: true });
        expect(t.state.calls).toHaveLength(3);
        expect(t.keeper.status().today.at(-1)?.note).toContain("开会");
        t.meeting.on = false;
        await t.reply(["〔平静〕嗯。"], { source: "call" });
        await t.reply(["〔微笑·放歌=spotify:track:dddddddd4444〕"], { proactive: true });
        expect(t.state.calls).toHaveLength(3);
        expect(t.keeper.status().today.at(-1)?.note).toContain("视频通话");
    });

    it("only music: no pages, apps or volume of the Mac when she speaks first", async () => {
        const t = setup({ ownMusic: "play" });
        await t.reply(["〔平静·打开=https://example.com〕", "〔平静·电脑音量=10〕", "〔平静·勿扰〕"], { proactive: true });
        expect(t.state.calls).toEqual([]);
        expect(t.keeper.contextLines(null)[0]).toContain("你自己开口时不做这些");
    });
});

describe("songs she chose for you: heard through or not", () => {
    const ended = (t: ReturnType<typeof setup>, song: { id?: string; title: string; artist?: string }, whole: boolean) =>
        t.keeper.listenEnded({ id: song.id ?? "spotify:track:zzzz", title: song.title, artist: song.artist ?? "Arvo Pärt", finished: true, whole, heardSec: whole ? 500 : 60, at: t.clock.now.getTime() });

    it("one she picked that only opened Spotify's search page: she learns once when you heard it through, and her diary too", async () => {
        const t = setup({ findNew: false });
        await t.reply(["〔微笑·放歌=Spiegel im Spiegel - Arvo Pärt〕听这个。"]);
        expect(t.state.calls).toEqual([`open spotify:search:${encodeURIComponent("Spiegel im Spiegel - Arvo Pärt")}`]);
        t.keeper.contextLines(null); // how it went
        // any version of it is hers to recognise
        expect(t.keeper.isHerPick({ id: "spotify:track:a", title: "Spiegel im spiegel", artist: "Arvo Pärt" })).toBe(true);
        expect(t.keeper.isHerPick({ id: "spotify:track:b", title: "Pärt: Spiegel im Spiegel", artist: "Arvo Pärt" })).toBe(true);
        expect(t.keeper.isHerPick({ id: "spotify:track:c", title: "Spiegel im Spiegel", artist: "Someone Else" })).toBe(false);
        expect(t.keeper.isHerPick({ id: "spotify:track:d", title: "Fratres", artist: "Arvo Pärt" })).toBe(false);
        // skipped to the end: not heard through
        ended(t, { title: "Spiegel im spiegel" }, false);
        expect(t.keeper.contextLines(null).join("\n")).not.toContain("你挑的歌");
        t.clock.now = new Date("2026-12-10T01:30:00");
        ended(t, { title: "Spiegel im spiegel" }, true);
        expect(t.keeper.contextLines(null).join("\n")).toContain("你挑的歌：对方把你挑的《Spiegel im spiegel》完整听完了一遍（01:30 放完）。");
        expect(t.events.at(-1)).toBe("对方把你挑的《Spiegel im spiegel》完整听完了一遍。");
        // once: the next time through is nothing new
        const n = t.events.length;
        ended(t, { title: "Pärt: Spiegel im Spiegel" }, true);
        expect(t.events).toHaveLength(n);
        expect(t.keeper.contextLines(null).join("\n")).not.toContain("你挑的歌");
        // kept across days, with when you heard it
        const saved = JSON.parse(readFileSync(join(t.dir, "actions-state.json"), "utf8")) as { picks: { title: string; heardAt: string | null }[] };
        expect(saved.picks).toEqual([expect.objectContaining({ title: "Spiegel im Spiegel", heardAt: new Date("2026-12-10T01:30:00").toISOString() })]);
    });

    it("a song you named isn't hers; one she picked when you asked for any song is; a week on it is forgotten", async () => {
        const t = setup();
        t.keeper.onChatEvent({ type: "user", text: "放一下稻香吧", source: "pet" });
        await t.reply(["〔平静·放歌=稻香 - 周杰伦〕好。"]);
        expect(t.keeper.isHerPick({ id: "spotify:track:x", title: "稻香", artist: "周杰伦" })).toBe(false);
        t.keeper.onChatEvent({ type: "user", text: "随便放首歌给我", source: "pet" });
        await t.reply(["〔微笑·放歌=晴天 - 周杰伦〕这首。"]);
        expect(t.keeper.isHerPick({ id: "spotify:track:y", title: "晴天", artist: "周杰伦" })).toBe(true);
        t.clock.now = new Date(t.clock.now.getTime() + 8 * 24 * 60 * 60_000);
        expect(t.keeper.isHerPick({ id: "spotify:track:y", title: "晴天", artist: "周杰伦" })).toBe(false);
    });
});

describe("the music she chose: you pause or skip it", () => {
    const SONG = "spotify:track:aaaaaaaa1111";
    /** Spotify as 「她能看到的」 reads it, `after` seconds on */
    const seen = (t: ReturnType<typeof setup>, after: number, track: { id?: string; pos: number; playing?: boolean; dur?: number }) => {
        t.clock.now = new Date(t.clock.now.getTime() + after * 1000);
        t.keeper.observe({ id: track.id ?? SONG, title: track.id ? "别的歌" : "她的歌", artist: "", playing: track.playing ?? true, positionSec: track.pos, durationSec: track.dur ?? 200 });
    };

    it("a song she put on by herself, paused partway: she minds it once, and knows", async () => {
        const t = setup({ ownMusic: "play" });
        await t.reply([`〔微笑·放歌=${SONG}〕`], { proactive: true });
        seen(t, 2, { pos: 2 });
        seen(t, 10, { pos: 12 });
        expect(t.heard).toEqual([]);
        seen(t, 10, { pos: 20, playing: false });
        expect(t.heard).toEqual(["paused"]);
        expect(t.keeper.contextLines(null).join("\n")).toContain("你挑的歌：对方把你放的《她的歌》暂停了（才放到 0:20）");
        // once: playing it again and pausing again is nothing new
        seen(t, 10, { pos: 20 });
        seen(t, 10, { pos: 30, playing: false });
        expect(t.heard).toEqual(["paused"]);
    });

    it("skipped with a while to go, but not a song that simply ended, nor her own 「下一首」", async () => {
        const skip = setup({ ownMusic: "play" });
        await skip.reply([`〔微笑·放歌=${SONG}〕`], { proactive: true });
        seen(skip, 2, { pos: 2 });
        seen(skip, 10, { id: "spotify:track:other0000001", pos: 1 });
        expect(skip.heard).toEqual(["skipped"]);
        expect(skip.keeper.contextLines(null).join("\n")).toContain("切掉了");

        const ended = setup({ ownMusic: "play" });
        await ended.reply([`〔微笑·放歌=${SONG}〕`], { proactive: true });
        seen(ended, 2, { pos: 185 });
        // read again a minute later (you were away from the keys): it would have ended by then
        seen(ended, 60, { id: "spotify:track:other0000001", pos: 40 });
        expect(ended.heard).toEqual([]);

        const hers = setup({ ownMusic: "play" });
        await hers.reply([`〔微笑·放歌=${SONG}〕`], { proactive: true });
        seen(hers, 2, { pos: 2 });
        await hers.reply(["〔平静·下一首〕好。"]);
        seen(hers, 5, { id: "spotify:track:other0000001", pos: 1 });
        seen(hers, 10, { id: "spotify:track:other0000001", pos: 11 });
        expect(hers.heard).toEqual([]);
        // the next one is still hers: you skip that one
        seen(hers, 30, { id: "spotify:track:third0000001", pos: 1 });
        expect(hers.heard).toEqual(["skipped"]);
    });

    it("a song you asked for isn't hers, unless she asked first; and she minds it only for half an hour", async () => {
        const yours = setup();
        await yours.reply([`〔微笑·放歌=${SONG}〕`]);
        seen(yours, 2, { pos: 2 });
        seen(yours, 10, { pos: 12, playing: false });
        expect(yours.heard).toEqual([]);

        const asked = setup();
        asked.keeper.askedMusic();
        asked.clock.now = new Date(asked.clock.now.getTime() + 60_000);
        await asked.reply([`〔微笑·放歌=${SONG}〕`]);
        seen(asked, 2, { pos: 2 });
        seen(asked, 10, { pos: 12, playing: false });
        expect(asked.heard).toEqual(["paused"]);

        const late = setup({ ownMusic: "play" });
        await late.reply([`〔微笑·放歌=${SONG}〕`], { proactive: true });
        seen(late, 2, { pos: 2 });
        seen(late, 31 * 60, { pos: 20, playing: false });
        expect(late.heard).toEqual([]);
    });

    it("she offers music only when she may play it after asking, nothing plays, and there's no meeting", async () => {
        const t = setup();
        expect(await t.keeper.canAskMusic()).toBe(true);
        t.state.spotify = { running: true, playing: true, volume: 50, track: { id: SONG, title: "x", artist: "" } };
        expect(await t.keeper.canAskMusic()).toBe(false);
        t.state.spotify.playing = false;
        t.meeting.on = true;
        expect(await t.keeper.canAskMusic()).toBe(false);
        t.meeting.on = false;
        expect(await setup({ ownMusic: "play" }).keeper.canAskMusic()).toBe(false);
        expect(await setup({ ownMusic: "off" }).keeper.canAskMusic()).toBe(false);
        expect(await setup({ music: false }).keeper.canAskMusic()).toBe(false);
        expect(await setup({}, { supported: false }).keeper.canAskMusic()).toBe(false);
    });
});

describe("what she knows about music", () => {
    it("your songs and playlists come along only when you talk about music", async () => {
        const t = setup({ playlists: [{ mood: "睡前", uri: "spotify:playlist:night0001" }] });
        t.library.observe({ id: "spotify:track:sunny", title: "晴天", artist: "周杰伦", playing: true, positionSec: 40, durationSec: 269 });
        expect(t.keeper.contextLines({ text: "今天好累", lastReply: "" })).toEqual([]);
        const lines = t.keeper.contextLines({ text: "放首歌吧", lastReply: "" }).join("\n");
        expect(lines).toContain("《晴天》— 周杰伦");
        expect(lines).toContain("睡前");
        // her question was about music: your 「好」 brings the list along
        expect(t.keeper.contextLines({ text: "好啊", lastReply: "要不要听首歌？" }).join("\n")).toContain("晴天");
        expect(aboutMusic("音量小一点")).toBe(true);
        expect(aboutMusic("明天几点起")).toBe(false);
        const off = setup({ music: false });
        expect(off.keeper.contextLines({ text: "放首歌", lastReply: "" })).toEqual([]);
    });

    it("today's listening comes along; her memory's summary is made once a day, only with music and 「记听过的歌」 on", () => {
        const t = setup();
        const end = (id: string, title: string, artist: string, sec: number) =>
            t.keeper.listenEnded({ id, title, artist, finished: true, whole: true, heardSec: sec, at: t.clock.now.getTime() });
        t.library.observe({ id: "spotify:track:sunny", title: "晴天", artist: "周杰伦", playing: true, positionSec: 40, durationSec: 269 });
        end("spotify:track:sunny", "晴天", "周杰伦", 269);
        expect(t.keeper.contextLines(null)).toContain("今天对方在 Spotify 上听了约 4 分钟（程序算的，不算正在放的这首）。");
        const first = t.keeper.musicSummary();
        expect(first).toContain("《晴天》— 周杰伦（1 次，完整听完 1 次）");
        // more the same day: what is in her memory stays as it was (it is cached)
        t.library.observe({ id: "spotify:track:rain", title: "下雨天", artist: "南拳妈妈", playing: true, positionSec: 40, durationSec: 250 });
        end("spotify:track:rain", "下雨天", "南拳妈妈", 250);
        expect(t.keeper.musicSummary()).toBe(first);
        // made again the next day
        t.clock.now = new Date(t.clock.now.getTime() + 24 * 60 * 60_000);
        const next = t.keeper.musicSummary()!;
        expect(next).toContain("《下雨天》— 南拳妈妈（1 次，完整听完 1 次）");
        expect(next).toContain("每天听了多久：12月9日 9 分钟；");
        // not keeping your songs, or no music: none of it
        t.settings.library = false;
        expect(t.keeper.musicSummary()).toBeNull();
        expect(t.keeper.contextLines(null).join("\n")).not.toContain("今天对方");
        expect(setup({ music: false }).keeper.musicSummary()).toBeNull();
    });

    it("her rules list only what you allowed", () => {
        expect(actionRules({ ...DEFAULT_ACTIONS, music: false, systemVolume: false, openLinks: false, openApps: false, webMedia: false, closeTabs: false })).toEqual([]);
        const web = actionRules({ ...DEFAULT_ACTIONS, music: false }).join("\n");
        expect(web).toContain("网页视频=暂停");
        expect(web).toContain("关标签=");
        const all = actionRules({ ...DEFAULT_ACTIONS, dndOn: "勿扰开", calendar: true, remindersApp: true, playlists: [{ mood: "学习", uri: "spotify:playlist:x1234567" }] }).join("\n");
        for (const s of ["放歌=", "歌单=心情", "学习", "暂停", "最多 60", "电脑音量=", "打开=https://", "打开=备忘录", "「勿扰」打开", "日历=", "提醒事项", "先问一句"]) expect(all).toContain(s);
        expect(all).not.toContain("勿扰=关");
        expect(actionRules({ ...DEFAULT_ACTIONS, ownMusic: "play" }).join("\n")).toContain("可以直接放");
        expect(actionRules({ ...DEFAULT_ACTIONS, ownMusic: "off" }).join("\n")).toContain("你自己不主动提放歌");
        expect(lifeRules(DEFAULT_LIFE)).toContain("# 你能在对方电脑上动手的事");
    });
});
