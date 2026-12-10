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

import { type ActionLogEntry, type ActionSettings, type ActionsStatus, APP_BUNDLES, appKey, NEVER_OPEN, spotifyUri } from "../../shared/actions";
import type { ChatEvent, ChatSource } from "../../shared/chat";
import { type LifeCommand, type LifeNotice, localDate, type PlayerOp, type Reminder } from "../../shared/life";
import type { SenseSettings } from "../../shared/sense";
import { dayKey } from "../chat/memory";
import { hostOf, matchesApp, matchesSite } from "../sense/watcher";
import type { FoundSong } from "./find";
import type { Done, MacHands } from "./hands";
import { type MusicLibrary, norm, type SeenTrack } from "./library";

export type ActionCommand = Extract<LifeCommand, { kind: "play" | "playlist" | "player" | "seek" | "volume" | "open" | "dnd" | "calendar" }>;
const ACTION_KINDS = new Set<LifeCommand["kind"]>(["play", "playlist", "player", "seek", "volume", "open", "dnd", "calendar"]);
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
/** Music waits at most this long for her to finish speaking */
const VOICE_WAIT_MS = 60_000;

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

interface Saved {
    day?: string;
    ownPlays?: number;
    log?: ActionLogEntry[];
}

export class ActionKeeper {
    private readonly turns = new Map<number, TurnInfo>();
    private chain: Promise<void> = Promise.resolve();
    private waiting = 0;
    private day: string;
    private ownPlays = 0;
    private log: ActionLogEntry[] = [];
    /** What came of her actions, for her next message */
    private notes: { at: number; text: string }[] = [];
    private lastCallAt = -Infinity;
    /** You said something new: music still waiting goes on now */
    private userSpoke = 0;
    /** Whether the latest message sounded like him (spoken messages with a voiceprint recorded) */
    private lastNotHim = false;

    constructor(private readonly deps: KeeperDeps) {
        this.day = dayKey(this.now());
        if (deps.statePath) {
            try {
                const s = JSON.parse(readFileSync(deps.statePath, "utf8")) as Saved;
                if (s.day === this.day) {
                    this.ownPlays = Math.max(0, Number(s.ownPlays) || 0);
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
        this.log = [];
        this.save();
    }

    private save(): void {
        if (!this.deps.statePath) return;
        try {
            writeFileSync(this.deps.statePath, JSON.stringify({ day: this.day, ownPlays: this.ownPlays, log: this.log } satisfies Saved, null, 2), "utf8");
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
        }
    }

    // ---------- doing it ----------

    private async run(c: ActionCommand, t: TurnInfo): Promise<void> {
        this.rollDay();
        const own = t.proactive;
        const s = this.settings;
        switch (c.kind) {
            case "play":
                return this.play(c.what, own);
            case "playlist":
                return this.playlist(c.mood, own);
            case "player": {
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
                if (spotifyUri(c.what)) return this.play(c.what, own);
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
        }
    }

    private async playingNow(): Promise<boolean> {
        const now = await this.deps.hands.spotifyNow();
        return !("error" in now) && now.playing;
    }

    private countOwn(): void {
        this.ownPlays++;
        this.save();
    }

    private async play(what: string, own: boolean): Promise<void> {
        if (own && (await this.playingNow())) return this.result(`放「${what}」`, { ok: false, why: "对方已经在听歌了" }, true);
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
        if (target.uri.startsWith("spotify:track:") && title) this.deps.library.noteByHer(target.uri, title, artist);
        const what2 = title ? `放了${songName(title, artist)}` : target.uri.startsWith("spotify:playlist:") ? "放了一个歌单" : target.uri.startsWith("spotify:album:") ? "放了一张专辑" : "放了歌";
        this.deps.logEvent?.(`你${own ? "自己" : "给对方"}${what2}${own ? "给对方听" : ""}。`);
        return this.result(what2, note ? { ok: true, note } : { ok: true }, true);
    }

    private async playlist(mood: string, own: boolean): Promise<void> {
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

    // ---------- what she knows ----------

    /** Lines for her next message: what came of her actions, and your songs when you talk about music */
    contextLines(talk: { text: string; lastReply: string } | null): string[] {
        const lines: string[] = [];
        const now = this.now().getTime();
        const fresh = this.notes.filter((n) => now - n.at < NOTE_MS).map((n) => n.text);
        this.notes = [];
        if (fresh.length) lines.push(`你刚才动手的结果：${fresh.join("；")}。`);
        const s = this.settings;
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
        if (!this.settings.library) return;
        if (this.deps.library.observe(track)) this.deps.changed();
    }

    clearLibrary(): void {
        this.deps.library.clear();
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
