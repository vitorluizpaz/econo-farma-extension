/** Regras de correspondência exata por medicamento, dosagem, embalagem e laboratório. */

const PACK_UNIT_PATTERN = "(?:cp|cps|cpr|comp(?:r(?:imidos?)?)?|cap|caps|c[aá]ps(?:ulas?)?|un(?:id(?:ades?)?)?)\\b";
const PACK_PREFIX_PATTERN = "(?:c\\/\\s*|cx\\s*c\\/\\s*|com\\s+|em\\s+)";
const PACK_NO_NOISE = "(?!\\s*%)(?!\\s*(?:reais|r\\$|min(?:utos?)?|horas?|h|dias?|parcelas?|pts?|pontos?|x|vezes|mg|mcg|ml|g|doses?|frascos?|fr|ampolas?|amp|seringas?|ser|flaconetes?|tubos?|bisnagas?|sprays?|colirios?|gotejadores?)\\b)";

// A metered package count is separate from strength and from a /1 dose denominator.
export const DOSE_PACK_RE = /(?<![\d.,])(?<!(?:mg|mcg|µg|ug|ui|g)\s*\/\s*)\b(\d+)\s*doses?\b/i;

export function extractDoseCounts(text) {
  return new Set([...stripAccents(text).matchAll(new RegExp(DOSE_PACK_RE, "gi"))].map((m) => Number(m[1])));
}

export function buildDoseCountPattern(count) {
  return DOSE_PACK_RE.source.replace("(\\d+)", escapeRegex(String(count)));
}

const EXPLICIT_PACK_RE = new RegExp(
  `(?:${PACK_PREFIX_PATTERN}(\\d+)${PACK_NO_NOISE}(?=\\b|${PACK_UNIT_PATTERN})|\\b(\\d+)\\s*${PACK_UNIT_PATTERN})`,
  "gi"
);

const DOSAGE_UNIT_RE = /\b(\d+(?:[.,]\d+)?)\s*(mg|mcg|µg|\u03bcg|ug|ui|ml|g)\b/gi;
const LIQUID_CONC_RE =
  /\b(\d+(?:[.,]\d+)?)\s*(mg|mcg|µg|\u03bcg|ug|ui|g)\s*\/\s*(?:(\d+(?:[.,]\d+)?)\s*)?ml\b/gi;
const COMPACT_COMBO_DOSAGE_RE =
  /\b(\d+(?:[.,]\d+)?)\s*([+/])\s*(\d+(?:[.,]\d+)?)\s*(mg|mcg|µg|\u03bcg|ug|ui|g)(?:\s*\/\s*(?:(\d+(?:[.,]\d+)?)\s*)?ml)?\b/gi;
const NON_LIQUID_RATIO_RE =
  /\b\d+(?:[.,]\d+)?\s*(?:mg|mcg|µg|\u03bcg|ug|g|ui)\s*\/\s*(?:\d+(?:[.,]\d+)?\s*)?(?:g|doses?)\b/i;
const BOTTLE_VOLUME_RE = /\b(\d+(?:[.,]\d+)?)\s*ml\b/gi;
const SALT_PREFIX_RE =
  /^(?:cloridrato|oxalato|hemifumarato|hemitartarato|bromidrato|mesilato|fosfato(?:\s+dissodico|\s+sodico)?|dipropionato|propionato|acetato|valerato|furoato|mononitrato|dinitrato|maleato|tartarato|besilato|succinato|fumarato|valproato|carbonato|citrato)\s+de\s+/i;
const KNOWN_LIQUID_COMBO_BRANDS_RE = /\b(?:diprospan|duo[\s-]?decadron|betatrinta|beta[\s-]?long)\b/i;
const KNOWN_COMBO_BRANDS_RE =
  /\b(?:diprospan|duo[\s-]?decadron|betatrinta|beta[\s-]?long|tandrilax|torsilax|mioflex|neosaldina|buscopan\s+composto|benegrip|cimegripe|resfenol|clavulin|novamox|sigma[\s-]?clav|sinergen|exforge|diovan\s+(?:hct|amlodipina)|atacand\s+hct|aradois\s+h|hyzaar|janumet|galvus\s+met|trayenta\s+duo|alenia|symbicort|relvar|seretide|diprogenta|diprosalic|novacort|trok|cefalium|ormigrein|dolamin\s+flex|citoneurin)\b/i;
const COMBO_QUALIFIER_WORDS = new Set(["composto", "composta", "plus", "duo", "hct", "met", "clavulanato", "hidroclorotiazida"]);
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

