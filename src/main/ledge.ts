// Sitting on the top edge of another app's window, or on top of it, the main process's side: when she sits down,
// sits some other way and gets up (the rules: shared/ledge.ts LedgeMind), the room her window needs under her feet
// meanwhile, getting her on her feet for a walk or a motion that needs them, and the 「在窗口上」 menu. The bottom of the
// screen, where she stands, is sat on the same way (「在屏幕底」): its line is the top edge, the Dock or nothing under
// it. So is her lycoris wand (shared/wand.ts), a window's edge that goes wherever she goes: she always sits on it, the
// four ways her legs hang, and her happy way while she is happy. Her page works out the poses and plays the way down
// and up (renderer/src/ledge.ts); on her wand that is calling it up and hopping on, and sending it away and hopping down.
import { type BrowserWindow, ipcMain, type MenuItemConstructorOptions } from "electron";

import type { AppConfig } from "../shared/config";
import type { Doing } from "../shared/doings";
import {
    CATCH_SEC,
    EDGE_POSES,
    fitFor,
    GROUND_ID,
    isLedgePose,
    LEDGE_HALF,
    LEDGE_POSE_LABELS,
    LEDGE_POSES,
    LEDGE_SPECS,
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
    ON_GROUND,
    ON_GROUND_LABELS,
    ON_WINDOW,
    ON_WINDOW_LABELS,
    placeOf,
    SHIFT_NEAR_PX,
    SIT_SEC,
    TOP_POSES
} from "../shared/ledge";
import { PerchTalk } from "../shared/perchTalk";
import type { PerchZone } from "../shared/presets";
import { type FlowerSide, flowerSide, isHappy, type MoodLike, WAND_ID, WAND_NAME, WAND_POSE_LABELS } from "../shared/wand";

export interface LedgeHost {
    getConfig: () => AppConfig;
    saveConfig: () => void;
    getPet: () => BrowserWindow | null;
    /** Shown and on her own: not hidden, carried, falling or walking */
    free: () => boolean;
    /** Walking up to you (main/approach.ts), which she does from where she sits; and stopping that at once */
    visiting: () => boolean;
    endVisit: (why: string) => void;
    /**
     * The window she stands on (screen px) and the bottom of her screen's work area; at the bottom of the screen, that
     * line as a window's top edge (id GROUND_ID, `height`: what is under it, `ground`: Infinity); null: she is in the
     * air, or left where you put her
     */
    perch: () => { id: number; x: number; y: number; width: number; height: number; ground: number } | null;
    /** Her middle on the screen (px) */
    middle: () => number;
    /** Scene units per screen pixel, as her page last told */
    worldPerPx: () => number;
    /** Her window has been measured for the model she wears (room can be added under her feet) */
    measured: () => boolean;
    /** When you last said something to her (ms; 0: never) */
    lastHeardAt: () => number;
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
    /**
     * One of her pre-made lines about sitting here (main/presets): what she said, or null (she could not, or made a
     * face). `top`: all of her is on top of the window, not on its edge; `on`: another app's window, her own platform,
     * the bottom of the screen, or her wand
     */
    say?: (zone: PerchZone, top: boolean, on: "window" | "own" | "ground" | "wand") => string | null;
    /** When she last started a pre-made line of any kind (epoch ms; 0: not yet) */
    lastLineAt?: () => number;
    /** Into her little book of what she did (shared/doings.ts) */
    noteDoing?: (d: Omit<Doing, "t">) => void;
    /** The app whose window this is, as she may be told it (「她能看到的」 前台 App on, not an app she never looks at); else null */
    appOf?: (windowId: number) => string | null;
    /** Not another app's window but her own platform (main/platform.ts): what she calls it (「小玻璃台」); else null */
    ownName?: (windowId: number) => string | null;
    /** Her mood (on her wand, her happy way of sitting is for when she is happy) */
    mood?: () => MoodLike | null;
    /**
     * Off her wand: on her feet under where it was (her page sent it away and she hopped down), or her page could not
     * get onto it or let go of it. She is in the air there: she falls from where her feet are
     */
    offWand?: () => void;
    /** How far round you turned her on her wand last time (degrees): she sits on it that way again */
    wandTurn?: () => number;
}

