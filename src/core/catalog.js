/** Catálogo de farmácias regionais/nacionais e receita inicial com SUS automático. */

import { buildCountPattern, stripAccents } from "./matching.js";
import { classifyMedicationSus } from "./sus_catalog.js";

let customMedicationSeq = 0;
const CUSTOM_SALT_PREFIX_RE =
  /^(?:cloridrato|oxalato|hemifumarato|hemitartarato|bromidrato|mesilato|fosfato|dipropionato|furoato|mononitrato|dinitrato|maleato|tartarato|besilato|succinato|fumarato|valproato|carbonato)\s+de\s+/i;
const CUSTOM_COMPOUND_PREFIXES = new Set([
  "acido",
  "vitamina",
  "complexo",
  "cloreto",
  "sulfato",
  "oxido",
  "hidroxido",
  "carbonato",
  "bicarbonato",
  "nitrato",
]);

export const DEFAULT_CEP = "88010000";

export const VTEX_STORES = [
  {
    id: "catarinense",
    name: "Drogaria Catarinense",
    type: "vtex",
    baseUrl: "https://www.drogariacatarinense.com.br",
    ufs: ["SC", "PR"],
    defaultEnabled: true,
  },
  {
    id: "precopopular",
    name: "Preço Popular",
    type: "vtex",
    baseUrl: "https://www.precopopular.com.br",
    ufs: ["SC", "PR", "RS"],
    defaultEnabled: true,
  },
  {
    id: "saojoao",
    name: "Farmácias São João",
    type: "vtex",
    baseUrl: "https://www.saojoaofarmacias.com.br",
    ufs: ["RS", "SC", "PR"],
    defaultEnabled: true,
  },
  {
    id: "pacheco",
    name: "Drogarias Pacheco",
    type: "vtex",
    baseUrl: "https://www.drogariaspacheco.com.br",
    ufs: ["RJ", "MG", "ES", "PR", "SP", "DF", "GO"],
    defaultEnabled: true,
  },
  {
    id: "drogariasp",
    name: "Drogaria São Paulo",
    type: "vtex",
    baseUrl: "https://www.drogariasaopaulo.com.br",
    ufs: ["SP", "MG", "RJ", "PR", "BA", "PE", "AL", "PB"],
    defaultEnabled: true,
  },
  {
    id: "venancio",
    name: "Drogaria Venancio",
    type: "vtex",
    baseUrl: "https://www.drogariavenancio.com.br",
    ufs: ["RJ"],
    defaultEnabled: true,
  },
  {
    id: "indiana",
    name: "Farmácia Indiana",
    type: "vtex",
    baseUrl: "https://www.farmaciaindiana.com.br",
    ufs: ["MG", "BA", "ES"],
    defaultEnabled: true,
  },
  {
    id: "extrafarma",
    name: "Extrafarma",
    type: "vtex",
    baseUrl: "https://www.extrafarma.com.br",
    ufs: ["PA", "CE", "MA", "PI", "RN", "PB", "PE", "BA", "SE", "AL", "AM", "AP", "TO", "SP"],
    defaultEnabled: true,
  },
  {
    id: "paguemenos",
    name: "Pague Menos",
    type: "vtex",
    baseUrl: "https://www.paguemenos.com.br",
    ufs: "ALL",
    defaultEnabled: true,
  },
];