function formatCanonicalNumber(num) {
  return Number(num.toFixed(4)).toString();
}

export function parseLiquidConcentration(rawText) {
  const normalized = stripAccents(String(rawText || ""));
  LIQUID_CONC_RE.lastIndex = 0;
  const m = LIQUID_CONC_RE.exec(normalized);
  if (!m) return null;
  const num = Number(m[1].replace(",", "."));
  const denom = m[3] ? Number(m[3].replace(",", ".")) : 1;
  if (!Number.isFinite(num) || num <= 0 || !Number.isFinite(denom) || denom <= 0) {
    return null;
  }
  const unit = normalizeDosageUnit(m[2]);
  const perMl = num / denom;
  const denomRaw = m[3] ? String(m[3]).trim() : "";
  const unitLabel = denomRaw && denom !== 1 ? `${unit}/${denomRaw}ml` : `${unit}/ml`;
  return {
    isLiquid: true,
    matchedText: m[0],
    value: m[1],
    num,
    unit,
    denom,
    denomRaw: denom !== 1 ? denomRaw : "",
    perMl,
    unitLabel,
    canonicalKey: `${formatCanonicalNumber(perMl)}${unit}/ml`,
  };
}

export function extractLiquidConcentrations(text) {
  const values = new Set();
  const normalized = stripAccents(String(text || ""));
  for (const match of normalized.matchAll(LIQUID_CONC_RE)) {
    const num = Number(match[1].replace(",", "."));
    const denom = match[3] ? Number(match[3].replace(",", ".")) : 1;
    if (Number.isFinite(num) && num > 0 && Number.isFinite(denom) && denom > 0) {
      const unit = normalizeDosageUnit(match[2]);
      values.add(`${formatCanonicalNumber(num / denom)}${unit}/ml`);
    }
  }
  return values;
}

export function extractBottleVolumes(text) {
  const volumes = new Set();
  const stripped = stripAccents(String(text || "")).replace(LIQUID_CONC_RE, " ");
  for (const match of stripped.matchAll(BOTTLE_VOLUME_RE)) {
    const num = Number(match[1].replace(",", "."));
    if (Number.isFinite(num) && num > 0) {
      volumes.add(Number(num.toFixed(2)));
    }
  }
  return volumes;
}

export function buildLiquidConcentrationPattern(conc) {
  const unitFrag = unitPatternFragment(conc.unit);
  const numFrag = numberPatternFragment(conc.value);
  if (conc.denom && conc.denom !== 1) {
    const denomFrag = numberPatternFragment(conc.denomRaw || conc.denom);
    const perMlNum = numberPatternFragment(formatCanonicalNumber(conc.perMl));
    return `\\b(?:${numFrag}\\s*${unitFrag}\\s*\\/\\s*${denomFrag}\\s*ml|${perMlNum}\\s*${unitFrag}\\s*\\/\\s*(?:1\\s*)?ml)\\b`;
  }
  const liquidContextFrag =
    "(?:\\bgotas?\\b|\\bgts\\b|\\bsol(?:ucao|\\.)?\\s*oral\\b|\\bsusp(?:ensao|\\.)?\\s*oral\\b|\\bxarope\\b|\\bcolirio\\b|\\bfrascos?\\b|\\bflaconetes?\\b|\\bgotejadores?\\b|\\b\\d+(?:[.,]\\d+)?\\s*ml\\b)";
  return `(?:\\b${numFrag}\\s*${unitFrag}\\s*(?:\\/\\s*(?:1\\s*)?ml|\\s+ml\\b)|(?=.*${liquidContextFrag})\\b${numFrag}\\s*${unitFrag}\\b)`;
}

export function buildVolumePattern(volumeMl) {
  const cleanNum = numberPatternFragment(formatCanonicalNumber(Number(volumeMl)));
  return `(?<!(?:mg|mcg|ug|µg|ui|g)\\s*\\/\\s*)\\b${cleanNum}\\s*ml\\b`;
}

