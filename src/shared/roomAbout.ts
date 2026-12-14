// What she knows about her rooms, in her own words: what is in each and where, what she does there. Written to match
// the build scripts (tools/blender/phrolova_*.py): each thing names the Blender objects that mean it is there, and a
// test (tests/roomAbout.test.ts) fails when a script gets a new named object nobody has told her about. A room file
// exported since lists its objects (study.json `things`): she is told only of what is really in it.
//
// Every message from her home carries the short list; the whole picture comes when she enters a room, and again when
// what you say names something in it.

import { flowerKind, flowerVase, flowerWords } from "./flowers.ts";
import { ROOM_KINDS, ROOM_NOTE_MAX, type RoomKind } from "./study.ts";

export interface RoomThing {
    /** In the short list (none: only in the whole picture; 「{flower}」: the flowers on her dressing table) */
    short?: string;
    /**
     * In the whole picture: where it is and what it is like (「{flower}」: her flowers, 「{vase}」: the vase they stand
     * in, 「{picked}」: who picked them and why)
     */
    more: string;
    /**
     * Object names in the build script that mean it is there (a name, or the start of one before 「_」 or 「.」: 床头柜
     * is 床头柜_左 and 床头柜_右); none: always there
     */
    from: string[];
    /** Said in a message, these bring the whole picture up (besides the words of `short`) */
    keys?: string[];
    /** Only when the room file lists it (added to the build script later: an older file of the room has none) */
    listedOnly?: boolean;
}

export interface RoomAbout {
    /** Its build script's room (the room file's name): an older file of it has no list of its things, but has all of these */
    names: string[];
    /** How it is laid out, in a sentence or two */
    layout: string;
    things: RoomThing[];
    /** Named objects of the build script not worth telling her (walls, the parts of something already told) */
    quiet: string[];
}

