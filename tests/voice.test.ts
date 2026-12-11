import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { closedMouth, foldMissing, loudness, mouthTarget, shapeAt, smoothMouth } from "../src/shared/lipsync.ts";
import { findUv, installedFile, listenLabel, presetsFolder, serveArgs, serviceEnv, setupArgs, statusLabel, uvCandidates } from "../src/main/voice/command.ts";
import {
    decodePcm16,
    DEFAULT_VOICE,
    normalizeVoice,
    STT_BUILT_IN_WORDS,
    STT_WORDS_MAX,
    revealedLength,
    silentUnits,
    type SpokenUnit,
    splitNdjson,
    StreamTimeline,
    voiceprintTrouble
} from "../src/shared/voice.ts";

const unit = (index: number, start: number, end: number, viseme: SpokenUnit["viseme"], closeFirst = false): SpokenUnit => ({
    seq: index,
    index,
    endIndex: index + 1,
    text: "字",
    start,
    end,
    viseme,
    closeFirst
});

test("voice settings default to CPU with BERT and clamp bad values", () => {
    assert.deepEqual(normalizeVoice(undefined), DEFAULT_VOICE);
    assert.equal(DEFAULT_VOICE.device, "cpu");
    assert.equal(DEFAULT_VOICE.bert, true);
    assert.deepEqual(normalizeVoice({ enabled: false, volume: 7, device: "gpu", bert: "yes" }), {
        ...DEFAULT_VOICE,
        enabled: false,
        volume: 1
    });
    assert.equal(normalizeVoice({ device: "mps" }).device, "mps");
});

test("NDJSON keeps an unfinished line for the next read", () => {
    const a = splitNdjson('{"type":"end","audioSeconds":1,"firstAudioMs":5,"totalMs":9}\n{"type":"err');
    assert.equal(a.messages.length, 1);
    assert.equal(a.messages[0]!.type, "end");
    const b = splitNdjson(a.rest + 'or","message":"x"}\n');
    assert.deepEqual(b.messages, [{ type: "error", message: "x" }]);
    assert.equal(b.rest, "");
});

test("16-bit PCM decodes to floats", () => {
    const bytes = new Uint8Array([0x00, 0x00, 0xff, 0x7f, 0x00, 0x80, 0xff, 0xff]);
    const b64 = Buffer.from(bytes).toString("base64");
    const out = decodePcm16(b64);
    assert.equal(out.length, 4);
    assert.equal(out[0], 0);
    assert.ok(Math.abs(out[1]! - 32767 / 32768) < 1e-6);
    assert.equal(out[2], -1);
    assert.ok(Math.abs(out[3]! + 1 / 32768) < 1e-6);
});

test("revealed text takes the punctuation right after the spoken characters", () => {
    const text = "你来了，我在。";
    assert.equal(revealedLength(text, 0), 0);
    assert.equal(revealedLength(text, 2), 2);
    assert.equal(revealedLength(text, 3), 4);
    assert.equal(revealedLength(text, 6), 7);
    assert.equal(revealedLength(text, 99), 7);
});

test("the timeline maps stream time across a late chunk", () => {
    const tl = new StreamTimeline();
    assert.equal(tl.clockEnd, null);
    tl.add(1, 10); // stream 0-1 plays at clock 10-11
    tl.add(1, 11.5); // arrived late: stream 1-2 plays at clock 11.5-12.5
    assert.equal(tl.duration, 2);
    assert.equal(tl.clockEnd, 12.5);
    assert.equal(tl.streamTimeAt(9), 0);
    assert.equal(tl.streamTimeAt(10.5), 0.5);
    assert.equal(tl.streamTimeAt(11.2), 1); // in the gap: held at the end of the first chunk
    assert.equal(tl.streamTimeAt(12), 1.5);
    assert.equal(tl.streamTimeAt(20), 2);
});

