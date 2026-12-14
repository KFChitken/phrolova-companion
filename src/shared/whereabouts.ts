// Where in her home she is: she picks a room herself, by the time of day (her own day: washing in the morning, her
// study in the forenoon, the terrace as the sun goes down, a shower in the evening, bed at night), the real sunset
// where you are, the rain, the mood she is in and what she did lately (no washroom straight after a shower, not
// back to a room she just left). Now and then, at the end of something she was doing, she moves on; you follow her.
// You can invite her somewhere (to do something there): in the chat she decides herself; when the chat cannot
// answer, these rules do.
// Plain functions, no Electron: main/home.ts decides with them, the tests check them.
// .ts extensions: the Node test runner loads these files directly

import { nextCrossing, type SkyPlace } from "./sky.ts";
import { activityInfo, ROOM_KINDS, type RoomActivity, type RoomKind } from "./study.ts";

/** What kind of room: one of her rendered rooms, or a room she walks around in (a PMX room like 列奥尼达的房间) */
export type PlaceKind = RoomKind | "walk";

export interface PlaceRoom {
    path: string;
    name: string;
    kind: PlaceKind;
    /** She goes there by herself (「她会自己来这里」); she is only taken there otherwise */
    visits: boolean;
}

/** Why she is going there: what the line she says on her way and the note in her little book are about */
export type Why =
    | "morning"
    | "work"
    | "noon"
    | "nap"
    | "sunset"
    | "stars"
    | "evening"
    | "violin"
    | "shower"
    | "washup"
    | "bedtime"
    | "sleep"
    | "mood"
    | "free";
export const WHYS: readonly Why[] = ["morning", "work", "noon", "nap", "sunset", "stars", "evening", "violin", "shower", "washup", "bedtime", "sleep", "mood", "free"];
export const isWhy = (v: unknown): v is Why => typeof v === "string" && (WHYS as readonly string[]).includes(v);

export type MoodTone = "cold" | "low" | "warm" | "calm";

export interface PlaceNow {
    /** Her clock: hours since midnight, minutes as a fraction (19.5 = 19:30) */
    hour: number;
    /** Minutes to sunset where you are (negative: since it set, within the last 12 hours); null: no sunset today */
    toSunset: number | null;
    /** It is raining where you are (only known when the terrace may ask for the weather) */
    rain: boolean;
    /** The mood she set herself in the chat (null: none to speak of) */
    tone: MoodTone | null;
    /** Minutes since her last shower (null: not lately) */
    showerAgo: number | null;
    /** Minutes since she left each room (by its path) */
    leftAgo: Readonly<Record<string, number>>;
    /** Focus time is running: she stays in her study */
    focusing: boolean;
}

export interface PlaceScore {
    room: PlaceRoom;
    score: number;
    why: Why;
}

/** How often she moves on by herself (the setting 「自己换地方」) */
export type MoveFreq = "rare" | "normal" | "often";
export const MOVE_FREQS: readonly { id: MoveFreq; label: string }[] = [
    { id: "rare", label: "少" },
    { id: "normal", label: "平常" },
    { id: "often", label: "常" }
];
export const isMoveFreq = (v: unknown): v is MoveFreq => v === "rare" || v === "normal" || v === "often";

/** Minutes she stays in a room at least before she moves on by herself */
export const MIN_STAY: Record<MoveFreq, number> = { rare: 40, normal: 20, often: 10 };
/** The washroom is for a while: done there (minutes), she goes, unless the time of day keeps her */
const WASH_DONE: Record<MoveFreq, number> = { rare: 25, normal: 18, often: 12 };
/** How much better another room has to be before she gets up and goes: anything / something with a time of its own */
const BETTER: Record<MoveFreq, [number, number]> = { rare: [2, 1.25], normal: [1.5, 1.1], often: [1.25, 1.05] };
/** Invited somewhere, or carried there: she stays at least this long (minutes) */
export const HOLD_MINUTES = 15;
/** Away from her home this long (the home closed, or you on another desktop), she may be somewhere else by now */
export const AWAY_REPICK_MS = 30 * 60_000;
/** A shower this recent: not another (minutes) */
const SHOWERED = 180;
/** Washed in the washroom this recently: not again for the same reason (minutes) */
const WASHED = 90;
/** A room she left this recently counts for half (minutes) */
const JUST_LEFT = 60;

/** What has a time of its own: the sun going down, bed, washing, a shower in the evening */
const ANCHORED = new Set<Why>(["sunset", "sleep", "bedtime", "washup", "morning", "shower"]);

