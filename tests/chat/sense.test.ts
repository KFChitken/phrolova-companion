import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { DEFAULT_LIFE } from "../../src/shared/life";
import { DEFAULT_SENSE, normalizeSense, type SenseSettings } from "../../src/shared/sense";
import { findLyrics, lyricAt, parseLrc } from "../../src/main/sense/lyrics";
import { BROWSERS, fakeProbes, parseAppInfo, parseNowPlaying, parseSpotify, parseTab, scriptFailure, SEP, SPOTIFY_ID, SPOTIFY_SCRIPT, tabScript } from "../../src/main/sense/probes";
import { cleanTitle, CUE_GAP_MS, howLong, matchesApp, matchesSite, SenseWatcher, SLOW_MS, videoUrl } from "../../src/main/sense/watcher";
import type { ListenEnd } from "../../src/main/sense/listens";
import { lifeRules, proactiveNote } from "../../src/main/chat/prompt";
import { ProactiveScheduler } from "../../src/main/chat/proactive";
import { buildConsolidationRequest } from "../../src/main/chat/consolidate";
import { MemoryStore } from "../../src/main/chat/memory";

const SELF = 4242;
const MIN = 60_000;

function setup(over: Partial<SenseSettings> = {}, opts: { supported?: boolean; herPick?: (song: { id: string; title: string; artist: string }) => boolean } = {}) {
    const dir = mkdtempSync(join(tmpdir(), "sense-"));
    const settings: SenseSettings = { ...DEFAULT_SENSE, ...over };
    const clock = { now: new Date("2026-12-07T15:00:00") };
    const { probes, state } = fakeProbes();
    const calls = { spotify: 0, nowPlaying: 0, tab: 0, front: 0, lyrics: 0 };
    const counted = {
        frontApp: () => (calls.front++, probes.frontApp()),
        isRunning: probes.isRunning,
        spotify: () => (calls.spotify++, probes.spotify()),
        nowPlaying: () => (calls.nowPlaying++, probes.nowPlaying()),
        tab: (b: (typeof BROWSERS)[number]) => (calls.tab++, probes.tab(b))
    };
    let changes = 0;
    const fronts: { name: string; bundleId: string | null }[] = [];
    const ends: ListenEnd[] = [];
    const w = new SenseWatcher({
        onFrontApp: (a) => fronts.push(a),
        onListenEnd: (l) => ends.push(l),
        ...(opts.herPick ? { herPick: opts.herPick } : {}),
        settings: () => settings,
        probes: counted,
        supported: opts.supported ?? true,
        selfPid: SELF,
        lyrics: async (q) => (calls.lyrics++, { instrumental: false, lines: parseLrc(`[00:00.00]${q.title} 一\n[00:30.00]${q.title} 二\n[01:00.00]${q.title} 三`) }),
        statePath: join(dir, "sense-state.json"),
        changed: () => changes++,
        launcher: "终端",
        now: () => clock.now
    });
    const tick = async (ms = SLOW_MS, idle = 0): Promise<void> => {
        clock.now = new Date(clock.now.getTime() + ms);
        await w.poll(idle);
        await new Promise((r) => setTimeout(r, 0)); // lyrics lookups settle
    };
    return { w, settings, state, clock, calls, tick, dir, fronts, ends, changes: () => changes };
}

const chrome = BROWSERS[0]!;
const track = (title: string, extra: Partial<{ positionSec: number; playing: boolean; id: string; durationSec: number; album: string }> = {}) => ({
    ok: true as const,
    value: { title, artist: "Mozart", album: extra.album ?? "Requiem", durationSec: extra.durationSec ?? 190, positionSec: extra.positionSec ?? 10, playing: extra.playing ?? true, id: extra.id ?? `spotify:track:${title}` }
});

