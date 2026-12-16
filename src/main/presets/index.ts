// Her pre-made lines in the app: IPC for the windows she is in (what she does about a poke, a drag, being hidden…),
// lines for things the app notices itself (you are back, bedtime when her live voice can't, you put bedtime off, your
// game, a word to herself now and then: said on the desktop), the recordings' bytes, the 「预设语音」 part of the chat
// settings, and making the recordings that are missing or came out wrong while the Mac is plugged in and left alone
// (the voice service says each line, listens to it, and keeps the best take). The deciding is in brain.ts.
import { BrowserWindow, ipcMain, type MenuItemConstructorOptions, powerMonitor, shell } from "electron";
import { mkdirSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

import type { AppConfig } from "../../shared/config";
import type { Doing } from "../../shared/doings";
import type { MoodView } from "../../shared/life";
import {
    BACK_AFTER_MS,
    type Happening,
    isRelStage,
    MUMBLE_MINUTES,
    normalizePresets,
    type PresetLine,
    type PresetSettings,
    type PresetStatus,
    type ReactRequest,
    type Reaction,
    type RelStage
} from "../../shared/presets";
import type { ProactiveCue } from "../chat/prompt";
import { doingOf, PresetBrain, presetFileSize, STEM } from "./brain";
import { PRESET_LINES } from "./lines";
import { broadcast as broadcastAll } from "../broadcast";

export interface PresetsHost {
    getConfig: () => AppConfig;
    saveConfig: () => void;
    /** userData/voice */
    voiceDir: string;
    /** Her voice service while it is ready */
    voice: () => { url: string; token: string } | null;
    /** The voice service makes tones, not her voice (tests): nothing to listen to when checking a take */
    voiceFake: boolean;
    mood: () => MoodView | null;
    offended: () => void;
    stage: () => string | null;
    meeting: () => boolean;
    focusing: () => boolean;
    /** She is answering you right now */
    talking: () => boolean;
    /** She speaks first; null when she can't now */
    speakFirst: (cue: ProactiveCue) => number | null;
    /** The pet's window while she is on the desktop (not hidden, not at home): where lines the app starts are said */
    petWindow: () => BrowserWindow | null;
    /** When you last talked to her (epoch ms), or null */
    lastChat: () => number | null;
    logEvent: (text: string) => void;
    /** A line she said: into her little book of what she did (shared/doings.ts) */
    noteDoing?: (d: Omit<Doing, "t">) => void;
    dayOf: (t: number) => string;
    /** Whether she may offer to put music on now (「她能动手的」 lets her play music after asking you, nothing plays,
     *  no meeting or call, she hasn't played any herself today); absent: never */
    musicAskable?: () => Promise<boolean>;
    /** She just asked: the song she puts on if you say yes is hers (see ActionKeeper.askedMusic) */
    musicAsked?: () => void;
}

/** Lines the app starts itself (not a window): what happened, and what she did */
export interface PresetPlay {
    what: Happening;
    reaction: Reaction;
}

export interface PresetsFeature {
    /**
     * Something the app noticed (bedtime, you put it off, your game…): she says a line in the pet's window. The text she
     * said, or null when she couldn't (hidden, at home, talking, the lines are off) or only made a face
     */
    say: (what: Happening) => string | null;
    /** You are back at the computer after `awayMs` and her live voice didn't greet you: a line, if it is time for one */
    back: (awayMs: number) => string | null;
    /** When she last started one of her pre-made lines (epoch ms; 0: not yet) */
    lastLineAt: () => number;
    /** For the chat's context: recent touches and today's count */
    contextLines: () => string[];
    /** For her diary: the touches since her memory was last reorganised */
    summarySince: (upTo: string | null) => string;
    menuItems: () => MenuItemConstructorOptions[];
    shutdown: () => void;
    /** Tests: what happened and what she did about it, latest last; the settings window's status */
    test: {
        reactions: () => { n: number; what: ReactRequest; reaction: Reaction }[];
        status: () => PresetStatus;
        make: (only?: (line: PresetLine) => boolean) => Promise<number>;
        /** Her next word to herself is due now (the usual checks still apply) */
        mumbleNow: () => string | null;
        /** Asks about music now if she may (skips the chance, the time and the once-a-day) */
        askMusicNow: () => Promise<string | null>;
    };
}

/** Left alone this long, the Mac may make recordings (when that is allowed) */
const IDLE_SECONDS = 5 * 60;
/** While making: a touch of the mouse or keyboard within this many seconds stops it */
const ACTIVE_SECONDS = 4;
/** She mumbles only while you are at the computer (touched it this recently)… */
const MUMBLE_ACTIVE_SECONDS = 90;
/** …and haven't talked to her for this long, nor heard a pre-made line from her */
const MUMBLE_QUIET_MS = 10 * 60_000;
/** Opening your game again within this long gets nothing */
const GAME_GAP_MS = 4 * 3600_000;
/** Things she says on her own, not answers: not in a meeting, not while you focus */
const UNASKED = new Set<Happening["kind"]>(["back", "mumble", "game", "music"]);
/**
 * …and so are sitting down on a window's edge and sitting some other way there, and on her wand calling it up, sitting
 * her happy way and sending it away (the rest of 「坐在窗口上」 answers what you did to her window, or to her)
 */
const OWN_PERCH = new Set(["sit", "shift", "call", "charm", "close"]);
const unasked = (what: Happening): boolean => UNASKED.has(what.kind) || (what.kind === "perch" && OWN_PERCH.has(what.zone));
/** Asking whether you want music: once a day at most, at a quiet moment (each such minute has this chance) */
const ASK_MUSIC_CHANCE = 1 / 90;
/** …after you haven't talked to her for this long */
const ASK_MUSIC_QUIET_MS = 20 * 60_000;

export function setupPresets(host: PresetsHost): PresetsFeature {
    const dir = join(host.voiceDir, "presets");
    // her English lines' recordings: the voice service writes to presets-en while it speaks English
    const dirEn = join(host.voiceDir, "presets-en");
    const settings = (): PresetSettings => host.getConfig().presets;
    const brain = new PresetBrain({
        dir,
        dirEn,
        lines: PRESET_LINES,
        settings,
        mood: () => {
            const m = host.mood();
            return m ? { tone: m.tone, strength: m.strength } : null;
        },
        stage: () => {
            const s = host.stage();
            return isRelStage(s) ? (s as RelStage) : null;
        },
        teasing: () => (host.getConfig().life.teasing === "open" ? "open" : "gradual"),
        mild: () => host.getConfig().life.temper === "mild",
        voiceOn: () => host.getConfig().voice.enabled,
        language: () => host.getConfig().voice.language,
        meeting: host.meeting,
        dayOf: host.dayOf,
        onOffended: host.offended,
        logEvent: host.logEvent
    });

    const broadcast = (): void => {
        const st = status();
        broadcastAll("presets:status", st);
    };

    // ---------- making recordings ----------

    /** started = you pressed 开始 (runs while you use the Mac too); paused = you pressed 暂停 */
    let manual: "started" | "paused" | null = null;
    let running: { stem: string; text: string; abort: AbortController } | null = null;
    let done = 0;
    let lastWhy = "";

    function blocked(): string | null {
        const mode = settings().generate;
        if (manual === "paused") return "暂停了";
        if (manual !== "started") {
            if (mode === "manual") return "只在你按「开始」时做";
            if (mode === "ask") return "还没选要不要让她自己做";
        }
        if (!host.voice()) return "她的声音没开着";
        if (host.meeting()) return "在开会";
        if (manual !== "started") {
            if (powerMonitor.isOnBatteryPower()) return "等插上电源";
            if (powerMonitor.getSystemIdleTime() < IDLE_SECONDS) return "等电脑空闲 5 分钟";
            if (host.focusing()) return "你在专注";
        }
        return null;
    }

    function makingStatus(): PresetStatus["making"] {
        const left = brain.toMake().length;
        if (running) return { state: "running", why: "正在做", left, done, current: running.text };
        if (!left) return { state: "off", why: "都做好了", left: 0, done, current: null };
        const why = blocked();
        if (why === null) return { state: "waiting", why: "马上开始", left, done, current: null };
        const wouldRun = manual === "started" || (settings().generate === "idle" && manual !== "paused");
        return { state: wouldRun ? "waiting" : "off", why, left, done, current: null };
    }

    async function makeOne(item: { stem: string; text: string; emotion: string }): Promise<void> {
        const ep = host.voice();
        if (!ep) return;
        const abort = new AbortController();
        running = { stem: item.stem, text: item.text, abort };
        broadcast();
        // made in the language she speaks now; the service refuses it if it is still the other language's (switching)
        const language = brain.lang();
        const folder = brain.dirFor(language);
        try {
            const res = await fetch(`${ep.url}/presets/make`, {
                method: "POST",
                headers: { "Content-Type": "application/json", "X-Voice-Token": ep.token },
                body: JSON.stringify({ stem: item.stem, text: item.text, emotion: item.emotion, attempts: 3, check: !host.voiceFake, language }),
                signal: abort.signal
            });
            if (!res.ok) throw new Error(`${res.status} ${await res.text().catch(() => "")}`.trim());
            const r = (await res.json()) as { ok: boolean; attempts: number; score: number; heard: string; seconds: number };
            brain.noteMade(item.stem, r, presetFileSize(folder, item.stem) ?? 0, folder);
            done++;
            console.log(`[预设语音] 做好「${item.text}」${r.ok ? "" : `（没念准，听成「${r.heard}」）`}`);
        } catch (err) {
            if (!abort.signal.aborted) {
                lastWhy = (err as Error).message;
                console.warn(`[预设语音] 做「${item.text}」失败：${lastWhy}`);
            }
        } finally {
            running = null;
            broadcast();
        }
    }

    let failures = 0;
    /** The tests make recordings on their own (test.make): the idle rules neither start nor stop anything meanwhile */
    let forced = false;
    async function tick(): Promise<void> {
        if (forced) return;
        if (running) {
            // someone is at the Mac again (or she has to talk): stop this one, it is made again later
            const why = blocked();
            const active = manual !== "started" && powerMonitor.getSystemIdleTime() < ACTIVE_SECONDS;
            if (why || active || host.talking()) running.abort.abort();
            return;
        }
        if (blocked() !== null || host.talking()) return;
        const next = brain.toMake()[0];
        if (!next) {
            if (manual === "started") manual = null;
            return;
        }
        const before = done;
        await makeOne(next);
        failures = done > before ? 0 : failures + 1;
        // the service keeps refusing: wait for the next start instead of hammering it
        if (failures >= 5) {
            manual = manual === "started" ? null : manual;
            failures = 0;
            lastWhy ||= "语音服务出错";
        }
    }

    const timer = setInterval(() => void tick(), 2000);

    // ---------- status ----------

    function status(): PresetStatus {
        const making = makingStatus();
        if (lastWhy && making.state !== "running") making.why = `${making.why}（上次出错：${lastWhy}）`;
        return brain.status(making, settings());
    }

    function set(patch: Partial<PresetSettings>): PresetStatus {
        const config = host.getConfig();
        config.presets = normalizePresets({ ...config.presets, ...patch });
        host.saveConfig();
        if (config.presets.generate !== "manual" && manual === "paused") manual = null;
        broadcast();
        return status();
    }

    // ---------- IPC ----------

    /** The last 50 reactions, numbered from the start (for the tests) */
    const reactions: { n: number; what: ReactRequest; reaction: Reaction }[] = [];
    let reacted = 0;
    /** When she last said a pre-made line (her mumbling waits a while after one) */
    let lastLineAt = 0;
    const react = (req: ReactRequest): Reaction => {
        try {
            const reaction = brain.react(req);
            reactions.push({ n: ++reacted, what: req, reaction });
            if (reactions.length > 50) reactions.shift();
            if (reaction.kind === "line") {
                lastLineAt = Date.now();
                const done = doingOf(req.what, reaction.text);
                if (done) host.noteDoing?.(done);
            }
            return reaction;
        } catch (err) {
            console.warn("[预设语音] 出错：", err);
            return { kind: "ignored" };
        }
    };
    ipcMain.handle("presets:react", (_e, req: ReactRequest): Reaction => react(req));

    // ---------- lines the app starts ----------

    let lastGameAt = -Infinity;
    function say(what: Happening): string | null {
        const win = host.petWindow();
        if (!win || win.isDestroyed() || !settings().enabled || host.talking()) return null;
        if (unasked(what) && (host.meeting() || host.focusing())) return null;
        if (what.kind === "game") {
            if (Date.now() - lastGameAt < GAME_GAP_MS) return null;
            lastGameAt = Date.now();
        }
        const reaction = react({ place: "pet", what });
        if (reaction.kind === "ignored") return null;
        win.webContents.send("presets:play", { what, reaction } satisfies PresetPlay);
        if (reaction.kind !== "line") return null;
        brain.noteSaid(what, reaction.text);
        return reaction.text;
    }

    function back(awayMs: number): string | null {
        if (!(awayMs >= BACK_AFTER_MS)) return null;
        const now = Date.now();
        // away overnight (past 4 AM, her new day) but not a whole day: a greeting for the time of day, not 「你回来了」
        const newDay = awayMs < 24 * 3600_000 && host.dayOf(now - awayMs) !== host.dayOf(now);
        return say(newDay ? { kind: "greet" } : { kind: "back", awayMs });
    }

    // a word to herself now and then, while you are at the computer and not talking to her
    let nextMumbleAt = 0;
    const mumbleGap = (): number => {
        const often = settings().mumble;
        const minutes = often === "off" ? 60 : MUMBLE_MINUTES[often];
        return minutes * 60_000 * (0.6 + 0.8 * Math.random());
    };
    function mumble(force = false): string | null {
        const s = settings();
        const now = Date.now();
        if (s.mumble === "off" || !s.enabled) return null;
        if (!nextMumbleAt) nextMumbleAt = now + mumbleGap();
        if (!force && now < nextMumbleAt) return null;
        if (!force && powerMonitor.getSystemIdleTime() > MUMBLE_ACTIVE_SECONDS) return null;
        const chatAt = host.lastChat();
        if (!force && ((chatAt !== null && now - chatAt < MUMBLE_QUIET_MS) || now - lastLineAt < MUMBLE_QUIET_MS)) return null;
        const said = say({ kind: "mumble" });
        if (said !== null || force) nextMumbleAt = now + mumbleGap();
        return said;
    }
    // now and then (once a day at most) she asks whether you'd like some music, when she may put it on after asking
    let musicAskedOn: string | null = null;
    let asking = false;
    async function askMusic(force = false): Promise<string | null> {
        const now = Date.now();
        if (asking || !host.musicAskable || !settings().enabled) return null;
        if (!force) {
            if (musicAskedOn === host.dayOf(now) || Math.random() >= ASK_MUSIC_CHANCE) return null;
            if (powerMonitor.getSystemIdleTime() > MUMBLE_ACTIVE_SECONDS) return null;
            const chatAt = host.lastChat();
            if ((chatAt !== null && now - chatAt < ASK_MUSIC_QUIET_MS) || now - lastLineAt < MUMBLE_QUIET_MS) return null;
        }
        asking = true;
        try {
            if (!(await host.musicAskable())) return null;
            const said = say({ kind: "music", event: "ask" });
            if (said === null) return null;
            musicAskedOn = host.dayOf(Date.now());
            host.musicAsked?.();
            return said;
        } finally {
            asking = false;
        }
    }
    const mumbleTimer = setInterval(() => {
        mumble();
        void askMusic();
    }, 60_000);
    ipcMain.handle("presets:audio", async (_e, stem: string): Promise<Uint8Array | null> => {
        const path = typeof stem === "string" && STEM.test(stem) ? brain.audioPath(stem) : null;
        if (!path) return null;
        try {
            return new Uint8Array(await readFile(path));
        } catch {
            return null;
        }
    });
    ipcMain.handle("presets:follow-up", (_e, id: string): boolean => {
        const cue = brain.followUp(String(id ?? ""));
        if (!cue) return false;
        const turn = host.speakFirst(cue);
        if (turn === null) return false;
        brain.noteFollowedUp();
        return true;
    });
    ipcMain.handle("presets:status", () => status());
    ipcMain.handle("presets:set", (_e, patch: Partial<PresetSettings>) => set(patch ?? {}));
    ipcMain.handle("presets:make", (_e, what: "start" | "pause") => {
        manual = what === "start" ? "started" : "paused";
        if (what === "pause") running?.abort.abort();
        lastWhy = "";
        failures = 0;
        broadcast();
        void tick();
        return status();
    });
    ipcMain.handle("presets:reload", () => {
        brain.load();
        broadcast();
        return status();
    });
    ipcMain.on("presets:open-folder", () => {
        const folder = brain.dirFor(brain.lang());
        mkdirSync(folder, { recursive: true });
        void shell.openPath(folder);
    });
    ipcMain.handle("presets:bad", () => {
        const line = brain.markLastBad();
        if (line) {
            console.log(`[预设语音] 「${line.text}」标成没念好，之后重新做`);
            broadcast();
        }
        return !!line;
    });

    return {
        say,
        back,
        lastLineAt: () => lastLineAt,
        contextLines: () => brain.contextLines(),
        summarySince: (upTo) => brain.summarySince(upTo),
        menuItems: () => {
            const last = brain.lastLine();
            return [
                {
                    label: last ? `刚才那句「${Array.from(last.text).slice(0, 10).join("")}」没念好` : "刚才那句没念好",
                    enabled: !!last,
                    click: () => {
                        if (brain.markLastBad()) broadcast();
                    }
                }
            ];
        },
        shutdown: () => {
            clearInterval(timer);
            clearInterval(mumbleTimer);
            running?.abort.abort();
            brain.flush();
        },
        test: {
            reactions: () => [...reactions],
            status,
            // make the missing recordings (of the lines `only` picks) now, one after another, whatever the Mac is doing
            make: async (only) => {
                const stems = only ? new Set(PRESET_LINES.filter(only).map((l) => l.audio)) : null;
                const before = done;
                forced = true;
                try {
                    while (running) await new Promise((r) => setTimeout(r, 100));
                    for (const item of brain.toMake()) if (!stems || stems.has(item.stem)) await makeOne(item);
                } finally {
                    forced = false;
                }
                return done - before;
            },
            mumbleNow: () => mumble(true),
            askMusicNow: () => askMusic(true)
        }
    };
}
