/** Parser de receitas digitais (texto de PDF ou QR Code) para medicamentos pesquisáveis. */

import { createCustomMedication, enrichMedicationSus, getMedicationPackageIssue } from "./catalog.js";
import {
  brandPattern,
  compilePatternsForMedication,
  detectReleaseForm,
  DOSE_PACK_RE,
  escapeRegex,
  extractBottleVolumes,
  extractNormalizedDosageInfo,
  extractSearchTermsFromDrugName,
  getMedicationInputIssue,
  isCombinationText,
  numberPatternFragment,
  parseLiquidConcentration,
  stripAccents,
} from "./matching.js";

const KNOWN_BRANDS = [
  "Medley",
  "Eurofarma",
  "EMS",
  "Aché",
  "Ache",
  "Abbott",
  "Cristália",
  "Cristalia",
  "Libbs",
  "Teuto",
  "Germed",
  "Neo Química",
  "Neo Quimica",
  "Sandoz",
  "Sanofi",
  "Novartis",
  "Pfizer",
  "Biolab",
  "Apsen",
  "Biosintética",
  "Biosintetica",
  "Mantecorp",
  "Ranbaxy",
];

const IGNORE_LINE_RE =
  /^(?:uso\s+(?:oral|interno|externo|cont[ií]nuo)|tomar\b|ingerir\b|administrar\b|aplicar\b|paciente\b|m[eé]dico\b|dr(?:\(a\))?\.?\b|dra\.?\b|crm\b|cpf\b|cnpj\b|endere[cç]o\b|rua\b|r\.\s|av\.?\s|avenida\b|alameda\b|rodovia\b|bairro\b|cep\b|telefone\b|cel\.?\b|e?-?mail\b|assinado\b|assinatura\b|emitido\b|autenticidade\b|dispensa[cç][aã]o\b|validador\b|c[oó]digo\b|data:|receitu[aá]rio\b|receita\s+digital\b|prescri[cç][aã]o\b|posologia\b|observa[cç][aõ]o|p[aá]gina\s+\d|d[uú]vidas\b|https?:\/\/)/i;

const INLINE_POSOLOGIA_RE =
  /(?:[-–—:;,.]\s*|\s+)(?:tomar|ingerir|administrar|aplicar|usar|dar)\s+\d+.*$/i;
const INLINE_FREQ_PACK_NOISE_RE =
  /\b\d+\s*(?:cp|cps|cpr|comp(?:r(?:imidos?)?)?|cap|caps|c[aá]ps(?:ulas?)?)\s+(?:ao\s+dia|por\s+dia|de\s+\d+\s*\/\s*\d+\s*h|[aà]\s+noite|pela\s+manh[aã]|em\s+jejum|ap[oó]s|antes)\b.*$/i;

const LIQUID_CONC_LINE_RE =
  /\b(\d+(?:[.,]\d+)?)\s*(mg|mcg|µg|\u03bcg|ug|ui|g)\s*\/\s*(?:(\d+(?:[.,]\d+)?)\s*)?ml\b/i;
const VOLUME_PACK_RE = /\b(\d+(?:[.,]\d+)?)\s*ml\b/i;
const LIQUID_FORM_NOISE_RE =
  /\b(?:solu[cç][aã]o\s+oral|suspens[aã]o\s+(?:oral|injet[aá]vel)|injet[aá]vel|gotas?|xarope|col[ií]rio|frascos?|ampolas?|seringas?(?:\s+preenchidas?)?|gotejador|oral|c\/|com)\b/gi;
const DOSAGE_RE = /\b(\d+(?:[.,]\d+)?)\s*(mg|mcg|µg|\u03bcg|ug|ml|ui|g)\b/i;
const FORM_RE = /\b(CR|ER|XR|SR|LP)\b/i;
const PACK_RE =
  /(?:(?:c\/\s*|cx\s*c\/\s*|com\s+)(\d+)(?:\s*(?:cp|cps|cpr|comp(?:r(?:imidos?)?)?|cap|caps|c[aá]ps(?:ulas?)?))?\b|\b(\d+)\s*(?:cp|cps|cpr|comp(?:r(?:imidos?)?)?|cap|caps|c[aá]ps(?:ulas?)?)\b)/i;
const BOX_QTY_RE = /\b(\d+)\s*(?:caixa|caixas|cx|cxs|frasco|frascos|ampola|ampolas|seringa|seringas|unidade|unidades)\b/i;

