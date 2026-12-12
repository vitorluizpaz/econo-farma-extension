#!/usr/bin/env node
// Chrome Web Store API v2. Credentials stay in GitHub Secrets, outside the ZIP.
// Usage: node scripts/cws-publish.mjs [--skip-if-busy] <zip>
import { execFileSync } from "node:child_process";
import { sign } from "node:crypto";
import fs from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { pathToFileURL } from "node:url";

const API = "https://chromewebstore.googleapis.com";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const SCOPE = "https://www.googleapis.com/auth/chromewebstore";
const POLL_INTERVAL_MS = 10_000;
const POLL_ATTEMPTS = 30;

export function tokenRequest(env, now = Math.floor(Date.now() / 1000)) {
  if (env.CWS_SERVICE_ACCOUNT_JSON) {
    let account;
    try {
      account = JSON.parse(env.CWS_SERVICE_ACCOUNT_JSON);
    } catch {
      throw new Error("CWS_SERVICE_ACCOUNT_JSON must be valid JSON.");
    }
    if (account?.type !== "service_account" || !account.client_email || !account.private_key) {
      throw new Error("CWS_SERVICE_ACCOUNT_JSON must contain a service account email and private key.");
    }
    const encode = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
    const payload = `${encode({ alg: "RS256", typ: "JWT" })}.${encode({
      iss: account.client_email, scope: SCOPE, aud: TOKEN_URL, iat: now, exp: now + 3600,
    })}`;
    let signature;
    try {
      signature = sign("RSA-SHA256", Buffer.from(payload), account.private_key).toString("base64url");
    } catch {
      throw new Error("The service account private key could not sign the token request.");
    }
    return new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: `${payload}.${signature}`,
    });
  }
  const missing = ["CWS_CLIENT_ID", "CWS_CLIENT_SECRET", "CWS_REFRESH_TOKEN"].filter((key) => !env[key]);
  if (missing.length) {
    throw new Error(`Configure CWS_SERVICE_ACCOUNT_JSON, or all OAuth secrets: ${missing.join(", ")}.`);
  }
  return new URLSearchParams({
    client_id: env.CWS_CLIENT_ID,
    client_secret: env.CWS_CLIENT_SECRET,
    refresh_token: env.CWS_REFRESH_TOKEN,
    grant_type: "refresh_token",
  });
}

function compareVersions(left, right) {
  const a = left.split(".").map(Number);
  const b = right.split(".").map(Number);
  for (let i = 0; i < 4; i++) {
    const delta = (a[i] ?? 0) - (b[i] ?? 0);
    if (delta) return Math.sign(delta);
  }
  return 0;
}

