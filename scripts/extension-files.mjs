import path from "node:path";
import { fileURLToPath } from "node:url";

// The repository root. All scripts resolve paths from this folder.
export const ROOT = path.resolve(fileURLToPath(new URL("..", import.meta.url)));

// The files and folders that go into the Chrome Web Store package.
// pack.mjs zips them, and validate-extension.mjs checks them.
export const PACKAGE_ENTRIES = [
  "manifest.json",
  "LICENSE",
  "privacy.html",
  "icons",
  "background",
  "sidepanel",
  "report",
  "src",
];

export const DEFAULT_ZIP = "dist/econo-farma-extension.zip";