describe("reading the Mac's answers", () => {
    it("lsappinfo, Spotify and browser tabs", () => {
        const info = `"CapCut" ASN:0x0-0x1d01d:\n    bundleID="com.lemon.lvoverseas"\n    bundle path="/Applications/CapCut.app"\n    pid = 812 type="Foreground" flavor=3\n`;
        expect(parseAppInfo(info)).toEqual({ name: "CapCut", bundleId: "com.lemon.lvoverseas", pid: 812 });
        expect(parseAppInfo("")).toBeNull();
        const out = ["playing", "Lacrimosa", "Mozart", "Requiem", "190000", "12,5", "spotify:track:1"].join(SEP) + "\n";
        expect(parseSpotify(out)).toEqual({ title: "Lacrimosa", artist: "Mozart", album: "Requiem", durationSec: 190, positionSec: 12.5, playing: true, id: "spotify:track:1" });
        expect(parseSpotify("stopped\n")).toBeNull();
        // AppleScript won't compile a variable named like an ordinal suffix (`set st to` → -2741 on a Mac)
        const reserved = new Set(["st", "nd", "rd", "th", "it", "me", "of", "in", "to", "is", "on", "end"]);
        for (const script of [SPOTIFY_SCRIPT, ...BROWSERS.map(tabScript)]) {
            for (const m of script.matchAll(/\b(?:set|repeat with) (\w+) (?:to|in)\b/g)) expect(reserved.has(m[1]!.toLowerCase()), `${m[1]} in ${script.split("\n")[0]}`).toBe(false);
        }
        expect(parseTab(["incognito", "x", "https://a.com"].join(SEP))).toEqual({ title: "x", url: "https://a.com", private: "yes", anyPrivate: "yes" });
        // any private window, even behind the one in front
        expect(parseTab(["normal", "x", "https://a.com", "yes"].join(SEP))).toMatchObject({ private: "no", anyPrivate: "yes" });
        expect(parseTab(["normal", "x", "https://a.com", "no"].join(SEP))).toMatchObject({ private: "no", anyPrivate: "no" });
        // an old answer without the field: can't tell
        expect(parseTab(["normal", "x", "https://a.com"].join(SEP))?.anyPrivate).toBe("unknown");
        expect(parseTab(["normal", "Title, with comma", "https://a.com/?q=1"].join(SEP))?.private).toBe("no");
        expect(parseTab("")).toBeNull();
        expect(scriptFailure("execution error: Not authorized to send Apple events to Spotify. (-1743)").ok).toBe(false);
        expect((scriptFailure("execution error: Not authorized to send Apple events to Spotify. (-1743)") as { reason: string }).reason).toBe("no_permission");
        expect((scriptFailure("Application isn’t running. (-600)") as { reason: string }).reason).toBe("not_running");
    });

    it("the system's now playing (JSON from the JXA script)", () => {
        const r = parseNowPlaying(JSON.stringify({ ok: true, item: { title: "某视频", artist: "UP 主", duration: 300, elapsed: 20, rate: 1, timestamp: 1000, bundleId: "com.google.Chrome" } }));
        expect(r).toEqual({ ok: true, value: { title: "某视频", artist: "UP 主", album: "", durationSec: 300, elapsedSec: 20, atMs: 1000, playing: true, bundleId: "com.google.Chrome" } });
        expect(parseNowPlaying(JSON.stringify({ ok: true, item: null }))).toEqual({ ok: true, value: null });
        expect(parseNowPlaying(JSON.stringify({ ok: false, error: "no class" })).ok).toBe(false);
        expect(parseNowPlaying("garbage").ok).toBe(false);
    });

    it("sites, apps, video addresses and titles", () => {
        const never = DEFAULT_SENSE.neverSites;
        expect(matchesSite("www.bankofamerica.com", never)).toBe(true);
        expect(matchesSite("secure.chase.com", never)).toBe(true);
        expect(matchesSite("www.paypal.com", never)).toBe(true);
        expect(matchesSite("www.bilibili.com", never)).toBe(false);
        expect(matchesSite("notchase.com", ["chase.com"])).toBe(false);
        expect(matchesApp({ name: "1Password", bundleId: "com.1password.1password" }, DEFAULT_SENSE.neverApps)).toBe(true);
        expect(matchesApp({ name: "钥匙串访问", bundleId: "com.apple.keychainaccess" }, DEFAULT_SENSE.neverApps)).toBe(true);
        expect(matchesApp({ name: "CapCut", bundleId: "x" }, DEFAULT_SENSE.neverApps)).toBe(false);
        expect(videoUrl("https://www.bilibili.com/video/BV1xx411c7mD/?spm_id_from=333&vd_source=abc")).toBe("https://www.bilibili.com/video/BV1xx411c7mD");
        expect(videoUrl("https://www.bilibili.com/video/BV1xx411c7mD?p=3")).toBe("https://www.bilibili.com/video/BV1xx411c7mD?p=3");
        expect(videoUrl("https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=PL1&t=42s")).toBe("https://www.youtube.com/watch?v=dQw4w9WgXcQ");
        expect(videoUrl("https://youtu.be/dQw4w9WgXcQ?si=x")).toBe("https://youtu.be/dQw4w9WgXcQ");
        expect(videoUrl("https://www.example.com/watch?v=1")).toBeNull();
        expect(cleanTitle("(3) Lacrimosa - Mozart - YouTube")).toBe("Lacrimosa - Mozart");
        expect(cleanTitle("【4K】小提琴独奏_哔哩哔哩_bilibili")).toBe("【4K】小提琴独奏");
        expect(howLong(130 * MIN)).toBe("2 小时 10 分");
        expect(howLong(25 * MIN)).toBe("25 分钟");
    });

    it("timed lyrics", async () => {
        const lines = parseLrc("[ar:Mozart]\n[00:01.50]第一句\n[00:05.00][01:05.00]副歌\n[00:09.00]\n[00:10.00]第三句");
        expect(lines.map((l) => l.text)).toEqual(["第一句", "副歌", "", "第三句", "副歌"]);
        expect(lyricAt(lines, 6)).toEqual({ prev: "第一句", line: "副歌", next: "第三句" });
        expect(lyricAt(lines, 0.5).line).toBeNull();
        expect(lyricAt(lines, 40).line).toBeNull(); // a long gap with nothing sung
        // LRCLIB: the exact match first, then a search within 3 seconds
        const asked: string[] = [];
        const fetch = async (url: string) => {
            asked.push(url);
            if (url.includes("/get?")) return { status: 404, json: async () => ({}) };
            return { status: 200, json: async () => [{ duration: 300, syncedLyrics: "[00:01.00]wrong" }, { duration: 191, syncedLyrics: "[00:01.00]对的" }] };
        };
        const got = await findLyrics({ title: "Lacrimosa", artist: "Mozart", album: "Requiem", durationSec: 190 }, fetch);
        expect(got?.lines[0]?.text).toBe("对的");
        expect(asked[0]).toContain("track_name=Lacrimosa");
        expect(asked[0]).toContain("duration=190");
        expect(asked[1]).toContain("/search?");
    });
});

