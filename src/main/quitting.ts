// Quitting for real. Once 「退出」 is chosen nothing may open a window again, and the app must never be left half quit.
//
// Electron quits by closing every window and waiting until none is left. A window that opens meanwhile is never
// closed, so the quit waits for it forever, and from then on Electron ignores app.quit(), app.exit() and
// process.exit() alike ("already quitting"). That is what kept her on the desktop on 2026-12-10: 「常开耳朵」's hidden
// window was closed by the quit and opened itself again at once, then the pet came back for the next thing that
// called her, and only Activity Monitor could end her. So: the things that reopen windows stand down when the quit
// begins (index.ts), and this guard ends the process anyway if the windows are still not gone after a while.

/** From the click: the chat may take up to ~21 s to put the last reply away and stop a memory fold (core.shutdown) */
export const QUIT_SAVE_MS = 30_000;
/** From when Electron starts closing the windows: they close in well under a second */
export const QUIT_CLOSE_MS = 5_000;
/** After the windows left over were destroyed, before ending the process without Electron */
export const QUIT_EXIT_MS = 3_000;

export interface QuitWindow {
    /** For the log: its title, or what it shows */
    name: string;
    destroy: () => void;
}

export interface QuitGuardDeps {
    /** The windows still open */
    windows: () => QuitWindow[];
    /** What will-quit would do (the voice service, shortcuts, file watchers): done before ending without Electron */
    release: () => void;
    /** Ends the process now, whatever Electron is still waiting for */
    hardExit: () => void;
    log: (m: string) => void;
    setTimer?: (fn: () => void, ms: number) => unknown;
    clearTimer?: (t: unknown) => void;
}

export class QuitGuard {
    /** 「退出」 was chosen (the app is leaving; nothing may come back) */
    started = false;
    /** Electron is closing the windows now */
    closing = false;
    private finished = false;
    private stuckOnce = false;
    private readonly timers: unknown[] = [];
    private readonly deps: QuitGuardDeps;

    constructor(deps: QuitGuardDeps) {
        this.deps = deps;
    }

    private after(ms: number, fn: () => void): void {
        const set = this.deps.setTimer ?? ((f: () => void, t: number) => setTimeout(f, t));
        this.timers.push(set(fn, ms));
    }

    /** The first 「退出」: true once, so the caller sends her away and closes her ears; also caps the whole quit */
    begin(): boolean {
        if (this.started) return false;
        this.started = true;
        this.deps.log("[退出] 开始退出");
        this.after(QUIT_SAVE_MS, () => this.stuck(`${QUIT_SAVE_MS / 1000} 秒了还没退完`));
        return true;
    }

    /** Nothing holds the quit any more: Electron closes the windows now */
    closingWindows(): void {
        if (this.closing || this.finished) return;
        this.closing = true;
        this.deps.log("[退出] 关窗口");
        this.after(QUIT_CLOSE_MS, () => this.stuck(`关窗口 ${QUIT_CLOSE_MS / 1000} 秒了还有窗口没关`));
    }

    /** will-quit came: Electron finishes by itself */
    done(): void {
        if (this.finished) return;
        this.finished = true;
        const clear = this.deps.clearTimer ?? ((t: unknown) => clearTimeout(t as ReturnType<typeof setTimeout>));
        for (const t of this.timers.splice(0)) clear(t);
        if (this.started) this.deps.log("[退出] 窗口都关了，收尾");
    }

    /** The quit is stuck: destroy what is left (Electron may then finish by itself), and soon after end it anyway */
    private stuck(why: string): void {
        if (this.finished || this.stuckOnce) return;
        this.stuckOnce = true;
        const left = this.safe(() => this.deps.windows(), [] as QuitWindow[]);
        this.deps.log(`[退出] 卡住了（${why}），还开着的窗口：${left.map((w) => w.name).join("、") || "无"}`);
        for (const w of left) this.safe(() => w.destroy(), undefined);
        this.after(QUIT_EXIT_MS, () => {
            if (this.finished) return;
            this.deps.log("[退出] 还是没退出：自己收尾后直接结束");
            this.safe(() => this.deps.release(), undefined);
            this.deps.hardExit();
        });
    }

    private safe<T>(fn: () => T, fallback: T): T {
        try {
            return fn();
        } catch (err) {
            this.deps.log(`[退出] 出错（继续）：${(err as Error).message}`);
            return fallback;
        }
    }
}
