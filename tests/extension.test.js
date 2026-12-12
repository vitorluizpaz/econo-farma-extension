import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";

import {
  ALL_STORES,
  createCustomMedication,
  createDefaultMedications,
  createStarterMedications,
  getMedicationPackageIssue,
} from "../src/core/catalog.js";
import {
  deleteAccount,
  getAuthMode,
  getAuthState,
  loadAccountData,
  loginAccount,
  logoutAccount,
  registerAccount,
  requestPasswordReset,
  saveAccountData,
  verifyPassword,
} from "../src/core/auth.js";
import { isSupabaseConfigured } from "../src/core/supabase_config.js";
import {
  buildBrowserTerms,
  computeSearchScrollOffset,
  extractProductsFromDocument,
  extractProductsFromJson,
  extractProductsFromSnapshot,
  hasQueryMatch,
  parseBrlPrices,
  shouldFinishSearchWait,
} from "../src/core/dom_extractor.js";
import {
  formatCep,
  hasConflictingPackOrDosage,
  matchesBrowserProduct,
  matchesSpec,
  normalizeCep,
} from "../src/core/matching.js";
import { extractTextFromPdfBuffer } from "../src/core/pdf_text.js";
import { parsePrescriptionText } from "../src/core/prescription_parser.js";
import { buildComparisonHtml, formatBrl } from "../src/core/report_html.js";
import { getStoresForCep, resolveCepRegion } from "../src/core/regions.js";
import {
  DEFAULT_RADIUS_KM,
  RADIUS_OPTIONS_KM,
  clearRadiusCaches,
  filterStoresByRadius,
  formatDistanceKm,
  haversineDistanceKm,
  matchStoreIdFromPharmacyName,
  normalizeRadiusKm,
} from "../src/core/radius.js";
import {
  checkComparisonEligibility,
  consumeFreeTrial,
  consumeLifetimeComparison,
  getCurrentMonthKey,
  getEntitlementState,
  readBrowserTrialState,
  redeemActivationCode,
  startMercadoPagoCheckout,
} from "../src/core/freemium.js";
import { summarizeQuotes } from "../src/core/summary.js";
import { classifyMedicationSus, resolveRemumeMunicipality } from "../src/core/sus_catalog.js";
import { findCheapestInVtexStore } from "../src/core/vtex.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

test("importação preserva liberação prolongada, aceita associações e líquidos mg/ml, e informa mg/g sem truncá-las", () => {
  const warnings = [];
  const meds = parsePrescriptionText([
    "Losartana + Hidroclorotiazida 50mg + 12,5mg 1cx",
    "Betametasona 1mg/g pomada 1 bisnaga",
    "Metformina de liberação prolongada 1000mg 1cx",
  ].join("\n"), warnings);
  assert.equal(meds.length, 2);
  assert.equal(meds[0].isCombination, true);
  assert.equal(meds[1].form, "LP");
  assert.match(meds[1].label, /LP/);
  assert.equal(warnings.length, 1);
  assert.match(warnings.join(" "), /Concentrações/);
  assert.ok(matchesSpec("Metformina de liberação prolongada 1000mg 30 comprimidos", meds[1]));
  assert.ok(!matchesSpec("Metformina 1000mg 30 comprimidos", meds[1]));
  const plain = createCustomMedication({ query: "metformina 1000mg" });
  assert.equal(plain.dosageValue, "1000");
  assert.ok(!matchesSpec("Metformina XR 1g 30 comprimidos", plain));
  assert.ok(!matchesSpec("Metformina 500mg 30 comprimidos", plain));
  assert.throws(() => createCustomMedication({ query: "betametasona", dosageMg: "1mg/g" }), /Concentrações/);
  assert.throws(() => createCustomMedication({ query: "losartana", dosageMg: "0mg" }), /positiva/);
  assert.throws(() => createCustomMedication({ query: "losartana", dosageMg: "abc" }), /positiva/);
});

test("QR JSON importa itens válidos mesmo quando outro item é inválido", () => {
  const warnings = [];
  const meds = parsePrescriptionText(JSON.stringify([
    { name: "Betametasona", dosagem: "1mg/g" },
    { label: "Rosuvastatina", dosageMg: "20mg", quantity: 2 },
  ]), warnings);
  assert.equal(meds.length, 1);
  assert.equal(meds[0].query, "rosuvastatina");
  assert.equal(meds[0].quantity, 2);
  assert.equal(warnings.length, 1);
});

test("Velija separa cápsulas por embalagem da quantidade de embalagens", () => {
  const input = { query: "Velija", dosageMg: "60" };
  assert.throws(() => createCustomMedication({ ...input, expectedCount: "120cps" }),
    /até 60 cápsulas por embalagem.*120 cápsulas no total.*60 cápsulas.*com 2\./);
  assert.throws(() => createCustomMedication({ query: "Velija 30mg 120 cápsulas", quantity: 2 }),
    /Velija 30 mg.*240 cápsulas no total.*com 4\./);
  assert.throws(() => createCustomMedication({ ...input, expectedCount: 125 }),
    /Confira a quantidade da receita/);

  const corrected = createCustomMedication({ ...input, expectedCount: "60 cápsulas", quantity: 2 });
  assert.equal(corrected.expectedCount, 60);
  assert.equal(corrected.quantity, 2);
  assert.ok(matchesSpec("Velija 60mg 60 cápsulas", corrected));
  assert.ok(!matchesSpec("Velija 30mg 60 cápsulas", corrected));
  assert.ok(!matchesSpec("Velija 60mg 30 cápsulas", corrected));
  assert.equal(createCustomMedication({ query: "Velija 60mg 60cps" }).label, "Velija 60mg 60cps");
  assert.equal(createCustomMedication({ query: "Outro medicamento", dosageMg: 60, expectedCount: 120 }).expectedCount, 120);

  assert.match(getMedicationPackageIssue({ query: "velija", dosageMg: "60mg", expectedCount: 120 }), /até 60/);
  assert.match(getMedicationPackageIssue({ query: "velija", label: "Velija 60mg 120cps" }), /até 60/);
});

test("importação de texto e QR JSON sinaliza embalagens de Velija acima da maior apresentação", () => {
  const observations = [];
  const fromText = parsePrescriptionText("Velija 60mg 120cps\nVelija 60mg 2 caixas com 60 cápsulas", observations);
  assert.equal(fromText.length, 1);
  assert.equal(fromText[0].expectedCount, 60);
  assert.equal(fromText[0].quantity, 2);
  assert.equal(observations.length, 1);
  assert.match(observations[0], /Item 1 não importado.*120 cápsulas no total.*com 2\./);

  const warnings = [];
  const fromQr = parsePrescriptionText(JSON.stringify([
    { name: "Velija", dosageMg: 30, expectedCount: 120 },
    { name: "Velija", dosageMg: 30, expectedCount: 60, quantity: 2 },
  ]), warnings);
  assert.equal(fromQr.length, 1);
  assert.equal(fromQr[0].quantity, 2);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /Velija 30 mg.*até 60 cápsulas/);
});

test("Divalcon ER 500mg sinaliza uma caixa de 120 e compara duas caixas de 60 na mesma formulação", () => {
  const invalid = "divalcon er 500mg 120cps";
  const message = /Divalcon ER 500 mg tem até 60 comprimidos por embalagem.*120 comprimidos no total.*60 comprimidos.*com 2\./;
  assert.throws(() => createCustomMedication({ query: invalid }), message);
  assert.throws(() => createCustomMedication({ query: "Divalcon", form: "ER", dosageMg: 500, expectedCount: 120 }), message);
  assert.match(getMedicationPackageIssue({ query: "divalcon", label: "Divalcon ER 500mg 120cps", dosageMg: "500", expectedCount: 120 }), message);
  assert.equal(getMedicationPackageIssue({ query: "divalcon", label: "Divalcon 500mg 120cps", dosageMg: "500", expectedCount: 120 }), "");

  const warnings = [];
  assert.deepEqual(parsePrescriptionText(invalid, warnings), []);
  assert.match(warnings[0], message);
  const corrected = createCustomMedication({ query: "divalcon er 500mg 60cps", quantity: 2 });
  assert.equal(corrected.label, "Divalcon ER 500mg 60cps");
  assert.equal(corrected.expectedCount * corrected.quantity, 120);
  assert.ok(matchesSpec("Divalcon ER 500mg 60 comprimidos revestidos", corrected));
  assert.ok(!matchesSpec("Divalcon 500mg 60 comprimidos revestidos", corrected));
  assert.ok(!matchesSpec("Divalcon ER 250mg 60 comprimidos revestidos", corrected));
});

test("embalagens líquidas (Rivotril 2,5mg/ml 20ml, Amoxicilina 250mg/5ml 150ml) são importadas, casadas e separadas de comprimidos", () => {
  const warnings = [];
  const parsed = parsePrescriptionText([
    "Rivotril 2,5mg/ml solução oral gotas 20ml - 2 frascos",
    "Amoxicilina 250mg/5ml suspensão oral 150ml 1 frasco",
  ].join("\n"), warnings);
  assert.equal(warnings.length, 0);
  assert.equal(parsed.length, 2);

  const [rivotril, amox] = parsed;
  assert.equal(rivotril.query, "rivotril");
  assert.equal(rivotril.dosageMg, "2,5mg/ml");
  assert.equal(rivotril.expectedVolumeMl, 20);
  assert.equal(rivotril.quantity, 2);
  assert.equal(rivotril.label, "Rivotril 2,5mg/ml 20ml");
  assert.equal(rivotril.susInfo.inSus, true);
  assert.equal(rivotril.susInfo.badge, "SUS • RENAME Básica");

  assert.ok(matchesSpec("Rivotril 2,5mg/ml Solução Oral Gotas 20ml Roche", rivotril));
  assert.ok(matchesSpec("Rivotril 2,5 mg/mL Frasco c/ 20 mL", rivotril));
  assert.ok(!matchesSpec("Rivotril 2mg 30 Comprimidos", rivotril));
  assert.ok(!matchesSpec("Rivotril 2,5mg/ml Solução Oral 10ml", rivotril));
  assert.ok(!matchesSpec("Rivotril 5mg/ml Solução Oral 20ml", rivotril));

  assert.equal(amox.dosageMg, "250mg/5ml");
  assert.equal(amox.expectedVolumeMl, 150);
  assert.ok(matchesSpec("Amoxicilina 250mg/5ml Suspensão Oral 150ml Medley", amox));
  assert.ok(matchesSpec("Amoxicilina 50mg/ml Suspensão Oral 150ml EMS", amox));
  assert.ok(!matchesSpec("Amoxicilina 500mg/5ml Suspensão Oral 150ml", amox));
  assert.ok(!matchesSpec("Amoxicilina 500mg 21 Cápsulas", amox));

  // Cadastro manual (Rivotril 2,5mg/ml 20ml) e isolamento contra comprimido
  const manualRivotril = createCustomMedication({
    query: "rivotril",
    dosageMg: "2,5mg/ml",
    expectedCount: "20ml",
    quantity: 1,
  });
  assert.equal(manualRivotril.label, "Rivotril 2,5mg/ml 20ml");
  assert.equal(manualRivotril.expectedVolumeMl, 20);
  assert.equal(manualRivotril.expectedCount, null);
  assert.ok(matchesSpec("Rivotril 2,5mg/ml Gotas 20ml", manualRivotril));
  assert.ok(!matchesSpec("Rivotril 2,5mg/ml Gotas 10ml", manualRivotril));
  assert.ok(!matchesSpec("Rivotril 2mg 30 Comprimidos", manualRivotril));

  const bottleOnlyRivotril = createCustomMedication({
    query: "rivotril",
    dosageMg: "2,5mg/ml",
    expectedCount: "1 frasco",
  });
  assert.equal(bottleOnlyRivotril.label, "Rivotril 2,5mg/ml 1 frasco");
  assert.equal(bottleOnlyRivotril.packUnit, "frasco");
  assert.equal(bottleOnlyRivotril.expectedCount, null);
  assert.ok(matchesSpec("Rivotril 2,5mg/ml Solução Oral Gotas 20ml", bottleOnlyRivotril));
  assert.ok(!matchesSpec("Rivotril 2mg 30 Comprimidos", bottleOnlyRivotril));

  const bottleWithMl = createCustomMedication({
    query: "rivotril",
    dosageMg: "2,5mg/ml",
    expectedCount: "1 frasco 20ml",
  });
  assert.equal(bottleWithMl.expectedVolumeMl, 20);
  assert.equal(bottleWithMl.packUnit, "ml");
  assert.throws(() => createCustomMedication({ query: "rivotril", expectedCount: "abc" }), /Embalagem|Formato de embalagem/i);

  const solidRivotril = createCustomMedication({
    query: "rivotril",
    dosageMg: "2mg",
    expectedCount: "30",
  });
  assert.ok(matchesSpec("Rivotril 2mg 30 Comprimidos", solidRivotril));
  assert.ok(!matchesSpec("Rivotril 2,5mg/ml Gotas 20ml", solidRivotril));

  // O relatório identifica a quantidade de frascos para apresentações líquidas.
  const html = buildComparisonHtml(
    [rivotril],
    {
      "Drogaria São Paulo": {
        [rivotril.key]: {
          store: "Drogaria São Paulo",
          medicationKey: rivotril.key,
          productName: "Rivotril 2,5mg/ml Solução Oral Gotas 20ml",
          price: 22.9,
          seller: "1",
          url: "https://www.drogariasaopaulo.com.br/rivotril/p",
        },
      },
    },
    "01310000"
  );
  assert.match(html, /2 frascos de Rivotril/);
});

test("estoque JSON e DOM atual têm precedência sobre preços de catálogo desatualizados", () => {
  const base = "https://www.drogaraia.com.br";
  for (const availability of ["OutOfStock", "SoldOut", "Discontinued", "PreOrder"]) {
    assert.deepEqual(extractProductsFromJson({ name: "Rosuvastatina 20mg", offers: { price: 5, availability: `https://schema.org/${availability}` } }, base), []);
  }
  const jsonTexts = [JSON.stringify({ name: "Rosuvastatina 20mg", url: "/produto", price: 5 })];
  const card = { pickedTitle: "Rosuvastatina 20mg", cardText: "Rosuvastatina 20mg R$ 25,00 Comprar", href: "/produto", attrTexts: [] };
  const available = extractProductsFromSnapshot({ jsonTexts, cards: [card] }, base);
  assert.equal(available.length, 1);
  assert.equal(available[0].price, 25);
  const empty = extractProductsFromSnapshot({ jsonTexts, cards: [{ ...card, cardText: "Rosuvastatina 20mg R$ 25,00 Produto indisponível Adicionar à lista" }] }, base);
  assert.deepEqual(empty, []);
  assert.deepEqual(parseBrlPrices("2 por R$ 19,90 cada"), []);
  assert.deepEqual(parseBrlPrices("1 por R$ 25,90 2 por R$ 19,90 cada"), [25.9]);
  assert.deepEqual(parseBrlPrices("De R$ 150,00 Por R$ 106,99"), [150, 106.99]);
});

