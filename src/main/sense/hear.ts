// 「听视频里的声音」: the sound only browsers and CapCut play (a small helper taps those apps, see
// tools/mac-sense/hear.swift) is cut into stretches of speech here, turned into text by the speech recogniser of her
// voice service on this Mac, and the last two minutes of text are kept in memory for her next turn. Nothing is
// recorded from the microphone, no audio is kept, and the text never goes to disk.

/** 16 kHz mono 16-bit PCM, as the helper writes it */
export const RATE = 16_000;
const BYTES_PER_MS = (RATE * 2) / 1000;

/** What was heard counts for this long */
export const HEARD_MS = 2 * 60_000;
const MAX_HEARD = 40;
/** At most this many stretches wait for the recogniser; older ones are dropped (the latest matter) */
const MAX_QUEUE = 3;
/** Languages the recogniser is trusted with; anything else is noise or music it misheard */
const LANGS = new Set(["zh", "en", "yue", "ja", "ko"]);

export interface SegmenterOptions {
    /** Loudness (RMS of 16-bit samples) above which a frame counts as sound */
    threshold?: number;
    frameMs?: number;
    /** A stretch ends after this much quiet */
    endSilenceMs?: number;
    /** ...or when it gets this long */
    maxMs?: number;
    /** Stretches with less sound than this are dropped (a click, a short beep) */
    minSoundMs?: number;
    /** Kept from just before the sound started */
    preRollMs?: number;
}

/** Cuts a stream of PCM into stretches of sound, at pauses (or every `maxMs` when it never pauses, as with music) */
export class Segmenter {
    private readonly o: Required<SegmenterOptions>;
    private readonly frameBytes: number;
    private carry = Buffer.alloc(0);
    private pre: Buffer[] = [];
    private current: Buffer[] | null = null;
    private currentMs = 0;
    private soundMs = 0;
    private quietMs = 0;

    constructor(opts: SegmenterOptions = {}) {
        this.o = { threshold: 300, frameMs: 30, endSilenceMs: 700, maxMs: 12_000, minSoundMs: 400, preRollMs: 210, ...opts };
        this.frameBytes = Math.round(this.o.frameMs * BYTES_PER_MS);
    }

    /** Feeds PCM; returns the stretches that just ended */
    push(pcm: Buffer): Buffer[] {
        const out: Buffer[] = [];
        let data = this.carry.length ? Buffer.concat([this.carry, pcm]) : pcm;
        let off = 0;
        while (data.length - off >= this.frameBytes) {
            const frame = data.subarray(off, off + this.frameBytes);
            off += this.frameBytes;
            const done = this.frame(frame);
            if (done) out.push(done);
        }
        this.carry = Buffer.from(data.subarray(off));
        data = Buffer.alloc(0);
        return out;
    }

    /** Ends the stretch in progress (the sound stopped, or listening stops) */
    flush(): Buffer | null {
        return this.finish();
    }

    private frame(frame: Buffer): Buffer | null {
        const loud = rms(frame) >= this.o.threshold;
        if (!this.current) {
            if (!loud) {
                this.pre.push(Buffer.from(frame));
                while (this.pre.length * this.o.frameMs > this.o.preRollMs) this.pre.shift();
                return null;
            }
            this.current = [...this.pre];
            this.currentMs = this.pre.length * this.o.frameMs;
            this.pre = [];
            this.soundMs = 0;
            this.quietMs = 0;
        }
        this.current.push(Buffer.from(frame));
        this.currentMs += this.o.frameMs;
        if (loud) {
            this.soundMs += this.o.frameMs;
            this.quietMs = 0;
        } else {
            this.quietMs += this.o.frameMs;
        }
        if (this.quietMs >= this.o.endSilenceMs || this.currentMs >= this.o.maxMs) return this.finish();
        return null;
    }

    private finish(): Buffer | null {
        const cur = this.current;
        const enough = this.soundMs >= this.o.minSoundMs;
        this.current = null;
        this.currentMs = 0;
        this.soundMs = 0;
        this.quietMs = 0;
        if (!cur || !enough) return null;
        return Buffer.concat(cur);
    }
}

/** Root mean square of 16-bit little-endian samples */
export function rms(pcm: Buffer): number {
    const n = Math.floor(pcm.length / 2);
    if (!n) return 0;
    let sum = 0;
    for (let i = 0; i < n; i++) {
        const v = pcm.readInt16LE(i * 2);
        sum += v * v;
    }
    return Math.sqrt(sum / n);
}

/** What the recogniser made of a stretch */
export interface Recognised {
    text: string;
    lang: string | null;
    event: string | null;
}

