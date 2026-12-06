/** Catálogo de farmácias, receita inicial padrão e referências SUS (RENAME / CEAF-SC). */

import { buildCountPattern } from "./matching.js";

export const DEFAULT_CEP = "88010000";

export const VTEX_STORES = [
  {
    id: "catarinense",
    name: "Drogaria Catarinense",
    type: "vtex",
    baseUrl: "https://www.drogariacatarinense.com.br",
    defaultEnabled: true,
  },
  {
    id: "precopopular",
    name: "Preço Popular",
    type: "vtex",
    baseUrl: "https://www.precopopular.com.br",
    defaultEnabled: true,
  },
  {
    id: "saojoao",
    name: "Farmácias São João",
    type: "vtex",
    baseUrl: "https://www.saojoaofarmacias.com.br",
    defaultEnabled: true,
  },
  {
    id: "paguemenos",
    name: "Pague Menos",
    type: "vtex",
    baseUrl: "https://www.paguemenos.com.br",
    defaultEnabled: true,
  },
];

export const BROWSER_STORES = [
  {
    id: "panvel",
    name: "Panvel",
    type: "browser",
    baseUrl: "https://www.panvel.com",
    searchTemplate: "https://www.panvel.com/panvel/pesquisa.do?termoPesquisa={query}",
    defaultEnabled: true,
  },
  {
    id: "drogaraia",
    name: "Droga Raia",
    type: "browser",
    baseUrl: "https://www.drogaraia.com.br",
    searchTemplate: "https://www.drogaraia.com.br/search?w={query}",
    defaultEnabled: true,
  },
];

export const ALL_STORES = [...VTEX_STORES, ...BROWSER_STORES];

export const SUS_PRESETS = {
  litioBasico: {
    status: "variant",
    badge: "SUS • Princípio ativo (300mg)",
    component: "RENAME Básica (UBS)",
    detail: "SUS fornece Carbonato de lítio 300mg na Farmácia Básica; a versão CR 450mg não consta na RENAME padrão.",
  },
  valproatoBasico: {
    status: "variant",
    badge: "SUS • Sal padrão (Ác. Valproico)",
    component: "RENAME Básica (UBS)",
    detail: "SUS fornece Ácido valproico / Valproato de sódio (250mg e 500mg); o divalproato ER não consta na RENAME padrão.",
  },
  pramipexolCeaf: {
    status: "variant",
    badge: "SUS • Alto Custo (outras doses)",
    component: "CEAF/SC (PCDT Parkinson)",
    detail: "Pramipexol consta no CEAF-SC (0,125mg, 0,25mg e 1mg via PCDT Parkinson); a versão LP 0,375mg não consta na lista padrão.",
  },
  exactSus: {
    status: "exact",
    badge: "Fornecido pelo SUS",
    component: "RENAME / Farmácia Pública",
    detail: "Apresentação marcada pelo usuário como fornecida pelo SUS.",
  },
  none: {
    status: "none",
    badge: "Fora da RENAME padrão",
    component: "Não padronizado no SUS",
    detail: "Medicamento não padronizado na RENAME federal padrão (verifique eventual inclusão na REMUME local).",
  },
};

export function createDefaultMedications() {
  return [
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
      susInfo: SUS_PRESETS.litioBasico,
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
      susInfo: SUS_PRESETS.valproatoBasico,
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
      susInfo: {
        ...SUS_PRESETS.none,
        detail: "Aripiprazol não consta na RENAME padrão nem nos PCDTs de primeira linha do CEAF.",
      },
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
      susInfo: SUS_PRESETS.pramipexolCeaf,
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
      susInfo: {
        ...SUS_PRESETS.none,
        detail: "Venlafaxina não consta na RENAME federal padrão (verifique eventual inclusão local na REMUME do município).",
      },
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
      susInfo: {
        ...SUS_PRESETS.none,
        detail: "Venlafaxina não consta na RENAME federal padrão (verifique eventual inclusão local na REMUME do município).",
      },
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
      susInfo: {
        ...SUS_PRESETS.none,
        detail: "Duloxetina não consta na RENAME federal padrão.",
      },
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
      susInfo: {
        ...SUS_PRESETS.none,
        detail: "Pregabalina não consta na RENAME federal padrão.",
      },
    },
  ];
}

export function createCustomMedication(input) {
  const query = String(input.query || "").trim().toLowerCase();
  if (!query) {
    throw new Error("Informe o nome ou termo de busca do medicamento.");
  }
  const dosageClean = String(input.dosageMg || "").replace(/mg$/i, "").trim();
  const form = String(input.form || "").trim().toUpperCase();
  const brand = String(input.brand || "").trim();
  const count = input.expectedCount ? Number(input.expectedCount) : null;
  const quantity = Math.max(1, Number(input.quantity || 1));

  const autoLabelParts = [
    String(input.label || "").trim() || query.replace(/\b\w/g, (c) => c.toUpperCase()),
  ];
  if (!input.label) {
    if (form) autoLabelParts.push(form);
    if (dosageClean) autoLabelParts.push(`${dosageClean}mg`);
    if (brand) autoLabelParts.push(brand);
    if (count) autoLabelParts.push(`${count}cps`);
  }

  const label = autoLabelParts.join(" ").replace(/\s+/g, " ").trim();
  const browserTerms = [query, form.toLowerCase(), dosageClean, brand.toLowerCase()]
    .filter(Boolean)
    .join(" ");

  const susMode = input.susStatus || "none";
  const susInfo =
    susMode === "exact"
      ? { ...SUS_PRESETS.exactSus, detail: input.susDetail || SUS_PRESETS.exactSus.detail }
      : susMode === "variant"
        ? {
            status: "variant",
            badge: "SUS • Princípio ativo",
            component: "RENAME / REMUME",
            detail: input.susDetail || "Princípio ativo informado como disponível na rede pública em outra apresentação.",
          }
        : {
            ...SUS_PRESETS.none,
            detail: input.susDetail || SUS_PRESETS.none.detail,
          };

  const slug = label.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");
  return {
    key: input.key || `custom_${slug}_${Date.now()}`,
    label,
    query: query.split(/\s+/)[0],
    browserQuery: browserTerms || query,
    dosageMg: dosageClean,
    form,
    brand,
    expectedCount: count,
    quantity,
    enabled: true,
    susInfo,
  };
}