test("VTEX respeita estoque regional negativo, quantidade e falha de simulação", async () => {
  const med = createCustomMedication({ query: "rosuvastatina", dosageMg: "20", quantity: 3 });
  const store = ALL_STORES.find((item) => item.id === "catarinense");
  let simulationMode = "empty";
  let seenQuantity;
  const mockFetch = async (url, options) => {
    if (url.includes("/regions")) return { ok: true, json: async () => [] };
    if (url.includes("/simulation")) {
      seenQuantity = JSON.parse(options.body).items[0].quantity;
      if (simulationMode === "failed") return { ok: false };
      return { ok: true, json: async () => ({ items: [{ availability: simulationMode === "available" ? "available" : "withoutStock", sellingPrice: 1990, quantity: 3 }] }) };
    }
    return { status: 200, json: async () => [{ productName: "Rosuvastatina 20mg", items: [{ itemId: "sku", sellers: [{ sellerId: "1", commertialOffer: { Price: 25, AvailableQuantity: 5 } }] }] }] };
  };
  assert.deepEqual(await findCheapestInVtexStore(store, [med], "80540-180", mockFetch), {});
  assert.equal(seenQuantity, 3);
  simulationMode = "failed";
  const fallback = (await findCheapestInVtexStore(store, [med], "80540-180", mockFetch))[med.key];
  assert.equal(fallback.price, 25);
  assert.equal(fallback.availabilityVerified, false);
  const html = buildComparisonHtml([med], { Loja: { [med.key]: fallback } }, "80540-180");
  assert.match(html, /Estoque regional não confirmado/);
  simulationMode = "available";
  const regional = (await findCheapestInVtexStore(store, [med], "80540-180", mockFetch))[med.key];
  assert.equal(regional.price, 19.9);
  assert.equal(regional.availabilityVerified, true);
});

test("VTEX usa a apresentação do SKU na correspondência", async () => {
  const med = createCustomMedication({ query: "rosuvastatina", dosageMg: "20", expectedCount: 60 });
  const store = ALL_STORES[0];
  const mockFetch = async (url) => {
    if (url.includes("/regions")) return { ok: true, json: async () => [] };
    if (url.includes("/simulation")) return { ok: false };
    return { status: 200, json: async () => [{ productName: "Rosuvastatina 20mg", items: [
      { itemId: "30", name: "30 comprimidos", sellers: [{ commertialOffer: { Price: 10, AvailableQuantity: 8 } }] },
      { itemId: "60", name: "60 comprimidos", sellers: [{ commertialOffer: { Price: 15, AvailableQuantity: 8 } }] },
    ] }] };
  };
  const quote = (await findCheapestInVtexStore(store, [med], "80540-180", mockFetch))[med.key];
  assert.equal(quote.price, 15);
  assert.match(quote.productName, /60 comprimidos/);
});

test("VTEX procura além dos oito primeiros SKUs sem repetir simulações concorrentes", async () => {
  const med = createCustomMedication({ query: "rosuvastatina", dosageMg: "20" });
  const duplicate = { ...med, key: "duplicate" };
  let simulations = 0;
  const mockFetch = async (url, options) => {
    if (url.includes("/regions")) return { ok: true, json: async () => [] };
    if (url.includes("/simulation")) {
      simulations += 1;
      const sku = Number(JSON.parse(options.body).items[0].id);
      return { ok: true, json: async () => ({ items: [{ availability: sku >= 9 ? "available" : "withoutStock", sellingPrice: sku * 100 }] }) };
    }
    return { status: 200, json: async () => [{ productName: "Rosuvastatina 20mg", items: Array.from({ length: 10 }, (_, index) => ({
      itemId: String(index + 1), sellers: [{ commertialOffer: { Price: index + 1, AvailableQuantity: 10 } }],
    })) }] };
  };
  const result = await findCheapestInVtexStore(ALL_STORES[0], [med, duplicate], "80540-180", mockFetch);
  assert.equal(result[med.key].price, 9);
  assert.equal(result[duplicate.key].price, 9);
  assert.equal(simulations, 10);
});

test("PDF rejeita arquivos inválidos, grandes e streams de expansão excessiva", async () => {
  await assert.rejects(extractTextFromPdfBuffer(Buffer.from("arquivo inválido")), /PDF válido/);
  await assert.rejects(extractTextFromPdfBuffer(new Uint8Array(21 * 1024 * 1024)), /20 MB/);
  const compressed = zlib.deflateSync(Buffer.alloc(9 * 1024 * 1024, 32));
  const bomb = Buffer.concat([
    Buffer.from("%PDF-1.4\n1 0 obj\n<< /Filter /FlateDecode >>\nstream\n"), compressed,
    Buffer.from("\nendstream\nendobj\n%%EOF"),
  ]);
  await assert.rejects(extractTextFromPdfBuffer(bomb), /limite/);
});

test("relatório mostra subtotal parcial e ignora quantidades e ofertas inválidas", () => {
  const meds = parsePrescriptionText("Rosuvastatina 20mg 1cx\nLosartana 25mg 1cx");
  const quotes = { Loja: { [meds[0].key]: { store: "Loja", price: 10, productName: "Rosuvastatina 20mg" }, [meds[1].key]: { price: NaN, productName: "Inválido" } } };
  const html = buildComparisonHtml(meds, quotes, "80540-180");
  assert.match(html, /Subtotal dos Itens Encontrados/);
  assert.match(html, /Não encontrado na consulta/);
  assert.ok(!html.includes("R$ NaN"));
  assert.equal(summarizeQuotes([{ ...meds[0], quantity: Infinity }], quotes).activeMeds.length, 0);
  assert.equal(summarizeQuotes([], quotes).storeTotals.Loja.complete, false);
});

test("SUS exige conferência de apresentações sem validação exata e relatório exporta avisos sanitizados", () => {
  for (const label of ["Fluoxetina 60mg", "Carbamazepina 500mg", "Ácido Valproico 1000mg", "Metformina XR 500mg"]) {
    const sus = classifyMedicationSus({ label });
    assert.equal(sus.status, "variant");
    assert.match(sus.badge, /Conferir apresentação/);
  }
  const html = buildComparisonHtml([], {}, "80540-180", new Date(), ["Farmácia bloqueou <script>alert(1)</script>"]);
  assert.match(html, /Avisos da consulta/);
  assert.match(html, /&lt;script&gt;alert/);
  assert.ok(!html.includes("Farmácia bloqueou <script>"));
  const cached = createCustomMedication({ query: "fluoxetina", dosageMg: "60" });
  cached.susInfo = { inSus: true, status: "exact", badge: "Classificação antiga" };
  const refreshedHtml = buildComparisonHtml([cached], {}, "80540-180");
  assert.ok(!refreshedHtml.includes("Classificação antiga"));
  assert.match(refreshedHtml, /Conferir apresentação/);
});

test("manifest.json e ícones existem e têm estrutura MV3 válida", () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, "manifest.json"), "utf8"));
  assert.equal(manifest.manifest_version, 3);
  assert.match(manifest.name, /^Comprimi\b/);
  assert.ok(manifest.name.length > 0 && manifest.name.length <= 75);
  assert.ok(manifest.description.length > 0 && manifest.description.length <= 132);
  assert.equal(manifest.minimum_chrome_version, "116");
  assert.equal(manifest.background.type, "module");
  assert.ok(manifest.permissions.includes("sidePanel"));
  assert.ok(manifest.permissions.includes("storage"));
  assert.ok(manifest.host_permissions.some((h) => h.includes("panvel.com")));
  assert.ok(manifest.host_permissions.some((h) => h.includes("drogaraia.com.br")));
  assert.ok(manifest.host_permissions.some((h) => h.includes("farmaciasnissei.com.br")));
  assert.ok(manifest.host_permissions.some((h) => h.includes("drogariaspacheco.com.br")));
  assert.ok(manifest.host_permissions.some((h) => h.includes("drogariasaopaulo.com.br")));

  for (const size of ["16", "48", "128"]) {
    const iconPath = path.join(ROOT, manifest.icons[size]);
    assert.ok(fs.existsSync(iconPath), `Falta ícone ${iconPath}`);
    const iconBuf = fs.readFileSync(iconPath);
    assert.equal(iconBuf.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
    assert.equal(iconBuf.readUInt32BE(16), Number(size));
    assert.equal(iconBuf.readUInt32BE(20), Number(size));
  }

  const sidepanelHtml = fs.readFileSync(path.join(ROOT, "sidepanel/index.html"), "utf8");
  assert.ok(sidepanelHtml.includes('id="clear-meds-btn"'));
  assert.ok(sidepanelHtml.includes('id="toggle-rx-btn"'));
  assert.ok(sidepanelHtml.includes('id="rx-file-input"'));
  assert.ok(sidepanelHtml.includes('id="open-report-btn"'));
  assert.ok(sidepanelHtml.includes('id="export-pdf-btn"'));
  assert.match(sidepanelHtml, /id="open-report-btn"[^>]*disabled/);
  assert.match(sidepanelHtml, /id="export-pdf-btn"[^>]*disabled/);
  assert.ok(!sidepanelHtml.includes('id="reset-meds-btn"'));
  assert.ok(!sidepanelHtml.includes('id="new-sus-status"'));
  assert.ok(!sidepanelHtml.includes('id="summary-kpis"'));
  assert.ok(!sidepanelHtml.includes('id="summary-items"'));
  assert.ok(!sidepanelHtml.includes('id="sus-summary-box"'));
  assert.ok(!sidepanelHtml.includes('id="export-html-btn"'));
});

test("catálogo padrão inclui os 8 medicamentos com SUS automático, RENAME, Alto Custo e Medley", () => {
  const meds = createDefaultMedications();
  assert.equal(meds.length, 8);
  const byKey = Object.fromEntries(meds.map((m) => [m.key, m]));

  assert.equal(byKey.pregabalina_150_30.brand, "Medley");
  assert.equal(byKey.pregabalina_150_30.expectedCount, 30);
  assert.equal(byKey.carbolitium_cr_450_60.susInfo.inSus, true);
  assert.equal(byKey.carbolitium_cr_450_60.susInfo.inRename, true);
  assert.equal(byKey.carbolitium_cr_450_60.susInfo.inAltoCusto, false);
  assert.equal(byKey.divalcon_er_500_60.susInfo.inSus, true);
  assert.equal(byKey.divalcon_er_500_60.susInfo.inAltoCusto, false);
  assert.equal(byKey.quera_lp_0375_30.susInfo.inSus, true);
  assert.equal(byKey.quera_lp_0375_30.susInfo.inRename, true);
  assert.equal(byKey.quera_lp_0375_30.susInfo.inAltoCusto, true);
  assert.equal(byKey.aristab_10_60.susInfo.inSus, false);
  assert.equal(byKey.velija_60_60.susInfo.inSus, false);
  assert.equal(ALL_STORES.length, 14);
});

test("classificação automática SUS/RENAME/Alto Custo funciona sem seleção manual", () => {
  const fluox = createCustomMedication({ query: "fluoxetina", dosageMg: "20", expectedCount: 30 });
  assert.equal(fluox.susInfo.inSus, true);
  assert.equal(fluox.susInfo.inRename, true);
  assert.equal(fluox.susInfo.inAltoCusto, false);

  const quetiapina = createCustomMedication({ query: "quetiapina", dosageMg: "100", expectedCount: 30 });
  assert.equal(quetiapina.susInfo.inSus, true);
  assert.equal(quetiapina.susInfo.inRename, true);
  assert.equal(quetiapina.susInfo.inAltoCusto, true);

  const lamotrigina = classifyMedicationSus({ label: "Lamotrigina 100mg 30cps" });
  assert.equal(lamotrigina.inAltoCusto, true);

  const sertralina = createCustomMedication({ query: "sertralina", dosageMg: "50", expectedCount: 30 });
  assert.equal(sertralina.susInfo.inSus, false);
  assert.equal(sertralina.susInfo.inRename, false);
});

test("região por CEP exibe Nissei em Curitiba e adapta grandes redes por UF", () => {
  const cwb = resolveCepRegion("80010-000");
  assert.equal(cwb.uf, "PR");
  assert.ok(cwb.label.includes("Curitiba"));
  const prStores = getStoresForCep(ALL_STORES, "80010000").stores.map((s) => s.name);
  assert.ok(prStores.includes("Farmácias Nissei"));
  assert.ok(prStores.includes("Drogarias Pacheco"));
  assert.ok(prStores.includes("Drogaria São Paulo"));
  assert.ok(!prStores.includes("Drogaria Venancio"));

  const bhStores = getStoresForCep(ALL_STORES, "30130-000").stores.map((s) => s.name);
  assert.ok(bhStores.includes("Drogaria Araujo"));
  assert.ok(bhStores.includes("Farmácia Indiana"));
  assert.ok(!bhStores.includes("Farmácias Nissei"));

  const rjStores = getStoresForCep(ALL_STORES, "20040-002").stores.map((s) => s.name);
  assert.ok(rjStores.includes("Drogaria Venancio"));
  assert.ok(rjStores.includes("Drogarias Pacheco"));
});

test("normalizeCep e formatCep validam e formatam CEP", () => {
  assert.equal(normalizeCep("88010-000"), "88010000");
  assert.equal(formatCep("88010000"), "88010-000");
  assert.throws(() => normalizeCep("1234"), /CEP inválido/);
});

test("matching bloqueia 30cps vs 60cps, promoções de 60% e marcas diferentes de Medley", () => {
  const byKey = Object.fromEntries(createDefaultMedications().map((m) => [m.key, m]));

  assert.ok(matchesSpec("Carbolitium CR 450mg 60 Comprimidos", byKey.carbolitium_cr_450_60));
  assert.ok(!matchesSpec("Carbolitium CR 450mg 30 Comprimidos 60% desconto", byKey.carbolitium_cr_450_60));
  assert.ok(!matchesSpec("Carbolitium CR 450mg 30 Comprimidos Retire em 60 minutos", byKey.carbolitium_cr_450_60));
  assert.ok(!matchesSpec("Carbolitium 300mg 60 Comprimidos", byKey.carbolitium_cr_450_60));

  assert.ok(
    !matchesBrowserProduct(
      {
        name: "Carbolitium CR 450mg 30 Comprimidos",
        context: "Carbolitium CR 450mg 30 Comprimidos 60 minutos",
        price: 58.9,
        url: "https://www.panvel.com/p/30",
      },
      byKey.carbolitium_cr_450_60
    )
  );
  assert.ok(hasConflictingPackOrDosage("Carbolitium 450mg 30cps", byKey.carbolitium_cr_450_60));

  assert.ok(matchesSpec("Pregabalina 150mg 30 Cápsulas Duras Medley", byKey.pregabalina_150_30));
  assert.ok(!matchesSpec("Pregabalina Teuto 150mg 30 Cápsulas", byKey.pregabalina_150_30));
  assert.ok(!matchesSpec("Pregabalina 150mg 60 Cápsulas Medley", byKey.pregabalina_150_30));

  const custom = createCustomMedication({
    query: "sertralina",
    dosageMg: "50",
    expectedCount: 30,
    brand: "Eurofarma",
    susStatus: "none",
  });
  assert.ok(matchesSpec("Cloridrato de Sertralina 50mg 30 Comprimidos Eurofarma", custom));
  assert.ok(!matchesSpec("Sertralina 100mg 30 Comprimidos Eurofarma", custom));
});

