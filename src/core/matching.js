/** Regras de correspondência exata por medicamento, dosagem, embalagem e laboratório. */

const PACK_UNIT_PATTERN = "(?:cp|cps|cpr|comp(?:r(?:imidos?)?)?|cap|caps|c[aá]ps(?:ulas?)?|un(?:id(?:ades?)?)?)\\b";
const PACK_PREFIX_PATTERN = "(?:c\\/\\s*|cx\\s*c\\/\\s*|com\\s+|em\\s+)";
const PACK_NO_NOISE = "(?!\\s*%)(?!\\s*(?:reais|r\\$|min(?:utos?)?|dias?|pts?|pontos?|x|vezes|mg|mcg|ml|g)\\b)";

const EXPLICIT_PACK_RE = new RegExp(
  `(?:${PACK_PREFIX_PATTERN}(\\d+)${PACK_NO_NOISE}(?=\\b|${PACK_UNIT_PATTERN})|\\b(\\d+)\\s*${PACK_UNIT_PATTERN})`,
  "gi"
);

const DOSAGE_MG_RE = /\b(\d+(?:[.,]\d+)?)\s*mg\b/gi;

export function escapeRegex(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function normalizeCep(cep) {
  const digits = String(cep || "").replace(/\D/g, "");
  if (digits.length !== 8) {
    throw new Error(`CEP inválido: "${cep}". Informe 8 dígitos (ex.: 88010-000).`);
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

export function extractDosageValues(text) {
  const values = new Set();
  for (const match of String(text || "").matchAll(DOSAGE_MG_RE)) {
    const num = Number(match[1].replace(",", "."));
    if (!Number.isNaN(num)) {
      values.add(String(num));
    }
  }
  return values;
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

  const expectedDosages = extractDosageValues(spec.dosageMg ? `${spec.dosageMg}mg` : spec.label);
  const foundDosages = extractDosageValues(text);
  if (expectedDosages.size > 0 && foundDosages.size > 0) {
    const intersects = [...foundDosages].some((v) => expectedDosages.has(v));
    if (!intersects) return true;
  }
  return false;
}

export function compilePatternsForMedication(spec) {
  if (Array.isArray(spec.patterns) && spec.patterns.length > 0) {
    return spec.patterns.map((p) => (p instanceof RegExp ? p : new RegExp(p, "i")));
  }

  const compiled = [];
  const nameTokens = String(spec.query || spec.label || "")
    .trim()
    .split(/\s+/)
    .filter((tok) => tok.length >= 3 && !/^\d/.test(tok));

  if (nameTokens.length > 0) {
    compiled.push(new RegExp(`\\b${escapeRegex(nameTokens[0])}\\b`, "i"));
  }
  if (spec.form) {
    compiled.push(new RegExp(`\\b${escapeRegex(spec.form.trim())}\\b`, "i"));
  }
  if (spec.dosageMg) {
    const cleanMg = String(spec.dosageMg).replace(/mg$/i, "").trim().replace(/[.,]/g, "[,.]");
    compiled.push(new RegExp(`\\b${cleanMg}\\s*mg\\b`, "i"));
  }
  if (spec.brand) {
    compiled.push(new RegExp(`\\b${escapeRegex(spec.brand.trim())}\\b`, "i"));
  }
  if (spec.expectedCount != null && Number(spec.expectedCount) > 0) {
    compiled.push(new RegExp(buildCountPattern(Number(spec.expectedCount)), "i"));
  }
  return compiled;
}

export function matchesSpec(candidateText, spec) {
  const normalized = String(candidateText || "").toLowerCase();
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
