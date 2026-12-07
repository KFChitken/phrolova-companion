import { describe, expect, it, vi } from "vitest";

import { DeviceStore, Pairing, PAIR_MINUTES } from "../../src/main/phone/devices";
import {
    choosePort,
    type CliRun,
    type CliSpawner,
    CLI_CANDIDATES,
    enableUrlIn,
    fakeSpawner,
    findCli,
    parseServeStatus,
    parseStatus,
    phoneUrl,
    sameTarget,
    serveCommand,
    Tailscale
} from "../../src/main/phone/tailscale";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const TARGET = "http://127.0.0.1:47615";
const DNS = "breezes-macbook-air.tail1234.ts.net";

/** A tailscale command that answers from a script; `serve` can be told to print text and wait */
function scripted(answers: { status?: { code: number; output: string }; serveStatus?: string; serve?: (onOutput: (s: string) => void) => CliRun }): {
    spawn: CliSpawner;
    calls: string[][];
} {
    const calls: string[][] = [];
    const done = (code: number, output: string): CliRun => ({ done: Promise.resolve({ code, output }), kill: () => {} });
    const spawn: CliSpawner = (_cli, args, onOutput) => {
        calls.push(args);
        if (args[0] === "status") return done(answers.status?.code ?? 0, answers.status?.output ?? "");
        if (args[0] === "serve" && args[1] === "status") return done(0, answers.serveStatus ?? "{}");
        if (args[0] === "serve" && answers.serve) return answers.serve(onOutput);
        return done(0, "");
    };
    return { spawn, calls };
}

const running = JSON.stringify({ BackendState: "Running", Self: { DNSName: `${DNS}.` }, CertDomains: [DNS] });

describe("reading tailscale's answers", () => {
    it("status: logged in, the Mac's name, HTTPS on", () => {
        expect(parseStatus(running)).toEqual({ backend: "Running", dnsName: DNS, certDomains: [DNS] });
        expect(parseStatus(JSON.stringify({ BackendState: "NeedsLogin", Self: { DNSName: "" } }))).toEqual({ backend: "NeedsLogin", dnsName: null, certDomains: [] });
        expect(parseStatus("failed to connect to local Tailscale service; is Tailscale running?")).toBeNull();
    });

    it("serve status: which HTTPS port goes where", () => {
        const map = parseServeStatus(
            JSON.stringify({
                TCP: { "443": { HTTPS: true }, "8443": { HTTPS: true }, "22": { TCPForward: "127.0.0.1:22" } },
                Web: {
                    [`${DNS}:443`]: { Handlers: { "/": { Proxy: "http://127.0.0.1:3000" } } },
                    [`${DNS}:8443`]: { Handlers: { "/": { Proxy: TARGET } } }
                }
            })
        );
        expect(map.get(443)).toBe("http://127.0.0.1:3000");
        expect(map.get(8443)).toBe(TARGET);
        expect(map.get(22)).toBeNull();
        expect(parseServeStatus("").size).toBe(0);
        expect(parseServeStatus("No serve config").size).toBe(0);
    });

    it("picks a port that already points here, else the first free one", () => {
        expect(choosePort(new Map(), TARGET, 443)).toEqual({ port: 443, already: false });
        expect(choosePort(new Map([[443, "http://127.0.0.1:3000"]]), TARGET, 443)).toEqual({ port: 8443, already: false });
        expect(choosePort(new Map([[443, "127.0.0.1:47615"]]), TARGET, 8443)).toEqual({ port: 443, already: true });
        expect(choosePort(new Map([[443, null], [8443, null], [10000, null]]), TARGET, 443)).toBeNull();
        expect(sameTarget("http://localhost:47615/", TARGET)).toBe(true);
        expect(sameTarget("http://127.0.0.1:47616", TARGET)).toBe(false);
    });

    it("finds where to turn HTTPS on, the phone's address and the command to run by hand", () => {
        const said = "Serve is not enabled on your tailnet.\nTo enable, visit:\n\n         https://login.tailscale.com/f/serve?node=nAbC123\n\n";
        expect(enableUrlIn(said)).toBe("https://login.tailscale.com/f/serve?node=nAbC123");
        expect(enableUrlIn("all good")).toBeNull();
        expect(phoneUrl(DNS, 443)).toBe(`https://${DNS}`);
        expect(phoneUrl(DNS, 8443)).toBe(`https://${DNS}:8443`);
        expect(serveCommand(CLI_CANDIDATES[0]!, 443, TARGET)).toBe(`${CLI_CANDIDATES[0]} serve --bg --https=443 ${TARGET}`);
        expect(serveCommand("/Users/a b/tailscale", 443, TARGET)).toBe(`"/Users/a b/tailscale" serve --bg --https=443 ${TARGET}`);
    });

    it("looks for the command inside the Mac app first, then on PATH", () => {
        expect(findCli((p) => p === CLI_CANDIDATES[0])).toBe(CLI_CANDIDATES[0]);
        expect(findCli((p) => p === "/opt/homebrew/bin/tailscale")).toBe("/opt/homebrew/bin/tailscale");
        expect(findCli((p) => p === "/custom/bin/tailscale", "/usr/bin:/custom/bin")).toBe("/custom/bin/tailscale");
        expect(findCli(() => false, "/usr/bin")).toBeNull();
    });
});