test("parseBrlPrices e extractProductsFromJson ignoram parcelas e ofertas promocionais", () => {
  assert.deepEqual(
    parseBrlPrices("De R$ 150,00 Por R$ 106,99 em 3x de R$ 35,66 Economize R$ 43,01"),
    [150.0, 106.99]
  );

  const jsonProducts = extractProductsFromJson(
    {
      props: {
        pageProps: {
          products: [
            {
              name: "Velija 60mg 60 Cápsulas",
              bestPrice: 180.99,
              url: "/velija-60mg-60-capsulas",
            },
          ],
        },
      },
    },
    "https://www.drogaraia.com.br"
  );
  assert.equal(jsonProducts.length, 1);
  assert.equal(jsonProducts[0].price, 180.99);
  assert.equal(jsonProducts[0].url, "https://www.drogaraia.com.br/velija-60mg-60-capsulas");
  assert.ok(hasQueryMatch(jsonProducts, "velija 60"));
});

test("extractProductsFromDocument ignora header/nav e wrappers multi-produto", () => {
  function makeEl({ tagName, textContent, attrs = {}, children = [], closestTags = [] }) {
    return {
      tagName: tagName.toUpperCase(),
      textContent,
      children,
      _attrs: attrs,
      getAttribute(name) {
        return this._attrs[name] ?? null;
      },
      closest(sel) {
        const wanted = sel.split(",").map((s) => s.trim().toLowerCase());
        return wanted.some((w) => closestTags.includes(w)) ? {} : null;
      },
      querySelector(sel) {
        return this.querySelectorAll(sel)[0] || null;
      },
      querySelectorAll(sel) {
        const out = [];
        const parts = sel.split(",").map((s) => s.trim().toLowerCase());
        const visit = (node) => {
          for (const child of node.children || []) {
            const t = child.tagName.toLowerCase();
            if (
              parts.some((p) => {
                if (p === t) return true;
                if (p === "a[href]") return t === "a" && Boolean(child.getAttribute("href"));
                if (p === "h2" || p === "h3" || p === "h4") return t === p;
                return false;
              })
            ) {
              out.push(child);
            }
            visit(child);
          }
        };
        visit(this);
        return out;
      },
    };
  }

  const link30 = makeEl({
    tagName: "a",
    textContent: "Carbolitium CR 450mg 30cp",
    attrs: { href: "/p/30" },
  });
  const card30 = makeEl({
    tagName: "div",
    textContent: "Carbolitium CR 450mg 30cp R$ 59,90",
    children: [link30],
  });

  const link60 = makeEl({
    tagName: "a",
    textContent: "Carbolitium CR 450mg 60cp",
    attrs: { href: "/p/60" },
  });
  const card60 = makeEl({
    tagName: "div",
    textContent: "Carbolitium CR 450mg 60cp R$ 112,90",
    children: [link60],
  });

  const multiWrapper = makeEl({
    tagName: "div",
    textContent: "Carbolitium CR 450mg 30cp R$ 59,90 Carbolitium CR 450mg 60cp R$ 112,90",
    children: [card30, card60],
  });

  const headerCard = makeEl({
    tagName: "div",
    textContent: "Frete grátis R$ 150,00",
    children: [makeEl({ tagName: "a", textContent: "Frete", attrs: { href: "/frete" }, closestTags: ["header"] })],
    closestTags: ["header"],
  });

  const fakeDoc = {
    querySelectorAll(sel) {
      if (sel.includes("script")) return [];
      return [headerCard, multiWrapper, card30, card60];
    },
  };

  const products = extractProductsFromDocument(fakeDoc, "https://www.panvel.com");
  assert.equal(products.length, 2);
  assert.deepEqual(
    products.map((p) => p.price),
    [59.9, 112.9]
  );
});

test("getSpacedText e JSON brand permitem casar cards fragmentados da Droga Raia", () => {
  const byKey = Object.fromEntries(createDefaultMedications().map((m) => [m.key, m]));

  // Tags adjacentes sem espaços entre si: textContent concatenaria "75mg30", getSpacedText preserva espaços
  const span1 = {
    nodeType: 1,
    tagName: "H2",
    childNodes: [{ nodeType: 3, nodeValue: "Alenthus XR" }],
    children: [],
    getAttribute: () => null,
    closest: () => null,
    querySelector: () => null,
    querySelectorAll: () => [],
    textContent: "Alenthus XR",
  };
  const span2 = {
    nodeType: 1,
    tagName: "SPAN",
    childNodes: [{ nodeType: 3, nodeValue: "75mg" }],
    children: [],
    getAttribute: () => null,
    closest: () => null,
    querySelector: () => null,
    querySelectorAll: () => [],
    textContent: "75mg",
  };
  const span3 = {
    nodeType: 1,
    tagName: "SPAN",
    childNodes: [{ nodeType: 3, nodeValue: "30 Cápsulas" }],
    children: [],
    getAttribute: () => null,
    closest: () => null,
    querySelector: () => null,
    querySelectorAll: () => [],
    textContent: "30 Cápsulas",
  };
  const buyAnchor = {
    nodeType: 1,
    tagName: "A",
    childNodes: [{ nodeType: 3, nodeValue: "R$ 99,90" }],
    children: [],
    getAttribute: (n) => (n === "href" ? "/alenthus-xr-75mg.html" : null),
    closest: () => null,
    querySelector: () => null,
    querySelectorAll: () => [],
    textContent: "R$ 99,90",
  };
  const raiaCard = {
    nodeType: 1,
    tagName: "ARTICLE",
    childNodes: [span1, span2, span3, buyAnchor],
    children: [span1, span2, span3, buyAnchor],
    getAttribute: () => null,
    closest: () => null,
    querySelector(sel) {
      if (sel === "a[href]") return buyAnchor;
      if (sel === "h2") return span1;
      return null;
    },
    querySelectorAll(sel) {
      if (sel === "a[href]") return [buyAnchor];
      if (sel === "h2" || sel.includes("h2")) return [span1];
      return [];
    },
    textContent: "Alenthus XR75mg30 CápsulasR$ 99,90",
  };

  const fakeDoc = {
    querySelectorAll(sel) {
      if (sel.includes("script")) return [];
      return [raiaCard];
    },
  };

  const domProducts = extractProductsFromDocument(fakeDoc, "https://www.drogaraia.com.br");
  assert.equal(domProducts.length, 1);
  assert.ok(matchesBrowserProduct(domProducts[0], byKey.alenthus_xr_75_30));

  // JSON-LD / __NEXT_DATA__ com valueTo e brand separado do título
  const jsonProducts = extractProductsFromJson(
    {
      props: {
        pageProps: {
          products: [
            {
              name: "Pregabalina 150mg 30 Cápsulas Duras Genérico",
              brand: "Medley",
              valueTo: 61.9,
              url: "/pregabalina-150mg-medley.html",
            },
          ],
        },
      },
    },
    "https://www.drogaraia.com.br"
  );
  assert.equal(jsonProducts.length, 1);
  assert.ok(matchesBrowserProduct(jsonProducts[0], byKey.pregabalina_150_30));

  // Título truncado em <h2>, mas completo em img[alt]
  const truncatedH2 = {
    nodeType: 1,
    tagName: "H2",
    childNodes: [{ nodeType: 3, nodeValue: "Pregabalina 150mg..." }],
    children: [],
    getAttribute: () => null,
    closest: () => null,
    querySelector: () => null,
    querySelectorAll: () => [],
    textContent: "Pregabalina 150mg...",
  };
  const imgFull = {
    nodeType: 1,
    tagName: "IMG",
    childNodes: [],
    children: [],
    getAttribute: (n) =>
      n === "alt" ? "Pregabalina 150mg Com 30 Cápsulas Duras Genérico Medley" : null,
    textContent: "",
  };
  const anchorTrunc = {
    nodeType: 1,
    tagName: "A",
    childNodes: [truncatedH2, { nodeType: 3, nodeValue: "R$ 61,50" }],
    children: [truncatedH2],
    getAttribute: (n) => (n === "href" ? "/pregabalina-medley.html" : null),
    closest: () => null,
    querySelector: () => null,
    querySelectorAll: () => [],
    textContent: "Pregabalina 150mg... R$ 61,50",
  };
  const truncCard = {
    nodeType: 1,
    tagName: "ARTICLE",
    childNodes: [imgFull, anchorTrunc],
    children: [imgFull, anchorTrunc],
    getAttribute: () => null,
    closest: () => null,
    querySelector(sel) {
      if (sel === "a[href]") return anchorTrunc;
      if (sel === "h2") return truncatedH2;
      return null;
    },
    querySelectorAll(sel) {
      if (sel === "a[href]") return [anchorTrunc];
      if (sel === "img[alt]") return [imgFull];
      if (sel === "h2" || sel.includes("h2")) return [truncatedH2];
      return [];
    },
    textContent: "Pregabalina 150mg... R$ 61,50",
  };
  const truncDoc = {
    querySelectorAll(sel) {
      if (sel.includes("script")) return [];
      return [truncCard];
    },
  };
  const truncProducts = extractProductsFromDocument(truncDoc, "https://www.drogaraia.com.br");
  assert.equal(truncProducts.length, 1);
  assert.equal(
    truncProducts[0].name,
    "Pregabalina 150mg Com 30 Cápsulas Duras Genérico Medley"
  );
  assert.ok(matchesBrowserProduct(truncProducts[0], byKey.pregabalina_150_30));
});

test("findCheapestInVtexStore considera campo brand e simulação regional", async () => {
  const meds = createDefaultMedications().filter((m) => m.key === "pregabalina_150_30");
  const store = ALL_STORES[0];

  const mockFetch = async (url) => {
    if (url.includes("/regions")) {
      return { ok: true, status: 200, json: async () => [{ sellers: [{ id: "flp1" }] }] };
    }
    if (url.includes("/products/search")) {
      return {
        ok: true,
        status: 200,
        json: async () => [
          {
            productName: "Pregabalina 150mg Com 30 Capsulas Teuto",
            brand: "Teuto",
            link: "/preg-teuto/p",
            items: [{ itemId: "1", sellers: [] }],
          },
          {
            productName: "Pregabalina 150mg Com 30 Capsulas Generico",
            brand: "Medley",
            link: "/preg-medley/p",
            items: [{ itemId: "2", sellers: [] }],
          },
        ],
      };
    }
    if (url.includes("/simulation")) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          items: [{ seller: "flp1", availability: "available", sellingPrice: 6157 }],
        }),
      };
    }
    throw new Error(`Unexpected URL: ${url}`);
  };

  const quotes = await findCheapestInVtexStore(store, meds, "88010-000", mockFetch);
  assert.equal(quotes.pregabalina_150_30.price, 61.57);
  assert.equal(quotes.pregabalina_150_30.seller, "flp1");
});

test("summarizeQuotes e buildComparisonHtml calculam totais, SUS e sanitizam HTML", () => {
  const meds = createDefaultMedications().slice(0, 4);
  meds[0].quantity = 2;
  const quotesByStore = {
    "Farmácia A": {
      [meds[0].key]: {
        store: "Farmácia A",
        medicationKey: meds[0].key,
        productName: "Carbolitium <script>alert(1)</script>",
        price: 100.0,
        seller: "1",
        url: "https://a.example/1",
      },
      [meds[1].key]: {
        store: "Farmácia A",
        medicationKey: meds[1].key,
        productName: "Divalcon",
        price: 180.0,
        seller: "1",
        url: "javascript:alert(1)",
      },
    },
    "Farmácia B": {
      [meds[0].key]: {
        store: "Farmácia B",
        medicationKey: meds[0].key,
        productName: "Carbolitium B",
        price: 110.0,
        seller: "1",
        url: "https://b.example/1",
      },
    },
  };

  const summary = summarizeQuotes(meds, quotesByStore);
  assert.equal(summary.optimalTotal, 380.0);
  assert.equal(summary.storeTotals["Farmácia A"].total, 380.0);
  assert.equal(summary.storeTotals["Farmácia B"].complete, false);
  assert.equal(formatBrl(1234.5), "R$ 1.234,50");

  const html = buildComparisonHtml(meds, quotesByStore, "88010000", new Date("2026-12-06T15:00:00Z"));
  assert.ok(html.includes("88010-000"));
  assert.ok(html.includes("Disponibilidade Automática: SUS, RENAME e Alto Custo (CEAF)"));
  assert.ok(html.includes("SUS • RENAME Básica (300mg)"));
  assert.ok(html.includes("SUS • Alto Custo CEAF (outras doses)"));
  assert.ok(!html.includes("<script>alert(1)</script>"));
  assert.ok(html.includes("&lt;script&gt;alert(1)&lt;/script&gt;"));
  assert.ok(!html.includes("javascript:alert(1)"));
});

test("relatório associa os subtotais à quantidade e à apresentação de cada medicamento", () => {
  const meds = [
    { key: "dipirona", label: "Dipirona 500mg", quantity: 2 },
    { key: "gotas", label: "Dipirona gotas 20ml", quantity: 1, expectedVolumeMl: 20 },
    { key: "ampola", label: "Dipirona 2ml, 1 ampola", quantity: 2, expectedVolumeMl: 2 },
  ];
  const quotes = Object.fromEntries(meds.map(({ key, label }, index) => [key, {
    store: "Farmácia A",
    productName: label,
    price: [15, 8, 9][index],
  }]));
  const html = buildComparisonHtml(meds, { "Farmácia A": quotes }, "88010000");
  assert.match(html, /class="best-summary-price">R\$ 30,00<\/strong>\s*<div class="unit-note">2 caixas de Dipirona 500mg/);
  assert.match(html, /<strong>2 caixas de Dipirona 500mg<\/strong>\s*<\/div>\s*<div class="plan-right">\s*<strong>R\$ 30,00/);
  assert.match(html, /R\$ 15,00 por embalagem/);
  assert.match(html, /1 frasco de Dipirona gotas 20ml/);
  assert.match(html, /2 embalagens de Dipirona 2ml, 1 ampola/);
  assert.match(html, /class="plan-subtotal">R\$ 56,00/);
});

