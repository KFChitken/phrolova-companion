// Her moving between her rooms, the part every room page shares (shared/whereabouts.ts has the rules, main/home.ts
// decides): at the end of something she did she asks whether to move on, says a word on her way, the room goes dark
// and the home starts again where she went (you follow her). You invite her from the 「邀请她去…」 menu: what you
// say goes into the chat and she answers there (「去=…」 she goes, else she doesn't); when the chat can't answer
// (no key, the day's budget spent, an error) the rules decide and she says one of her lines.
import type { CompanionApi } from "../../preload/index";
import type { Elsewhere, Invite, MoveTo } from "../../main/home";
import type { ChatEvent } from "../../shared/chat";
import { roomActivityNames } from "../../shared/study";
import { activityByLabel } from "../../shared/whereabouts";
import type { PresetVoice } from "./voice/presets";

/** What a room page tells this part */
export interface PlaceHost {
    api: CompanionApi;
    /** Her other rooms (empty when she does not pick her room herself) */
    elsewhere: Elsewhere[];
    /** She picks her room herself */
    on: boolean;
    presets: PresetVoice;
    voice: { readonly speaking: boolean };
    talking: () => boolean;
    /** The black the room fades to */
    fade: HTMLElement;
    /** Nothing keeps her here just now (you looking, not studying, not leaving, awake, not in the shower) */
    free: () => boolean;
    /** In the shower: an invitation she said yes to waits until she is out */
    inShower: () => boolean;
    /** Asleep, busy with something: what the rules weigh when they answer for her */
    asleep: () => boolean;
    busy: () => boolean;
    /** Focus time: she stays where she is */
    focusing: () => boolean;
    /** Her kind of room (her yes to something here goes by it) */
    kind: string;
    /** Do something here, by its name in this room (false: not now) */
    doHere: (label: string) => boolean;
    /** She looks at you for a while */
    lookAtYou: (ms: number) => void;
    /** The room goes dark: her sounds fade */
    goingDark: () => void;
    /** She is on her way after all (you started talking): back to what she was doing */
    stayed: () => void;
}

export interface Whereabouts {
    /**
     * At the end of something she did: maybe she moves on (asking takes a moment); `pick` (what she does next here)
     * runs when she stays. While she is asking or on her way it does nothing
     */
    next: (pick: () => void) => void;
    /** On her way out (the room page does nothing else meanwhile) */
    busy: () => boolean;
    /** Every chat event (her answers to an invitation, 「去=…」) */
    chat: (e: ChatEvent) => void;
}

/** Talked within this long: she doesn't get up and go (ms) */
const TALKED_MS = 3 * 60_000;
/** She asks whether to move on at most this often (ms) */
const ASK_GAP_MS = 60_000;