test("lip sync picks the unit's vowel and closes the lips for b/p/m", () => {
    const units = [unit(0, 0, 0.2, "a", true), unit(1, 0.2, 0.4, "i"), unit(2, 0.4, 0.6, "n"), unit(3, 0.6, 0.9, null)];
    assert.deepEqual(shapeAt(units, 0.01), { viseme: "a", closed: true });
    assert.deepEqual(shapeAt(units, 0.15), { viseme: "a", closed: false });
    assert.deepEqual(shapeAt(units, 0.3), { viseme: "i", closed: false });
    assert.deepEqual(shapeAt(units, 1.5), { viseme: null, closed: false });
    assert.deepEqual(mouthTarget("n", false, 1), closedMouth());
    assert.deepEqual(mouthTarget("a", true, 1), closedMouth());
    const open = mouthTarget("o", false, 1);
    assert.ok(open.o > 0.5 && open.a === 0);
    assert.ok(mouthTarget("o", false, 0.5).o < open.o);
});

test("loudness is 0 for silence and saturates for loud speech", () => {
    assert.equal(loudness(0), 0);
    assert.equal(loudness(0.005), 0);
    assert.ok(loudness(0.05) > 0.3 && loudness(0.05) < 1);
    assert.equal(loudness(0.5), 1);
});

test("the mouth opens quickly and closes a little slower", () => {
    const target = { ...closedMouth(), a: 0.8 };
    const opened = smoothMouth(closedMouth(), target, 0.035);
    assert.ok(opened.a > 0.45 && opened.a < 0.8);
    const closing = smoothMouth(target, closedMouth(), 0.035);
    assert.ok(closing.a > 0.8 - opened.a); // closing moved less than opening did
    assert.equal(smoothMouth({ ...closedMouth(), a: 0.0005 }, closedMouth(), 0.016).a, 0);
});

test("vowels the model lacks fold into あ", () => {
    const has = { a: true, i: false, u: true, e: true, o: false };
    const out = foldMissing({ a: 0, i: 0.6, u: 0.2, e: 0, o: 0 }, has);
    assert.equal(out.i, 0);
    assert.equal(out.u, 0.2);
    assert.ok(out.a > 0.2 && out.a < 0.6);
});

test("uv is looked for in the usual install places before PATH", () => {
    const list = uvCandidates({ PATH: "/usr/bin:/bin" }, "/Users/b");
    assert.equal(list[0], "/opt/homebrew/bin/uv");
    assert.ok(list.includes("/Users/b/.local/bin/uv"));
    assert.equal(list.at(-1), "/bin/uv");
    assert.equal(uvCandidates({ PHROLOVA_UV: "/x/uv" }, "/h")[0], "/x/uv");
    assert.equal(findUv({ PATH: "/usr/bin" }, "/h", (p) => p === "/usr/bin/uv"), "/usr/bin/uv");
    assert.equal(findUv({ PATH: "" }, "/h", () => false), null);
});

test("service command lines", () => {
    const base = { projectDir: "/app/voice-service", voiceDir: "/data/voice", settings: { device: "cpu" as const, bert: true }, fake: false };
    const serve = serveArgs({ ...base, port: 5123, parentPid: 42 });
    assert.deepEqual(serve.slice(0, 5), ["run", "--project", "/app/voice-service", "--frozen", "--extra"]);
    assert.ok(serve.includes("serve") && serve.includes("--bert") && !serve.includes("--fake"));
    assert.deepEqual(serve.slice(serve.indexOf("--port"), serve.indexOf("--port") + 4), ["--port", "5123", "--parent-pid", "42"]);
    const fake = serveArgs({ ...base, fake: true, settings: { device: "mps", bert: false }, port: 1, parentPid: 1 });
    assert.ok(!fake.includes("--extra") && fake.includes("--fake") && fake.includes("--no-bert") && fake.includes("mps"));
    const setup = setupArgs(base);
    assert.ok(setup.includes("setup") && setup.includes("--voice-dir") && setup.includes("gsv"));
    const env = serviceEnv({ HOME: "/h" }, "/data/voice", "tok");
    assert.equal(env["PHROLOVA_VOICE_TOKEN"], "tok");
    assert.equal(env["UV_PROJECT_ENVIRONMENT"], "/data/voice/venv");
    assert.equal(env["HOME"], "/h");
});

test("menu status labels", () => {
    assert.equal(statusLabel("ready", undefined, { device: "cpu", bert: true }), "她的声音已就绪（CPU · BERT）");
    assert.equal(statusLabel("loading", undefined, { device: "mps", bert: false }), "正在加载她的声音（GPU）…");
    assert.match(statusLabel("error", "boom", { device: "cpu", bert: true }), /boom/);
});