// Injectable I/O lets tests cover the actual upload/poll/publish sequence offline.
export async function publishPackage({
  zip, version, env = process.env, fetchFn = fetch, wait = sleep, log = console.log, skipIfBusy = false,
}) {
  const missing = ["CWS_PUBLISHER_ID", "CWS_EXTENSION_ID"].filter((key) => !env[key]);
  if (missing.length) throw new Error(`Missing environment variables: ${missing.join(", ")}.`);
  if (!/^[a-p]{32}$/.test(env.CWS_EXTENSION_ID)) throw new Error("CWS_EXTENSION_ID must be the 32-letter store ID.");
  const parts = String(version).split(".");
  if (!/^\d+(\.\d+){0,3}$/.test(version) || parts.every((part) => Number(part) === 0) ||
      parts.some((part) => Number(part) > 65535 || (part.length > 1 && part.startsWith("0")))) {
    throw new Error("The ZIP must contain a valid Chrome version.");
  }
  const credentials = tokenRequest(env);
  const item = `publishers/${encodeURIComponent(env.CWS_PUBLISHER_ID)}/items/${env.CWS_EXTENSION_ID}`;

  async function call(url, init, step) {
    let response;
    try {
      response = await fetchFn(url, { ...init, signal: AbortSignal.timeout(120_000) });
    } catch {
      throw new Error(`${step} failed: network error or request timed out.`);
    }
    // Never echo token responses or request bodies, including in failure logs.
    if (!response.ok) throw new Error(`${step} failed: HTTP ${response.status}. Check the Google API configuration and Developer Dashboard.`);
    try {
      return await response.json();
    } catch {
      throw new Error(`${step} returned invalid JSON.`);
    }
  }

  const token = await call(TOKEN_URL, { method: "POST", body: credentials }, "token request");
  if (!token.access_token) throw new Error("The token response has no access_token.");
  if (env.GITHUB_ACTIONS === "true") log(`::add-mask::${token.access_token}`);
  const auth = { Authorization: `Bearer ${token.access_token}` };
  const status = await call(`${API}/v2/${item}:fetchStatus`, { headers: auth }, "status check");
  if (status.takenDown) throw new Error("The item was taken down. Resolve it in the Developer Dashboard first.");
  const published = status.publishedItemRevisionStatus?.distributionChannels ?? [];
  if (published.some((channel) => channel.crxVersion && compareVersions(version, channel.crxVersion) < 0)) {
    throw new Error(`Version ${version} is older than the published version. Create a new version and tag.`);
  }
  if (published.some((channel) => channel.crxVersion && compareVersions(version, channel.crxVersion) === 0)) {
    log(`Version ${version} is already published; nothing to upload.`);
    return "already-published";
  }
  const pending = status.submittedItemRevisionStatus;
  if (["PENDING_REVIEW", "STAGED"].includes(pending?.state)) {
    const sameVersion = pending.distributionChannels?.some((channel) => channel.crxVersion === version);
    if (sameVersion && pending.state === "PENDING_REVIEW") {
      log(`Version ${version} is already pending review; nothing to upload.`);
      return "already-submitted";
    }
    if (skipIfBusy) {
      const activeVersion = pending.distributionChannels?.map((channel) => channel.crxVersion).filter(Boolean).join(", ") || "another version";
      log(`Submission ${activeVersion} is currently ${pending.state}; queuing ${version} until review finishes.`);
      return "queued-busy";
    }
    throw new Error("Another submission is pending review or staged. Resolve it in the Developer Dashboard before publishing.");
  }

  const upload = await call(`${API}/upload/v2/${item}:upload`, {
    method: "POST", headers: { ...auth, "Content-Type": "application/zip" }, body: zip,
  }, "upload");
  let state = upload.uploadState;
  for (let attempt = 1; state === "IN_PROGRESS" && attempt <= POLL_ATTEMPTS; attempt++) {
    log(`Upload in progress, check ${attempt}/${POLL_ATTEMPTS}.`);
    await wait(POLL_INTERVAL_MS);
    const progress = await call(`${API}/v2/${item}:fetchStatus`, { headers: auth }, "upload status check");
    state = progress.lastAsyncUploadState;
  }
  if (state !== "SUCCEEDED") throw new Error(`Upload did not succeed: uploadState=${state ?? "missing"}.`);
  if (upload.crxVersion && upload.crxVersion !== version) throw new Error("The store received an unexpected package version.");
  log(`Uploaded version ${version}.`);

  const submitted = await call(`${API}/v2/${item}:publish`, {
    method: "POST",
    headers: { ...auth, "Content-Type": "application/json" },
    body: JSON.stringify({ publishType: "DEFAULT_PUBLISH" }),
  }, "publish");
  if (!["PENDING_REVIEW", "PUBLISHED", "PUBLISHED_TO_TESTERS"].includes(submitted.state)) {
    throw new Error(`Unexpected submission state: ${submitted.state ?? "missing"}. Check the Developer Dashboard.`);
  }
  log(`Version ${version}: ${submitted.state}. It publishes automatically after Google approval.`);
  return submitted.state;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const args = process.argv.slice(2);
    const skipIfBusy = args.includes("--skip-if-busy") || process.env.CWS_WAIT_IF_BUSY === "true";
    const zipPath = args.find((arg) => !arg.startsWith("-"));
    if (!zipPath || !fs.existsSync(zipPath)) throw new Error("Usage: node scripts/cws-publish.mjs [--skip-if-busy] <existing ZIP file>.");
    const { version } = JSON.parse(execFileSync("unzip", ["-p", zipPath, "manifest.json"], { encoding: "utf8" }));
    await publishPackage({ zip: fs.readFileSync(zipPath), version, skipIfBusy });
  } catch (error) {
    console.error(`${process.env.GITHUB_ACTIONS === "true" ? "::error::" : "error: "}${error.message}`);
    process.exitCode = 1;
  }
}
