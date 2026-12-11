import assert from "node:assert/strict";
import { test } from "node:test";

import { DEFAULT_CONFIG } from "../src/shared/config.ts";
import { DEFAULT_PHONE, deviceNameFrom, normalizePhone, splitSse } from "../src/shared/phone.ts";

test("phone settings: off by default, bad values fall back", () => {
    assert.deepEqual(DEFAULT_CONFIG.phone, DEFAULT_PHONE);
    assert.equal(DEFAULT_PHONE.enabled, false);
    assert.deepEqual(normalizePhone(undefined), DEFAULT_PHONE);
    assert.deepEqual(normalizePhone({ enabled: true, port: 80, httpsPort: 8443, keepAwake: false }), {
        enabled: true,
        port: DEFAULT_PHONE.port, // below 1024 is not ours to take
        httpsPort: 8443,
        keepAwake: false,
        offlineKey: null,
        offlineDailyUsd: 0.5
    });
    assert.equal(normalizePhone({ enabled: "yes" }).enabled, false);
    // talking on the phone while the Mac is away: off until a key is chosen; only the offered caps
    assert.equal(normalizePhone({ offlineKey: "mac", offlineDailyUsd: 2 }).offlineKey, "mac");
    assert.equal(normalizePhone({ offlineKey: "mac", offlineDailyUsd: 2 }).offlineDailyUsd, 2);
    assert.equal(normalizePhone({ offlineKey: "sk-ant-x", offlineDailyUsd: 100 }).offlineKey, null);
    assert.equal(normalizePhone({ offlineKey: "own", offlineDailyUsd: 100 }).offlineDailyUsd, 0.5);
    assert.equal(normalizePhone({ port: 50000 }).port, 50000);
});

test("the event stream is cut into whole events; pings and unfinished ones wait", () => {
    const a = splitSse('data: {"a":1}\n\n: ping\n\ndata: {"b":');
    assert.deepEqual(a.data, ['{"a":1}']);
    const b = splitSse(a.rest + '2}\n\n');
    assert.deepEqual(b.data, ['{"b":2}']);
    assert.equal(b.rest, "");
    assert.deepEqual(splitSse("data: x\r\ndata: y\r\n\r\n").data, ["x\ny"]);
});

test("a newly paired phone is named after what it is", () => {
    assert.equal(deviceNameFrom("Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148"), "iPhone");
    assert.equal(deviceNameFrom("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1"), "iPad");
    assert.equal(deviceNameFrom("Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36"), "Android 手机");
    assert.equal(deviceNameFrom("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/131.0 Safari/537.36"), "手机");
});