export interface LedgeFeature {
    /** Her legs hang under the line she sits on, or are on their way down or up (false: on her feet, or all of her on top) */
    legsDown: () => boolean;
    /** Room her window needs below her feet right now (scene units; 0: none) */
    hang: () => number;
    /** …and to each side of her middle (scene units; 0: no more than standing) */
    wide: () => number;
    /** The edge she needs to each side of her middle while she sits (px; 0: standing) */
    needs: () => number;
    /**
     * The most any way she can sit needs to each side of her middle, and how far her legs hang under the line (px), for
     * her own platform to be big enough for all of them; null: she can't sit, or has not been measured yet
     */
    widest: () => { half: number; legs: number } | null;
    /** Sitting down, seated or getting up */
    readonly active: boolean;
    /** Between standing and sitting: nothing else starts on her just now */
    readonly busy: boolean;
    /**
     * On her feet, for a walk or a motion that needs them; true once she stands (at once when she already does). On her
     * wand, `word`: she sends it away because she has sat long enough (close), or because you had her come down (down),
     * and may say so
     */
    standUp: (why: string, word?: "close" | "down") => Promise<boolean>;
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
    /**
     * Onto her lycoris wand (shared/wand.ts), wherever she is (the host has her on it as what she stands on): her
     * window gets the room over her and to her sides, and her page calls it up and she hops on. Its flowers go to her
     * right, or to her left when the screen (`area`: its left and right edges, px) has no room for them there. false:
     * she can't (her model can't sit on it, or she is not on her feet)
     */
    sitOnWand: (area: { left: number; right: number }) => boolean;
    /** Her model can sit on her wand (her page worked out how), once her window has been measured */
    canWand: () => boolean;
    /** She is on her wand (asked onto it, on it, or getting off it) */
    onWand: () => boolean;
    /** The room her window needs over her standing height and to each side of her middle on her wand (scene units); null: not on it */
    rod: () => { up: number; half: number } | null;
    /** Off her wand at once, nothing left of it (she got lost: back to the corner of the screen) */
    letGo: (why: string) => void;
    /** For the chat, with every message: that she is on a window right now, sitting (and how) or standing */
    contextLines: () => string[];
    menuItems: () => MenuItemConstructorOptions[];
    dispose: () => void;
    test: {
        state: () => { state: LedgeState; pose: LedgePose | null; room: boolean; info: LedgeInfo; auto: boolean; why: string; hang: number; needs: number; again: boolean; wand: FlowerSide | 0 };
        /** She sits down on her own (off in automated tests until one asks, so the other checks find her standing) */
        setAuto: (on: boolean) => void;
        /** Sit down now, this way, as if she had decided to; false: she cannot here */
        sit: (pose?: LedgePose) => boolean;
        /** Sit this other way */
        pose: (pose: LedgePose) => void;
        stand: () => Promise<boolean>;
        /** As if she had sat where she sits this many minutes longer, with nobody noticing her */
        leftAlone: (minutes: number) => void;
        /** As her page would ask, sitting, for a motion that needs her feet ("stand") or the bottom of the screen ("ground") */
        need: (kind: "stand" | "ground", clipId: string) => void;
        tick: () => void;
        /** As her page would tell while she sits: the window was flung, or is being carried somewhere */
        ride: (what: "fling" | "carried") => void;
        /** She speaks about it on her own, as outside the tests, and every time her shares would let her (off: not at all) */
        talk: (on: boolean) => void;
        /** At the bottom of the screen she sits down after standing still this long (ms) instead of minutes; null: as always */
        groundWait: (ms: number | null) => void;
    };
}

/** How often she looks at what she stands on (ms) */
const TICK_MS = 250;
/** Put back on a window's edge by hand, a change of where she sits within this long is still that, not her own idea (ms) */
const PUT_BACK_MS = 10_000;
/** Got up for a motion she was asked for: she does not sit down again before it has had this long to start (ms) */
const NEED_HOLD_MS = 4000;
/** After landing at the bottom of the screen, a moment to straighten up before the dance starts (ms) */
const LANDED_MS = 700;
/** Her wand's flowers want this much of the screen past their end, for the petals around them (px) */
const FLOWER_ROOM_PX = 24;

