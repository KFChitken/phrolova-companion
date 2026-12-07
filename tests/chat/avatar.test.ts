import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import type { LifeNotice } from "../../src/shared/life";
import { MemoryStore } from "../../src/main/chat/memory";
import { FakeProvider } from "../../src/main/chat/provider";
import { UsageLedger } from "../../src/main/chat/usage";
import {
    AVATAR_DIR,
    AVATAR_RECORD,
    AvatarKeeper,
    chooseCommons,
    chooseOfficial,
    COMMONS_API,
    commonsUrl,
    cropBox,
    type ImageTools,
    OFFICIAL_API,
    officialUrl,
    parseImagePages,
    SIGNATURE_FILE,
    type WebFetcher
} from "../../src/main/life/avatar";

const info = (thumb: string, extra: Record<string, unknown> = {}) => ({ thumburl: thumb, url: thumb, descriptionurl: `${thumb}/page`, width: 1200, height: 900, mime: "image/png", ...extra });

describe("where her avatar pictures come from", () => {
    it("asks the wiki for the pictures on her page, and Commons for things she likes", () => {
        const o = new URL(officialUrl());
        expect(`${o.origin}${o.pathname}`).toBe(OFFICIAL_API);
        expect(OFFICIAL_API).toBe("https://wiki.biligame.com/wutheringwaves/api.php"); // /mc is Minecraft's
        expect(o.searchParams.get("generator")).toBe("search");
        expect(o.searchParams.get("gsrsearch")).toBe("弗洛洛");
        expect(o.searchParams.get("gsrnamespace")).toBe("6");
        const c = new URL(commonsUrl("white lilies"));
        expect(`${c.origin}${c.pathname}`).toBe(COMMONS_API);
        expect(c.searchParams.get("gsrsearch")).toBe("filetype:bitmap white lilies");
        expect(c.searchParams.get("gsrnamespace")).toBe("6");
    });

    it("reads MediaWiki answers in either format, with authors and licences", () => {
        const v2 = {
            query: {
                pages: [
                    { title: "File:White lilies.jpg", imageinfo: [info("https://upload.example/a.jpg", { mime: "image/jpeg", extmetadata: { Artist: { value: "<a href='/u/x'>Jane &amp; Co</a>" }, LicenseShortName: { value: "CC BY-SA 4.0" } } })] },
                    { title: "File:Animated.gif", imageinfo: [info("https://upload.example/b.gif", { mime: "image/gif" })] },
                    { title: "File:No https.png", imageinfo: [info("http://upload.example/c.png")] },
                    { title: "File:Nothing.png" }
                ]
            }
        };
        expect(parseImagePages(v2, "commons")).toEqual([
            { pool: "commons", title: "White lilies", page: "https://upload.example/a.jpg/page", url: "https://upload.example/a.jpg", width: 1200, height: 900, author: "Jane & Co", license: "CC BY-SA 4.0" }
        ]);
        const v1 = { query: { pages: { "-1": { title: "文件:弗洛洛-立绘.png", imageinfo: [info("https://patchwiki.example/l.png")] } } } };
        expect(parseImagePages(v1, "official")[0]).toMatchObject({ title: "弗洛洛-立绘", author: "库洛游戏", license: "官方图，只在这台电脑上用" });
        expect(parseImagePages(null, "official")).toEqual([]);
    });

    it("picks pictures that can be an avatar", () => {
        const c = (title: string, w = 800, h = 800) => ({ pool: "official" as const, title, page: "", url: `https://x/${title}`, width: w, height: h, author: "", license: "" });
        const official = chooseOfficial([c("弗洛洛-技能图标"), c("弗洛洛-立绘"), c("其他角色-立绘"), c("弗洛洛-场景"), c("弗洛洛-头像", 120, 120), c("弗洛洛-表情")], 3, () => 0.5);
        expect(official.map((o) => o.title).slice(0, 2).sort()).toEqual(["弗洛洛-立绘", "弗洛洛-表情"]);
        expect(official.map((o) => o.title)).toContain("弗洛洛-场景");
        expect(official.map((o) => o.title)).not.toContain("弗洛洛-技能图标");
        expect(chooseCommons([c("Nude study"), c("Panorama", 4000, 600), c("Violin")], 5, () => 0.5).map((o) => o.title)).toEqual(["Violin"]);
    });

    it("the 鸣潮 wiki's own files: her portrait and her avatar, not the skill icons", () => {
        const file = (title: string, width: number, height: number) => ({ title: `文件:${title}.png`, imageinfo: [info(`https://patchwiki.biligame.com/images/wutheringwaves/${width}.png`, { width, height })] });
        const answer = {
            batchcomplete: true,
            query: {
                pages: [
                    file("角色 弗洛洛 立绘", 1622, 2078),
                    file("角色 弗洛洛 头像", 256, 256),
                    file("技能 弗洛洛 共鸣解放", 128, 128),
                    file("弗洛洛共鸣链1", 128, 128),
                    { title: "文件:角色 弗洛洛 珍贵之物 01.png" } // not uploaded yet: no imageinfo
                ]
            }
        };
        const picked = chooseOfficial(parseImagePages(answer, "official"), 4, () => 0.5);
        expect(picked.map((p) => p.title).sort()).toEqual(["角色 弗洛洛 头像", "角色 弗洛洛 立绘"]);
        expect(picked[0]!.license).toBe("官方图，只在这台电脑上用");
    });

    it("cuts a square around the point she chose, inside the picture", () => {
        expect(cropBox(1000, 600, { cx: 0.5, cy: 0.5, zoom: 1 })).toEqual({ x: 200, y: 0, side: 600 });
        expect(cropBox(1000, 600, { cx: 0.95, cy: 0.1, zoom: 2 })).toEqual({ x: 700, y: 0, side: 300 });
        expect(cropBox(1000, 600, { cx: Number.NaN, cy: 2, zoom: 99 })).toEqual({ x: 425, y: 450, side: 150 });
    });
});

