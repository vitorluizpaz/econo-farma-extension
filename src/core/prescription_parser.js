/** Parser de receitas digitais (texto de PDF ou QR Code) para medicamentos pesquisáveis. */

import { createCustomMedication, enrichMedicationSus } from "./catalog.js";
import { buildCountPattern, escapeRegex, stripAccents } from "./matching.js";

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

const DOSAGE_RE = /\b(\d+(?:[.,]\d+)?)\s*(mg|mcg|µg|\u03bcg|ug|ml|ui|g)\b/i;
const FORM_RE = /\b(CR|ER|XR|SR|LP)\b/i;
const PACK_RE = /(?:c\/\s*|cx\s*c\/\s*|com\s+)(\d+)\b|\b(\d+)\s*(?:cp|cps|cpr|comp(?:r(?:imidos?)?)?|cap|caps|c[aá]ps(?:ulas?)?)\b/i;
const BOX_QTY_RE = /\b(\d+)\s*(?:caixa|caixas|cx|cxs|frasco|frascos|unidade|unidades)\b/i;
const SALT_PREFIX_RE =
  /^(?:cloridrato|oxalato|hemifumarato|hemitartarato|bromidrato|mesilato|fosfato|dipropionato|furoato|mononitrato|dinitrato|maleato|tartarato|besilato|succinato|fumarato|valproato|carbonato)\s+de\s+/i;
const COMPOUND_PREFIX_WORDS = new Set([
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
    if (new RegExp(`\\b${normBrand.replace(/\s+/g, "\\s+")}\\b`, "i").test(normLine)) {
      return brand;
    }
  }
  return "";
}

function cleanDrugName(line, dosageMatch, formMatch, packMatch, boxMatch, brand) {
  let cleaned = line
    .replace(/^\s*(?:\d+[.)\-\]]|[•●▪\-*])\s*/, "")
    .replace(/\.{2,}/g, " ")
    .replace(/[—–|]/g, " ");

  if (boxMatch) cleaned = cleaned.replace(boxMatch[0], " ");
  if (packMatch) cleaned = cleaned.replace(packMatch[0], " ");
  if (dosageMatch) cleaned = cleaned.replace(dosageMatch[0], " ");
  if (formMatch) cleaned = cleaned.replace(new RegExp(`\\b${formMatch[1]}\\b`, "i"), " ");
  if (brand) cleaned = cleaned.replace(new RegExp(`\\b${brand}\\b`, "i"), " ");

  cleaned = cleaned
    .replace(/\((?:uso\s+cont[ií]nuo|gen[eé]rico|c1|lista\s+c1)?\)/gi, " ")
    .replace(/\bgen[eé]rico\b/gi, " ")
    .replace(/\bde\s+libera[cç][aã]o\s+(?:prolongada|controlada|retardada)\b/gi, " ")
    .replace(/[(),\-:/]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  const words = cleaned.split(/\s+/).filter(Boolean);
  if (words.length > 4) {
    cleaned = words.slice(0, 3).join(" ");
  }
  return cleaned;
}

function looksLikeMedicationLine(line) {
  if (!line || line.length < 5 || line.length > 220) return false;
  if (IGNORE_LINE_RE.test(line.trim())) return false;
  return DOSAGE_RE.test(line) || PACK_RE.test(line);
}

