// Her avatar and signature in the chat windows, which she picks herself.
//
// Web search can't look at pictures, so the program fetches the candidates and shows them to her: a few official
// pictures of her from the game's wiki on bilibili (they stay on this computer: the copyright is Kuro Games'),
// and a few openly licensed pictures from Wikimedia Commons of things she likes (flowers, violins, the night sky,
// paintings), with their authors and licences kept. She picks one (or none), says why, and says where to centre
// the cut; the program cuts a square (the windows show it round). Old avatars stay in 头像/, and you can lock it.
//
// When: the first time (she has none yet), when she says while reorganising memory that she wants a new one (at
// most once a week), and when you ask her (in the chat, or the button on her rights page).
// Her signature (the line beside her name) is written while reorganising memory, at most once a day.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import type { ChatModelId } from "../../shared/chat";
import type { AvatarInfo, LifeNotice, ProfileView } from "../../shared/life";
import { dayKey, type MemoryStore } from "../chat/memory";
import { characterText } from "../chat/prompt";
import type { ChatProvider, ContentPart } from "../chat/provider";
import { costOf, type UsageLedger } from "../chat/usage";

const DAY_MS = 24 * 3600_000;
/** She changes her avatar on her own at most this often */
const WISH_GAP_MS = 7 * DAY_MS;
/** After looking (and not finding one she likes, or failing), wait this long before looking again on her own */
const RETRY_MS = 6 * 3600_000;
/** Times a day you can ask her for a new one */
const ASKS_PER_DAY = 3;
const AVATAR_PX = 256;
/** Pictures are shown to her this big (long side) */
const PREVIEW_PX = 384;
const OFFICIAL_COUNT = 4;
const COMMONS_COUNT = 5;

export const AVATAR_DIR = "头像";
export const AVATAR_RECORD = "记录.json";
export const SIGNATURE_FILE = "我的签名.txt";

/** B站's 鸣潮 wiki (/mc there is Minecraft's) */
export const OFFICIAL_API = "https://wiki.biligame.com/wutheringwaves/api.php";
export const COMMONS_API = "https://commons.wikimedia.org/w/api.php";

/** Commons searches for things she likes (English finds far more there) */
export const COMMONS_QUERIES = [
    "violin",
    "Stradivarius violin",
    "red currants",
    "white lilies",
    "lily of the valley",
    "full moon night sky",
    "starry night sky",
    "candle flame dark",
    "music manuscript",
    "flower still life painting",
    "Fantin-Latour flowers",
    "pipe organ",
    "night city lights rain"
];

export interface AvatarCandidate {
    pool: "official" | "commons";
    title: string;
    page: string;
    /** A ~640 px version to download */
    url: string;
    width: number;
    height: number;
    author: string;
    license: string;
}

export interface WebFetcher {
    json(url: string): Promise<unknown>;
    /** A picture, at most a few MB */
    image(url: string): Promise<Buffer>;
}

export interface Crop {
    /** Centre of the cut, as fractions of the picture's width and height */
    cx: number;
    cy: number;
    /** 1 = the biggest square that fits; 2 = half that side; at most 4 */
    zoom: number;
}

export interface ImageTools {
    /** A JPEG at most `max` px on its long side, and the picture's own size; null when it can't be read */
    preview(data: Buffer, max: number): { jpeg: Buffer; width: number; height: number } | null;
    /** The square `crop` of a picture, as a `size` px PNG; null when it can't be read */
    square(data: Buffer, crop: Crop, size: number): Buffer | null;
}

// ---------- where pictures come from ----------

const query = (base: string, params: Record<string, string>): string => `${base}?${new URLSearchParams({ format: "json", formatversion: "2", ...params })}`;

/** The game wiki's files with her name in them (a MediaWiki file search: 角色 弗洛洛 立绘 / 头像 …), with a ~640 px version */
export function officialUrl(): string {
    return query(OFFICIAL_API, {
        action: "query",
        generator: "search",
        gsrsearch: "弗洛洛",
        gsrnamespace: "6",
        gsrlimit: "50",
        prop: "imageinfo",
        iiprop: "url|size|mime",
        iiurlwidth: "640"
    });
}

