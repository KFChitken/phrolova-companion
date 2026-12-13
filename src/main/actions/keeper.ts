// 「她能动手的」: carries out the actions in the tags of her replies (放歌=… 暂停 音量=… 打开=… 勿扰 日历=…), within what
// the rights page allows. She only ever uses these named actions; each one is a fixed script (hands.ts).
//
// Who asked matters. In a turn that answers you, she does what the switches allow (the rules tell her to act only
// when you asked or said yes). In a turn where she speaks first, only music can happen, and only when you let her
// play by herself: at most twice a day, not while you are in a meeting or a call, not over music already playing.
// Music she puts on starts once she has finished saying her line. What came of each action is told to her in the
// next message, kept in a list for the rights page and the eyes panel, and anything you need to fix (a permission,
// an app not on the list) comes to you as a notification.
import { readFileSync, writeFileSync } from "node:fs";

import { type ActionLogEntry, type ActionSettings, type ActionsStatus, APP_BUNDLES, appKey, NEVER_OPEN, OWN_COMPUTER_PER_DAY, spotifyUri } from "../../shared/actions";
import type { ChatEvent, ChatSource } from "../../shared/chat";
import { type LifeCommand, type LifeNotice, localDate, type PlayerOp, type Reminder } from "../../shared/life";
import type { SenseSettings } from "../../shared/sense";
import { dayKey } from "../chat/memory";
import { hostOf, matchesApp, matchesSite } from "../sense/watcher";
import type { FoundSong } from "./find";
import { BROWSERS, type BrowserInfo } from "../sense/probes";
import { type ComputerDesk, describeTask } from "./desk";
import { type BrowserTab, type Done, type MacHands, PAUSE_JS, PLAY_JS, RESUME_JS } from "./hands";
import type { ListenEnd } from "../sense/listens";
import { listenTime, type MusicLibrary, norm, type SeenTrack, splitQuery } from "./library";

export type ActionCommand = Extract<LifeCommand, { kind: "play" | "playlist" | "player" | "seek" | "volume" | "open" | "dnd" | "calendar" | "web_media" | "close_tab" | "computer" }>;
const ACTION_KINDS = new Set<LifeCommand["kind"]>(["play", "playlist", "player", "seek", "volume", "open", "dnd", "calendar", "web_media", "close_tab", "computer"]);
export const isActionCommand = (c: LifeCommand): c is ActionCommand => ACTION_KINDS.has(c.kind);

/** Commands that start music: they wait until she has said her line */
const startsMusic = (c: ActionCommand): boolean => c.kind === "play" || c.kind === "playlist" || (c.kind === "player" && c.op === "resume") || (c.kind === "open" && !!spotifyUri(c.what));
const isMusic = (c: ActionCommand): boolean => c.kind === "play" || c.kind === "playlist" || c.kind === "player" || c.kind === "seek" || (c.kind === "volume" && c.target === "spotify") || (c.kind === "open" && !!spotifyUri(c.what));

/** Music she puts on by herself in a day */
export const OWN_PLAYS_PER_DAY = 2;
/** What came of her actions is told to her this long after (then it is old news) */
const NOTE_MS = 30 * 60_000;
const MAX_LOG = 60;
/** A phone video call counts as going on this long after its last message */
const CALL_MS = 2 * 60_000;
/** How long after she puts music on she still minds you pausing or skipping it */
const HER_SONG_MS = 30 * 60_000;
/** A song that changes with more than this left to play (by where it should be by now) was skipped */
const SKIP_LEFT_SEC = 20;
/** Her own pause / next / previous: what Spotify shows this soon after is her doing, not yours */
const OWN_OP_MS = 20_000;
/** After she asked whether you want music (a pre-made line), the song she puts on is hers this long */
const ASKED_MS = 15 * 60_000;
/** Music waits at most this long for her to finish speaking */
const VOICE_WAIT_MS = 60_000;
/** Songs she chose for you (her 「放歌」, also when Spotify's search page had to open) are remembered this long */
const PICK_MS = 7 * 24 * 60 * 60_000;
const MAX_PICKS = 30;

/** Videos she paused in your browser can be started again by her this long after */
const PAUSED_MS = 12 * 60 * 60_000;
/** Tabs closed by one 「关标签=…」 at most */
const MAX_CLOSE = 10;
/** How to let her scripts into the browser (pausing a web video needs it) */
const JS_HOW =
    "浏览器没打开「允许 Apple 事件中的 JavaScript」：Chrome / Edge / Brave 在菜单栏 显示 → 开发者 里打开，Safari 在 开发 菜单里打开（先在 设置 → 高级 里勾上「显示网页开发者功能」）。打开后，凡是有权限控制这个浏览器的程序都能在网页里运行脚本";

/** Words that mean you two are talking about music: then the songs you listened to come along in the message */
const ABOUT_MUSIC = /歌|音乐|曲子|旋律|播放|放(一|首|点|些|个)|听(点|些|首|一|个)|spotify|歌单|切歌|暂停|音量|大声|小声|太吵|bgm|专辑|乐队|歌手|唱|伴奏|钢琴|小提琴|大提琴|交响|古典|爵士|摇滚|lo-?fi|playlist|song|music/i;
export const aboutMusic = (text: string): boolean => ABOUT_MUSIC.test(text);

const PLAYER_WORDS: Record<PlayerOp, string> = {
    pause: "把歌暂停了",
    resume: "接着放歌",
    next: "切到下一首",
    previous: "回到上一首",
    shuffle_on: "打开了随机播放",
    shuffle_off: "关掉了随机播放",
    repeat_on: "打开了循环播放",
    repeat_off: "关掉了循环播放"
};

const mmss = (sec: number): string => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, "0")}`;
const songName = (title: string, artist: string): string => `《${title}》${artist ? `— ${artist}` : ""}`;
const prettyDay = (d: Date): string => `${d.getMonth() + 1}月${d.getDate()}日 ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;

