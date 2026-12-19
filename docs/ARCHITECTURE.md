# Architecture

How the app is put together, where each feature lives, and what sits outside the repository. Read
[AGENTS.md](../AGENTS.md) first for the rules and the workflow. Most files start with a comment saying what they are
for; when this map and a file disagree, the file is right.

## Processes and build

An Electron app built by electron-vite (`electron.vite.config.ts`):

| Part | Where | What it is |
| --- | --- | --- |
| Main process | `src/main/` (entry `index.ts`) | Windows, menus, tray icon, global shortcuts, `config.json`, the `mmd-local://` protocol that serves local model / motion / room files to the pages, and every feature's Node side (chat, voice service, phone service, watching the Mac, computer control). |
| Preload | `src/preload/index.ts` | The bridge: `window.companion` (type `CompanionApi`). Every page talks to main only through it. |
| Pages | `src/renderer/*.html` + `src/renderer/src/` | One Babylon / DOM page per window (list below). |
| Shared logic | `src/shared/` | Pure TypeScript used by both sides and by the unit tests: rules, geometry, file formats, data shapes. |
| Phone web app | `src/phone/` | A separate Vite build (`vite.phone.config.ts` → `out/phone/`) served by the Mac's phone service; `npm run dev` and `npm run build` build it first. |
| Voice service | `voice-service/` | Python package `phrolova_voice` run with uv: GPT-SoVITS speech, SenseVoice recognition, mouth shapes per character (`visemes.py`), wake word, emotion. Main starts it as a local HTTP service (`src/main/voice/`). |
| Packaging | `scripts/package-mac.mjs`, `electron-builder.yml`, `build/icon.png` | `npm run app`: 弗洛洛.app, signed with a local certificate when there is one. |

`src/main/index.ts` is large (~3000 lines): it owns the pet window and wires every other module in. Feature modules
in `src/main/` don't import it; they follow the pattern `setupWalk(host: WalkHost): WalkFeature`, where the host
interface lists exactly what the feature needs from the rest of the app (follow it for new features).

### Windows (renderer entry points)

| Page | Window |
| --- | --- |
| `index.html` → `src/main.ts` | The desktop pet: transparent, frameless, always on top; clicks pass through except on her pixels. |
| `bubble.html` | Her speech bubble, a small transparent window beside her head. |
| `chat.html` | Chat history, chat settings, 「她的权利」 (`#rights`), the bedtime snooze bar (`#snooze`). |
| `panel.html`, `parts.html`, `models.html` | Arm-pose tuning panel, hide-parts window, 管理模型 (wardrobe manager). |
| `doors.html` | The doors to her rooms shown at the top of the screen while you carry her. |
| `home.html` → `src/home/` | Her home as a 3D room she walks around (a PMX / glTF room with a nav mesh). |
| `study.html` → `src/study/` | Her home as pre-rendered rooms: study, bedroom, washroom, roof terrace (deck). Also the small corner window. |
| `workshop.html` → `src/workshop/` | The workshop: posing, keyframes, render looks, several people on a stage. |
| `phonelink.html` | 「手机…」: QR code, pairing code, paired phones. |
| `call.html` → `src/call/` | Hidden window that draws her for a phone video call and encodes the picture. |
| `watch.html` | Hidden window for watching a video file you gave her. |
| `wake.html` | Hidden window that listens for her name (常开耳朵). |
| `consent.html` | The small 允许 / 不要 card beside her before she uses the mouse and keyboard. |

## Feature map

Paths are relative to `src/` unless they start with `scripts/`, `tests/` or `tools/`.

### Desktop pet

