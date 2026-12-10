// Watching a whole video: which pictures are kept, the stretches and notes, and a video file she watches by herself
// (the hidden page is played by hand here: what it would send comes straight to the handlers).
import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
    handlers: new Map<string, (...args: unknown[]) => void>(),
    wins: [] as { webContents: object; destroyed: boolean }[]
}));

vi.mock("electron", () => {
    class FakeWindow {
        webContents = { on: () => undefined };
        destroyed = false;
        constructor() {
            h.wins.push(this);
        }
        on(): void {}
        isDestroyed(): boolean {
            return this.destroyed;
        }
        destroy(): void {
            this.destroyed = true;
        }
    }
    return {
        BrowserWindow: FakeWindow,
        ipcMain: {
            on: (ch: string, fn: (...args: unknown[]) => void) => h.handlers.set(ch, fn),
            removeListener: (ch: string) => h.handlers.delete(ch)
        }
    };
});

import type { ProactiveCue } from "../../src/main/chat/prompt";
import { FakeProvider } from "../../src/main/chat/provider";
import type { TokenUsage } from "../../src/main/chat/usage";
import { FILE_SPEED, fileEstimate, fileUrl, FileWatch, isVideoFile } from "../../src/main/sense/fileview";
import { clock, FramePicker, NOTE_EST_USD, noteContent, notesForHer, NoteWriter, readNote, thinOut, Viewing } from "../../src/main/sense/viewing";
import { SCENE_GAP_MS, sceneDiff, STILL_KEEP_MS, THUMB_H, THUMB_W, thumbOf } from "../../src/shared/frames";

const MIN = 60_000;
const grey = (v: number): Uint8Array => new Uint8Array(THUMB_W * THUMB_H).fill(v);
const frame = (at: number) => ({ at, data: `F${at}`, mediaType: "image/jpeg" as const });

describe("which pictures are kept", () => {
    it("the grey copy and the difference between two pictures", () => {
        const bgra = new Uint8Array(THUMB_W * THUMB_H * 4).fill(200);
        expect(thumbOf(bgra)[0]).toBe(200);
        expect(sceneDiff(grey(0), grey(255))).toBe(1);
        expect(sceneDiff(grey(100), grey(100))).toBe(0);
    });

    it("one about every 10 seconds while it moves, one at each new scene, few of a still picture", () => {
        const p = new FramePicker();
        expect(p.consider(0, grey(100))).toBe(true);
        // a little movement: kept after 10 seconds
        expect(p.consider(5_000, grey(105))).toBe(false);
        expect(p.consider(10_000, grey(110))).toBe(true);
        // a new scene: kept right away (not twice within a few seconds)
        expect(p.consider(10_000 + SCENE_GAP_MS - 1, grey(200))).toBe(false);
        expect(p.consider(10_000 + SCENE_GAP_MS, grey(200))).toBe(true);
        // a still picture (paused, a slide): once a minute
        expect(p.consider(30_000, grey(200))).toBe(false);
        expect(p.consider(13_000 + STILL_KEEP_MS, grey(200))).toBe(true);
        p.reset();
        expect(p.consider(99_000, grey(200))).toBe(true);
    });
});