export const BROWSER_STORES = [
  {
    id: "nissei",
    name: "Farmácias Nissei",
    type: "browser",
    baseUrl: "https://www.farmaciasnissei.com.br",
    searchTemplate: "https://www.farmaciasnissei.com.br/pesquisa/{query}",
    ufs: ["PR", "SC", "SP"],
    defaultEnabled: true,
  },
  {
    id: "panvel",
    name: "Panvel",
    type: "browser",
    baseUrl: "https://www.panvel.com",
    searchTemplate: "https://www.panvel.com/panvel/buscarProduto.do?termoPesquisa={query}",
    ufs: ["RS", "SC", "PR", "SP"],
    defaultEnabled: true,
  },
  {
    id: "drogaraia",
    name: "Droga Raia",
    type: "browser",
    baseUrl: "https://www.drogaraia.com.br",
    searchTemplate: "https://www.drogaraia.com.br/search?w={query}",
    ufs: "ALL",
    defaultEnabled: true,
  },
  {
    id: "drogasil",
    name: "Drogasil",
    type: "browser",
    baseUrl: "https://www.drogasil.com.br",
    searchTemplate: "https://www.drogasil.com.br/search?w={query}",
    ufs: "ALL",
    defaultEnabled: false,
  },
  {
    id: "araujo",
    name: "Drogaria Araujo",
    type: "browser",
    baseUrl: "https://www.araujo.com.br",
    searchTemplate: "https://www.araujo.com.br/busca?q={query}",
    ufs: ["MG"],
    defaultEnabled: true,
  },
];

export const ALL_STORES = [...VTEX_STORES, ...BROWSER_STORES];

export function enrichMedicationSus(med) {
  return {
    ...med,
    susInfo: classifyMedicationSus(med),
  };
}

export function createDefaultMedications() {
  const base = [
    {
      key: "carbolitium_cr_450_60",
      label: "Carbolitium CR 450mg 60cps",
      query: "carbolitium",
      browserQuery: "carbolitium 450",
      dosageMg: "450",
      form: "CR",
      brand: "",
      expectedCount: 60,
      quantity: 1,
      enabled: true,
      patterns: ["\\bcarbolitium\\b", "\\bcr\\b", "\\b450\\s*mg\\b", buildCountPattern(60)],
    },
    {
      key: "divalcon_er_500_60",
      label: "Divalcon ER 500mg 60cps",
      query: "divalcon",
      browserQuery: "divalcon er 500",
      dosageMg: "500",
      form: "ER",
      brand: "",
      expectedCount: 60,
      quantity: 1,
      enabled: true,
      patterns: ["\\bdivalcon\\b", "\\ber\\b", "\\b500\\s*mg\\b", buildCountPattern(60)],
    },
    {
      key: "aristab_10_60",
      label: "Aristab 10mg 60cps",
      query: "aristab",
      browserQuery: "aristab 10",
      dosageMg: "10",
      form: "",
      brand: "",
      expectedCount: 60,
      quantity: 1,
      enabled: true,
      patterns: ["\\baristab\\b", "\\b10\\s*mg\\b", buildCountPattern(60)],
    },
    {
      key: "quera_lp_0375_30",
      label: "Quera LP 0,375mg 30cps",
      query: "quera",
      browserQuery: "quera 0,375",
      dosageMg: "0,375",
      form: "",
      brand: "",
      expectedCount: 30,
      quantity: 1,
      enabled: true,
      patterns: ["\\bquera\\b", "\\b0[,.]375\\s*mg\\b", buildCountPattern(30)],
    },
    {
      key: "alenthus_xr_75_30",
      label: "Alenthus XR 75mg 30cps",
      query: "alenthus",
      browserQuery: "alenthus xr 75",
      dosageMg: "75",
      form: "XR",
      brand: "",
      expectedCount: 30,
      quantity: 1,
      enabled: true,
      patterns: ["\\balenthus\\b", "\\bxr\\b", "\\b75\\s*mg\\b", buildCountPattern(30)],
    },
    {
      key: "alenthus_xr_375_30",
      label: "Alenthus XR 37,5mg 30cps",
      query: "alenthus",
      browserQuery: "alenthus xr 37,5",
      dosageMg: "37,5",
      form: "XR",
      brand: "",
      expectedCount: 30,
      quantity: 1,
      enabled: true,
      patterns: ["\\balenthus\\b", "\\bxr\\b", "\\b37[,.]5\\s*mg\\b", buildCountPattern(30)],
    },
    {
      key: "velija_60_60",
      label: "Velija 60mg 60cps",
      query: "velija",
      browserQuery: "velija 60",
      dosageMg: "60",
      form: "",
      brand: "",
      expectedCount: 60,
      quantity: 1,
      enabled: true,
      patterns: ["\\bvelija\\b", "\\b60\\s*mg\\b", buildCountPattern(60)],
    },
    {
      key: "pregabalina_150_30",
      label: "Pregabalina 150mg Medley 30cps",
      query: "pregabalina",
      browserQuery: "pregabalina 150 medley",
      dosageMg: "150",
      form: "",
      brand: "Medley",
      expectedCount: 30,
      quantity: 1,
      enabled: true,
      patterns: ["\\bpregabalina\\b", "\\b150\\s*mg\\b", "\\bmedley\\b", buildCountPattern(30)],
    },
  ];
  return base.map(enrichMedicationSus);
}