- **Window and body**: `main/index.ts` (pet window, click-through, drag, drop, hide/show, menus, shortcuts, sizes),
  `main/windowWatcher.ts` (other apps' window rectangles via `osascript`, to land on them), `shared/geometry.ts`
  (landing spots, following a window, screens that went away), `renderer/src/main.ts` (start-up, hit testing,
  clicks), `stage.ts` (scene, camera, lights, loading PMX / VMD, physics), `behavior.ts` (blinking, breathing, gaze,
  reactions, poses while carried / falling / landing), `motion.ts` (turning, swinging while carried, falling; feeds
  the window's movement into the physics), `armPose.ts`, `renderStyle.ts` (MMD vs Snowbreak-style toon look).
- **Fitting models**: `renderer/src/fit.ts` + `shared/fit.ts` (window grows around wings, crowns, long hair),
  `shared/wardrobe.ts` (wardrobe grouped by game → character), `main/modelScan.ts`, `main/modelsWindow.ts`,
  `shared/parts.ts` + `renderer/src/modelParts.ts` (hiding parts, the model's own switches, safe Trash rules),
  `shared/outfits.ts` + `renderer/src/outfitControls.ts` (layered outfits from a PMX display frame).
- **Physics and contact**: `shared/physicsRepair.ts` (repairs broken physics in memory at load), `shared/chest.ts` /
  `renderer/src/chest.ts` (chest spring modes), `renderer/src/bodyContact.ts` / `strandContact.ts` (arms off the
  body, hair without rigid bodies), `renderer/src/physicsSmooth.ts` + `shared/stepSmoother.ts` + `shared/calm.ts`
  (cloth drawn without step buzz, coming to rest), `shared/sideLocks.ts`.
- **Faces**: `shared/emotionFaces.ts` (18 named faces mapped onto each model's morphs), `renderer/src/moodFace.ts`,
  `shared/blushAdapt.ts` + `main/blush.ts` (natural blush rewritten into every model as it is served),
  `shared/faceOverlay.ts`.
- **Touch**: `shared/touchZone.ts` + `renderer/src/touch.ts` (which body part a click hit, from her bones).
- **On her own (idle)**: `main/idle.ts`, `renderer/src/idle.ts`, `shared/idle.ts`. Motions come from her idle folder
  (`~/Documents/弗洛洛工坊/动作/待机动作/` with 站着 / 小动作 / 跳舞). Some gestures are built in code from her own
  skeleton because no published motion fits: `conduct.ts`, `chinThink.ts` (托腮), `hello.ts`, `behindBack.ts`.
- **Walking**: `main/walk.ts`, `renderer/src/walk.ts`, `walkFit.ts`, `shared/walk.ts`, `shared/walkMaker.ts` (her
  walk is generated procedurally, not a motion file). Smoke 9d (`scripts/smoke-walk.mjs`).
- **Walking up to you**: `main/approach.ts`, `renderer/src/approach.ts`, `shared/approach.ts`. Smoke 9e.
- **Sitting on other windows** (edge 坐窗沿 and top 在顶上): `main/ledge.ts`, `renderer/src/ledge.ts`,
  `renderer/src/ledgeCloth.ts`, `shared/ledge.ts` (poses as data, `LedgeMind` decides), `shared/ledgeCloth.ts`,
  `shared/perchTalk.ts`. Smoke 9f / 9g (`scripts/smoke-ledge.mjs`, `smoke-ledge-top.mjs`);
  `scripts/ledge-video.mjs` records them with a real model on the Mac.
- **Sitting at the bottom of the screen** (「在屏幕底」, where she stands): the same ledge code, with the bottom of the
  work area as a pretend window under its own number (`GROUND_ID`, made by `perch()` in `main/index.ts`) and its own
  setting `onGround`; she sits there only after standing still a while (`groundDelay`). Her window goes above the Dock
  while her legs hang in front of it (`overDock`, `levelPet`). Smoke 9i (`scripts/smoke-ground.mjs`).
- **Her own platform** (「她的台子」, a glass stand on the desktop that she stands and sits on): `main/platform.ts`
  (its own panel window one level under hers, dragging it, its menu, when she floats back up), `renderer/platform.html`
  + `renderer/src/platform.ts`, `shared/platform.ts` (size, place, `UpClock`). It heads the window list under its own
  number (`PLATFORM_ID`, via `WindowWatcher.setOwn`), so landing, walking and sitting treat it as the front window.
  Smoke 9h (`scripts/smoke-platform.mjs`).
- **Her lycoris wand** (「她的台子」→「法杖」, the platform's other look: no window, she calls it up wherever she is and
  sits on it): `shared/wand.ts` (sizes, where her hands go, the hop, which side its flowers go, `isHappy`, and
  `WandClock`: when she calls it up and, with 「随她」 (`platform.whim`), when she has sat long enough and sends it away),
  `shared/psk.ts` (reads the Unreal .psk meshes of her prop kit), `renderer/src/wand.ts` (the wand and its petals in
  her own picture), the rod mode of `renderer/src/ledge.ts` (her beat, the hop up and down, and `turnNode`: turned
  round on it, she and the wand turn together about her seat; the angle is kept apart from her standing turn as
  `platform.wandTurn`), `main/wand.ts` (finds the kit, 弗洛洛套件_by_黑夜鸭_…, on the Mac and lets her page read its
  three files: nothing of it is copied), and in `main/index.ts` the perch `{ kind: "wand" }` (`wandUp`, `offWand`:
  carried she stays on it, off it she falls). `main/platform.ts` decides when (`WandClock`, and `chatWand` for her
  chat tags 〔坐法杖〕 / 〔收起法杖〕, parsed in `main/chat/text.ts`), `main/ledge.ts` sits her on it (`WAND_ID`, the four
  ways her legs hang, 撩发侧坐 `charm` only while she is happy) and has her say her own lines there
  (`main/presets/lines-wand.json`: kind perch with `wand: true`, zones call / charm / close / down beside the window
  ones, said instead of the window lines while she is on it, with feel rows of its own, `perch.wand.*` in `FEEL_TABLE`:
  warmer, and a little flirting once you are close). Smoke 9j (`scripts/smoke-wand.mjs`, with a stand-in kit
  from `scripts/make-test-kit.mjs`).
- **Carrying her home through a door**: `main/doors.ts`, `renderer/doors.html`, `shared/doors.ts`. Smoke 15c.

### Her home

`main/home.ts` runs it: a native full-screen window (its own macOS Space); while you are home the pet steps aside.
Two kinds of room:

- **Walk-around room** (`renderer/src/home/`): a PMX / glTF room, a nav mesh (recast-navigation), furniture with
  interaction points; `shared/home.ts`, `shared/homeActivity.ts` (walk → turn → sit / lie state machine). Its layout
  is saved in `userData/rooms/<id>.json`. Motions come from a folder the user picks, by file name (`走路.vmd`,
  `坐下.vmd`, `躺下.vmd`, `弹琴.vmd`, …; see `findClips` in `shared/home.ts`); missing ones fall back to built-in
  poses. Smoke 15.
- **Pre-rendered rooms** (`renderer/src/study/`): the room is rendered ahead of time in Blender; she is drawn live on
  top, lit to match. A room is a folder with `<name>.study.json` (cameras, lights, her spots, which picture is which),
  `plates/` (one picture or looping video per camera × lighting), `proxies.glb` (stand-ins that hide her legs behind
  furniture and catch her shadow) and `props.glb` (things she holds: cup, pen, book …). `shared/study.ts` parses it
  (Blender units → MMD units). Kinds: `study`, `bedroom`, `washroom`, `deck` (`ROOM_KINDS`). Per room:
  `desk.ts` / `page.ts` / `props.ts` (study), `bed.ts` / `mirror.ts` / `shoes.ts` (bedroom), `wash.ts` / `water.ts` /
  `steam.ts` (washroom), `deck.ts` / `deckGlsl.ts` / `rail.ts` / `wind.ts` (terrace; sky in `shared/sky.ts`,
  `stars.ts`, `brightStars.ts`, sunset in `shared/sunset.ts`, moving water and lights in `shared/living.ts`), shared
  pieces `stand.ts`, `walk.ts` (+ `renderer/src/roomWalk.ts`), `look.ts` (her light blended into the picture),
  `sounds.ts`, `wheel.ts` (focus timer). Smoke 15b and the room sections in `scripts/smoke-study.mjs`.
- **Rooms are made by** `tools/blender/` (Blender 5.x, CC0 Poly Haven assets downloaded separately):
  `phrolova_study.py`, `phrolova_bedroom.py`, `phrolova_washroom.py`, `phrolova_deck.py` (+ `deck_*.py`,
  `home_kit.py`, `flowers.py`) build a `.blend`; `study_export.py` renders it and writes the room folder.
  `sample_study.py` makes a small test room. Rendering a full room takes hours on the Mac's GPU.
- **Across rooms**: `shared/whereabouts.ts` + `renderer/src/whereabouts.ts` (which room she is in, inviting her
  elsewhere; she may say no), `shared/roomAbout.ts` (what she is told about each room), `shared/roomWear.ts` +
  `renderer/src/roomWear.ts` (what she wears in each room), `shared/roomCollision.ts`, `shared/flowers.ts`,
  `shared/sleep.ts`. Smoke 15d (`smoke-wear.mjs`) and `smoke-whereabouts.mjs`.

### Chat, memory and her life

- **Chat core** `main/chat/`: `core.ts` (a turn, interruptions), `provider.ts` (Claude via `@anthropic-ai/sdk`),
  `bailian.ts` (Alibaba Bailian, same Claude-format API; the 「我在香港」 switch sends everything there),
  `prompt.ts` (system prompt and her `<context>`), `text.ts` (sentences, tags in her replies such as actions and
  emotions), `memory.ts` (memory files, a day starts at 04:00), `consolidate.ts` (memory consolidation after a
  conversation), `search.ts` (what comes to mind: old diary paragraphs and web notes by shared rare two-character
  pieces; entries of her past by whole keywords on their 关键词 line), `proactive.ts` + `judge.ts` (speaking first,
  and a cheap model deciding whether to), `usage.ts` (spending ledger and daily cap), `secrets.ts` (encrypted keys),
  `web.ts` (search and page reading under Bailian), `doings.ts` (her little book of what she did), `hearing.ts`
  (tone of your voice), `bubble.ts`. Types in `shared/chat.ts`. Tests in `tests/chat/` run against a fake model.
- **Her memory folder** is `userData/弗洛洛的记忆/`: `人设卡.md` (persona; user-editable, updates never overwrite an
  edited one), `她的过去/`, `关于你.md`, `我们的关系.md`, `我的心事.md`, `日记/`, `聊天记录/*.jsonl`,
  `她做过的事/*.jsonl`, `备份/`. The program never deletes chat logs or diaries. Optionally, in `游戏原文/`, the
  owner's own copies of her lines from the game, never in the repository: `她说过的话（精选）.md` and
  `她说过的话（全部）.md`. The one picked in 对话设置 (`ChatSettings.herLines`, `HER_LINES` in `shared/chat.ts`;
  精选 by default, or none) is the first system block of every chat request when the file is there (replies,
  speaking first, pictures, the phone's offline pack), cached for an hour (`herLinesBlock` in `prompt.ts`; 百炼 gets
  it with the five-minute cache). Not in memory consolidation, the judge, outings or the avatar, which use
  `characterText` alone.
- **Her life** `main/life/`: `engine.ts` (bedtime, promises, focus time; the program decides when, she decides what
  to say), `bedtime.ts`, `nights.ts`, `breaks.ts`, `mood.ts`, `outings.ts` (browsing the web and sharing),
  `avatar.ts` + `images.ts`, `reminders.ts`. `shared/life.ts`.
- **What she senses** `main/sense/`: `watcher.ts` / `probes.ts` (front app, now playing, browser tab; read-only),
  `listens.ts` + `lyrics.ts` (Spotify), `look.ts` / `vision.ts` (「让她看一眼」), `viewing.ts` + `shared/frames.ts`
  (陪你看, whole videos), `fileview.ts` (a video file you give her), `picture.ts` (pictures you give her), `hear.ts`
  + `tools/mac-sense/hear.swift` (system audio). Rules in `shared/sense.ts`; panel `renderer/src/eyes.ts`.
- **What she does on the computer** `main/actions/`: `keeper.ts` (named actions from tags: play a song, volume, open
  an app, do-not-disturb, calendar) via `hands.ts` / `mouse.ts` + `tools/mac-hands/hands.swift`, `library.ts` /
  `find.ts` (songs), level 3 `computer.ts` (Claude computer use, one small task) with `desk.ts` (asking, the stop
  button), `consentWindow.ts`, `screen.ts`. `shared/actions.ts`; rights page `renderer/src/rights.ts`.

### Voice

- `voice-service/` (Python) and its starter `main/voice/service.ts` (+ `command.ts`, `menu.ts`); the voice model is
  downloaded into `userData/voice/` on first use. `main/voice/voiceprint.ts` (only your voice counts),
  `main/voice/wake.ts` + `renderer/src/wake.ts` (wake word, sherpa-onnx keyword model).
- In the pages `renderer/src/voice/`: `player.ts` (streamed playback, word timing), `mouth.ts` (lip sync),
  `listen.ts` / `ears.ts` (microphone, end of sentence, push-to-talk), `chatVoice.ts`, `presets.ts`, `sing.ts`.
  Shared: `shared/voice.ts`, `lipsync.ts`, `listen.ts`, `wake.ts`.
- **Preset lines** (no LLM, no cost: when you poke her, come back, it is late …): catalogs
  `main/presets/lines-*.json` (`-en` for English), chosen by `main/presets/brain.ts`; `shared/presets.ts`;
  `tools/presets/build_catalog.py` adds mouth shapes. The recordings are generated on the Mac and stay there.
  Smoke 14b (`smoke-presets.mjs`).

### How her voice is made

Nothing has been trained in this project so far.

- **Speech**: Richopera's community GPT-SoVITS v2 Pro+ models of Phrolova, Chinese (voice actor 张琦) and English
  (voice actor Rae Lim), downloaded from Hugging Face by `phrolova-voice setup` (`voice-service/phrolova_voice/
  assets.py`, `VOICE_REPO` / `VOICE_REPO_EN`) into `userData/voice/`. Licence (Richopera Voice Model License v2.0):
  personal, non-commercial, local use; no redistribution of the weights, converted or quantized ones included; credit
  the voice actor and "Voice model trained by: Richopera". Inference runs through gsv-tts-lite on the Mac's CPU with
  BERT by default (the owner chose it by ear; GPU is in the 「声音」 menu).
- **Her eight moods** (平静, 微笑, 轻笑, 害羞, 不悦, 惊讶, 哀伤, 思考) each have a reference clip cut from the official
  voice lines on the Kuro wiki (库街区), listed in `assets.py` and downloaded at setup. Changing a clip changes how she
  sounds in that mood: let the owner listen before and after.
- **Hearing**: SenseVoice-Small (int8) through sherpa-onnx, downloaded from GitHub on first use; names she mishears are
  corrected by pinyin afterwards (`terms.py`); the wake word is a sherpa-onnx keyword model; your voiceprint uses a
  speaker-embedding model. All local.
- **Preset lines**: the text is in `src/main/presets/lines-*.json` (`tools/presets/build_catalog.py` adds the mouth
  shapes). The app records any line that has no recording yet, or failed its listening check, by itself while the Mac
  is plugged in and left alone (`userData/voice/presets/`, `presets-en/`). Big batches were recorded with scripts on
  the Mac (see LOCAL.md there). When writing lines: check each one for characters with several readings against the
  engine's own text-to-pinyin (pypinyin + jieba), don't write lines of two characters or less or starting with
  「……」, don't put a place name first, and expect the last character to come out weak (the batch script retries until
  speech recognition hears it).
- **Singing**: an experiment with SoulX-Singer outside the app, on the Mac only; the app plays finished songs from her
  songbook (`renderer/src/voice/sing.ts`). Songs in her voice never leave the Mac.
- **Training or fine-tuning a voice** is a decision for the owner: only for private use, only from the official voice
  clips, never through a cloud voice-cloning service, and the weights never go into the repository or anywhere public.
  The Mac has no CUDA, so training means renting a GPU, which costs money and puts the clips on someone else's
  machine: ask first.

### Phone

`main/phone/`: `server.ts` (HTTP + event stream on `127.0.0.1:47615`, reachable only through the user's Tailscale
Serve; pairing, chat, her voice, dictation), `devices.ts` (pairing codes, device keys), `tailscale.ts`, `call.ts` (video
call: the hidden `call.html` window encodes her picture), `push.ts` / `webpush.ts`, `offline.ts`, `picture.ts`. The web
app is `src/phone/` (`sw.ts` keeps the last messages offline). Shared: `shared/phone.ts`, `call.ts`, `callHome.ts`,
`offline.ts`. Tests: `tests/phone/`, smoke 17 (`smoke-phone.mjs`).

### Workshop

`main/workshop.ts` (window, `workshop.json`), `workshopFiles.ts` (the library in `~/Documents/弗洛洛工坊/`: 姿势 / 动作 /
组合 / 预设 / 截图 / 场景道具), `workshopBundle.ts`, `workshopCombo.ts`, `workshopRecover.ts` + `recoverWorker.ts`
(finding a dance's camera and music in the original download), `workshopSets.ts`. Page `renderer/src/workshop/`:
`scene.ts`, `rig.ts`, `editor.ts` (undo), `gizmo.ts`, `panels.ts`, `timelineUi.ts`, `library.ts`, `cast.ts`, `sets.ts`.
File formats and maths in `shared/`: `vpd.ts`, `vmd.ts`, `sjis.ts`, `timeline.ts`, `curves.ts`, `poseMap.ts`,
`bones.ts`, `pmxBones.ts`, `pmxFile.ts`, `faces.ts`, `hands.ts`, `bundle.ts`, `dancers.ts`, `combo.ts`, `sets.ts`,
`xfile.ts` (MMD .x accessories), `fbx.ts` + `mixamo.ts` (Mixamo FBX → VMD; also `tools/mixamo-to-vmd.ts`). Smoke 16
(`smoke-workshop.mjs`, `smoke-sets.mjs`), tests in `tests/workshop/`.

### Plumbing

`main/runLog.ts` (`userData/logs/main.log`, rotated at 2 MB), `main/broadcast.ts`, `main/quitting.ts` (a clean quit),
`main/range.ts` (byte ranges for `mmd-local://`), `main/trayIcon.ts`, `shared/config.ts` (the shape of `config.json`
and how a raw file is normalized; every new setting gets a default there).

## Files outside the repository

On the Mac, `userData` is `~/Library/Application Support/phrolova-companion/` (the packaged app and `npm run dev` share
it; `PHROLOVA_USER_DATA` overrides it, which the tests use):

| Path | What |
| --- | --- |
| `config.json` | All settings, the wardrobe (absolute paths to models), window positions, per-model settings, home settings. Written in place by `saveConfig` in `main/index.ts`. |
| `api-key.bin`, `bailian-key.bin` | API keys, encrypted with `safeStorage`. |
| `弗洛洛的记忆/` | Her memory (above). |
| `chat-usage.json` | Spending ledger. |
| `voice/` | Voice model, reference audio, the Python environment, `service.log`, `words.txt`. |
| `rooms/` | Layouts of walk-around rooms. |
| `workshop.json`, `blush.json`, `voiceprint.bin`, `phone-devices.json` | Workshop settings, blush report, your voiceprint, paired phones. |
| `logs/main.log` | The run log; ask for it when something odd happened. |

Elsewhere on the Mac: the models (wherever the owner unpacked them; the wardrobe stores their paths), the workshop
library and idle motions under `~/Documents/弗洛洛工坊/`, the rendered rooms and the Blender assets in folders the owner
chose (added in the app through 回家 → 换房间 → 添加房间…), the home motion folder, the recorded preset lines, and
her prop kit for her wand (弗洛洛套件_by_黑夜鸭_…, from 模之屋, in Downloads; its folder is saved as `platform.kit`).
None of these can be recreated from the repository alone; ask the owner when work needs them, and test with the
synthetic stand-ins otherwise (`scripts/make-test-model.mjs`, `make-test-room.mjs`, `make-test-study.mjs`,
`make-test-sets.mjs`, `make-test-vmd.mjs`, `make-test-kit.mjs`).

## Tests

- `tests/*.test.ts`: Node's built-in runner with type stripping (`node --experimental-strip-types --test`), for the pure
  modules in `src/shared/` and a few Node-only main modules.
- `tests/{chat,presets,workshop,phone,study,pet}/`: vitest (`vitest.config.ts`), for code that needs Vite's module
  resolution (babylon-mmd, the chat core with a fake model).
- `voice-service/tests/`: pytest via uv, no model download.
- `scripts/smoke-test.mjs`: the end-to-end run. Its header lists every section; sections 9d–17 live in the other
  `scripts/smoke-*.mjs` files. `scripts/smoke-requests.mjs` has helpers for checking requests to the fake model.
- Recording and probing tools that are not tests: `scripts/approach-video.mjs`, `ledge-video.mjs`, `walk-video.mjs`,
  `walk-probe.mjs`, `walk-tracks.mjs`, `study-shots.mjs`, `make-walk.mjs`.