describe("stretches and notes", () => {
    it("collects pictures and words, cuts them into stretches, thins out too many pictures", () => {
        const v = new Viewing("Chrome 里「雨」这个网页", "together", 5 * MIN);
        expect(v.pending).toBe(false);
        for (let at = 0; at < 5 * MIN; at += 5_000) v.addFrame(frame(at));
        v.addLine({ at: 12_000, text: "  下雨了  " });
        v.addLine({ at: 13_000, text: "   " });
        expect(v.due(4 * MIN)).toBe(false);
        expect(v.due(5 * MIN)).toBe(true);
        const s = v.take(5 * MIN)!;
        expect(s.frames.length).toBe(36);
        expect(s.frames[0]!.at).toBe(0);
        expect(s.frames[35]!.at).toBe(5 * MIN - 5_000);
        expect(s.lines).toEqual([{ at: 12_000, text: "下雨了" }]);
        expect(v.pending).toBe(false);
        expect(v.take(6 * MIN)).toBeNull();
        // the next stretch starts where this one ended
        v.addFrame(frame(6 * MIN));
        expect(v.take(7 * MIN)!.from).toBe(5 * MIN);
        expect(thinOut([1, 2, 3], 5)).toEqual([1, 2, 3]);
    });

    it("a private window or a meeting drops what was collected since", () => {
        const v = new Viewing("x", "together", 5 * MIN);
        v.addFrame(frame(1_000));
        v.addFrame(frame(20_000));
        v.addLine({ at: 21_000, text: "银行卡号" });
        v.dropSince(15_000);
        const s = v.take(30_000)!;
        expect(s.frames.map((f) => f.at)).toEqual([1_000]);
        expect(s.lines).toEqual([]);
    });

    it("the message for the note-taker: times, pictures, words, the note before", () => {
        const parts = noteContent(
            { from: 0, to: 5 * MIN, frames: [frame(0), frame(10_000)], lines: [{ at: 65_000, text: "下雨了" }] },
            { title: "雨.mp4", kind: "file", previous: "开头是一条街。" }
        );
        const text = parts.map((p) => (p.type === "text" ? p.text : "[图]")).join("\n");
        expect(text).toContain("视频文件「雨.mp4」从 0:00 到 5:00");
        expect(text).toContain("[0:10]\n[图]");
        expect(text).toContain("[1:05] 下雨了");
        expect(text).toContain("开头是一条街。");
        expect(clock(3_723_000)).toBe("1:02:03");
        expect(readNote({ note: "x".repeat(900), moment: 3 }).note.length).toBeLessThan(510);
        expect(readNote(null)).toEqual({ note: "", moment: "" });
    });

    it("the cheap model writes the notes in order, each call is charged, and nothing is written past the day's cap", async () => {
        const provider = new FakeProvider({ jsonReplies: [{ note: "第一段。", moment: "她摔倒了" }, { note: "第二段。", moment: "" }, { summary: "合起来的笔记。" }] });
        const charged: [string, TokenUsage][] = [];
        let room = 1;
        const w = new NoteWriter({ provider: () => provider, model: () => "qwen3.7-flash", charge: (m, u) => (charged.push([m, u]), 0.001), room: () => room });
        const v = new Viewing("雨.mp4", "file", 5 * MIN);
        v.addFrame(frame(0));
        const first = w.write(v, v.take(5 * MIN)!);
        v.addLine({ at: 6 * MIN, text: "下雨了" });
        const second = w.write(v, v.take(10 * MIN)!);
        expect(await first).toEqual({ ok: true, note: { from: 0, to: 5 * MIN, text: "第一段。", moment: "她摔倒了" } });
        expect((await second).ok).toBe(true);
        expect(v.notes.map((n) => n.text)).toEqual(["第一段。", "第二段。"]);
        expect(provider.requests.map((r) => r.model)).toEqual(["qwen3.7-flash", "qwen3.7-flash"]);
        expect(charged.length).toBe(2);
        expect(await w.summary(v)).toBe("合起来的笔记。");
        expect(charged.length).toBe(3);
        // her lines: the newest notes, marked as the program's
        const lines = notesForHer(v).join("\n");
        expect(lines).toContain("<watching>");
        expect(lines).toContain("你在自己看对方给你的视频「雨.mp4」");
        expect(lines).toContain("第二段。");
        room = NOTE_EST_USD / 2;
        v.addFrame(frame(11 * MIN));
        expect(await w.write(v, v.take(12 * MIN)!)).toEqual({ ok: false, why: "今天看视频的花费到上限了" });
        // the summary without the model: the notes put together
        expect(await w.summary(v)).toBe("第一段。 第二段。");
    });
});