/** The sun going down: from 40 minutes before it touches the sea to 20 minutes after */
const inSunset = (n: PlaceNow): boolean => n.toSunset !== null && n.toSunset <= 40 && n.toSunset >= -20 && n.hour >= 14 && n.hour < 22;
/** After the sunset (or past seven when there is none) */
const afterDark = (n: PlaceNow): boolean => (n.toSunset !== null ? n.toSunset < -20 : n.hour >= 19) && n.hour >= 14;

/** How much she wants to be in a room of a kind now, and why, before what she did lately and her mood */
function baseFor(kind: PlaceKind, n: PlaceNow): [number, Why] {
    const h = n.hour;
    const walk = (s: number): [number, Why] => [s, "free"];
    if (h >= 23.5 || h < 6) {
        // night: in bed
        if (kind === "bedroom") return [8, "sleep"];
        return kind === "walk" ? walk(0.2) : [kind === "washroom" ? 0.2 : 0.15, "free"];
    }
    if (h >= 22) {
        // before bed: washing first, then her bedroom (her hair combed out at the dressing table)
        if (kind === "washroom") return [4, "washup"];
        if (kind === "bedroom") return [3, "bedtime"];
        if (kind === "study") return [0.8, "evening"];
        return kind === "walk" ? walk(0.6) : [0.6, "stars"];
    }
    if (h < 9) {
        // morning: washing, then the day starts
        if (kind === "washroom") return [5, "morning"];
        if (kind === "study") return [1.2, "work"];
        return kind === "walk" ? walk(0.8) : [1, "free"];
    }
    if (inSunset(n)) {
        if (kind === "deck") return [9, "sunset"];
    } else if (afterDark(n)) {
        // the evening: her violin in the study, the stars, a shower
        if (kind === "study") return [3, "violin"];
        if (kind === "deck") return [2.2, "stars"];
        // (a shower later in the evening most)
        if (kind === "washroom") return [h >= 20.5 ? 4 : 2, "shower"];
        if (kind === "bedroom") return [1, "free"];
        return walk(1.2);
    }
    if (h < 12) {
        if (kind === "study") return [5, "work"];
        if (kind === "deck") return [1.2, "free"];
        if (kind === "bedroom") return [0.6, "free"];
        return kind === "walk" ? walk(1) : [0.3, "free"];
    }
    if (h < 13.5) {
        // lunchtime: tea, in her study or out on the terrace
        if (kind === "study" || kind === "deck") return [2.5, "noon"];
        if (kind === "bedroom") return [0.8, "free"];
        return kind === "walk" ? walk(1) : [0.3, "free"];
    }
    if (h < 16) {
        // the afternoon: her work, or a lie-down
        if (kind === "study") return [3, "work"];
        if (kind === "bedroom") return [2, "nap"];
        if (kind === "deck") return [1.2, "free"];
        return kind === "walk" ? walk(1) : [0.3, "free"];
    }
    // late afternoon, up to the sun going down
    if (kind === "study") return [3, "work"];
    if (kind === "deck") return [1.5, "free"];
    if (kind === "bedroom") return [0.8, "free"];
    return kind === "walk" ? walk(1) : [0.6, "free"];
}

/** Her mood leans her somewhere: put out or down she wants to be alone (bedroom, the sea); pleased, her violin, the view */
const MOOD_LEAN: Record<MoodTone, Partial<Record<PlaceKind, number>>> = {
    cold: { bedroom: 1.6, deck: 1.4, study: 0.8 },
    low: { deck: 1.5, bedroom: 1.3 },
    warm: { study: 1.3, deck: 1.2 },
    calm: {}
};

/**
 * How much she wants to be in each room now. `here`: the room she is in (scored as it is to her: what she did
 * lately elsewhere doesn't count against it, and she is there even when she wouldn't go there by herself)
 */