function normalizeText(value) {
  return String(value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

function detectBrand(line) {
  const normLine = normalizeText(line);
  for (const brand of KNOWN_BRANDS) {
    const normBrand = normalizeText(brand);
    if (new RegExp(`\\b${brandPattern(normBrand)}\\b`, "i").test(normLine)) {
      return brand;
    }
  }
  return "";
}

function cleanDrugName(line, dosageMatch, formMatch, packMatch, boxMatch, brand, liquidConc = null, volumeMl = null, hasComboDosage = false) {
  let cleaned = line
    .replace(/^\s*(?:\d+[.)\-\]]|[•●▪\-*])\s*/, "")
    .replace(/\.{2,}/g, " ")
    .replace(/[—–|]/g, " ");

  if (boxMatch) cleaned = cleaned.replace(boxMatch[0], " ");
  if (packMatch) cleaned = cleaned.replace(packMatch[0], " ").replace(/\b(?:c\/|com)\s*$/i, " ");
  if (liquidConc || hasComboDosage) {
    cleaned = cleaned.replace(new RegExp(LIQUID_CONC_LINE_RE.source, "gi"), " ");
  }
  if (hasComboDosage) {
    cleaned = cleaned
      .replace(/\b\d+(?:[.,]\d+)?\s*[+/]\s*\d+(?:[.,]\d+)?\s*(?:mg|mcg|µg|\u03bcg|ug|ui|g)(?:\s*\/\s*(?:\d+(?:[.,]\d+)?\s*)?ml)?\b/gi, " ")
      .replace(new RegExp(DOSAGE_RE.source, "gi"), " ");
  } else if (dosageMatch) {
    cleaned = cleaned.replace(dosageMatch[0], " ");
  }
  if (volumeMl != null) {
    cleaned = cleaned.replace(new RegExp(`\\b${numberPatternFragment(volumeMl)}\\s*ml\\b`, "gi"), " ");
  }
  if (formMatch) cleaned = cleaned.replace(new RegExp(`\\b${escapeRegex(formMatch[1])}\\b`, "i"), " ");
  if (brand) cleaned = cleaned.replace(new RegExp(`\\b${escapeRegex(brand)}\\b`, "i"), " ");

  cleaned = cleaned
    // OCR pode confundir o "1" de "1 caixa" com "|" ou "l".
    // A embalagem não faz parte do nome pesquisável do medicamento.
    .replace(/\b(?:[il]\s+)?(?:caixas?|cxs?)\b/gi, " ")
    .replace(/\((?:uso\s+cont[ií]nuo|gen[eé]rico|c1|lista\s+c1)?\)/gi, " ")
    .replace(/\bgen[eé]rico\b/gi, " ")
    .replace(/\bde\s+libera[cç][aã]o\s+(?:prolongada|controlada|retardada)\b/gi, " ");
  if (liquidConc || volumeMl != null || hasComboDosage) {
    cleaned = cleaned.replace(LIQUID_FORM_NOISE_RE, " ");
  }
  cleaned = cleaned
    .replace(/[(),\-:]+/g, " ")
    .replace(/\s*\+\s*$/g, " ")
    .replace(/^\s*\+\s*/g, " ")
    .replace(/\s*\+\s*(?=\s*\+)/g, " ")
    .replace(/\s*\+\s*/g, " + ")
    .replace(/\s+/g, " ")
    .trim();

  const words = cleaned.split(/\s+/).filter(Boolean);
  const maxWords = cleaned.includes("+") ? 6 : 4;
  if (words.length > maxWords) {
    cleaned = words.slice(0, maxWords).join(" ");
  }
  return cleaned;
}

function looksLikeMedicationLine(line) {
  if (!line || line.length < 5 || line.length > 220) return false;
  if (IGNORE_LINE_RE.test(line.trim())) return false;
  return LIQUID_CONC_LINE_RE.test(line) || DOSAGE_RE.test(line) || PACK_RE.test(line);
}

