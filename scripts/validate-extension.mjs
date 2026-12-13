#!/usr/bin/env node
// Checks the extension before a person loads it in Chrome or sends it to the store.
// Usage: node scripts/validate-extension.mjs [--zip <path>] [--tag <vX.Y.Z>]
//
// Checks:
// 1. manifest.json is MV3 and its version is valid and equal to package.json (and --tag).
// 2. Every file that the manifest references exists in the package.
// 3. Every relative import, HTML src/href, CSS url() and extension path literal
//    resolves to a file in the package. No import or <script> loads remote code.
// 4. With --zip: the zip holds exactly the package files and no development files.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";

import { PACKAGE_ENTRIES, ROOT } from "./extension-files.mjs";

const { values: args } = parseArgs({
  options: { zip: { type: "string" }, tag: { type: "string" } },
});

const errors = [];
const fail = (message) => errors.push(message);
const toPosix = (p) => p.split(path.sep).join("/");
const readJson = (rel) => JSON.parse(fs.readFileSync(path.join(ROOT, rel), "utf8"));

// --- Package file list -------------------------------------------------------

function listFiles(rel) {
  const abs = path.join(ROOT, rel);
  if (!fs.existsSync(abs)) {
    fail(`package entry "${rel}" does not exist`);
    return [];
  }
  if (fs.statSync(abs).isFile()) return [rel];
  return fs
    .readdirSync(abs, { withFileTypes: true })
    .filter((entry) => entry.name !== ".DS_Store")
    .flatMap((entry) => listFiles(toPosix(path.join(rel, entry.name))));
}

const packageFiles = new Set(PACKAGE_ENTRIES.flatMap(listFiles));
const inPackage = (rel) => packageFiles.has(toPosix(path.normalize(rel)));

// --- 1. Manifest and versions -----------------------------------------------

const manifest = readJson("manifest.json");
const pkg = readJson("package.json");

if (manifest.manifest_version !== 3) {
  fail(`manifest_version must be 3, found ${manifest.manifest_version}`);
}

const version = String(manifest.version ?? "");
const parts = version.split(".");
const validVersion =
  /^\d+(\.\d+){0,3}$/.test(version) &&
  parts.every((n) => Number(n) <= 65535 && !(n.length > 1 && n.startsWith("0")));
if (!validVersion) {
  fail(`manifest version "${version}" is not valid: use 1 to 4 numbers from 0 to 65535 with no leading zeros`);
}
if (version !== pkg.version) {
  fail(`manifest.json version ${version} differs from package.json version ${pkg.version} (run "npm version" to change both)`);
}
if (args.tag !== undefined && args.tag !== `v${version}`) {
  fail(`git tag ${args.tag} differs from the manifest version (expected v${version})`);
}

// --- 2. Files that the manifest references ----------------------------------

const iconPaths = (value) => (typeof value === "string" ? [value] : Object.values(value ?? {}));
const manifestRefs = [
  manifest.background?.service_worker,
  manifest.side_panel?.default_path,
  manifest.action?.default_popup,
  manifest.options_page,
  manifest.options_ui?.page,
  ...iconPaths(manifest.icons),
  ...iconPaths(manifest.action?.default_icon),
  ...(manifest.content_scripts ?? []).flatMap((script) => [...(script.js ?? []), ...(script.css ?? [])]),
].filter(Boolean);

for (const ref of manifestRefs) {
  if (!inPackage(ref)) fail(`manifest.json references "${ref}", but the package does not include it`);
}

// --- 3. References inside the package files ---------------------------------

const IMPORT_RE = /(?:\bimport|\bexport)\s[^;]*?\bfrom\s*["']([^"']+)["']|\bimport\s*\(\s*["']([^"']+)["']\s*\)|\bimport\s+["']([^"']+)["']/g;
const HTML_REF_RE = /\b(?:src|href)\s*=\s*["']([^"']+)["']/g;
const CSS_URL_RE = /url\(\s*["']?([^"')]+?)["']?\s*\)/g;
const topDirs = PACKAGE_ENTRIES.filter((entry) => !entry.includes("."));
const EXTENSION_PATH_RE = new RegExp(
  `["'\`]((?:${topDirs.join("|")})/[\\w./-]+?\\.(?:html|js|mjs|css|png|svg|json))(?:[?#][^"'\`]*)?["'\`]`,
  "g",
);
const isExternal = (ref) => /^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(ref);
// Manifest V3 forbids remotely hosted code: every script must be in the package.
const REMOTE_RE = /^(?:https?:)?\/\//i;
const SCRIPT_SRC_RE = /<script\b[^>]*\bsrc\s*=\s*["']([^"']+)["']/gi;