/** Keeps a recognised stretch only when it is real speech in a language the recogniser knows */
export function keepHeard(r: Recognised): string | null {
    const text = r.text.replace(/\s+/g, " ").trim();
    if (r.lang && !LANGS.has(r.lang)) return null;
    const letters = text.replace(/[\s\p{P}\p{S}]/gu, "");
    if (Array.from(letters).length < 2) return null;
    return text;
}

// ---------- the helper (a child process on the Mac; a fake one in tests) ----------

export type TapEvent =
    | { event: "permission"; state: "granted" | "denied" | "unknown" }
    | { event: "tapping"; pids: number[]; bundles: string[] }
    | { event: "waiting" }
    | { event: "error"; message: string };

export interface TapProcess {
    stop: () => void;
}

export interface TapHandlers {
    audio: (pcm: Buffer) => void;
    event: (e: TapEvent) => void;
    exit: (code: number | null) => void;
}

export type BuildResult = { ok: true } | { ok: false; reason: "no_tools" | "failed" | "unsupported"; detail?: string };

export interface HearHelper {
    /** Builds the helper the first time (Xcode's command line tools); later calls are instant */
    ensure: () => Promise<BuildResult>;
    /** Starts recording the apps whose bundle ids start with one of `bundles` */
    tap: (bundles: string[], on: TapHandlers) => TapProcess;
}

// ---------- the controller ----------

export type HearState =
    | "off"
    /** building the helper the first time */
    | "building"
    /** none of the apps is playing anything */
    | "waiting"
    | "listening"
    /** paused: a meeting, a private window or a site she doesn't look at */
    | "held"
    | "no_tools"
    | "build_failed"
    | "no_permission"
    /** her voice service (whose recogniser turns the sound into text) is off */
    | "no_recogniser"
    | "broken"
    | "unsupported";

export interface HearView {
    state: HearState;
    note: string | null;
    /** The apps being listened to now (names) */
    apps: string[];
    /** The last thing heard, for the panel */
    last: string | null;
}

export interface HearingDeps {
    helper: HearHelper;
    /** Sends a stretch to the recogniser; "not_ready" when her voice service isn't running */
    recognise: (pcm: Buffer) => Promise<Recognised | "not_ready">;
    /** Whether what is heard right now may be kept (meetings, private windows, sites she doesn't look at) */
    gate: () => { ok: true } | { ok: false; why: string };
    /** Bundle ids to listen to, with their names */
    targets: () => { bundle: string; name: string }[];
    changed: () => void;
    log?: (m: string) => void;
    now?: () => number;
}

const RESTART_MS = [2_000, 10_000, 30_000];
/**
 * When listening has to stop for privacy (a private window, a meeting, an app left out), the lines of the last
 * this-long are dropped too: the browser's windows are read every few seconds and a line can be up to 12 s long.
 */
export const PRIVACY_CUT_MS = 15_000;

export class Hearing {
    private active = false;
    private building = false;
    private built: BuildResult | null = null;
    private proc: TapProcess | null = null;
    private procKey = "";
    private tapState: "starting" | "waiting" | "tapping" = "starting";
    private tapBundles: string[] = [];
    private permission: "granted" | "denied" | "unknown" = "unknown";
    private segmenter = new Segmenter();
    private queue: Buffer[] = [];
    private recognising = false;
    private recogniserMissing = false;
    private held: string | null = null;
    /** Bumped when recent lines are dropped, so a line being recognised at that moment is dropped too */
    private generation = 0;
    private heard: { at: number; text: string }[] = [];
    /** Who else wants each line (陪你看 keeps the whole video's words), and to know when recent lines are dropped */
    private lineListeners = new Set<(text: string) => void>();
    private cutListeners = new Set<(sinceMs: number) => void>();
    private crashes: number[] = [];
    private restartTimer: ReturnType<typeof setTimeout> | null = null;
    private broken: string | null = null;
    private lastAudioAt = -Infinity;

    constructor(private readonly deps: HearingDeps) {}

    private now(): number {
        return this.deps.now?.() ?? Date.now();
    }