function parseLineToMedication(rawLine, index, warnings) {
  const fullLine = rawLine.replace(/\s+/g, " ").trim();
  const line = fullLine
    .replace(INLINE_POSOLOGIA_RE, " ")
    .replace(INLINE_FREQ_PACK_NOISE_RE, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!looksLikeMedicationLine(line)) return null;
  const issue = getMedicationInputIssue(line);
  if (issue) {
    warnings.push(`Item ${index + 1} não importado. ${issue}`);
    return null;
  }

  const comboInfo = extractNormalizedDosageInfo(line);
  const hasComboDosage = comboInfo.components.length > 1;
  const liquidConc = !hasComboDosage ? parseLiquidConcentration(line) : null;
  const dosageMatch = liquidConc || hasComboDosage ? null : line.match(DOSAGE_RE);
  const dosePackMatch = line.match(DOSE_PACK_RE);
  const formMatch = line.match(FORM_RE);
  const bottleVolumes = [...extractBottleVolumes(line)];
  const expectedVolumeMl =
    dosePackMatch ? null : (liquidConc || comboInfo.hasLiquid) && bottleVolumes.length > 0
      ? bottleVolumes[0]
      : !dosageMatch && !hasComboDosage && bottleVolumes.length > 0 && VOLUME_PACK_RE.test(line)
        ? bottleVolumes[0]
        : null;
  const rawPackMatch = liquidConc || comboInfo.hasLiquid || expectedVolumeMl != null ? null : line.match(PACK_RE);
  const rawPackCount = rawPackMatch ? Number(rawPackMatch[1] || rawPackMatch[2]) : null;
  const hasExplicitPackPrefix = Boolean(rawPackMatch?.[1]);
  const packMatch =
    dosePackMatch || (rawPackMatch && (hasExplicitPackPrefix ? rawPackCount >= 2 : rawPackCount >= 4)
      ? rawPackMatch
      : null);
  const boxMatch = fullLine.match(BOX_QTY_RE);
  const brand = detectBrand(line);

  const rawDrugName = cleanDrugName(
    line,
    dosageMatch,
    formMatch,
    packMatch,
    boxMatch,
    brand,
    liquidConc,
    expectedVolumeMl,
    hasComboDosage
  );
  if (!rawDrugName || rawDrugName.length < 3 || /^\d+$/.test(rawDrugName)) {
    return null;
  }

  const searchTerms = extractSearchTermsFromDrugName(rawDrugName);
  const queryText = searchTerms.primaryQuery;
  if (!queryText || queryText.length < 3) return null;

  let dosageUnit = "";
  let dosageValue = "";
  let dosageMg = "";
  let comboDosageLabel = "";
  if (hasComboDosage) {
    dosageValue = comboInfo.components.map((c) => c.value).join(" ");
    dosageUnit = comboInfo.hasLiquid ? "mg/ml" : comboInfo.components[0]?.unit || "mg";
    comboDosageLabel = comboInfo.components.map((c) => `${c.value}${c.unitLabel}`).join(" + ");
    dosageMg = comboDosageLabel;
  } else if (liquidConc) {
    dosageValue = liquidConc.value;
    dosageUnit = liquidConc.unitLabel;
    dosageMg = `${dosageValue}${dosageUnit}`;
  } else if (dosageMatch) {
    const rawUnit = dosageMatch[2].toLowerCase();
    dosageUnit = rawUnit === "µg" || rawUnit === "\u03bcg" || rawUnit === "ug" ? "mcg" : rawUnit;
    dosageValue = dosageMatch[1];
    dosageMg = dosageUnit === "mg" ? dosageValue : dosageValue ? `${dosageValue}${dosageUnit}` : "";
  }
  const form = formMatch ? formMatch[1].toUpperCase() : detectReleaseForm(line);
  const expectedCount = packMatch ? Number(packMatch[1] || packMatch[2]) : null;
  if (dosePackMatch && (!Number.isSafeInteger(expectedCount) || expectedCount <= 0)) {
    warnings.push(`Item ${index + 1} não importado. Informe uma quantidade inteira e positiva de doses.`);
    return null;
  }
  const packUnit = dosePackMatch ? "dose" : expectedVolumeMl != null ? "ml"
    : liquidConc || comboInfo.hasLiquid || /frasco|ampola|seringa/i.test(boxMatch?.[0] || "")
      ? "frasco" : expectedCount ? "cp" : "";
  const quantity = boxMatch ? Math.max(1, Number(boxMatch[1])) : 1;

  const displayName = rawDrugName
    .split(/\s+/)
    .map((w) => (w.length <= 2 ? w.toLowerCase() : w[0].toUpperCase() + w.slice(1).toLowerCase()))
    .join(" ");

  const labelParts = [displayName];
  if (form) labelParts.push(form);
  if (hasComboDosage) labelParts.push(comboDosageLabel);
  else if (liquidConc) labelParts.push(`${dosageValue}${dosageUnit}`);
  else if (dosageMatch) labelParts.push(`${dosageValue}${dosageUnit}`);
  if (brand) labelParts.push(brand);
  if (expectedVolumeMl != null) labelParts.push(`${String(expectedVolumeMl).replace(".", ",")}ml`);
  else if (expectedCount) labelParts.push(packUnit === "dose"
    ? `${expectedCount} ${expectedCount === 1 ? "dose" : "doses"}` : `${expectedCount}cps`);

  const baseSpec = {
    query: queryText,
    requiredTokens: searchTerms.requiredTokens,
    isCombination: Boolean(hasComboDosage || searchTerms.isCombinationName || isCombinationText(line)),
    dosageMg,
    dosageValue,
    dosageUnit,
    form,
    brand,
    expectedCount,
    expectedVolumeMl,
    packUnit,
    quantity,
  };
  const packageIssue = getMedicationPackageIssue(baseSpec);
  if (packageIssue) {
    warnings.push(`Item ${index + 1} não importado. ${packageIssue}`);
    return null;
  }
  const patterns = compilePatternsForMedication(baseSpec).map((re) => re.source);

  const keySlug = queryText.replace(/\s+/g, "_");
  const packSlug = packUnit === "dose" ? `${expectedCount}doses`
    : expectedVolumeMl != null ? `${expectedVolumeMl}ml` : expectedCount || "any";
  const browserFormTerm =
    form.toUpperCase() === "GOTAS" && (liquidConc || comboInfo.hasLiquid || expectedVolumeMl != null)
      ? ""
      : form.toLowerCase();
  return enrichMedicationSus({
    key: `rx_${keySlug}_${(dosageMg || "std").replace(/[^a-z0-9]+/gi, "_")}_${packSlug}_${index}`,
    label: labelParts.join(" ").replace(/\s+/g, " ").trim(),
    query: queryText,
    requiredTokens: searchTerms.requiredTokens,
    isCombination: baseSpec.isCombination,
    browserQuery: [queryText, browserFormTerm, dosageValue, stripAccents(brand.toLowerCase())]
      .filter(Boolean)
      .join(" "),
    dosageMg,
    dosageValue,
    dosageUnit,
    form,
    brand,
    expectedCount,
    expectedVolumeMl,
    packUnit,
    quantity,
    enabled: true,
    patterns,
  });
}

