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
} from "../src/core/catalog.js";
import {
  extractProductsFromDocument,
  extractProductsFromJson,
  extractProductsFromSnapshot,
  hasQueryMatch,
  parseBrlPrices,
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
import { summarizeQuotes } from "../src/core/summary.js";
import { classifyMedicationSus } from "../src/core/sus_catalog.js";
import { findCheapestInVtexStore } from "../src/core/vtex.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

test("manifest.json e ícones existem e têm estrutura MV3 válida", () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, "manifest.json"), "utf8"));
  assert.equal(manifest.manifest_version, 3);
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