export function createCustomMedication(input) {
  const rawInputQuery = String(input.query || "").trim();
  if (!rawInputQuery) {
    throw new Error("Informe o nome ou termo de busca do medicamento.");
  }
  const desalted = stripAccents(rawInputQuery).replace(CUSTOM_SALT_PREFIX_RE, "").trim().toLowerCase();
  const qTokens = (desalted || stripAccents(rawInputQuery).toLowerCase()).split(/\s+/).filter(Boolean);
  const primaryQuery =
    CUSTOM_COMPOUND_PREFIXES.has(qTokens[0]) && qTokens[1]
      ? `${qTokens[0]} ${qTokens[1]}`
      : qTokens[0] || rawInputQuery.toLowerCase();

  const rawDosage = String(input.dosageMg || "").trim();
  const parsedDosage = rawDosage.match(/^(\d+(?:[.,]\d+)?)\s*(mg|mcg|µg|\u03bcg|ug|ui|ml|g)?$/i);
  const dosageValue = parsedDosage ? parsedDosage[1] : rawDosage.replace(/mg$/i, "").trim();
  const rawUnit = parsedDosage?.[2] ? parsedDosage[2].toLowerCase() : dosageValue ? "mg" : "";
  const dosageUnit = rawUnit === "µg" || rawUnit === "\u03bcg" || rawUnit === "ug" ? "mcg" : rawUnit;
  const dosageClean =
    dosageValue && dosageUnit && dosageUnit !== "mg" ? `${dosageValue}${dosageUnit}` : dosageValue;
  const form = String(input.form || "").trim().toUpperCase();
  const brand = String(input.brand || "").trim();
  const rawCount = Number(input.expectedCount);
  const count = Number.isFinite(rawCount) && rawCount > 0 ? Math.round(rawCount) : null;
  const rawQty = Number(input.quantity);
  const quantity = Number.isFinite(rawQty) && rawQty >= 1 ? Math.round(rawQty) : 1;

  const autoLabelParts = [
    String(input.label || "").trim() ||
      rawInputQuery
        .split(/\s+/)
        .map((w) => (w.length <= 2 ? w.toLowerCase() : w[0].toUpperCase() + w.slice(1).toLowerCase()))
        .join(" "),
  ];
  if (!input.label) {
    if (form) autoLabelParts.push(form);
    if (dosageValue) autoLabelParts.push(`${dosageValue}${dosageUnit || "mg"}`);
    if (brand) autoLabelParts.push(brand);
    if (count) autoLabelParts.push(`${count}cps`);
  }

  const label = autoLabelParts.join(" ").replace(/\s+/g, " ").trim();
  const browserTerms = [primaryQuery, form.toLowerCase(), dosageValue, stripAccents(brand.toLowerCase())]
    .filter(Boolean)
    .join(" ");

  const slug = stripAccents(label).toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");
  customMedicationSeq += 1;
  return enrichMedicationSus({
    key: input.key || `custom_${slug}_${Date.now()}_${customMedicationSeq}`,
    label,
    query: primaryQuery,
    browserQuery: browserTerms || primaryQuery,
    dosageMg: dosageClean,
    dosageValue,
    dosageUnit,
    form,
    brand,
    expectedCount: count,
    quantity,
    enabled: true,
  });
}