test("a line said without sound is spread evenly over its time, mouth closed", () => {
    const units = silentUnits("你好。", 1.5);
    assert.deepEqual(units.map((u) => [u.index, u.endIndex]), [[0, 1], [1, 2], [2, 3]]);
    assert.equal(units[1]!.start, 0.5);
    assert.equal(units[2]!.end, 1.5);
    assert.ok(units.every((u) => u.viseme === null));
    // characters outside the BMP count as two UTF-16 units
    assert.deepEqual(silentUnits("a😀", 1).map((u) => [u.index, u.endIndex]), [[0, 1], [1, 3]]);
    assert.deepEqual(silentUnits("", 1), []);
});

test("the timeline knows where its first chunk starts", () => {
    const tl = new StreamTimeline();
    assert.equal(tl.clockStart, null);
    tl.add(0.5, 3);
    tl.add(0.5, 3.5);
    assert.equal(tl.clockStart, 3);
});

test("listening: its shortcut setting, the speech recognition extra and the menu line", () => {
    assert.equal(DEFAULT_VOICE.listenHotkey, "Alt+Shift+Space");
    assert.equal(normalizeVoice({ listenHotkey: "  Alt+L " }).listenHotkey, "Alt+L");
    assert.equal(normalizeVoice({ listenHotkey: "" }).listenHotkey, "");
    assert.equal(normalizeVoice({ listenHotkey: 3 }).listenHotkey, "Alt+Shift+Space");
    // a sentence ends on a second press unless a pause is chosen; the pause is 0.6-5 s
    assert.equal(DEFAULT_VOICE.listenEnd, "press");
    assert.equal(normalizeVoice({}).listenEnd, "press");
    assert.equal(normalizeVoice({ listenEnd: "pause" }).listenEnd, "pause");
    assert.equal(normalizeVoice({ listenEnd: "shout" }).listenEnd, "press");
    assert.equal(normalizeVoice({}).listenPause, 1.5);
    assert.equal(normalizeVoice({ listenPause: 2 }).listenPause, 2);
    assert.equal(normalizeVoice({ listenPause: 0.1 }).listenPause, 0.6);
    assert.equal(normalizeVoice({ listenPause: 60 }).listenPause, 5);
    assert.equal(normalizeVoice({ listenPause: "2" }).listenPause, 1.5);
    // names to spell right in what she hears: kept as typed, within a limit
    assert.equal(normalizeVoice({}).sttWords, "");
    assert.equal(normalizeVoice({ sttWords: "今汐\n布里兹=Breeze" }).sttWords, "今汐\n布里兹=Breeze");
    assert.equal(normalizeVoice({ sttWords: 3 }).sttWords, "");
    assert.equal(normalizeVoice({ sttWords: "词".repeat(5000) }).sttWords.length, STT_WORDS_MAX);
    const opts = { projectDir: "/app/voice-service", voiceDir: "/v", settings: { device: "cpu" as const, bert: true }, port: 1, parentPid: 2 };
    const serve = serveArgs({ ...opts, fake: false });
    assert.ok(serve.join(" ").includes("--extra gsv --extra stt"));
    assert.ok(!serveArgs({ ...opts, fake: true }).includes("stt"));
    assert.equal(listenLabel("ready", "⌥⇧空格"), "听你说话：已就绪（⌥⇧空格）");
    assert.ok(listenLabel("downloading", "").includes("下载"));
    assert.ok(listenLabel("off", "").includes("打开她的声音"));
});

test("the settings show the same built-in names the voice service spells right", () => {
    const py = readFileSync(new URL("../voice-service/phrolova_voice/terms.py", import.meta.url), "utf8");
    const tuple = /^BUILT_IN = \(([^)]*)\)/m.exec(py)?.[1] ?? "";
    assert.deepEqual([...tuple.matchAll(/"([^"]+)"/g)].map((m) => m[1]), STT_BUILT_IN_WORDS);
});

