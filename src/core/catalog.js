/** Catálogo de farmácias regionais/nacionais e receita inicial com SUS automático. */

import {
  buildCountPattern,
  DOSE_PACK_RE,
  detectReleaseForm,
  extractBottleVolumes,
  extractNormalizedDosageInfo,
  extractSearchTermsFromDrugName,
  getMedicationInputIssue,
  isCombinationText,
  parseLiquidConcentration,
  stripAccents,
} from "./matching.js";
import { classifyMedicationSus } from "./sus_catalog.js";

let customMedicationSeq = 0;

// One dosage: a number, an optional unit and an optional "/ml" or "/5 ml" part.
const DOSAGE_ITEM_PATTERN =
  "\\d+(?:[.,]\\d+)?\\s*(?:mg|mcg|µg|ug|ui|ml|g)?(?:\\s*\\/\\s*(?:\\d+(?:[.,]\\d+)?\\s*)?ml)?";
// A full dosage input: one dosage, or an association such as "500 + 125 mg" or "50/12,5mg".
const DOSAGE_INPUT_RE = new RegExp(`^${DOSAGE_ITEM_PATTERN}(?:\\s*[+/]\\s*${DOSAGE_ITEM_PATTERN})*$`, "i");
const MAX_DOSAGE_INPUT_LENGTH = 60;
const INLINE_SOLID_PACK_RE = /\b(\d+)\s*(?:cp|cps|cpr|comp(?:r(?:imidos?)?)?|cap|caps|c[aá]ps(?:ulas?)?)\b/i;

// Tamanhos confirmados na seção Apresentações da bula do fabricante, em ordem decrescente.
const VERIFIED_SOLID_PACKS = new Map([
  // Libbs: https://www.libbs.com.br/wp-content/uploads/2015/12/doc-1.-Bula-Paciente_Velija.pdf
  ["velija", { name: "Velija", strengthsMg: [30, 60], counts: [60, 30, 10], units: "cápsulas" }],
  // Abbott: https://www.abbottbrasil.com.br/nossas-bulas/divalcon-er-divalproato-de-sodio.html
  ["divalcon", { name: "Divalcon ER", form: "ER", strengthsMg: [250, 500], counts: [60, 30, 6], units: "comprimidos" }],
]);

function invalidDosageError(rawDosage) {
  return new Error(
    `Dosagem inválida: "${rawDosage}". Informe uma dosagem positiva, por exemplo 20mg, 50mcg, 2,5mg/ml ou 5mg+2mg/ml.`
  );
}

/**
 * Accepts only numbers, units and the "+" or "/" separators. The dosage text is
 * kept in the saved item and shown to the user, so other text is refused.
 */
