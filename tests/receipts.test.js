import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { loadAccountData, saveAccountData } from "../src/core/auth.js";
import { parsePrescriptionText } from "../src/core/prescription_parser.js";
import { parsePrescriptionSources, pdfItemsToText, validatePrescriptionFile } from "../src/core/prescription_reader.js";
import { receiptVendorFiles } from "../scripts/vendor-receipt-libs.mjs";
import { ROOT } from "../scripts/extension-files.mjs";

const defaults = { cep: "88495000", radiusKm: 10, showAllStores: false, medications: [{ query: "losartana" }], enabledStores: {} };
const config = { url: "https://example.supabase.co", anonKey: "test-public-key" };
function memoryStorage() {
  const raw = { supabaseSession: { accessToken: "test-token", expiresAt: Date.now() + 3600_000, user: { id: "test-user" } } };
  return { raw,
    async get(keys) { return structuredClone(Object.fromEntries(keys.filter((key) => key in raw).map((key) => [key, raw[key]]))); },
    async set(data) { Object.assign(raw, structuredClone(data)); },
  };
}
const response = (data) => ({ ok: true, status: 200, text: async () => JSON.stringify(data) });

test("Zerar persiste [] no armazenamento local e ao reabrir a conta", async () => {
  const storage = memoryStorage();
  const options = { supabaseConfig: null };
  await saveAccountData("test-user", defaults, storage, options);
  await saveAccountData("test-user", { ...defaults, medications: [] }, storage, options);
  assert.deepEqual((await loadAccountData("test-user", defaults, storage, options)).medications, []);
});

test("salvamentos sequenciais capturam snapshots e não restauram receita antiga após Zerar", async () => {
  const storage = memoryStorage();
  let releaseFirst;
  const firstRequest = new Promise((resolve) => { releaseFirst = resolve; });
  let calls = 0;
  let cloud;
  const opts = { supabaseConfig: config, fetchImpl: async (_url, init) => {
    if (init.method === "POST") {
      calls++;
      if (calls === 1) await firstRequest;
      cloud = JSON.parse(init.body);
      return response(null);
    }
    return response([cloud]);
  } };
  const original = structuredClone(defaults);
  const saving = saveAccountData("test-user", original, storage, opts);
  original.medications.push({ query: "metformina" });
  const clearing = saveAccountData("test-user", { ...defaults, medications: [] }, storage, opts);
  releaseFirst();
  await Promise.all([saving, clearing]);
  assert.equal(calls, 2);
  assert.deepEqual(cloud.medications, []);
  assert.deepEqual((await loadAccountData("test-user", defaults, storage, opts)).medications, []);
});

test("Zerar offline mantém exclusão pendente e reenvia antes de baixar cópia antiga", async () => {
  const storage = memoryStorage();
  let cloud = structuredClone(defaults);
  let online = false;
  let reads = 0;
  const opts = { supabaseConfig: config, fetchImpl: async (_url, init) => {
    if (!online) throw new Error("offline");
    if (init.method === "POST") { cloud = JSON.parse(init.body); return response(null); }
    reads++;
    return response([cloud]);
  } };
  await assert.rejects(saveAccountData("test-user", { ...defaults, medications: [] }, storage, opts), /conexão/);
  assert.deepEqual(storage.raw.accountStates["test-user"].medications, []);
  assert.equal(storage.raw.accountStates["test-user"]._pendingSync, true);
  assert.deepEqual((await loadAccountData("test-user", defaults, storage, opts)).medications, []);
  online = true;
  assert.deepEqual((await loadAccountData("test-user", defaults, storage, opts)).medications, []);
  assert.deepEqual(cloud.medications, []);
  assert.equal(reads, 0);
  assert.equal(storage.raw.accountStates["test-user"]._pendingSync, undefined);
});

test("PDF reconstrói linhas fragmentadas em glifos e palavras por suas coordenadas", () => {
  const item = (str, x, y, width) => ({ str, transform: [12, 0, 0, 12, x, y], width, height: 12 });
  const text = pdfItemsToText([
    item("50", 120, 700, 12), item("mg", 137, 700, 12),
    item("Losar", 10, 700, 30), item("tana", 40, 700, 24),
    item("30 comprimidos", 10, 680, 90),
  ]);
  assert.equal(text, "Losartana 50 mg\n30 comprimidos");
  const [med] = parsePrescriptionText(text);
  assert.equal(med.query, "losartana");
  assert.equal(med.expectedCount, 30);
});

test("receita com nome/dose/embalagem quebrados preserva dose, mcg, decimal e caixas", () => {
  const meds = parsePrescriptionText("1. Losartana potássica\n50 mg\n30 comprimidos\n2 caixas\nTomar 1 comprimido ao dia.\n2. Levotiroxina sódica\n50 mcg\n30 comprimidos\n3. Quera LP 0,375 mg\n30 comprimidos");
  assert.equal(meds.length, 3);
  assert.equal(meds[0].query, "losartana");
  assert.equal(meds[0].quantity, 2);
  assert.equal(meds[0].expectedCount, 30);
  assert.equal(meds[1].dosageUnit, "mcg");
  assert.equal(meds[2].dosageValue, "0,375");
  assert.equal(meds[2].form, "LP");
});

test("importador valida formatos e limites antes de inicializar OCR", () => {
  for (const name of ["receita.PNG", "receita.jpg", "receita.jpeg"]) {
    assert.equal(validatePrescriptionFile({ name, type: "", size: 10 }), "image");
  }
  assert.equal(validatePrescriptionFile({ name: "receita.pdf", type: "", size: 10 }), "pdf");
  assert.throws(() => validatePrescriptionFile({ name: "receita.pdf", type: "", size: 21 * 1024 * 1024 }), /20 MB/);
  assert.throws(() => validatePrescriptionFile({ name: "arquivo.exe", type: "application/octet-stream", size: 10 }), /PNG ou JPEG/);
});

test("texto OCR e QR JSON são combinados sem perder itens nem duplicar medicamentos", () => {
  const meds = parsePrescriptionSources([
    "Losartana 50mg 30 comprimidos",
    JSON.stringify([{ name: "Metformina", dosageMg: "500", expectedCount: 60 }]),
    "Losartana 50mg 30 comprimidos",
  ]);
  assert.deepEqual(meds.map((m) => m.query), ["losartana", "metformina"]);
});

test("ruído OCR na quantidade de caixas não contamina o nome do medicamento", () => {
  for (const count of ["|", "l", "I"]) {
    const [med] = parsePrescriptionText(`2. Levotiroxina sodica 50 mcg - 30 comprimidos - ${count} caixa`);
    assert.equal(med.query, "levotiroxina");
    assert.equal(med.label, "Levotiroxina Sodica 50mcg 30cps");
  }
});

test("bibliotecas e modelo OCR no pacote são idênticos às dependências fixadas", () => {
  for (const [from, to] of receiptVendorFiles()) {
    assert.ok(fs.readFileSync(from).equals(fs.readFileSync(path.join(ROOT, to))), to);
  }
});