export function placeScores(rooms: readonly PlaceRoom[], n: PlaceNow, here: string | null = null): PlaceScore[] {
    return rooms.map((room) => {
        const own = room.path === here;
        let [score, why] = baseFor(room.kind, n);
        if (!own && !room.visits) score = 0;
        // studying: in her study, nowhere else
        if (n.focusing && room.kind !== "study") score = 0;
        if (room.kind === "deck" && n.rain) score *= 0.25;
        if (room.kind === "washroom") {
            if (n.showerAgo !== null && n.showerAgo < SHOWERED) score *= 0.2;
            const washed = n.leftAgo[room.path];
            if ((why === "morning" || why === "washup") && washed !== undefined && washed < WASHED && !own) score *= 0.1;
        }
        const lean = n.tone ? (MOOD_LEAN[n.tone][room.kind] ?? 1) : 1;
        score *= lean;
        if (lean > 1.25 && why === "free") why = "mood";
        if (!own) {
            const left = n.leftAgo[room.path];
            if (left !== undefined && left < JUST_LEFT) score *= 0.5;
        }
        return { room, score, why };
    });
}

/**
 * Where she is when you come home: mostly the room she wants most, now and then the next best (weights go with the
 * cube of how much she wants each). null: none of them
 */
export function pickPlace(rooms: readonly PlaceRoom[], n: PlaceNow, rand: () => number = Math.random): PlaceScore | null {
    const list = placeScores(rooms, n).filter((s) => s.score > 0);
    if (!list.length) return null;
    const total = list.reduce((sum, s) => sum + s.score ** 3, 0);
    let r = rand() * total;
    for (const s of list) {
        r -= s.score ** 3;
        if (r <= 0) return s;
    }
    return list[list.length - 1]!;
}

/** How she came to be in the room she is in */
export type PlaceVia = "self" | "invite" | "carried" | "you" | "start";
export const isPlaceVia = (v: unknown): v is PlaceVia => v === "self" || v === "invite" || v === "carried" || v === "you" || v === "start";

export interface Stay {
    /** Minutes she has been in it */
    minutes: number;
    via: PlaceVia;
}

/**
 * At the end of something she was doing: does she move on, and where to? Not before she has been there a while
 * (longer when you invited or carried her there); then when another room is clearly better, or a little better and
 * it has a time of its own (the sunset, bed, washing). Done in the washroom, she goes; a long stay anywhere grows old.
 */
export function nextPlace(rooms: readonly PlaceRoom[], here: PlaceRoom, n: PlaceNow, stay: Stay, freq: MoveFreq = "normal"): PlaceScore | null {
    const min = Math.max(here.kind === "washroom" ? Math.min(MIN_STAY[freq], 10) : MIN_STAY[freq], stay.via === "invite" || stay.via === "carried" ? HOLD_MINUTES : 0);
    if (stay.minutes < min) return null;
    const scores = placeScores(rooms, n, here.path);
    let cur = scores.find((s) => s.room.path === here.path)?.score ?? 0;
    // the washroom: done there (not the night's washing at its time), she goes
    if (here.kind === "washroom" && stay.minutes >= WASH_DONE[freq]) cur *= 0.25;
    if (stay.minutes >= 120) cur *= 0.8;
    let best: PlaceScore | null = null;
    for (const s of scores) if (s.room.path !== here.path && s.score > 0 && (!best || s.score > best.score)) best = s;
    if (!best) return null;
    const [plain, timed] = BETTER[freq];
    return best.score >= cur * (ANCHORED.has(best.why) ? timed : plain) && best.score > cur ? best : null;
}

/** What she starts with in a room she went to, for this reason (null: what the room starts her with) */
export function startFor(kind: PlaceKind, why: Why, rand: () => number = Math.random): RoomActivity | null {
    switch (kind) {
        case "washroom":
            return why === "shower" ? "shower" : why === "morning" || why === "washup" ? (rand() < 0.6 ? "brush" : "wash") : null;
        case "bedroom":
            return why === "sleep" ? "sleep" : why === "bedtime" ? "comb" : why === "nap" || why === "mood" ? "lie" : null;
        case "deck":
            return why === "sunset" ? "gaze" : why === "stars" ? "stars" : why === "noon" ? "tea" : why === "mood" ? "lean" : "gaze";
        case "study":
            return why === "violin" ? "violin" : why === "noon" ? "tea" : why === "work" ? (rand() < 0.6 ? "write" : "read") : null;
        default:
            return null;
    }
}

/** A room's kind in words (书房, 卧室 …; a room she walks around in by its own name) */
export const placeLabel = (room: Pick<PlaceRoom, "kind" | "name">): string => (room.kind === "walk" ? room.name : ROOM_KINDS[room.kind].label);