export const ROOM_ABOUT: Record<RoomKind, RoomAbout> = {
    study: {
        names: ["弗洛洛的书房"],
        layout: "从门口看：你的书桌靠着左墙，桌尾对着后墙那扇很深的窗；窗右边靠墙一只雕花五斗柜，右边墙角一整面书架，屋子中间偏右是读书用的扶手椅和茶几；门在前墙右边。",
        things: [
            {
                short: "你的书桌",
                more: "书桌是胡桃木的，绿色皮面：桌上一盏油灯、一排旧书和一本皮面本子，摊着乐谱和你的本子，还有你的笔和茶杯；书桌前是你的椅子，脚下铺着酒红色的旧地毯",
                from: ["书桌_desk", "椅子", "油灯", "书_一排", "皮本子", "笔", "书"],
                keys: ["书桌", "油灯", "本子", "乐谱", "谱子", "茶杯", "椅子"]
            },
            { short: "桌角一瓶红色彼岸花", more: "桌角的瓷瓶里插着几枝红色彼岸花，是你的花", from: ["花瓶"], keys: ["彼岸花"] },
            { more: "书桌上方的墙上挂着一面镜子和一幅风景画", from: ["镜子", "画_风景"], keys: ["镜子", "风景画"] },
            { more: "窗台上有一小盆多肉和一支蜡烛，夜里点着", from: ["多肉", "窗台蜡烛"], keys: ["窗台", "窗外", "多肉", "蜡烛"] },
            {
                short: "五斗柜上的留声机",
                more: "窗右边的雕花五斗柜上放着一台铜喇叭留声机、一座烛台和一座小座钟，柜子上方挂着一幅肖像画",
                from: ["柜子", "留声机", "烛台", "座钟", "画_肖像"],
                keys: ["留声机", "唱片", "柜子", "座钟", "烛台", "肖像"]
            },
            {
                short: "一整面书架",
                more: "右边墙角是顶到天花板的胡桃木书架，塞满了旧皮面书，顶上一尊大理石半身像，架子上还有一只铜瓶",
                from: ["bc_side0", "半身像", "铜瓶"],
                keys: ["书架", "半身像", "铜瓶"]
            },
            { short: "扶手椅和茶几", more: "书架前一把绿色扶手椅，旁边高脚茶几上摆着茶具", from: ["扶手椅", "茶几", "茶具"], keys: ["扶手椅", "茶几", "茶具"] },
            { short: "小提琴架", more: "书架旁边立着一只小提琴架", from: ["琴架"], keys: ["琴架", "小提琴"] },
            { more: "琴架上放着你的小提琴和琴弓", from: ["小提琴", "violin", "琴弓"], keys: ["小提琴", "琴弓"], listedOnly: true },
            {
                more: "前墙角落一座落地钟，旁边一只哥特式矮柜，上面挂着一幅画；门开着，外面是点着灯的走廊",
                from: ["落地钟", "矮柜", "画_门边", "门"],
                keys: ["落地钟", "走廊"]
            }
        ],
        quiet: []
    },
    bedroom: {
        names: ["弗洛洛的卧室"],
        layout: "从门口看：四柱床的床头靠着后墙、在左边，两边各一只床头柜；后墙右边是窗，窗边有扶手椅和留声机；右墙是你的梳妆台；左墙靠门是衣柜。",
        things: [
            { short: "四柱床", more: "哥特式四柱床，床头上方挂着一幅画框很华丽的画，床尾下面铺着地毯", from: ["床", "画_床头"], keys: ["床上", "四柱床", "枕头", "被子"] },
            {
                short: "两只床头柜",
                more: "靠窗那只床头柜上有一盏油灯和一个闹钟；另一只上摞着几本书",
                from: ["床头柜", "床头灯", "闹钟", "床头书"],
                keys: ["床头柜", "油灯", "闹钟", "床头"]
            },
            { short: "床头一瓶红色彼岸花", more: "摞着书的那只床头柜上还有一只瓷瓶，插着几枝红色彼岸花，是你的花", from: ["花瓶"], keys: ["彼岸花"] },
            { more: "窗台上有一支蜡烛，夜里点着", from: ["窗台蜡烛"], keys: ["窗台", "窗外", "蜡烛"] },
            {
                short: "窗边的扶手椅和留声机",
                more: "窗边一把丝绒扶手椅朝着屋里，旁边小桌上一台铜喇叭留声机，放着一张黑胶唱片",
                from: ["扶手椅", "唱片机桌", "gram_box"],
                keys: ["扶手椅", "留声机", "唱片"]
            },
            {
                short: "梳妆台和椭圆镜",
                more: "右墙的梳妆台是你在卧室里的书桌：上方挂着椭圆镜，前面一只丝绒梳妆凳；桌上有你的乐谱本、笔、茶杯和一本书，一个小相框、一把木梳和一座黄铜烛台",
                from: ["梳妆台", "梳妆镜", "梳妆凳", "相框", "梳子", "烛台"],
                keys: ["梳妆台", "镜子", "梳子", "相框", "梳妆凳"]
            },
            {
                short: "梳妆台上一瓶{flower}",
                more: "梳妆台镜子左边，一只{vase}里插着{flower}{picked}",
                from: ["花_"],
                keys: ["白花", "小花", "野花", "雏菊", "满天星", "花瓶", "插花", "换花"]
            },
            { short: "衣柜", more: "左墙靠门是一只高大的哥特式衣柜，衣柜旁边地上放着一盏提灯", from: ["衣柜", "提灯"], keys: ["衣柜", "提灯"] }
        ],
        quiet: ["枕头_家具"]
    },
    washroom: {
        names: ["弗洛洛的洗漱间"],
        layout: "从门口看：后墙左边角落是淋浴间，中间是窗，右边是洗手台；墙上半截白瓷砖、上半截墨绿色，地面是黑白大理石。",
        things: [
            {
                short: "磨砂玻璃的淋浴间",
                more: "淋浴间在左边角落，黄铜框的磨砂玻璃门关着，从外面只看得到模糊的影子",
                from: ["淋浴", "磨砂_门"],
                keys: ["淋浴", "洗澡", "花洒"]
            },
            {
                short: "洗手台和椭圆镜",
                more: "胡桃木洗手台，大理石台面上立着瓷面盆和黄铜龙头，上方挂着椭圆镜，两边各一盏壁灯；台上有你的漱口杯和牙刷、一罐护手霜和一座烛台，旁边挂着一条手巾",
                from: ["洗手台", "镜子", "刷牙杯", "牙刷", "护手霜", "烛台", "手巾"],
                keys: ["洗手台", "镜子", "牙刷", "护手霜", "面盆", "手巾"]
            },
            { more: "窗台上有一支蜡烛和一小盆绿植", from: ["窗台蜡烛", "盆栽"], keys: ["窗台", "窗外", "盆栽"] },
            { more: "左墙的黄铜毛巾杆上搭着一条大浴巾，淋浴间门前铺着地垫", from: ["浴巾"], keys: ["浴巾", "毛巾"] }
        ],
        quiet: []
    },
    deck: {
        names: ["弗洛洛的观景台"],
        layout: "屋顶平台：西边和北边是齐腰高的石栏杆，南边是房子的上一层，东边是楼梯间的门。",
        things: [
            {
                short: "石栏杆",
                more: "西边栏杆外是开阔的海，太阳从那边落下；北边隔着海湾是小城",
                from: ["栏杆_西", "栏杆_北"],
                keys: ["栏杆", "大海", "海边", "海面", "看海", "日落"]
            },
            {
                short: "长椅和小桌",
                more: "北边栏杆前一张长椅，旁边小桌上有茶具、一本书和一盏灯笼",
                from: ["长椅", "小桌_面", "茶具", "灯笼"],
                keys: ["长椅", "小桌", "茶具", "灯笼"]
            },
            { short: "一盆柠檬树", more: "一棵种在陶盆里的柠檬树，结着柠檬；墙边还有几盆绿植", from: ["柠檬树", "柠檬树盆", "盆栽"], keys: ["柠檬", "盆栽"] },
            { short: "头顶的串灯", more: "头顶拉着一串小灯泡，夜里亮着", from: ["串灯"], keys: ["串灯", "灯泡"] },
            { more: "远处：北边小城有钟楼、教堂的圆顶和港口，西北的岬角上有座灯塔", from: ["景_"], keys: ["灯塔", "钟楼", "教堂", "港口", "小城"] }
        ],
        quiet: ["地面", "上层_南", "房子_下", "楼梯间_东", "檐口", "门", "门框", "小桌_腿", "小桌_框", "灯杆", "角球", "角球座", "灯笼_墩", "灯笼_火"]
    }
};