describe("what she sees", () => {
    it("nothing is looked at while every layer is off", async () => {
        const t = setup();
        t.state.front = { name: "CapCut", bundleId: "com.lemon.lvoverseas", pid: 1 };
        await t.tick();
        expect(t.calls.front + t.calls.spotify + t.calls.nowPlaying + t.calls.tab).toBe(0);
        expect(t.w.contextLines()).toEqual([]);
        expect(t.w.status().layers.app.state).toBe("off");
        // off a Mac (and without the test fakes) it never runs
        const u = setup({ app: true }, { supported: false });
        await u.tick();
        expect(u.calls.front).toBe(0);
        expect(u.w.status().layers.app.state).toBe("unsupported");
    });

    it("tells when another app comes to the front (her game gets a word), only while she may see the app", async () => {
        const t = setup({ app: true });
        t.state.front = { name: "Wuthering Waves", bundleId: "com.kurogame.wutheringwaves.global", pid: 7 };
        await t.tick();
        await t.tick(3000);
        expect(t.fronts).toEqual([{ name: "Wuthering Waves", bundleId: "com.kurogame.wutheringwaves.global" }]);
        t.state.front = { name: "CapCut", bundleId: "com.lemon.lvoverseas", pid: 1 };
        await t.tick(3000);
        expect(t.fronts.map((f) => f.name)).toEqual(["Wuthering Waves", "CapCut"]);
        // the front app is read for the browser layer too, but she isn't told which app it is
        const u = setup({ browser: true });
        u.state.front = { name: "Wuthering Waves", bundleId: "com.kurogame.wutheringwaves.global", pid: 7 };
        await u.tick();
        expect(u.calls.front).toBeGreaterThan(0);
        expect(u.fronts).toEqual([]);
    });

    it("the app you are using, and the one you came to her from", async () => {
        const t = setup({ app: true });
        t.state.front = { name: "CapCut", bundleId: "com.lemon.lvoverseas", pid: 1 };
        await t.tick();
        await t.tick(130 * MIN);
        const ctx = t.w.contextLines();
        expect(ctx[0]).toBe("<sense>");
        expect(ctx).toContain("- 正在用：CapCut（已经 2 小时 10 分）");
        // you opened her chat window: that's her, not another app
        t.state.front = { name: "Electron", bundleId: "com.github.Electron", pid: SELF };
        await t.tick(3000);
        expect(t.w.contextLines()).toContain("- 来找你之前在用：CapCut（用了 2 小时 10 分）");
        expect(t.w.status().layers.app.value).toBe("刚才：CapCut · 2 小时 10 分");
        // from the phone: what is on the Mac's screen isn't what you are doing
        expect(t.w.contextLines(true)).toEqual([]);
        // apps on the never list are not seen at all
        t.state.front = { name: "1Password", bundleId: "com.1password.1password", pid: 2 };
        await t.tick(3000);
        expect(t.w.contextLines()).toEqual([]);
        expect(t.w.status().layers.app.state).toBe("hidden");
    });

    it("whose window she sits on: its app is hers to know only while she may see the app in front", async () => {
        // (off, as it is until you switch it on; not on a computer she cannot look at; not while her eyes are closed)
        expect(setup().w.mayName("便签")).toBe(false);
        expect(setup({ app: true }, { supported: false }).w.mayName("便签")).toBe(false);
        const t = setup({ app: true });
        expect(t.w.mayName("便签")).toBe(true);
        t.w.pause(60);
        expect(t.w.mayName("便签")).toBe(false);
        t.w.pause(0);
        expect(t.w.mayName("便签")).toBe(true);
        // never the apps she never looks at: by the name on the window …
        expect(t.w.mayName("1Password")).toBe(false);
        expect(t.w.mayName("钥匙串访问")).toBe(false);
        // … and the app in front also where the list has only what macOS calls it
        t.settings.neverApps = ["com.example.ledger"];
        expect(t.w.mayName("账本")).toBe(true);
        t.state.front = { name: "账本", bundleId: "com.example.ledger", pid: 9 };
        await t.tick();
        expect(t.w.mayName("账本")).toBe(false);
        expect(t.w.mayName("便签")).toBe(true);
    });

    it("Spotify: the song, where it is, and the line being sung", async () => {
        const t = setup({ spotify: true });
        await t.tick();
        expect(t.w.status().layers.spotify).toMatchObject({ state: "idle", note: "Spotify 没开" });
        expect(t.calls.spotify).toBe(0); // not running: not asked (asking would open it)
        t.state.running = [SPOTIFY_ID];
        t.state.spotify = track("Lacrimosa", { positionSec: 35 });
        await t.tick();
        await t.tick(); // the lyrics arrived; 10 more seconds played
        expect(t.calls.lyrics).toBe(1);
        const line = t.w.contextLines().find((l) => l.startsWith("- Spotify"));
        expect(line).toContain("在放《Lacrimosa》— Mozart（专辑《Requiem》），0:");
        expect(line).toContain("/ 3:10");
        expect(line).toContain("正唱到「Lacrimosa 二」");
        expect(t.w.status().lyric).toBe("Lacrimosa 二");
        // no permission: the panel says where to allow it
        t.state.spotify = { ok: false, reason: "no_permission", message: "(-1743)" };
        await t.tick();
        expect(t.w.status().layers.spotify.state).toBe("no_permission");
        expect(t.w.status().layers.spotify.note).toContain("允许「终端」控制 Spotify");
    });

    describe("what played on Spotify before the song in it now", () => {
        /** Spotify shows this `after` ms on (the fake doesn't move by itself) */
        const at = async (t: ReturnType<typeof setup>, after: number, title: string, pos: number, o: { playing?: boolean; dur?: number; album?: string } = {}) => {
            t.state.spotify = track(title, { positionSec: pos, playing: o.playing ?? true, durationSec: o.dur ?? 190, ...(o.album ? { album: o.album } : {}) });
            await t.tick(after);
        };
        const spotifyLines = (t: ReturnType<typeof setup>) => t.w.contextLines().filter((l) => l.startsWith("- Spotify"));

        it("a song heard out, then another version that came on and stopped at 0:41: she sees both, not only the pause", async () => {
            const picks = (song: { title: string }) => song.title.includes("Spiegel");
            const t = setup({ spotify: true }, { herPick: picks });
            t.state.running = [SPOTIFY_ID];
            await at(t, SLOW_MS, "Spiegel im spiegel", 5, { dur: 503, album: "Portrait" });
            await at(t, 60_000, "Spiegel im spiegel", 65, { dur: 503 });
            await at(t, 415_000, "Spiegel im spiegel", 480, { dur: 503 }); // the Mac slept a while: what moved still counts
            await at(t, 20_000, "Spiegel im spiegel", 500, { dur: 503 });
            // a minute later (you were away: one reading a minute) the album has moved on
            await at(t, 60_000, "Pärt: Spiegel im Spiegel", 38, { dur: 544, album: "Tabula Rasa" });
            expect(t.ends).toEqual([expect.objectContaining({ title: "Spiegel im spiegel", finished: true, whole: true })]);
            await at(t, SLOW_MS, "Pärt: Spiegel im Spiegel", 41, { dur: 544, playing: false, album: "Tabula Rasa" });
            await at(t, 6 * MIN, "Pärt: Spiegel im Spiegel", 41, { dur: 544, playing: false, album: "Tabula Rasa" });
            const [now, before] = spotifyLines(t);
            expect(now).toMatch(/^- Spotify：暂停在《Pärt: Spiegel im Spiegel》— Mozart（专辑《Tabula Rasa》），0:41 \/ 9:04（\d\d:\d\d 上一首放完后接着放的，停了 6 分钟，是你挑给对方的歌）$/);
            expect(before).toMatch(/^- Spotify 在这之前放的（最近两小时，旧的在前；听没听完是程序按进度算的）：\d\d:\d\d《Spiegel im spiegel》— Mozart 听完了（你挑给对方的）$/);
            // the list goes in today's list of what was sent, like the rest
            expect(JSON.parse(readFileSync(join(t.dir, "sense-state.json"), "utf8")).sent.at(-1).text).toContain("在这之前放的");
        });

        it("left part way, Spotify stopping, heard from the middle; two hours on, and with the layer off, nothing", async () => {
            const t = setup({ spotify: true });
            t.state.running = [SPOTIFY_ID];
            await at(t, SLOW_MS, "Lacrimosa", 100); // already playing when she started watching
            await at(t, 80_000, "Lacrimosa", 180);
            await at(t, 15_000, "Dies irae", 5);
            await at(t, SLOW_MS, "Dies irae", 15);
            await at(t, SLOW_MS, "Tuba mirum", 3); // skipped
            t.state.spotify = { ok: true, value: null }; // stopped
            await t.tick();
            expect(t.ends.map((e) => [e.title, e.finished, e.whole])).toEqual([
                ["Lacrimosa", true, false],
                ["Dies irae", false, false],
                ["Tuba mirum", false, false]
            ]);
            const lines = spotifyLines(t);
            expect(lines[0]).toBe("- Spotify：没在放");
            expect(lines[1]).toContain("《Lacrimosa》— Mozart 从 1:40 起听到了结尾；");
            expect(lines[1]).toContain("《Dies irae》— Mozart 放到 0:22 / 3:10 就换了；");
            expect(lines[1]).toMatch(/《Tuba mirum》— Mozart 放到 0:1\d \/ 3:10，Spotify 停了$/);
            // only the last two hours
            await t.tick(2 * 60 * MIN + MIN);
            expect(spotifyLines(t)).toEqual(["- Spotify：没在放"]);
            // the layer turned off forgets them at once
            await at(t, SLOW_MS, "Lacrimosa", 5);
            await at(t, SLOW_MS, "Dies irae", 2);
            expect(spotifyLines(t)).toHaveLength(2);
            t.settings.spotify = false;
            await t.tick();
            t.settings.spotify = true;
            await t.tick();
            expect(spotifyLines(t)).toHaveLength(1);
        });

        it("on repeat: the time before counts as played to the end, and she knows it started over", async () => {
            const t = setup({ spotify: true });
            t.state.running = [SPOTIFY_ID];
            await at(t, SLOW_MS, "Lacrimosa", 5);
            await at(t, 60_000, "Lacrimosa", 65);
            await at(t, 60_000, "Lacrimosa", 125);
            await at(t, 60_000, "Lacrimosa", 185);
            await at(t, 30_000, "Lacrimosa", 25);
            expect(t.ends).toEqual([expect.objectContaining({ title: "Lacrimosa", finished: true, whole: true })]);
            const [now, before] = spotifyLines(t);
            expect(now).toContain("（上一遍放完，又从头放的）");
            expect(before).toContain("《Lacrimosa》— Mozart 听完了");
            // going back a bit by hand is the same time through
            await at(t, 60_000, "Lacrimosa", 85);
            await at(t, SLOW_MS, "Lacrimosa", 40);
            expect(t.ends).toHaveLength(1);
        });
    });

    it("the system's now playing stops itself when macOS doesn't let it read; off and on tries again", async () => {
        const t = setup({ nowPlaying: true });
        t.state.nowPlaying = { ok: true, value: { title: "某个视频", artist: "某 UP 主", album: "", durationSec: 600, elapsedSec: 60, atMs: null, playing: true, bundleId: "com.apple.Music" } };
        await t.tick();
        expect(t.w.contextLines()).toContain("- Apple Music 正在播放：「某个视频」— 某 UP 主，1:00 / 10:00");
        t.state.nowPlaying = { ok: false, reason: "broken", message: "这个 macOS 上没有 MRNowPlayingRequest" };
        await t.tick();
        await t.tick();
        expect(t.w.status().layers.nowPlaying.state).not.toBe("broken"); // a hiccup or two is forgiven
        await t.tick();
        await t.tick();
        expect(t.calls.nowPlaying).toBe(4); // stopped asking after the third failure
        expect(t.w.status().layers.nowPlaying.state).toBe("broken");
        t.settings.nowPlaying = false;
        await t.tick();
        t.settings.nowPlaying = true;
        t.state.nowPlaying = { ok: true, value: null };
        await t.tick();
        expect(t.calls.nowPlaying).toBe(5);
        expect(t.w.status().layers.nowPlaying.state).toBe("idle");
    });

    it("Spotify's song isn't told twice when both layers are on", async () => {
        const t = setup({ spotify: true, nowPlaying: true });
        t.state.running = [SPOTIFY_ID];
        t.state.spotify = track("Lacrimosa");
        t.state.nowPlaying = { ok: true, value: { title: "Lacrimosa", artist: "Mozart", album: "", durationSec: 190, elapsedSec: 10, atMs: null, playing: true, bundleId: SPOTIFY_ID } };
        await t.tick();
        expect(t.w.contextLines().filter((l) => l.includes("Lacrimosa"))).toHaveLength(1);
    });

    it("the browser's tab: title and site, the address only for B站 and YouTube videos; private windows and banks never", async () => {
        const t = setup({ browser: true });
        t.state.front = { name: "Google Chrome", bundleId: chrome.bundleId, pid: 5 };
        t.state.running = [chrome.bundleId];
        t.state.tabs[chrome.bundleId] = { ok: true, value: { title: "(2) 【4K】小提琴独奏_哔哩哔哩_bilibili", url: "https://www.bilibili.com/video/BV1abc/?spm_id_from=1", private: "no" } };
        await t.tick();
        expect(t.w.contextLines()).toContain("- 浏览器（Chrome）当前标签：「【4K】小提琴独奏」，bilibili.com（https://www.bilibili.com/video/BV1abc）");
        // you came to her chat: the browser you used last is still asked
        t.state.front = { name: "Electron", bundleId: "x", pid: SELF };
        t.state.tabs[chrome.bundleId] = { ok: true, value: { title: "Some article", url: "https://news.example.com/a?id=9", private: "no" } };
        await t.tick();
        expect(t.w.contextLines()).toContain("- 浏览器（Chrome）当前标签：「Some article」，news.example.com");
        t.state.tabs[chrome.bundleId] = { ok: true, value: { title: "Private", url: "https://a.com", private: "yes" } };
        await t.tick();
        expect(t.w.contextLines()).toEqual([]);
        expect(t.w.status().layers.browser).toMatchObject({ state: "hidden", note: "无痕窗口，不看" });
        t.state.tabs[chrome.bundleId] = { ok: true, value: { title: "Account", url: "https://secure.bankofamerica.com/x", private: "no" } };
        await t.tick();
        expect(t.w.contextLines()).toEqual([]);
        // Safari only when you say so
        const safari = BROWSERS.find((b) => b.kind === "safari")!;
        t.state.front = { name: "Safari", bundleId: safari.bundleId, pid: 6 };
        t.state.running.push(safari.bundleId);
        t.state.tabs[safari.bundleId] = { ok: true, value: { title: "Hello", url: "https://example.org", private: "unknown" } };
        await t.tick(3000);
        expect(t.w.status().layers.browser.state).toBe("hidden");
        t.settings.safari = true;
        await t.tick();
        expect(t.w.contextLines()).toContain("- 浏览器（Safari）当前标签：「Hello」，example.org");
    });

    it("right after she starts: the one open browser is the one you use", async () => {
        const t = setup({ browser: true });
        t.state.front = { name: "CapCut", bundleId: "c", pid: 1 };
        t.state.tabs[chrome.bundleId] = { ok: true, value: { title: "Docs", url: "https://docs.example.com/x", private: "no" } };
        await t.tick();
        expect(t.w.status().layers.browser).toMatchObject({ state: "idle", note: "还没看到你用浏览器" });
        t.state.running = [chrome.bundleId];
        await t.tick();
        expect(t.w.contextLines()).toContain("- 浏览器（Chrome）当前标签：「Docs」，docs.example.com");
        // two open and none seen in front: she doesn't guess
        const u = setup({ browser: true });
        u.state.running = [chrome.bundleId, BROWSERS[1]!.bundleId];
        await u.tick();
        expect(u.w.status().layers.browser.state).toBe("idle");
    });

    it("paused: she sees nothing, asks nothing, and knows it", async () => {
        const t = setup({ app: true });
        t.state.front = { name: "CapCut", bundleId: "c", pid: 1 };
        await t.tick();
        t.w.pause(60);
        const before = t.calls.front;
        await t.tick();
        expect(t.calls.front).toBe(before);
        expect(t.w.contextLines()).toEqual(["（对方暂时关掉了你的「眼睛」：现在看不到对方在电脑上做什么。）"]);
        expect(t.w.status().layers.app.state).toBe("paused");
        expect(t.w.seeing()).toBe(false);
        await t.tick(61 * MIN);
        expect(t.w.status().pausedUntil).toBeNull();
        expect(t.w.contextLines()).toContain("- 正在用：CapCut");
    });

    it("what went to Claude is listed for today, once per change, and kept on disk", async () => {
        const t = setup({ app: true });
        t.state.front = { name: "CapCut", bundleId: "c", pid: 1 };
        await t.tick();
        t.w.contextLines();
        t.w.contextLines();
        expect(t.w.status().sentToday).toHaveLength(1);
        expect(t.w.status().sentToday[0]!.text).toBe("- 正在用：CapCut");
        expect(JSON.parse(readFileSync(join(t.dir, "sense-state.json"), "utf8")).sent).toHaveLength(1);
        t.clock.now = new Date("2026-12-08T05:00:00"); // a new day (days start at 4 AM)
        expect(t.w.status().sentToday).toHaveLength(0);
    });
});

