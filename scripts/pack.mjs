#!/usr/bin/env node
// Builds the Chrome Web Store zip from PACKAGE_ENTRIES.
// Usage: node scripts/pack.mjs [--out <path>]
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";

import { DEFAULT_ZIP, PACKAGE_ENTRIES, ROOT } from "./extension-files.mjs";

const { values } = parseArgs({ options: { out: { type: "string", default: DEFAULT_ZIP } } });
const out = path.resolve(ROOT, values.out);

fs.mkdirSync(path.dirname(out), { recursive: true });
fs.rmSync(out, { force: true });

// -X leaves out extra file attributes, so the zip does not depend on the local file system.
execFileSync("zip", ["-r", "-X", "-q", out, ...PACKAGE_ENTRIES, "-x", "*.DS_Store"], {
  cwd: ROOT,
  stdio: "inherit",
});

console.log(path.relative(ROOT, out));