function assertValidDosageInput(rawDosage) {
  const text = stripAccents(rawDosage).trim();
  if (text.length > MAX_DOSAGE_INPUT_LENGTH || !DOSAGE_INPUT_RE.test(text)) {
    throw invalidDosageError(rawDosage);
  }
}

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
    requiresActiveTab: true,
    baseUrl: "https://www.drogaraia.com.br",
    searchTemplate: "https://www.drogaraia.com.br/search?w={query}",
    ufs: "ALL",
    defaultEnabled: true,
  },
  {
    id: "drogasil",
    name: "Drogasil",
    type: "browser",
    requiresActiveTab: true,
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

/** Lista inicial vazia para novos usuários adicionarem sua própria receita. */
export function createStarterMedications() {
  return [];
}

export function getMedicationPackageIssue(spec) {
  const rule = VERIFIED_SOLID_PACKS.get(stripAccents(spec.query || "").toLowerCase().trim());
  if (!rule || spec.isCombination || spec.expectedVolumeMl != null || (spec.packUnit && spec.packUnit !== "cp")) {
    return "";
  }
  if (rule.form && (spec.form || detectReleaseForm(spec.label)).trim().toUpperCase() !== rule.form) {
    return "";
  }

  const strength = String(spec.dosageValue || spec.dosageMg || "").trim().replace(/\s*mg$/i, "");
  const strengthMg = Number(strength.replace(",", "."));
  if (strength && ((spec.dosageUnit && spec.dosageUnit !== "mg") || !rule.strengthsMg.includes(strengthMg))) {
    return "";
  }

  const count = Number(spec.expectedCount ?? spec.label?.match(INLINE_SOLID_PACK_RE)?.[1]);
  const [maxCount] = rule.counts;
  if (!(count > maxCount)) return "";

  const name = strength ? `${rule.name} ${strengthMg} mg` : rule.name;
  const message = `${name} tem até ${maxCount} ${rule.units} por embalagem. Você informou ${count} por embalagem.`;
  const total = count * Number(spec.quantity ?? 1);
  const equivalentCount = Number.isSafeInteger(total) && total > 0
    ? rule.counts.find((size) => total % size === 0)
    : null;
  if (!equivalentCount) {
    return `${message} Confira a quantidade da receita e escolha uma apresentação de ${[...rule.counts].reverse().join(", ")} ${rule.units}.`;
  }
  return `${message} Para comparar ${total} ${rule.units} no total, preencha “Embalagem” com ${equivalentCount} ${rule.units} e “Qtd. embalagens” com ${total / equivalentCount}.`;
}

export function createCustomMedication(input) {
  const rawInputQuery = String(input.query || "").trim();
  if (!rawInputQuery) {
    throw new Error("Informe o nome ou termo de busca do medicamento.");
  }
  const issue = getMedicationInputIssue(`${rawInputQuery} ${input.label || ""} ${input.dosageMg || ""}`);
  if (issue) throw new Error(issue);

  const searchTerms = extractSearchTermsFromDrugName(rawInputQuery);
  const primaryQuery = searchTerms.primaryQuery || rawInputQuery.toLowerCase();

  const explicitDosage = String(input.dosageMg || "").trim();
  if (explicitDosage) assertValidDosageInput(explicitDosage);
  const explicitComboInfo = explicitDosage ? extractNormalizedDosageInfo(explicitDosage) : null;
  const inlineComboInfo = !explicitDosage ? extractNormalizedDosageInfo(rawInputQuery) : null;
  const comboInfo =
    explicitComboInfo && explicitComboInfo.components.length > 0
      ? explicitComboInfo
      : inlineComboInfo && inlineComboInfo.components.length > 0
        ? inlineComboInfo
        : { components: [], hasLiquid: false, isCombination: false };

  const inlineLiquidConc = parseLiquidConcentration(rawInputQuery);
  const explicitLiquidConc = parseLiquidConcentration(explicitDosage);
  const liquidConc = comboInfo.components.length <= 1 ? explicitLiquidConc || inlineLiquidConc : null;

  const inlineDosage =
    !liquidConc && comboInfo.components.length <= 1
      ? rawInputQuery.match(/\b\d+(?:[.,]\d+)?\s*(?:mg|mcg|µg|\u03bcg|ug|ui|ml|g)\b/i)
      : null;
  const rawDosage =
    comboInfo.components.length > 1
      ? explicitDosage ||
        comboInfo.components
          .map((c) => `${c.value}${c.unitLabel}`)
          .join(" + ")
      : liquidConc
        ? explicitDosage || liquidConc.matchedText
        : String(explicitDosage || inlineDosage?.[0] || "").trim();

  let dosageValue;
  let dosageUnit;
  let dosageClean;
  let dosageDisplayForLabel;
  const isComboDosage = comboInfo.components.length > 1;

  if (isComboDosage) {
    const validCombo = comboInfo.components.every((c) => Number.isFinite(c.num) && c.num > 0);
    if (!validCombo) throw invalidDosageError(rawDosage);
    dosageValue = comboInfo.components.map((c) => c.value).join(" ");
    dosageUnit = comboInfo.hasLiquid ? "mg/ml" : comboInfo.components[0]?.unit || "mg";
    dosageClean = rawDosage.replace(/\s*\+\s*/g, " + ").trim();
    dosageDisplayForLabel = dosageClean;
  } else if (liquidConc) {
    dosageValue = liquidConc.value;
    dosageUnit = liquidConc.unitLabel;
    dosageClean = `${dosageValue}${dosageUnit}`;
    dosageDisplayForLabel = dosageClean;
  } else {
    const parsedDosage = rawDosage.match(/^(\d+(?:[.,]\d+)?)\s*(mg|mcg|µg|\u03bcg|ug|ui|ml|g)?$/i);
    if (rawDosage && (!parsedDosage || Number(parsedDosage[1].replace(",", ".")) <= 0)) {
      throw invalidDosageError(rawDosage);
    }
    dosageValue = parsedDosage ? parsedDosage[1] : "";
    const rawUnit = parsedDosage?.[2] ? parsedDosage[2].toLowerCase() : dosageValue ? "mg" : "";
    dosageUnit = rawUnit === "µg" || rawUnit === "\u03bcg" || rawUnit === "ug" ? "mcg" : rawUnit;
    dosageClean =
      dosageValue && dosageUnit && dosageUnit !== "mg" ? `${dosageValue}${dosageUnit}` : dosageValue;
    dosageDisplayForLabel = dosageValue ? `${dosageValue}${dosageUnit || "mg"}` : "";
  }

  const form = String(input.form || detectReleaseForm(`${rawInputQuery} ${input.label || ""}`)).trim().toUpperCase();
  const brand = String(input.brand || "").trim();

  let count = null;
  let expectedVolumeMl = null;
  let packUnit = "";
  let containerLabel = "";
  const inlinePack = rawInputQuery.match(DOSE_PACK_RE)
    || (!liquidConc && !comboInfo.hasLiquid ? rawInputQuery.match(INLINE_SOLID_PACK_RE) : null);
  const explicitVol = Number(String(input.expectedVolumeMl ?? "").replace(",", "."));
  if (Number.isFinite(explicitVol) && explicitVol > 0) {
    expectedVolumeMl = Number(explicitVol.toFixed(2));
    packUnit = "ml";
  } else {
    let rawPackStr = stripAccents(String(input.expectedCount ?? "")).replace(/\s+/g, " ").trim()
      || stripAccents(inlinePack?.[0] || "");
    if (input.packUnit === "dose" && /^\d+$/.test(rawPackStr)) rawPackStr += " doses";
    if (rawPackStr) {
      const doseMatch = rawPackStr.match(/^(\d+)\s*doses?$/i);
      const volMatch = rawPackStr.match(
        /^(?:(?:\d+)\s*(?:frascos?|fr|caixas?|cxs?|un(?:id(?:ades?)?)?|amp(?:olas?)?|seringas?|ser)\s*(?:c\/\s*|com\s*|de\s*)?)?(\d+(?:[.,]\d+)?)\s*ml$/i
      );
      const liquidContainerMatch = rawPackStr.match(
        /^(?:(\d+)\s*)?(frascos?|fr|flaconetes?|ampolas?|amp|seringas?|ser|tubos?|bisnagas?|sprays?|colirios?)$/i
      );
      const boxContainerMatch = rawPackStr.match(/^(?:(\d+)\s*)?(caixas?|cxs?)$/i);
      const cpMatch = rawPackStr.match(
        /^(?:(?:cx|caixa)\s*(?:c\/\s*|com\s*)?)?(\d+)\s*(cp|cps|cpr|comp(?:r(?:imidos?)?)?|cap|caps|caps(?:ulas?)?|un(?:id(?:ades?)?)?)?$/i
      );

      if (doseMatch) {
        count = Number(doseMatch[1]);
        if (!Number.isSafeInteger(count) || count <= 0) {
          throw new Error("Informe uma quantidade inteira e positiva de doses (ex.: 120 doses).");
        }
        packUnit = "dose";
      } else if (volMatch) {
        const volNum = Number(volMatch[1].replace(",", "."));
        if (!Number.isFinite(volNum) || volNum <= 0) {
          throw new Error("Informe um volume positivo em ml (ex.: 20ml ou 1 frasco 20ml).");
        }
        expectedVolumeMl = Number(volNum.toFixed(2));
        packUnit = "ml";
      } else if (liquidContainerMatch) {
        const n = liquidContainerMatch[1] ? Number(liquidContainerMatch[1]) : 1;
        if (!Number.isFinite(n) || n <= 0) {
          throw new Error("Informe uma quantidade de embalagem positiva (ex.: 1 frasco ou 1 ampola).");
        }
        const rawUnitWord = liquidContainerMatch[2].toLowerCase();
        const unitLabel =
          rawUnitWord === "fr"
            ? n === 1 ? "frasco" : "frascos"
            : rawUnitWord === "amp"
              ? n === 1 ? "ampola" : "ampolas"
              : rawUnitWord === "ser"
                ? n === 1 ? "seringa" : "seringas"
                : rawUnitWord;
        packUnit = "frasco";
        containerLabel = liquidContainerMatch[1] ? `${n} ${unitLabel}` : unitLabel;
      } else if (boxContainerMatch) {
        const n = boxContainerMatch[1] ? Number(boxContainerMatch[1]) : 1;
        if (!Number.isFinite(n) || n <= 0) {
          throw new Error("Informe uma quantidade de embalagem positiva (ex.: 1 caixa).");
        }
        packUnit = "cx";
        containerLabel = boxContainerMatch[1] ? `${n} ${boxContainerMatch[2].toLowerCase()}` : boxContainerMatch[2].toLowerCase();
      } else if (cpMatch) {
        const numVal = Number(cpMatch[1]);
        if (!Number.isSafeInteger(numVal) || numVal <= 0) {
          throw new Error("Embalagem inválida. Use um valor positivo como 30cp, 20ml ou 1 frasco.");
        }
        if ((liquidConc || comboInfo.hasLiquid) && !cpMatch[2]) {
          expectedVolumeMl = Math.round(numVal);
          packUnit = "ml";
        } else {
          count = Math.round(numVal);
          packUnit = "cp";
        }
      } else {
        throw new Error("Formato de embalagem inválido. Use ex.: 30cp, 120 doses, 20ml, 1 frasco ou 1 ampola.");
      }
    } else {
      const inlineVols = [...extractBottleVolumes(rawInputQuery)];
      if (inlineVols.length > 0 && (liquidConc || comboInfo.hasLiquid || !dosageValue)) {
        expectedVolumeMl = inlineVols[0];
        packUnit = "ml";
      }
    }
  }

  const rawQty = Number(input.quantity);
  const quantity = Number.isFinite(rawQty) && rawQty >= 1 ? Math.round(rawQty) : 1;

  const cleanName = inlinePack ? rawInputQuery.replace(inlinePack[0], " ") : rawInputQuery;
  const cleanedNameSource = cleanName
    .replace(/\b(?:CR|ER|XR|SR|LP)\b/gi, (token) => token.toUpperCase() === form ? " " : token)
    .replace(/\b\d+(?:[.,]\d+)?\s*(?:mg|mcg|µg|\u03bcg|ug|ui|g)\s*\/\s*(?:\d+(?:[.,]\d+)?\s*)?ml\b/gi, " ")
    .replace(/\b\d+(?:[.,]\d+)?\s*[+/]\s*\d+(?:[.,]\d+)?\s*(?:mg|mcg|µg|\u03bcg|ug|ui|g)(?:\s*\/\s*(?:\d+(?:[.,]\d+)?\s*)?ml)?\b/gi, " ")
    .replace(/\b\d+(?:[.,]\d+)?\s*(?:mg|mcg|µg|\u03bcg|ug|ui|ml|g)\b/gi, " ")
    .replace(/\s*\+\s*$/g, " ")
    .replace(/^\s*\+\s*/g, " ")
    .replace(/\s*\+\s*(?=\s*\+)/g, " ")
    .replace(/\s*\+\s*/g, " + ")
    .replace(/\s+/g, " ")
    .trim();

  const autoLabelParts = [
    String(input.label || "").trim() ||
      (cleanedNameSource || rawInputQuery)
        .split(/\s+/)
        .map((w) => (w.length <= 2 ? w.toLowerCase() : w[0].toUpperCase() + w.slice(1).toLowerCase()))
        .join(" "),
  ];
  if (!input.label) {
    if (form) autoLabelParts.push(form);
    if (dosageDisplayForLabel) autoLabelParts.push(dosageDisplayForLabel);
    if (brand) autoLabelParts.push(brand);
    if (expectedVolumeMl) autoLabelParts.push(`${String(expectedVolumeMl).replace(".", ",")}ml`);
    else if (count) autoLabelParts.push(packUnit === "dose" ? `${count} ${count === 1 ? "dose" : "doses"}` : `${count}cps`);
    else if (containerLabel) autoLabelParts.push(containerLabel);
  }

  const label = autoLabelParts.join(" ").replace(/\s+/g, " ").trim();
  const browserFormTerm =
    form.toUpperCase() === "GOTAS" && (liquidConc || comboInfo.hasLiquid || expectedVolumeMl != null)
      ? ""
      : form.toLowerCase();
  const browserTerms = [primaryQuery, browserFormTerm, dosageValue, stripAccents(brand.toLowerCase())]
    .filter(Boolean)
    .join(" ");

  const isCombination = Boolean(
    isComboDosage ||
      searchTerms.isCombinationName ||
      isCombinationText(`${rawInputQuery} ${input.label || ""} ${rawDosage}`)
  );

  const spec = {
    label,
    query: primaryQuery,
    requiredTokens: searchTerms.requiredTokens,
    isCombination,
    browserQuery: browserTerms || primaryQuery,
    dosageMg: dosageClean,
    dosageValue,
    dosageUnit,
    form,
    brand,
    expectedCount: count,
    expectedVolumeMl,
    packUnit: packUnit || (expectedVolumeMl ? "ml" : count ? "cp" : ""),
    quantity,
    enabled: true,
  };
  const packageIssue = getMedicationPackageIssue(spec);
  if (packageIssue) throw new Error(packageIssue);

  const slug = stripAccents(label).toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");
  customMedicationSeq += 1;
  return enrichMedicationSus({
    key: input.key || `custom_${slug}_${Date.now()}_${customMedicationSeq}`,
    ...spec,
  });
}