function parseJsonQrPayload(trimmed, warnings) {
  if (!trimmed.startsWith("{") && !trimmed.startsWith("[")) return null;
  try {
    const parsed = JSON.parse(trimmed);
    const items = Array.isArray(parsed)
      ? parsed
      : Array.isArray(parsed.medications)
        ? parsed.medications
        : Array.isArray(parsed.itens)
          ? parsed.itens
          : null;
    if (!items) return null;

    return items
      .map((item, index) => {
        if (typeof item === "string") return parseLineToMedication(item, index, warnings);
        if (!item || typeof item !== "object") return null;
        try {
          return createCustomMedication({
            label: item.label || item.name || item.nome,
            query: item.query || item.name || item.nome || item.principioAtivo || item.label,
            dosageMg: item.dosageMg || item.dosagem,
            form: item.form || item.forma,
            expectedCount: item.expectedCount || item.quantidadeComprimidos || item.embalagem,
            packUnit: item.packUnit,
            expectedVolumeMl: item.expectedVolumeMl || item.volumeMl || item.volume,
            brand: item.brand || item.laboratorio || item.marca,
            quantity: item.quantity || item.caixas || item.frascos || 1,
          });
        } catch (err) {
          warnings.push(`Item ${index + 1} não importado. ${err.message}`);
          return null;
        }
      })
      .filter(Boolean);
  } catch {
    return null;
  }
}

export function parsePrescriptionText(rawText, warnings = []) {
  const trimmed = String(rawText || "").trim();
  if (!trimmed) return [];

  const jsonMeds = parseJsonQrPayload(trimmed, warnings);
  if (jsonMeds) return jsonMeds;

  const sourceLines = trimmed
    .replace(/[\u200B-\u200D\uFEFF]/g, "")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const lines = [];
  for (const line of sourceLines) {
    const previous = lines.at(-1);
    const dosageContinuation = /^\d+(?:[.,]\d+)?\s*(?:mg|mcg|µg|μg|ug|ui|g)\b/i.test(line);
    const packageContinuation = /^(?:(?:c\/|com)\s*)?\d+\s*(?:cp|cps|cpr|comp(?:rimidos?)?|caps?|c[aá]psulas?|caixas?|cxs?|frascos?|ml|doses?)\.?\s*(?:[-–—.]\s*\d+\s*(?:caixas?|cxs?))?$/i.test(line);
    const previousName = previous?.replace(/^\d+[.)\-\]]\s*/, "");
    if (previous && !IGNORE_LINE_RE.test(previous) && !IGNORE_LINE_RE.test(line) &&
      ((dosageContinuation && !DOSAGE_RE.test(previous) && /^[\p{L}\s+()-]{3,80}$/u.test(previousName)) ||
        (packageContinuation && looksLikeMedicationLine(previous)))) {
      lines[lines.length - 1] += ` ${line}`;
    } else {
      lines.push(line);
    }
  }

  const seenKeys = new Set();
  const meds = [];
  lines.forEach((line, idx) => {
    const parsed = parseLineToMedication(line, idx, warnings);
    if (!parsed) return;
    const dedup = `${parsed.query}|${parsed.dosageMg}|${parsed.form}|${parsed.expectedCount}|${parsed.expectedVolumeMl}|${parsed.packUnit}|${parsed.brand}`;
    if (!seenKeys.has(dedup)) {
      seenKeys.add(dedup);
      meds.push(parsed);
    }
  });
  return meds;
}