function getSpecDosageParts(spec) {
  const fromFields = spec?.dosageValue
    ? parseLiquidConcentration(`${spec.dosageValue}${spec.dosageUnit || ""}`)
    : null;
  if (fromFields) return fromFields;
  const fromDosageMg = parseLiquidConcentration(spec?.dosageMg || "");
  if (fromDosageMg) return fromDosageMg;

  if (spec?.dosageValue) {
    return {
      isLiquid: false,
      value: String(spec.dosageValue).trim(),
      unit: normalizeDosageUnit(spec.dosageUnit || "mg"),
    };
  }
  const raw = String(spec?.dosageMg || "").trim();
  if (!raw) return null;
  const m = raw.match(/^(\d+(?:[.,]\d+)?)\s*(mg|mcg|µg|ug|ui|ml|g)?$/i);
  if (m) {
    return {
      isLiquid: false,
      value: m[1],
      unit: normalizeDosageUnit(m[2] || spec?.dosageUnit || "mg"),
    };
  }
  return {
    isLiquid: false,
    value: raw.replace(/mg$/i, "").trim(),
    unit: normalizeDosageUnit(spec?.dosageUnit || "mg"),
  };
}

export function escapeRegex(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Builds a regex source that matches a number with "." or "," as decimal mark.
 * Saved medications can hold any text in their dosage fields, so the value is escaped.
 */
export function numberPatternFragment(value) {
  return escapeRegex(String(value).trim()).replace(/\\\.|,/g, "[,.]");
}

/**
 * Builds a regex source that matches a brand as literal text, with flexible spaces.
 * Brands can come from imported prescriptions, so each token is escaped.
 */
export function brandPattern(brand) {
  return stripAccents(String(brand || "").trim())
    .split(/\s+/)
    .filter(Boolean)
    .map(escapeRegex)
    .join("\\s+");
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

function canonicalBaseKey(num, rawUnit) {
  const unit = normalizeDosageUnit(rawUnit);
  if (unit === "g" && num >= 0.5 && num <= 2) {
    return `${Math.round(num * 1000)}mg`;
  }
  return `${formatCanonicalNumber(num)}${unit}`;
}

function canonicalDosageKey(token) {
  const m = String(token || "").match(/^(\d+(?:\.\d+)?)(mg|mcg|ui|ml|g)$/);
  if (!m) return String(token || "");
  return canonicalBaseKey(Number(m[1]), m[2]);
}

export function extractNormalizedDosageInfo(rawText) {
  const normalized = stripAccents(String(rawText || ""));
  const components = [];
  const seenCanonicalKeys = new Set();
  const liquidKeys = new Set();
  const solidKeys = new Set();
  const baseKeys = new Set();

  const pushComponent = (comp) => {
    if (seenCanonicalKeys.has(comp.canonicalKey)) return;
    seenCanonicalKeys.add(comp.canonicalKey);
    components.push(comp);
  };

  let remainder = normalized.replace(
    COMPACT_COMBO_DOSAGE_RE,
    (_, rawNum1, _sep, rawNum2, rawUnit, rawDenom) => {
      const num1 = Number(rawNum1.replace(",", "."));
      const num2 = Number(rawNum2.replace(",", "."));
      const unit = normalizeDosageUnit(rawUnit);
      const hasLiquidDenom = /\s*\/\s*(?:\d+(?:[.,]\d+)?\s*)?ml$/i.test(_);
      const denom = hasLiquidDenom ? (rawDenom ? Number(rawDenom.replace(",", ".")) : 1) : null;
      const denomRaw = hasLiquidDenom && rawDenom && denom !== 1 ? String(rawDenom).trim() : "";

      for (const [valStr, numVal] of [[rawNum1, num1], [rawNum2, num2]]) {
        if (!Number.isFinite(numVal) || numVal <= 0) continue;
        if (hasLiquidDenom && Number.isFinite(denom) && denom > 0) {
          const perMl = numVal / denom;
          const unitLabel = denomRaw ? `${unit}/${denomRaw}ml` : `${unit}/ml`;
          const canonicalKey = `${formatCanonicalNumber(perMl)}${unit}/ml`;
          const baseKey = canonicalBaseKey(perMl, unit);
          liquidKeys.add(canonicalKey);
          baseKeys.add(baseKey);
          pushComponent({
            isLiquid: true,
            value: valStr,
            num: numVal,
            unit,
            denom,
            denomRaw,
            perMl,
            unitLabel,
            canonicalKey,
            baseKey,
          });
        } else {
          const baseKey = canonicalBaseKey(numVal, unit);
          solidKeys.add(baseKey);
          baseKeys.add(baseKey);
          pushComponent({
            isLiquid: false,
            value: valStr,
            num: numVal,
            unit,
            denom: null,
            denomRaw: "",
            perMl: numVal,
            unitLabel: unit,
            canonicalKey: baseKey,
            baseKey,
          });
        }
      }
      return " ";
    }
  );

  remainder = remainder.replace(LIQUID_CONC_RE, (_, rawNum, rawUnit, rawDenom) => {
    const num = Number(rawNum.replace(",", "."));
    const denom = rawDenom ? Number(rawDenom.replace(",", ".")) : 1;
    if (Number.isFinite(num) && num > 0 && Number.isFinite(denom) && denom > 0) {
      const unit = normalizeDosageUnit(rawUnit);
      const perMl = num / denom;
      const denomRaw = rawDenom && denom !== 1 ? String(rawDenom).trim() : "";
      const unitLabel = denomRaw ? `${unit}/${denomRaw}ml` : `${unit}/ml`;
      const canonicalKey = `${formatCanonicalNumber(perMl)}${unit}/ml`;
      const baseKey = canonicalBaseKey(perMl, unit);
      liquidKeys.add(canonicalKey);
      baseKeys.add(baseKey);
      pushComponent({
        isLiquid: true,
        value: rawNum,
        num,
        unit,
        denom,
        denomRaw,
        perMl,
        unitLabel,
        canonicalKey,
        baseKey,
      });
    }
    return " ";
  });

  remainder.replace(DOSAGE_UNIT_RE, (_, rawNum, rawUnit) => {
    const num = Number(rawNum.replace(",", "."));
    const unit = normalizeDosageUnit(rawUnit);
    if (Number.isFinite(num) && num > 0 && unit !== "ml") {
      const baseKey = canonicalBaseKey(num, unit);
      solidKeys.add(baseKey);
      baseKeys.add(baseKey);
      pushComponent({
        isLiquid: false,
        value: rawNum,
        num,
        unit,
        denom: null,
        denomRaw: "",
        perMl: num,
        unitLabel: unit,
        canonicalKey: baseKey,
        baseKey,
      });
    }
    return " ";
  });

  return {
    components,
    liquidKeys,
    solidKeys,
    baseKeys,
    hasLiquid: liquidKeys.size > 0,
    isCombination:
      baseKeys.size > 1 ||
      liquidKeys.size > 1 ||
      (liquidKeys.size > 0 && solidKeys.size > 0) ||
      isCombinationProductText(normalized),
  };
}

export function extractDosageValues(text) {
  const values = new Set();
  for (const match of String(text || "").matchAll(DOSAGE_UNIT_RE)) {
    const num = Number(match[1].replace(",", "."));
    if (!Number.isNaN(num)) {
      values.add(canonicalDosageKey(`${num}${normalizeDosageUnit(match[2])}`));
    }
  }
  const info = extractNormalizedDosageInfo(text);
  for (const key of info.solidKeys) values.add(key);
  for (const c of info.components) {
    if (c.isLiquid && c.denom === 1) {
      values.add(c.baseKey);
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

export function isCombinationText(text) {
  const normalized = stripAccents(String(text || ""));
  if (!normalized) return false;
  if (isCombinationProductText(normalized)) return true;
  if (/\b(?:compost[oa]|associad[oa]|combinad[oa])\b/i.test(normalized)) return true;
  if (KNOWN_COMBO_BRANDS_RE.test(normalized)) return true;
  const info = extractNormalizedDosageInfo(normalized);
  return info.baseKeys.size > 1 || info.liquidKeys.size > 1 || (info.liquidKeys.size > 0 && info.solidKeys.size > 0);
}

export function isCombinationSpec(spec) {
  if (!spec) return false;
  if (spec.isCombination) return true;
  return isCombinationText([spec.label, spec.query, spec.dosageMg].filter(Boolean).join(" "));
}

export function extractSearchTermsFromDrugName(rawText) {
  const cleaned = stripAccents(String(rawText || ""))
    .replace(/\b\d+(?:[.,]\d+)?\s*(?:mg|mcg|µg|\u03bcg|ug|ui|g)\s*\/\s*(?:\d+(?:[.,]\d+)?\s*)?ml\b/gi, " ")
    .replace(COMPACT_COMBO_DOSAGE_RE, " ")
    .replace(DOSAGE_UNIT_RE, " ")
    .replace(new RegExp(DOSE_PACK_RE, "gi"), " ")
    .trim();

  const stopWords = new Set(["de", "da", "do", "dos", "das", "com", "sem", "para", "oral", "uso", "em"]);
  const parts = cleaned.split(/\s*\+\s*/).filter(Boolean);
  const tokens = [];

  if (parts.length > 1) {
    for (const part of parts) {
      const desalted = part.replace(SALT_PREFIX_RE, "").trim().toLowerCase();
      const partTokens = (desalted || part.toLowerCase())
        .replace(/[^a-z0-9\s]+/g, " ")
        .split(/\s+/)
        .filter((t) => t.length >= 3 && !/^\d+$/.test(t) && !stopWords.has(t));
      if (partTokens.length === 0) continue;
      if (!tokens.includes(partTokens[0])) tokens.push(partTokens[0]);
      if (COMPOUND_FIRST_WORDS.has(partTokens[0]) && partTokens[1] && !tokens.includes(partTokens[1])) {
        tokens.push(partTokens[1]);
      }
    }
  } else {
    const desalted = cleaned.replace(SALT_PREFIX_RE, "").trim().toLowerCase();
    const qTokens = (desalted || cleaned.toLowerCase())
      .replace(/[^a-z0-9\s]+/g, " ")
      .split(/\s+/)
      .filter((t) => t && !/^\d+$/.test(t));
    const meaningful = qTokens.filter((tok, idx) =>
      idx === 1 && COMPOUND_FIRST_WORDS.has(qTokens[0]) ? tok.length >= 1 : tok.length >= 3 && !stopWords.has(tok)
    );
    if (meaningful.length > 0) {
      tokens.push(meaningful[0]);
      if (
        (COMPOUND_FIRST_WORDS.has(meaningful[0]) || COMBO_QUALIFIER_WORDS.has(meaningful[1])) &&
        meaningful[1]
      ) {
        tokens.push(meaningful[1]);
      }
    }
  }

  const unique = tokens.slice(0, 3);
  return {
    primaryQuery: unique.join(" "),
    requiredTokens: unique,
    isCombinationName:
      parts.length > 1 || (unique.length > 1 && COMBO_QUALIFIER_WORDS.has(unique[1])),
  };
}

export function detectReleaseForm(text) {
  const normalized = stripAccents(text).toLowerCase();
  const abbreviation = normalized.match(/\b(CR|ER|XR|SR|LP)\b/i);
  if (abbreviation) return abbreviation[1].toUpperCase();
  if (/\bliberacao\s+prolongada\b/.test(normalized)) return "LP";
  if (/\bliberacao\s+controlada\b/.test(normalized)) return "CR";
  return "";
}

export function getMedicationInputIssue(text) {
  const normalized = stripAccents(text);
  if (NON_LIQUID_RATIO_RE.test(normalized)) {
    return "Concentrações por dose ou massa (ex.: mg/g, mcg/dose) exigem conferência manual. A comparação automática aceita comprimidos, cápsulas, líquidos em mg/ml e associações.";
  }
  return "";
}

const LIQUID_PRESENTATION_WORD_RE =
  /\b(?:gotas?|gts|sol(?:u[cç][aã]o|\.)?\s*oral|susp(?:ens[aã]o|\.)?\s*oral|xarope|col[ií]rio|frascos?|flaconetes?|gotejadores?|mililitros?)\b/i;
const SOLID_FORM_WORDS_RE = /\b(?:comprimidos?|c[aá]psulas?|dr[aá]geas?|pastilhas?|sublingua(?:l|is))\b/i;
const INCOMPATIBLE_NON_DROP_LIQUID_RE = /\b(?:xarope|col[ií]rio|spray|injet[aá]vel|pomada|creme|gel|suposit[oó]rio)\b/i;

function isLiquidPresentationText(text, prodInfo = null) {
  const info = prodInfo || extractNormalizedDosageInfo(text);
  if (info.hasLiquid) return true;
  if (extractBottleVolumes(text).size > 0) return true;
  return LIQUID_PRESENTATION_WORD_RE.test(stripAccents(String(text || "")));
}

export function hasConflictingPackOrDosage(productName, spec) {
  const text = String(productName || "");
  if (getMedicationInputIssue(`${spec.label || ""} ${spec.query || ""}`)) return true;
  const ratios = [...stripAccents(text).matchAll(new RegExp(NON_LIQUID_RATIO_RE, "gi"))];
  if (ratios.some((m) => spec.packUnit !== "dose" || !/\/\s*(?:1\s*)?doses?$/i.test(m[0]))) return true;

  const doseCounts = extractDoseCounts(text);
  if (spec.packUnit === "dose") {
    if (SOLID_FORM_WORDS_RE.test(stripAccents(text))) return true;
    if (doseCounts.size > 0 && [...doseCounts].some((n) => n !== Number(spec.expectedCount))) return true;
  } else if (spec.expectedCount != null && doseCounts.size > 0) {
    return true;
  }

  const expectedForm = spec.form || detectReleaseForm(spec.label);
  if (!expectedForm && detectReleaseForm(text)) return true;

  const specDosageText = [spec.dosageMg, spec.label].filter(Boolean).join(" ");
  const specInfo = extractNormalizedDosageInfo(specDosageText);
  const specExplicitConc = specInfo.hasLiquid
    ? specInfo.components.find((c) => c.isLiquid)
    : getSpecDosageParts(spec)?.isLiquid
      ? getSpecDosageParts(spec)
      : parseLiquidConcentration(spec.label || "");

  const specAllowsCombo = isCombinationSpec(spec);
  const allowImpliedLiquidBrand =
    KNOWN_LIQUID_COMBO_BRANDS_RE.test(stripAccents(`${spec.label || ""} ${spec.query || ""}`)) &&
    spec.expectedCount == null &&
    !spec.dosageValue;

  const specIsLiquid = Boolean(
    specExplicitConc ||
      specInfo.hasLiquid ||
      spec.expectedVolumeMl != null ||
      spec.packUnit === "ml" ||
      spec.packUnit === "frasco" ||
      /^(?:GOTAS|SOLUCAO|SUSPENSAO|XAROPE|COLIRIO)$/i.test(stripAccents(String(spec.form || "").trim()))
  );
  const prodInfo = extractNormalizedDosageInfo(text);
  const productLiquidConcs = prodInfo.liquidKeys;

  if (!specIsLiquid && !allowImpliedLiquidBrand && productLiquidConcs.size > 0) {
    return true;
  }

  if (!specAllowsCombo && isCombinationProductText(text)) return true;

  if (specIsLiquid || (allowImpliedLiquidBrand && productLiquidConcs.size > 0)) {
    // Bloqueia comprimidos/cápsulas e formas não compatíveis quando a busca é líquida
    const strippedText = stripAccents(text);
    const explicitSolidCounts = new Set();
    for (const match of text.matchAll(EXPLICIT_PACK_RE)) {
      const raw = match[1] || match[2];
      if (raw) explicitSolidCounts.add(Number(raw));
    }
    if (explicitSolidCounts.size > 0 || SOLID_FORM_WORDS_RE.test(strippedText)) return true;
    if (String(spec.form || "").trim().toUpperCase() === "GOTAS" && INCOMPATIBLE_NON_DROP_LIQUID_RE.test(strippedText)) {
      return true;
    }

    if (specInfo.components.length > 1) {
      if (prodInfo.baseKeys.size > 0) {
        const allSpecMatched = [...specInfo.baseKeys].every((k) => prodInfo.baseKeys.has(k));
        if (!allSpecMatched) return true;
        if (prodInfo.baseKeys.size !== specInfo.baseKeys.size) return true;
      }
    } else if (specExplicitConc) {
      if (productLiquidConcs.size > 0) {
        if (!productLiquidConcs.has(specExplicitConc.canonicalKey)) return true;
        if (!specAllowsCombo && productLiquidConcs.size > 1) return true;
      } else {
        // Algumas farmácias listam gotas sem "/ml" (ex.: "Rivotril 2,5mg Gotas 20ml")
        const withoutLiquid = strippedText.replace(LIQUID_CONC_RE, " ");
        const straySolid = [...extractDosageValues(withoutLiquid)].filter((d) => !d.endsWith("ml"));
        const expectedLiquidBase = canonicalBaseKey(specExplicitConc.perMl, specExplicitConc.unit);
        const matchesBareLiquidStrength =
          specExplicitConc.denom === 1 &&
          isLiquidPresentationText(text, prodInfo) &&
          straySolid.length === 1 &&
          straySolid[0] === expectedLiquidBase;
        if (straySolid.length > 0 && !matchesBareLiquidStrength) {
          return true;
        }
      }
    }

    if (spec.expectedVolumeMl != null) {
      const volumes = extractBottleVolumes(text);
      if (
        volumes.size > 0 &&
        ![...volumes].some((v) => Math.abs(v - Number(spec.expectedVolumeMl)) < 1e-6)
      ) {
        return true;
      }
    }
    return false;
  }

  if (spec.expectedCount != null && spec.packUnit !== "dose") {
    const counts = new Set();
    for (const match of text.matchAll(EXPLICIT_PACK_RE)) {
      const raw = match[1] || match[2];
      if (raw) counts.add(Number(raw));
    }
    if (counts.size > 0 && !counts.has(Number(spec.expectedCount))) {
      return true;
    }
  }

  if (specInfo.components.length > 1) {
    if (prodInfo.baseKeys.size > 0) {
      const allSpecMatched = [...specInfo.baseKeys].every((k) => prodInfo.baseKeys.has(k));
      if (!allSpecMatched) return true;
      if (prodInfo.baseKeys.size !== specInfo.baseKeys.size) return true;
    }
    return false;
  }

  const dosageParts = getSpecDosageParts(spec);
  const expectedText = dosageParts ? `${dosageParts.value}${dosageParts.unit}` : spec.label;
  const expectedDosages = extractDosageValues(expectedText);
  const foundDosages = extractDosageValues(text);

  if (!specAllowsCombo) {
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

function buildSingleDosageRegexFragment(comp) {
  const unitFrag = unitPatternFragment(comp.unit);
  const numFrag = numberPatternFragment(comp.value);
  if (comp.isLiquid && comp.denom && comp.denom !== 1) {
    const denomFrag = numberPatternFragment(comp.denomRaw || comp.denom);
    const perMlNum = numberPatternFragment(formatCanonicalNumber(comp.perMl));
    return `\\b(?:${numFrag}\\s*${unitFrag}\\s*\\/\\s*${denomFrag}\\s*ml|${perMlNum}\\s*${unitFrag}\\s*\\/\\s*(?:1\\s*)?ml)\\b`;
  }
  if (comp.unit === "mg" && comp.num === 1000) {
    return "\\b(?:1000\\s*mg|1(?:[.,]0+)?\\s*g)\\b";
  }
  return `\\b${numFrag}\\s*${unitFrag}\\b`;
}

export function compilePatternsForMedication(spec) {
  if (Array.isArray(spec.patterns) && spec.patterns.length > 0) {
    return spec.patterns.map((p) => (p instanceof RegExp ? p : new RegExp(stripAccents(p), "i")));
  }

  const compiled = [];
  if (Array.isArray(spec.requiredTokens) && spec.requiredTokens.length > 0) {
    for (const tok of spec.requiredTokens) {
      compiled.push(new RegExp(`\\b${escapeRegex(stripAccents(tok).toLowerCase())}\\b`, "i"));
    }
  } else {
    const rawTokens = stripAccents(String(spec.query || spec.label || ""))
      .toLowerCase()
      .trim()
      .split(/\s+/)
      .filter((tok) => !/^\d/.test(tok) && tok !== "+");
    const nameTokens = rawTokens.filter((tok, idx) =>
      idx === 1 && COMPOUND_FIRST_WORDS.has(rawTokens[0]) ? tok.length >= 1 : tok.length >= 3
    );

    if (nameTokens.length > 0) {
      compiled.push(new RegExp(`\\b${escapeRegex(nameTokens[0])}\\b`, "i"));
      if (COMPOUND_FIRST_WORDS.has(nameTokens[0]) && nameTokens[1]) {
        compiled.push(new RegExp(`\\b${escapeRegex(nameTokens[1])}\\b`, "i"));
      }
    }
  }
  if (spec.form) {
    const form = stripAccents(spec.form.trim());
    const formUpper = form.toUpperCase();
    const dosagePartsForForm = getSpecDosageParts(spec);
    const hasSpecificLiquidSpec =
      formUpper === "GOTAS" &&
      (dosagePartsForForm?.isLiquid || (spec.expectedVolumeMl != null && Number(spec.expectedVolumeMl) > 0));
    if (!hasSpecificLiquidSpec) {
      const longForm = {
        ER: "liberacao\\s+prolongada",
        LP: "liberacao\\s+prolongada",
        CR: "liberacao\\s+controlada",
        GOTAS: "(?:gts|sol(?:ucao|\\.)?\\s*oral|susp(?:ensao|\\.)?\\s*oral)",
      }[formUpper];
      compiled.push(new RegExp(`\\b(?:${escapeRegex(form)}${longForm ? `|${longForm}` : ""})\\b`, "i"));
    }
  }
  const comboInfo = extractNormalizedDosageInfo(spec.dosageMg || spec.dosageValue || "");
  if (comboInfo.components.length > 1) {
    const lookaheads = comboInfo.components
      .map((c) => `(?=.*${buildSingleDosageRegexFragment(c)})`)
      .join("");
    let comboRegexSource = lookaheads;
    if (comboInfo.components.length === 2 && comboInfo.components[0].unit === comboInfo.components[1].unit) {
      const n1 = numberPatternFragment(comboInfo.components[0].value);
      const n2 = numberPatternFragment(comboInfo.components[1].value);
      const u = unitPatternFragment(comboInfo.components[1].unit);
      const compactPair = `(?:\\b${n1}\\s*[+/]\\s*${n2}\\s*${u}|\\b${n2}\\s*[+/]\\s*${n1}\\s*${u})`;
      comboRegexSource = `(?:${lookaheads}|${compactPair})`;
    }
    compiled.push(new RegExp(comboRegexSource, "i"));
  } else {
    const dosageParts = getSpecDosageParts(spec);
    if (dosageParts?.isLiquid) {
      compiled.push(new RegExp(buildLiquidConcentrationPattern(dosageParts), "i"));
    } else if (dosageParts?.value) {
      // dosageValue of an item saved by an older version can hold any text.
      const cleanNum = numberPatternFragment(dosageParts.value);
      const numVal = Number(dosageParts.value.replace(",", "."));
      if (dosageParts.unit === "mg" && numVal === 1000) {
        compiled.push(/\b(?:1000\s*mg|1(?:[.,]0+)?\s*g)\b/i);
      } else {
        compiled.push(new RegExp(`\\b${cleanNum}\\s*${unitPatternFragment(dosageParts.unit)}\\b`, "i"));
      }
    }
  }
  const cleanBrand = brandPattern(spec.brand);
  if (cleanBrand) {
    // Lookarounds instead of \b, so that brands such as "(N)" or "[G]" also match.
    compiled.push(new RegExp(`(?<!\\w)${cleanBrand}(?!\\w)`, "i"));
  }
  if (spec.expectedVolumeMl != null && Number(spec.expectedVolumeMl) > 0) {
    compiled.push(new RegExp(buildVolumePattern(Number(spec.expectedVolumeMl)), "i"));
  } else if (spec.expectedCount != null && Number(spec.expectedCount) > 0) {
    const countPattern = spec.packUnit === "dose" ? buildDoseCountPattern : buildCountPattern;
    compiled.push(new RegExp(countPattern(Number(spec.expectedCount)), "i"));
  }
  return compiled;
}

function canMatchDosageOmittedLiquid(normalized, spec) {
  if (!spec || isCombinationSpec(spec)) return false;
  if (spec.expectedVolumeMl == null || Number(spec.expectedVolumeMl) <= 0) return false;
  const dosageParts = getSpecDosageParts(spec);
  if (!dosageParts?.isLiquid) return false;
  const prodInfo = extractNormalizedDosageInfo(normalized);
  if (prodInfo.components.length > 0 || prodInfo.liquidKeys.size > 0 || prodInfo.solidKeys.size > 0) {
    return false;
  }
  const nonVolDosages = [...extractDosageValues(normalized)].filter((d) => !d.endsWith("ml"));
  if (nonVolDosages.length > 0) return false;

  const basePatterns = compilePatternsForMedication({
    ...spec,
    patterns: null,
    dosageMg: "",
    dosageValue: "",
    dosageUnit: "",
  });
  return (
    basePatterns.length > 0 &&
    basePatterns.every((re) => {
      re.lastIndex = 0;
      return re.test(normalized);
    })
  );
}

export function hasExplicitDosageMatch(candidateText, spec) {
  const normalized = stripAccents(String(candidateText || "")).toLowerCase();
  const dosageParts = getSpecDosageParts(spec);
  if (!dosageParts?.isLiquid) return true;
  const re = new RegExp(buildLiquidConcentrationPattern(dosageParts), "i");
  return re.test(normalized);
}

export function matchesSpec(candidateText, spec) {
  const normalized = stripAccents(String(candidateText || "")).toLowerCase();
  if (!normalized || hasConflictingPackOrDosage(normalized, spec)) {
    return false;
  }
  try {
    const patterns = compilePatternsForMedication(spec);
    if (
      patterns.length > 0 &&
      patterns.every((re) => {
        re.lastIndex = 0;
        return re.test(normalized);
      })
    ) {
      return true;
    }
    return canMatchDosageOmittedLiquid(normalized, spec);
  } catch {
    // A saved item with an invalid pattern must not stop the lookup of the other items.
    return false;
  }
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
