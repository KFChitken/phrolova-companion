# AGENTS.md: working on phrolova-companion

Read this first. It is written for any AI coding agent (or person) picking up this repository without having seen it
before. The module map is in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md); the user's manual, in Chinese, is
[README.md](README.md).

## What this is

A personal desktop companion for one person, the owner of this repository: 弗洛洛 (Phrolova), a character from the game
Wuthering Waves (鸣潮), drawn live from an MMD model (PMX) on the macOS desktop. She stands on the desktop as a
transparent, always-on-top pet; walks about, sits on other apps' windows, comes up to you; chats with an LLM and
keeps a long-term memory in plain files; speaks in her own voice (local TTS) and hears you (local speech
recognition); lives in a full-screen "home" of rooms pre-rendered in Blender; and can be reached from a phone web app
over Tailscale. A separate workshop window poses and animates any model.

- Electron 45 + TypeScript (strict), built with electron-vite. 3D: Babylon.js 9 + babylon-mmd 1.3 (PMX / VMD, Bullet
  physics in wasm). LLMs: the official Anthropic SDK (Claude), and Alibaba Bailian (Qwen / Kimi) through the same
  Claude-format API. Voice: a Python service in `voice-service/` (GPT-SoVITS TTS, SenseVoice STT), run with uv.
- It runs on the owner's MacBook Air (Apple silicon). Development and the automated tests also run on Linux (cloud
  containers) with software GL and fakes for the macOS-only parts.
- Private repository, one user, no server, no CI. Nothing here is published or distributed.
- Everything the user sees is in Chinese: menus, settings, her lines. English is an option for her voice and lines.

## Hard rules

1. **No assets in the repository.** Models (.pmx), motions (.vmd / .vpd), rendered rooms (pictures, .glb), audio,
   voice models and recorded lines live only on the owner's Mac. The repository holds code, text and small synthetic
   test assets that scripts generate (`scripts/make-test-*.mjs`). Don't commit real assets, don't bundle them into
   the packaged app, don't make the app download them from anywhere but where they already come from.
2. **Model licences.** The official Phrolova model (published by Kuro Games on 模之屋 / aplaybox) allows personal use
   with credit and changes to its physics and expressions; it forbids redistribution, commercial use and R18. So: no
   feature that ships, uploads or shares a model; no nude or sexual changes or content, for any model (the owner
   agreed to this line). Changing outfits, hiding accessories, fixing physics or expressions at load time (in memory,
   the file untouched) are fine. The washroom stays non-sexual by design: she is clothed, the shower glass is
   frosted, the camera can't go in. Keep it that way.
3. **Her voice.** The TTS voice is a community model whose licence allows only personal, non-commercial, local use and
   forbids redistribution: the app downloads it onto the Mac (`userData/voice/`), never into the repository. Recorded
   preset lines and anything sung in her voice stay on the Mac and are never sent anywhere. No cloud voice cloning of
   the game's voice actors. How her voice is made, and what to do before training a new one: "How her voice is made"
   in docs/ARCHITECTURE.md.
4. **Secrets and personal data.** API keys are typed into the app and stored encrypted (Electron `safeStorage`) as
   `api-key.bin` / `bailian-key.bin` in the userData folder, or come from `ANTHROPIC_API_KEY` / `DASHSCOPE_API_KEY`.
   Never put keys, the owner's config, chat logs, memory files, screenshots of their screen or their personal paths
   into code, tests, commits or PR text.
5. **Privacy and safety guards are the owner's decisions.** What she may see (`src/main/sense/`: only the layers
   switched on, never private windows, calls and meetings, or the apps and sites on the "never look" lists), what she
   may do on the computer
   (`src/main/actions/`: named actions only, consent cards, the stop shortcut ⌃⌥⎋, never Terminal / System Settings /
   Keychain / password fields), and the daily spending cap. Don't loosen any of them without asking.
6. **Never push to `main`.** Work on a branch and open a pull request.

## Workflow

- The owner says what they want → a design is proposed (with pictures or short videos for anything visual) → the
  owner approves → it is built on a branch → PR → the gate (below) → merge. The owner only has to approve designs and
  app-changing PRs; everything else should move without waiting on them.
- **One change per PR**, branched from the latest `origin/main`. Name the branch after yourself and the topic (for
  example `codex/quit-log`). Don't push to other agents' branches: `claude/*` belong to Claude sessions, some of which
  may still be in flight.
- **Look at open PRs before you start.** If one touches the same files, the PR merged second merges the new `main`
  into its branch (`git merge origin/main`, no rebase or force-push on a branch with an open PR), resolves conflicts
  and runs the gate again.
- **Merging**: one PR at a time, squash merge, after the gate passed on exactly the head being merged. If the head
  doesn't contain the latest `main`, merge it onto `main` in a scratch branch and test that. Check afterwards that
  `main`'s tree equals the tested tree. Never two merges in a row without testing in between.