describe("bringing it up herself", () => {
    it("a new song that stays a minute; what was on when she started looking doesn't count; once an hour", async () => {
        const t = setup({ spotify: true, proactive: true });
        t.state.running = [SPOTIFY_ID];
        t.state.spotify = track("Lacrimosa");
        await t.tick();
        await t.tick(2 * MIN);
        expect(t.w.pendingCue()).toBeNull(); // already on when she started looking
        t.state.spotify = track("Dies irae");
        await t.tick();
        expect(t.w.pendingCue()).toBeNull(); // not a minute yet
        await t.tick(MIN);
        expect(t.w.pendingCue()).toEqual({ what: "换了一首歌：Spotify 在放《Dies irae》— Mozart" });
        t.w.takeCue();
        expect(t.w.pendingCue()).toBeNull();
        t.state.spotify = track("Tuba mirum");
        await t.tick();
        await t.tick(2 * MIN);
        expect(t.w.pendingCue()).toBeNull(); // within the hour
        t.state.spotify = track("Rex tremendae");
        await t.tick(CUE_GAP_MS);
        await t.tick(2 * MIN);
        expect(t.w.pendingCue()?.what).toContain("Rex tremendae");
        // off: never
        t.settings.proactive = false;
        expect(t.w.pendingCue()).toBeNull();
    });

    it("the scheduler lets her speak only when her openings allow it; the note lets her stay quiet", () => {
        const s = new ProactiveScheduler();
        const base = { now: new Date("2026-12-07T15:00:00"), idleSec: 5, enabled: true, busy: false, lastChatAt: null };
        s.startup({ ...base, enabled: false });
        expect(s.tick({ ...base, sense: { what: "换了一首歌" } })).toEqual({ reason: "sense", what: "换了一首歌" });
        expect(new ProactiveScheduler().tick({ ...base, enabled: false, sense: { what: "x" } })).toBeNull();
        expect(new ProactiveScheduler().tick({ ...base, quiet: true, sense: { what: "x" } })).toBeNull();
        const note = proactiveNote({ reason: "sense", what: "换了一首歌：Spotify 在放《Dies irae》" });
        expect(note).toContain("对方换了一首歌");
        expect(note).toContain("〔静默〕");
    });
});