    /** Turns listening on or off (the layer's switch, a pause); also called every few seconds to follow the targets */
    async update(on: boolean): Promise<void> {
        if (!on) {
            if (this.active || this.proc) {
                this.active = false;
                this.stopProc();
                this.forget();
                this.broken = null;
                this.crashes = [];
                this.deps.changed();
            }
            return;
        }
        this.active = true;
        if (!this.built?.ok) {
            if (this.building) return;
            if (this.built && !this.built.ok) return; // stays failed until switched off and on
            this.building = true;
            this.deps.changed();
            try {
                this.built = await this.deps.helper.ensure();
            } catch (err) {
                this.built = { ok: false, reason: "failed", detail: (err as Error).message };
            } finally {
                this.building = false;
            }
            if (!this.built.ok) this.deps.log?.(`[眼睛] 录音小工具没准备好：${this.built.reason} ${this.built.detail ?? ""}`);
            this.deps.changed();
            if (!this.built.ok || !this.active) return;
        }
        if (this.broken) return;
        this.checkGate();
        const targets = this.deps.targets();
        const key = targets.map((t) => t.bundle).sort().join(" ");
        const now = new Set(key.split(" ").filter(Boolean));
        if (this.procKey.split(" ").some((b) => b && !now.has(b))) this.cutRecent();
        if (!targets.length) {
            if (this.proc) {
                this.stopProc();
                this.deps.changed();
            }
            this.procKey = "";
            return;
        }
        if (this.proc && key === this.procKey) return;
        if (this.restartTimer) return;
        this.stopProc();
        this.startProc(targets.map((t) => t.bundle), key);
    }

    private startProc(bundles: string[], key: string): void {
        this.procKey = key;
        this.tapState = "starting";
        this.tapBundles = [];
        let proc: TapProcess | null = null;
        proc = this.deps.helper.tap(bundles, {
            audio: (pcm) => {
                if (this.proc !== proc) return;
                this.lastAudioAt = this.now();
                this.onAudio(pcm);
            },
            event: (e) => {
                if (this.proc !== proc) return;
                this.onEvent(e);
            },
            exit: (code) => {
                if (this.proc !== proc) return;
                this.proc = null;
                this.onExit(code);
            }
        });
        this.proc = proc;
        this.deps.changed();
    }

    private stopProc(): void {
        const p = this.proc;
        this.proc = null;
        this.procKey = "";
        if (this.restartTimer) clearTimeout(this.restartTimer);
        this.restartTimer = null;
        try {
            p?.stop();
        } catch {
            // already gone
        }
        const rest = this.segmenter.flush();
        if (rest) this.enqueue(rest);
        this.segmenter = new Segmenter();
    }

    private onEvent(e: TapEvent): void {
        switch (e.event) {
            case "permission":
                this.permission = e.state;
                break;
            case "tapping":
                this.tapState = "tapping";
                this.tapBundles = e.bundles;
                break;
            case "waiting":
                this.tapState = "waiting";
                this.tapBundles = [];
                break;
            case "error":
                this.deps.log?.(`[眼睛] 录音小工具：${e.message}`);
                break;
        }
        this.deps.changed();
    }

    private onExit(code: number | null): void {
        if (!this.active) return;
        const now = this.now();
        this.crashes = this.crashes.filter((t) => now - t < 5 * 60_000);
        this.crashes.push(now);
        this.deps.log?.(`[眼睛] 录音小工具退出了（${code}）`);
        if (this.crashes.length > RESTART_MS.length) {
            this.broken = "录音小工具反复退出，先停下了（关掉这一层再打开会重试）";
            this.deps.changed();
            return;
        }
        const wait = RESTART_MS[this.crashes.length - 1]!;
        this.restartTimer = setTimeout(() => {
            this.restartTimer = null;
            void this.update(this.active);
        }, wait);
        this.deps.changed();
    }

    private onAudio(pcm: Buffer): void {
        if (!this.checkGate()) return;
        for (const seg of this.segmenter.push(pcm)) this.enqueue(seg);
    }

    /** Whether what is heard now may be kept; when the gate shuts, the last few seconds go too */
    private checkGate(): boolean {
        const gate = this.deps.gate();
        if (!gate.ok) {
            if (this.held !== gate.why) {
                if (!this.held) this.cutRecent();
                this.held = gate.why;
                this.deps.changed();
            }
            return false;
        }
        if (this.held) {
            this.held = null;
            this.deps.changed();
        }
        return true;
    }

    /** Drops the lines of the last PRIVACY_CUT_MS and anything not yet recognised */
    private cutRecent(): void {
        const now = this.now();
        const before = this.heard.length;
        this.heard = this.heard.filter((h) => now - h.at > PRIVACY_CUT_MS);
        this.queue = [];
        this.segmenter = new Segmenter();
        this.generation++;
        for (const l of this.cutListeners) l(now - PRIVACY_CUT_MS);
        if (this.heard.length !== before) this.deps.changed();
    }

    /** Calls back with each line kept from now on; returns the unsubscribe */
    onLine(listener: (text: string) => void): () => void {
        this.lineListeners.add(listener);
        return () => this.lineListeners.delete(listener);
    }