function checkRef(file, ref, kind, base) {
  const clean = ref.split(/[?#]/)[0];
  if (!clean || isExternal(ref)) return;
  const target = clean.startsWith("/") ? clean.slice(1) : path.posix.join(base, clean);
  if (!inPackage(target)) fail(`${file}: ${kind} "${ref}" resolves to "${target}", which is not in the package`);
}

for (const file of packageFiles) {
  // Bundles de terceiros são autocontidos; seus recursos são copiados e
  // verificados por scripts/vendor-receipt-libs.mjs (incluindo licenças).
  if (file.startsWith("src/vendor/")) continue;
  const ext = path.extname(file);
  if (![".js", ".mjs", ".html", ".css"].includes(ext)) continue;
  const source = fs.readFileSync(path.join(ROOT, file), "utf8");
  const dir = path.posix.dirname(file);

  if (ext === ".js" || ext === ".mjs") {
    for (const match of source.matchAll(IMPORT_RE)) {
      const spec = match[1] ?? match[2] ?? match[3];
      if (REMOTE_RE.test(spec)) {
        fail(`${file}: import "${spec}" loads remote code, which Manifest V3 does not allow`);
      } else if (spec.startsWith(".") || spec.startsWith("/")) {
        checkRef(file, spec, "import", dir);
      } else if (!isExternal(spec)) {
        fail(`${file}: bare import "${spec}" does not work in an unbundled extension`);
      }
    }
    for (const match of source.matchAll(EXTENSION_PATH_RE)) checkRef(file, match[1], "extension path", "");
  } else if (ext === ".html") {
    for (const match of source.matchAll(HTML_REF_RE)) checkRef(file, match[1], "reference", dir);
    for (const match of source.matchAll(SCRIPT_SRC_RE)) {
      if (REMOTE_RE.test(match[1])) {
        fail(`${file}: <script src="${match[1]}"> loads remote code, which Manifest V3 does not allow`);
      }
    }
  } else {
    for (const match of source.matchAll(CSS_URL_RE)) {
      if (!match[1].startsWith("data:")) checkRef(file, match[1], "url()", dir);
    }
  }
}

// --- 4. The built zip -------------------------------------------------------

let zipSummary = "";
if (args.zip) {
  const zipPath = path.resolve(ROOT, args.zip);
  if (!fs.existsSync(zipPath)) {
    fail(`zip "${args.zip}" does not exist (run "npm run pack" first)`);
  } else {
    const entries = execFileSync("unzip", ["-Z1", zipPath], { encoding: "utf8" })
      .split("\n")
      .filter((entry) => entry && !entry.endsWith("/"));
    const zipFiles = new Set(entries);
    const FORBIDDEN_RE = /(^|\/)(tests?|node_modules|\.git|\.github|dist|scripts|CLAUDE-SECURITY-[^/]*)\/|(^|\/)\.DS_Store$|\.map$/;

    if (!zipFiles.has("manifest.json")) fail("the zip has no manifest.json at its root");
    for (const entry of entries) {
      if (FORBIDDEN_RE.test(entry)) fail(`the zip contains a development file: ${entry}`);
      else if (!packageFiles.has(entry)) fail(`the zip contains "${entry}", which is not a package file`);
    }
    for (const file of packageFiles) {
      if (!zipFiles.has(file)) fail(`the zip does not contain the package file "${file}"`);
    }
    const kib = (fs.statSync(zipPath).size / 1024).toFixed(1);
    zipSummary = `, zip ${args.zip} (${entries.length} files, ${kib} KiB)`;
  }
}

// --- Result -----------------------------------------------------------------

if (errors.length > 0) {
  const prefix = process.env.GITHUB_ACTIONS === "true" ? "::error::" : "error: ";
  for (const message of errors) console.error(prefix + message);
  console.error(`\n${errors.length} problem(s) found.`);
  process.exit(1);
}

console.log(`ok: manifest v${version}, ${packageFiles.size} package files checked${zipSummary}`);