const WHY_WORDS: Record<Why, string> = {
    morning: "早上起来，",
    work: "",
    noon: "到了中午，",
    nap: "下午有点困，",
    sunset: "太阳快落了，",
    stars: "天黑了，",
    evening: "",
    violin: "晚上想拉琴，",
    shower: "想洗个澡，",
    washup: "睡前，",
    bedtime: "困了，",
    sleep: "很晚了，",
    mood: "想一个人待会儿，",
    free: ""
};

/** The note in her little book (shared/doings.ts): 「太阳快落了，自己从书房去了观景台」 */
export function goingText(why: Why, from: string | null, to: string): string {
    return `${WHY_WORDS[why]}自己${from && from !== to ? `从${from}` : ""}去了${to}`;
}

// ---------- inviting her ----------

/** What you can invite her to do in a kind of room (the menu's list; the room decides on arrival what it really has) */
export const INVITE_ACTIVITIES: Record<RoomKind, readonly RoomActivity[]> = {
    study: ["write", "read", "violin", "record", "lookout", "tea"],
    bedroom: ["lie", "sleep", "comb", "write", "flowers"],
    washroom: ["shower", "wash", "brush"],
    deck: ["gaze", "lean", "stars", "breeze", "tea", "read"]
};

/** The words you invite her with for each (要不要去观景台「看星星」？) */
const INVITE_WORDS: Partial<Record<RoomActivity, string>> = {
    write: "写会儿谱子",
    read: "看会儿书",
    violin: "拉会儿琴",
    record: "换张唱片",
    lookout: "到窗边看看",
    tea: "喝杯茶",
    lie: "躺一会儿",
    sleep: "睡觉",
    comb: "梳梳头",
    flowers: "摆弄一下花",
    shower: "洗个澡",
    wash: "洗把脸",
    brush: "刷牙",
    gaze: "看看海",
    lean: "托着腮看会儿海",
    stars: "看星星",
    breeze: "吹吹风"
};

export interface InviteOption {
    activity: RoomActivity;
    /** Its name in the room (what 「做=」 takes) */
    label: string;
    /** How you put it when you invite her */
    words: string;
    /** Not now (and why, for the menu) */
    no: string | null;
}

/**
 * What you may invite her to in a kind of room now: the stars only after dark, bed only in the evening, no shower
 * straight after one; nothing that room can't have her do at all (`cannot`: why, as its page said)
 */
export function inviteOptions(kind: RoomKind, hour: number, showerAgo: number | null, cannot: Partial<Record<RoomActivity, string>> = {}): InviteOption[] {
    return INVITE_ACTIVITIES[kind].map((a) => {
        let no: string | null = cannot[a] ?? null;
        if (!no && a === "stars" && hour >= 5 && hour < 20) no = "天还亮着";
        if (!no && a === "sleep" && hour >= 8 && hour < 21) no = "还早";
        if (!no && a === "shower" && showerAgo !== null && showerAgo < 10) no = "刚洗过";
        return { activity: a, label: activityInfo(a, kind).label, words: INVITE_WORDS[a] ?? activityInfo(a, kind).label, no };
    });
}

/** What you say to her: 「要不要去观景台看星星？」 (here already: 「要不要拉会儿琴？」) */
export function inviteText(to: string | null, words: string | null, rand: () => number = Math.random): string {
    if (!to) return words ? pickOf(["要不要{w}？", "陪我{w}好不好？", "{w}吧？"], rand).replace("{w}", words) : "";
    const forms = words ? ["要不要去{r}{w}？", "我们去{r}{w}吧？", "去{r}{w}好不好？"] : ["要不要去{r}待会儿？", "我们去{r}吧？", "去{r}坐坐好不好？"];
    return pickOf(forms, rand)
        .replace("{r}", to)
        .replace("{w}", words ?? "");
}

const pickOf = <T>(list: readonly T[], rand: () => number): T => list[Math.min(list.length - 1, Math.floor(rand() * list.length))]!;

export interface InviteSituation {
    /** Asleep (woken by you asking) */
    asleep: boolean;
    /** In the middle of something (her score, a book, brushing her teeth) */
    busy: boolean;
    tone: MoodTone | null;
    /** Minutes since she last said no to you (null: not lately) */
    declinedAgo: number | null;
    /** Minutes since she last moved */
    movedAgo: number;
}

/** How likely she goes when you invite her and the chat can't answer for her: mostly yes, less so when it doesn't suit */
export function inviteChance(s: InviteSituation): number {
    let p = 0.8;
    if (s.busy) p = 0.6;
    if (s.tone === "cold") p = Math.min(p, 0.45);
    else if (s.tone === "low") p = Math.min(p, 0.6);
    if (s.declinedAgo !== null && s.declinedAgo < 10) p *= 0.6;
    if (s.movedAgo < 10) p *= 0.85;
    if (s.asleep) p = Math.min(p, 0.25);
    return p;
}

