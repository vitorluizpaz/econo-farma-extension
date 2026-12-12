import assert from "node:assert/strict";
import { generateKeyPairSync, verify } from "node:crypto";
import test from "node:test";

import { publishPackage, tokenRequest } from "../scripts/cws-publish.mjs";

const ENV = {
  CWS_CLIENT_ID: "test-client",
  CWS_CLIENT_SECRET: "test-secret",
  CWS_REFRESH_TOKEN: "test-refresh",
  CWS_PUBLISHER_ID: "test-publisher",
  CWS_EXTENSION_ID: "flaoodkmncdnjopciiahjjodpfodpelm",
};
const TOKEN = { access_token: "test-access-token" };
const ZIP = Buffer.from("test package bytes");
const revision = (version, state = "PUBLISHED") => ({
  state, distributionChannels: [{ crxVersion: version }],
});

function harness(replies, overrides = {}) {
  const calls = [];
  const logs = [];
  const waits = [];
  const options = {
    zip: ZIP,
    version: "1.0.3",
    env: ENV,
    log: (message) => logs.push(message),
    wait: async (ms) => { waits.push(ms); },
    fetchFn: async (url, init) => {
      calls.push({ url, ...init });
      assert.ok(init.signal instanceof AbortSignal);
      assert.ok(replies.length, `Unexpected request to ${url}`);
      const reply = replies.shift();
      if (reply instanceof Error) throw reply;
      return new Response(JSON.stringify(reply.body ?? reply), { status: reply.http ?? 200 });
    },
    ...overrides,
  };
  return { run: () => publishPackage(options), calls, logs, waits };
}

test("CWS service account signs a scoped, expiring JWT for Google's fixed token endpoint", () => {
  const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const account = {
    type: "service_account", client_email: "publisher@example.iam.gserviceaccount.com",
    private_key: privateKey.export({ format: "pem", type: "pkcs8" }),
    token_uri: "https://untrusted.example/token",
  };
  const request = tokenRequest({ CWS_SERVICE_ACCOUNT_JSON: JSON.stringify(account) }, 1700000000);
  const [header, payload, signature] = request.get("assertion").split(".");
  assert.equal(request.get("grant_type"), "urn:ietf:params:oauth:grant-type:jwt-bearer");
  assert.deepEqual(JSON.parse(Buffer.from(header, "base64url")), { alg: "RS256", typ: "JWT" });
  assert.deepEqual(JSON.parse(Buffer.from(payload, "base64url")), {
    iss: account.client_email,
    scope: "https://www.googleapis.com/auth/chromewebstore",
    aud: "https://oauth2.googleapis.com/token",
    iat: 1700000000, exp: 1700003600,
  });
  assert.ok(verify("RSA-SHA256", Buffer.from(`${header}.${payload}`), publicKey, Buffer.from(signature, "base64url")));
});

test("CWS rejects malformed service account secrets without echoing the secret", () => {
  assert.throws(() => tokenRequest({ CWS_SERVICE_ACCOUNT_JSON: "secret-value" }), /must be valid JSON/);
  assert.throws(() => tokenRequest({ CWS_SERVICE_ACCOUNT_JSON: "null" }), /service account email/);
  assert.throws(() => tokenRequest({ CWS_SERVICE_ACCOUNT_JSON: JSON.stringify({
    type: "service_account", client_email: "test@example.com", private_key: "secret-key",
  }) }), /could not sign/);
});

test("CWS fails before contacting Google when IDs, credentials or package version are invalid", async () => {
  for (const overrides of [
    { env: {} },
    { env: { ...ENV, CWS_EXTENSION_ID: "wrong-id" } },
    { env: { ...ENV, CWS_REFRESH_TOKEN: "" } },
    ...["1.0.3-beta", "1.0.65536", "01.0.3", "0.0.0"].map((version) => ({ version })),
  ]) {
    const h = harness([], overrides);
    await assert.rejects(h.run());
    assert.equal(h.calls.length, 0);
  }
});

test("CWS exchanges OAuth credentials, uploads ZIP bytes and requests automatic publication after review", async () => {
  const h = harness([TOKEN, {}, { uploadState: "SUCCEEDED", crxVersion: "1.0.3" }, { state: "PENDING_REVIEW" }]);
  assert.equal(await h.run(), "PENDING_REVIEW");
  assert.deepEqual(h.calls.map(({ url }) => url), [
    "https://oauth2.googleapis.com/token",
    `https://chromewebstore.googleapis.com/v2/publishers/test-publisher/items/${ENV.CWS_EXTENSION_ID}:fetchStatus`,
    `https://chromewebstore.googleapis.com/upload/v2/publishers/test-publisher/items/${ENV.CWS_EXTENSION_ID}:upload`,
    `https://chromewebstore.googleapis.com/v2/publishers/test-publisher/items/${ENV.CWS_EXTENSION_ID}:publish`,
  ]);
  assert.equal(h.calls[0].body.get("refresh_token"), ENV.CWS_REFRESH_TOKEN);
  assert.equal(h.calls[2].headers["Content-Type"], "application/zip");
  assert.equal(h.calls[2].headers.Authorization, `Bearer ${TOKEN.access_token}`);
  assert.equal(h.calls[2].body, ZIP);
  assert.deepEqual(JSON.parse(h.calls[3].body), { publishType: "DEFAULT_PUBLISH" });
  assert.ok(h.logs.every((line) => !line.includes(TOKEN.access_token) && !line.includes(ENV.CWS_CLIENT_SECRET)));
});

