#!/usr/bin/env node
// Uploads a zip to the Chrome Web Store (API v2) and submits it for review.
// Usage: node scripts/cws-publish.mjs <zip>
//
// Environment:
//   CWS_CLIENT_ID, CWS_CLIENT_SECRET, CWS_REFRESH_TOKEN  OAuth client and refresh token
//   CWS_PUBLISHER_ID, CWS_EXTENSION_ID                   store item that receives the zip
//
// API reference: https://developer.chrome.com/docs/webstore/using-api
import fs from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";

const API = "https://chromewebstore.googleapis.com";
const POLL_INTERVAL_MS = 10_000;
const POLL_ATTEMPTS = 30;
const REQUIRED_ENV = [
  "CWS_CLIENT_ID",
  "CWS_CLIENT_SECRET",
  "CWS_REFRESH_TOKEN",
  "CWS_PUBLISHER_ID",
  "CWS_EXTENSION_ID",
];

function die(message) {
  const prefix = process.env.GITHUB_ACTIONS === "true" ? "::error::" : "error: ";
  console.error(prefix + message);
  process.exit(1);
}

const zip = process.argv[2];
if (!zip || !fs.existsSync(zip)) die(`zip not found: ${zip ?? "(no path given)"}`);
const missing = REQUIRED_ENV.filter((name) => !process.env[name]);
if (missing.length > 0) die(`missing environment variables: ${missing.join(", ")}`);

const env = process.env;
const item = `publishers/${encodeURIComponent(env.CWS_PUBLISHER_ID)}/items/${encodeURIComponent(env.CWS_EXTENSION_ID)}`;

async function call(url, init, step) {
  const response = await fetch(url, init);
  const text = await response.text();
  let body;
  try {
    body = text ? JSON.parse(text) : {};
  } catch {
    body = { raw: text };
  }
  if (!response.ok) die(`${step} failed: HTTP ${response.status} ${JSON.stringify(body)}`);
  return body;
}

// 1. Exchange the refresh token for an access token.
const { access_token: accessToken } = await call(
  "https://oauth2.googleapis.com/token",
  {
    method: "POST",
    body: new URLSearchParams({
      client_id: env.CWS_CLIENT_ID,
      client_secret: env.CWS_CLIENT_SECRET,
      refresh_token: env.CWS_REFRESH_TOKEN,
      grant_type: "refresh_token",
    }),
  },
  "token request",
);
if (!accessToken) die("the token response has no access_token");
if (env.GITHUB_ACTIONS === "true") console.log(`::add-mask::${accessToken}`);
const auth = { Authorization: `Bearer ${accessToken}` };

// 2. Upload the zip. A large upload can finish asynchronously.
const upload = await call(
  `${API}/upload/v2/${item}:upload`,
  { method: "POST", headers: { ...auth, "Content-Type": "application/zip" }, body: fs.readFileSync(zip) },
  "upload",
);
let state = upload.uploadState;
for (let attempt = 1; state === "IN_PROGRESS" && attempt <= POLL_ATTEMPTS; attempt++) {
  console.log(`upload in progress, check ${attempt}/${POLL_ATTEMPTS}`);
  await sleep(POLL_INTERVAL_MS);
  const status = await call(`${API}/v2/${item}:fetchStatus`, { headers: auth }, "status check");
  state = status.lastAsyncUploadState;
}
if (state !== "SUCCEEDED") die(`upload did not succeed: uploadState=${state} ${JSON.stringify(upload)}`);
console.log(`uploaded ${zip}${upload.crxVersion ? ` (version ${upload.crxVersion})` : ""}`);

// 3. Submit the uploaded package for review. The store publishes it after approval.
const published = await call(
  `${API}/v2/${item}:publish`,
  {
    method: "POST",
    headers: { ...auth, "Content-Type": "application/json" },
    body: JSON.stringify({ publishType: "DEFAULT_PUBLISH" }),
  },
  "publish",
);
console.log(`submitted for review: ${JSON.stringify(published)}`);