export function commonsUrl(search: string): string {
    return query(COMMONS_API, {
        action: "query",
        generator: "search",
        gsrsearch: `filetype:bitmap ${search}`,
        gsrnamespace: "6",
        gsrlimit: "20",
        prop: "imageinfo",
        iiprop: "url|size|mime|extmetadata",
        iiextmetadatafilter: "Artist|LicenseShortName",
        iiurlwidth: "640",
        origin: "*"
    });
}

const stripHtml = (s: unknown): string =>
    typeof s === "string"
        ? s
              .replace(/<[^>]*>/g, "")
              .replace(/&amp;/g, "&")
              .replace(/&quot;/g, '"')
              .replace(/&#0?39;/g, "'")
              .replace(/&nbsp;/g, " ")
              .replace(/\s+/g, " ")
              .trim()
              .slice(0, 80)
        : "";

/** "File:Foo bar.jpg" / "文件:弗洛洛-立绘.png" → "Foo bar" / "弗洛洛-立绘" */
export const fileTitle = (t: string): string => t.replace(/^[^:：]+[:：]/, "").replace(/\.[a-z0-9]+$/i, "");

/** Pictures in a MediaWiki API answer (formatversion 1 or 2) */
export function parseImagePages(json: unknown, pool: AvatarCandidate["pool"]): AvatarCandidate[] {
    const pagesRaw = (json as { query?: { pages?: unknown } } | null)?.query?.pages;
    const pages = Array.isArray(pagesRaw) ? pagesRaw : pagesRaw && typeof pagesRaw === "object" ? Object.values(pagesRaw) : [];
    const out: AvatarCandidate[] = [];
    for (const p of pages as { title?: string; imageinfo?: Record<string, unknown>[] }[]) {
        const info = p?.imageinfo?.[0];
        if (!info || typeof p.title !== "string") continue;
        const url = (info["thumburl"] ?? info["url"]) as unknown;
        const mime = String(info["mime"] ?? "");
        if (typeof url !== "string" || !/^https:\/\//.test(url) || !/^image\/(jpeg|png)$/.test(mime)) continue;
        const meta = (info["extmetadata"] ?? {}) as Record<string, { value?: unknown }>;
        out.push({
            pool,
            title: fileTitle(p.title),
            page: typeof info["descriptionurl"] === "string" ? info["descriptionurl"] : "",
            url,
            width: Number(info["width"]) || 0,
            height: Number(info["height"]) || 0,
            author: stripHtml(meta["Artist"]?.value) || (pool === "official" ? "库洛游戏" : ""),
            license: stripHtml(meta["LicenseShortName"]?.value) || (pool === "official" ? "官方图，只在这台电脑上用" : "")
        });
    }
    return out;
}

function shuffle<T>(items: T[], random: () => number): T[] {
    const a = [...items];
    for (let i = a.length - 1; i > 0; i--) {
        const j = Math.floor(random() * (i + 1));
        [a[i], a[j]] = [a[j]!, a[i]!];
    }
    return a;
}

const bigEnough = (c: AvatarCandidate): boolean => c.width >= 256 && c.height >= 256 && c.width / c.height <= 2.2 && c.height / c.width <= 2.2;

/** Her own pictures: big ones with her name in the file name, not icons; portraits and expressions first */
export function chooseOfficial(all: AvatarCandidate[], n: number, random: () => number): AvatarCandidate[] {
    const hers = all.filter((c) => c.title.includes("弗洛洛") && bigEnough(c) && !/图标|icon|技能|武器|材料|突破|命座|共鸣链|按钮/i.test(c.title));
    const good = hers.filter((c) => /立绘|头像|表情|卡面|形象|半身|全身/.test(c.title));
    const rest = hers.filter((c) => !good.includes(c));
    return [...shuffle(good, random), ...shuffle(rest, random)].slice(0, n);
}

/** Commons pictures that can work as an avatar: big enough, not too long or wide, nothing unsuitable */
export function chooseCommons(all: AvatarCandidate[], n: number, random: () => number): AvatarCandidate[] {
    const ok = all.filter((c) => bigEnough(c) && !/nude|naked|nsfw|erotic|sex|porn|裸/i.test(c.title));
    return shuffle(ok, random).slice(0, n);
}

/** The square cut, in pixels, clamped inside the picture */
export function cropBox(width: number, height: number, crop: Crop): { x: number; y: number; side: number } {
    const zoom = Number.isFinite(crop.zoom) ? Math.min(4, Math.max(1, crop.zoom)) : 1;
    const side = Math.max(1, Math.floor(Math.min(width, height) / zoom));
    const clamp01 = (v: number): number => (Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0.5);
    const x = Math.round(Math.min(width - side, Math.max(0, clamp01(crop.cx) * width - side / 2)));
    const y = Math.round(Math.min(height - side, Math.max(0, clamp01(crop.cy) * height - side / 2)));
    return { x, y, side };
}

// ---------- her pick ----------

export const PICK_SCHEMA = {
    type: "object",
    properties: {
        choice: { type: "integer", description: "选中的图的编号；都不喜欢就填 0" },
        reason: { type: "string", description: "为什么选它（或为什么都不要），一句话" },
        center_x: { type: "number", description: "头像以图上哪一点为中心：横向，0 到 1，从左算" },
        center_y: { type: "number", description: "纵向，0 到 1，从上算" },
        zoom: { type: "number", description: "1 = 取能放下的最大正方形，2 = 一半大小，最大 4" }
    },
    required: ["choice", "reason", "center_x", "center_y", "zoom"],
    additionalProperties: false
} as const;

export interface Pick {
    choice: number;
    reason: string;
    center_x: number;
    center_y: number;
    zoom: number;
}

export type PickReason = "first" | "wish" | "asked";

function pickInstructions(current: AvatarInfo | null, why: PickReason, wish: string | null): string {
    const now = current ? `现在是你之前挑的「${current.title}」` : "现在只是一个「弗」字";
    const reason =
        why === "asked" ? "对方请你换一个。" : why === "wish" ? `你之前说想换头像${wish ? `：${wish}` : ""}。` : "你还没有自己的头像。";
    return `# 现在要做的事：挑一个头像
聊天窗口里你名字旁边有一个圆形的头像，${now}。${reason}
下面是程序替你找来的几张图：有的是你自己的官方图，有的是开放图库里的花、乐器、夜景、名画。按 JSON 输出：
1. choice：选中的图的编号；都不喜欢就填 0，保持现在的样子。
2. reason：为什么选它（或为什么都不要），用你的口吻一句话，不超过 40 字。
3. center_x、center_y：头像以图上哪一点为中心（0 到 1，从左上角算，0.5 是正中）。是人物就对准脸。
4. zoom：放大多少。1 = 取能放下的最大正方形，2 = 只取一半大小，最大 4。
头像会裁成圆形，显示得很小，挑一眼就看得清的。不合适放在聊天窗口里的图不要选。`;
}

// ---------- the keeper ----------

interface Record_ {
    current: AvatarInfo | null;
    history: AvatarInfo[];
}

interface SavedState {
    /** The day her signature last changed */
    signatureDay: string | null;
    /** She said she wants a new avatar */
    wish: { reason: string; at: string } | null;
    /** You asked for a new one */
    asked: boolean;
    asks: { day: string; count: number } | null;
    /** When she last looked at pictures on her own */
    lastTryAt: number | null;
    /** A new avatar she hasn't mentioned yet */
    mention: { title: string; reason: string } | null;
}

export interface AvatarDeps {
    memory: MemoryStore;
    /** avatar-state.json, or null in tests */
    statePath: string | null;
    fetcher: WebFetcher;
    images: ImageTools;
    getProvider: () => ChatProvider | null;
    /** Her chat model looks at the pictures */
    chatModel: () => ChatModelId;
    ledger: UsageLedger;
    /** Room left in today's spending */
    canSpend: () => boolean;
    locked: () => boolean;
    logEvent: (text: string) => void;
    notice: (n: LifeNotice) => void;
    changed: () => void;
    log?: (message: string) => void;
    now?: () => Date;
    random?: () => number;
}

export class AvatarKeeper {
    private state: SavedState;
    private picking: Promise<string> | null = null;
    private readonly now: () => Date;
    private readonly random: () => number;

    constructor(private readonly deps: AvatarDeps) {
        this.now = deps.now ?? (() => new Date());
        this.random = deps.random ?? Math.random;
        let saved: Partial<SavedState> = {};
        if (deps.statePath) {
            try {
                saved = JSON.parse(readFileSync(deps.statePath, "utf8")) as Partial<SavedState>;
            } catch {
                saved = {};
            }
        }
        this.state = { signatureDay: null, wish: null, asked: false, asks: null, lastTryAt: null, mention: null, ...saved };
    }

    private get dir(): string {
        return join(this.deps.memory.dir, AVATAR_DIR);
    }

    private readRecord(): Record_ {
        try {
            const r = JSON.parse(readFileSync(join(this.dir, AVATAR_RECORD), "utf8")) as Partial<Record_>;
            return { current: r.current ?? null, history: Array.isArray(r.history) ? r.history : [] };
        } catch {
            return { current: null, history: [] };
        }
    }

    private writeRecord(r: Record_): void {
        mkdirSync(this.dir, { recursive: true });
        writeFileSync(join(this.dir, AVATAR_RECORD), JSON.stringify(r, null, 2), "utf8");
    }

    private dataUrl(file: string): string | null {
        try {
            return `data:image/png;base64,${readFileSync(join(this.dir, file)).toString("base64")}`;
        } catch {
            return null;
        }
    }

    // ---------- what the windows show ----------

    signature(): string | null {
        try {
            const text = readFileSync(join(this.deps.memory.dir, SIGNATURE_FILE), "utf8").replace(/\s+/g, " ").trim();
            return text ? Array.from(text).slice(0, 30).join("") : null;
        } catch {
            return null;
        }
    }

    view(): ProfileView {
        const r = this.readRecord();
        const current = r.current && existsSync(join(this.dir, r.current.file)) ? r.current : null;
        return {
            avatar: current ? this.dataUrl(current.file) : null,
            info: current,
            signature: this.signature(),
            previous: r.history
                .filter((h) => h.file !== current?.file)
                .slice(0, 8)
                .map((h) => ({ file: h.file, src: this.dataUrl(h.file) ?? "", title: h.title, at: h.at }))
                .filter((h) => h.src),
            locked: this.deps.locked(),
            picking: !!this.picking
        };
    }

    /** A line for her next message: she just changed her avatar (said once) */
    context(): string[] {
        const m = this.state.mention;
        if (!m) return [];
        this.state.mention = null;
        this.save();
        return [`你刚换了新头像：「${m.title}」，你挑它是因为：${m.reason}。可以顺口提一句，不提也行。`];
    }

    // ---------- what she decided while reorganising memory ----------

    applyConsolidation(extras: { signature: string; avatarWish: string }): void {
        const today = dayKey(this.now());
        const sig = extras.signature.trim();
        if (sig && sig !== this.signature() && this.state.signatureDay !== today) {
            writeFileSync(join(this.deps.memory.dir, SIGNATURE_FILE), `${sig}\n`, "utf8");
            this.state.signatureDay = today;
            this.deps.log?.(`[头像] 她换了签名：${sig}`);
            this.deps.changed();
        }
        if (extras.avatarWish.trim() && !this.deps.locked()) {
            this.state.wish = { reason: extras.avatarWish.trim(), at: this.now().toISOString() };
            this.deps.log?.(`[头像] 她想换头像：${extras.avatarWish.trim()}`);
        }
        this.save();
    }

    /** You asked for a new one (in the chat, or the button). False when locked or asked too often today */
    request(): boolean {
        if (this.deps.locked()) return false;
        const today = dayKey(this.now());
        const asks = this.state.asks?.day === today ? this.state.asks.count : 0;
        if (asks >= ASKS_PER_DAY) return false;
        this.state.asks = { day: today, count: asks + 1 };
        this.state.asked = true;
        this.save();
        return true;
    }

    /** Why she would look at pictures now, or null */
    due(): PickReason | null {
        if (this.deps.locked() || this.picking) return null;
        if (this.state.asked) return "asked";
        const now = this.now().getTime();
        if (this.state.lastTryAt !== null && now - this.state.lastTryAt < RETRY_MS) return null;
        const r = this.readRecord();
        if (!r.current) return "first";
        if (this.state.wish && now - Date.parse(r.current.at) >= WISH_GAP_MS) return "wish";
        return null;
    }

    /** Called every 30 seconds: looks at pictures when it is time */
    tick(): void {
        const why = this.due();
        if (!why || !this.deps.getProvider() || !this.deps.canSpend()) return;
        void this.pick(why);
    }

    /** Looks at candidates and maybe changes the avatar. Resolves to what happened, in plain words */
    pick(why: PickReason): Promise<string> {
        if (this.picking) return this.picking;
        this.picking = this.run(why)
            .catch((err: unknown) => {
                this.deps.log?.(`[头像] 出错：${(err as Error).message}`);
                return `出错了：${(err as Error).message}`;
            })
            .finally(() => {
                this.picking = null;
                this.deps.changed();
            });
        this.deps.changed();
        return this.picking;
    }

    private async run(why: PickReason): Promise<string> {
        const provider = this.deps.getProvider();
        if (!provider) return "还没有填 API 密钥";
        this.state.lastTryAt = this.now().getTime();
        if (why === "asked") this.state.asked = false;
        this.save();

        const candidates = await this.candidates();
        const shown: { c: AvatarCandidate; data: Buffer; width: number; height: number; jpeg: Buffer }[] = [];
        for (const c of candidates) {
            try {
                const data = await this.deps.fetcher.image(c.url);
                const p = this.deps.images.preview(data, PREVIEW_PX);
                if (p) shown.push({ c, data, width: p.width, height: p.height, jpeg: p.jpeg });
            } catch (err) {
                this.deps.log?.(`[头像] 取图失败（${c.title}）：${(err as Error).message}`);
            }
        }
        if (shown.length < 2) return "没找到足够的图";

        const record = this.readRecord();
        const memory = this.deps.memory;
        const system = [
            characterText(memory.readPersona(), memory.readPastOverview()),
            "",
            "<relationship>",
            memory.readRelationship().trim(),
            "</relationship>",
            "",
            pickInstructions(record.current, why, this.state.wish?.reason ?? null)
        ].join("\n");
        const content: ContentPart[] = [{ type: "text", text: `一共 ${shown.length} 张：` }];
        shown.forEach((s, i) => {
            const from = s.c.pool === "official" ? "你自己的官方图" : `开放图库：${s.c.title}`;
            content.push({ type: "text", text: `图 ${i + 1}（${from}）` }, { type: "image", source: { type: "base64", media_type: "image/jpeg", data: s.jpeg.toString("base64") } });
        });
        const model = this.deps.chatModel();
        const { value, usage } = await provider.json<Pick>({
            model,
            system: [{ type: "text", text: system }],
            messages: [{ role: "user", content }],
            schema: PICK_SCHEMA as unknown as Record<string, unknown>
        });
        this.deps.ledger.add(costOf(model, usage));
        const reason = Array.from(String(value.reason ?? "").replace(/\s+/g, " ").trim()).slice(0, 60).join("");
        const n = Number.isInteger(value.choice) ? value.choice : 0;
        if (n < 1 || n > shown.length) {
            if (why !== "first") this.deps.logEvent(`看了 ${shown.length} 张图想换头像，都不喜欢，没换${reason ? `：${reason}` : ""}。`);
            this.deps.log?.(`[头像] 她看了 ${shown.length} 张，没选${reason ? `：${reason}` : ""}`);
            if (why === "wish") this.state.wish = null;
            this.save();
            return `她看了 ${shown.length} 张，都没选${reason ? `：${reason}` : ""}`;
        }
        const chosen = shown[n - 1]!;
        const png = this.deps.images.square(chosen.data, { cx: value.center_x, cy: value.center_y, zoom: value.zoom }, AVATAR_PX);
        if (!png) return "裁图失败";

        const day = dayKey(this.now());
        mkdirSync(this.dir, { recursive: true });
        let file = `${day}.png`;
        for (let i = 2; existsSync(join(this.dir, file)); i++) file = `${day}-${i}.png`;
        writeFileSync(join(this.dir, file), png);
        const info: AvatarInfo = {
            file,
            title: chosen.c.title,
            pool: chosen.c.pool,
            page: chosen.c.page,
            author: chosen.c.author,
            license: chosen.c.license,
            reason,
            at: this.now().toISOString()
        };
        this.writeRecord({ current: info, history: [info, ...record.history.filter((h) => h.file !== file)].slice(0, 50) });
        this.state.wish = null;
        this.state.mention = { title: info.title, reason };
        this.save();
        this.deps.logEvent(`换了新头像：「${info.title}」${reason ? `（${reason}）` : ""}。`);
        this.deps.notice({ kind: "avatar", text: `弗洛洛换了新头像${reason ? `：${reason}` : "。"}`, level: "say" });
        this.deps.log?.(`[头像] 换成了「${info.title}」`);
        return `换成了「${info.title}」`;
    }

    /** A few pictures of her and a few of things she likes; whichever pool fails, the other gives more */
    private async candidates(): Promise<AvatarCandidate[]> {
        let official: AvatarCandidate[] = [];
        try {
            official = chooseOfficial(parseImagePages(await this.deps.fetcher.json(officialUrl()), "official"), OFFICIAL_COUNT, this.random);
        } catch (err) {
            this.deps.log?.(`[头像] 读 wiki 失败：${(err as Error).message}`);
        }
        const want = OFFICIAL_COUNT + COMMONS_COUNT - official.length;
        const queries = shuffle(COMMONS_QUERIES, this.random).slice(0, want > COMMONS_COUNT ? 3 : 2);
        const commons: AvatarCandidate[] = [];
        for (const q of queries) {
            try {
                const found = chooseCommons(parseImagePages(await this.deps.fetcher.json(commonsUrl(q)), "commons"), Math.ceil(want / queries.length), this.random);
                for (const c of found) if (!commons.some((x) => x.url === c.url)) commons.push(c);
            } catch (err) {
                this.deps.log?.(`[头像] 读 Wikimedia Commons 失败（${q}）：${(err as Error).message}`);
            }
        }
        return [...official, ...commons.slice(0, want)];
    }

    /** You switched back to one of her earlier avatars on the rights page */
    useOld(file: string): boolean {
        const r = this.readRecord();
        const old = r.history.find((h) => h.file === file);
        if (!old || !existsSync(join(this.dir, old.file))) return false;
        this.writeRecord({ current: old, history: [old, ...r.history.filter((h) => h.file !== file)] });
        this.deps.logEvent(`对方把你的头像换回了以前的「${old.title}」。`);
        this.deps.changed();
        return true;
    }

    /** For tests */
    get current(): Promise<string> | null {
        return this.picking;
    }

    private save(): void {
        if (!this.deps.statePath) return;
        try {
            writeFileSync(this.deps.statePath, JSON.stringify(this.state, null, 2), "utf8");
        } catch (err) {
            this.deps.log?.(`[头像] 保存状态失败：${(err as Error).message}`);
        }
    }
}
