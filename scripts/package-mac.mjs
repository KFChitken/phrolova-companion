#!/usr/bin/env node
// Builds 弗洛洛.app on this Mac and puts it in Applications (`npm run app`). See README「打包成独立 App」.
//
// Why: started from Terminal (`npm run dev`), every permission she needs (microphone, screen recording, automation,
// and later accessibility) is given to Terminal, and with it to everything else run there. As her own app, the
// permissions are hers alone and can be turned off for her alone.
//
// Signing: macOS remembers permissions by who signed the app. With a certificate of your own (made once in Keychain
// Access, named "Phrolova Local Signing", or any name in PHROLOVA_SIGN_IDENTITY) they survive rebuilds; signed ad
// hoc (no certificate), macOS may ask for them again after each rebuild.
//
// Options: --no-open (don't start her afterwards), --no-install (leave it in dist/).
import { execFileSync, spawnSync } from "node:child_process";
import { accessSync, constants, existsSync, mkdirSync, renameSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const APP_NAME = "弗洛洛.app";
const DEFAULT_IDENTITY = "Phrolova Local Signing";
const args = new Set(process.argv.slice(2));
const root = join(import.meta.dirname, "..");

function step(text) {
    console.log(`\n▶ ${text}`);
}

function run(cmd, argv, opts = {}) {
    const r = spawnSync(cmd, argv, { cwd: root, stdio: "inherit", ...opts });
    if (r.status !== 0) {
        console.error(`\n✗ ${cmd} ${argv.join(" ")} 失败（退出码 ${r.status ?? r.signal}）`);
        process.exit(1);
    }
}

/** The signing identity to use: its hash, or "-" (ad hoc) when there is no certificate of your own */
export function pickIdentity(listing, wanted) {
    for (const line of listing.split("\n")) {
        const m = /^\s*\d+\)\s+([0-9A-F]{40})\s+"(.+)"/.exec(line);
        if (m && m[2] === wanted) return { hash: m[1], name: m[2] };
    }
    return null;
}

/** Where the app goes: /Applications when you may write there, else ~/Applications */
function applicationsDir() {
    try {
        accessSync("/Applications", constants.W_OK);
        return "/Applications";
    } catch {
        const mine = join(homedir(), "Applications");
        mkdirSync(mine, { recursive: true });
        return mine;
    }
}

function isRunning(appPath) {
    const r = spawnSync("/usr/bin/pgrep", ["-f", `${appPath}/Contents/MacOS/`], { encoding: "utf8" });
    return r.status === 0 && r.stdout.trim() !== "";
}

if (process.argv[1] === import.meta.filename) {
    if (process.platform !== "darwin") {
        console.error("只能在 Mac 上打包「弗洛洛.app」。");
        process.exit(1);
    }
    const arch = process.arch === "arm64" ? "arm64" : "x64";
    const target = args.has("--no-install") ? null : join(applicationsDir(), APP_NAME);
    if (target && isRunning(target)) {
        console.error(`\n✗ 「弗洛洛.app」正在运行。先右键她 →「退出」（让她把这次聊天记好），再运行一次 npm run app。`);
        process.exit(1);
    }

    step("编译（npm run build）");
    run("npm", ["run", "build"]);

    step(`打包成 ${APP_NAME}（electron-builder，${arch}）`);
    run("npx", ["electron-builder", "--mac", `--${arch}`, "--publish", "never"]);
    const built = join(root, "dist", arch === "arm64" ? "mac-arm64" : "mac", APP_NAME);
    if (!existsSync(built)) {
        console.error(`\n✗ 没找到打包好的 ${built}`);
        process.exit(1);
    }

    step("签名");
    const wanted = process.env["PHROLOVA_SIGN_IDENTITY"] || DEFAULT_IDENTITY;
    const listing = spawnSync("/usr/bin/security", ["find-identity", "-p", "codesigning"], { encoding: "utf8" }).stdout ?? "";
    const identity = pickIdentity(listing, wanted);
    if (identity) console.log(`用你的证书「${identity.name}」签名：重新打包后，已经给她的权限不用再开。`);
    else
        console.log(
            `没找到叫「${wanted}」的证书，用临时签名（ad hoc）。\n` +
                "这样每次重新打包后，macOS 可能要你重新给她开一遍权限。想免掉，按 README「打包成独立 App」做一个本机签名证书（一分钟）。"
        );
    run("/usr/bin/codesign", ["--force", "--deep", "--sign", identity ? identity.hash : "-", built]);
    const verify = spawnSync("/usr/bin/codesign", ["--verify", "--deep", "--strict", built], { encoding: "utf8" });
    if (verify.status !== 0) console.warn(`（签名检查有提示，一般不影响在这台 Mac 上用：${(verify.stderr || "").trim()}）`);

    if (!target) {
        console.log(`\n✓ 打包好了：${built}`);
        process.exit(0);
    }
    step(`放进 ${target}`);
    const fresh = `${target}.new`;
    rmSync(fresh, { recursive: true, force: true });
    execFileSync("/usr/bin/ditto", [built, fresh]);
    rmSync(target, { recursive: true, force: true });
    renameSync(fresh, target);
    console.log(`\n✓ 「弗洛洛.app」在 ${target}`);
    console.log("  第一次打开时，macOS 会问麦克风、屏幕录制、自动化这些权限，按需要点允许；终端里给过的可以在系统设置里关掉。");

    if (!args.has("--no-open")) {
        step("打开她");
        run("/usr/bin/open", [target]);
    }
}
