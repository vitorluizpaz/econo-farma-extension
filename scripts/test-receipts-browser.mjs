/* global chrome */
// Testes reais, offline, em Chrome MV3. Só usa usuário e receitas sintéticos.
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { chromium } from "playwright";
import { ROOT } from "./extension-files.mjs";

const profile = await fs.mkdtemp(path.join(os.tmpdir(), "comprimi-receitas-"));
const context = await chromium.launchPersistentContext(profile, {
  channel: "chromium", headless: true,
  args: [`--disable-extensions-except=${ROOT}`, `--load-extension=${ROOT}`],
  viewport: { width: 520, height: 1000 },
});
const errors = [];
let cloud = { cep: "88495000", radius_km: 0, show_all_stores: true, medications: [], enabled_stores: {} };
let failWrites = false;
try {
  await context.route(/^https?:\/\//, async (route) => {
    const request = route.request();
    if (request.url().includes("/rest/v1/user_states")) {
      if (request.method() === "POST") {
        if (failWrites) return route.fulfill({ status: 503, json: { message: "Offline de teste" } });
        cloud = request.postDataJSON();
        return route.fulfill({ status: 201, body: "" });
      }
      return route.fulfill({ json: [cloud] });
    }
    if (request.url().includes("/rpc/get_my_entitlement")) {
      return route.fulfill({ json: [{ plan: "lifetime", trial_used: false }] });
    }
    throw new Error(`Acesso externo inesperado: ${request.url()}`);
  });
  const service = context.serviceWorkers()[0] || await context.waitForEvent("serviceworker");
  const id = new URL(service.url()).host;
  const page = await context.newPage();
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(`chrome-extension://${id}/sidepanel/index.html`);
  await page.evaluate(async () => {
    await chrome.storage.local.set({ supabaseSession: {
      accessToken: "synthetic-token", expiresAt: Date.now() + 3600_000,
      user: { id: "receipt-test-user", name: "Teste de receitas", email: "teste@example.com" },
    } });
  });
  await page.reload();
  await page.locator("#app-view").waitFor({ state: "visible" });
  // Cadastro real e persistência de apresentação em doses, sem serviços externos.
  await page.locator("#toggle-add-btn").click();
  await page.locator("#new-query").fill("Avamys");
  await page.locator("#new-dosage").fill("27,5 mcg");
  await page.locator("#new-count").fill("120 doses");
  await page.locator("#new-qty").fill("2");
  await page.locator('#add-med-form button[type="submit"]').click();
  await page.waitForFunction(async () => {
    const med = (await chrome.storage.local.get("accountStates")).accountStates?.["receipt-test-user"]?.medications?.[0];
    return med?.query === "avamys" && med?.packUnit === "dose" && med?.expectedCount === 120;
  });
  await page.reload();
  await page.locator("#app-view").waitFor({ state: "visible" });
  assert.match(await page.locator("#meds-list").innerText(), /Avamys 27,5mcg 120 doses/);
  assert.match(await page.locator("#meds-list").innerText(), /Embalagens:/);
  const savedDose = await page.evaluate(async () => (await chrome.storage.local.get("accountStates")).accountStates["receipt-test-user"].medications[0]);
  assert.equal(savedDose.quantity, 2);
  assert.equal(savedDose.dosageUnit, "mcg");
  assert.equal(savedDose.expectedCount, 120);
  assert.equal(savedDose.packUnit, "dose");
  assert.equal(cloud.medications[0].packUnit, "dose");
  if (process.env.DOSES_SCREENSHOT) await page.screenshot({ path: process.env.DOSES_SCREENSHOT });
  console.log("ok: Avamys 27,5mcg 120 doses cadastrado, sincronizado e preservado ao reabrir");
  const expected = [
    ["losartana", "50", "mg", 30, 2],
    ["levotiroxina", "50", "mcg", 30, 1],
    ["quera", "0,375", "mg", 30, 1],
  ];
  const fixtures = ["receita-digital.pdf", "receita.png", "receita.jpeg", "receita-escaneada.pdf", "receita-mista.pdf", "receita-rotacionada.jpeg"];
  for (const name of fixtures) {
    const filePath = path.join(ROOT, "tests/fixtures", name);
    const bytes = (await fs.readFile(filePath)).toString("base64");
    const result = await page.evaluate(async ({ name, bytes }) => {
      const { readPrescriptionFile } = await import("../src/core/prescription_reader.js");
      const file = new File([Uint8Array.from(atob(bytes), (c) => c.charCodeAt(0))], name);
      const result = await readPrescriptionFile(file);
      return { ...result, labels: result.items.map((m) => m.label), items: result.items.map((m) => [m.query, m.dosageValue, m.dosageUnit, m.expectedCount, m.quantity]) };
    }, { name, bytes });
    const wanted = name === "receita-mista.pdf" ? [...expected, ["metformina", "500", "mg", 60, 1]] : expected;
    assert.deepEqual(result.items, wanted, `${name}\nTexto: ${result.text}\nAvisos: ${result.warnings}`);
    assert.equal(result.usedOcr, name !== "receita-digital.pdf", name);
    for (const label of result.labels) assert.doesNotMatch(label, /\bcaixas?\b/i);
    if (name === "receita-digital.pdf") assert.deepEqual(result.links, ["https://example.com/receita-teste"]);
    console.log(`ok: ${name} (${result.items.length} medicamentos, doses e embalagens conferidos)`);
  }

  // Fluxo de upload pela UI e persistência após substituir/zerar/reabrir.
  await page.locator("#toggle-rx-btn").click();
  await page.locator("#rx-file-input").setInputFiles(path.join(ROOT, "tests/fixtures/receita.jpeg"));
  await page.waitForFunction(() => document.querySelectorAll(".rx-preview-item").length === 3, null, { timeout: 90_000 });
  assert.match(await page.locator("#rx-text-input").inputValue(), /Losartana/i);
  await page.locator("#rx-replace-btn").click();
  await page.waitForFunction(async () => (await chrome.storage.local.get("accountStates")).accountStates?.["receipt-test-user"]?.medications?.length === 3);
  await page.locator("#toggle-rx-btn").click();
  await page.locator("#rx-file-input").setInputFiles(path.join(ROOT, "tests/fixtures/receita-digital.pdf"));
  await page.waitForFunction(() => document.querySelectorAll(".rx-preview-item").length === 3);
  await page.locator("#clear-meds-btn").click();
  await page.waitForFunction(() => document.querySelector("#status-box").textContent.includes("apagados"));
  assert.equal(await page.locator("#rx-text-input").inputValue(), "");
  assert.equal(await page.locator(".rx-preview-item").count(), 0);
  assert.equal(await page.locator("#rx-qr-box").innerText(), "");
  assert.deepEqual(cloud.medications, []);
  assert.equal(await page.evaluate(async () => (await chrome.storage.local.get("lastResult")).lastResult), null);
  await page.reload();
  await page.locator("#app-view").waitFor({ state: "visible" });
  assert.match(await page.locator("#meds-list").innerText(), /receita está vazia/);
  console.log("ok: Zerar limpa lista, texto, prévia, links, relatório e nuvem; receita permanece vazia ao reabrir");

  // Cancelar uma leitura em andamento deve impedir o retorno de dados antigos.
  await page.locator("#toggle-rx-btn").click();
  await page.locator("#rx-file-input").setInputFiles(path.join(ROOT, "tests/fixtures/receita.png"));
  await page.locator("#clear-meds-btn").click();
  await page.waitForFunction(() => document.querySelector("#status-box").textContent.includes("apagados"));
  await page.waitForTimeout(1500);
  assert.equal(await page.locator(".rx-preview-item").count(), 0);
  assert.equal(await page.locator("#rx-text-input").inputValue(), "");
  console.log("ok: Zerar cancela importação em andamento");

  // Falha de sincronização não pode restaurar a receita velha ao reabrir.
  await page.locator("#toggle-rx-btn").click();
  await page.locator("#rx-text-input").fill("Losartana 50 mg 30 comprimidos");
  await page.locator("#rx-parse-text-btn").click();
  await page.locator("#rx-replace-btn").click();
  await page.waitForFunction(async () => {
    const saved = (await chrome.storage.local.get("accountStates")).accountStates?.["receipt-test-user"];
    return saved?.medications?.length === 1 && !saved._pendingSync;
  });
  assert.equal(cloud.medications.length, 1);
  failWrites = true;
  await page.locator("#clear-meds-btn").click();
  await page.waitForFunction(() => document.querySelector("#status-box").textContent.includes("Não foi possível"));
  await page.reload();
  await page.locator("#app-view").waitFor({ state: "visible" });
  assert.match(await page.locator("#meds-list").innerText(), /receita está vazia/);
  failWrites = false;
  await page.reload();
  await page.locator("#app-view").waitFor({ state: "visible" });
  assert.deepEqual(cloud.medications, []);
  console.log("ok: limpeza offline preservada e sincronizada após reconectar");

  if (process.env.RECEIPTS_SCREENSHOT) {
    await page.locator("#toggle-rx-btn").click();
    await page.locator("#rx-file-input").setInputFiles(path.join(ROOT, "tests/fixtures/receita.jpeg"));
    await page.waitForFunction(() => document.querySelectorAll(".rx-preview-item").length === 3, null, { timeout: 90_000 });
    await page.locator("#rx-import-box").scrollIntoViewIfNeeded();
    await page.screenshot({ path: process.env.RECEIPTS_SCREENSHOT });
  }
  assert.deepEqual(errors, []);
  console.log("ok: nenhum erro de JavaScript/CSP e nenhum acesso a serviços reais");
} finally {
  await context.close();
  await fs.rm(profile, { recursive: true, force: true });
}
