import assert from "node:assert/strict";
import test from "node:test";
import { createCustomMedication } from "../src/core/catalog.js";
import { buildBrowserTerms } from "../src/core/dom_extractor.js";
import { hasConflictingPackOrDosage, matchesBrowserProduct, matchesSpec } from "../src/core/matching.js";
import { parsePrescriptionText } from "../src/core/prescription_parser.js";
import { parsePrescriptionSources } from "../src/core/prescription_reader.js";
import { buildComparisonHtml } from "../src/core/report_html.js";

const avamys = (overrides = {}) => createCustomMedication({
  query: "Avamys", dosageMg: "27,5 mcg", expectedCount: "120 doses", ...overrides,
});

test("cadastro aceita doses e preserva dosagem decimal e quantidade de embalagens", () => {
  for (const expectedCount of ["120 doses", "120doses", "120 DOSES"]) {
    const med = avamys({ expectedCount, quantity: 2 });
    assert.equal(med.expectedCount, 120);
    assert.equal(med.packUnit, "dose");
    assert.equal(med.expectedVolumeMl, null);
    assert.equal(med.dosageValue, "27,5");
    assert.equal(med.dosageUnit, "mcg");
    assert.equal(med.quantity, 2);
    assert.equal(med.label, "Avamys 27,5mcg 120 doses");
    assert.ok(buildBrowserTerms(med).includes("avamys 27,5 120 doses"));
  }
  assert.equal(avamys({ expectedCount: "1 dose" }).label, "Avamys 27,5mcg 1 dose");
  for (const expectedCount of ["0 doses", "-1 dose", "1,5 doses", "1.5 doses", "9007199254740992 doses"]) {
    assert.throws(() => avamys({ expectedCount }), /doses|embalagem/i, expectedCount);
  }
});

test("nome completo Avamys 27,5 mcg 120 doses não perde ou duplica a apresentação", () => {
  const med = createCustomMedication({ query: "Avamys 27,5 mcg 120 doses" });
  assert.equal(med.query, "avamys");
  assert.deepEqual(med.requiredTokens, ["avamys"]);
  assert.equal(med.label, "Avamys 27,5mcg 120 doses");
  assert.equal(med.packUnit, "dose");
  assert.equal(med.expectedCount, 120);
});

test("comparação diferencia doses de comprimidos, volumes e outras apresentações ou dosagens", () => {
  const med = avamys();
  for (const title of [
    "Avamys 27,5mcg Spray Nasal 120 doses",
    "Avamys 27.5 mcg/dose c/ 120 doses 6ml",
    "Avamys 27,5 mcg / 1 dose com 120 doses",
  ]) assert.ok(matchesSpec(title, med), title);
  for (const title of [
    "Avamys 27,5mcg 60 doses", "Avamys 27,5mcg c/ 60 doses",
    "Avamys 27,5mcg 3120 doses", "Avamys 27,5mcg 1200 doses",
    "Avamys 55mcg 120 doses", "Avamys 27,5mcg 120 comprimidos",
    "Avamys 27,5mcg 120ml", "Avamys 27,5mcg 120 unidades",
    "Avamys 27,5mcg / 2 doses com 120 doses",
  ]) assert.ok(!matchesSpec(title, med), title);
  assert.ok(!matchesBrowserProduct({ name: "Avamys 27,5mcg 60 doses", context: med.label }, med));
  const tablet = avamys({ expectedCount: "120cp" });
  assert.ok(!matchesSpec("Avamys 27,5mcg c/ 120 doses", tablet));
  assert.ok(hasConflictingPackOrDosage("Avamys 27,5mcg 60 doses 120 doses", med));
});

test("importação de texto e linhas de PDF mantém doses, mcg e frascos separados", () => {
  for (const text of ["Avamys 27,5 mcg 120 doses - 2 frascos", "Avamys\n27,5 mcg\n120 doses\n2 frascos"]) {
    const [med] = parsePrescriptionText(text);
    assert.equal(med.query, "avamys");
    assert.equal(med.label, "Avamys 27,5mcg 120 doses");
    assert.equal(med.packUnit, "dose");
    assert.equal(med.expectedCount, 120);
    assert.equal(med.quantity, 2);
    assert.ok(matchesSpec("Avamys 27,5mcg Spray 120 doses", med));
    assert.ok(!matchesSpec("Avamys 27,5mcg Spray 60 doses", med));
  }
  assert.equal(parsePrescriptionText("Avamys 27,5 mcg 1 dose")[0].expectedCount, 1);
  const warnings = [];
  assert.equal(parsePrescriptionText("Avamys 27,5mcg 0 doses", warnings).length, 0);
  assert.match(warnings[0], /positiva de doses/);
});

test("JSON importado e deduplicação preservam a unidade de apresentação", () => {
  const [roundTrip] = parsePrescriptionText(JSON.stringify([avamys()]));
  assert.equal(roundTrip.packUnit, "dose");
  assert.equal(roundTrip.expectedCount, 120);
  assert.ok(matchesSpec("Avamys 27,5mcg 120 doses", roundTrip));
  assert.ok(!matchesSpec("Avamys 27,5mcg 60 doses", roundTrip));
  const text = "Medicamento 10mg 120 doses\nMedicamento 10mg 120 comprimidos";
  assert.equal(parsePrescriptionText(text).length, 2);
  assert.equal(parsePrescriptionSources([text, text]).length, 2);
});

test("relatório preserva doses por embalagem e totaliza duas embalagens separadamente", () => {
  const med = avamys({ quantity: 2 });
  const html = buildComparisonHtml([med], { "Farmácia Teste": {
    [med.key]: { store: "Farmácia Teste", productName: med.label, price: 50 },
  } }, "88495000");
  assert.match(html, /Avamys 27,5mcg 120 doses/);
  assert.match(html, /2 embalagens de Avamys 27,5mcg 120 doses/);
  assert.match(html, /R\$ 100,00/);
  assert.match(html, /R\$ 50,00 por embalagem/);
  assert.doesNotMatch(html, /120cps|2 caixas de Avamys/);
});
