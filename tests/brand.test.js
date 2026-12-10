/** Testes da identidade visual (manual da marca EconoFarma v1.0). */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function readBrandTokens(css) {
  const rootBlock = css.match(/:root\s*\{([^}]*)\}/);
  assert.ok(rootBlock, "bloco :root não encontrado");
  const tokens = {};
  for (const [, name, value] of rootBlock[1].matchAll(/(--ef-[\w-]+)\s*:\s*([^;]+);/g)) {
    tokens[name] = value.trim();
  }
  return tokens;
}

test("marca: ícones 16/32/48/128 do manifest existem com o tamanho declarado", () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, "manifest.json"), "utf8"));
  for (const size of ["16", "32", "48", "128"]) {
    assert.ok(manifest.icons[size], `manifest.icons sem ${size}`);
    const iconBuf = fs.readFileSync(path.join(ROOT, manifest.icons[size]));
    assert.equal(iconBuf.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
    assert.equal(iconBuf.readUInt32BE(16), Number(size));
    assert.equal(iconBuf.readUInt32BE(20), Number(size));
  }
});

test("marca: tokens do relatório exportado são iguais aos de src/assets/brand.css", async () => {
  const { REPORT_CSS } = await import("../src/core/report_html.js");
  const brandCss = fs.readFileSync(path.join(ROOT, "src/assets/brand.css"), "utf8");
  const brandTokens = readBrandTokens(brandCss);
  assert.ok(Object.keys(brandTokens).length >= 14);
  assert.deepEqual(readBrandTokens(REPORT_CSS), brandTokens);
  assert.match(brandCss, /url\("fonts\/Geist-Latin\.woff2"\)/);
  assert.ok(fs.existsSync(path.join(ROOT, "src/assets/fonts/Geist-Latin.woff2")));
  assert.ok(fs.existsSync(path.join(ROOT, "src/assets/fonts/OFL.txt")));
  for (const page of ["sidepanel/index.html", "report/report.html", "privacy.html"]) {
    assert.match(fs.readFileSync(path.join(ROOT, page), "utf8"), /src\/assets\/brand\.css/, `${page} sem brand.css`);
  }
});

test("marca: pares de texto e fundo passam no contraste WCAG AA (4,5:1)", () => {
  const tokens = readBrandTokens(fs.readFileSync(path.join(ROOT, "src/assets/brand.css"), "utf8"));
  const luminance = (hex) => {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
    const lin = (c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
    return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
  };
  const contrast = (fg, bg) => {
    const [hi, lo] = [luminance(tokens[fg]), luminance(tokens[bg])].sort((a, b) => b - a);
    return (hi + 0.05) / (lo + 0.05);
  };
  // Cada par [texto, fundo] aparece no painel lateral, no relatório ou na política de privacidade.
  const pairs = [
    ["--ef-branco", "--ef-verde"],
    ["--ef-branco", "--ef-verde-hover"],
    ["--ef-menta", "--ef-verde"],
    ["--ef-verde", "--ef-menta"],
    ["--ef-verde", "--ef-branco"],
    ["--ef-tinta", "--ef-papel"],
    ["--ef-tinta", "--ef-menta"],
    ["--ef-tinta", "--ef-trilho"],
    ["--ef-texto-2", "--ef-papel"],
    ["--ef-texto-2", "--ef-trilho"],
    ["--ef-texto-2", "--ef-menta"],
    ["--ef-legenda", "--ef-papel"],
    ["--ef-legenda", "--ef-branco"],
    ["--ef-erro", "--ef-branco"],
  ];
  for (const [fg, bg] of pairs) {
    const ratio = contrast(fg, bg);
    assert.ok(ratio >= 4.5, `${fg} sobre ${bg}: ${ratio.toFixed(2)}:1`);
  }
});