test("the emotion model: its own package extra and flag, only when switched on", () => {
    const base = { projectDir: "/p", voiceDir: "/v", fake: false, port: 1, parentPid: 1 };
    const off = serveArgs({ ...base, settings: { device: "cpu", bert: true } });
    assert.ok(!off.includes("emotion") && !off.includes("--emotion-model"));
    const on = serveArgs({ ...base, settings: { device: "cpu", bert: true, emotionModel: true } });
    assert.deepEqual(on.slice(on.indexOf("stt") + 1, on.indexOf("stt") + 3), ["--extra", "emotion"]);
    assert.ok(on.includes("--emotion-model"));
    const fake = serveArgs({ ...base, fake: true, settings: { device: "cpu", bert: true, emotionModel: true } });
    assert.ok(!fake.includes("--extra") && fake.includes("--emotion-model") && fake.includes("--fake"));
    assert.equal(DEFAULT_VOICE.hearTone, true);
    assert.equal(DEFAULT_VOICE.emotionModel, false);
    assert.equal(normalizeVoice({ hearTone: "no", emotionModel: true }).hearTone, true);
    assert.equal(normalizeVoice({ hearTone: false, emotionModel: true }).emotionModel, true);
});

test("what went wrong with the voiceprint model, in plain words", () => {
    const net = "RuntimeError: could not download the voiceprint model (github.com: ConnectionError: refused; huggingface.co: ReadTimeout: timed out)";
    assert.match(voiceprintTrouble(net), /没下载下来/);
    const sums = "RuntimeError: could not download the voiceprint model (github.com: ValueError: the download is damaged (checksum mismatch); huggingface.co: ValueError: the download is damaged (checksum mismatch))";
    assert.match(voiceprintTrouble(sums), /文件不对/);
    const mixed = "RuntimeError: could not download the voiceprint model (github.com: ConnectionError: x; huggingface.co: ValueError: the download is damaged (checksum mismatch))";
    assert.match(voiceprintTrouble(mixed), /没下载下来/);
    assert.match(voiceprintTrouble("RuntimeError: Load model from /x/m.onnx failed:Protobuf parsing failed."), /坏了/);
    assert.equal(voiceprintTrouble(undefined), "声纹模型出错了");
});

test("her language: Chinese by default, English starts the English voice", () => {
    assert.equal(DEFAULT_VOICE.language, "zh");
    assert.equal(normalizeVoice({ language: "en" }).language, "en");
    assert.equal(normalizeVoice({ language: "fr" }).language, "zh");
    const base = { projectDir: "/app/voice-service", voiceDir: "/data/voice", fake: false };
    const zh = serveArgs({ ...base, settings: { device: "cpu", bert: true, language: "zh" }, port: 1, parentPid: 1 });
    assert.ok(!zh.includes("--language"), "Chinese keeps the command it always had");
    const en = serveArgs({ ...base, settings: { device: "cpu", bert: true, language: "en" }, port: 1, parentPid: 1 });
    assert.deepEqual(en.slice(en.indexOf("--language"), en.indexOf("--language") + 2), ["--language", "en"]);
    const setup = setupArgs({ ...base, settings: { device: "cpu", bert: true, language: "en" } });
    assert.ok(setup.includes("setup") && setup.includes("--language") && setup.includes("en"));
    assert.equal(installedFile("zh"), "installed.json");
    assert.equal(installedFile("en"), "installed-en.json");
    assert.equal(presetsFolder("en"), "presets-en");
    // the same files as voice-service/phrolova_voice/paths.py
    const paths = readFileSync(new URL("../voice-service/phrolova_voice/paths.py", import.meta.url), "utf8");
    assert.match(paths, /f"installed-\{language\}\.json"/);
    assert.match(paths, /f"presets-\{language\}"/);
});

test("menu status labels for her English voice", () => {
    assert.equal(statusLabel("ready", undefined, { device: "cpu", bert: true, language: "en" }), "她的英文声音已就绪（CPU）");
    assert.equal(statusLabel("installing", undefined, { device: "cpu", bert: true, language: "en" }), "正在下载她的英文声音（约 330 MB）…");
    assert.equal(statusLabel("not-installed", undefined, { device: "cpu", bert: true, language: "en" }), "还没下载她的英文声音");
    assert.equal(statusLabel("installing", undefined, { device: "cpu", bert: true }), "正在下载她的声音…");
});
