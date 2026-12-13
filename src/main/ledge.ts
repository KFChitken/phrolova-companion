// Sitting on the top edge of another app's window, the main process's side: when she sits down, sits some other way
// and gets up (the rules: shared/ledge.ts LedgeMind), the room her window needs under her feet meanwhile, getting
// her on her feet for a walk or a motion that needs them, and the 「在窗口上」 menu. Her page works out the poses and
// plays the way down and up (renderer/src/ledge.ts).
import { type BrowserWindow, ipcMain, type MenuItemConstructorOptions } from "electron";

import type { AppConfig } from "../shared/config";
import {
    CATCH_SEC,
    isLedgePose,
    LEDGE_POSE_LABELS,
    LEDGE_POSES,
    type LedgeCommand,
    type LedgeEnv,
    ledgeFit,
    type LedgeInfo,
    LedgeMind,
    type LedgePose,
    type LedgeReport,
    type LedgeRoom,
    type LedgeSpan,
    type LedgeState,
    ON_WINDOW,
    ON_WINDOW_LABELS,
    seatFromBelow,
    SHIFT_NEAR_PX,
    SIT_SEC
} from "../shared/ledge";

export interface LedgeHost {
    getConfig: () => AppConfig;
    saveConfig: () => void;
    getPet: () => BrowserWindow | null;
    /** Shown and on her own: not hidden, carried, falling or walking */
    free: () => boolean;
    /** Walking up to you (main/approach.ts), which she does from where she sits; and stopping that at once */
    visiting: () => boolean;
    endVisit: (why: string) => void;
    /** The window she stands on (screen px) and the bottom of her screen's work area; null: she is not on one */
    perch: () => { id: number; x: number; y: number; width: number; height: number; ground: number } | null;
    /** Her middle on the screen (px) */
    middle: () => number;
    /** Scene units per screen pixel, as her page last told */
    worldPerPx: () => number;
    /** Her window has been measured for the model she wears (room can be added under her feet) */
    measured: () => boolean;
    /** Size her window again: the room under her feet came or went */
    refit: () => void;
    /** Slide her along the edge by this many px over this long (ms) */
    slide: (dx: number, ms: number) => void;
    /** One of her motions by its id, as the menu would start it */
    play: (clipId: string) => void;
    /** Down off the window, in front of it, to the bottom of the screen; true once she stands there */
    toGround: () => Promise<boolean>;
    /** Other apps' windows are looked at more often while she sits (the window under her may move) */
    rewatch: () => void;
    /** She is not where she was put (her page would not take her back onto the edge): let her fall from where her feet are */
    settle: () => void;
}

export interface LedgeFeature {
    /** Room her window needs below her feet right now (scene units; 0: none) */
    hang: () => number;
    /** …and to each side of her middle (scene units; 0: no more than standing) */
    wide: () => number;
    /** The edge she needs to each side of her middle while she sits (px; 0: standing) */
    needs: () => number;
    /** Sitting down, seated or getting up */
    readonly active: boolean;
    /** Between standing and sitting: nothing else starts on her just now */
    readonly busy: boolean;
    /** On her feet, for a walk or a motion that needs them; true once she stands (at once when she already does) */
    standUp: (why: string) => Promise<boolean>;
    /**
     * Let go while her legs still hang from sitting (picked up from an edge, not lifted clear of it), her seat comes
     * down on this window's top (screen px; `middle`: her middle, `ground`: the bottom of her screen): would she sit
     * on it at once?
     */
    catchable: (w: { x: number; y: number; width: number; height: number }, middle: number, ground: number) => boolean;
    /** …and she has: her seat is on the edge of the window she is on now */
    caught: () => void;
    /** Another model, or her page starts again: nothing is left of where she was */
    reset: () => void;
    menuItems: () => MenuItemConstructorOptions[];
    dispose: () => void;
    test: {
        state: () => { state: LedgeState; pose: LedgePose | null; room: boolean; info: LedgeInfo; auto: boolean; why: string; hang: number; needs: number };
        /** She sits down on her own (off in automated tests until one asks, so the other checks find her standing) */
        setAuto: (on: boolean) => void;
        /** Sit down now, this way, as if she had decided to; false: she cannot here */
        sit: (pose?: LedgePose) => boolean;
        /** Sit this other way */
        pose: (pose: LedgePose) => void;
        stand: () => Promise<boolean>;
        /** As her page would ask, sitting, for a motion that needs her feet ("stand") or the bottom of the screen ("ground") */
        need: (kind: "stand" | "ground", clipId: string) => void;
        tick: () => void;
    };
}

