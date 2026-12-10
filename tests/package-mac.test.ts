// npm run app: which certificate 弗洛洛.app is signed with
import assert from "node:assert/strict";
import test from "node:test";

import { pickIdentity } from "../scripts/package-mac.mjs";

const LISTING = `
Policy: Code Signing
  Matching identities
  1) 1111111111111111111111111111111111111111 "Apple Development: someone@example.com (ABCDE12345)"
  2) 0123456789ABCDEF0123456789ABCDEF01234567 "Phrolova Local Signing" (CSSMERR_TP_NOT_TRUSTED)
     2 identities found

  Valid identities only
  1) 1111111111111111111111111111111111111111 "Apple Development: someone@example.com (ABCDE12345)"
     1 valid identities found
`;

test("her own certificate is found, even when macOS doesn't trust it", () => {
    assert.deepEqual(pickIdentity(LISTING, "Phrolova Local Signing"), { hash: "0123456789ABCDEF0123456789ABCDEF01234567", name: "Phrolova Local Signing" });
});

test("no certificate of that name: signed ad hoc", () => {
    assert.equal(pickIdentity(LISTING, "Someone Else"), null);
    assert.equal(pickIdentity("", "Phrolova Local Signing"), null);
});

test("a name is matched whole, not by its start", () => {
    assert.equal(pickIdentity(LISTING, "Phrolova Local"), null);
});