export interface KeeperDeps {
    settings: () => ActionSettings;
    /** Her 「永远不看」 lists apply to what she opens too */
    sense: () => SenseSettings;
    hands: MacHands;
    /** Looks a song up on the web (only when 「找你没听过的歌」 is on) */
    find: (query: string) => Promise<FoundSong | null>;
    library: MusicLibrary;
    /** actions-state.json, or null in tests */
    statePath: string | null;
    /** macOS, or the test fakes */
    supported: boolean;
    /** A meeting app is in front */
    meeting: () => boolean;
    /** She is still writing or saying a reply */
    voiceBusy: () => boolean;
    notice: (n: LifeNotice) => void;
    /** The small mark above her head: a note for music, a hand for the rest */
    mark: (kind: "note" | "act") => void;
    changed: () => void;
    /** The browser you used last (its bundle id, from 「她能看到的」), when known */
    recentBrowser?: () => string | null;
    /** Level 3: tasks with the mouse and keyboard (absent or null: not offered) */
    computer?: () => ComputerDesk | null;
    /** You paused or skipped a song she chose (seen through 「她能看到的」's Spotify layer): she may say a word */
    onHerSong?: (event: "paused" | "skipped") => void;
    /** A line in the chat log, so her diary knows the music she put on */
    logEvent?: (text: string) => void;
    log?: (m: string) => void;
    now?: () => Date;
    /** How often to check whether she finished speaking, and how long after a song starts to read Spotify again */
    pollMs?: number;
    checkMs?: number;
}

interface TurnInfo {
    proactive: boolean;
    source: ChatSource | null;
    /** The message she answers didn't sound like him (his voiceprint): nothing is done on the Mac */
    notHim?: boolean;
    /** Music waiting for her to finish this turn */
    queue: ActionCommand[];
    ended: boolean;
}

/** A song she chose for you: whether you have heard it through since */
interface Pick {
    title: string;
    artist: string;
    /** spotify:track:… when it came on; null when Spotify's search page opened instead */
    id: string | null;
    /** ISO */
    at: string;
    /** When you first heard it through (ISO), null until then */
    heardAt: string | null;
}

/** The song she chose (title, artist or the exact track) is the one that played */
function samePick(p: Pick, song: { id: string; title: string; artist: string }): boolean {
    if (p.id && p.id === song.id) return true;
    const a = norm(p.title);
    const b = norm(song.title);
    if (!a || !b) return false;
    const short = a.length <= b.length ? a : b;
    if (a !== b && !(short.length >= 2 && (a.includes(b) || b.includes(a)))) return false;
    const pa = norm(p.artist);
    const sa = norm(song.artist);
    return !pa || !sa || pa.includes(sa) || sa.includes(pa);
}