function setup(opts: { locked?: boolean; officialFails?: boolean } = {}) {
    const dir = mkdtempSync(join(tmpdir(), "phrolova-avatar-"));
    const clock = { now: new Date("2026-12-07T10:00:00") };
    const memory = new MemoryStore(dir, "# 人设卡\n测试用的弗洛洛\n", () => clock.now);
    memory.ensure();
    const ledger = new UsageLedger(join(dir, "usage.json"), () => memory.today());
    const provider = new FakeProvider();
    const events: string[] = [];
    const notices: LifeNotice[] = [];
    const crops: unknown[] = [];
    let locked = opts.locked ?? false;
    const fetcher: WebFetcher = {
        async json(url) {
            if (url.startsWith(OFFICIAL_API)) {
                if (opts.officialFails) throw new Error("HTTP 403");
                return { query: { pages: [{ title: "文件:弗洛洛-立绘.png", imageinfo: [info("https://wiki/1.png")] }] } };
            }
            const q = new URL(url).searchParams.get("gsrsearch")!;
            return { query: { pages: [{ title: `File:${q}.jpg`, imageinfo: [info(`https://commons/${encodeURIComponent(q)}.jpg`, { mime: "image/jpeg" })] }] } };
        },
        async image(url) {
            return Buffer.from(`picture ${url}`);
        }
    };
    const images: ImageTools = {
        preview: (data) => ({ jpeg: Buffer.from(`small ${data}`), width: 1200, height: 900 }),
        square: (data, crop, size) => {
            crops.push({ data: String(data), crop, size });
            return Buffer.from("png");
        }
    };
    const keeper = new AvatarKeeper({
        memory,
        statePath: join(dir, "avatar-state.json"),
        fetcher,
        images,
        getProvider: () => provider,
        chatModel: () => "claude-sonnet-5-5",
        ledger,
        canSpend: () => true,
        locked: () => locked,
        logEvent: (t) => events.push(t),
        notice: (n) => notices.push(n),
        changed: () => undefined,
        now: () => clock.now,
        random: () => 0.3
    });
    return { dir, clock, memory, ledger, provider, events, notices, crops, keeper, lock: (v: boolean) => (locked = v) };
}