export function attachWhereabouts(h: PlaceHost): Whereabouts {
    let asking = false;
    let askedAt = -Infinity;
    let talkedAt = -Infinity;
    /** On her way: her line, then dark */
    let going = false;
    /** You invited her; her answer in the chat (the reply's id once it is known) */
    let invited: { invite: Invite; turn: number | null; answered: boolean } | null = null;
    /** She said she goes there (in this reply): once it is said */
    let pending: { path: string; via: "self" | "invite"; start: string | null } | null = null;
    /** She said yes in the shower: once she is out */
    let afterShower: { path: string; via: "self" | "invite"; why: string | null; start: string | null } | null = null;

    const quiet = (): boolean => !h.talking() && !h.voice.speaking && !h.presets.speaking();
    /** Once her line is said (at most `max` ms), then a breath */
    const whenQuiet = (then: () => void, max = 9000, since = performance.now()): void => {
        if (!quiet() && performance.now() - since < max) window.setTimeout(() => whenQuiet(then, max, since), 250);
        else window.setTimeout(then, 500);
    };

    /** The room goes dark and the home starts again where she went (if it can't, the room comes back) */
    function go(m: { path: string; via: "self" | "invite"; why: string | null; start: string | null }): void {
        if (!h.on || h.focusing()) {
            going = false;
            return;
        }
        if (h.inShower()) {
            going = false;
            afterShower = m;
            return;
        }
        going = true;
        h.fade.classList.add("on");
        h.goingDark();
        window.setTimeout(() => h.api.home.move(m), 800);
        // still here a while later: the room could not change
        window.setTimeout(() => {
            going = false;
            h.fade.classList.remove("on");
            h.stayed();
        }, 6000);
    }
    window.setInterval(() => {
        if (afterShower && !h.inShower() && !going && quiet()) {
            const m = afterShower;
            afterShower = null;
            go(m);
        }
    }, 1000);

    /** She moves on by herself: a word on her way (unless you start talking), then the room goes dark */
    function moveOn(to: MoveTo): void {
        going = true;
        h.lookAtYou(3500);
        const out = (): void => {
            if (performance.now() - talkedAt < 15_000 || !h.free()) {
                going = false;
                h.stayed();
                return;
            }
            go({ path: to.path, via: "self", why: to.why, start: to.start });
        };
        void h.presets.react({ kind: "going", zone: to.why, to: to.kind }).then(
            () => whenQuiet(out),
            () => out()
        );
    }

    function next(pick: () => void): void {
        if (asking || going) return;
        const now = performance.now();
        const may = (): boolean => h.on && h.elsewhere.length > 0 && h.free() && !invited && !pending && quiet() && performance.now() - talkedAt > TALKED_MS;
        if (!may() || now - askedAt < ASK_GAP_MS) return pick();
        askedAt = now;
        asking = true;
        h.api.home.mayGo().then(
            (to) => {
                asking = false;
                if (to && may()) moveOn(to);
                else pick();
            },
            () => {
                asking = false;
                pick();
            }
        );
    }

    /** The chat can't answer for her: the rules do, and she says so in one of her lines */
    function answerBySelf(inv: Invite): void {
        invited = null;
        void h.api.home.inviteAnswer({ asleep: h.asleep(), busy: h.busy(), label: inv.label }).then((ans) => {
            if (!ans) return;
            h.lookAtYou(3500);
            if (!ans.yes) {
                void h.presets.react({ kind: "invite_no", zone: ans.zone ?? "any" });
                return;
            }
            // her line: yes to something here, yes once she is out of the shower, or yes to that room
            const said = h.presets.react({ kind: "invite_yes", zone: inv.here ? "here" : h.inShower() ? "shower" : inv.kind });
            if (inv.here) {
                void said.then(() => whenQuiet(() => inv.startLabel && h.doHere(inv.startLabel)));
                return;
            }
            going = true;
            void said.then(() => whenQuiet(() => go({ path: inv.path, via: "invite", why: null, start: inv.start })));
        });
    }

    if (h.on)
        h.api.home.onInvite((inv) => {
            if (going || h.focusing()) return;
            talkedAt = performance.now();
            invited = { invite: inv, turn: null, answered: false };
            void h.api.chat.send(inv.text, "home").then(
                (turn) => {
                    if (invited?.invite !== inv) return;
                    if (turn === null) answerBySelf(inv);
                    else invited.turn = turn;
                },
                () => answerBySelf(inv)
            );
        });

    function chat(e: ChatEvent): void {
        if (e.type === "user" || e.type === "start" || e.type === "sentence") talkedAt = performance.now();
        const mine = !!invited && (e.type === "sentence" || e.type === "end" || e.type === "error") && e.turnId === invited.turn;
        if (e.type === "sentence") {
            if (e.goRoom && h.on && !pending && !going) {
                const room = h.elsewhere.find((r) => r.label === e.goRoom);
                if (room) pending = { path: room.path, via: invited ? "invite" : "self", start: activityByLabel(room.kind, e.doIt ?? null, room.kind === "walk" ? [] : roomActivityNames(room.kind)) };
            }
            if (mine && (e.goRoom || e.doIt)) invited!.answered = true;
        }
        if (mine && e.type === "end") {
            const inv = invited!.invite;
            const answered = invited!.answered;
            invited = null;
            if (e.reason === "budget" || e.reason === "error") return answerBySelf(inv);
            if (!answered && e.reason === "done") h.api.home.declined(inv.label, inv.here ? inv.startLabel : null);
        }
        // she said she goes there: once her reply is said, the room goes dark
        if (e.type === "end" && pending) {
            const m = pending;
            pending = null;
            if (e.reason !== "done" || h.focusing()) return;
            going = true;
            whenQuiet(() => go({ ...m, why: null }), 30_000);
        }
    }

    return { next, busy: () => going || asking, chat };
}