    /** Calls back when the lines heard since a time (ms) must be dropped (privacy); returns the unsubscribe */
    onCut(listener: (sinceMs: number) => void): () => void {
        this.cutListeners.add(listener);
        return () => this.cutListeners.delete(listener);
    }

    private enqueue(seg: Buffer): void {
        this.queue.push(seg);
        if (this.queue.length > MAX_QUEUE) this.queue.splice(0, this.queue.length - MAX_QUEUE);
        void this.drain();
    }

    private async drain(): Promise<void> {
        if (this.recognising) return;
        this.recognising = true;
        try {
            while (this.queue.length && this.active) {
                const seg = this.queue.shift()!;
                const generation = this.generation;
                let r: Recognised | "not_ready";
                try {
                    r = await this.deps.recognise(seg);
                } catch (err) {
                    this.deps.log?.(`[眼睛] 转文字出错：${(err as Error).message}`);
                    continue;
                }
                const missing = r === "not_ready";
                if (missing !== this.recogniserMissing) {
                    this.recogniserMissing = missing;
                    this.deps.changed();
                }
                if (r === "not_ready") {
                    this.queue = [];
                    break;
                }
                const text = keepHeard(r);
                if (text && this.active && generation === this.generation && this.deps.gate().ok) this.addHeard(text);
            }
        } finally {
            this.recognising = false;
        }
    }

    /** A recognised line (tests put lines here directly) */
    addHeard(text: string): void {
        const now = this.now();
        this.heard.push({ at: now, text });
        this.prune(now);
        for (const l of this.lineListeners) l(text);
        this.deps.changed();
    }

    private prune(now: number): void {
        this.heard = this.heard.filter((h) => now - h.at <= HEARD_MS).slice(-MAX_HEARD);
    }

    /** Drop what was heard (paused, turned off) */
    forget(): void {
        this.heard = [];
        this.queue = [];
        this.held = null;
        this.segmenter = new Segmenter();
    }

    /** The text of the last two minutes, oldest first, cut to about `maxChars` from the end */
    recent(maxChars = 360): string | null {
        this.prune(this.now());
        if (!this.heard.length) return null;
        let text = this.heard.map((h) => h.text).join(" ");
        const chars = Array.from(text);
        if (chars.length > maxChars) text = "…" + chars.slice(chars.length - maxChars).join("");
        return text;
    }

    /** The apps being listened to now, by name */
    apps(): string[] {
        const targets = this.deps.targets();
        if (this.tapState !== "tapping") return [];
        const names = new Set<string>();
        for (const b of this.tapBundles) {
            const t = targets.find((x) => b === x.bundle || b.startsWith(x.bundle + "."));
            if (t) names.add(t.name);
        }
        return [...names];
    }

    view(): HearView {
        const last = this.heard.length ? this.heard[this.heard.length - 1]!.text : null;
        const v = (state: HearState, note: string | null): HearView => ({ state, note, apps: this.apps(), last });
        if (!this.active) return v("off", null);
        if (this.building) return v("building", "第一次打开：正在你的 Mac 上编译录音小工具，大约要半分钟");
        if (this.built && !this.built.ok) {
            if (this.built.reason === "no_tools") return v("no_tools", "要先装苹果的「命令行工具」才能编译录音小工具：在终端里运行 xcode-select --install，装好后把这一层关掉再打开");
            if (this.built.reason === "unsupported") return v("unsupported", "要 macOS 14.2 或更新的系统");
            return v("build_failed", `录音小工具编译失败${this.built.detail ? `：${this.built.detail.slice(0, 160)}` : ""}`);
        }
        if (this.broken) return v("broken", this.broken);
        if (this.permission === "denied") return v("no_permission", "没有「系统录音」权限：在「系统设置 → 隐私与安全性 → 屏幕与系统录音」里，给启动她的 App 打开「仅系统录音」");
        if (this.recogniserMissing) return v("no_recogniser", "要先打开她的声音（菜单「声音」）：转文字用的是她语音服务里的识别模型");
        // the gate shows at once, even before any sound comes through
        const gate = this.deps.gate();
        if (!gate.ok) return v("held", gate.why);
        if (!this.deps.targets().length) return v("waiting", "没有可以听的 App：浏览器要同时开着「浏览器当前标签」这一层，CapCut 要开着");
        if (this.restartTimer) return v("waiting", "录音小工具刚退出，马上重试");
        if (this.tapState === "tapping") return v("listening", this.permission === "unknown" ? "第一次会弹「系统录音」权限，点允许" : null);
        return v("waiting", "这几个 App 现在没有声音");
    }

    dispose(): void {
        this.active = false;
        this.stopProc();
        this.forget();
    }
}
