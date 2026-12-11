// Her pre-made lines in the app: IPC for the windows she is in (what she does about a poke, a drag, being hidden…),
// the recordings' bytes, the 「预设语音」 part of the chat settings, and making the recordings that are missing or
// came out wrong while the Mac is plugged in and left alone (the voice service says each line, listens to it, and
// keeps the best take). The deciding is in brain.ts.
import { BrowserWindow, ipcMain, type MenuItemConstructorOptions, powerMonitor, shell } from "electron";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

import type { AppConfig } from "../../shared/config";
import type { MoodView } from "../../shared/life";
import { normalizePresets, type PresetLine, type PresetSettings, type PresetStatus, type ReactRequest, type Reaction, type RelStage, isRelStage } from "../../shared/presets";
import type { ProactiveCue } from "../chat/prompt";
import { PresetBrain, presetFileSize, STEM } from "./brain";
import { PRESET_LINES } from "./lines";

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
    logEvent: (text: string) => void;
    dayOf: (t: number) => string;
}

export interface PresetsFeature {
    /** For the chat's context: recent touches and today's count */
    contextLines: () => string[];
    /** For her diary: the touches since her memory was last reorganised */
    summarySince: (upTo: string | null) => string;
    menuItems: () => MenuItemConstructorOptions[];
    shutdown: () => void;
    /** Tests: what happened and what she did about it, latest last; the settings window's status */
    test: { reactions: () => { n: number; what: ReactRequest; reaction: Reaction }[]; status: () => PresetStatus; make: (only?: (line: PresetLine) => boolean) => Promise<number> };
}

/** Left alone this long, the Mac may make recordings (when that is allowed) */
const IDLE_SECONDS = 5 * 60;
/** While making: a touch of the mouse or keyboard within this many seconds stops it */
const ACTIVE_SECONDS = 4;

export function setupPresets(host: PresetsHost): PresetsFeature {
    const dir = join(host.voiceDir, "presets");
    const settings = (): PresetSettings => host.getConfig().presets;
    const brain = new PresetBrain({
        dir,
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
        for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.webContents.send("presets:status", st);
    };

    // ---------- making recordings ----------

    /** started = you pressed 开始 (runs while you use the Mac too); paused = you pressed 暂停 */
    let manual: "started" | "paused" | null = null;
    let running: { stem: string; text: string; abort: AbortController } | null = null;
    let done = 0;
    let lastWhy = "";

    function blocked(): string | null {
        const mode = settings().generate;
        // the voice service speaks English then: the Chinese lines must not be made with it
        if (host.getConfig().voice.language !== "zh") return "她现在说英文（英文台词还没有）";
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
        try {
            const res = await fetch(`${ep.url}/presets/make`, {
                method: "POST",
                headers: { "Content-Type": "application/json", "X-Voice-Token": ep.token },
                body: JSON.stringify({ stem: item.stem, text: item.text, emotion: item.emotion, attempts: 3, check: !host.voiceFake }),
                signal: abort.signal
            });
            if (!res.ok) throw new Error(`${res.status} ${await res.text().catch(() => "")}`.trim());
            const r = (await res.json()) as { ok: boolean; attempts: number; score: number; heard: string; seconds: number };
            brain.noteMade(item.stem, r, presetFileSize(dir, item.stem) ?? 0);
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
    ipcMain.handle("presets:react", (_e, req: ReactRequest): Reaction => {
        try {
            const reaction = brain.react(req);
            reactions.push({ n: ++reacted, what: req, reaction });
            if (reactions.length > 50) reactions.shift();
            return reaction;
        } catch (err) {
            console.warn("[预设语音] 出错：", err);
            return { kind: "ignored" };
        }
    });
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
    ipcMain.on("presets:open-folder", () => void shell.openPath(dir));
    ipcMain.handle("presets:bad", () => {
        const line = brain.markLastBad();
        if (line) {
            console.log(`[预设语音] 「${line.text}」标成没念好，之后重新做`);
            broadcast();
        }
        return !!line;
    });

    return {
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
            }
        }
    };
}