describe("her rules and her diary", () => {
    it("her rules say what she is allowed to see only when a layer is on", () => {
        expect(lifeRules(DEFAULT_LIFE)).not.toContain("对方允许你看到的");
        const on = lifeRules({ ...DEFAULT_LIFE, sense: { ...DEFAULT_SENSE, spotify: true, browser: true } });
        expect(on).toContain("# 对方允许你看到的");
        expect(on).toContain("Spotify 在放的歌和正唱到哪句（还有最近两小时放过哪几首、每首听完没有）、浏览器当前标签的标题和网站");
        expect(on).toContain("<sense>");
    });

    it("songs you played for a minute go to her diary, only when you said so", async () => {
        const t = setup({ spotify: true, rememberMusic: true });
        t.state.running = [SPOTIFY_ID];
        t.state.spotify = track("Lacrimosa");
        for (let i = 0; i < 8; i++) await t.tick();
        t.state.spotify = track("Short", { id: "s2" });
        await t.tick();
        await t.tick();
        expect(t.w.listened()).toEqual(["《Lacrimosa》— Mozart"]);
        t.w.clearListened();
        expect(t.w.listened()).toEqual([]);

        const u = setup({ spotify: true, rememberMusic: false });
        u.state.running = [SPOTIFY_ID];
        u.state.spotify = track("Lacrimosa");
        for (let i = 0; i < 8; i++) await u.tick();
        expect(u.w.listened()).toEqual([]);

        const dir = mkdtempSync(join(tmpdir(), "sense-mem-"));
        const memory = new MemoryStore(dir, "# 人设卡\n弗洛洛");
        memory.ensure();
        const req = buildConsolidationRequest(memory, [{ t: "2026-12-07T15:00:00.000Z", role: "user", text: "在听歌" }], null, ["《Lacrimosa》— Mozart"]);
        expect(req.user).toContain("<music_heard>");
        expect(req.user).toContain("- 《Lacrimosa》— Mozart");
        expect(buildConsolidationRequest(memory, [{ t: "2026-12-07T15:00:00.000Z", role: "user", text: "在听歌" }]).user).not.toContain("<music_heard>");
    });

    it("settings: everything off by default; lists cleaned", () => {
        expect(normalizeSense(undefined)).toEqual(DEFAULT_SENSE);
        const s = normalizeSense({ app: true, lyrics: false, neverSites: [" a.com ", "a.com", 3], introduced: ["app", "nope"] });
        expect(s).toMatchObject({ app: true, spotify: false, lyrics: false, neverSites: ["a.com"], introduced: ["app"] });
        expect(DEFAULT_LIFE.sense.app || DEFAULT_LIFE.sense.spotify || DEFAULT_LIFE.sense.nowPlaying || DEFAULT_LIFE.sense.browser).toBe(false);
    });
});