test("parsePrescriptionText extrai medicamentos, laboratório, caixas e status SUS automaticamente", () => {
  const rxText = `
    RECEITUÁRIO DE CONTROLE ESPECIAL
    Paciente: João da Silva
    Uso Oral
    1. Carbolitium CR 450mg - 60 comprimidos .................. 2 caixas
    Tomar 1 comprimido ao dia.
    2) Pregabalina 150mg Medley (30 cápsulas) - 1 caixa
    3. Quera LP 0,375mg c/ 30 comp
    • Cloridrato de Sertralina 50mg - 30cp
  `;
  const meds = parsePrescriptionText(rxText);
  assert.equal(meds.length, 4);

  assert.equal(meds[0].query, "carbolitium");
  assert.equal(meds[0].dosageMg, "450");
  assert.equal(meds[0].form, "CR");
  assert.equal(meds[0].expectedCount, 60);
  assert.equal(meds[0].quantity, 2);
  assert.equal(meds[0].susInfo.inSus, true);
  assert.ok(matchesSpec("Carbolitium CR 450mg 60 Comprimidos Eurofarma", meds[0]));
  assert.ok(!matchesSpec("Carbolitium CR 450mg 30 Comprimidos", meds[0]));

  assert.equal(meds[1].query, "pregabalina");
  assert.equal(meds[1].brand, "Medley");
  assert.equal(meds[1].expectedCount, 30);
  assert.equal(meds[1].susInfo.inSus, false);
  assert.ok(matchesSpec("Pregabalina 150mg Com 30 Cápsulas Medley Genérico", meds[1]));
  assert.ok(!matchesSpec("Pregabalina 150mg 30 Cápsulas Teuto", meds[1]));

  assert.equal(meds[2].susInfo.inAltoCusto, true);
  assert.equal(meds[3].query, "sertralina");

  const fromJsonQr = parsePrescriptionText(
    JSON.stringify([{ name: "Velija", dosageMg: "60", expectedCount: 60, quantity: 1 }])
  );
  assert.equal(fromJsonQr.length, 1);
  assert.equal(fromJsonQr[0].query, "velija");
});

test("extractTextFromPdfBuffer descomprime FlateDecode e captura /URI do QR Code", async () => {
  const contentStream = Buffer.from(
    "BT /F1 12 Tf 72 720 Td (1. Carbolitium CR 450mg - 60 comprimidos) Tj T* (2. Pregabalina 150mg Medley - 30 capsulas) Tj ET",
    "latin1"
  );
  const compressed = zlib.deflateSync(contentStream);
  const pdfBytes = Buffer.concat([
    Buffer.from(
      "%PDF-1.4\n1 0 obj\n<< /Type /Annot /A << /S /URI /URI (https://prescricao.cfm.org.br/validar/xyz) >> >>\nendobj\n2 0 obj\n<< /Length " +
        compressed.length +
        " /Filter /FlateDecode >>\nstream\n",
      "latin1"
    ),
    compressed,
    Buffer.from("\nendstream\nendobj\n%%EOF", "latin1"),
  ]);

  const { text, links } = await extractTextFromPdfBuffer(pdfBytes);
  assert.ok(text.includes("Carbolitium CR 450mg - 60 comprimidos"));
  assert.ok(text.includes("Pregabalina 150mg Medley - 30 capsulas"));
  assert.deepEqual(links, ["https://prescricao.cfm.org.br/validar/xyz"]);

  const parsed = parsePrescriptionText(text);
  assert.equal(parsed.length, 2);
  assert.equal(parsed[1].brand, "Medley");
});

test("parsePrescriptionText e matching tratam dosagens mcg e classificam SUS/RENAME corretamente", () => {
  const rxReal = `
    1. Rosuvastatina 20mg ------------------------- 1cx
    2. Losartana 25mg ---------------------------1cx
    3. Hidroclorotiazida 25mg ------------------------1cx
    4. Metformina 1000mg --------------------------1cx
    5. Levotiroxina sódica 50mcg ------------------------1cx
  `;
  const meds = parsePrescriptionText(rxReal);
  assert.equal(meds.length, 5);

  const [rosu, los, hctz, met, levo] = meds;

  assert.equal(rosu.susInfo.inSus, false);
  assert.equal(rosu.susInfo.inRename, false);

  assert.equal(los.susInfo.inSus, true);
  assert.equal(los.susInfo.inRename, true);
  assert.equal(los.susInfo.status, "variant");
  assert.ok(los.susInfo.badge.includes("50mg"));

  assert.equal(hctz.susInfo.inSus, true);
  assert.equal(hctz.susInfo.status, "exact");

  assert.equal(met.susInfo.inSus, true);
  assert.equal(met.susInfo.status, "variant");
  assert.ok(met.susInfo.badge.includes("500/850mg"));

  assert.equal(levo.dosageValue, "50");
  assert.equal(levo.dosageUnit, "mcg");
  assert.equal(levo.browserQuery, "levotiroxina 50");
  assert.equal(levo.susInfo.inSus, true);
  assert.equal(levo.susInfo.inRename, true);
  assert.equal(levo.susInfo.status, "exact");

  assert.ok(matchesSpec("Levotiroxina Sódica 50mcg Com 30 Comprimidos EMS", levo));
  assert.ok(matchesSpec("Levotiroxina Sódica 50 µg 30 comprimidos", levo));
  assert.ok(!matchesSpec("Levotiroxina Sódica 25mcg Com 30 Comprimidos", levo));
  assert.ok(!matchesSpec("Levotiroxina Sódica 100mcg Com 30 Comprimidos", levo));
  assert.ok(!matchesSpec("Levotiroxina Sódica 50mg Com 30 Comprimidos", levo));
});

test("findCheapestInVtexStore ordena SKUs por preço de catálogo e faz retry em HTTP 500", async () => {
  const [levo] = parsePrescriptionText("5. Levotiroxina sódica 50mcg - 1cx");
  const store = ALL_STORES[0];
  const simulatedIds = [];
  let searchCalls = 0;

  const mockFetch = async (url, opts) => {
    if (url.includes("/regions")) {
      return { ok: true, status: 200, json: async () => [{ sellers: [{ id: "pr1" }] }] };
    }
    if (url.includes("/products/search")) {
      searchCalls += 1;
      if (url.includes("_to=49")) {
        return { ok: false, status: 500, json: async () => ({}) };
      }
      return {
        ok: true,
        status: 200,
        json: async () => [
          {
            productName: "Levotiroxina Sodica 50mcg 30cp Marca A",
            link: "/levo-a/p",
            items: [
              {
                itemId: "sku-caro",
                sellers: [{ sellerId: "1", commertialOffer: { Price: 32.5, AvailableQuantity: 5 } }],
              },
            ],
          },
          {
            productName: "Levotiroxina Sodica 50mcg 30cp Marca B",
            link: "/levo-b/p",
            items: [
              {
                itemId: "sku-barato",
                sellers: [{ sellerId: "1", commertialOffer: { Price: 9.9, AvailableQuantity: 5 } }],
              },
            ],
          },
        ],
      };
    }
    if (url.includes("/simulation")) {
      const body = JSON.parse(opts.body);
      const skuId = body.items[0].id;
      simulatedIds.push(skuId);
      const priceCents = skuId === "sku-barato" ? 890 : 3250;
      return {
        ok: true,
        status: 200,
        json: async () => ({
          items: [{ seller: "pr1", availability: "available", sellingPrice: priceCents }],
        }),
      };
    }
    throw new Error(`Unexpected URL: ${url}`);
  };

  const quotes = await findCheapestInVtexStore(store, [levo], "80540-180", mockFetch);
  assert.equal(searchCalls, 2);
  assert.equal(simulatedIds[0], "sku-barato");
  assert.equal(quotes[levo.key].price, 8.9);
  assert.equal(quotes[levo.key].seller, "pr1");
});

test("matching rejeita combinações de princípios ativos e aceita princípio ativo VTEX / 1g=1000mg", async () => {
  const meds = parsePrescriptionText(`
    1. Losartana 25mg - 1cx
    2. Metformina 1000mg - 1cx
  `);
  const [los25, met1000] = meds;

  assert.ok(!matchesSpec("Losartana Potássica 100mg + Hidroclorotiazida 25mg 30cp", los25));
  assert.ok(!matchesSpec("Losartana + Hidroclorotiazida 100mg/25mg Ems Com 30 Comprimidos", los25));
  assert.ok(!matchesSpec("Meritor Glimepirida 2mg + Metformina 1000mg 30 comprimidos", met1000));
  assert.ok(!matchesSpec("Sitglu Met Cloridrato de Metformina 50mg + 1000mg 56cp", met1000));
  assert.ok(matchesSpec("Cloridrato de Metformina 1g 30 Comprimidos", met1000));

  const customLevo = createCustomMedication({ query: "levotiroxina", dosageMg: "50mcg", expectedCount: 30 });
  assert.equal(customLevo.dosageUnit, "mcg");
  assert.ok(matchesSpec("Levotiroxina Sódica 50mcg 30 Comprimidos", customLevo));
  assert.ok(!matchesSpec("Levotiroxina Sódica 25mcg 30 Comprimidos", customLevo));

  const store = ALL_STORES[0];
  const mockFetch = async (url) => {
    if (url.includes("/regions")) return { ok: true, status: 200, json: async () => [] };
    if (url.includes("/products/search")) {
      return {
        ok: true,
        status: 200,
        json: async () => [
          {
            productName: "Losartana + Hidroclorotiazida 100mg/25mg EMS 30cp",
            link: "/los-h/p",
            "Princípio ativo": ["Losartana Potássica", "Hidroclorotiazida"],
            items: [
              { itemId: "combo", sellers: [{ sellerId: "1", commertialOffer: { Price: 12.0, AvailableQuantity: 5 } }] },
            ],
          },
          {
            productName: "Aradois 25mg Com 30 Comprimidos",
            brand: "Biolab",
            link: "/aradois-25/p",
            "Princípio ativo": ["Losartana Potassica"],
            items: [
              { itemId: "pure", sellers: [{ sellerId: "1", commertialOffer: { Price: 34.9, AvailableQuantity: 5 } }] },
            ],
          },
        ],
      };
    }
    return { ok: false, status: 404, json: async () => ({}) };
  };

  const quotes = await findCheapestInVtexStore(store, [los25], "80540-180", mockFetch);
  assert.equal(quotes[los25.key].productName, "Aradois 25mg Com 30 Comprimidos");
  assert.equal(quotes[los25.key].price, 34.9);
});

test("extractProductsFromSnapshot extrai produtos sem DOMParser no Side Panel", () => {
  const [rosu] = parsePrescriptionText("1. Rosuvastatina 20mg - 1cx");
  const snapshot = {
    jsonTexts: [
      JSON.stringify({
        items: [
          {
            name: "Rosuvastatina Calcica 20mg 30 Comprimidos Althaia",
            price: 19.9,
            url: "/rosuvastatina-20mg-althaia",
          },
        ],
      }),
    ],
    cards: [
      {
        cardText: "Rosuvastatina 20mg... R$ 24,50",
        pickedTitle: "Rosuvastatina 20mg...",
        anchorText: "Rosuvastatina 20mg",
        attrTexts: ["Rosuvastatina 20mg Com 30 Comprimidos Generico EMS"],
        href: "/rosuvastatina-ems.html",
      },
    ],
  };

  const products = extractProductsFromSnapshot(snapshot, "https://www.panvel.com");
  assert.equal(products.length, 2);
  assert.equal(products[0].price, 19.9);
  assert.equal(products[1].name, "Rosuvastatina 20mg Com 30 Comprimidos Generico EMS");
  assert.ok(matchesBrowserProduct(products[0], rosu));
  assert.ok(matchesBrowserProduct(products[1], rosu));
});

test("Droga Raia Leve + Pague, preço unitário, Nissei URL e VTEX NomeSubstanciaPrincipioAtivo", async () => {
  const [rosu, met1000] = parsePrescriptionText(`
    1. Rosuvastatina 20mg - 1cx
    2. Metformina 1000mg - 1cx
  `);

  // Droga Raia card real com "Leve + Pague - 1 por R$ 25,98 2 por R$ 19,98 cada"
  const raiaSnapshot = {
    jsonTexts: [],
    cards: [
      {
        cardText:
          "% Especial Rosuvastatina Cálcica 20mg 30 comprimidos Althaia Genérico Leve + Pague - 1 por R$ 25,98 2 por R$ 19,98 cada Comprar",
        pickedTitle: "Rosuvastatina Cálcica 20mg 30 comprimidos Althaia Genérico",
        anchorText: "Rosuvastatina Cálcica 20mg",
        attrTexts: ["Rosuvastatina Cálcica 20mg 30 comprimidos Althaia Genérico"],
        href: "/rosuvastatina-calcica-20mg-althaia.html",
      },
      {
        cardText: "Rosuvastatina Cálcica 20mg 30 comprimidos Produto indisponível Avise-me quando chegar R$ 15,00",
        pickedTitle: "Rosuvastatina Cálcica 20mg 30 comprimidos",
        anchorText: "Rosuvastatina",
        attrTexts: [],
        href: "/esgotado.html",
      },
    ],
  };

  const raiaProducts = extractProductsFromSnapshot(raiaSnapshot, "https://www.drogaraia.com.br");
  assert.equal(raiaProducts.length, 1);
  assert.equal(raiaProducts[0].price, 25.98);
  assert.ok(matchesBrowserProduct(raiaProducts[0], rosu));

  // Nissei searchTemplate atualizado para /pesquisa/{query}
  const nissei = ALL_STORES.find((s) => s.id === "nissei");
  assert.equal(nissei.searchTemplate, "https://www.farmaciasnissei.com.br/pesquisa/{query}");

  // VTEX NomeSubstanciaPrincipioAtivo + combo separado por ";" + fallback "metformina 1g"
  const pagueMenos = ALL_STORES.find((s) => s.id === "paguemenos");
  const seenQueries = [];
  const mockFetch = async (url) => {
    if (url.includes("/regions")) return { ok: true, status: 200, json: async () => [] };
    if (url.includes("/products/search")) {
      const q = decodeURIComponent(url.match(/ft=([^&]+)/)[1]);
      seenQueries.push(q);
      if (q === "metformina 1000") {
        return {
          ok: true,
          status: 200,
          json: async () => [
            {
              productName: "Meritor 2mg + 1000mg 30cp",
              NomeSubstanciaPrincipioAtivo: ["Cloridrato De Metformina;Glimepirida"],
              items: [{ itemId: "combo1", sellers: [{ sellerId: "1", commertialOffer: { Price: 50, AvailableQuantity: 5 } }] }],
            },
          ],
        };
      }
      if (q === "metformina 1g") {
        return {
          ok: true,
          status: 200,
          json: async () => [
            {
              productName: "Glifage 1g com 30 Comprimidos",
              NomeSubstanciaPrincipioAtivo: ["Cloridrato De Metformina"],
              link: "/glifage-1g/p",
              items: [{ itemId: "glif1", sellers: [{ sellerId: "1", commertialOffer: { Price: 41.5, AvailableQuantity: 5 } }] }],
            },
          ],
        };
      }
      return { ok: true, status: 200, json: async () => [] };
    }
    return { ok: false, status: 404, json: async () => ({}) };
  };

  const quotes = await findCheapestInVtexStore(pagueMenos, [met1000], "80540-180", mockFetch);
  assert.ok(seenQueries.includes("metformina 1000"));
  assert.ok(seenQueries.includes("metformina 1g"));
  assert.equal(quotes[met1000.key].productName, "Glifage 1g com 30 Comprimidos");
  assert.equal(quotes[met1000.key].price, 41.5);
});