/** How often she looks at what she stands on (ms) */
const TICK_MS = 250;
/** Got up for a motion she was asked for: she does not sit down again before it has had this long to start (ms) */
const NEED_HOLD_MS = 4000;
/** After landing at the bottom of the screen, a moment to straighten up before the dance starts (ms) */
const LANDED_MS = 700;

const STAND_WHY: Record<Extract<LedgeCommand, { do: "stand" }>["why"], string> = {
    setting: "改成了「站着」",
    nowhere: "脚下不是窗口了",
    narrow: "窗口变窄，坐不下了",
    low: "窗口离屏幕底太近，放不下腿了"
};

const isInfo = (v: unknown): v is LedgeInfo => {
    const i = v as Partial<LedgeInfo> | null;
    return !!i && typeof i === "object" && typeof i.ok === "boolean" && [i.hang, i.legs, i.half, i.wide].every((n) => typeof n === "number" && Number.isFinite(n) && n >= 0);
};

export function setupLedge(host: LedgeHost): LedgeFeature {
    const log = (m: string): void => console.log(`[坐窗沿] ${m}`);
    const send = (channel: string, ...args: unknown[]): void => {
        const pet = host.getPet();
        if (pet && !pet.isDestroyed()) pet.webContents.send(channel, ...args);
    };

    const mind = new LedgeMind();
    let info: LedgeInfo = { ok: false, hang: 0, legs: 0, half: 0, wide: 0 };
    /** Her window has room under her feet: from when she is asked to sit until she is on her feet again */
    let room = false;
    let nextId = 1;
    /** She sits down a little further along the edge: slid there as she goes down */
    let pendingShift = 0;
    let lastSpan = "";
    let whyLogged = "";
    /** The request that put her back on an edge she was let go over (see caught); refused, she falls from there */
    let caughtId = 0;
    let waiters: ((ok: boolean) => void)[] = [];
    /**
     * Automated tests (PHROLOVA_DEBUG): she does not sit down on her own, so the many checks that stand her on a
     * window (dropping, walking along it, walking up to you from it) find her standing as they expect; the checks
     * of sitting turn it on with test.setAuto
     */
    let auto = !process.env["PHROLOVA_DEBUG"];

    const roomOff = (): void => {
        if (!room) return;
        room = false;
        host.refit();
    };
    const release = (): void => {
        for (const w of waiters.splice(0)) w(true);
    };

    /** The window under her, as the rules need it */
    const under = (): { id: number; height: number; room: LedgeRoom } | null => {
        const p = host.perch();
        const k = host.worldPerPx();
        if (!p || !(k > 0)) return null;
        return { id: p.id, height: p.height, room: { left: p.x, right: p.x + p.width, top: p.y, mid: host.middle(), half: info.half / k, legs: info.legs / k, ground: p.ground } };
    };
    const envWith = (on: { id: number; room: LedgeRoom } | null): LedgeEnv => ({
        mode: host.getConfig().onWindow,
        able: info.ok && host.measured(),
        free: host.free(),
        visiting: host.visiting(),
        on
    });
    /** …and as her page needs it: its top edge's ends from her middle (once she has moved `shift` along it), how tall it is */
    const spanOf = (on: { height: number; room: LedgeRoom }, shift: number): LedgeSpan => ({
        left: Math.round(on.room.left - on.room.mid - shift),
        right: Math.round(on.room.right - on.room.mid - shift),
        height: Math.round(on.height)
    });

    const run = (cmd: LedgeCommand | null): void => {
        if (!cmd) return;
        if (cmd.do === "sit") {
            const on = under();
            if (!on) return mind.report({ phase: "off", pose: null, id: 0, refused: "脚下不是窗口了" }, Date.now());
            // room for her legs first (her page waits for it), then she sits down
            room = true;
            host.refit();
            pendingShift = Math.abs(cmd.shift) >= SHIFT_NEAR_PX ? cmd.shift : 0;
            const span = spanOf(on, pendingShift);
            lastSpan = JSON.stringify(span);
            send("ledge:sit", { id: nextId++, pose: cmd.pose, span });
            log(`坐下：${LEDGE_POSE_LABELS[cmd.pose]}${pendingShift ? `（坐下时往${pendingShift > 0 ? "右" : "左"}挪 ${Math.abs(Math.round(pendingShift))} px，离窗口边远一点）` : ""}`);
        } else if (cmd.do === "pose") {
            send("ledge:pose", { pose: cmd.pose });
            log(`换个坐法：${LEDGE_POSE_LABELS[cmd.pose]}`);
        } else if (cmd.do === "stand") {
            if (host.visiting()) host.endVisit("要站起来");
            send("ledge:stand", { id: nextId++ });
            log(`站起来（${STAND_WHY[cmd.why]}）`);
        } else {
            log("她的页面没回应，重新来");
            send("ledge:reset");
            pendingShift = 0;
            roomOff();
            release();
            host.rewatch();
        }
    };

    const tick = (): void => {
        const pet = host.getPet();
        if (!pet || pet.isDestroyed()) return;
        if (mind.state === "off" && !auto) return;
        const on = under();
        run(mind.tick(Date.now(), envWith(on)));
        // why she stands on a window she might sit on, said once
        if (mind.why !== whyLogged) {
            whyLogged = mind.why;
            if (mind.why) log(mind.why === "narrow" ? "这个窗口顶太窄，她照旧站着" : "这个窗口离屏幕底太近，放不下腿，她照旧站着");
        }
        // the window under her as her page has it (what of her is behind it is not drawn): it moved, or she moved along it
        if (mind.down && on && !pendingShift) {
            const span = spanOf(on, 0);
            const key = JSON.stringify(span);
            if (key !== lastSpan) {
                lastSpan = key;
                send("ledge:span", span);
            }
        }
    };
    const timer = setInterval(tick, TICK_MS);

    const onInfo = (_e: unknown, raw: unknown): void => {
        // her page started (again): whatever she was doing before is gone with the old page
        info = isInfo(raw) ? { ok: raw.ok, hang: raw.hang, legs: raw.legs, half: raw.half, wide: raw.wide } : { ok: false, hang: 0, legs: 0, half: 0, wide: 0 };
        mind.forget();
        pendingShift = 0;
        lastSpan = "";
        roomOff();
        release();
        log(info.ok ? `这个模型能坐（腿垂到线下 ${info.legs.toFixed(1)}，身子两边各要 ${info.half.toFixed(1)}）` : "这个模型坐不了，在窗口上照旧站着");
    };
    const onReport = (_e: unknown, raw: unknown): void => {
        const r = raw as Partial<LedgeReport> | null;
        if (!r || typeof r !== "object" || (r.phase !== "off" && r.phase !== "sitting" && r.phase !== "seated" && r.phase !== "rising")) return;
        const before = mind.state;
        const report: LedgeReport = { phase: r.phase, pose: isLedgePose(r.pose) ? r.pose : null, id: typeof r.id === "number" ? r.id : 0, ...(typeof r.refused === "string" && r.refused ? { refused: r.refused } : {}) };
        mind.report(report, Date.now());
        if (report.phase === "sitting" && before !== "sitting" && mind.state === "sitting") {
            if (pendingShift) host.slide(pendingShift, (report.id === caughtId ? CATCH_SEC : SIT_SEC) * 1000);
            pendingShift = 0;
            host.rewatch();
        } else if (report.phase === "off") {
            pendingShift = 0;
            if (report.refused) log(`现在坐不了：${report.refused}`);
            else if (before !== "off") log("站好了");
            roomOff();
            release();
            host.rewatch();
            // put back on the edge by her seat, and her page would not have it: her feet are in the air in front of the window
            if (report.refused && caughtId && report.id === caughtId) host.settle();
        }
        if (report.phase !== "sitting") caughtId = 0;
    };

    const standUp = (why: string): Promise<boolean> => {
        const pet = host.getPet();
        if (!pet || pet.isDestroyed()) return Promise.resolve(false);
        if (mind.state === "off") return Promise.resolve(true);
        if (mind.state !== "rising") {
            if (host.visiting()) host.endVisit("要站起来");
            mind.standing(Date.now());
            send("ledge:stand", { id: nextId++ });
            log(`站起来（${why}）`);
        }
        return new Promise<boolean>((resolve) => waiters.push(resolve));
    };

    const catchable: LedgeFeature["catchable"] = (w, middle, ground) => {
        const k = host.worldPerPx();
        if (!auto || !info.ok || !host.measured() || !(k > 0) || mind.state !== "off" || host.getConfig().onWindow === "stand" || host.visiting()) return false;
        return ledgeFit({ left: w.x, right: w.x + w.width, top: w.y, mid: middle, half: info.half / k, legs: info.legs / k, ground }).ok;
    };
    const caught = (): void => {
        const on = under();
        const fit = on ? ledgeFit(on.room) : null;
        if (!on || !fit?.ok || mind.state !== "off") return host.settle();
        // her window still has the room under her feet (it was never taken back while she was carried)
        room = true;
        host.refit();
        // her clothes hang loose and their seat has to come up under them: the way of sitting that takes that well
        const cmd = mind.ask(Date.now(), fit.shift, seatFromBelow(mind.pose ?? LEDGE_POSES[0]));
        if (cmd.do !== "sit") return;
        pendingShift = Math.abs(cmd.shift) >= SHIFT_NEAR_PX ? cmd.shift : 0;
        const span = spanOf(on, pendingShift);
        lastSpan = JSON.stringify(span);
        caughtId = nextId++;
        send("ledge:sit", { id: caughtId, pose: cmd.pose, span, caught: true });
        log(`松手时腿还搭在窗口前面：直接坐回窗沿（${LEDGE_POSE_LABELS[cmd.pose]}）`);
        host.rewatch();
    };

    /** Sitting, she was asked for a motion that needs her on her feet, or at the bottom of the screen (a dance) */
    const need = (kind: "stand" | "ground", clipId: string): void => {
        mind.hold(Date.now(), NEED_HOLD_MS);
        void standUp(kind === "ground" ? "要到屏幕底去跳" : "要做的动作得站着").then(async (stood) => {
            if (!stood) return;
            if (kind === "ground") {
                if (!(await host.toGround())) return log("没能跳到屏幕底，这段先不跳");
                await new Promise((resolve) => setTimeout(resolve, LANDED_MS));
            }
            mind.hold(Date.now(), NEED_HOLD_MS);
            host.play(clipId);
        });
    };
    const onNeed = (_e: unknown, kind: unknown, clipId: unknown): void => {
        if ((kind === "stand" || kind === "ground") && typeof clipId === "string" && clipId) need(kind, clipId);
    };

    ipcMain.on("ledge:info", onInfo);
    ipcMain.on("ledge:report", onReport);
    ipcMain.on("ledge:need", onNeed);

    const menuItems = (): MenuItemConstructorOptions[] => [
        {
            label: "在窗口上",
            submenu: ON_WINDOW.map((m) => ({
                label: ON_WINDOW_LABELS[m],
                type: "radio" as const,
                checked: host.getConfig().onWindow === m,
                click: () => {
                    const config = host.getConfig();
                    if (config.onWindow === m) return;
                    config.onWindow = m;
                    host.saveConfig();
                    log(`在窗口上：${ON_WINDOW_LABELS[m]}`);
                    tick();
                }
            }))
        }
    ];

    return {
        hang: () => (room && info.ok ? info.hang : 0),
        wide: () => (room && info.ok ? info.wide : 0),
        needs: () => {
            const k = host.worldPerPx();
            return mind.down && k > 0 ? info.half / k : 0;
        },
        get active(): boolean {
            return mind.state !== "off";
        },
        get busy(): boolean {
            return mind.busy;
        },
        standUp,
        catchable,
        caught,
        reset: () => {
            mind.forget();
            pendingShift = 0;
            lastSpan = "";
            room = false;
            release();
        },
        menuItems,
        dispose: () => {
            clearInterval(timer);
            ipcMain.removeListener("ledge:info", onInfo);
            ipcMain.removeListener("ledge:report", onReport);
            ipcMain.removeListener("ledge:need", onNeed);
            release();
        },
        test: {
            state: () => {
                const k = host.worldPerPx();
                return { state: mind.state, pose: mind.pose, room, info, auto, why: mind.why, hang: room && info.ok ? info.hang : 0, needs: mind.down && k > 0 ? info.half / k : 0 };
            },
            setAuto: (on) => {
                auto = on;
            },
            sit: (pose) => {
                const on = under();
                if (mind.state !== "off" || !info.ok || !host.measured() || !on) return false;
                const fit = ledgeFit(on.room);
                if (!fit.ok) return false;
                run(mind.ask(Date.now(), fit.shift, pose));
                return true;
            },
            pose: (pose) => {
                mind.pose = pose;
                run({ do: "pose", pose });
            },
            stand: () => standUp("test"),
            need,
            tick
        }
    };
}