/** What the room tells her (sent from the room's page with the place) */
export interface RoomView {
    kind: RoomKind;
    /** The room file's name */
    name: string;
    /**
     * The objects in the room file (study.json `things`); null: an older file of one of her own rooms (all of its
     * description holds)
     */
    things: string[] | null;
    /** The flowers on her dressing table now (an object name: 花_雏菊 …); null: none */
    flower: string | null;
    /** Every bunch her dressing table can have (object names: she picks which; shared/flowers.ts) */
    flowers?: string[];
    /**
     * Who picked the flowers there now, from her memory (filled in by the chat core, never sent by a page): her pick
     * (`kind`, why, how long ago); null: she has not picked yet
     */
    flowerPick?: { kind: string; why: string; ago: string } | null;
    /** What she does here (her activities, in words) */
    canDo: string[];
    /** What you wrote for her about this room (its settings) */
    note: string;
}

/**
 * What a room's page tells her it has: its file's list of objects; for an older file, null (all of it) when it is one
 * of her own rooms, else only the things drawn live in it (`props`: 杯子, 花_雏菊 …)
 */
export function roomThings(kind: RoomKind, name: string, listed: string[] | undefined, props: string[]): string[] | null {
    if (listed) return listed;
    return ROOM_ABOUT[kind]?.names.includes(name) ? null : props;
}

const strs = (v: unknown, max: number): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && !!x).slice(0, max) : []);

/** A room view as a page sent it (checked: it comes over IPC); null when it is not one */
export function validRoom(raw: unknown): RoomView | null {
    if (!raw || typeof raw !== "object") return null;
    const r = raw as Record<string, unknown>;
    const kind = r["kind"];
    if (typeof kind !== "string" || !Object.hasOwn(ROOM_KINDS, kind)) return null;
    return {
        kind: kind as RoomKind,
        name: typeof r["name"] === "string" ? r["name"].slice(0, 60) : "",
        things: r["things"] === null ? null : strs(r["things"], 2000),
        flower: typeof r["flower"] === "string" ? r["flower"].slice(0, 40) : null,
        ...(Array.isArray(r["flowers"]) ? { flowers: strs(r["flowers"], 12).map((s) => s.slice(0, 40)) } : {}),
        canDo: strs(r["canDo"], 40).map((s) => s.slice(0, 20)),
        note: typeof r["note"] === "string" ? r["note"].slice(0, ROOM_NOTE_MAX) : ""
    };
}

/** Her other rooms as a page sent them (checked: they come over IPC); null when there are none */
export function validElsewhere(raw: unknown): { label: string; canDo: string[] }[] | null {
    if (!Array.isArray(raw)) return null;
    const out: { label: string; canDo: string[] }[] = [];
    for (const r of raw.slice(0, 12)) {
        if (!r || typeof r !== "object") continue;
        const o = r as Record<string, unknown>;
        const label = typeof o["label"] === "string" ? o["label"].trim().slice(0, 30) : "";
        if (label && !out.some((x) => x.label === label)) out.push({ label, canDo: strs(o["canDo"], 12).map((s) => s.slice(0, 20)) });
    }
    return out.length ? out : null;
}

/**
 * Her other rooms, every message (she picks where she is herself): where she might go, and what she does in each,
 * by the names 「去=…」 and 「做=…」 take (the rule for going or not is in her rules)
 */