test("CWS waits for async upload success before submitting the item", async () => {
  const h = harness([TOKEN, {}, { uploadState: "IN_PROGRESS" },
    { lastAsyncUploadState: "IN_PROGRESS" }, { lastAsyncUploadState: "SUCCEEDED" }, { state: "PENDING_REVIEW" }]);
  assert.equal(await h.run(), "PENDING_REVIEW");
  assert.deepEqual(h.waits, [10000, 10000]);
  assert.ok(h.calls.at(-1).url.endsWith(":publish"));
});

test("CWS never publishes failed, unknown or permanently pending uploads", async () => {
  for (const replies of [
    [{ uploadState: "FAILED" }],
    [{}],
    [{ uploadState: "IN_PROGRESS" }, { lastAsyncUploadState: "FAILED" }],
    [{ uploadState: "IN_PROGRESS" }, ...Array.from({ length: 30 }, () => ({ lastAsyncUploadState: "IN_PROGRESS" }))],
  ]) {
    const h = harness([TOKEN, {}, ...replies]);
    await assert.rejects(h.run(), /Upload did not succeed/);
    assert.ok(h.calls.every(({ url }) => !url.endsWith(":publish")));
    assert.ok(h.waits.length <= 30);
  }
});

test("CWS reruns skip a version already published or pending review", async () => {
  for (const status of [
    { publishedItemRevisionStatus: revision("1.0.3") },
    { publishedItemRevisionStatus: revision("1.0.3.0") },
    { submittedItemRevisionStatus: revision("1.0.3", "PENDING_REVIEW") },
  ]) {
    const h = harness([TOKEN, status]);
    assert.match(await h.run(), /^already-/);
    assert.equal(h.calls.length, 2);
  }
});

test("CWS blocks older versions and another active submission without overwriting the store draft", async () => {
  for (const status of [
    { publishedItemRevisionStatus: revision("1.0.10") },
    { submittedItemRevisionStatus: revision("1.0.2", "PENDING_REVIEW") },
    { submittedItemRevisionStatus: revision("1.0.3", "STAGED") },
    { takenDown: true },
  ]) {
    const h = harness([TOKEN, status]);
    await assert.rejects(h.run(), /older|pending review or staged|taken down/);
    assert.equal(h.calls.length, 2);
  }
});

test("CWS numeric version comparison permits 1.0.10 after 1.0.9", async () => {
  const h = harness([TOKEN, { publishedItemRevisionStatus: revision("1.0.9") },
    { uploadState: "SUCCEEDED" }, { state: "PENDING_REVIEW" }], { version: "1.0.10" });
  assert.equal(await h.run(), "PENDING_REVIEW");
});

test("CWS errors do not print Google response bodies, access tokens or network exception details", async () => {
  const h = harness([{ http: 400, body: { error: "contains-secret-value" } }]);
  await assert.rejects(h.run(), (error) => /HTTP 400/.test(error.message) && !error.message.includes("contains-secret-value"));
  const network = harness([new Error("contains-secret-value")]);
  await assert.rejects(network.run(), (error) => /network error/.test(error.message) && !error.message.includes("contains-secret-value"));
  const malformed = harness([], { fetchFn: async () => new Response("not JSON") });
  await assert.rejects(malformed.run(), /invalid JSON/);
});

test("CWS stops when authentication, upload version or submission state is unexpected", async () => {
  for (const replies of [
    [{}],
    [TOKEN, {}, { uploadState: "SUCCEEDED", crxVersion: "9.0.0" }],
    [TOKEN, {}, { uploadState: "SUCCEEDED" }, { state: "REJECTED" }],
    [TOKEN, {}, { uploadState: "SUCCEEDED" }, { http: 403, body: {} }],
  ]) {
    await assert.rejects(harness(replies).run());
  }
});

test("CWS skipIfBusy queues cleanly when another version is pending review or staged", async () => {
  for (const status of [
    { submittedItemRevisionStatus: revision("1.0.3", "PENDING_REVIEW") },
    { submittedItemRevisionStatus: revision("1.0.4", "STAGED") },
  ]) {
    const h = harness([TOKEN, status], { version: "1.0.4", skipIfBusy: true });
    assert.equal(await h.run(), "queued-busy");
    assert.equal(h.calls.length, 2);
    assert.ok(h.logs.some((line) => line.includes("queuing 1.0.4")));
  }
});