- **Who approves**: a PR that changes the app (anything under `src/`, `voice-service/`, `package.json`, build config)
  is merged only once the owner says yes. A PR that only fixes test scripts (`scripts/smoke-*.mjs`, `tests/`) or only
  documentation may be merged as soon as the gate passes.
- **Ask the owner first** before spending money (paid APIs or assets beyond the app's own use), deleting their data,
  shipping something that looks different from the pictures they approved, or when you are unsure what they want.
- **Language**: code comments, commit messages and PR descriptions in English. Talk to the owner in Chinese, in plain
  everyday words: they judge results by using the app, not by reading code.
- **Commits**: subject like the ones in `git log` (`Area: what she now does`, e.g. `Home: the washroom's shower is
  heard`), body saying why and what was measured. Keep your branch's commits as they are; the squash merge combines
  them. **PR description**: What · rules you chose that the owner hasn't confirmed · Not in this PR · Overlap with
  other open PRs · Tests (what ran, and what could only be checked on the Mac).
- The owner runs the app from `main` on the Mac (`git pull`, then `npm run app`). Anything that needs the real model,
  the real rooms or macOS APIs can only be confirmed there; say so in the PR. Long jobs on the Mac (renders, voice
  recording, screen recordings, full test runs) go one at a time.

## Local resources (the owner's Mac)

Models, motions, rooms, recordings and the tools that made them are on the owner's Mac only.

- **Running on the owner's Mac** (the repository at `~/phrolova-companion`): read `LOCAL.md` next to this file. It is
  not in git (`.gitignore`) and says where everything is on that Mac. Read freely; don't move, rename or delete the
  owner's files; write new things into new folders; don't switch branches in `~/phrolova-companion` (the owner runs
  the app from `main` there: use `git worktree add` and remove it when done). Ask before big downloads, long renders
  or recordings, run one long job at a time, and check the battery first (`pmset -g batt`): it is a MacBook Air,
  Apple M5, 16 GB, no CUDA.
- **Running anywhere else** (a clone from GitHub, a cloud machine): none of it is reachable. Work with the synthetic
  stand-ins the tests use (`scripts/make-test-*.mjs`); when a task really needs a real file, ask the owner to run your
  script on the Mac or to give you that one file privately. Never ask for models, voice files or her memory to be put
  anywhere public.
- The owner's private data (`弗洛洛的记忆/`: her memory and their chat logs; `config.json`) is read only when a task
  needs it, and never copied out of the Mac.

## Setup, run, test

Node ≥ 22.12, npm; [uv](https://docs.astral.sh/uv/) for the voice service; Playwright for the smoke test (on Linux
also `xvfb-run`).

```bash
npm ci                              # also fetches the Electron binary (install-electron)
npm run dev                         # run the app (on Linux add PHROLOVA_SOFTWARE_GL=1)
PHROLOVA_FAKE_CHAT=1 npm run dev    # scripted replies: no API key, no cost
npm run typecheck                   # tsc --noEmit over src/, tests/, tools/
npm test                            # node --test tests/*.test.ts, then vitest (tests/{chat,presets,workshop,phone,study,pet}/)
npm run test:voice                  # pytest for voice-service/ (downloads nothing)
npm run smoke                       # builds, then the end-to-end smoke test
npm run app                         # macOS only: package, sign and install 弗洛洛.app
```

More debugging switches (`PHROLOVA_DEBUG`, `PHROLOVA_VOICE_FAKE`, `PHROLOVA_SNAPSHOT`, …) are at the end of README.md.

### The gate (before every merge)

```bash
npm ci   # only if package-lock.json changed
npm run typecheck && npm test && npm run test:voice && npm run smoke
```

As of December 2026: unit tests about 30 s (≈620 under `node --test`, ≈660 under vitest), ≈135 voice tests, and the
smoke test ≈1550 checks in 45–50 minutes on a 4-core Linux machine without a GPU.

About the smoke test (`scripts/smoke-test.mjs`, which pulls in the other `scripts/smoke-*.mjs`):

- It launches the built app through Playwright's Electron driver with a throwaway userData folder
  (`PHROLOVA_USER_DATA`), a synthetic model, scripted chat, a fake voice engine, fake speech recognition, a fake
  Tailscale and software GL. On Linux without a display it re-runs itself under `xvfb-run`.
- Run it in the background with a log, and treat it as finished only at its last line: `SMOKE TEST PASSED` or
  `SMOKE TEST FAILED (n)`. A log that stops without that line and no process left means it was killed: run it again.
  Never run two at once on one machine. `SMOKE_SCREENSHOTS=<dir>` saves screenshots.
- There is no switch to run one section. To iterate on one, copy the helpers at the top of `smoke-test.mjs` plus
  that section into a temporary script under `scripts/` (imports are relative), run it and delete it. Some sections
  depend on what earlier ones left behind; the phone section at the end can't run alone.

### Known flaky checks

These fail now and then for reasons unrelated to any PR. Run the same tree again before investigating. Fixing them
(test-only PRs) is welcome.

- "it quits cleanly: no window opens again on the way out": `src/main/runLog.ts` writes through a stream, so a very
  fast exit can lose the last log lines the check looks for.
- The phone section failing at its start ("the phone service runs and Tailscale Serve points at it (stopped)", then a
  timeout): the smoke picks a random port in 47690–47889, inside Linux's ephemeral port range, and it is sometimes
  taken. Fix: get a free port with `listen(0)` first.
- Workshop sets "…goes where her hand goes (moved 0.00 …)": a fixed 1 s wait after turning the arm.
- "what she can hear and look at" timing out on `#eye-intro`: only 200 ms between switching on 听 and 看.
- "before sunset she wants to be on her terrace" plus ten more and a TypeError: `src/shared/whereabouts.ts` picks a
  room by weighted `Math.random`; about 3.6 % of runs pick the study.
- The terrace's "a shooting star crosses it" (along 0, bright 0, fallen 0): `src/renderer/src/study/deck.ts`'s
  `shoot()` tries 12 random spots in the picture for the star and gives up silently when none is 5–50° high. Fix:
  call `shootingStar()` again until one is out.

What keeps going wrong in new tests (each of these has failed a gate before):

- Never depend on the real clock, date, weekday or weather. Launch with `TZ=…` and fake times. Room lights by hour,
  bedtime and weekends, rainy days and "a new day starts at 04:00" have all broken tests that read the real time.
- Wait for a state by polling instead of `sleep(n)` then reading: the test machine is slow (software rendering; taking
  a thumbnail stops the render loop for over a second).
- The app writes `config.json` in place (not atomically): read it with the smoke's `readConfig`, which retries.
- Checks on the requests sent to the fake model: use `askedSince` / `withoutFolds` from `scripts/smoke-requests.mjs`,
  because memory consolidation requests come in between.
- Dragging: after `mouse.down()` wait for `state().dragging` before moving the fake cursor.
- Reading pixels: wait until the canvas has caught up with the window's new size.
- What a test sends to the main process through Playwright (`app.evaluate`, which goes through the Node inspector)
  runs at the next JavaScript function entry, even in the middle of a timer callback or other synchronous code. So a
  race that can't happen in the real app (there such inputs arrive as events between steps) can happen in the smoke.
  Where a timer and a test touch the same state, call no function between reading that state and letting go of it
  (see `glideTo` in `src/main/index.ts`), or have the test wait until it has settled.

## Code conventions

- TypeScript strict; 4-space indent, double quotes, semicolons, lines up to about 130 characters. No formatter or
  linter is configured: match the code around you.
- `src/shared/` is pure logic: no Electron, no Babylon, no DOM. `tests/*.test.ts` load it directly with Node's type
  stripping, so use explicit `.ts` extensions in its imports and only erasable TypeScript (no `enum`, `namespace` or
  constructor parameter properties). Put rules and maths there and unit-test them there.
- Main and renderer talk only over IPC, through the preload bridge `window.companion` (`src/preload/index.ts`): a new
  call needs a handler in main, a method in the preload's `api` and the call in the page. Send to windows with
  `src/main/broadcast.ts` (it skips destroyed windows).
- With `PHROLOVA_DEBUG=1` the main process exposes test hooks on `globalThis.__phrolovaMain` and the pet page exposes
  `window.__phrolova`; the smoke test drives the app through them. Add hooks there rather than test-only modes.
- Anything only a Mac has (other apps' windows via `osascript`, Spotify, the Swift helpers in `tools/mac-*`, the
  Keychain, Tailscale, screen recording) needs a fallback or a fake so the app and the tests still run on Linux.
- Comments explain behaviour in plain words from the user's side ("she sits down on its edge", "you drag her"),
  not just mechanics. Keep that style.
- User-facing text is Chinese. Her character lives in data: the persona card `src/main/chat/persona-default.md`,
  her backstory `src/main/chat/her-past/`, preset lines `src/main/presets/lines-*.json` (with `-en` twins), and, on
  the owner's Mac only, their copy of her lines from the game (`弗洛洛的记忆/游戏原文/她说过的话.md`, which never goes
  into the repository, a test or a PR). Changing how she talks is a content decision for the owner.
- A model problem (bones, weights, expressions, physics, textures) is fixed at load time in code (see
  `src/shared/physicsRepair.ts`, `src/shared/blushAdapt.ts`), never by shipping an edited model.