describe("her avatar", () => {
    it("the first time, she looks at pictures and picks one; it is cut and kept, and she mentions it once", async () => {
        const t = setup();
        expect(t.keeper.due()).toBe("first");
        t.provider.jsonReplies.push({ choice: 1, reason: "这张……还算像我。", center_x: 0.5, center_y: 0.3, zoom: 1.5 });
        expect(await t.keeper.pick("first")).toContain("弗洛洛-立绘");

        // she saw her own picture and some from Commons, each labelled
        const req = t.provider.requests[0]!;
        const parts = req.messages[0]!.content as unknown as { type: string; text?: string }[];
        expect(parts.filter((p) => p.type === "image").length).toBeGreaterThanOrEqual(3);
        expect(parts.find((p) => p.text?.startsWith("图 1"))?.text).toContain("官方图");
        expect(req.system[0]!.text).toContain("还只是一个「弗」字".slice(2));
        expect(t.crops[0]).toEqual({ data: "picture https://wiki/1.png", crop: { cx: 0.5, cy: 0.3, zoom: 1.5 }, size: 256 });

        const record = JSON.parse(readFileSync(join(t.dir, AVATAR_DIR, AVATAR_RECORD), "utf8"));
        expect(record.current).toMatchObject({ file: "2026-12-07.png", title: "弗洛洛-立绘", pool: "official", reason: "这张……还算像我。" });
        expect(existsSync(join(t.dir, AVATAR_DIR, "2026-12-07.png"))).toBe(true);
        expect(t.keeper.view()).toMatchObject({ avatar: `data:image/png;base64,${Buffer.from("png").toString("base64")}`, info: { title: "弗洛洛-立绘" }, previous: [] });
        expect(t.events[0]).toContain("换了新头像");
        expect(t.notices[0]).toMatchObject({ kind: "avatar", level: "say" });
        expect(t.keeper.context()[0]).toContain("你刚换了新头像");
        expect(t.keeper.context()).toEqual([]);
        expect(t.ledger.todayUsd()).toBeGreaterThan(0);
        // nothing more to do until she wants a change
        expect(t.keeper.due()).toBeNull();
    });

    it("a wish waits a week from the last change; you asking doesn't", async () => {
        const t = setup({ officialFails: true });
        t.provider.jsonReplies.push({ choice: 2, reason: "百合。", center_x: 0.5, center_y: 0.5, zoom: 1 });
        await t.keeper.pick("first"); // the wiki failed: Commons alone gives enough
        t.keeper.applyConsolidation({ signature: "", avatarWish: "看腻了" });
        t.clock.now = new Date("2026-12-10T10:00:00");
        expect(t.keeper.due()).toBeNull();
        t.clock.now = new Date("2026-12-14T11:00:00");
        expect(t.keeper.due()).toBe("wish");
        t.provider.jsonReplies.push({ choice: 0, reason: "都不太对。", center_x: 0.5, center_y: 0.5, zoom: 1 });
        expect(await t.keeper.pick("wish")).toContain("都没选");
        expect(t.events.at(-1)).toContain("都不喜欢");
        expect(t.keeper.due()).toBeNull(); // the wish is used up

        expect(t.keeper.request()).toBe(true);
        expect(t.keeper.due()).toBe("asked");
        expect(t.keeper.request()).toBe(true);
        expect(t.keeper.request()).toBe(true);
        expect(t.keeper.request()).toBe(false); // three times a day
    });

    it("locked: she doesn't change it, and you can switch back to an old one", async () => {
        const t = setup();
        t.provider.jsonReplies.push({ choice: 1, reason: "一", center_x: 0.5, center_y: 0.5, zoom: 1 }, { choice: 2, reason: "二", center_x: 0.5, center_y: 0.5, zoom: 1 });
        await t.keeper.pick("first");
        await t.keeper.pick("asked");
        const view = t.keeper.view();
        expect(view.info?.reason).toBe("二");
        expect(view.previous.map((p) => p.file)).toEqual(["2026-12-07.png"]);
        expect(t.keeper.useOld("2026-12-07.png")).toBe(true);
        expect(t.keeper.view().info?.reason).toBe("一");
        expect(t.keeper.useOld("../../etc/passwd")).toBe(false);

        t.lock(true);
        expect(t.keeper.request()).toBe(false);
        expect(t.keeper.due()).toBeNull();
        t.keeper.applyConsolidation({ signature: "", avatarWish: "想换" });
        expect(t.keeper.due()).toBeNull();
    });

    it("her signature changes at most once a day", () => {
        const t = setup();
        expect(t.keeper.signature()).toBeNull();
        t.keeper.applyConsolidation({ signature: "今日休止。", avatarWish: "" });
        expect(t.keeper.signature()).toBe("今日休止。");
        t.keeper.applyConsolidation({ signature: "又换了", avatarWish: "" });
        expect(t.keeper.signature()).toBe("今日休止。");
        t.clock.now = new Date("2026-12-08T10:00:00");
        t.keeper.applyConsolidation({ signature: "又换了", avatarWish: "" });
        expect(readFileSync(join(t.dir, SIGNATURE_FILE), "utf8").trim()).toBe("又换了");
        // you can write it yourself, too
        writeFileSync(join(t.dir, SIGNATURE_FILE), "  你写的  \n", "utf8");
        expect(t.keeper.view().signature).toBe("你写的");
    });
});