const STAND_WHY: Record<Extract<LedgeCommand, { do: "stand" }>["why"], string> = {
    setting: "改成了「站着」",
    nowhere: "脚下不是窗口了",
    narrow: "窗口变窄，坐不下了",
    low: "窗口离屏幕底太近，放不下腿了",
    change: "换个地方坐，先站起来"
};

const isInfo = (v: unknown): v is LedgeInfo => {
    const i = v as Partial<LedgeInfo> | null;
    return !!i && typeof i === "object" && typeof i.ok === "boolean" && [i.hang, i.legs, i.half, i.wide].every((n) => typeof n === "number" && Number.isFinite(n) && n >= 0);
};
const isRod = (v: unknown): v is NonNullable<LedgeInfo["rod"]> => {
    const r = v as Partial<NonNullable<LedgeInfo["rod"]>> | null;
    return !!r && typeof r === "object" && [r.line, r.up, r.half, r.reach].every((n) => typeof n === "number" && Number.isFinite(n) && n > 0);
};
const NO_INFO: LedgeInfo = { ok: false, top: false, hang: 0, legs: 0, half: 0, wide: 0 };

export function setupLedge(host: LedgeHost): LedgeFeature {
    const log = (m: string): void => console.log(`[坐窗沿] ${m}`);
    const send = (channel: string, ...args: unknown[]): void => {
        const pet = host.getPet();
        if (pet && !pet.isDestroyed()) pet.webContents.send(channel, ...args);
    };

    const mind = new LedgeMind();
    let info: LedgeInfo = NO_INFO;
    /**
     * Her window has room under her feet: from when she is asked to sit until she is on her feet again, and on while
     * she is on her feet only to sit down again some other way (it does not shrink and grow again in between)
     */
    let room = false;
    /** When you last touched or carried her, as her page tells the walker too (ms; 0: not yet) */
    let touchedAt = 0;
    let nextId = 1;
    /** She sits down a little further along the edge: slid there as she goes down */
    let pendingShift = 0;
    let lastSpan = "";
    let whyLogged = "";
    /** The request that put her back on an edge she was let go over (see caught); refused, she falls from there */
    let caughtId = 0;
    /** On her wand: which side of her its flowers are (0: not on it) */
    let wandSide: FlowerSide | 0 = 0;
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

    /** All of her on top of the window (not on its edge, her legs down its face) */
    const onTop = (pose: LedgePose | null): boolean => pose !== null && placeOf(pose) === "top";
    /** What she is on is her own platform: what she calls it; null: another app's window, the bottom of the screen, or nothing */
    const ownName = (): string | null => {
        if (wandSide) return WAND_NAME;
        const p = host.perch();
        return p && p.id !== GROUND_ID ? (host.ownName?.(p.id) ?? null) : null;
    };
    /** She is at the bottom of the screen (on her feet there, or sitting) */
    const atGround = (): boolean => !wandSide && host.perch()?.id === GROUND_ID;
    const whereNow = (): "window" | "own" | "ground" | "wand" => (wandSide ? "wand" : atGround() ? "ground" : ownName() !== null ? "own" : "window");

    // ---------- a word about it, now and then ----------

    let talk = new PerchTalk();
    /**
     * Automated tests (PHROLOVA_DEBUG): she says nothing about it on her own (a line in the middle of some other
     * check), until a test asks with test.talk; then every share comes up
     */
    let chatty = !process.env["PHROLOVA_DEBUG"];
    let later: ReturnType<typeof setTimeout> | null = null;
    /**
     * She got up only to sit down again some other way (between two ways of sitting on top, between the edge and the
     * top): seated again, it is the same sitting on this window, not a new one for her little book or for a word
     */
    let resat = false;
    /**
     * Such a change that is not her own idea of the moment: the setting was just picked in the menu, or she was just
     * put back on the edge (when) and climbs back up. She has no word about having sat long enough then
     */
    let picked = false;
    let putBackAt = 0;
    /** The way of sitting her page was last told (her happy way on her wand, and back from it, are not a change of mind) */
    let toldPose: LedgePose | null = null;
    /** Something happened while she sits here: most of the time nothing, sometimes one of her lines (shared/perchTalk.ts) */
    const speak = (zone: PerchZone, again = false): void => {
        if (!host.say || !chatty) return;
        const now = Date.now();
        const last = host.lastLineAt?.() ?? 0;
        const answer = talk.ask(zone, now, last > 0 ? now - last : Infinity, again);
        if (answer.say) {
            if (host.say(zone, onTop(mind.pose), whereNow()) !== null) talk.said(zone, now);
        } else if (answer.retryIn !== undefined) {
            // she is still saying something (put down again while she complains of being picked up): once that is said
            if (later) clearTimeout(later);
            later = setTimeout(() => {
                later = null;
                if (mind.state === "seated") speak(zone, true);
            }, answer.retryIn);
        }
    };

    /** The window's top a way of sitting needs to each side of her middle (px; `k`: scene units per px) */
    const halfPx = (pose: LedgePose | null, k: number): number => (info.half * ((pose ? LEDGE_SPECS[pose].half : undefined) ?? LEDGE_HALF)) / LEDGE_HALF / k;
    /** The window under her (or the bottom of the screen: `ground`), as the rules need it */
    const under = (): { id: number; height: number; room: LedgeRoom; ground: boolean; wand: boolean } | null => {
        const p = host.perch();
        const k = host.worldPerPx();
        if (!p || !(k > 0)) return null;
        const halves: Partial<Record<LedgePose, number>> = {};
        for (const pose of LEDGE_POSES) if (LEDGE_SPECS[pose].half !== undefined) halves[pose] = halfPx(pose, k);
        const mid = host.middle();
        // (her wand is as long as she needs, wherever she is, and nothing is under it: she always fits on it)
        const wand = p.id === WAND_ID;
        const room: LedgeRoom = wand
            ? { left: mid - 1e6, right: mid + 1e6, top: p.y, mid, half: info.half / k, legs: info.legs / k, ground: Infinity, halves }
            : { left: p.x, right: p.x + p.width, top: p.y, mid, half: info.half / k, legs: info.legs / k, ground: p.ground, halves };
        return { id: p.id, height: p.height, room, ground: p.id === GROUND_ID, wand };
    };
    const envWith = (on: { id: number; room: LedgeRoom; ground: boolean; wand: boolean } | null): LedgeEnv => ({
        // (the bottom of the screen has a setting of its own: 「在屏幕底」; on her wand she always sits, on its edge)
        mode: on?.wand ? "edge" : on?.ground ? host.getConfig().onGround : host.getConfig().onWindow,
        able: info.ok && host.measured(),
        free: host.free(),
        visiting: host.visiting(),
        on,
        top: on?.wand ? false : info.top,
        attendedAt: Math.max(touchedAt, host.lastHeardAt()),
        ...(on?.wand ? { charm: isHappy(host.mood?.() ?? null) } : {})
    });
    /**
     * …and as her page needs it: its top edge's ends from her middle (once she has moved `shift` along it), how tall it
     * is, and whether it is the bottom of the screen (nothing of the screen under it for the input bar)
     */
    const spanOf = (on: { height: number; room: LedgeRoom; ground: boolean; wand: boolean }, shift: number): LedgeSpan => ({
        left: Math.round(on.room.left - on.room.mid - shift),
        right: Math.round(on.room.right - on.room.mid - shift),
        height: Math.max(1, Math.round(on.height)),
        ...(on.ground ? { ground: true } : {}),
        ...(on.wand && wandSide ? { wand: wandSide } : {})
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
            toldPose = cmd.pose;
            send("ledge:sit", { id: nextId++, pose: cmd.pose, span });
            log(`坐下：${LEDGE_POSE_LABELS[cmd.pose]}${pendingShift ? `（坐下时往${pendingShift > 0 ? "右" : "左"}挪 ${Math.abs(Math.round(pendingShift))} px，离窗口边远一点）` : ""}`);
        } else if (cmd.do === "pose") {
            const from = toldPose;
            toldPose = cmd.pose;
            send("ledge:pose", { pose: cmd.pose });
            log(`换个坐法：${LEDGE_POSE_LABELS[cmd.pose]}`);
            // on her wand: happy, she sits her happy way (a word about that, now and then); when that passes she goes
            // back to one of the four without one
            if (cmd.pose === "charm") speak("charm");
            else if (from !== "charm") speak("shift");
        } else if (cmd.do === "stand") {
            if (host.visiting()) host.endVisit("要站起来");
            send("ledge:stand", { id: nextId++ });
            log(`站起来（${STAND_WHY[cmd.why]}）`);
            if (cmd.why === "change") {
                // up to sit down some other way: what she may say when she changes how she sits on the edge
                resat = true;
                if (!picked && Date.now() - putBackAt > PUT_BACK_MS) speak("shift");
            }
        } else {
            log("她的页面没回应，重新来");
            send("ledge:reset");
            pendingShift = 0;
            roomOff();
            release();
            host.rewatch();
            // (on her wand: it is gone with that, she comes down from where her feet are)
            if (wandSide) {
                wandSide = 0;
                host.offWand?.();
            }
        }
    };

    const tick = (): void => {
        const pet = host.getPet();
        if (!pet || pet.isDestroyed()) return;
        // (on her feet to sit down again some other way: that goes on, whoever asked her to sit in the first place)
        if (mind.state === "off" && !auto && !mind.again) return;
        const on = under();
        run(mind.tick(Date.now(), envWith(on)));
        // on her feet to sit down again some other way, and she does not after all (carried off, the window moved)
        if (mind.state === "off" && !mind.again) {
            roomOff();
            resat = false;
        }
        // why she stands on a window she might sit on, said once
        if (mind.why !== whyLogged) {
            whyLogged = mind.why;
            if (mind.why) log(on?.ground ? "屏幕底放不下她，她照旧站着" : mind.why === "narrow" ? "这个窗口顶太窄，她照旧站着" : "这个窗口离屏幕底太近，放不下腿，她照旧站着");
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
        info = isInfo(raw)
            ? { ok: raw.ok, top: raw.ok && raw.top === true, hang: raw.hang, legs: raw.legs, half: raw.half, wide: raw.wide, ...(raw.ok && isRod(raw.rod) ? { rod: { ...raw.rod } } : {}) }
            : NO_INFO;
        mind.forget();
        pendingShift = 0;
        lastSpan = "";
        roomOff();
        release();
        log(info.ok ? `这个模型能坐（腿垂到线下 ${info.legs.toFixed(1)}，身子两边各要 ${info.half.toFixed(1)}${info.top ? "" : "；窗口顶上的姿势摆不了，只坐窗沿"}${info.rod ? "" : "；法杖上坐不了"}）` : "这个模型坐不了，在窗口上照旧站着");
        // (whatever she sat on with the old page is gone with it: on her wand, she is in the air)
        if (wandSide) {
            wandSide = 0;
            host.offWand?.();
        }
    };
    const onReport = (_e: unknown, raw: unknown): void => {
        const r = raw as Partial<LedgeReport> | null;
        if (!r || typeof r !== "object" || (r.phase !== "off" && r.phase !== "sitting" && r.phase !== "seated" && r.phase !== "rising")) return;
        const before = mind.state;
        const report: LedgeReport = { phase: r.phase, pose: isLedgePose(r.pose) ? r.pose : null, id: typeof r.id === "number" ? r.id : 0, ...(typeof r.refused === "string" && r.refused ? { refused: r.refused } : {}) };
        const putBack = caughtId !== 0 && report.id === caughtId;
        mind.report(report, Date.now());
        if (report.phase === "seated" && before !== "seated" && mind.state === "seated") {
            // down on the window: put back on its edge by hand, or by herself (which goes into her little book, unless
            // she only got up to sit some other way)
            if (putBack) speak("back");
            else if (!resat) {
                const own = ownName();
                const top = onTop(report.pose);
                const text = wandSide
                    ? "召唤出自己的彼岸花法杖，轻轻一跳坐了上去"
                    : atGround()
                    ? top
                        ? "在屏幕最下面就地坐了下来"
                        : "坐到了屏幕最下沿，腿垂了下去"
                    : own
                      ? top
                          ? `坐到了自己的${own}上`
                          : `坐到了自己的${own}边上`
                      : top
                        ? "坐到了一个窗口的顶上"
                        : "坐到了一个窗口的上沿";
                host.noteDoing?.({ text, group: "在桌面上" });
                speak("sit");
            }
            resat = false;
            if (putBack) putBackAt = Date.now();
        }
        if (report.phase === "sitting" && before !== "sitting" && mind.state === "sitting") {
            if (pendingShift) host.slide(pendingShift, (report.id === caughtId ? CATCH_SEC : SIT_SEC) * 1000);
            pendingShift = 0;
            host.rewatch();
        } else if (report.phase === "off") {
            pendingShift = 0;
            if (report.refused) log(`现在坐不了：${report.refused}`);
            else if (before !== "off") log(wandSide ? "收起了法杖，跳了下来" : mind.again ? "站好了，这就换个地方坐下" : "站好了");
            // off her wand: in the air where it was (her feet over what was under her), she comes down
            const offWand = wandSide !== 0;
            wandSide = 0;
            // (on her feet only to sit down again: her window keeps its room)
            if (!mind.again || offWand) roomOff();
            release();
            host.rewatch();
            if (offWand) host.offWand?.();
            // put back on the edge by her seat, and her page would not have it: her feet are in the air in front of the window
            if (report.refused && caughtId && report.id === caughtId) host.settle();
        }
        if (report.phase !== "sitting") caughtId = 0;
    };

    const standUp = (why: string, word?: "close" | "down"): Promise<boolean> => {
        const pet = host.getPet();
        if (!pet || pet.isDestroyed()) return Promise.resolve(false);
        if (mind.state === "off") return Promise.resolve(true);
        if (mind.state !== "rising") {
            if (host.visiting()) host.endVisit("要站起来");
            if (word && wandSide && mind.state === "seated") {
                // off her wand by her own wish, or yours: her little book, and maybe a word as she gives the closing beat
                host.noteDoing?.({ text: word === "close" ? "在法杖上坐够了，自己收起法杖跳了下来" : "对方让你从法杖上下来，你收起法杖跳了下来", group: "在桌面上" });
                speak(word);
            }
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
        // the way she sat when she was picked up; from on top of the window, the way she last sat on its edge
        const cmd = mind.ask(Date.now(), fit.shift, mind.edgePose);
        if (cmd.do !== "sit") return;
        pendingShift = Math.abs(cmd.shift) >= SHIFT_NEAR_PX ? cmd.shift : 0;
        const span = spanOf(on, pendingShift);
        lastSpan = JSON.stringify(span);
        caughtId = nextId++;
        toldPose = cmd.pose;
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
    /** Seated, the window under her was flung (she holds on, or sways), or is being carried somewhere (told once a drag) */
    const ride = (what: unknown): void => {
        // (at the bottom of the screen nothing moves under her: her window was put somewhere else, by you or by the app.
        // On her wand you carry her on it, as you would carry the window under her)
        if (mind.state !== "seated" || atGround()) return;
        if (what === "fling") {
            // (on its edge she holds on to it; on top of it she only sways)
            const own = ownName();
            const it = own ? `坐着的${own}` : "坐着的窗口";
            const text = wandSide
                ? "坐在法杖上被对方猛地一甩，赶紧握紧了杖身"
                : onTop(mind.pose)
                  ? `${it}被对方猛甩了一下，晃了晃才坐稳`
                  : `${it}被对方猛甩了一下，抓住了${own ? "台沿" : "窗沿"}`;
            host.noteDoing?.({ text, group: "在桌面上" });
            speak("fling");
        } else if (what === "carried") speak("ride");
    };
    const onRide = (_e: unknown, what: unknown): void => ride(what);

    /**
     * Where she is, for the chat: on a window, sitting (on its edge with her legs down its face, or all of her on top
     * of it, and how) or standing. The window's app only when she may know it. (How she came to be on the window is
     * not said here: put there by hand, mostly. Sitting down was her idea.) Sitting at the bottom of the screen, where
     * she stands most of the time; standing there is nothing to tell.
     */
    const contextLines = (): string[] => {
        if (wandSide) {
            // her wand: called up wherever she is, level in the air beside her
            if (!mind.down || !mind.pose) return [];
            const how = WAND_POSE_LABELS[mind.pose] ?? LEDGE_POSE_LABELS[mind.pose];
            return [`你现在坐在自己召唤出来的彼岸花法杖上（横在半空，跟着你走，对方拖你时你连杖一起走），坐法是「${how}」，是你自己想坐的。知道就好，不用每次都提。`];
        }
        const p = host.perch();
        if (!p) return [];
        if (p.id === GROUND_ID) {
            if (!mind.down || !mind.pose) return [];
            const how = LEDGE_POSE_LABELS[mind.pose];
            if (onTop(mind.pose)) return [`你现在在对方屏幕的最下面（你平时站的地方）就地待着，整个人都在屏幕里，姿势是「${how}」，是你自己想这样待着的。知道就好，不用每次都提。`];
            return [`你现在坐在对方屏幕的最下沿（你平时站的地方），腿垂到了屏幕下面，坐法是「${how}」，是你自己想坐下的。知道就好，不用每次都提。`];
        }
        const own = ownName();
        if (own) {
            // her own platform: put out on the screen for her, always in front of the other windows
            const what = `你自己的${own}（对方在屏幕上给你放的，别的窗口挡不住它）`;
            if (mind.down && mind.pose) {
                const how = LEDGE_POSE_LABELS[mind.pose];
                if (onTop(mind.pose)) return [`你现在在${what}上，整个人都在台面上，姿势是「${how}」，是你自己想这样待着的。知道就好，不用每次都提。`];
                return [`你现在坐在${what}边上，坐法是「${how}」，是你自己想坐下的。知道就好，不用每次都提。`];
            }
            if (mind.state === "off") return [`你现在站在${what}上。知道就好，不用每次都提。`];
            return [];
        }
        const app = host.appOf?.(p.id) ?? null;
        const where = app ? `「${app}」的窗口` : "一个窗口";
        if (mind.down && mind.pose) {
            const how = LEDGE_POSE_LABELS[mind.pose];
            if (onTop(mind.pose)) return [`你现在在对方屏幕上${where}的顶上，整个人都在窗口上面，姿势是「${how}」，是你自己想这样待着的。知道就好，不用每次都提。`];
            return [`你现在坐在对方屏幕上${where}的上沿，坐法是「${how}」，是你自己想坐下的。知道就好，不用每次都提。`];
        }
        if (mind.state === "off") return [`你现在站在对方屏幕上${where}的顶上。知道就好，不用每次都提。`];
        return [];
    };

    const onAttended = (): void => {
        touchedAt = Date.now();
    };

    ipcMain.on("ledge:info", onInfo);
    ipcMain.on("ledge:report", onReport);
    ipcMain.on("ledge:need", onNeed);
    ipcMain.on("ledge:ride", onRide);
    // (her page's word to the walker that you touched or carried her: it restarts her wait before she climbs on top)
    ipcMain.on("walk:attended", onAttended);

    /** A setting picked in the menu: saved, and she may get up at once to sit where it has her (that was asked of her) */
    const pick = (what: string, set: () => void): void => {
        set();
        host.saveConfig();
        log(what);
        picked = true;
        tick();
        picked = false;
    };
    const menuItems = (): MenuItemConstructorOptions[] => [
        {
            label: "在窗口上",
            submenu: ON_WINDOW.map((m) => ({
                label: ON_WINDOW_LABELS[m],
                type: "radio" as const,
                checked: host.getConfig().onWindow === m,
                click: () => {
                    if (host.getConfig().onWindow === m) return;
                    pick(`在窗口上：${ON_WINDOW_LABELS[m]}`, () => {
                        host.getConfig().onWindow = m;
                    });
                }
            }))
        },
        {
            label: "在屏幕底",
            submenu: ON_GROUND.map((m) => ({
                label: ON_GROUND_LABELS[m],
                type: "radio" as const,
                checked: host.getConfig().onGround === m,
                click: () => {
                    if (host.getConfig().onGround === m) return;
                    pick(`在屏幕底：${ON_GROUND_LABELS[m]}`, () => {
                        host.getConfig().onGround = m;
                    });
                }
            }))
        }
    ];

    /**
     * Onto her wand, wherever she is: her window gets the room over her and to her sides first (her page waits for it),
     * then she calls it up and hops on, the way she sat last on it, or her happy way when she is happy
     */
    const sitOnWand = (area: { left: number; right: number }): boolean => {
        const on = under();
        const k = host.worldPerPx();
        if (!info.ok || !info.rod || !host.measured() || !(k > 0) || mind.state !== "off" || !on?.wand) return false;
        // (her flowers reach this far from where she sits, and a little more for the petals around them)
        const mid = host.middle();
        const side = flowerSide(mid - area.left, area.right - mid, info.rod.reach / k + FLOWER_ROOM_PX);
        const cmd = mind.ask(Date.now(), 0, isHappy(host.mood?.() ?? null) ? "charm" : undefined);
        if (cmd.do !== "sit") return false;
        wandSide = side;
        room = true;
        host.refit();
        pendingShift = 0;
        const span = spanOf(on, 0);
        lastSpan = JSON.stringify(span);
        const turn = host.wandTurn?.() ?? 0;
        toldPose = cmd.pose;
        send("ledge:sit", { id: nextId++, pose: cmd.pose, span, turn });
        log(`召唤法杖坐上去：${LEDGE_POSE_LABELS[cmd.pose]}（花在${side > 0 ? "右" : "左"}边${turn ? `，转到 ${turn}°` : ""}）`);
        host.rewatch();
        // (a word as she gives the beat that calls it up, now and then)
        speak("call");
        return true;
    };

    return {
        // (on her wand nothing of her hangs under the line her feet were on: her window needs room over her instead)
        legsDown: () => room && info.ok && !wandSide && !onTop(mind.pose),
        hang: () => (room && info.ok && !wandSide ? info.hang : 0),
        wide: () => (room && info.ok && !wandSide ? info.wide : 0),
        needs: () => {
            const k = host.worldPerPx();
            return mind.down && k > 0 && !wandSide ? halfPx(mind.pose, k) : 0;
        },
        widest: () => {
            const k = host.worldPerPx();
            if (!info.ok || !host.measured() || !(k > 0)) return null;
            // (on top of a window only where this model can)
            const poses = info.top ? [...EDGE_POSES, ...TOP_POSES] : EDGE_POSES;
            return { half: Math.max(...poses.map((pose) => halfPx(pose, k))), legs: info.legs / k };
        },
        sitOnWand,
        canWand: () => info.ok && !!info.rod && host.measured(),
        onWand: () => wandSide !== 0,
        rod: () => (room && wandSide && info.rod ? { up: info.rod.up, half: info.rod.half } : null),
        letGo: (why) => {
            if (!wandSide) return;
            log(`法杖直接收掉（${why}）`);
            wandSide = 0;
            send("ledge:reset");
            mind.forget();
            pendingShift = 0;
            lastSpan = "";
            roomOff();
            release();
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
            wandSide = 0;
            release();
        },
        contextLines,
        menuItems,
        dispose: () => {
            clearInterval(timer);
            if (later) clearTimeout(later);
            ipcMain.removeListener("ledge:info", onInfo);
            ipcMain.removeListener("ledge:report", onReport);
            ipcMain.removeListener("ledge:need", onNeed);
            ipcMain.removeListener("ledge:ride", onRide);
            ipcMain.removeListener("walk:attended", onAttended);
            release();
        },
        test: {
            state: () => {
                const k = host.worldPerPx();
                return {
                    state: mind.state,
                    pose: mind.pose,
                    room,
                    info,
                    auto,
                    why: mind.why,
                    hang: room && info.ok && !wandSide ? info.hang : 0,
                    needs: mind.down && k > 0 && !wandSide ? halfPx(mind.pose, k) : 0,
                    again: mind.again,
                    wand: wandSide
                };
            },
            setAuto: (on) => {
                auto = on;
            },
            sit: (pose) => {
                const on = under();
                if (mind.state !== "off" || !info.ok || !host.measured() || !on) return false;
                if (pose && placeOf(pose) === "top" && !info.top) return false;
                const fit = pose ? fitFor(on.room, pose) : ledgeFit(on.room);
                if (!fit.ok) return false;
                run(mind.ask(Date.now(), fit.shift, pose));
                return true;
            },
            pose: (pose) => {
                mind.pose = pose;
                run({ do: "pose", pose });
            },
            stand: () => standUp("test"),
            leftAlone: (minutes) => mind.age(minutes * 60_000),
            need,
            tick,
            ride,
            talk: (on) => {
                chatty = on;
                talk = new PerchTalk(on ? () => 0 : Math.random);
            },
            groundWait: (ms) => {
                mind.groundWait = ms;
            }
        }
    };
}