describe("setting up Tailscale Serve", () => {
    it("says when Tailscale isn't installed, or isn't logged in", async () => {
        expect((await new Tailscale({ findCli: () => null }).ensureServe(TARGET, 443)).state).toBe("missing");
        const off = scripted({ status: { code: 1, output: "failed to connect to local Tailscale service; is Tailscale running?\n" } });
        const r = await new Tailscale({ findCli: () => "/ts", spawn: off.spawn }).ensureServe(TARGET, 443);
        expect(r.state).toBe("stopped");
        expect(r.message).toContain("is Tailscale running");
        const login = scripted({ status: { code: 0, output: JSON.stringify({ BackendState: "NeedsLogin", Self: {} }) } });
        expect(await new Tailscale({ findCli: () => "/ts", spawn: login.spawn }).ensureServe(TARGET, 443)).toMatchObject({ state: "stopped", message: "Tailscale 还没登录" });
    });

    it("points Serve at the phone service and gives the phone's address", async () => {
        const ts = scripted({ status: { code: 0, output: running } });
        const r = await new Tailscale({ findCli: () => "/ts", spawn: ts.spawn }).ensureServe(TARGET, 443);
        expect(r).toMatchObject({ state: "ready", url: `https://${DNS}`, port: 443 });
        expect(ts.calls).toEqual([["status", "--json"], ["serve", "status", "--json"], ["serve", "--bg", "--https=443", TARGET]]);
    });

    it("leaves the owner's other Serve setups alone", async () => {
        const ts = scripted({
            status: { code: 0, output: running },
            serveStatus: JSON.stringify({ TCP: { "443": { HTTPS: true } }, Web: { [`${DNS}:443`]: { Handlers: { "/": { Proxy: "http://127.0.0.1:3000" } } } } })
        });
        const tailscale = new Tailscale({ findCli: () => "/ts", spawn: ts.spawn });
        expect(await tailscale.ensureServe(TARGET, 443)).toMatchObject({ state: "ready", url: `https://${DNS}:8443`, port: 8443 });
        // turning off: port 443 is someone else's, so nothing is turned off there
        await tailscale.stopServe(TARGET, 443);
        expect(ts.calls.some((c) => c.includes("off"))).toBe(false);
    });

    it("doesn't run serve again when it already points here", async () => {
        const ts = scripted({
            status: { code: 0, output: running },
            serveStatus: JSON.stringify({ TCP: { "443": { HTTPS: true } }, Web: { [`${DNS}:443`]: { Handlers: { "/": { Proxy: TARGET } } } } })
        });
        const tailscale = new Tailscale({ findCli: () => "/ts", spawn: ts.spawn });
        expect(await tailscale.ensureServe(TARGET, 443)).toMatchObject({ state: "ready", port: 443 });
        expect(ts.calls.filter((c) => c[0] === "serve" && c[1] !== "status")).toEqual([]);
        await tailscale.stopServe(TARGET, 443);
        expect(ts.calls[ts.calls.length - 1]).toEqual(["serve", "--https=443", "off"]);
    });

    it("waits while HTTPS is turned on in the browser, then looks again", async () => {
        let finish: (r: { code: number; output: string }) => void = () => {};
        let killed = false;
        const ts = scripted({
            status: { code: 0, output: running },
            serve: (onOutput) => {
                setTimeout(() => onOutput("Serve is not enabled on your tailnet.\nTo enable, visit:\n\n   https://login.tailscale.com/f/serve?node=n1\n"), 5);
                return {
                    done: new Promise((r) => (finish = r)),
                    kill: () => {
                        killed = true;
                        finish({ code: null as unknown as number, output: "" });
                    }
                };
            }
        });
        const onChange = vi.fn();
        const tailscale = new Tailscale({ findCli: () => "/ts", spawn: ts.spawn, onChange });
        const r = await tailscale.ensureServe(TARGET, 443);
        expect(r).toMatchObject({ state: "no-https", enableUrl: "https://login.tailscale.com/f/serve?node=n1", port: 443 });
        expect(r.manualCommand).toContain("serve --bg --https=443");
        // asking again while it waits doesn't start a second one
        expect((await tailscale.ensureServe(TARGET, 443)).state).toBe("no-https");
        expect(ts.calls.filter((c) => c[0] === "serve" && c[1] === "--bg").length).toBe(1);
        // the owner turned it on: the command finishes by itself
        finish({ code: 0, output: "Available within your tailnet" });
        await new Promise((res) => setTimeout(res, 5));
        expect(onChange).toHaveBeenCalledTimes(1);
        expect(killed).toBe(false);
    });

    it("stops waiting when the switch is turned off", async () => {
        let killed = false;
        const ts = scripted({
            status: { code: 0, output: running },
            serve: (onOutput) => {
                onOutput("To enable, visit: https://login.tailscale.com/f/serve?node=n2\n");
                return { done: new Promise(() => {}), kill: () => void (killed = true) };
            }
        });
        const tailscale = new Tailscale({ findCli: () => "/ts", spawn: ts.spawn });
        expect((await tailscale.ensureServe(TARGET, 443)).state).toBe("no-https");
        tailscale.cancelWaiting();
        expect(killed).toBe(true);
    });

    it("reports a failure with the command to run by hand", async () => {
        const ts = scripted({
            status: { code: 0, output: running },
            serve: () => ({ done: Promise.resolve({ code: 1, output: "error: something went wrong\n" }), kill: () => {} })
        });
        const r = await new Tailscale({ findCli: () => "/ts", spawn: ts.spawn }).ensureServe(TARGET, 443);
        expect(r).toMatchObject({ state: "error", message: "error: something went wrong" });
        expect(r.manualCommand).toBe(`/ts serve --bg --https=443 ${TARGET}`);
    });

    it("the pretend Tailscale for screenshots remembers what it was told", async () => {
        const tailscale = new Tailscale({ findCli: () => "/ts", spawn: fakeSpawner(DNS) });
        expect(await tailscale.ensureServe(TARGET, 443)).toMatchObject({ state: "ready", url: `https://${DNS}` });
        expect(await tailscale.ensureServe(TARGET, 443)).toMatchObject({ state: "ready", port: 443 });
        await tailscale.stopServe(TARGET, 443);
    });
});