test("acentos em marcas (Aché/Neo Química), nomes compostos (Ácido Valproico), posologia inline e endereço MG", () => {
  const rxComplex = `
    Endereço Comercial: Av. Afonso Pena, 1500 - Centro, Belo Horizonte - MG
    CEP: 30130-000 - Minas Gerais - MG
    1. Ácido Valproico 500mg - Tomar 1 comprimido ao dia - 2 caixas
    2. Pregabalina 75mg Aché - 1cp à noite - 1cx
    3. Hidroclorotiazida 25mg Neo Química - 30cp
  `;
  const meds = parsePrescriptionText(rxComplex);
  assert.equal(meds.length, 3);

  const [valp, pregAche, hctzNeo] = meds;
  assert.equal(valp.query, "acido valproico");
  assert.equal(valp.expectedCount, null);
  assert.equal(valp.quantity, 2);
  assert.ok(matchesSpec("Ácido Valpróico 500mg Com 50 Cápsulas Genérico", valp));
  assert.ok(matchesSpec("Acido Valproico 500mg 50 Capsulas", valp));
  assert.ok(!matchesSpec("Ácido Ascórbico 500mg 30 Comprimidos Vitamina C", valp));

  assert.equal(pregAche.brand, "Aché");
  assert.equal(pregAche.expectedCount, null);
  assert.ok(matchesSpec("Pregabalina 75mg 30 Cápsulas Aché", pregAche));
  assert.ok(matchesSpec("Pregabalina 75mg 30 Capsulas Ache Generico", pregAche));
  assert.ok(!matchesSpec("Pregabalina 75mg 30 Cápsulas Medley", pregAche));

  assert.ok(matchesSpec("Hidroclorotiazida 25mg Com 30 Comprimidos Neo Quimica Generico", hctzNeo));
  assert.ok(matchesSpec("Hidroclorotiazida 25mg 30cp Neo Química", hctzNeo));

  // Chaves únicas em loop síncrono (JSON QR e custom)
  const qrBatch = parsePrescriptionText(
    JSON.stringify([
      { name: "Sertralina", dosageMg: "50" },
      { name: "Sertralina", dosageMg: "100" },
    ])
  );
  assert.equal(qrBatch.length, 2);
  assert.notEqual(qrBatch[0].key, qrBatch[1].key);

  const customValp = createCustomMedication({ query: "Ácido Valproico", dosageMg: "500" });
  assert.equal(customValp.query, "acido valproico");
  assert.ok(!matchesSpec("Ácido Ascórbico 500mg", customValp));

  assert.throws(() => normalizeCep("00000-000"));
});

test("PDF hex/CID strings, kerning TJ, /URI hex, URLs protocol-relative e guardas de NaN", async () => {
  const toCidHex = (str) =>
    "<" +
    [...str]
      .map((ch) => ch.charCodeAt(0).toString(16).padStart(4, "0"))
      .join("") +
    ">";
  const hexUri = Buffer.from("https://validar.iti.gov.br/rx/123", "ascii").toString("hex");
  const streamStr = `BT /F1 11 Tf [${toCidHex("1. Rosuvastatina")} -240 ${toCidHex("20mg")} -220 ${toCidHex("1cx")}] TJ ET`;
  const compressed = zlib.deflateSync(Buffer.from(streamStr, "latin1"));
  const pdfBytes = Buffer.concat([
    Buffer.from(
      `%PDF-1.4\n1 0 obj\n<< /A << /S /URI /URI <${hexUri}> >> >>\nendobj\n2 0 obj\n<< /Filter /FlateDecode >>\nstream\n`,
      "latin1"
    ),
    compressed,
    Buffer.from("\nendstream\nendobj\n%%EOF", "latin1"),
  ]);

  const { text, links } = await extractTextFromPdfBuffer(pdfBytes);
  assert.deepEqual(links, ["https://validar.iti.gov.br/rx/123"]);
  assert.ok(text.includes("1. Rosuvastatina 20mg 1cx"));
  const meds = parsePrescriptionText(text);
  assert.equal(meds.length, 1);
  assert.equal(meds[0].query, "rosuvastatina");
  assert.equal(meds[0].dosageMg, "20");

  // Protocol-relative URL e hasQueryMatch com acento
  const snap = extractProductsFromSnapshot(
    {
      jsonTexts: [],
      cards: [
        {
          cardText: "Acido Valproico 500mg 50 Capsulas R$ 31,90",
          pickedTitle: "Acido Valproico 500mg 50 Capsulas",
          anchorText: "Acido Valproico",
          attrTexts: [],
          href: "//www.panvel.com/panvel/acido-valproico/p-12345",
        },
      ],
    },
    "https://www.panvel.com"
  );
  assert.equal(snap[0].url, "https://www.panvel.com/panvel/acido-valproico/p-12345");
  assert.ok(hasQueryMatch(snap, "ácido valproico"));

  // Guarda contra preço inválido/zero em summarizeQuotes e imports no Side Panel
  const summary = summarizeQuotes(meds, {
    "Loja Ruim": { [meds[0].key]: { store: "Loja Ruim", price: 0, productName: "Bug", url: "" } },
    "Loja Boa": { [meds[0].key]: { store: "Loja Boa", price: 22.5, productName: "Rosu 20mg", url: "https://x.com" } },
  });
  assert.equal(summary.optimalTotal, 22.5);
  assert.equal(summary.storeTotals["Loja Ruim"].complete, false);

  const sidepanelJs = fs.readFileSync(path.join(ROOT, "sidepanel/app.js"), "utf8");
  assert.match(sidepanelJs, /import\s*\{\s*classifyMedicationSus\s*\}\s*from\s*"\.\.\/src\/core\/sus_catalog\.js"/);
  assert.ok(!sidepanelJs.includes("DOMParser"));
});

function createMemoryStorage(initial = {}) {
  const store = structuredClone(initial);
  return {
    _raw: store,
    async get(keys) {
      if (keys == null) return structuredClone(store);
      const list = Array.isArray(keys) ? keys : [keys];
      const out = {};
      for (const key of list) {
        if (Object.prototype.hasOwnProperty.call(store, key)) {
          out[key] = structuredClone(store[key]);
        }
      }
      return out;
    },
    async set(obj) {
      for (const [k, v] of Object.entries(obj)) {
        store[k] = structuredClone(v);
      }
    },
    async remove(keys) {
      const list = Array.isArray(keys) ? keys : [keys];
      for (const key of list) delete store[key];
    },
  };
}

test("autenticação local cria conta com PBKDF2, isola receitas por conta, valida login/logout e exclui conta", async () => {
  const localOpts = { supabaseConfig: { url: "", anonKey: "" } };
  const storage = createMemoryStorage({
    cep: "80540180",
    medications: [createCustomMedication({ query: "rosuvastatina", dosageMg: "20" })],
  });

  await assert.rejects(
    () =>
      registerAccount(
        { name: "Ab", email: "maria@example.com", password: "segredo1", confirmPassword: "segredo1" },
        storage,
        null,
        localOpts
      ),
    /nome completo/i
  );
  await assert.rejects(
    () =>
      registerAccount(
        { name: "Maria Silva", email: "invalido", password: "segredo1", confirmPassword: "segredo1" },
        storage,
        null,
        localOpts
      ),
    /e-mail válido/i
  );
  await assert.rejects(
    () =>
      registerAccount(
        { name: "Maria Silva", email: "maria@example.com", password: "123", confirmPassword: "123" },
        storage,
        null,
        localOpts
      ),
    /pelo menos 6/i
  );
  await assert.rejects(
    () =>
      registerAccount(
        { name: "Maria Silva", email: "maria@example.com", password: "segredo1", confirmPassword: "outra" },
        storage,
        null,
        localOpts
      ),
    /não conferem/i
  );

  const maria = await registerAccount(
    { name: "  Maria   Silva ", email: "Maria@Example.com", password: "segredo1", confirmPassword: "segredo1" },
    storage,
    { cep: "88010000", showAllStores: false, medications: [], enabledStores: {} },
    localOpts
  );
  assert.equal(maria.name, "Maria Silva");
  assert.equal(maria.email, "maria@example.com");
  assert.equal(storage._raw.accounts.length, 1);
  assert.notEqual(storage._raw.accounts[0].passwordHash, "segredo1");
  assert.ok(
    await verifyPassword(
      "segredo1",
      storage._raw.accounts[0].passwordHash,
      storage._raw.accounts[0].passwordSalt,
      storage._raw.accounts[0].iterations
    )
  );
  assert.equal(storage._raw.cep, undefined);

  const mariaData = await loadAccountData(
    maria.id,
    { cep: "88010000", showAllStores: false, medications: [], enabledStores: {} },
    storage,
    localOpts
  );
  assert.equal(mariaData.cep, "80540180");
  assert.equal(mariaData.medications.length, 1);

  // Impede cadastro duplicado ignorando maiúsculas/minúsculas
  await assert.rejects(
    () =>
      registerAccount(
        { name: "Outra Maria", email: "MARIA@example.com", password: "segredo2", confirmPassword: "segredo2" },
        storage,
        null,
        localOpts
      ),
    /Já existe uma conta/
  );

  await saveAccountData(
    maria.id,
    {
      cep: "80540180",
      showAllStores: true,
      medications: [createCustomMedication({ query: "losartana", dosageMg: "50" })],
      enabledStores: { panvel: true },
    },
    storage,
    localOpts
  );

  // Logout limpa sessão e lastResult
  await storage.set({ lastResult: { cep: "80540180" } });
  await logoutAccount(storage, localOpts);
  assert.equal((await getAuthState(storage, localOpts)).currentAccount, null);
  assert.equal(storage._raw.lastResult, undefined);

  // Segunda conta não enxerga receita/CEP da primeira
  const joao = await registerAccount(
    { name: "João Souza", email: "joao@example.com", password: "outrasenha", confirmPassword: "outrasenha" },
    storage,
    { cep: "88010000", showAllStores: false, medications: createDefaultMedications(), enabledStores: {} },
    localOpts
  );
  const joaoData = await loadAccountData(
    joao.id,
    { cep: "88010000", showAllStores: false, medications: [], enabledStores: {} },
    storage,
    localOpts
  );
  assert.equal(joaoData.cep, "88010000");
  assert.equal(joaoData.medications.length, 8);

  // Login com senha errada falha e login válido restaura conta
  await assert.rejects(
    () => loginAccount({ email: "maria@example.com", password: "errada" }, storage, localOpts),
    /E-mail ou senha inválidos/
  );
  const mariaAgain = await loginAccount({ email: "maria@example.com", password: "segredo1" }, storage, localOpts);
  assert.equal(mariaAgain.id, maria.id);
  const reloadedMaria = await loadAccountData(
    mariaAgain.id,
    { cep: "88010000", showAllStores: false, medications: [], enabledStores: {} },
    storage,
    localOpts
  );
  assert.equal(reloadedMaria.medications[0].query, "losartana");

  // Exclusão exige senha correta e remove conta + dados associados
  await assert.rejects(() => deleteAccount(maria.id, "errada", storage, localOpts), /Senha incorreta/);
  await deleteAccount(maria.id, "segredo1", storage, localOpts);
  const authAfterDelete = await getAuthState(storage, localOpts);
  assert.equal(authAfterDelete.currentAccount, null);
  assert.equal(authAfterDelete.accounts.length, 1);
  assert.equal(authAfterDelete.accounts[0].email, "joao@example.com");
  assert.equal(storage._raw.accountStates[maria.id], undefined);
});