export function elsewhereLine(list: readonly { label: string; canDo: readonly string[] }[]): string {
    if (!list.length) return "";
    const rooms = list.map((r) => (r.canDo.length ? `${r.label}（${r.canDo.join("、")}）` : r.label));
    return `家里别的地方：${rooms.join("；")}。想去、或答应对方去，在标签里写「去=地方」，到那儿做什么再加「做=名字」。`;
}

/** An object name, or one that starts with it before 「_」 or 「.」 */
export const namedBy = (name: string, from: string): boolean =>
    name === from || (from.endsWith("_") ? name.startsWith(from) : name.startsWith(`${from}_`) || name.startsWith(`${from}.`));

/** The things of a room that are really in it */
export function thingsIn(v: Pick<RoomView, "kind" | "things">): RoomThing[] {
    const about = ROOM_ABOUT[v.kind];
    if (!about) return [];
    const things = v.things;
    if (things === null) return about.things.filter((t) => !t.listedOnly);
    return about.things.filter((t) => !t.from.length || t.from.some((f) => things.some((n) => namedBy(n, f))));
}

const flowersOf = (name: string | null): string => {
    const k = name ? flowerKind(name) : "";
    return k ? flowerWords(k) : "白色小野花";
};

/** Who put her flowers in, in words: she did (and why), she has picked others to put in next, or not yet */
function pickedWords(v: Pick<RoomView, "flower" | "flowers" | "flowerPick">): string {
    const shown = v.flower ? flowerKind(v.flower) : "";
    const kinds = (v.flowers ?? []).map(flowerKind);
    const p = v.flowerPick;
    const why = p?.why ? `：${p.why}` : "";
    if (p && p.kind === shown) return `，是你${p.ago}自己挑的${why}`;
    if (p) return `；你${p.ago}已经挑好要换成${flowerWords(p.kind)}${why}，还没换上`;
    return `；插什么花由你自己挑${kinds.length > 1 ? `（能插的有${kinds.map(flowerWords).join("、")}）` : ""}，你还没挑过，这瓶是先摆上的`;
}

/** A thing's words with her flowers in them */
const withFlowers = (text: string, v: RoomView): string =>
    text
        .replace("{flower}", flowersOf(v.flower))
        .replace("{vase}", flowerVase(v.flower ? flowerKind(v.flower) : ""))
        .replace("{picked}", () => pickedWords(v));
const roomLabel = (v: Pick<RoomView, "name" | "kind">): string => v.name || v.kind;

/** Every message from the room: what is in it, in a line (empty: nothing known) */
export function roomShort(v: RoomView): string {
    const shorts = thingsIn(v)
        .map((t) => (t.short ? withFlowers(t.short, v) : undefined))
        .filter((s): s is string => !!s);
    if (!shorts.length) return "";
    return `「${roomLabel(v)}」里有：${shorts.join("、")}。`;
}

/**
 * What she does in this room, by the names 「做=…」 takes (with every message while she is in it: the names have
 * to be at hand when she decides to go and do one)
 */
export function roomCanDo(v: Pick<RoomView, "canDo">): string {
    return v.canDo.length ? `你在这里会做的事：${v.canDo.join("、")}（平时由程序安排；想现在就去做，在标签里写「做=名字」）。` : "";
}

/** The whole picture: where everything is, what she does here, and what you wrote for her */
export function roomDetail(v: RoomView): string[] {
    const about = ROOM_ABOUT[v.kind];
    const things = thingsIn(v);
    const lines: string[] = [];
    if (about && things.length) {
        const more = things.map((t) => withFlowers(t.more, v));
        // the layout is the build script's: for its own room only, not for one of yours
        const ours = v.things === null || about.names.includes(v.name);
        lines.push(`「${roomLabel(v)}」的样子（你家里真有的，都可以自然地提起）：${ours ? about.layout : ""}${more.join("；")}。`);
    }
    const can = roomCanDo(v);
    if (can) lines.push(can);
    const note = v.note.trim();
    if (note) lines.push(`对方写给你的、关于这个房间的话：${note}`);
    return lines;
}

/** A message that names something in the room (or the room itself) brings the whole picture up */
export function asksAboutRoom(v: Pick<RoomView, "kind" | "things">, text: string): boolean {
    if (!text) return false;
    if (/房间|屋里|屋子|周围|身边有什么|家里有什么|布置|摆设/.test(text)) return true;
    return thingsIn(v).some((t) => [...(t.keys ?? []), ...(t.short ? [t.short] : [])].some((k) => k.length >= 1 && text.includes(k)));
}