function parseLineToMedication(rawLine, index) {
  const fullLine = rawLine.replace(/\s+/g, " ").trim();
  const line = fullLine
    .replace(INLINE_POSOLOGIA_RE, " ")
    .replace(INLINE_FREQ_PACK_NOISE_RE, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!looksLikeMedicationLine(line)) return null;

  const dosageMatch = line.match(DOSAGE_RE);
  const formMatch = line.match(FORM_RE);
  const rawPackMatch = line.match(PACK_RE);
  const rawPackCount = rawPackMatch ? Number(rawPackMatch[1] || rawPackMatch[2]) : null;
  const hasExplicitPackPrefix = Boolean(rawPackMatch?.[1]);
  const packMatch =
    rawPackMatch && (hasExplicitPackPrefix ? rawPackCount >= 2 : rawPackCount >= 4)
      ? rawPackMatch
      : null;
  const boxMatch = fullLine.match(BOX_QTY_RE);
  const brand = detectBrand(line);

  const rawDrugName = cleanDrugName(line, dosageMatch, formMatch, packMatch, boxMatch, brand);
  if (!rawDrugName || rawDrugName.length < 3 || /^\d+$/.test(rawDrugName)) {
    return null;
  }

  const withoutSalt = stripAccents(rawDrugName).replace(SALT_PREFIX_RE, "").trim();
  const cleanTokens = (withoutSalt || stripAccents(rawDrugName))
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);
  const firstTok = cleanTokens[0] || "";
  if (firstTok.length < 3) return null;
  const secondTok =
    COMPOUND_PREFIX_WORDS.has(firstTok) && cleanTokens[1] && !/^\d/.test(cleanTokens[1])
      ? cleanTokens[1]
      : "";
  const queryText = secondTok ? `${firstTok} ${secondTok}` : firstTok;

  const rawUnit = dosageMatch ? dosageMatch[2].toLowerCase() : "";
  const dosageUnit = rawUnit === "µg" || rawUnit === "\u03bcg" || rawUnit === "ug" ? "mcg" : rawUnit;
  const dosageValue = dosageMatch ? dosageMatch[1] : "";
  const dosageMg = dosageUnit === "mg" ? dosageValue : dosageValue ? `${dosageValue}${dosageUnit}` : "";
  const form = formMatch ? formMatch[1].toUpperCase() : "";
  const expectedCount = packMatch ? Number(packMatch[1] || packMatch[2]) : null;
  const quantity = boxMatch ? Math.max(1, Number(boxMatch[1])) : 1;

  const displayName = rawDrugName
    .split(/\s+/)
    .map((w) => (w.length <= 2 ? w.toLowerCase() : w[0].toUpperCase() + w.slice(1).toLowerCase()))
    .join(" ");

  const labelParts = [displayName];
  if (form) labelParts.push(form);
  if (dosageMatch) labelParts.push(`${dosageValue}${dosageUnit}`);
  if (brand) labelParts.push(brand);
  if (expectedCount) labelParts.push(`${expectedCount}cps`);

  const patterns = [`\\b${escapeRegex(firstTok)}\\b`];
  if (secondTok) patterns.push(`\\b${escapeRegex(secondTok)}\\b`);
  if (form) patterns.push(`\\b${escapeRegex(stripAccents(form.toLowerCase()))}\\b`);
  if (dosageValue && dosageUnit) {
    if (dosageUnit === "mg" && Number(dosageValue.replace(",", ".")) === 1000) {
      patterns.push("\\b(?:1000\\s*mg|1(?:[.,]0+)?\\s*g)\\b");
    } else {
      const unitRe = dosageUnit === "mcg" ? "(?:mcg|µg|ug)" : dosageUnit;
      patterns.push(`\\b${dosageValue.replace(/[.,]/g, "[,.]")}\\s*${unitRe}\\b`);
    }
  }
  if (brand) {
    const normBrand = stripAccents(brand.toLowerCase()).replace(/\s+/g, "\\s+");
    patterns.push(`\\b${normBrand}\\b`);
  }
  if (expectedCount) patterns.push(buildCountPattern(expectedCount));

  const keySlug = queryText.replace(/\s+/g, "_");
  return enrichMedicationSus({
    key: `rx_${keySlug}_${dosageMg || "std"}_${expectedCount || "any"}_${index}`,
    label: labelParts.join(" ").replace(/\s+/g, " ").trim(),
    query: queryText,
    browserQuery: [queryText, form.toLowerCase(), dosageValue, stripAccents(brand.toLowerCase())]
      .filter(Boolean)
      .join(" "),
    dosageMg,
    dosageValue,
    dosageUnit,
    form,
    brand,
    expectedCount,
    quantity,
    enabled: true,
    patterns,
  });
}

function parseJsonQrPayload(trimmed) {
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
      .map((item) => {
        if (typeof item === "string") return parseLineToMedication(item, 0);
        if (!item || typeof item !== "object") return null;
        return createCustomMedication({
          label: item.label || item.name || item.nome,
          query: item.query || item.name || item.nome || item.principioAtivo,
          dosageMg: item.dosageMg || item.dosagem,
          form: item.form || item.forma,
          expectedCount: item.expectedCount || item.quantidadeComprimidos,
          brand: item.brand || item.laboratorio || item.marca,
          quantity: item.quantity || item.caixas || 1,
        });
      })
      .filter(Boolean);
  } catch {
    return null;
  }
}

export function parsePrescriptionText(rawText) {
  const trimmed = String(rawText || "").trim();
  if (!trimmed) return [];

  const jsonMeds = parseJsonQrPayload(trimmed);
  if (jsonMeds && jsonMeds.length > 0) return jsonMeds;

  const lines = trimmed
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const seenKeys = new Set();
  const meds = [];
  lines.forEach((line, idx) => {
    const parsed = parseLineToMedication(line, idx);
    if (!parsed) return;
    const dedup = `${parsed.query}|${parsed.dosageMg}|${parsed.form}|${parsed.expectedCount}|${parsed.brand}`;
    if (!seenKeys.has(dedup)) {
      seenKeys.add(dedup);
      meds.push(parsed);
    }
  });
  return meds;
}