describe("a video file she watches by herself", () => {
    afterEach(() => {
        h.handlers.clear();
        h.wins.length = 0;
    });

    /** 1 s of loud sound and 1 s of quiet, as the page sends it (16 kHz, 16-bit) */
    function speech(): ArrayBuffer {
        const pcm = new Int16Array(32_000);
        for (let i = 0; i < 16_000; i++) pcm[i] = i % 2 ? 3000 : -3000;
        return pcm.buffer;
    }

    function setup(opts: { room?: number; recognise?: "not_ready" } = {}) {
        const dir = mkdtempSync(join(tmpdir(), "phrolova-watch-"));
        const path = join(dir, "雨 1.mp4");
        writeFileSync(path, "not really a video");
        const provider = new FakeProvider({ jsonReplies: [{ note: "一个女生在雨里跑。", moment: "她摔倒了" }, { note: "她站起来接着跑。", moment: "" }, { summary: "一个女生在雨里跑，摔倒又站起来。" }] });
        const writer = new NoteWriter({ provider: () => provider, model: () => "claude-haiku-5-5", charge: () => 0.001, room: () => opts.room ?? 1 });
        const notices: string[] = [];
        const events: [string, string | undefined][] = [];
        const cues: ProactiveCue[] = [];
        const loaded: { page: string; hash: string }[] = [];
        let changed = 0;
        const files = new FileWatch({
            fake: true,
            preload: "preload.js",
            loadPage: (_w, page, hash) => loaded.push({ page, hash }),
            recognise: async () => (opts.recognise ?? { text: "下雨了，快跑", lang: "zh", event: null }),
            writer,
            room: () => opts.room ?? 1,
            changed: () => changed++,
            notice: (t) => notices.push(t),
            logEvent: (t, k) => events.push([t, k]),
            speak: (cue) => (cues.push(cue), 1),
            busy: () => false
        });
        const send = (ch: string, ...args: unknown[]): void => h.handlers.get(ch)!({ sender: h.wins[h.wins.length - 1]!.webContents }, ...args);
        return { dir, path, provider, files, notices, events, cues, loaded, send, changed: () => changed };
    }

    it("plays it in a hidden page, writes notes every five minutes of video, then tells you what she thought", async () => {
        const t = setup();
        expect(t.files.start(t.path)).toEqual({ ok: true });
        expect(t.files.path()).toBe(t.path);
        expect(t.loaded[0]!.page).toBe("watch.html");
        expect(t.loaded[0]!.hash).toBe(`${encodeURIComponent(fileUrl(t.path))}&${FILE_SPEED}`);
        expect(fileUrl("/Users/b/视频/雨 1.mp4")).toBe("mmd-local://file/Users/b/%E8%A7%86%E9%A2%91/%E9%9B%A8%201.mp4");
        // she is already watching one
        expect(t.files.start(t.path)).toEqual({ ok: false, why: "她还在看「雨 1.mp4」" });

        t.send("viewing:meta", { duration: 600 });
        expect(t.files.view()).toMatchObject({ name: "雨 1.mp4", state: "watching", duration: 600 });
        expect(t.notices[0]).toBe("弗洛洛开始看「雨 1.mp4」了，大约 7 分钟看完，看完会跟你说。");
        // before her first note she already knows what she is watching (what you wrote with it comes now)
        expect(t.files.contextLines().join("\n")).toContain("你刚开始自己看对方给你的视频「雨 1.mp4」（大约 10 分钟）");

        // only the hidden page is listened to
        h.handlers.get("viewing:frame")!({ sender: {} }, 0, "data:image/jpeg;base64,EVIL");
        t.send("viewing:frame", 0, "data:image/jpeg;base64,AAAA");
        t.send("viewing:frame", 5_000, "not a picture");
        t.send("viewing:audio", 1_000, speech());
        await vi.waitFor(() => expect(t.files.view()).toBeTruthy());
        await new Promise((r) => setTimeout(r, 20));
        t.send("viewing:frame", 10_000, "data:image/jpeg;base64,BBBB");
        t.send("viewing:progress", 5 * MIN);
        await vi.waitFor(() => expect(t.provider.requests.length).toBe(1));
        const first = JSON.stringify(t.provider.requests[0]!.messages);
        expect(first).toContain("AAAA");
        expect(first).toContain("BBBB");
        expect(first).not.toContain("EVIL");
        expect(first).toContain("下雨了，快跑");
        expect(t.provider.requests[0]!.model).toBe("claude-haiku-5-5");
        await vi.waitFor(() => expect(t.files.view()!.notes).toBe(1));
        expect(t.files.contextLines().join("\n")).toContain("一个女生在雨里跑。");
        expect(t.files.view()!.at).toBe(300);

        t.send("viewing:frame", 7 * MIN, "data:image/jpeg;base64,CCCC");
        t.send("viewing:done");
        await vi.waitFor(() => expect(t.files.view()!.state).toBe("done"));
        expect(h.wins[0]!.destroyed).toBe(true);
        expect(t.files.path()).toBeNull();
        expect(t.events).toEqual([["对方给了你一个视频「雨 1.mp4」，你自己看完了（约 10 分钟）。你边看边记的：一个女生在雨里跑，摔倒又站起来。", "watch"]]);
        expect(t.cues).toEqual([{ reason: "watched", what: "雨 1.mp4", minutes: 10, summary: "一个女生在雨里跑，摔倒又站起来。", file: true }]);
        expect(t.files.contextLines()).toEqual([]);
        t.files.dispose();
        expect(h.handlers.size).toBe(0);
    });

    it("says why not: not a video, too long, not enough left today; you can stop her, and nothing is kept", async () => {
        const t = setup();
        expect(isVideoFile("a.MOV")).toBe(true);
        expect(isVideoFile("a.pmx")).toBe(false);
        expect(t.files.start(join(t.dir, "a.pmx")).ok).toBe(false);
        expect(t.files.start(join(t.dir, "missing.mp4"))).toEqual({ ok: false, why: "找不到这个文件" });

        expect(t.files.start(t.path).ok).toBe(true);
        t.send("viewing:meta", { duration: 5 * 3600 });
        expect(t.files.view()!.state).toBe("failed");
        expect(t.notices.pop()).toContain("太长了");
        expect(h.wins[0]!.destroyed).toBe(true);

        expect(t.files.start(t.path).ok).toBe(true);
        t.send("viewing:meta", { duration: 600 });
        t.send("viewing:frame", 0, "data:image/jpeg;base64,AAAA");
        t.files.stop("你让她别看了");
        expect(t.files.view()).toMatchObject({ state: "stopped", note: "你让她别看了" });
        t.send("viewing:done");
        await new Promise((r) => setTimeout(r, 20));
        expect(t.events).toEqual([]);
        expect(t.cues).toEqual([]);

        const poor = setup({ room: fileEstimate(10 * MIN) - 0.001 });
        expect(poor.files.start(poor.path).ok).toBe(true);
        poor.send("viewing:meta", { duration: 1200 });
        expect(poor.files.view()!.state).toBe("failed");
        expect(poor.notices.pop()).toContain("剩下的钱不够看完它");
        const broke = setup({ room: NOTE_EST_USD });
        expect(broke.files.start(broke.path)).toEqual({ ok: false, why: "今天看视频的花费到上限了" });
    });

    it("a copy sent from the phone: called by its own name, ready() says how long, and the copy goes when she is done", async () => {
        const t = setup();
        const copy = join(t.dir, "phone-1234.mov");
        writeFileSync(copy, "a video from the phone");
        expect(t.files.canStart("雨天.MOV")).toEqual({ ok: true });
        expect(t.files.canStart("说明.pdf").ok).toBe(false);
        expect(t.files.start(copy, { name: "雨天.MOV", temp: true })).toEqual({ ok: true });
        expect(t.files.canStart("b.mp4")).toEqual({ ok: false, why: "她还在看「雨天.MOV」" });
        const ready = t.files.ready();
        t.send("viewing:meta", { duration: 600 });
        expect(await ready).toEqual({ ok: true, minutes: 7 });
        expect(t.notices[0]).toContain("「雨天.MOV」");
        expect(existsSync(copy)).toBe(true);
        t.send("viewing:frame", 0, "data:image/jpeg;base64,AAAA");
        t.send("viewing:done");
        await vi.waitFor(() => expect(t.files.view()!.state).toBe("done"));
        // the page is gone and so is the copy; the memory names the video as you called it
        expect(existsSync(copy)).toBe(false);
        expect(t.events[0]![0]).toContain("「雨天.MOV」");

        // one that can't be played: ready() says why, and the copy goes
        writeFileSync(copy, "broken");
        expect(t.files.start(copy, { name: "坏了.mp4", temp: true }).ok).toBe(true);
        const broken = t.files.ready();
        t.send("viewing:error", "MEDIA_ERR_SRC_NOT_SUPPORTED");
        expect(await broken).toEqual({ ok: false, why: expect.stringContaining("放不了这个视频") });
        expect(existsSync(copy)).toBe(false);

        // one she can't take at all is removed at once; a file of yours is never removed
        writeFileSync(copy, "again");
        const busy = setup();
        expect(busy.files.start(busy.path).ok).toBe(true);
        expect(busy.files.start(copy, { temp: true }).ok).toBe(false);
        expect(existsSync(copy)).toBe(false);
        busy.files.stop("你让她别看了");
        expect(existsSync(busy.path)).toBe(true);
        expect(await busy.files.ready()).toEqual({ ok: false, why: "你让她别看了" });
    });

    it("without her voice service she watches the pictures only", async () => {
        const t = setup({ recognise: "not_ready" });
        t.files.start(t.path);
        t.send("viewing:meta", { duration: 120 });
        t.send("viewing:audio", 0, speech());
        t.send("viewing:frame", 0, "data:image/jpeg;base64,AAAA");
        await new Promise((r) => setTimeout(r, 20));
        t.send("viewing:done");
        await vi.waitFor(() => expect(t.files.view()!.state).toBe("done"));
        expect(JSON.stringify(t.provider.requests[0]!.messages)).toContain("这一段没听到说话");
        // one stretch: its note is the whole summary
        expect(t.cues[0]).toMatchObject({ reason: "watched", summary: "一个女生在雨里跑。", minutes: 2 });
    });
});