describe("paired phones and the pairing code", () => {
    it("keeps phones by token hash; a lost token can't be read back", () => {
        const dir = mkdtempSync(join(tmpdir(), "phrolova-devices-"));
        let now = new Date("2026-12-07T10:00:00Z");
        const store = new DeviceStore(join(dir, "d.json"), () => now);
        const { device, token } = store.add("iPhone");
        expect(store.check(token)?.id).toBe(device.id);
        expect(store.check(token + "x")).toBeNull();
        expect(store.check(null)).toBeNull();
        expect(store.check("")).toBeNull();
        // seen again later: remembered, but not on every request
        now = new Date("2026-12-07T10:10:00Z");
        store.check(token);
        const again = new DeviceStore(join(dir, "d.json"), () => now);
        expect(again.list()[0]!.lastSeenAt).toBe("2026-12-07T10:10:00.000Z");
        expect(again.check(token)?.name).toBe("iPhone");
        expect(again.remove(device.id)).toBe(true);
        expect(new DeviceStore(join(dir, "d.json")).list()).toEqual([]);
    });

    it("the code is six digits, lasts ten minutes, and ends after five wrong tries", () => {
        let now = 0;
        const p = new Pairing(() => now);
        const { code, expiresAt } = p.start();
        expect(code).toMatch(/^\d{6}$/);
        expect(expiresAt).toBe(PAIR_MINUTES * 60_000);
        expect(p.take("abc")).toBe("wrong");
        expect(p.take("１２３４５６")).toBe("wrong"); // full-width digits: no crash
        now = PAIR_MINUTES * 60_000;
        expect(p.active()).toBeNull();
        expect(p.take(code)).toBe("none");
        const second = p.start().code;
        const wrong = second === "000000" ? "111111" : "000000";
        for (let i = 0; i < 5; i++) expect(p.take(wrong)).toBe("wrong");
        expect(p.take(second)).toBe("none");
        const third = p.start().code;
        expect(p.take(third)).toBe("ok");
        expect(p.take(third)).toBe("none");
    });
});