test("Supabase auth sincroniza conta e receita entre dispositivos, renova token e exclui conta via RPC", async () => {
  assert.equal(isSupabaseConfigured({ url: "", anonKey: "" }), false);
  assert.equal(isSupabaseConfigured({ url: "http://abc.supabase.co", anonKey: "key" }), false);
  assert.equal(isSupabaseConfigured({ url: "https://SEU_PROJETO.supabase.co", anonKey: "key" }), false);

  const supabaseConfig = { url: "https://proj.supabase.co", anonKey: "anon-public-key" };
  assert.equal(isSupabaseConfigured(supabaseConfig), true);
  assert.equal(getAuthMode(supabaseConfig), "supabase");

  const cloudRows = new Map();
  let requireEmailConfirm = false;
  let tokenCounter = 0;

  const mockFetch = async (url, init = {}) => {
    const body = init.body ? JSON.parse(init.body) : {};
    const makeRes = (status, data) => ({
      ok: status >= 200 && status < 300,
      status,
      text: async () => (data == null ? "" : JSON.stringify(data)),
    });

    if (url.endsWith("/auth/v1/signup")) {
      if (requireEmailConfirm) {
        return makeRes(200, { id: "uid_pending", email: body.email, user_metadata: body.data });
      }
      return makeRes(200, {
        access_token: `tok_${++tokenCounter}`,
        refresh_token: "ref_1",
        expires_in: 3600,
        user: {
          id: "uid_1",
          email: body.email,
          user_metadata: body.data,
          created_at: "2026-12-06T12:00:00Z",
        },
      });
    }

    if (url.includes("/auth/v1/token?grant_type=password")) {
      if (body.password !== "SenhaForte1") {
        return makeRes(400, { error_description: "Invalid login credentials" });
      }
      return makeRes(200, {
        access_token: `tok_${++tokenCounter}`,
        refresh_token: "ref_2",
        expires_in: 3600,
        user: {
          id: "uid_1",
          email: body.email,
          user_metadata: { full_name: "Vitor Paz" },
          created_at: "2026-12-06T12:00:00Z",
        },
      });
    }

    if (url.includes("/auth/v1/token?grant_type=refresh_token")) {
      return makeRes(200, {
        access_token: `tok_${++tokenCounter}`,
        refresh_token: "ref_3",
        expires_in: 3600,
        user: {
          id: "uid_1",
          email: "vitor@example.com",
          user_metadata: { full_name: "Vitor Paz" },
          created_at: "2026-12-06T12:00:00Z",
        },
      });
    }

    if (url.endsWith("/auth/v1/logout")) return makeRes(204, null);
    if (url.endsWith("/auth/v1/recover")) return makeRes(200, {});

    if (url.includes("/rest/v1/user_states") && init.method === "POST") {
      cloudRows.set(body.user_id, body);
      return makeRes(201, null);
    }

    if (url.includes("/rest/v1/user_states") && (!init.method || init.method === "GET")) {
      const row = cloudRows.get("uid_1");
      return makeRes(200, row ? [row] : []);
    }

    if (url.endsWith("/rest/v1/rpc/delete_own_account")) {
      cloudRows.delete("uid_1");
      return makeRes(204, null);
    }

    return makeRes(404, { message: "Not found" });
  };

  const device1 = createMemoryStorage();
  const opts = { supabaseConfig, fetchImpl: mockFetch };

  const created = await registerAccount(
    { name: "Vitor Paz", email: "vitor@example.com", password: "SenhaForte1", confirmPassword: "SenhaForte1" },
    device1,
    { cep: "80540180", showAllStores: false, medications: [{ key: "rosu_20", query: "rosuvastatina" }], enabledStores: { panvel: true } },
    opts
  );
  assert.equal(created.id, "uid_1");
  assert.equal(created.needsEmailConfirmation, false);

  await saveAccountData(
    created.id,
    {
      cep: "80540180",
      showAllStores: true,
      medications: [{ key: "los_25", query: "losartana" }],
      enabledStores: { panvel: true },
    },
    device1,
    opts
  );

  // Outro dispositivo (storage totalmente vazio) faz login e baixa a receita sincronizada
  const device2 = createMemoryStorage();
  const loggedInDevice2 = await loginAccount(
    { email: "vitor@example.com", password: "SenhaForte1" },
    device2,
    opts
  );
  assert.equal(loggedInDevice2.id, "uid_1");
  const syncedData = await loadAccountData(
    loggedInDevice2.id,
    { cep: "88010000", showAllStores: false, medications: [], enabledStores: {} },
    device2,
    opts
  );
  assert.equal(syncedData.cep, "80540180");
  assert.equal(syncedData.showAllStores, true);
  assert.equal(syncedData.medications[0].query, "losartana");

  // Token expirado renova automaticamente
  device2._raw.supabaseSession.expiresAt = Date.now() - 5000;
  const refreshedState = await getAuthState(device2, opts);
  assert.equal(refreshedState.currentAccount.id, "uid_1");
  assert.equal(device2._raw.supabaseSession.refreshToken, "ref_3");

  // Reset de senha e exclusão de conta
  await requestPasswordReset("vitor@example.com", opts);
  await assert.rejects(() => deleteAccount("uid_1", "Errada", device2, opts), /Senha incorreta/);
  await deleteAccount("uid_1", "SenhaForte1", device2, opts);
  assert.equal((await getAuthState(device2, opts)).currentAccount, null);
  assert.equal(cloudRows.size, 0);

  // Cadastro com confirmação de e-mail pendente
  requireEmailConfirm = true;
  const pending = await registerAccount(
    { name: "Ana Lima", email: "ana@example.com", password: "SenhaForte1", confirmPassword: "SenhaForte1" },
    createMemoryStorage(),
    null,
    opts
  );
  assert.equal(pending.needsEmailConfirmation, true);
});

test("tela de login/cadastro e proteção de sessão no Side Panel e Relatório estão consistentes", () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, "manifest.json"), "utf8"));
  const schemaSql = fs.readFileSync(path.join(ROOT, "supabase/schema.sql"), "utf8");
  const sidepanelHtml = fs.readFileSync(path.join(ROOT, "sidepanel/index.html"), "utf8");
  const sidepanelJs = fs.readFileSync(path.join(ROOT, "sidepanel/app.js"), "utf8");
  const reportJs = fs.readFileSync(path.join(ROOT, "report/report.js"), "utf8");

  assert.ok(!manifest.host_permissions.includes("https://*.supabase.co/*"));
  assert.ok(manifest.host_permissions.some((h) => /^https:\/\/[a-z0-9-]+\.supabase\.co\/\*$/i.test(h)));
  assert.match(schemaSql, /enable row level security/i);
  assert.match(schemaSql, /grant select, insert, update, delete on table public\.user_states to authenticated/i);
  assert.match(schemaSql, /delete_own_account/);
  assert.match(schemaSql, /least\(20,/i);
  assert.match(schemaSql, /radius_km/);
  assert.doesNotMatch(sidepanelHtml, /Compara[çc][õo]es ilimitadas/i);
  assert.doesNotMatch(sidepanelJs, /Compara[çc][õo]es ilimitadas/i);

  assert.match(sidepanelHtml, /id="auth-view"/);
  assert.match(sidepanelHtml, /id="app-view"[^>]*is-hidden/);
  assert.match(sidepanelHtml, /id="auth-signup-form"/);
  assert.match(sidepanelHtml, /id="auth-login-form"/);
  assert.match(sidepanelHtml, /id="auth-forgot-btn"/);
  assert.match(sidepanelHtml, /id="logout-btn"/);
  assert.match(sidepanelHtml, /id="delete-account-form"/);

  const idRefs = [...sidepanelJs.matchAll(/document\.getElementById\("([^"]+)"\)/g)].map((m) => m[1]);
  assert.ok(idRefs.length >= 43);
  for (const id of idRefs) {
    assert.ok(sidepanelHtml.includes(`id="${id}"`), `Falta elemento #${id} em sidepanel/index.html`);
  }

  assert.match(reportJs, /getAuthState/);
  assert.match(reportJs, /lastResult\.accountId/);
  assert.ok(manifest.host_permissions.includes("https://cep.awesomeapi.com.br/*"));
  assert.ok(manifest.host_permissions.includes("https://nominatim.openstreetmap.org/*"));
  assert.ok(manifest.host_permissions.includes("https://photon.komoot.io/*"));
  assert.match(sidepanelHtml, /id="radius-select"/);
  assert.match(sidepanelHtml, /id="radius-note"/);
  assert.match(sidepanelHtml, /id="toggle-rx-btn"[^>]*aria-expanded="false"/);
  assert.match(sidepanelHtml, /id="toggle-add-btn"[^>]*aria-expanded="false"/);
  assert.match(sidepanelJs, /setPrescriptionDrawer/);
});

test("filtro por raio de distância (km) geocodifica CEP, mapeia redes próximas e exibe no relatório", async () => {
  clearRadiusCaches();
  assert.equal(matchStoreIdFromPharmacyName("Panvel Farmácias"), "panvel");
  assert.equal(matchStoreIdFromPharmacyName("Droga Raia"), "drogaraia");
  assert.equal(matchStoreIdFromPharmacyName("Farmácia Preço Popular"), "precopopular");
  assert.equal(matchStoreIdFromPharmacyName("Farmácia da Bia"), null);
  assert.equal(formatDistanceKm(0.42), "420 m");
  assert.equal(formatDistanceKm(4.64), "4,6 km");
  assert.ok(haversineDistanceKm(-27.70258, -48.51811, -27.70258, -48.51811) < 0.001);

  const mockFetch = async (url) => {
    if (url.includes("cep.awesomeapi.com.br/json/88064074")) {
      return {
        ok: true,
        json: async () => ({
          cep: "88064074",
          lat: "-27.70258",
          lng: "-48.51811",
          city: "Florianópolis",
          district: "Ribeirão da Ilha",
          state: "SC",
          address: "Rua Timbaúba do Ribeirão",
        }),
      };
    }
    if (url.includes("nominatim.openstreetmap.org/search")) {
      return {
        ok: true,
        json: async () => [
          { name: "Farmácia da Bia", display_name: "Farmácia da Bia, Ribeirão da Ilha", lat: "-27.7050", lon: "-48.5083" },
          { name: "Farmácia São João", display_name: "Farmácia São João, Campeche", lat: "-27.6638", lon: "-48.5355" },
          { name: "Panvel Farmácias", display_name: "Panvel Farmácias, Rio Tavares", lat: "-27.6520", lon: "-48.4910" },
        ],
      };
    }
    if (url.includes("photon.komoot.io")) {
      return {
        ok: true,
        json: async () => ({
          features: [
            {
              geometry: { coordinates: [-48.5083, -27.7050] },
              properties: { name: "Farmácia da Bia", city: "Florianópolis" },
            },
          ],
        }),
      };
    }
    return { ok: false, json: async () => ({}) };
  };

  const { stores: regional } = getStoresForCep(ALL_STORES, "88064074", false);

  assert.ok(!RADIUS_OPTIONS_KM.includes(0));
  assert.equal(normalizeRadiusKm(0), DEFAULT_RADIUS_KM);
  const indexHtml = fs.readFileSync(path.join(ROOT, "sidepanel/index.html"), "utf8");
  assert.doesNotMatch(indexHtml, /<option value="0">/);
  assert.doesNotMatch(indexHtml, /Sem limite<\/option>/);

  const within2Km = await filterStoresByRadius(regional, "88064074", 2, mockFetch);
  assert.equal(within2Km.stores.length, 0);
  assert.equal(within2Km.unmappedNearby[0].name, "Farmácia da Bia");
  assert.equal(within2Km.excludedStores.length, regional.length);

  const within5Km = await filterStoresByRadius(regional, "88064074", 5, mockFetch);
  assert.deepEqual(
    within5Km.stores.map((s) => s.id),
    ["saojoao"]
  );
  assert.equal(within5Km.distancesByStoreId.saojoao.formattedDistance, "4,6 km");

  const meds = [createCustomMedication({ query: "losartana", dosageMg: "50" })];
  const html = buildComparisonHtml(
    meds,
    { "Farmácias São João": { [meds[0].key]: { store: "Farmácias São João", price: 12.5, seller: "sjdigital0577", sellerName: "CURITIBA 2 - 88212113056318 - 0577", source: "vtex-simulation", availabilityVerified: true, productName: "Losartana 50mg", url: "https://saojoao.example" } } },
    "88064074",
    new Date("2026-12-06T22:00:00Z"),
    [],
    { radiusKm: 5, storeDistances: { "Farmácias São João": "4,6 km" } }
  );
  assert.match(html, /até 5 km/);
  assert.match(html, /~4,6 km/);
  assert.match(html, /Sem PBM/);
  assert.match(html, /CEP • filial CURITIBA 2/);
  assert.doesNotMatch(html, /\bVTEX\b/i);
});

function createMemoryLocalStorage() {
  const map = new Map();
  return {
    getItem(k) {
      return map.has(k) ? map.get(k) : null;
    },
    setItem(k, v) {
      map.set(k, String(v));
    },
    removeItem(k) {
      map.delete(k);
    },
  };
}

test("freemium bloqueia >3 remédios no teste grátis, impede burla por novo e-mail/limpeza parcial e libera vitalício R$30", async () => {
  const storage = createMemoryStorage();
  const localStorage = createMemoryLocalStorage();
  const localDeps = { storage, localStorage, indexedDB: null, supabaseConfig: { url: "", anonKey: "" } };

  // 1. Primeiro acesso: permite até 3 medicamentos, bloqueia 4+ sem gastar o teste
  const fourMeds = await checkComparisonEligibility("acc_1", 4, localDeps);
  assert.equal(fourMeds.allowed, false);
  assert.equal(fourMeds.reason, "too_many_meds");
  assert.match(fourMeds.message, /R\$ 30,00/);

  const threeMeds = await checkComparisonEligibility("acc_1", 3, localDeps);
  assert.equal(threeMeds.allowed, true);
  assert.equal(threeMeds.reason, "free_trial");

  // 2. Consome a 1ª comparação gratuita
  await consumeFreeTrial("acc_1", localDeps);

  // 3. Mesmo criando OUTRA conta (acc_2) com novo e-mail no mesmo navegador, continua bloqueado!
  const newEmailSameBrowser = await checkComparisonEligibility("acc_2", 1, localDeps);
  assert.equal(newEmailSameBrowser.allowed, false);
  assert.equal(newEmailSameBrowser.reason, "trial_exhausted");

  // 4. Mesmo apagando chrome.storage.local (ex.: reset), espelho do localStorage restaura a trava
  await storage.remove("feDeviceTrial");
  const healed = await readBrowserTrialState(localDeps);
  assert.equal(healed.freeTrialUsed, true);
  assert.equal((await checkComparisonEligibility("acc_3", 1, localDeps)).allowed, false);

  // 5. Modo Supabase: bloqueia via device_trials no servidor e libera Vitalício com código de ativação
  const supaStorage = createMemoryStorage({
    supabaseSession: { accessToken: "jwt_1", user: { id: "uid_1" } },
  });
  let remotePlan = "free";
  let remoteTrialUsed = false;
  const supaFetch = async (url, init = {}) => {
    const body = init.body ? JSON.parse(init.body) : {};
    if (url.endsWith("/rest/v1/rpc/get_my_entitlement")) {
      return {
        ok: true,
        status: 200,
        json: async () => ({ plan: remotePlan, free_comparisons_used: remoteTrialUsed ? 1 : 0, device_trial_used: remoteTrialUsed }),
      };
    }
    if (url.endsWith("/rest/v1/rpc/redeem_activation_code")) {
      if (body.p_code !== "VITALICIO30") {
        return { ok: false, status: 400, text: async () => JSON.stringify({ message: "Código de ativação inválido ou já utilizado." }) };
      }
      remotePlan = "lifetime";
      return { ok: true, status: 204, text: async () => "" };
    }
    return { ok: true, status: 204, text: async () => "" };
  };
  const supaDeps = {
    storage: supaStorage,
    localStorage: createMemoryLocalStorage(),
    indexedDB: null,
    supabaseConfig: { url: "https://proj.supabase.co", anonKey: "sb_publishable_x" },
    fetchImpl: supaFetch,
  };

  remoteTrialUsed = true;
  assert.equal((await checkComparisonEligibility("uid_1", 1, supaDeps)).allowed, false);

  await assert.rejects(() => redeemActivationCode("uid_1", "ERRADO", supaDeps), /inválido/);
  const activated = await redeemActivationCode("uid_1", "vitalicio30", supaDeps);
  assert.equal(activated.isLifetime, true);
  assert.equal((await getEntitlementState("uid_1", supaDeps)).plan, "lifetime");

  const unlockedCheck = await checkComparisonEligibility("uid_1", 12, supaDeps);
  assert.equal(unlockedCheck.allowed, true);
  assert.equal(unlockedCheck.reason, "lifetime");

  // Verifica cota mensal de uso justo (20 comparações/mês) e renovação no mês seguinte
  let remoteMonthlyUsed = 19;
  let remoteMonth = getCurrentMonthKey(new Date("2026-12-06T12:00:00Z"));
  const quotaDeps = {
    ...supaDeps,
    now: new Date("2026-12-06T12:00:00Z"),
    fetchImpl: async (url) => {
      if (url.endsWith("/rest/v1/rpc/get_my_entitlement")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            plan: "lifetime",
            free_comparisons_used: 1,
            device_trial_used: true,
            monthly_period: remoteMonth,
            monthly_comparisons_used: remoteMonthlyUsed,
          }),
        };
      }
      if (url.endsWith("/rest/v1/rpc/consume_lifetime_comparison")) {
        if (remoteMonthlyUsed >= 20) {
          return { ok: false, status: 400, json: async () => ({ message: "Limite mensal atingido" }) };
        }
        remoteMonthlyUsed += 1;
        return {
          ok: true,
          status: 200,
          json: async () => ({ monthly_period: remoteMonth, monthly_comparisons_used: remoteMonthlyUsed }),
        };
      }
      return { ok: true, status: 204, text: async () => "" };
    },
  };

  const before20 = await checkComparisonEligibility("uid_1", 10, quotaDeps);
  assert.equal(before20.allowed, true);
  assert.equal(before20.entitlement.remainingMonthlyComparisons, 1);

  const after20 = await consumeLifetimeComparison("uid_1", quotaDeps);
  assert.equal(after20.monthlyComparisonsUsed, 20);
  assert.equal(after20.monthlyLimitReached, true);

  const blockedMonth = await checkComparisonEligibility("uid_1", 2, quotaDeps);
  assert.equal(blockedMonth.allowed, false);
  assert.equal(blockedMonth.reason, "monthly_limit_reached");
  assert.match(blockedMonth.message, /20 comparações/);

  // No mês seguinte (janeiro), renova automaticamente para 0/20
  const nextMonthDeps = { ...quotaDeps, now: new Date("2027-01-01T12:00:00Z") };
  const renewed = await checkComparisonEligibility("uid_1", 8, nextMonthDeps);
  assert.equal(renewed.allowed, true);
  assert.equal(renewed.entitlement.monthlyComparisonsUsed, 0);

  // Verifica elementos HTML, JS e SQL do paywall e cota mensal
  const sidepanelHtml = fs.readFileSync(path.join(ROOT, "sidepanel/index.html"), "utf8");
  const schemaSql = fs.readFileSync(path.join(ROOT, "supabase/schema.sql"), "utf8");
  assert.match(sidepanelHtml, /id="paywall-card"/);
  assert.match(sidepanelHtml, /id="paywall-checkout-btn"/);
  assert.match(sidepanelHtml, /id="activation-code-form"/);
  assert.match(sidepanelHtml, /R\$ 30,00/);
  assert.match(schemaSql, /user_entitlements/);
  assert.match(schemaSql, /device_trials/);
  assert.match(schemaSql, /redeem_activation_code/);
  assert.match(schemaSql, /consume_lifetime_comparison/);
});

