#!/usr/bin/env node
// Draws the Comprimi extension icons from the brand manual (section 01 Logo).
// Usage: node scripts/generate-icons.mjs
//
// Construction on a 24 x 24 grid: rounded square with corner radius 6 (25 %),
// and a centered pharmacy cross with thickness 6 and length 14.
// Each size snaps the cross to whole pixels so that its edges stay sharp.
// At 16 px the manual sets the cross by hand: 4 px stem and 10 px arms.
// The script writes RGBA PNG files with no timestamps, so the output is reproducible.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";

const ROOT = path.resolve(fileURLToPath(new URL("..", import.meta.url)));
const VERDE_COMPRIMI = [0x15, 0x7a, 0x4f];
const BRANCO = [0xff, 0xff, 0xff];
const SAMPLES = 8; // 8 x 8 samples per pixel for the anti-aliased corners

// Cross size in pixels for each icon size: [thickness, length].
const CROSS = {
  16: [4, 10],
  32: [8, 18],
  48: [12, 28],
  128: [32, 74],
};

function insideRoundedSquare(x, y, size, radius) {
  if (x < 0 || y < 0 || x > size || y > size) return false;
  const cx = Math.min(Math.max(x, radius), size - radius);
  const cy = Math.min(Math.max(y, radius), size - radius);
  return (x - cx) ** 2 + (y - cy) ** 2 <= radius ** 2;
}

function drawIcon(size) {
  const [thickness, length] = CROSS[size];
  const radius = size / 4;
  const armStart = (size - length) / 2;
  const stemStart = (size - thickness) / 2;
  const inCross = (px, py) =>
    (px >= stemStart && px < stemStart + thickness && py >= armStart && py < armStart + length) ||
    (py >= stemStart && py < stemStart + thickness && px >= armStart && px < armStart + length);

  const rgba = Buffer.alloc(size * size * 4);
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let covered = 0;
      for (let sy = 0; sy < SAMPLES; sy++) {
        for (let sx = 0; sx < SAMPLES; sx++) {
          const x = px + (sx + 0.5) / SAMPLES;
          const y = py + (sy + 0.5) / SAMPLES;
          if (insideRoundedSquare(x, y, size, radius)) covered++;
        }
      }
      const color = inCross(px, py) ? BRANCO : VERDE_COMPRIMI;
      const offset = (py * size + px) * 4;
      rgba[offset] = color[0];
      rgba[offset + 1] = color[1];
      rgba[offset + 2] = color[2];
      rgba[offset + 3] = Math.round((covered / SAMPLES ** 2) * 255);
    }
  }
  return encodePng(size, rgba);
}

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(buf) {
  let c = 0xffffffff;
  for (const byte of buf) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
}

function encodePng(size, rgba) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header[8] = 8; // bit depth
  header[9] = 6; // color type: RGBA
  // Each scanline starts with filter type 0 (None).
  const raw = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y++) {
    rgba.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", zlib.deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

for (const size of Object.keys(CROSS).map(Number)) {
  const out = path.join(ROOT, "icons", `icon${size}.png`);
  fs.writeFileSync(out, drawIcon(size));
  console.log(path.relative(ROOT, out));
}