/** Why she said no (her line's zone): asleep, busy, in a mood, asked again too soon, or just not now */
export type DeclineZone = "asleep" | "busy" | "mood" | "again" | "any";
export function declineZone(s: InviteSituation): DeclineZone {
    if (s.asleep) return "asleep";
    if (s.tone === "cold" || s.tone === "low") return "mood";
    if (s.declinedAgo !== null && s.declinedAgo < 10) return "again";
    return s.busy ? "busy" : "any";
}

/** A name she may use for a room in 「去=…」: its own name, or its kind (卧室) when it is the only one of its kind */
export function roomByName<R extends { name: string; kind: PlaceKind }>(rooms: readonly R[], said: string): R | null {
    const v = said.trim();
    if (!v) return null;
    const exact = rooms.find((r) => r.name === v);
    if (exact) return exact;
    const byKind = rooms.filter((r) => r.kind !== "walk" && ROOM_KINDS[r.kind].label === v);
    if (byKind.length === 1) return byKind[0]!;
    const near = rooms.filter((r) => v.includes(r.name) || (v.length >= 2 && r.name.includes(v)) || (r.kind !== "walk" && v.includes(ROOM_KINDS[r.kind].label)));
    return near.length === 1 ? near[0]! : null;
}

/** Of what she can do somewhere, the one a name means (its label in that kind of room) */
export function activityByLabel(kind: PlaceKind, label: string | null, names: readonly RoomActivity[]): RoomActivity | null {
    if (!label || kind === "walk") return null;
    return names.find((a) => activityInfo(a, kind).label === label) ?? null;
}

// ---------- while the room comes up ----------

/** How you come into a room (main/home.ts Arrival.via), or as the page was simply opened on it */
export type ArrivalVia = "self" | "invite" | "open" | "back";

/** Where she is in a kind of room, in words (书房里, 观景台上 …) */
const IN_WORDS: Record<RoomKind, string> = { study: "书房里", bedroom: "卧室里", washroom: "洗漱间里", deck: "观景台上" };
/** What she is doing, where the activity's own name does not read well after 「她在卧室…」 */
const DOING_WORDS: Partial<Record<RoomActivity, string>> = { lookout: "看窗外", lie: "躺着", gaze: "看海" };

/**
 * The words on the dark screen while a room comes up: the room it is (not always her study), and, when she went
 * there herself or because you asked, how you came to be there; when it is known what she is doing, that
 */
export function loadingLine(o: {
    kind: RoomKind;
    via: ArrivalVia | null;
    start: RoomActivity | null;
    /** You carried her in through the door (the pet dragged into the home) */
    carried?: boolean;
    /** Back after a change of clothes */
    changing?: boolean;
}): string {
    const room = ROOM_KINDS[o.kind].label;
    if (o.changing) return "……她在换衣服，稍等。";
    if (o.carried) return `……你把她带进了${room}，稍等。`;
    const a = o.start;
    const doing = a ? (DOING_WORDS[a] ?? activityInfo(a, o.kind).label) : null;
    if (a === "shower") return o.via === "invite" ? "……她答应了，先去洗个澡。" : "……她去洗澡了，稍等。";
    if (a === "sleep" && o.via !== "invite") return `……她已经在${room}睡下了，轻一点。`;
    if (o.via === "self") return doing ? `……她去${room}${doing}了，你跟了过去。` : `……她去了${room}，你跟了过去。`;
    if (o.via === "invite") return doing ? `……她答应了，起身去${room}${doing}。` : `……她答应了，起身去了${room}。`;
    if (doing) return `……她在${room}${doing}，稍等。`;
    return `……她在${IN_WORDS[o.kind]}，稍等。`;
}

// ---------- the sun ----------

/**
 * Minutes to the sunset where you are: negative since it set (within the last 12 hours), else to the next one;
 * null: no sunset within a day (far north or south)
 */
export function sunsetMinutes(now: number, place: SkyPlace): number | null {
    const set = nextCrossing(now - 12 * 3600_000, place, -0.833, true);
    return set === null ? null : (set - now) / 60_000;
}

/** Her clock as hours with minutes */
export const hourOf = (d: Date): number => d.getHours() + d.getMinutes() / 60;