test("classifica e sinaliza medicamentos do Programa Farmácia Popular no catálogo e no relatório", () => {
  const los50 = classifyMedicationSus({ label: "Losartana 50mg 30cp" });
  assert.equal(los50.inFarmaciaPopular, true);
  assert.equal(los50.farmaciaPopularStatus, "exact");
  assert.equal(los50.farmaciaPopularBadge, "Farmácia Popular • Gratuito");

  const los25 = classifyMedicationSus({ label: "Losartana 25mg 30cp" });
  assert.equal(los25.inFarmaciaPopular, true);
  assert.equal(los25.farmaciaPopularStatus, "variant");
  assert.match(los25.farmaciaPopularBadge, /Conferir dose/);

  const metXr500 = classifyMedicationSus({ label: "Metformina XR 500mg 30cp" });
  assert.equal(metXr500.inFarmaciaPopular, true);
  assert.equal(metXr500.farmaciaPopularStatus, "exact");

  const dapa10 = classifyMedicationSus({ label: "Dapagliflozina 10mg 30cp" });
  assert.equal(dapa10.inFarmaciaPopular, true);
  assert.equal(dapa10.farmaciaPopularStatus, "exact");
  assert.equal(dapa10.inAltoCusto, true);

  const omep = classifyMedicationSus({ label: "Omeprazol 20mg 30cps" });
  assert.equal(omep.inSus, true);
  assert.equal(omep.inFarmaciaPopular, false);

  const meds = [
    createCustomMedication({ query: "losartana", dosageMg: "50" }),
    createCustomMedication({ query: "dapagliflozina", dosageMg: "10" }),
    createCustomMedication({ query: "rosuvastatina", dosageMg: "20" }),
  ];
  const html = buildComparisonHtml(meds, {}, "80540-180");
  assert.match(html, /Farmácia Popular \(Gratuito\)/);
  assert.match(html, /Farmácia Popular • Gratuito/);
  assert.match(html, /data-fp="1"/);
  assert.match(html, /value="fp"/);
});

test("Mercado Pago checkout via Edge Function e fallback para checkoutUrl funcionam com segurança", async () => {
  const storage = createMemoryStorage({
    supabaseSession: { accessToken: "jwt_mp", user: { id: "uid_mp" } },
  });
  let seenAuth = "";
  const mockFetch = async (url, init = {}) => {
    seenAuth = init.headers?.Authorization || "";
    if (url.endsWith("/functions/v1/create-mp-checkout")) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          url: "https://www.mercadopago.com.br/checkout/v1/redirect?pref_id=123",
          preferenceId: "pref_123",
        }),
      };
    }
    return { ok: false, status: 404, json: async () => ({}) };
  };

  const res = await startMercadoPagoCheckout("uid_mp", {
    storage,
    supabaseConfig: { url: "https://proj.supabase.co", anonKey: "sb_publishable_x" },
    fetchImpl: mockFetch,
  });
  assert.equal(seenAuth, "Bearer jwt_mp");
  assert.equal(res.alreadyLifetime, false);
  assert.equal(res.url, "https://www.mercadopago.com.br/checkout/v1/redirect?pref_id=123");

  // Fallback para link fixo mpago.la se Edge Function retornar 404
  const fallbackRes = await startMercadoPagoCheckout("uid_mp", {
    storage,
    supabaseConfig: { url: "https://proj.supabase.co", anonKey: "sb_publishable_x" },
    checkoutUrl: "https://mpago.la/2Exemplo",
    fetchImpl: async () => ({ ok: false, status: 404, json: async () => ({}) }),
  });
  assert.equal(fallbackRes.url, "https://mpago.la/2Exemplo");

  const createFn = fs.readFileSync(path.join(ROOT, "supabase/functions/create-mp-checkout/index.ts"), "utf8");
  const webhookFn = fs.readFileSync(path.join(ROOT, "supabase/functions/mp-webhook/index.ts"), "utf8");
  assert.match(createFn, /api\.mercadopago\.com\/checkout\/preferences/);
  assert.match(createFn, /unit_price:\s*30/);
  assert.match(webhookFn, /api\.mercadopago\.com\/v1\/payments/);
  assert.match(webhookFn, /plan:\s*"lifetime"/);
});

test("Sidepanel possui área discreta para cupom vitalício integrada ao fluxo de resgate", () => {
  const html = fs.readFileSync(path.join(ROOT, "sidepanel/index.html"), "utf8");
  const appJs = fs.readFileSync(path.join(ROOT, "sidepanel/app.js"), "utf8");
  const schemaSql = fs.readFileSync(path.join(ROOT, "supabase/schema.sql"), "utf8");
  assert.match(schemaSql, /max_uses integer not null default 1/);
  assert.match(schemaSql, /expires_at timestamptz/);
  assert.match(html, /id="coupon-footer"/);
  assert.match(html, /id="discreet-coupon-btn"[^>]*>Tenho um cupom</);
  assert.match(html, /id="discreet-coupon-form"/);
  assert.match(html, /id="discreet-coupon-input"/);
  assert.match(html, /id="paywall-toggle-code-btn"[^>]*>Tenho um cupom</);
  assert.match(appJs, /bindCouponForm/);
  assert.match(appJs, /discreetCouponForm/);
});

test("conformidade Chrome Web Store: lista inicial vazia para novos usuários, refresh de JWT no freemium e privacy completa", async () => {
  const starter = createStarterMedications();
  assert.deepEqual(starter, []);

  // Refresh automático de JWT expirado antes de consultar entitlement no freemium
  const expiredStorage = createMemoryStorage({
    supabaseSession: {
      accessToken: "jwt_expirado",
      refreshToken: "ref_ok",
      expiresAt: Date.now() - 5000,
      user: { id: "uid_ref", name: "Teste", email: "t@exemplo.com", createdAt: "" },
    },
  });
  let seenAuth = "";
  const refreshFetch = async (url, init = {}) => {
    if (url.includes("/auth/v1/token?grant_type=refresh_token")) {
      return {
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({
            access_token: "jwt_novo",
            refresh_token: "ref_novo",
            expires_in: 3600,
            user: { id: "uid_ref", email: "t@exemplo.com", user_metadata: { full_name: "Teste" } },
          }),
      };
    }
    if (url.endsWith("/rest/v1/rpc/get_my_entitlement")) {
      seenAuth = init.headers?.Authorization || "";
      return {
        ok: true,
        status: 200,
        json: async () => ({
          plan: "lifetime",
          free_comparisons_used: 0,
          device_trial_used: false,
          monthly_period: getCurrentMonthKey(),
          monthly_comparisons_used: 2,
        }),
      };
    }
    return { ok: true, status: 200, json: async () => ({}) };
  };
  const ent = await getEntitlementState("uid_ref", {
    storage: expiredStorage,
    localStorage: createMemoryLocalStorage(),
    indexedDB: null,
    supabaseConfig: { url: "https://proj.supabase.co", anonKey: "sb_publishable_x" },
    fetchImpl: refreshFetch,
  });
  assert.equal(seenAuth, "Bearer jwt_novo");
  assert.equal(ent.isLifetime, true);
  assert.equal(ent.monthlyComparisonsUsed, 2);

  const privacyHtml = fs.readFileSync(path.join(ROOT, "privacy.html"), "utf8");
  assert.match(privacyHtml, /localStorage/);
  assert.match(privacyHtml, /IndexedDB/);
  assert.match(privacyHtml, /Mercado Pago/);
  assert.match(privacyHtml, /Limited Use/i);

  const webhookFn = fs.readFileSync(path.join(ROOT, "supabase/functions/mp-webhook/index.ts"), "utf8");
  assert.match(webhookFn, /dataId\.toLowerCase\(\)/);
});

test("classifica medicamentos da REMUME municipal por CEP e fallback nacional no catálogo e no relatório", () => {
  assert.equal(resolveRemumeMunicipality("01310-000")?.label, "São Paulo (SP)");
  assert.equal(resolveRemumeMunicipality("80010-000")?.label, "Curitiba (PR)");
  assert.equal(resolveRemumeMunicipality("86010-000"), null);

  const sertSp = classifyMedicationSus({ label: "Sertralina 50mg 30cp" }, { cep: "01310-000" });
  assert.equal(sertSp.inSus, false);
  assert.equal(sertSp.inRemume, true);
  assert.equal(sertSp.remumeStatus, "city");
  assert.equal(sertSp.remumeBadge, "REMUME São Paulo (SP)");

  const sertInterior = classifyMedicationSus({ label: "Sertralina 50mg 30cp" }, { cep: "86010-000" });
  assert.equal(sertInterior.inRemume, true);
  assert.equal(sertInterior.remumeStatus, "common");
  assert.match(sertInterior.remumeBadge, /Comum na REMUME/);

  const escCwb = classifyMedicationSus({ label: "Escitalopram 10mg 30cp" }, { cep: "80010-000" });
  assert.equal(escCwb.inRemume, true);
  assert.equal(escCwb.remumeStatus, "city");
  assert.equal(escCwb.remumeBadge, "REMUME Curitiba (PR)");

  const escOut = classifyMedicationSus({ label: "Escitalopram 10mg 30cp" }, { cep: "86010-000" });
  assert.equal(escOut.inRemume, true);
  assert.equal(escOut.remumeStatus, "common");
  assert.match(escOut.remumeBadge, /Possível na REMUME/);

  const amox = classifyMedicationSus({ label: "Amoxicilina 500mg 21cp" }, { cep: "88010-000" });
  assert.equal(amox.inSus, true);
  assert.equal(amox.inRemume, true);
  assert.equal(amox.remumeStatus, "city");

  const dipirona = classifyMedicationSus({ label: "Dipirona 500mg 20cp" }, { cep: "30130-000" });
  assert.equal(dipirona.inSus, true);
  assert.equal(dipirona.status, "exact");
  assert.equal(dipirona.remumeCity, "Belo Horizonte (MG)");

  const html = buildComparisonHtml(
    [
      createCustomMedication({ query: "sertralina", dosageMg: "50", expectedCount: "30" }),
      createCustomMedication({ query: "losartana", dosageMg: "50", expectedCount: "30" }),
    ],
    {},
    "01310-000"
  );
  assert.match(html, /REMUME · São Paulo \(SP\)/);
  assert.match(html, /value="remume"/);
  assert.match(html, /data-remume="1"/);
});