const hhmm = (d: Date): string => `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;

interface Saved {
    day?: string;
    picks?: Pick[];
    ownPlays?: number;
    /** Times she asked to borrow the computer for herself today (「借电脑」) */
    ownComputer?: number;
    log?: ActionLogEntry[];
}

export class ActionKeeper {
    private readonly turns = new Map<number, TurnInfo>();
    private chain: Promise<void> = Promise.resolve();
    private waiting = 0;
    private day: string;
    private ownPlays = 0;
    private ownComputer = 0;
    private log: ActionLogEntry[] = [];
    /** Songs she chose for you lately (kept across days) */
    private picks: Pick[] = [];
    /** Your listening, as it goes in her memory: made once a day, so her cached memory stays the same all day */
    private summaryMemo: { key: string; text: string | null } | null = null;
    /** What came of her actions, for her next message */
    private notes: { at: number; text: string }[] = [];
    private lastCallAt = -Infinity;
    /** The music she chose, watched for a while: what Spotify showed last, and when */
    private herSong: { until: number; id: string | null; title: string; playing: boolean; pos: number; dur: number; at: number } | null = null;
    /** When she last paused or skipped herself */
    private ownOpAt = -Infinity;
    /** When she last asked whether you want music */
    private askedAt = -Infinity;
    /** You paused or skipped her song: told with her next message */
    private heard: { at: number; text: string }[] = [];
    /** You said something new: music still waiting goes on now */
    private userSpoke = 0;
    /** The browser tabs whose videos she paused, so 「继续」 starts those again */
    private paused: { app: string; tab: BrowserTab; at: number }[] = [];
    /** Whether the latest message sounded like him (spoken messages with a voiceprint recorded) */
    private lastNotHim = false;
    /** His latest message (a level 3 task checks that he asked for it) */
    private lastUserText = "";

    constructor(private readonly deps: KeeperDeps) {
        this.day = dayKey(this.now());
        if (deps.statePath) {
            try {
                const s = JSON.parse(readFileSync(deps.statePath, "utf8")) as Saved;
                this.picks = Array.isArray(s.picks)
                    ? s.picks
                          .filter((p) => p && typeof p.title === "string" && typeof p.at === "string")
                          .map((p) => ({ title: p.title, artist: typeof p.artist === "string" ? p.artist : "", id: typeof p.id === "string" ? p.id : null, at: p.at, heardAt: typeof p.heardAt === "string" ? p.heardAt : null }))
                    : [];
                this.prunePicks();
                if (s.day === this.day) {
                    this.ownPlays = Math.max(0, Number(s.ownPlays) || 0);
                    this.ownComputer = Math.max(0, Number(s.ownComputer) || 0);
                    this.log = Array.isArray(s.log) ? s.log.filter((e) => e && typeof e.what === "string" && typeof e.at === "string").slice(-MAX_LOG) : [];
                }
            } catch {
                // nothing saved yet
            }
        }
    }

    private now(): Date {
        return this.deps.now?.() ?? new Date();
    }

    private get settings(): ActionSettings {
        return this.deps.settings();
    }

    private rollDay(): void {
        const d = dayKey(this.now());
        if (d === this.day) return;
        this.day = d;
        this.ownPlays = 0;
        this.ownComputer = 0;
        this.log = [];
        this.save();
    }

    private save(): void {
        if (!this.deps.statePath) return;
        try {
            writeFileSync(this.deps.statePath, JSON.stringify({ day: this.day, ownPlays: this.ownPlays, ownComputer: this.ownComputer, log: this.log, picks: this.picks } satisfies Saved, null, 2), "utf8");
        } catch (err) {
            this.deps.log?.(`[动手] 保存失败：${(err as Error).message}`);
        }
    }

    // ---------- the conversation ----------

    onChatEvent(e: ChatEvent): void {
        if (e.type === "user") {
            if (e.source === "call") this.lastCallAt = this.now().getTime();
            this.userSpoke++;
            this.lastNotHim = e.speaker === "other";
            this.lastUserText = e.text;
            return;
        }
        if (e.type === "start") {
            if (e.source === "call") this.lastCallAt = this.now().getTime();
            this.turns.set(e.turnId, { proactive: e.proactive, source: e.source, notHim: !e.proactive && this.lastNotHim, queue: [], ended: false });
            // keep the last few
            for (const id of this.turns.keys()) if (this.turns.size > 20) this.turns.delete(id);
            return;
        }
        if (e.type !== "end") return;
        const t = this.turns.get(e.turnId);
        if (!t) return;
        t.ended = true;
        const queued = t.queue.splice(0);
        if (!queued.length) return;
        if (e.reason === "interrupted") {
            for (const c of queued) this.result(this.describe(c), { ok: false, why: "你话没说完就被打断了，没放" }, true);
            return;
        }
        void this.afterVoice(queued, t);
    }

    /** Music she asked for, once her voice is done (or you said something new, or a minute passed) */
    private async afterVoice(queued: ActionCommand[], t: TurnInfo): Promise<void> {
        this.waiting++;
        const spoke = this.userSpoke;
        const until = Date.now() + VOICE_WAIT_MS;
        const poll = this.deps.pollMs ?? 300;
        try {
            while (this.deps.voiceBusy() && this.userSpoke === spoke && Date.now() < until) await new Promise((r) => setTimeout(r, poll));
            for (const c of queued) this.enqueue(c, t);
        } finally {
            this.waiting--;
        }
    }

    /** The actions in one sentence's tags */
    onCommands(commands: LifeCommand[], turnId: number | null): void {
        const acts = commands.filter(isActionCommand);
        if (!acts.length) return;
        this.rollDay();
        const t: TurnInfo = (turnId !== null ? this.turns.get(turnId) : undefined) ?? { proactive: false, source: null, queue: [], ended: true };
        for (const c of acts) {
            const refused = this.refuse(c, t);
            if (refused) {
                this.result(this.describe(c), { ok: false, why: refused }, isMusic(c));
                continue;
            }
            if (c.kind === "computer") {
                // a task takes a while: it runs beside the small actions, not in their queue
                if (c.own) {
                    // asking counts, whatever he answers: she can't keep asking
                    this.ownComputer++;
                    this.save();
                }
                void this.deps.computer?.()?.request({ task: c.task, heAsked: !t.proactive && !c.ask, userText: t.proactive ? "" : this.lastUserText, ...(c.own ? { own: true } : {}) });
                continue;
            }
            if (startsMusic(c) && !t.ended) t.queue.push(c);
            else this.enqueue(c, t);
        }
    }

    private enqueue(c: ActionCommand, t: TurnInfo): void {
        this.chain = this.chain
            .then(() => this.run(c, t))
            .catch((err: unknown) => {
                this.deps.log?.(`[动手] 出错：${(err as Error).message}`);
                this.result(this.describe(c), { ok: false, why: "程序出错了" }, isMusic(c));
            });
    }

    /** Why she may not do this now (null = she may) */
    private refuse(c: ActionCommand, t: TurnInfo): string | null {
        const s = this.settings;
        if (!this.deps.supported) return "只有 Mac 上能做";
        if (t.notHim) return "那句话听声音不是对方本人说的，你没有照着做（只照对方本人的话动电脑）";
        if (c.kind === "computer") {
            // when it is her idea, the desk asks him first (允许 / 不要)
            if (!this.deps.computer?.()) return "这里不能用鼠标键盘";
            if (t.source === "phone" || t.source === "call") return "对方在用手机和你聊，不在电脑前，不动电脑";
            if (c.own) {
                if (!s.computerOwn) return "对方没让你为自己借电脑（「她能动手的」里关着）";
                if (this.ownComputer >= OWN_COMPUTER_PER_DAY) return `今天已经借过 ${OWN_COMPUTER_PER_DAY} 次电脑了，明天再借`;
                if (this.deps.meeting()) return "对方在开会，先别借";
            }
            return null;
        }
        if (isMusic(c) && !s.music) return "对方没让你动 Spotify（「她能动手的」里关着）";
        if (t.proactive) {
            if (!isMusic(c)) return "你自己开口时不做这些，等对方让你做";
            if (s.ownMusic !== "play") return s.ownMusic === "ask" ? "你自己想放歌要先问对方，对方答应了再放" : "对方没让你自己放歌";
            if (startsMusic(c)) {
                if (this.ownPlays >= OWN_PLAYS_PER_DAY) return `今天已经自己放过 ${OWN_PLAYS_PER_DAY} 次了`;
                if (this.deps.meeting()) return "对方在开会";
                if (this.now().getTime() - this.lastCallAt < CALL_MS) return "你们在视频通话";
            }
        }
        if (c.kind === "volume" && c.target === "system" && !s.systemVolume) return "对方没让你调电脑的音量";
        if (c.kind === "open" && !spotifyUri(c.what)) {
            if (isUrl(c.what) && !s.openLinks) return "对方没让你打开网页";
            if (!isUrl(c.what) && !s.openApps) return "对方没让你打开 App";
        }
        if (c.kind === "dnd" && !(c.on ? s.dndOn : s.dndOff)) return "勿扰还没设好：对方要先在「快捷指令」里建一个，再把名字填到「她能动手的」里";
        if (c.kind === "calendar" && !s.calendar) return "对方没让你往日历里加东西";
        if (c.kind === "web_media" && !s.webMedia) return "对方没让你暂停或播放网页里的视频";
        if (c.kind === "close_tab" && !s.closeTabs) return "对方没让你关浏览器的标签";
        return null;
    }

    /** What she meant to do, in a few words */
    private describe(c: ActionCommand): string {
        switch (c.kind) {
            case "play":
                return spotifyUri(c.what) ? "放歌" : `放「${c.what}」`;
            case "playlist":
                return `放「${c.mood}」的歌单`;
            case "player":
                return PLAYER_WORDS[c.op];
            case "seek":
                return `跳到 ${mmss(c.sec)}`;
            case "volume":
                return `调${c.target === "spotify" ? " Spotify " : "电脑"}音量`;
            case "open":
                return spotifyUri(c.what) ? "放歌" : `打开「${c.what}」`;
            case "dnd":
                return c.on ? "打开勿扰" : "关掉勿扰";
            case "calendar":
                return `在日历里加「${c.text}」`;
            case "web_media":
                return c.op === "pause" ? "暂停网页里的视频" : "让网页里的视频接着放";
            case "close_tab":
                return c.match ? `关掉「${c.match}」的标签` : "关掉前面那个标签";
            case "computer":
                return describeTask(c.task, c.own);
        }
    }

    // ---------- doing it ----------

    private async run(c: ActionCommand, t: TurnInfo): Promise<void> {
        this.rollDay();
        const own = t.proactive;
        // the music is her choice: her own idea, or what she puts on after asking you
        const her = own || this.now().getTime() - this.askedAt < ASKED_MS;
        const s = this.settings;
        switch (c.kind) {
            case "play":
                return this.play(c.what, own, her);
            case "playlist":
                return this.playlist(c.mood, own, her);
            case "player": {
                if (c.op === "pause" || c.op === "next" || c.op === "previous") this.ownOpAt = this.now().getTime();
                if (c.op === "resume" && own && (await this.playingNow())) return this.result(PLAYER_WORDS[c.op], { ok: false, why: "对方已经在听歌了" }, true);
                const done = await this.deps.hands.spotifyOp(c.op);
                if (done.ok && c.op === "resume" && own) this.countOwn();
                return this.result(PLAYER_WORDS[c.op], done, true);
            }
            case "seek":
                return this.result(`跳到 ${mmss(c.sec)}`, await this.deps.hands.spotifySeek(c.sec), true);
            case "volume":
                return c.target === "spotify" ? this.spotifyVolume(c.value, c.relative, s.maxVolume) : this.systemVolume(c.value, c.relative, s.maxSystemVolume);
            case "open":
                if (spotifyUri(c.what)) return this.play(c.what, own, her);
                return isUrl(c.what) ? this.openLink(c.what) : this.openApp(c.what);
            case "dnd": {
                const name = c.on ? s.dndOn : s.dndOff;
                return this.result(c.on ? "打开了勿扰" : "关掉了勿扰", await this.deps.hands.runShortcut(name), false);
            }
            case "calendar": {
                const at = localDate(c.at);
                const hours = c.minutes % 60 === 0 ? `${c.minutes / 60} 小时` : `${c.minutes} 分钟`;
                return this.result(`在日历里加了「${c.text}」（${prettyDay(at)}，${hours}）`, await this.deps.hands.addEvent(c.text, at, c.minutes, s.calendarName), false);
            }
            case "web_media":
                return c.op === "pause" ? this.pauseWeb() : this.resumeWeb();
            case "close_tab":
                return this.closeTab(c.match);
            case "computer":
                // handed to the desk in onCommands, never queued here
                return;
        }
    }

    // ---------- your browser (level 2) ----------

    /** Tabs she may touch: not in an incognito window, not on a site in 「永远不看」 */
    private allowedTab(t: BrowserTab): boolean {
        if (t.private === "yes") return false;
        const host = hostOf(t.url);
        return !host || !matchesSite(host, this.deps.sense().neverSites);
    }

    /** The open browsers and their tabs; the first permission problem, if any */
    private async openTabs(): Promise<{ open: { b: BrowserInfo; tabs: BrowserTab[] }[]; problem: Extract<Done, { ok: false }> | null }> {
        const open: { b: BrowserInfo; tabs: BrowserTab[] }[] = [];
        let problem: Extract<Done, { ok: false }> | null = null;
        for (const b of BROWSERS) {
            const r = await this.deps.hands.browserTabs(b);
            if ("error" in r) {
                problem ??= { ok: false, why: r.error, permission: r.permission };
                continue;
            }
            if (r.tabs.length) open.push({ b, tabs: r.tabs });
        }
        // the browser you used last comes first
        const recent = this.deps.recentBrowser?.() ?? null;
        open.sort((x, y) => Number(y.b.bundleId === recent) - Number(x.b.bundleId === recent));
        return { open, problem };
    }

    private async pauseWeb(): Promise<void> {
        const what = "暂停网页里的视频";
        const { open, problem } = await this.openTabs();
        if (!open.length) return this.result(what, problem ?? { ok: false, why: "没有开着的浏览器" }, false);
        let count = 0;
        let jsOff = false;
        let failed: Extract<Done, { ok: false }> | null = problem;
        const now = this.now().getTime();
        const paused: { app: string; tab: BrowserTab; at: number }[] = [];
        for (const { b, tabs } of open) {
            const mine = tabs.filter((t) => this.allowedTab(t));
            const r = await this.deps.hands.inTabs(b, mine, PAUSE_JS);
            if ("error" in r) {
                failed ??= { ok: false, why: r.error, permission: r.permission };
                continue;
            }
            jsOff ||= r.jsOff;
            r.results.forEach((x, i) => {
                const n = Number(x);
                if (n > 0) {
                    count += n;
                    paused.push({ app: b.app, tab: mine[i]!, at: now });
                }
            });
        }
        if (paused.length) this.paused = paused;
        if (count > 0) return this.result(`暂停了网页里在放的视频（${paused.length} 个标签）`, { ok: true }, false);
        if (jsOff) return this.result(what, { ok: false, why: JS_HOW, permission: true }, false);
        return this.result(what, failed ?? { ok: false, why: "网页里没有在放的视频（无痕窗口和「永远不看」的网站不碰）" }, false);
    }

    private async resumeWeb(): Promise<void> {
        const what = "让网页里的视频接着放";
        const now = this.now().getTime();
        const mine = this.paused.filter((p) => now - p.at < PAUSED_MS);
        this.paused = [];
        let jsOff = false;
        let failed: Extract<Done, { ok: false }> | null = null;
        // the ones she paused herself
        for (const b of BROWSERS) {
            const tabs = mine.filter((p) => p.app === b.app).map((p) => p.tab);
            if (!tabs.length) continue;
            const r = await this.deps.hands.inTabs(b, tabs, RESUME_JS);
            if ("error" in r) {
                failed ??= { ok: false, why: r.error, permission: r.permission };
                continue;
            }
            jsOff ||= r.jsOff;
            if (r.results.some((x) => Number(x) > 0)) return this.result("让网页里的视频接着放了", { ok: true }, false);
        }
        // otherwise the tab in front of the browser you used last
        const { open, problem } = await this.openTabs();
        failed ??= problem;
        for (const { b, tabs } of open) {
            const front = tabs.find((t) => t.order === 0 && t.active);
            if (!front || !this.allowedTab(front)) continue;
            const r = await this.deps.hands.inTabs(b, [front], PLAY_JS);
            if ("error" in r) {
                failed ??= { ok: false, why: r.error, permission: r.permission };
                continue;
            }
            jsOff ||= r.jsOff;
            if (Number(r.results[0]) > 0) return this.result(`让 ${b.name} 里的视频接着放了`, { ok: true }, false);
        }
        if (jsOff) return this.result(what, { ok: false, why: JS_HOW, permission: true }, false);
        return this.result(what, failed ?? { ok: false, why: "没找到暂停着的网页视频" }, false);
    }

    private async closeTab(match: string | null): Promise<void> {
        const what = match ? `关掉「${match}」的标签` : "关掉前面那个标签";
        const { open, problem } = await this.openTabs();
        if (!open.length) return this.result(what, problem ?? { ok: false, why: "没有开着的浏览器" }, false);
        if (!match) {
            const recent = this.deps.recentBrowser?.() ?? null;
            const pick = open.find((o) => o.b.bundleId === recent) ?? (open.length === 1 ? open[0] : undefined);
            if (!pick) return this.result(what, { ok: false, why: `开着好几个浏览器（${open.map((o) => o.b.name).join("、")}），不知道是哪个：用「关标签=标题里的词」` }, false);
            const front = pick.tabs.find((t) => t.order === 0 && t.active);
            if (!front) return this.result(what, { ok: false, why: `${pick.b.name} 里没有标签` }, false);
            const done = await this.deps.hands.closeTabs(pick.b, [front]);
            if (!done.ok) return this.result(what, done, false);
            // what it was, unless private or on a site she never looks at
            const name = this.allowedTab(front) && front.private === "no" && front.title ? `「${front.title.slice(0, 40)}」` : "";
            return this.result(`关掉了 ${pick.b.name} 前面的标签${name}`, { ok: true }, false);
        }
        const word = match.toLowerCase();
        const hits: { b: BrowserInfo; tab: BrowserTab }[] = [];
        for (const { b, tabs } of open) {
            for (const t of tabs) {
                if (!this.allowedTab(t)) continue;
                if (t.title.toLowerCase().includes(word) || t.url.toLowerCase().includes(word)) hits.push({ b, tab: t });
            }
        }
        if (!hits.length) return this.result(what, { ok: false, why: `没找到标题或网址里有「${match}」的标签` }, false);
        const some = hits.slice(0, MAX_CLOSE);
        let closed = 0;
        for (const b of BROWSERS) {
            const tabs = some.filter((h) => h.b.app === b.app).map((h) => h.tab);
            if (!tabs.length) continue;
            const done = await this.deps.hands.closeTabs(b, tabs);
            if (!done.ok) return this.result(what, done, false);
            closed += done.closed ?? 0;
        }
        if (!closed) return this.result(what, { ok: false, why: "标签没关掉" }, false);
        const named = some
            .filter((h) => h.tab.private === "no" && h.tab.title)
            .slice(0, 3)
            .map((h) => `「${h.tab.title.slice(0, 30)}」`);
        const more = hits.length > MAX_CLOSE ? `（还有 ${hits.length - MAX_CLOSE} 个没关，一次最多关 ${MAX_CLOSE} 个）` : "";
        return this.result(`关掉了 ${closed} 个标签${named.length ? `：${named.join("、")}` : ""}${more}`, { ok: true }, false);
    }

    private async playingNow(): Promise<boolean> {
        const now = await this.deps.hands.spotifyNow();
        return !("error" in now) && now.playing;
    }

    private countOwn(): void {
        this.ownPlays++;
        this.save();
    }

    private async play(what: string, own: boolean, her = own): Promise<void> {
        if (own && (await this.playingNow())) return this.result(`放「${what}」`, { ok: false, why: "对方已经在听歌了" }, true);
        const asked = splitQuery(what);
        // her choice, unless you named the song yourself
        const chosen = her || (!spotifyUri(what) && !!norm(asked.title) && !norm(this.lastUserText).includes(norm(asked.title)));
        const link = spotifyUri(what);
        let target: { uri: string; title: string; artist: string } | null = link ? { uri: link, title: "", artist: "" } : null;
        if (!target) {
            const known = this.deps.library.find(what);
            if (known) target = { uri: known.id, title: known.title, artist: known.artist };
        }
        if (!target && this.settings.findNew) {
            try {
                target = await this.deps.find(what);
            } catch (err) {
                this.deps.log?.(`[放歌] 找歌出错：${(err as Error).message}`);
            }
        }
        if (!target) {
            // Spotify's own search page: you press play
            const opened = await this.deps.hands.openUrl(`spotify:search:${encodeURIComponent(what)}`);
            if (opened.ok && chosen) this.addPick(asked.title, asked.artist, null);
            return this.result(
                `放「${what}」`,
                { ok: false, why: opened.ok ? "没找到能直接放的那一版，打开了 Spotify 的搜索页，对方点一下就能放" : `没找到这首，Spotify 的搜索页也没打开（${opened.why}）` },
                true
            );
        }
        const done = await this.deps.hands.spotifyPlay(target.uri);
        if (!done.ok) return this.result(target.title ? `放${songName(target.title, target.artist)}` : "放歌", done, true);
        if (own) this.countOwn();
        // what actually came on (a link names no song; a song may not start for an account that can't pick songs)
        await new Promise((r) => setTimeout(r, this.deps.checkMs ?? 1500));
        const now = await this.deps.hands.spotifyNow();
        let title = target.title;
        let artist = target.artist;
        let note: string | undefined;
        if (!("error" in now)) {
            // a bare link names no song: Spotify says which one it is
            if (!title && now.track && now.track.id === target.uri) {
                title = now.track.title;
                artist = now.track.artist;
            }
            if (!now.playing) note = "Spotify 好像没开始放（免费账号有时不能点歌）";
        }
        if (her) this.watchHerSong("error" in now ? null : now.track ? { id: now.track.id, title: now.track.title, playing: now.playing } : null);
        if (target.uri.startsWith("spotify:track:") && title) this.deps.library.noteByHer(target.uri, title, artist);
        const named = title || (spotifyUri(what) ? "" : asked.title);
        if (chosen && named) this.addPick(named, title ? artist : asked.artist, target.uri.startsWith("spotify:track:") ? target.uri : null);
        const what2 = title ? `放了${songName(title, artist)}` : target.uri.startsWith("spotify:playlist:") ? "放了一个歌单" : target.uri.startsWith("spotify:album:") ? "放了一张专辑" : "放了歌";
        this.deps.logEvent?.(`你${own ? "自己" : "给对方"}${what2}${own ? "给对方听" : ""}。`);
        return this.result(what2, note ? { ok: true, note } : { ok: true }, true);
    }

    private async playlist(mood: string, own: boolean, her = own): Promise<void> {
        const lists = this.settings.playlists;
        if (!lists.length) return this.result(`放「${mood}」的歌单`, { ok: false, why: "对方还没在「她的权利」里加歌单" }, true);
        const m = norm(mood);
        const exact = lists.filter((p) => norm(p.mood) === m);
        const near = exact.length ? exact : lists.filter((p) => norm(p.mood).includes(m) || m.includes(norm(p.mood)));
        if (!near.length) return this.result(`放「${mood}」的歌单`, { ok: false, why: `对方的歌单里没有标着「${mood}」的（有：${[...new Set(lists.map((p) => p.mood))].join("、")}）` }, true);
        if (own && (await this.playingNow())) return this.result(`放「${mood}」的歌单`, { ok: false, why: "对方已经在听歌了" }, true);
        const pick = near[Math.floor(Math.random() * near.length)]!;
        const done = await this.deps.hands.spotifyPlay(pick.uri);
        if (done.ok && own) this.countOwn();
        if (done.ok && her) this.watchHerSong(null);
        if (done.ok) this.deps.logEvent?.(`你${own ? "自己" : "给对方"}放了对方「${pick.mood}」的歌单。`);
        return this.result(`放了对方「${pick.mood}」的歌单`, done, true);
    }

    /** A volume change, never above the cap (turning it down is always fine) */
    private capped(current: number | null, value: number, relative: boolean, cap: number): { to: number | null; capped: boolean } {
        if (relative && current === null) return { to: null, capped: false };
        const want = Math.max(0, Math.min(100, relative ? current! + value : value));
        if (want <= cap || (current !== null && want <= current)) return { to: want, capped: false };
        return { to: Math.max(cap, current !== null && current > cap ? current : cap), capped: true };
    }

    private async spotifyVolume(value: number, relative: boolean, cap: number): Promise<void> {
        const now = await this.deps.hands.spotifyNow();
        if ("error" in now) return this.result("调 Spotify 音量", { ok: false, why: now.error, permission: now.permission }, true);
        if (!now.running) return this.result("调 Spotify 音量", { ok: false, why: "Spotify 没开" }, true);
        const r = this.capped(now.volume, value, relative, cap);
        if (r.to === null) return this.result("调 Spotify 音量", { ok: false, why: "读不到现在的音量" }, true);
        if (r.to === now.volume) return this.result("调 Spotify 音量", { ok: false, why: `已经是 ${r.to}，对方定的上限是 ${cap}` }, true);
        const done = await this.deps.hands.spotifyVolume(r.to);
        return this.result(`把 Spotify 音量调到 ${r.to}`, done.ok && r.capped ? { ok: true, note: `上限是 ${cap}` } : done, true);
    }

    private async systemVolume(value: number, relative: boolean, cap: number): Promise<void> {
        const current = await this.deps.hands.systemVolume();
        const r = this.capped(current, value, relative, cap);
        if (r.to === null) return this.result("调电脑音量", { ok: false, why: "读不到现在的音量" }, false);
        if (r.to === current) return this.result("调电脑音量", { ok: false, why: `已经是 ${r.to}，对方定的上限是 ${cap}` }, false);
        const done = await this.deps.hands.setSystemVolume(r.to);
        return this.result(`把电脑音量调到 ${r.to}`, done.ok && r.capped ? { ok: true, note: `上限是 ${cap}` } : done, false);
    }

    private async openLink(raw: string): Promise<void> {
        const url = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
        const host = hostOf(url);
        if (!host) return this.result(`打开「${raw}」`, { ok: false, why: "这不是一个网页地址" }, false);
        if (matchesSite(host, this.deps.sense().neverSites)) return this.result(`打开 ${host}`, { ok: false, why: "这个网站在对方的「永远不看」里" }, false);
        return this.result(`打开了网页 ${host}`, await this.deps.hands.openUrl(url), false);
    }

    private async openApp(raw: string): Promise<void> {
        const name = raw.replace(/^[「『《"]|[」』》"]$/g, "").trim();
        const key = appKey(name);
        const bundleId = APP_BUNDLES[key] ?? null;
        const what = `打开「${name}」`;
        if (NEVER_OPEN.some((n) => appKey(n) === key) || matchesApp({ name, bundleId }, this.deps.sense().neverApps)) {
            return this.result(what, { ok: false, why: "这个 App 你不能开" }, false);
        }
        if (!this.settings.apps.some((a) => appKey(a) === key || (bundleId !== null && APP_BUNDLES[appKey(a)] === bundleId))) {
            this.deps.notice({ kind: "action", text: `弗洛洛想打开「${name}」，它不在你允许她打开的 App 里。要让她能开，去「她的权利」→「她能动手的」加上。`, level: "notify", action: "rights" });
            return this.result(what, { ok: false, why: "不在对方允许你打开的 App 里，程序已经告诉对方了" }, false, { asked: true });
        }
        return this.result(`打开了「${name}」`, await this.deps.hands.openApp(name, bundleId), false);
    }

    /** A reminder she keeps also goes into the Reminders app, when you said so */
    async syncReminder(r: Reminder): Promise<void> {
        if (!this.settings.remindersApp || r.kind !== "remind" || !this.deps.supported) return;
        const p = new Promise<void>((resolve) => {
            this.chain = this.chain
                .then(async () => this.result(`在「提醒事项」里加了「${r.text}」`, await this.deps.hands.addReminder(r.text, localDate(r.at)), false))
                .catch((err: unknown) => this.deps.log?.(`[动手] 加提醒事项出错：${(err as Error).message}`))
                .finally(resolve);
        });
        return p;
    }

    /** A level 3 task's outcome (from the desk), like any other action's */
    report(what: string, done: Done): void {
        this.rollDay();
        this.result(what, done, false);
    }

    /** Written down, told to her next time, shown on the pages; anything you need to fix comes to you */
    private result(what: string, done: Done, music: boolean, opts: { asked?: boolean } = {}): void {
        const at = this.now();
        const entry: ActionLogEntry = done.ok ? { at: at.toISOString(), what, ok: true, ...(done.note ? { note: done.note } : {}) } : { at: at.toISOString(), what, ok: false, note: done.why };
        this.log.push(entry);
        if (this.log.length > MAX_LOG) this.log.shift();
        this.notes.push({ at: at.getTime(), text: done.ok ? `${what}${done.note ? `（${done.note}）` : ""}` : `${what}——没做成：${done.why}` });
        if (this.notes.length > 8) this.notes.shift();
        this.deps.log?.(`[动手] ${done.ok ? "" : "没做成："}${what}${done.ok ? (done.note ? `（${done.note}）` : "") : `（${done.why}）`}`);
        if (done.ok) this.deps.mark(music ? "note" : "act");
        else if (done.permission && !opts.asked) this.deps.notice({ kind: "action", text: `弗洛洛想${what.replace(/^放了|^打开了/, (m) => m.slice(0, -1))}，但${done.why}。`, level: "notify" });
        this.save();
        this.deps.changed();
    }

    // ---------- the music she chose ----------

    /** She put on music of her choosing: watch it for a while (`track`: what came on, when known) */
    private watchHerSong(track: { id: string; title: string; playing: boolean } | null): void {
        const now = this.now().getTime();
        this.herSong = { until: now + HER_SONG_MS, id: track?.id ?? null, title: track?.title ?? "", playing: track?.playing ?? false, pos: 0, dur: 0, at: now };
    }

    /** Spotify as 「她能看到的」 reads it, while her song is watched: did you pause it, or skip it? */
    private mindHerSong(t: SeenTrack | null): void {
        const w = this.herSong;
        if (!w) return;
        const now = this.now().getTime();
        if (now > w.until) {
            this.herSong = null;
            return;
        }
        if (!t) return;
        const seen = (): void => void Object.assign(w, { id: t.id, title: t.title, playing: t.playing, pos: t.positionSec, dur: t.durationSec, at: now });
        if (now - this.ownOpAt < OWN_OP_MS) {
            // her own doing (you asked her to pause or skip): a pause ends the watch
            if (!t.playing) this.herSong = null;
            else seen();
            return;
        }
        if (w.id !== null && w.dur > 0 && w.playing) {
            // where the last song should be by now, had nobody touched it
            const by = w.pos + (now - w.at) / 1000;
            if (t.id === w.id && !t.playing && t.positionSec < t.durationSec - 5) return this.heardHim("paused", w.title || t.title, t.positionSec);
            if (t.id !== w.id && w.dur - by > SKIP_LEFT_SEC) return this.heardHim("skipped", w.title, by);
        }
        seen();
    }

    private heardHim(event: "paused" | "skipped", title: string, sec: number): void {
        this.herSong = null;
        const song = title ? `《${title}》` : "歌";
        this.heard.push({ at: this.now().getTime(), text: `对方把你放的${song}${event === "paused" ? "暂停了" : "切掉了"}（才放到 ${mmss(sec)}）` });
        if (this.heard.length > 4) this.heard.shift();
        this.deps.log?.(`[放歌] 对方${event === "paused" ? "暂停" : "切掉"}了她放的${song}`);
        this.deps.onHerSong?.(event);
    }

    /** Whether she may offer to put music on now (as a pre-made line): you let her play music after asking, nothing is
     *  playing, no meeting or call, and she hasn't put any on by herself today */
    async canAskMusic(): Promise<boolean> {
        this.rollDay();
        const s = this.settings;
        if (!this.deps.supported || !s.music || s.ownMusic !== "ask" || this.ownPlays > 0) return false;
        if (this.deps.meeting() || this.now().getTime() - this.lastCallAt < CALL_MS) return false;
        return !(await this.playingNow());
    }

    /** She asked whether you want music: what she puts on next, if you say yes, is her choice */
    askedMusic(): void {
        this.askedAt = this.now().getTime();
    }

    // ---------- songs she chose for you ----------

    private prunePicks(): void {
        const since = this.now().getTime() - PICK_MS;
        this.picks = this.picks.filter((p) => Date.parse(p.at) >= since).slice(-MAX_PICKS);
    }

    private addPick(title: string, artist: string, id: string | null): void {
        this.prunePicks();
        const p: Pick = { title, artist, id, at: this.now().toISOString(), heardAt: null };
        // the same song chosen again: once
        const old = this.picks.findIndex((x) => samePick(x, { id: id ?? "", title, artist }));
        if (old >= 0) this.picks.splice(old, 1);
        this.picks.push(p);
        this.save();
    }

    /** Whether she chose this song for you lately (「她能看到的」 marks it in what she sees of Spotify) */
    isHerPick(song: { id: string; title: string; artist: string }): boolean {
        this.prunePicks();
        return this.picks.some((p) => samePick(p, song));
    }

    /** Whether your listening is kept and told to her (music on, 「记听过的歌」 on) */
    private keepsListening(): boolean {
        return this.deps.supported && this.settings.music && this.settings.library;
    }

    /**
     * A song ended on Spotify: its time goes into 「我们听过的歌」; one she chose, heard through for the first time, is
     * news for her (and her diary)
     */
    listenEnded(l: ListenEnd): void {
        if (this.deps.supported && this.settings.library) {
            this.deps.library.noteListen(l);
            this.deps.changed();
        }
        if (!l.whole) return;
        this.prunePicks();
        const p = this.picks.find((x) => !x.heardAt && samePick(x, l));
        if (!p) return;
        const at = new Date(l.at);
        p.heardAt = at.toISOString();
        this.save();
        const song = `《${l.title}》`;
        this.heard.push({ at: this.now().getTime(), text: `对方把你挑的${song}完整听完了一遍（${hhmm(at)} 放完）` });
        if (this.heard.length > 4) this.heard.shift();
        this.deps.logEvent?.(`对方把你挑的${song}完整听完了一遍。`);
        this.deps.log?.(`[放歌] 对方听完了她挑的${song}`);
        this.deps.changed();
    }

    /** Your listening for her memory (most played songs and artists, the last days' time), made once a day */
    musicSummary(): string | null {
        if (!this.keepsListening()) return null;
        const key = dayKey(this.now());
        if (this.summaryMemo?.key !== key) this.summaryMemo = { key, text: this.deps.library.summary() };
        return this.summaryMemo.text;
    }

    // ---------- what she knows ----------

    /** Lines for her next message: what came of her actions, and your songs when you talk about music */
    contextLines(talk: { text: string; lastReply: string } | null): string[] {
        const lines: string[] = [];
        const now = this.now().getTime();
        const fresh = this.notes.filter((n) => now - n.at < NOTE_MS).map((n) => n.text);
        this.notes = [];
        if (fresh.length) lines.push(`你刚才动手的结果：${fresh.join("；")}。`);
        const heard = this.heard.filter((n) => now - n.at < NOTE_MS).map((n) => n.text);
        this.heard = [];
        if (heard.length) lines.push(`你挑的歌：${heard.join("；")}。`);
        const s = this.settings;
        if (s.computer && s.computerOwn && this.deps.computer?.()) {
            this.rollDay();
            if (this.ownComputer > 0) lines.push(`今天你已经借过 ${this.ownComputer} 次电脑（每天最多 ${OWN_COMPUTER_PER_DAY} 次）。`);
        }
        if (this.keepsListening()) {
            const sec = this.deps.library.todaySec();
            if (sec >= 60) lines.push(`今天对方在 Spotify 上听了约 ${listenTime(sec)}（程序算的，不算正在放的这首）。`);
        }
        if (!s.music || !this.deps.supported || !talk || !aboutMusic(`${talk.text}\n${talk.lastReply}`)) return lines;
        const songs = this.deps.library.pick(8, 4);
        if (songs.length) {
            lines.push("你们在这台 Mac 上听过的歌（程序记的，挑歌时可以从这里挑）：");
            for (const e of songs) lines.push(`- ${this.deps.library.describe(e)}`);
        } else {
            lines.push(s.library ? "你们还没有一起听过歌的记录（要放歌就写歌名和歌手，程序会去找）。" : "对方没让程序记听过的歌（要放歌就写歌名和歌手，程序会去找）。");
        }
        if (s.playlists.length) lines.push(`对方的歌单（写「歌单=心情」放）：${[...new Set(s.playlists.map((p) => p.mood))].join("、")}。`);
        if (s.ownMusic === "play" && this.ownPlays > 0) lines.push(`今天你已经自己放过 ${this.ownPlays} 次歌（每天最多 ${OWN_PLAYS_PER_DAY} 次）。`);
        return lines;
    }

    /** Spotify, as 「她能看到的」 reads it: songs played long enough go into 「我们听过的歌」 */
    observe(track: SeenTrack | null): void {
        this.mindHerSong(track);
        if (!this.settings.library) return;
        if (this.deps.library.observe(track)) this.deps.changed();
    }

    clearLibrary(): void {
        this.deps.library.clear();
        this.summaryMemo = null;
        this.deps.changed();
    }

    status(): ActionsStatus {
        this.rollDay();
        return { today: [...this.log], songs: this.deps.library.size, top: this.deps.library.views(5), ownPlays: this.ownPlays, supported: this.deps.supported };
    }

    /** Tests: everything started so far is done */
    async settle(): Promise<void> {
        for (let i = 0; i < 200 && this.waiting > 0; i++) await new Promise((r) => setTimeout(r, 10));
        let before: Promise<void>;
        do {
            before = this.chain;
            await before;
        } while (before !== this.chain);
    }
}

function isUrl(v: string): boolean {
    return /^https?:\/\//i.test(v) || /^(?:[\w-]+\.)+[a-z]{2,}(?:[/?#]\S*)?$/i.test(v.trim());
}
