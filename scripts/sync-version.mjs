#!/usr/bin/env node
// Copies the package.json version into manifest.json.
// `npm version` runs this script through the "version" lifecycle script.
import fs from "node:fs";
import path from "node:path";

import { ROOT } from "./extension-files.mjs";

const manifestPath = path.join(ROOT, "manifest.json");
const { version } = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));

if (!/^\d+(\.\d+){0,3}$/.test(version)) {
  console.error(`Chrome cannot use version "${version}". Use 1 to 4 numbers, for example 1.2.3.`);
  process.exit(1);
}

// Replace only the value, so that the file keeps its formatting.
const source = fs.readFileSync(manifestPath, "utf8");
const updated = source.replace(/("version"\s*:\s*")[^"]*(")/, `$1${version}$2`);
if (updated === source && JSON.parse(source).version !== version) {
  console.error('manifest.json has no "version" field.');
  process.exit(1);
}
fs.writeFileSync(manifestPath, updated);
console.log(`manifest.json version: ${version}`);