test("medicamentos combinados (Diprospan, Losartana+HCTZ, Amoxicilina+Clavulanato) são aceitos e casados sem confundir com simples", () => {
  const diprospan = createCustomMedication({
    query: "Diprospan",
    dosageMg: "5mg + 2mg/ml",
    expectedCount: "1ml",
  });
  assert.equal(diprospan.isCombination, true);
  assert.equal(diprospan.expectedVolumeMl, 1);
  assert.ok(matchesSpec("Diprospan 5mg + 2mg/ml Suspensão Injetável c/ 1 Ampola 1ml", diprospan));
  assert.ok(matchesSpec("Diprospan 5mg/ml + 2mg/ml 1 Seringa Preenchida 1ml", diprospan));
  assert.ok(matchesSpec("Diprospan 5+2mg/ml 1ml", diprospan));
  assert.ok(!matchesSpec("Diprospan 5mg + 2mg/ml Suspensão Injetável 2ml", diprospan));
  assert.ok(!matchesSpec("Betametasona 0,5mg 20 comprimidos", diprospan));

  const diprospanSemDose = createCustomMedication({
    query: "Diprospan",
    expectedCount: "1 ampola",
  });
  assert.equal(diprospanSemDose.isCombination, true);
  assert.ok(matchesSpec("Diprospan 5mg + 2mg/ml Suspensão Injetável c/ 1 Ampola 1ml", diprospanSemDose));
  assert.ok(!matchesSpec("Diprospan 0,5mg 20 comprimidos", diprospanSemDose));

  const losHct = createCustomMedication({
    query: "Losartana + Hidroclorotiazida",
    dosageMg: "50/12,5mg",
    expectedCount: "30cp",
  });
  assert.equal(losHct.isCombination, true);
  assert.ok(matchesSpec("Losartana Potássica 50mg + Hidroclorotiazida 12,5mg 30 Comprimidos", losHct));
  assert.ok(matchesSpec("Losartana + Hidroclorotiazida 50/12,5mg EMS 30cp", losHct));
  assert.ok(!matchesSpec("Losartana Potássica 50mg 30 Comprimidos", losHct));
  assert.ok(!matchesSpec("Losartana + Hidroclorotiazida 100mg + 25mg 30 Comprimidos", losHct));
  assert.equal(losHct.susInfo.inFarmaciaPopular, false);

  const rxWarnings = [];
  const parsed = parsePrescriptionText([
    "1. Diprospan 5mg + 2mg/ml suspensão injetável c/ 1 ampola 1ml",
    "2. Amoxicilina + Clavulanato 500mg + 125mg c/ 15cp",
  ].join("\n"), rxWarnings);
  assert.equal(rxWarnings.length, 0);
  assert.equal(parsed.length, 2);
  assert.ok(matchesSpec("Diprospan 5mg/ml + 2mg/ml 1 Ampola 1ml", parsed[0]));
  assert.ok(matchesSpec("Amoxicilina 500mg + Clavulanato de Potássio 125mg 15 Comprimidos", parsed[1]));
  assert.equal(parsed[1].susInfo.inSus, true);
});

test("Rivotril GOTAS 2,5mg/ml 20ml casa variações reais de farmácias sem aceitar comprimidos ou volumes errados", () => {
  const variants = [
    createCustomMedication({
      query: "Rivotril",
      form: "GOTAS",
      dosageMg: "2,5mg/ml",
      expectedCount: "20ml",
    }),
    createCustomMedication({
      query: "Rivotril GOTAS",
      dosageMg: "2,5mg/ml",
      expectedCount: "20ml",
    }),
    createCustomMedication({
      query: "Rivotril GOTAS 2,5mg/ml 20ml",
    }),
    ...parsePrescriptionText("Rivotril GOTAS 2,5mg/ml 20ml", []),
  ];

  const realStoreTitles = [
    "Rivotril Clonazepam 2,5mg Gotas 20ml Roche",
    "Rivotril Suspensão Oral 20ml RIVOTRIL 2,5MG 20ML GOTAS BIOPAS (B1)",
    "Rivotril 2,5mg Biopas Solução Oral 20ml",
    "Rivotril Clonazepam 2,5mg/ml Roche 20ml",
    "Rivotril 2,5mg/ml Solução Oral 20ml",
    "Rivotril 2,5mg/ml Solução Oral Gotas 20ml",
    "Rivotril 20ml B1 RIVOTRIL 20 mililitro(s)",
  ];

  const rejectedTitles = [
    "Rivotril 2mg 30 Comprimidos",
    "Rivotril 2,5mg 30 Comprimidos",
    "Rivotril 0,25mg 30 Comprimidos Sublinguais",
    "Rivotril 2,5mg/ml Solução Oral 10ml",
    "Rivotril 5mg/ml Gotas 20ml",
    "Rivotril 2mg Gotas 20ml",
  ];

  for (const spec of variants) {
    assert.equal(spec.browserQuery, "rivotril 2,5");
    for (const title of realStoreTitles) {
      assert.ok(matchesSpec(title, spec), `Esperava casar "${title}" com "${spec.label}"`);
    }
    for (const bad of rejectedTitles) {
      assert.ok(!matchesSpec(bad, spec), `Não deveria casar "${bad}" com "${spec.label}"`);
    }
  }

  const dropOnlySpec = createCustomMedication({
    query: "Dipirona",
    form: "GOTAS",
  });
  assert.ok(matchesSpec("Dipirona Sódica 500mg/ml Gotas 20ml", dropOnlySpec));
  assert.ok(!matchesSpec("Dipirona Sódica 500mg 20 Comprimidos", dropOnlySpec));
});

test("item salvo por versão antiga não trava nem derruba a comparação (issue #3)", async () => {
  // v1.0.0 saved a non-numeric dosage as typed or imported. The account migration keeps it.
  const shortName = "dipirona sodica gotas adulto";
  const legacyDosageValue = { key: "legacy_a", query: "dipirona", dosageValue: "([a-z ]+)+!", dosageUnit: "mg" };
  const legacyDosageMg = { key: "legacy_b", query: "dipirona", dosageMg: "([a-z ]+)+!" };
  for (const spec of [legacyDosageValue, legacyDosageMg]) {
    const started = performance.now();
    assert.equal(matchesSpec(shortName, spec), false);
    assert.ok(performance.now() - started < 100, `dosage regex must not backtrack (${spec.key})`);
  }

  // An invalid saved pattern must not throw, so it cannot stop the lookup of a whole store.
  const badDosage = { key: "legacy_c", query: "dipirona", dosageValue: "(" };
  assert.doesNotThrow(() => matchesSpec("Dipirona 500mg", badDosage));
  assert.equal(matchesSpec("Dipirona 500mg", badDosage), false);
  assert.equal(matchesSpec("Dipirona 500mg", { query: "dipirona", patterns: ["("] }), false);
  assert.equal(matchesBrowserProduct({ name: "Dipirona 500mg", context: "Dipirona" }, badDosage), false);

  // The other medications of the same store still get their quotes.
  const meds = [badDosage, ...createDefaultMedications().filter((m) => m.key === "pregabalina_150_30")];
  const mockFetch = async (url) => {
    if (url.includes("/regions")) {
      return { ok: true, status: 200, json: async () => [{ sellers: [{ id: "flp1" }] }] };
    }
    if (url.includes("/products/search")) {
      return {
        ok: true,
        status: 200,
        json: async () => [
          {
            productName: "Pregabalina 150mg Com 30 Capsulas Generico",
            brand: "Medley",
            link: "/preg-medley/p",
            items: [{ itemId: "2", sellers: [] }],
          },
        ],
      };
    }
    if (url.includes("/simulation")) {
      return {
        ok: true,
        status: 200,
        json: async () => ({ items: [{ seller: "flp1", availability: "available", sellingPrice: 6157 }] }),
      };
    }
    throw new Error(`Unexpected URL: ${url}`);
  };
  const quotes = await findCheapestInVtexStore(ALL_STORES[0], meds, "88010-000", mockFetch);
  assert.equal(quotes.pregabalina_150_30.price, 61.57);
});

test("dosagem informada aceita só números com unidade, inclusive associações (issue #3)", () => {
  for (const dosageMg of ["abc", "(5+)+", "50mg + 12,5mg ([a-z ]+)+!", "2,5mg/ml (a|a)*", `${"1".repeat(90)}mg`]) {
    assert.throws(() => createCustomMedication({ query: "dipirona", dosageMg }), /Dosagem inválida/, dosageMg);
  }
  const warnings = [];
  const imported = parsePrescriptionText(
    JSON.stringify([
      { nome: "Losartana + Hidroclorotiazida", dosagem: "50mg + 12,5mg ([a-z ]+)+!" },
      { nome: "Losartana", dosagem: "50mg", laboratorio: "Medley" },
    ]),
    warnings,
  );
  assert.deepEqual(imported.map((m) => [m.query, m.dosageValue, m.brand]), [["losartana", "50", "Medley"]]);
  assert.match(warnings.join(" "), /Item 1 não importado\. Dosagem inválida/);

  for (const dosageMg of ["500 + 125 mg", "50mg + 12,5mg", "50/12,5mg", "5mg + 2mg/ml", "2,5mg/ml", "20 mg/5 ml", "200 mcg", "1,5 g"]) {
    assert.doesNotThrow(() => createCustomMedication({ query: "medicamento", dosageMg }), dosageMg);
  }

  const clonazepam = createCustomMedication({ query: "clonazepam", dosageMg: "0,5" });
  assert.equal(clonazepam.dosageValue, "0,5");
  assert.ok(matchesSpec("Clonazepam 0.5mg 30 comprimidos", clonazepam));
  assert.ok(matchesSpec("Clonazepam 0,5 mg 30 comprimidos", clonazepam));
  assert.ok(!matchesSpec("Clonazepam 2mg 30 comprimidos", clonazepam));
});

test("laboratório com caracteres especiais casa só como texto literal (issue #3)", () => {
  const [imported] = parsePrescriptionText('[{"nome":"dipirona","laboratorio":"([a-z ]+)+!"}]');
  const started = performance.now();
  assert.equal(matchesSpec("dipirona sodica gotas para dor e febre adulto e infantil frasco grande", imported), false);
  assert.ok(performance.now() - started < 100, "brand regex must not backtrack");

  for (const brand of ["Lab. Brasil", "A+B", "C*D", "E?F", "[G]", "{H}", "I|J", "K\\L", "^M$", "(N)"]) {
    const med = createCustomMedication({ query: "losartana", dosageMg: "50mg", brand });
    assert.doesNotThrow(() => matchesSpec(`Losartana 50mg ${brand}`, med), brand);
    assert.ok(matchesSpec(`Losartana 50mg ${brand} 30 comprimidos`, med), brand);
    assert.ok(!matchesSpec("Losartana 50mg Medley 30 comprimidos", med), brand);
  }

  const neo = createCustomMedication({ query: "losartana", dosageMg: "50mg", brand: "Neo Química" });
  assert.ok(matchesSpec("Losartana Potássica 50mg 30 comprimidos Neo Química", neo));
  assert.ok(matchesSpec("Losartana Potassica 50mg 30 comprimidos Neo Quimica", neo));
  assert.ok(!matchesSpec("Losartana Potássica 50mg 30 comprimidos Medley", neo));
  const noBrand = createCustomMedication({ query: "losartana", dosageMg: "50mg", brand: "  " });
  assert.equal(noBrand.brand, "");
  assert.ok(matchesSpec("Losartana 50mg Lab. Brasil 30 comprimidos", noBrand));
});

test("Droga Raia encontra Divalcon ER 500mg 60cps e Carbolitium CR 450mg 90cps com slug, ruído e espera progressiva", () => {
  const divalcon = createCustomMedication({ query: "Divalcon ER 500mg 60cps" });
  const carbo90 = createCustomMedication({ query: "Carbolitium CR 450mg 90cps" });

  // 1. Termos de busca incluem fallback com quantidade de comprimidos e sem sigla ER/CR
  assert.deepEqual(buildBrowserTerms(divalcon), [
    "divalcon er 500",
    "divalcon er 500 60",
    "divalcon 500 60",
    "divalcon 500",
    "divalcon",
  ]);
  assert.deepEqual(buildBrowserTerms(carbo90), [
    "carbolitium cr 450",
    "carbolitium cr 450 90",
    "carbolitium 450 90",
    "carbolitium 450",
    "carbolitium",
  ]);

  // 2. Scroll progressivo percorre abaixo de 1300px e espera não encerra cedo com outra apresentação
  assert.deepEqual(
    [0, 1, 2, 3, 4, 5].map(computeSearchScrollOffset),
    [0, 650, 1300, 1950, 2600, 3250]
  );
  assert.equal(
    shouldFinishSearchWait({
      hasSpec: true,
      specMatched: false,
      hasQuery: true,
      pendingPrices: false,
      attempt: 3,
      stableQueryPolls: 2,
      stagnantPolls: 1,
    }),
    false
  );
  assert.equal(
    shouldFinishSearchWait({
      hasSpec: true,
      specMatched: false,
      hasQuery: true,
      pendingPrices: false,
      attempt: 6,
      stableQueryPolls: 5,
      stagnantPolls: 3,
    }),
    true
  );
  assert.equal(
    shouldFinishSearchWait({
      hasSpec: true,
      specMatched: true,
      hasQuery: true,
      pendingPrices: false,
      attempt: 1,
      stableQueryPolls: 1,
      stagnantPolls: 0,
    }),
    true
  );

  // 3. Card truncado da Droga Raia com slug completo e ruído "Retire em 2 horas" / "em 3 parcelas"
  const raiaSnapshot = {
    jsonTexts: [],
    cards: [
      {
        cardText: "Divalcon ER 500mg 30 comprimidos Retire em 2 horas R$ 109,90 Comprar",
        pickedTitle: "Divalcon ER 500mg 30 comprimidos",
        anchorText: "Divalcon ER 500mg 30 comprimidos",
        attrTexts: [],
        href: "/divalcon-er-divalproato-de-sodio-500mg-30-comprimidos.html",
      },
      {
        cardText: "Divalcon ER Divalproato de Sódio 500mg... Retire em 2 horas R$ 149,90 em 3 parcelas Comprar",
        pickedTitle: "Divalcon ER Divalproato de Sódio 500mg...",
        anchorText: "Divalcon ER Divalproato de Sódio 500mg...",
        attrTexts: [],
        href: "/divalcon-er-divalproato-de-sodio-500mg-60-comprimidos.html",
      },
      {
        cardText: "Carbolitium CR 450mg 90 comprimidos Retire em 1 hora R$ 207,40 Comprar",
        pickedTitle: "Carbolitium CR 450mg 90 comprimidos",
        anchorText: "Carbolitium CR 450mg 90 comprimidos",
        attrTexts: [],
        href: "/carbolitium-cr-450mg-90-comprimidos.html",
      },
      {
        cardText: "Carbolitium CR 450mg 60 comprimidos R$ 138,90 Comprar",
        pickedTitle: "Carbolitium CR 450mg 60 comprimidos",
        anchorText: "Carbolitium CR 450mg 60 comprimidos",
        attrTexts: [],
        href: "/carbolitium-cr-450mg-60-comprimidos.html",
      },
    ],
  };

  const products = extractProductsFromSnapshot(raiaSnapshot, "https://www.drogaraia.com.br");
  const matchedDivalcon = products.filter((p) => matchesBrowserProduct(p, divalcon));
  const matchedCarbo90 = products.filter((p) => matchesBrowserProduct(p, carbo90));

  assert.equal(matchedDivalcon.length, 1);
  assert.equal(matchedDivalcon[0].price, 149.9);
  assert.equal(matchedCarbo90.length, 1);
  assert.equal(matchedCarbo90[0].price, 207.4);

  // 4. Forma por extenso e bloqueios negativos mantidos
  assert.ok(matchesSpec("Divalcon Liberação Prolongada 500mg 60 comprimidos", divalcon));
  assert.ok(!matchesSpec("Divalcon ER 250mg 60 comprimidos", divalcon));
  assert.ok(!matchesSpec("Carbolitium 450mg 90 comprimidos", carbo90));
});
