/** Regras de correspondência exata por medicamento, dosagem, embalagem e laboratório. */

const PACK_UNIT_PATTERN = "(?:cp|cps|cpr|comp(?:r(?:imidos?)?)?|cap|caps|c[aá]ps(?:ulas?)?|un(?:id(?:ades?)?)?)\\b";
const PACK_PREFIX_PATTERN = "(?:c\\/\\s*|cx\\s*c\\/\\s*|com\\s+|em\\s+)";
const PACK_NO_NOISE = "(?!\\s*%)(?!\\s*(?:reais|r\\$|min(?:utos?)?|dias?|pts?|pontos?|x|vezes|mg|mcg|ml|g)\\b)";

const EXPLICIT_PACK_RE = new RegExp(
  `(?:${PACK_PREFIX_PATTERN}(\\d+)${PACK_NO_NOISE}(?=\\b|${PACK_UNIT_PATTERN})|\\b(\\d+)\\s*${PACK_UNIT_PATTERN})`,
  "gi"
);

const DOSAGE_UNIT_RE = /\b(\d+(?:[.,]\d+)?)\s*(mg|mcg|µg|\u03bcg|ug|ui|ml|g)\b/gi;
const COMPOUND_FIRST_WORDS = new Set([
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

export function stripAccents(value) {
  return String(value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\u03bc/g, "µ");
}

function normalizeDosageUnit(rawUnit) {
  const unit = String(rawUnit || "mg").toLowerCase();
  return unit === "µg" || unit === "\u03bcg" || unit === "ug" ? "mcg" : unit;
}

function unitPatternFragment(unit) {
  return unit === "mcg" ? "(?:mcg|µg|ug)" : escapeRegex(unit);
}

function getSpecDosageParts(spec) {
  if (spec?.dosageValue) {
    return {
      value: String(spec.dosageValue).trim(),
      unit: normalizeDosageUnit(spec.dosageUnit || "mg"),
    };
  }
  const raw = String(spec?.dosageMg || "").trim();
  if (!raw) return null;
  const m = raw.match(/^(\d+(?:[.,]\d+)?)\s*(mg|mcg|µg|ug|ui|ml|g)?$/i);
  if (m) {
    return {
      value: m[1],
      unit: normalizeDosageUnit(m[2] || spec?.dosageUnit || "mg"),
    };
  }
  return {
    value: raw.replace(/mg$/i, "").trim(),
    unit: normalizeDosageUnit(spec?.dosageUnit || "mg"),
  };
}

export function escapeRegex(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function normalizeCep(cep) {
  const digits = String(cep || "").replace(/\D/g, "");
  if (digits.length !== 8 || Number(digits) < 1000000) {
    throw new Error(`CEP inválido: "${cep}". Informe um CEP válido de 8 dígitos (ex.: 80540-180).`);
  }
  return digits;
}

export function formatCep(cep) {
  const digits = String(cep || "").replace(/\D/g, "");
  if (digits.length === 8) {
    return `${digits.slice(0, 5)}-${digits.slice(5)}`;
  }
  return String(cep || "");
}

export function buildCountPattern(count) {
  const n = String(count);
  return `(?:${PACK_PREFIX_PATTERN}${n}${PACK_NO_NOISE}(?=\\b|${PACK_UNIT_PATTERN})|\\b${n}\\s*${PACK_UNIT_PATTERN})`;
}

function canonicalDosageKey(token) {
  const m = String(token || "").match(/^(\d+(?:\.\d+)?)(mg|mcg|ui|ml|g)$/);
  if (!m) return String(token || "");
  const num = Number(m[1]);
  const unit = m[2];
  if (unit === "g" && num >= 0.5 && num <= 2) {
    return `${Math.round(num * 1000)}mg`;
  }
  return `${num}${unit}`;
}

export function extractDosageValues(text) {
  const values = new Set();
  for (const match of String(text || "").matchAll(DOSAGE_UNIT_RE)) {
    const num = Number(match[1].replace(",", "."));
    if (!Number.isNaN(num)) {
      values.add(canonicalDosageKey(`${num}${normalizeDosageUnit(match[2])}`));
    }
  }
  return values;
}

const PROMO_PLUS_RE =
  /\b(?:leve|compre|ganhe|economize)\s*\+\s*(?:pague|leve|barato|menos|desconto)?\b/gi;

function isCombinationProductText(text) {
  const cleaned = String(text || "").replace(PROMO_PLUS_RE, " ");
  if (/\s\+\s|\+(?=\s*[a-z])/i.test(cleaned)) return true;
  if (/\b\d+(?:[.,]\d+)?\s*(?:mg|mcg|µg|ug)?\s*[+/]\s*\d+(?:[.,]\d+)?\s*(?:mg|mcg|µg|ug)\b/i.test(cleaned)) {
    return true;
  }
  return false;
}

export function hasConflictingPackOrDosage(productName, spec) {
  const text = String(productName || "");
  if (spec.expectedCount != null) {
    const counts = new Set();
    for (const match of text.matchAll(EXPLICIT_PACK_RE)) {
      const raw = match[1] || match[2];
      if (raw) counts.add(Number(raw));
    }
    if (counts.size > 0 && !counts.has(Number(spec.expectedCount))) {
      return true;
    }
  }

  const dosageParts = getSpecDosageParts(spec);
  const expectedText = dosageParts ? `${dosageParts.value}${dosageParts.unit}` : spec.label;
  const expectedDosages = extractDosageValues(expectedText);
  const foundDosages = extractDosageValues(text);

  const specAllowsCombo = /\+|\/|\bassociad/i.test(`${spec.label || ""} ${spec.query || ""}`);
  if (!specAllowsCombo) {
    if (isCombinationProductText(text)) return true;
    const solidFound = [...foundDosages].filter((d) => !d.endsWith("ml"));
    if (expectedDosages.size === 1 && solidFound.length > 1) {
      return true;
    }
  }

  if (expectedDosages.size > 0 && foundDosages.size > 0) {
    const intersects = [...foundDosages].some((v) => expectedDosages.has(v));
    if (!intersects) return true;
  }
  return false;
}

export function compilePatternsForMedication(spec) {
  if (Array.isArray(spec.patterns) && spec.patterns.length > 0) {
    return spec.patterns.map((p) => (p instanceof RegExp ? p : new RegExp(stripAccents(p), "i")));
  }

  const compiled = [];
  const rawTokens = stripAccents(String(spec.query || spec.label || ""))
    .toLowerCase()
    .trim()
    .split(/\s+/)
    .filter((tok) => !/^\d/.test(tok));
  const nameTokens = rawTokens.filter((tok, idx) =>
    idx === 1 && COMPOUND_FIRST_WORDS.has(rawTokens[0]) ? tok.length >= 1 : tok.length >= 3
  );

  if (nameTokens.length > 0) {
    compiled.push(new RegExp(`\\b${escapeRegex(nameTokens[0])}\\b`, "i"));
    if (COMPOUND_FIRST_WORDS.has(nameTokens[0]) && nameTokens[1]) {
      compiled.push(new RegExp(`\\b${escapeRegex(nameTokens[1])}\\b`, "i"));
    }
  }
  if (spec.form) {
    compiled.push(new RegExp(`\\b${escapeRegex(stripAccents(spec.form.trim()))}\\b`, "i"));
  }
  const dosageParts = getSpecDosageParts(spec);
  if (dosageParts?.value) {
    const cleanNum = dosageParts.value.replace(/[.,]/g, "[,.]");
    const numVal = Number(dosageParts.value.replace(",", "."));
    if (dosageParts.unit === "mg" && numVal === 1000) {
      compiled.push(/\b(?:1000\s*mg|1(?:[.,]0+)?\s*g)\b/i);
    } else {
      compiled.push(new RegExp(`\\b${cleanNum}\\s*${unitPatternFragment(dosageParts.unit)}\\b`, "i"));
    }
  }
  if (spec.brand) {
    const cleanBrand = stripAccents(spec.brand.trim()).replace(/\s+/g, "\\s+");
    compiled.push(new RegExp(`\\b${cleanBrand}\\b`, "i"));
  }
  if (spec.expectedCount != null && Number(spec.expectedCount) > 0) {
    compiled.push(new RegExp(buildCountPattern(Number(spec.expectedCount)), "i"));
  }
  return compiled;
}

export function matchesSpec(candidateText, spec) {
  const normalized = stripAccents(String(candidateText || "")).toLowerCase();
  if (!normalized || hasConflictingPackOrDosage(normalized, spec)) {
    return false;
  }
  const patterns = compilePatternsForMedication(spec);
  return patterns.every((re) => re.test(normalized));
}

export function matchesBrowserProduct(product, spec) {
  if (!product) return false;
  if (hasConflictingPackOrDosage(product.name, spec)) {
    return false;
  }
  if (matchesSpec(product.name, spec)) {
    return true;
  }
  return Boolean(product.context) && matchesSpec(product.context, spec);
}
