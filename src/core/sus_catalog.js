/** Referência local RENAME 2024, Programa Farmácia Popular (PFPB) e REMUME/REMAME municipal por CEP. */

import { detectReleaseForm, getMedicationInputIssue, isCombinationText, normalizeCep } from "./matching.js";

const REMUME_CEP_CITIES = [
  { id: "saopaulo", label: "São Paulo (SP)", ranges: [[1000, 5999], [8000, 8499]] },
  { id: "riodejaneiro", label: "Rio de Janeiro (RJ)", ranges: [[20000, 23799]] },
  { id: "belohorizonte", label: "Belo Horizonte (MG)", ranges: [[30000, 31999]] },
  { id: "brasilia", label: "Brasília (DF)", ranges: [[70000, 72799]] },
  { id: "curitiba", label: "Curitiba (PR)", ranges: [[80000, 82999]] },
  { id: "florianopolis", label: "Florianópolis (SC)", ranges: [[88000, 88099]] },
  { id: "portoalegre", label: "Porto Alegre (RS)", ranges: [[90000, 91999]] },
];

const ALL_REMUME_CITIES = REMUME_CEP_CITIES.map((c) => c.id);

export function resolveRemumeMunicipality(rawCep) {
  if (!rawCep) return null;
  let cep;
  try {
    cep = normalizeCep(rawCep);
  } catch {
    return null;
  }
  const prefix = Number(cep.slice(0, 5));
  for (const city of REMUME_CEP_CITIES) {
    if (city.ranges.some(([start, end]) => prefix >= start && prefix <= end)) {
      return { id: city.id, label: city.label, cep };
    }
  }
  return null;
}

function basicRule(id, keywords, opts) {
  return {
    id,
    keywords,
    isCombinationRule: Boolean(opts.isCombinationRule),
    inSus: true,
    inRename: true,
    inAltoCusto: false,
    inFarmaciaPopular: false,
    component: "RENAME Básica (SUS / UBS)",
    exactTest: opts.exactTest,
    exactBadge: opts.exactBadge || "SUS • RENAME Básica",
    variantBadge: opts.variantBadge || "SUS • RENAME Básica",
    exactDetail: opts.exactDetail,
    variantDetail: opts.variantDetail || opts.exactDetail,
    remume: opts.remume || {
      cities: ALL_REMUME_CITIES,
      common: true,
      exactTest: opts.exactTest,
      detailCity: (cityLabel) => `Integrante da RENAME Básica e da REMUME de ${cityLabel} (UBS).`,
      detailCommon: "Integrante da RENAME Básica e presente nas REMUMEs municipais (consulte a UBS do seu CEP).",
    },
  };
}

function normalizeText(value) {
  return String(value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

function fpRule(id, keywords, opts) {
  return {
    id,
    keywords,
    inSus: true,
    inRename: opts.inRename ?? true,
    inAltoCusto: opts.inAltoCusto ?? false,
    inFarmaciaPopular: true,
    component: opts.component || "RENAME Básica / Farmácia Popular",
    exactTest: opts.exactTest,
    fpExactTest: opts.fpExactTest || opts.exactTest,
    exactBadge: opts.exactBadge || "SUS • RENAME Básica",
    variantBadge: opts.variantBadge || "SUS • RENAME Básica",
    exactDetail: opts.exactDetail,
    variantDetail: opts.variantDetail || opts.exactDetail,
    fpExactDetail: opts.fpExactDetail || opts.exactDetail,
    fpVariantDetail: opts.fpVariantDetail || opts.variantDetail || opts.exactDetail,
    remume: opts.remume ?? (opts.inAltoCusto
      ? null
      : {
          cities: ALL_REMUME_CITIES,
          common: true,
          exactTest: opts.exactTest,
          detailCity: (cityLabel) => `Item da RENAME Básica também distribuído na REMUME de ${cityLabel} (UBS).`,
          detailCommon: "Item da RENAME Básica presente nas REMUMEs municipais (UBS).",
        }),
  };
}

const SUS_RULES = [
  {
    id: "litio",
    keywords: ["carbolitium", "carbonato de litio", "litio"],
    inSus: true,
    inRename: true,
    inAltoCusto: false,
    inFarmaciaPopular: false,
    component: "RENAME Básica (SUS / UBS)",
    exactTest: (text) => /\b300\s*mg\b/.test(text) && !/\bcr\b/.test(text),
    exactBadge: "SUS • RENAME Básica",
    variantBadge: "SUS • RENAME Básica (300mg)",
    exactDetail: "Carbonato de lítio 300mg consta na RENAME (Componente Básico / UBS).",
    variantDetail:
      "SUS/RENAME fornece Carbonato de lítio 300mg na Farmácia Básica (UBS); a apresentação CR 450mg não consta na RENAME padrão.",
  },
  {
    id: "valproato",
    keywords: ["divalcon", "depakote", "divalproato", "acido valproico", "valproato", "depakene", "torval"],
    inSus: true,
    inRename: true,
    inAltoCusto: false,
    inFarmaciaPopular: false,
    component: "RENAME Básica (SUS / UBS)",
    exactTest: (text) =>
      (text.includes("acido valproico") || text.includes("valproato") || text.includes("depakene")) &&
      /\b(?:250|500)\s*mg\b/.test(text) &&
      !/\bdivalproato\b|\bdivalcon\b|\bdepakote\b|\ber\b/.test(text),
    exactBadge: "SUS • RENAME Básica",
    variantBadge: "SUS • RENAME (Ác. Valproico)",
    exactDetail: "Ácido valproico / Valproato de sódio (250mg e 500mg) consta na RENAME Básica (UBS).",
    variantDetail:
      "SUS/RENAME fornece Ácido valproico / Valproato de sódio (250mg e 500mg) na UBS; o divalproato ER não consta na RENAME padrão.",
  },
  {
    id: "pramipexol",
    keywords: ["quera", "pramipexol", "sifrol"],
    inSus: true,
    inRename: true,
    inAltoCusto: true,
    inFarmaciaPopular: false,
    component: "Alto Custo • CEAF (RENAME / Parkinson)",
    exactTest: (text) => /\b(?:0[,.]125|0[,.]25|1)\s*mg\b/.test(text) && !/\blp\b/.test(text),
    exactBadge: "SUS • RENAME + Alto Custo (CEAF)",
    variantBadge: "SUS • Alto Custo CEAF (outras doses)",
    exactDetail: "Pramipexol (0,125mg, 0,25mg e 1mg) integra a RENAME no Alto Custo (CEAF / PCDT Parkinson).",
    variantDetail:
      "Pramipexol consta na RENAME via Alto Custo (CEAF / PCDT Parkinson) em 0,125mg, 0,25mg e 1mg; a versão LP 0,375mg não consta na lista padrão.",
  },
  {
    id: "quetiapina",
    keywords: ["quetiapina", "seroquel", "quetros"],
    inSus: true,
    inRename: true,
    inAltoCusto: true,
    inFarmaciaPopular: false,
    component: "Alto Custo • CEAF (RENAME)",
    exactTest: (text) => /\b(?:25|100|200|300)\s*mg\b/.test(text) && !/\bxr\b|\bxro\b/.test(text),
    exactBadge: "SUS • RENAME + Alto Custo (CEAF)",
    variantBadge: "SUS • Alto Custo CEAF (imediata)",
    exactDetail: "Quetiapina (25, 100, 200 e 300mg) integra a RENAME via Alto Custo (CEAF / PCDT).",
    variantDetail: "SUS/CEAF fornece quetiapina de liberação imediata (25, 100, 200 e 300mg).",
  },
  {
    id: "olanzapina",
    keywords: ["olanzapina", "zyprexa"],
    inSus: true,
    inRename: true,
    inAltoCusto: true,
    inFarmaciaPopular: false,
    component: "Alto Custo • CEAF (RENAME)",
    exactTest: () => false,
    exactBadge: "SUS • RENAME + Alto Custo (CEAF)",
    variantBadge: "SUS • RENAME + Alto Custo (CEAF)",
    exactDetail: "Olanzapina (5mg e 10mg) integra a RENAME via Alto Custo (CEAF / PCDT).",
    variantDetail: "Olanzapina (5mg e 10mg) integra a RENAME via Alto Custo (CEAF).",
  },
  {
    id: "risperidona",
    keywords: ["risperidona", "risperdal", "riss"],
    inSus: true,
    inRename: true,
    inAltoCusto: true,
    inFarmaciaPopular: false,
    component: "Alto Custo • CEAF (RENAME)",
    exactTest: () => false,
    exactBadge: "SUS • RENAME + Alto Custo (CEAF)",
    variantBadge: "SUS • RENAME + Alto Custo (CEAF)",
    exactDetail: "Risperidona integra a RENAME no Componente Especializado / Alto Custo (CEAF).",
    variantDetail: "Risperidona integra a RENAME no Alto Custo (CEAF).",
  },
  {
    id: "clozapina",
    keywords: ["clozapina", "leponex"],
    inSus: true,
    inRename: true,
    inAltoCusto: true,
    inFarmaciaPopular: false,
    component: "Alto Custo • CEAF (RENAME)",
    exactTest: () => false,
    exactBadge: "SUS • RENAME + Alto Custo (CEAF)",
    variantBadge: "SUS • RENAME + Alto Custo (CEAF)",
    exactDetail: "Clozapina (25mg e 100mg) integra a RENAME via Alto Custo (CEAF Grupo 1A).",
    variantDetail: "Clozapina integra a RENAME via Alto Custo (CEAF).",
  },
  {
    id: "lamotrigina",
    keywords: ["lamotrigina", "lamictal", "lamitor"],
    inSus: true,
    inRename: true,
    inAltoCusto: true,
    inFarmaciaPopular: false,
    component: "Alto Custo • CEAF (RENAME)",
    exactTest: () => false,
    exactBadge: "SUS • RENAME + Alto Custo (CEAF)",
    variantBadge: "SUS • RENAME + Alto Custo (CEAF)",
    exactDetail: "Lamotrigina (25mg, 50mg e 100mg) integra a RENAME via Alto Custo (CEAF).",
    variantDetail: "Lamotrigina integra a RENAME via Alto Custo (CEAF).",
  },
  {
    id: "topiramato",
    keywords: ["topiramato", "topamax"],
    inSus: true,
    inRename: true,
    inAltoCusto: true,
    inFarmaciaPopular: false,
    component: "Alto Custo • CEAF (RENAME)",
    exactTest: () => false,
    exactBadge: "SUS • RENAME + Alto Custo (CEAF)",
    variantBadge: "SUS • RENAME + Alto Custo (CEAF)",
    exactDetail: "Topiramato (25mg, 50mg e 100mg) integra a RENAME via Alto Custo (CEAF).",
    variantDetail: "Topiramato integra a RENAME via Alto Custo (CEAF).",
  },
  {
    id: "levetiracetam",
    keywords: ["levetiracetam", "keppra"],
    inSus: true,
    inRename: true,
    inAltoCusto: true,
    inFarmaciaPopular: false,
    component: "Alto Custo • CEAF (RENAME)",
    exactTest: () => false,
    exactBadge: "SUS • RENAME + Alto Custo (CEAF)",
    variantBadge: "SUS • RENAME + Alto Custo (CEAF)",
    exactDetail: "Levetiracetam (250, 500, 750, 1000mg e sol. oral) integra a RENAME via Alto Custo (CEAF).",
    variantDetail: "Levetiracetam integra a RENAME via Alto Custo (CEAF).",
  },
  {
    id: "donepezila",
    keywords: ["donepezila", "eranz", "donila"],
    inSus: true,
    inRename: true,
    inAltoCusto: true,
    inFarmaciaPopular: false,
    component: "Alto Custo • CEAF (RENAME)",
    exactTest: () => false,
    exactBadge: "SUS • RENAME + Alto Custo (CEAF)",
    variantBadge: "SUS • RENAME + Alto Custo (CEAF)",
    exactDetail: "Donepezila (5mg e 10mg) integra a RENAME via Alto Custo (CEAF).",
    variantDetail: "Donepezila integra a RENAME via Alto Custo (CEAF).",
  },
  {
    id: "rivastigmina",
    keywords: ["rivastigmina", "exelon", "prometax"],
    inSus: true,
    inRename: true,
    inAltoCusto: true,
    inFarmaciaPopular: false,
    component: "Alto Custo • CEAF (RENAME)",
    exactTest: () => false,
    exactBadge: "SUS • RENAME + Alto Custo (CEAF)",
    variantBadge: "SUS • RENAME + Alto Custo (CEAF)",
    exactDetail: "Rivastigmina integra a RENAME via Alto Custo (CEAF).",
    variantDetail: "Rivastigmina integra a RENAME via Alto Custo (CEAF).",
  },
  {
    id: "fluoxetina",
    keywords: ["fluoxetina", "prozac", "daforin"],
    inSus: true,
    inRename: true,
    inAltoCusto: false,
    inFarmaciaPopular: false,
    component: "RENAME Básica (SUS / UBS)",
    exactTest: () => false,
    exactBadge: "SUS • RENAME Básica",
    variantBadge: "SUS • RENAME Básica",
    exactDetail: "Cloridrato de fluoxetina 20mg consta na RENAME Básica (UBS).",
    variantDetail: "Fluoxetina 20mg consta na RENAME Básica (UBS).",
  },
  {
    id: "amitriptilina",
    keywords: ["amitriptilina", "amytril", "tryptanol"],
    inSus: true,
    inRename: true,
    inAltoCusto: false,
    inFarmaciaPopular: false,
    component: "RENAME Básica (SUS / UBS)",
    exactTest: () => false,
    exactBadge: "SUS • RENAME Básica",
    variantBadge: "SUS • RENAME Básica",
    exactDetail: "Amitriptilina (25mg e 75mg) consta na RENAME Básica (UBS).",
    variantDetail: "Amitriptilina consta na RENAME Básica (UBS).",
  },
  {
    id: "nortriptilina",
    keywords: ["nortriptilina", "pamelor"],
    inSus: true,
    inRename: true,
    inAltoCusto: false,
    inFarmaciaPopular: false,
    component: "RENAME Básica (SUS / UBS)",
    exactTest: () => false,
    exactBadge: "SUS • RENAME Básica",
    variantBadge: "SUS • RENAME Básica",
    exactDetail: "Cloridrato de nortriptilina consta na RENAME Básica (UBS).",
    variantDetail: "Nortriptilina consta na RENAME Básica (UBS).",
  },
  {
    id: "clomipramina",
    keywords: ["clomipramina", "anafranil"],
    inSus: true,
    inRename: true,
    inAltoCusto: false,
    inFarmaciaPopular: false,
    component: "RENAME Básica (SUS / UBS)",
    exactTest: () => false,
    exactBadge: "SUS • RENAME Básica",
    variantBadge: "SUS • RENAME Básica",
    exactDetail: "Clomipramina (10mg e 25mg) consta na RENAME Básica (UBS).",
    variantDetail: "Clomipramina consta na RENAME Básica (UBS).",
  },
  {
    id: "carbamazepina",
    keywords: ["carbamazepina", "tegretol"],
    inSus: true,
    inRename: true,
    inAltoCusto: false,
    inFarmaciaPopular: false,
    component: "RENAME Básica (SUS / UBS)",
    exactTest: (text) => /\b(?:200|400)\s*mg\b/.test(text) && !/\bcr\b/.test(text),
    exactBadge: "SUS • RENAME Básica",
    variantBadge: "SUS • RENAME Básica (simples)",
    exactDetail: "Carbamazepina (200mg, 400mg e susp.) consta na RENAME Básica (UBS).",
    variantDetail: "SUS/RENAME fornece carbamazepina de liberação imediata (200mg e 400mg).",
  },
  {
    id: "clonazepam",
    keywords: ["clonazepam", "rivotril"],
    inSus: true,
    inRename: true,
    inAltoCusto: false,
    inFarmaciaPopular: false,
    component: "RENAME Básica (SUS / UBS)",
    exactTest: (text) => /\b2[,.]5\s*mg\s*\/\s*(?:1\s*)?ml\b/i.test(text),
    exactBadge: "SUS • RENAME Básica",
    variantBadge: "SUS • RENAME Básica (gotas)",
    exactDetail: "Clonazepam solução oral (gotas 2,5mg/mL) consta na RENAME Básica.",
    variantDetail: "RENAME 2024 fornece clonazepam em gotas (2,5mg/mL); comprimidos dependem da REMUME municipal.",
    remume: {
      cities: ALL_REMUME_CITIES,
      common: true,
      exactTest: (text) => /\b2[,.]5\s*mg\s*\/\s*(?:1\s*)?ml\b|\b(?:0[,.]5|2)\s*mg\b/i.test(text),
      detailCity: (cityLabel) =>
        `Clonazepam (gotas 2,5mg/mL e comprimidos 0,5mg/2mg conforme protocolo) consta na REMUME de ${cityLabel} (receita B1).`,
      detailCommon:
        "Clonazepam (gotas e, em diversos municípios, comprimidos 0,5mg/2mg) costuma integrar a REMUME municipal (receita azul B1).",
    },
  },
  {
    id: "fenobarbital",
    keywords: ["fenobarbital", "gardenal"],
    inSus: true,
    inRename: true,
    inAltoCusto: false,
    inFarmaciaPopular: false,
    component: "RENAME Básica (SUS / UBS)",
    exactTest: () => false,
    exactBadge: "SUS • RENAME Básica",
    variantBadge: "SUS • RENAME Básica",
    exactDetail: "Fenobarbital consta na RENAME Básica (UBS).",
    variantDetail: "Fenobarbital consta na RENAME Básica (UBS).",
  },
  {
    id: "fenitoina",
    keywords: ["fenitoina", "hidantal"],
    inSus: true,
    inRename: true,
    inAltoCusto: false,
    inFarmaciaPopular: false,
    component: "RENAME Básica (SUS / UBS)",
    exactTest: () => false,
    exactBadge: "SUS • RENAME Básica",
    variantBadge: "SUS • RENAME Básica",
    exactDetail: "Fenitoína 100mg consta na RENAME Básica (UBS).",
    variantDetail: "Fenitoína consta na RENAME Básica (UBS).",
  },
  {
    id: "haloperidol",
    keywords: ["haloperidol", "haldol"],
    inSus: true,
    inRename: true,
    inAltoCusto: false,
    inFarmaciaPopular: false,
    component: "RENAME Básica (SUS / UBS)",
    exactTest: () => false,
    exactBadge: "SUS • RENAME Básica",
    variantBadge: "SUS • RENAME Básica",
    exactDetail: "Haloperidol consta na RENAME Básica (UBS).",
    variantDetail: "Haloperidol consta na RENAME Básica (UBS).",
  },
  {
    id: "clorpromazina",
    keywords: ["clorpromazina", "amplictil"],
    inSus: true,
    inRename: true,
    inAltoCusto: false,
    inFarmaciaPopular: false,
    component: "RENAME Básica (SUS / UBS)",
    exactTest: () => false,
    exactBadge: "SUS • RENAME Básica",
    variantBadge: "SUS • RENAME Básica",
    exactDetail: "Clorpromazina consta na RENAME Básica (UBS).",
    variantDetail: "Clorpromazina consta na RENAME Básica (UBS).",
  },
  {
    id: "bupropiona",
    keywords: ["bupropiona", "bup", "zyban", "wellbutrin"],
    inSus: true,
    inRename: true,
    inAltoCusto: false,
    inFarmaciaPopular: false,
    component: "SUS Estratégico (CESAF Tabagismo)",
    exactTest: (text) => /\b150\s*mg\b/.test(text),
    exactBadge: "SUS • RENAME (Tabagismo)",
    variantBadge: "SUS • RENAME (Tabagismo 150mg)",
    exactDetail: "Bupropiona 150mg integra a RENAME via Componente Estratégico (Programa do Tabagismo).",
    variantDetail: "Bupropiona 150mg integra a RENAME apenas via Programa de Controle do Tabagismo (CESAF).",
  },
  {
    id: "levotiroxina",
    keywords: ["levotiroxina", "puran", "euthyrox", "synthroid", "lezra"],
    inSus: true,
    inRename: true,
    inAltoCusto: false,
    inFarmaciaPopular: false,
    component: "RENAME Básica (SUS / UBS)",
    exactTest: (text) => /\b(12[,.]5|25|37[,.]5|50|100)\s*(?:mcg|ug)\b/.test(text),
    exactBadge: "SUS • RENAME Básica",
    variantBadge: "SUS • RENAME Básica (outras doses)",
    exactDetail:
      "Levotiroxina sódica (12,5mcg, 25mcg, 37,5mcg, 50mcg e 100mcg) integra o Componente Básico da RENAME (UBS).",
    variantDetail:
      "RENAME Básica padroniza Levotiroxina sódica nas doses 12,5mcg, 25mcg, 37,5mcg, 50mcg e 100mcg (UBS).",
  },
  {
    id: "omeprazol",
    keywords: ["omeprazol", "losec"],
    inSus: true,
    inRename: true,
    inAltoCusto: false,
    inFarmaciaPopular: false,
    component: "RENAME Básica (SUS / UBS)",
    exactTest: (text) => /\b20\s*mg\b/.test(text),
    exactBadge: "SUS • RENAME Básica",
    variantBadge: "SUS • RENAME Básica (20mg)",
    exactDetail: "Omeprazol 20mg consta na RENAME Básica (UBS).",
    variantDetail: "SUS/RENAME fornece Omeprazol 20mg na Farmácia Básica (UBS).",
    remume: {
      cities: ALL_REMUME_CITIES,
      common: true,
      exactTest: (text) => /\b20\s*mg\b/.test(text),
      detailCity: (cityLabel) => `Omeprazol 20mg é padronizado na REMUME de ${cityLabel} (UBS).`,
      detailCommon: "Omeprazol 20mg integra a RENAME Básica e as REMUMEs municipais (UBS).",
    },
  },
  basicRule("dipirona", ["dipirona", "novalgina", "anamorf"], {
    exactTest: (text) => /\b500\s*mg(?:\s*\/\s*(?:1\s*)?ml)?\b/i.test(text),
    variantBadge: "SUS • RENAME Básica (500mg)",
    exactDetail: "Dipirona sódica (500mg cp e 500mg/mL gotas) consta na RENAME Básica e nas REMUMEs municipais.",
    variantDetail: "SUS/REMUME padroniza Dipirona 500mg comprimido e 500mg/mL solução oral.",
  }),
  basicRule("paracetamol", ["paracetamol", "tylenol", "dórico"], {
    exactTest: (text) => /\b(?:500\s*mg|200\s*mg\s*\/\s*(?:1\s*)?ml)\b/i.test(text),
    variantBadge: "SUS • RENAME Básica (500mg / gotas)",
    exactDetail: "Paracetamol (500mg cp e 200mg/mL gotas) consta na RENAME Básica e nas REMUMEs municipais.",
    variantDetail: "SUS/REMUME fornece Paracetamol 500mg e solução oral 200mg/mL.",
  }),
  basicRule("ibuprofeno", ["ibuprofeno", "advil", "alivium", "buscofem"], {
    exactTest: (text) => /\b(?:300|600)\s*mg\b|\b(?:50|100)\s*mg\s*\/\s*(?:1\s*)?ml\b/i.test(text),
    variantBadge: "SUS • RENAME Básica (300/600mg)",
    exactDetail: "Ibuprofeno (300mg, 600mg e suspensão oral) consta na RENAME Básica e nas REMUMEs municipais.",
    variantDetail: "SUS/REMUME fornece Ibuprofeno 300mg, 600mg e gotas pediátricas.",
  }),
  basicRule("amoxicilina_clavulanato", ["clavulanato", "acido clavulanico", "clavulin"], {
    isCombinationRule: true,
    exactTest: (text) => /\b500\s*mg\b.*\b125\s*mg\b|\b(?:50\s*mg|250\s*mg)/.test(text),
    variantBadge: "SUS • RENAME Básica",
    exactDetail: "Amoxicilina + clavulanato de potássio (500mg + 125mg e suspensão 50mg+12,5mg/mL) integra a RENAME Básica e REMUMEs municipais.",
    variantDetail: "SUS/RENAME padroniza Amoxicilina + clavulanato (500mg + 125mg cp e suspensão 50mg+12,5mg/mL).",
  }),
  basicRule("amoxicilina", ["amoxicilina", "amoxil"], {
    exactTest: (text) => /\b500\s*mg\b|\b(?:50\s*mg\s*\/\s*(?:1\s*)?ml|250\s*mg\s*\/\s*5\s*ml)\b/i.test(text),
    variantBadge: "SUS • RENAME Básica (500mg / susp.)",
    exactDetail: "Amoxicilina (500mg cápsula e 250mg/5mL suspensão) consta na RENAME Básica e nas REMUMEs.",
    variantDetail: "SUS/REMUME padroniza Amoxicilina 500mg cápsulas e 250mg/5mL (50mg/mL) suspensão oral.",
  }),
  basicRule("azitromicina", ["azitromicina", "astro", "zitromax"], {
    exactTest: (text) => /\b500\s*mg\b|\b(?:40\s*mg\s*\/\s*(?:1\s*)?ml|200\s*mg\s*\/\s*5\s*ml)\b/i.test(text),
    variantBadge: "SUS • RENAME Básica (500mg / susp.)",
    exactDetail: "Azitromicina (500mg e 200mg/5mL suspensão) consta na RENAME Básica e nas REMUMEs.",
    variantDetail: "SUS/REMUME fornece Azitromicina 500mg e suspensão oral 200mg/5mL.",
  }),
  basicRule("cefalexina", ["cefalexina", "keflex"], {
    exactTest: (text) => /\b500\s*mg\b|\b(?:50\s*mg\s*\/\s*(?:1\s*)?ml|250\s*mg\s*\/\s*5\s*ml)\b/i.test(text),
    variantBadge: "SUS • RENAME Básica (500mg / susp.)",
    exactDetail: "Cefalexina (500mg e 250mg/5mL) consta na RENAME Básica e nas REMUMEs municipais.",
    variantDetail: "SUS/REMUME fornece Cefalexina 500mg e suspensão oral.",
  }),
  basicRule("ciprofloxacino", ["ciprofloxacino", "cipro"], {
    exactTest: (text) => /\b500\s*mg\b/i.test(text),
    variantBadge: "SUS • RENAME Básica (500mg)",
    exactDetail: "Cloridrato de ciprofloxacino 500mg consta na RENAME Básica e nas REMUMEs municipais.",
    variantDetail: "SUS/REMUME fornece Ciprofloxacino 500mg.",
  }),
  basicRule("prednisona", ["prednisona", "meticorten"], {
    exactTest: (text) => /\b(?:5|20)\s*mg\b/i.test(text),
    variantBadge: "SUS • RENAME Básica (5/20mg)",
    exactDetail: "Prednisona (5mg e 20mg) consta na RENAME Básica e nas REMUMEs municipais.",
    variantDetail: "SUS/REMUME padroniza Prednisona 5mg e 20mg.",
  }),
  basicRule("dexametasona", ["dexametasona", "decadron"], {
    exactTest: (text) => /\b4\s*mg\b|\b0[,.]1\s*mg\s*\/\s*(?:1\s*)?ml\b/i.test(text),
    variantBadge: "SUS • RENAME Básica (4mg / elixir)",
    exactDetail: "Dexametasona (4mg cp, elixir e creme) consta na RENAME Básica e nas REMUMEs municipais.",
    variantDetail: "SUS/REMUME fornece Dexametasona 4mg, elixir 0,1mg/mL e creme dermatológico.",
  }),
  basicRule("loratadina", ["loratadina", "claritin"], {
    exactTest: (text) => /\b10\s*mg\b|\b1\s*mg\s*\/\s*(?:1\s*)?ml\b/i.test(text),
    variantBadge: "SUS • RENAME Básica (10mg / xarope)",
    exactDetail: "Loratadina (10mg cp e 1mg/mL xarope) consta na RENAME Básica e nas REMUMEs municipais.",
    variantDetail: "SUS/REMUME fornece Loratadina 10mg e xarope 1mg/mL.",
  }),
  basicRule("dexclorfeniramina", ["dexclorfeniramina", "polaramine"], {
    exactTest: (text) => /\b2\s*mg\b|\b(?:0[,.]4|2)\s*mg\s*\/\s*(?:5\s*)?ml\b/i.test(text),
    variantBadge: "SUS • RENAME Básica",
    exactDetail: "Maleato de dexclorfeniramina (2mg cp e 2mg/5mL) consta na RENAME Básica e nas REMUMEs.",
    variantDetail: "SUS/REMUME fornece Dexclorfeniramina 2mg e solução oral.",
  }),
  basicRule("metronidazol", ["metronidazol", "flagyl"], {
    exactTest: (text) => /\b(?:250|400)\s*mg\b/i.test(text),
    variantBadge: "SUS • RENAME Básica (250/400mg)",
    exactDetail: "Metronidazol (250mg e 400mg) consta na RENAME Básica e nas REMUMEs municipais.",
    variantDetail: "SUS/REMUME fornece Metronidazol 250mg e 400mg.",
  }),
  basicRule("albendazol", ["albendazol", "zentel"], {
    exactTest: (text) => /\b400\s*mg\b|\b40\s*mg\s*\/\s*(?:1\s*)?ml\b/i.test(text),
    variantBadge: "SUS • RENAME Básica (400mg)",
    exactDetail: "Albendazol (400mg mastigável e 40mg/mL) consta na RENAME Básica e nas REMUMEs.",
    variantDetail: "SUS/REMUME fornece Albendazol 400mg e suspensão oral.",
  }),
  basicRule("diazepam", ["diazepam", "valium"], {
    exactTest: (text) => /\b(?:5|10)\s*mg\b/i.test(text),
    variantBadge: "SUS • RENAME Básica (5/10mg)",
    exactDetail: "Diazepam (5mg e 10mg) consta na RENAME Básica e nas REMUMEs municipais (receita B1).",
    variantDetail: "SUS/REMUME fornece Diazepam 5mg e 10mg (sujeito a receita azul B1).",
  }),
  basicRule("aas", ["acido acetilsalicilico", "aas", "aspirina"], {
    exactTest: (text) => /\b100\s*mg\b/i.test(text),
    variantBadge: "SUS • RENAME Básica (100mg)",
    exactDetail: "Ácido acetilsalicílico (AAS) 100mg consta na RENAME Básica e nas REMUMEs municipais.",
    variantDetail: "SUS/REMUME padroniza AAS 100mg (antiagregante plaquetário).",
  }),

  // ============================================================================
  // Itens elegíveis no Programa Farmácia Popular do Brasil (PFPB — 100% gratuito)
  // ============================================================================
  fpRule("losartana", ["losartana", "cozaar", "aradois"], {
    exactTest: (text) => /\b50\s*mg\b/.test(text),
    exactBadge: "SUS • RENAME Básica + Farmácia Popular",
    variantBadge: "SUS • RENAME Básica (50mg)",
    exactDetail: "Losartana potássica 50mg é gratuita na RENAME Básica (UBS) e no Programa Farmácia Popular.",
    variantDetail:
      "Na RENAME 2024 e na Farmácia Popular o padrão gratuito é Losartana 50mg (doses como 25mg/100mg exigem avaliação ou compra/REMUME).",
    fpExactDetail: "Losartana potássica 50mg é gratuita em farmácias credenciadas no Programa Farmácia Popular (CPF + receita médica).",
    fpVariantDetail: "Na Farmácia Popular a versão gratuita é Losartana 50mg (25mg ou 100mg não entram na lista padrão).",
  }),
  fpRule("metformina", ["metformina", "glifage", "glucoformin"], {
    exactTest: (text) => /\b(500|850)\s*mg\b/.test(text),
    fpExactTest: (text) => /\b(500|850)\s*mg\b/.test(text) && (!detectReleaseForm(text) || /\bxr\b/.test(text)),
    exactBadge: "SUS • RENAME Básica + Farmácia Popular",
    variantBadge: "SUS • RENAME Básica (500/850mg)",
    exactDetail: "Metformina (500mg e 850mg) é gratuita na RENAME Básica (UBS) e na Farmácia Popular.",
    variantDetail:
      "A RENAME 2024 fornece Metformina 500mg e 850mg simples (na Farmácia Popular também entra 500mg XR; 1000mg/XR 1g não são padronizados).",
    fpExactDetail: "Metformina 500mg, 500mg XR (ação prolongada) e 850mg são gratuitas no Programa Farmácia Popular.",
    fpVariantDetail: "Na Farmácia Popular entram apenas Metformina 500mg, 500mg XR e 850mg (1000mg / XR 1g ficam fora da gratuidade).",
  }),
  fpRule("hidroclorotiazida", ["hidroclorotiazida", "clorana"], {
    exactTest: (text) => /\b25\s*mg\b/.test(text),
    exactBadge: "SUS • RENAME Básica + Farmácia Popular",
    variantBadge: "SUS • RENAME Básica (25mg)",
    exactDetail: "Hidroclorotiazida 25mg é gratuita na RENAME Básica (UBS) e na Farmácia Popular.",
    variantDetail: "SUS/RENAME e Farmácia Popular fornecem Hidroclorotiazida 25mg.",
  }),
  fpRule("atenolol", ["atenolol", "atenol"], {
    exactTest: (text) => /\b25\s*mg\b/.test(text),
    exactDetail: "Atenolol 25mg é gratuito na RENAME Básica (UBS) e no Programa Farmácia Popular.",
    variantDetail: "SUS/RENAME e Farmácia Popular padronizam Atenolol 25mg.",
  }),
  fpRule("anlodipino", ["anlodipino", "norvasc", "amlovasc"], {
    exactTest: (text) => /\b5\s*mg\b/.test(text),
    exactDetail: "Besilato de anlodipino 5mg é gratuito na RENAME Básica (UBS) e na Farmácia Popular.",
    variantDetail: "SUS/RENAME e Farmácia Popular padronizam Anlodipino 5mg.",
  }),
  fpRule("captopril", ["captopril", "capoten"], {
    exactTest: (text) => /\b25\s*mg\b/.test(text),
    exactDetail: "Captopril 25mg é gratuito na RENAME Básica (UBS) e na Farmácia Popular.",
    variantDetail: "SUS/RENAME e Farmácia Popular padronizam Captopril 25mg.",
  }),
  fpRule("enalapril", ["enalapril", "renitec"], {
    exactTest: (text) => /\b10\s*mg\b/.test(text),
    exactDetail: "Maleato de enalapril 10mg é gratuito na RENAME Básica (UBS) e na Farmácia Popular.",
    variantDetail: "SUS/RENAME e Farmácia Popular padronizam Enalapril 10mg.",
  }),
  fpRule("propranolol", ["propranolol", "inderal"], {
    exactTest: (text) => /\b40\s*mg\b/.test(text),
    exactDetail: "Cloridrato de propranolol 40mg é gratuito na RENAME Básica (UBS) e na Farmácia Popular.",
    variantDetail: "SUS/RENAME e Farmácia Popular padronizam Propranolol 40mg.",
  }),
  fpRule("espironolactona", ["espironolactona", "aldactone"], {
    exactTest: (text) => /\b25\s*mg\b/.test(text),
    exactDetail: "Espironolactona 25mg é gratuita na RENAME Básica (UBS) e na Farmácia Popular.",
    variantDetail: "SUS/RENAME e Farmácia Popular padronizam Espironolactona 25mg.",
  }),
  fpRule("furosemida", ["furosemida", "lasix"], {
    exactTest: (text) => /\b40\s*mg\b/.test(text),
    exactDetail: "Furosemida 40mg é gratuita na RENAME Básica (UBS) e na Farmácia Popular.",
    variantDetail: "SUS/RENAME e Farmácia Popular padronizam Furosemida 40mg.",
  }),
  fpRule("metoprolol", ["metoprolol", "selozok"], {
    exactTest: (text) => /\b25\s*mg\b/.test(text),
    exactDetail: "Succinato de metoprolol 25mg é gratuito na RENAME Básica e na Farmácia Popular.",
    variantDetail: "Na Farmácia Popular o item gratuito é Succinato de metoprolol 25mg.",
  }),
  fpRule("glibenclamida", ["glibenclamida", "daonil"], {
    exactTest: (text) => /\b5\s*mg\b/.test(text),
    exactDetail: "Glibenclamida 5mg é gratuita na RENAME Básica (UBS) e na Farmácia Popular.",
    variantDetail: "SUS/RENAME e Farmácia Popular padronizam Glibenclamida 5mg.",
  }),
  fpRule("dapagliflozina", ["dapagliflozina", "forxiga"], {
    inAltoCusto: true,
    component: "Alto Custo CEAF + Farmácia Popular",
    exactTest: (text) => /\b10\s*mg\b/.test(text),
    exactBadge: "SUS • CEAF + Farmácia Popular",
    variantBadge: "SUS • Farmácia Popular (10mg)",
    exactDetail: "Dapagliflozina 10mg é gratuita no Programa Farmácia Popular (DM2 + doença cardiovascular) e consta no CEAF/RENAME.",
    variantDetail: "Na Farmácia Popular a versão gratuita é Dapagliflozina 10mg (conforme critérios de idade/indicação).",
  }),
  fpRule("sinvastatina", ["sinvastatina", "zocor", "sinvascor"], {
    exactTest: (text) => /\b(?:10|20|40)\s*mg\b/.test(text),
    exactDetail: "Sinvastatina (10mg, 20mg e 40mg) é gratuita na RENAME Básica (UBS) e no Programa Farmácia Popular.",
    variantDetail: "SUS/RENAME e Farmácia Popular fornecem Sinvastatina 10mg, 20mg e 40mg.",
  }),
  fpRule("alendronato", ["alendronato", "fosamax"], {
    exactTest: (text) => /\b70\s*mg\b/.test(text),
    exactDetail: "Alendronato de sódio 70mg é gratuito na RENAME Básica (UBS) e no Programa Farmácia Popular.",
    variantDetail: "SUS/RENAME e Farmácia Popular padronizam Alendronato de sódio 70mg.",
  }),
  fpRule("salbutamol", ["salbutamol", "aerolin"], {
    exactTest: (text) => /\b(?:100\s*(?:mcg|ug)|5\s*mg)\b/.test(text),
    exactDetail: "Sulfato de salbutamol (100mcg aerosol e 5mg/mL) é gratuito na RENAME Básica e na Farmácia Popular.",
    variantDetail: "Farmácia Popular fornece Salbutamol 100mcg (aerosol) e 5mg/mL (nebulização).",
  }),
  fpRule("beclometasona", ["beclometasona", "clenil"], {
    exactTest: (text) => /\b(?:50|200|250)\s*(?:mcg|ug)\b/.test(text),
    exactDetail: "Dipropionato de beclometasona (50mcg, 200mcg e 250mcg) é gratuito na RENAME Básica e na Farmácia Popular.",
    variantDetail: "Farmácia Popular fornece Beclometasona 50mcg, 200mcg e 250mcg.",
  }),
  fpRule("ipratropio", ["ipratropio", "atrovent"], {
    exactTest: (text) => /\b0[,.](?:02|25)\s*mg\b/.test(text),
    exactDetail: "Brometo de ipratrópio (0,02mg e 0,25mg) é gratuito na RENAME Básica e na Farmácia Popular.",
    variantDetail: "Farmácia Popular fornece Ipratrópio 0,02mg e 0,25mg.",
  }),
  fpRule("budesonida", ["budesonida", "busonid", "noex"], {
    exactTest: (text) => /\b(?:32|50)\s*(?:mcg|ug)\b/.test(text),
    exactDetail: "Budesonida nasal (32mcg e 50mcg) é gratuita na RENAME Básica e na Farmácia Popular.",
    variantDetail: "Na Farmácia Popular entram apresentações nasais de Budesonida 32mcg e 50mcg.",
  }),
  fpRule("timolol", ["timolol", "timoptol"], {
    exactTest: (text) => /\b(?:2[,.]5|5)\s*mg\b|0[,.](?:25|5)\s*%/.test(text),
    exactDetail: "Maleato de timolol (2,5mg/mL ou 5mg/mL colírio) é gratuito na RENAME Básica e na Farmácia Popular.",
    variantDetail: "Farmácia Popular fornece Timolol colírio 0,25% (2,5mg/mL) e 0,5% (5mg/mL).",
  }),
  fpRule("insulina", ["insulina", "humulin", "novolin"], {
    exactTest: (text) => /\b(?:nph|regular)\b/.test(text),
    exactDetail: "Insulina humana NPH e Regular (100 UI/mL) são gratuitas na RENAME Básica e na Farmácia Popular.",
    variantDetail: "Na Farmácia Popular são gratuitas Insulina Humana NPH e Regular 100 UI/mL (análogas dependem do CEAF/protocolo).",
  }),
  {
    ...fpRule("levodopa", ["levodopa", "prolopa", "sinemet"], {
      exactTest: () => false,
      exactDetail: "Levodopa (+ carbidopa 250/25mg ou + benserazida 100/25mg) consta na RENAME Básica e na Farmácia Popular.",
      variantDetail: "Levodopa + carbidopa (250/25mg) e Levodopa + benserazida (100/25mg) são gratuitas na RENAME Básica e na Farmácia Popular.",
    }),
    isCombinationRule: true,
  },
  fpRule("anticoncepcionais_fp", ["medroxiprogesterona", "noretisterona"], {
    exactTest: (text) => /\b150\s*mg\b|\b0[,.]35\s*mg\b/.test(text),
    exactDetail: "Contraceptivo padronizado na RENAME Básica e gratuito no Programa Farmácia Popular.",
    variantDetail: "Farmácia Popular cobre Medroxiprogesterona 150mg, Noretisterona 0,35mg e associações padronizadas.",
  }),

  // ============================================================================
  // Fora da RENAME padrão / Alto Custo
  // ============================================================================
  {
    id: "rosuvastatina",
    keywords: ["rosuvastatina", "crestor", "rosuvas", "trezor"],
    inSus: false,
    inRename: false,
    inAltoCusto: false,
    inFarmaciaPopular: false,
    component: "Fora da RENAME / Alto Custo",
    exactBadge: "Não consta na RENAME / CEAF",
    variantBadge: "Não consta na RENAME / CEAF",
    detail:
      "Rosuvastatina não integra a RENAME 2024, Farmácia Popular nem o CEAF; para dislipidemias o SUS oferece Sinvastatina (Básica e Farmácia Popular) e Atorvastatina/Pravastatina (CEAF).",
  },
  {
    id: "aripiprazol",
    keywords: ["aristab", "aripiprazol", "abilify"],
    inSus: false,
    inRename: false,
    inAltoCusto: false,
    inFarmaciaPopular: false,
    component: "Fora da RENAME / Alto Custo",
    exactBadge: "Não consta na RENAME / CEAF",
    variantBadge: "Não consta na RENAME / CEAF",
    detail: "Aripiprazol não consta na RENAME padrão nem nos PCDTs de primeira linha do Alto Custo (CEAF).",
  },
  {
    id: "venlafaxina",
    keywords: ["alenthus", "venlafaxina", "efexor"],
    inSus: false,
    inRename: false,
    inAltoCusto: false,
    inFarmaciaPopular: false,
    component: "Fora da RENAME / Alto Custo",
    exactBadge: "Não consta na RENAME / CEAF",
    variantBadge: "Não consta na RENAME / CEAF",
    detail: "Venlafaxina não consta na RENAME federal nem no Alto Custo (em alguns estados/municípios como PR pode integrar listas complementares locais).",
    remume: {
      cities: ["curitiba"],
      common: true,
      exactTest: (text) => /\b(?:75|150)\s*mg\b/.test(text),
      badgeCommon: "Possível na REMUME • Conferir UBS",
      detailCity: (cityLabel) =>
        `Venlafaxina integra o rol ampliado estadual/municipal em ${cityLabel} (sujeita a protocolo e estoque da unidade).`,
      detailCommon:
        "Venlafaxina não está na RENAME federal, mas alguns municípios/estados a incluem na REMUME (confira na UBS do seu CEP).",
    },
  },
  {
    id: "duloxetina",
    keywords: ["velija", "duloxetina", "cymbalta"],
    inSus: false,
    inRename: false,
    inAltoCusto: false,
    inFarmaciaPopular: false,
    component: "Fora da RENAME / Alto Custo",
    exactBadge: "Não consta na RENAME / CEAF",
    variantBadge: "Não consta na RENAME / CEAF",
    detail: "Duloxetina não consta na RENAME federal nem no Alto Custo (CEAF).",
  },
  {
    id: "pregabalina",
    keywords: ["pregabalina", "lyrica", "prebictal"],
    inSus: false,
    inRename: false,
    inAltoCusto: false,
    inFarmaciaPopular: false,
    component: "Fora da RENAME / Alto Custo",
    exactBadge: "Não consta na RENAME / CEAF",
    variantBadge: "Não consta na RENAME / CEAF",
    detail: "Pregabalina não consta na RENAME federal nem no Alto Custo (CEAF).",
  },
  {
    id: "sertralina",
    keywords: ["sertralina", "zoloft", "tolrest"],
    inSus: false,
    inRename: false,
    inAltoCusto: false,
    inFarmaciaPopular: false,
    component: "Fora da RENAME / Alto Custo",
    exactBadge: "Não consta na RENAME / CEAF",
    variantBadge: "Não consta na RENAME / CEAF",
    detail: "Sertralina não integra a RENAME federal nem o Alto Custo, mas é amplamente incluída nas REMUMEs municipais.",
    remume: {
      cities: ALL_REMUME_CITIES,
      common: true,
      exactTest: (text) => /\b50\s*mg\b/.test(text),
      detailCity: (cityLabel) =>
        `Cloridrato de sertralina 50mg consta na REMUME de ${cityLabel} (dispensação em UBS/Farmácia Municipal com receita C1 em 2 vias).`,
      detailCommon:
        "Sertralina 50mg não está na RENAME federal, mas costuma ser fornecida pela REMUME municipal na atenção básica (consulte a UBS do seu CEP).",
    },
  },
  {
    id: "escitalopram",
    keywords: ["escitalopram", "lexapro", "reconter"],
    inSus: false,
    inRename: false,
    inAltoCusto: false,
    inFarmaciaPopular: false,
    component: "Fora da RENAME / Alto Custo",
    exactBadge: "Não consta na RENAME / CEAF",
    variantBadge: "Não consta na RENAME / CEAF",
    detail: "Escitalopram não integra a RENAME federal nem o CEAF.",
    remume: {
      cities: ["curitiba"],
      common: true,
      exactTest: (text) => /\b(?:10|20)\s*mg\b/.test(text),
      badgeCommon: "Possível na REMUME • Conferir UBS",
      detailCity: (cityLabel) =>
        `Escitalopram integra o elenco ampliado de saúde mental em ${cityLabel} (verifique critérios e estoque da unidade).`,
      detailCommon:
        "Escitalopram não está na RENAME federal, mas consta em algumas REMUMEs municipais/estaduais (confira na UBS do seu CEP).",
    },
  },
  {
    id: "pantoprazol",
    keywords: ["pantoprazol", "pantozol", "tecta"],
    inSus: false,
    inRename: false,
    inAltoCusto: false,
    inFarmaciaPopular: false,
    component: "Fora da RENAME / Alto Custo",
    exactBadge: "Não consta na RENAME / CEAF",
    variantBadge: "Não consta na RENAME / CEAF",
    detail: "Pantoprazol não integra a RENAME federal (que padroniza Omeprazol 20mg), mas aparece em algumas REMUMEs.",
    remume: {
      cities: ["saopaulo", "curitiba"],
      common: true,
      exactTest: (text) => /\b(?:20|40)\s*mg\b/.test(text),
      badgeCommon: "Possível na REMUME • Conferir UBS",
      detailCity: (cityLabel) => `Pantoprazol (20mg/40mg conforme protocolo) consta em lista municipal/complementar de ${cityLabel}.`,
      detailCommon: "Pantoprazol pode aparecer em REMUMEs municipais; na RENAME federal o padrão gratuito é Omeprazol 20mg.",
    },
  },
  {
    id: "domperidona",
    keywords: ["domperidona", "motilium", "peridal"],
    inSus: false,
    inRename: false,
    inAltoCusto: false,
    inFarmaciaPopular: false,
    component: "Fora da RENAME / Alto Custo",
    exactBadge: "Não consta na RENAME / CEAF",
    variantBadge: "Não consta na RENAME / CEAF",
    detail: "Domperidona 10mg não consta na RENAME federal, mas é comum em diversas REMUMEs municipais.",
    remume: {
      cities: ["saopaulo", "riodejaneiro", "belohorizonte", "portoalegre"],
      common: true,
      exactTest: (text) => /\b10\s*mg\b/.test(text),
      detailCity: (cityLabel) => `Domperidona 10mg consta na REMUME de ${cityLabel} (UBS).`,
      detailCommon: "Domperidona 10mg aparece com frequência nas REMUMEs municipais (confira na UBS do seu CEP).",
    },
  },
  {
    id: "nimesulida_diclofenaco",
    keywords: ["nimesulida", "nisulid", "diclofenaco", "cataflam", "voltaren"],
    inSus: false,
    inRename: false,
    inAltoCusto: false,
    inFarmaciaPopular: false,
    component: "Fora da RENAME / Alto Custo",
    exactBadge: "Não consta na RENAME / CEAF",
    variantBadge: "Não consta na RENAME / CEAF",
    detail: "Anti-inflamatório ausente da RENAME federal padrão (que padroniza Ibuprofeno); pode constar em REMUMEs locais.",
    remume: {
      cities: ["saopaulo", "portoalegre", "brasilia"],
      common: true,
      badgeCommon: "Possível na REMUME • Conferir UBS",
      detailCity: (cityLabel) => `Consta em lista municipal de ${cityLabel} conforme protocolo clínico da rede.`,
      detailCommon: "Pode integrar a REMUME do seu município (na RENAME federal o padrão básico é Ibuprofeno).",
    },
  },
  {
    id: "nao_padronizados_psico",
    keywords: ["desvenlafaxina", "pristiq", "mirtazapina", "trazodona", "vortioxetina"],
    inSus: false,
    inRename: false,
    inAltoCusto: false,
    inFarmaciaPopular: false,
    component: "Fora da RENAME / Alto Custo",
    exactBadge: "Não consta na RENAME / CEAF",
    variantBadge: "Não consta na RENAME / CEAF",
    detail: "Princípio ativo ausente da RENAME federal padrão e do Alto Custo (CEAF).",
  },
];

function buildRemumeInfo(rule, haystack, city, inputIssue) {
  const cfg = rule.remume;
  if (!cfg) {
    return {
      inRemume: false,
      remumeStatus: "none",
      remumeCity: "",
      remumeBadge: "",
      remumeDetail: "",
    };
  }
  const matchesCity = Boolean(city && Array.isArray(cfg.cities) && cfg.cities.includes(city.id));
  const doseOk = !inputIssue && (typeof cfg.exactTest === "function" ? cfg.exactTest(haystack) : true);
  if (matchesCity) {
    return {
      inRemume: true,
      remumeStatus: "city",
      remumeCity: city.label,
      remumeBadge: doseOk
        ? `REMUME ${city.label}`
        : `REMUME ${city.label} • Conferir dose`,
      remumeDetail:
        typeof cfg.detailCity === "function"
          ? cfg.detailCity(city.label)
          : `Consta na REMUME de ${city.label} (consulte a UBS de referência).`,
    };
  }
  if (cfg.common) {
    return {
      inRemume: true,
      remumeStatus: "common",
      remumeCity: city?.label || "",
      remumeBadge: cfg.badgeCommon || "Comum na REMUME • Conferir UBS",
      remumeDetail:
        cfg.detailCommon ||
        "Frequente nas REMUMEs municipais — consulte a UBS do seu CEP.",
    };
  }
  return {
    inRemume: false,
    remumeStatus: "none",
    remumeCity: "",
    remumeBadge: "",
    remumeDetail: "",
  };
}

function containsKeyword(haystack, keyword) {
  const escaped = keyword.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`\\b${escaped}\\b`, "i").test(haystack);
}

export function classifyMedicationSus(med, options = {}) {
  const rawDosage = med?.dosageMg
    ? /[a-z]/i.test(String(med.dosageMg))
      ? String(med.dosageMg)
      : `${med.dosageMg}mg`
    : med?.dosageValue
      ? `${med.dosageValue}${med.dosageUnit || "mg"}`
      : "";
  const haystack = normalizeText(
    [med?.label, med?.query, med?.browserQuery, med?.form, rawDosage]
      .filter(Boolean)
      .join(" ")
  );
  const city = resolveRemumeMunicipality(options?.cep || med?.cep || "");
  const isCombo = Boolean(med?.isCombination) || isCombinationText(haystack);

  for (const rule of SUS_RULES) {
    if (isCombo && !rule.isCombinationRule) {
      continue;
    }
    if (!rule.keywords.some((kw) => containsKeyword(haystack, kw))) {
      continue;
    }
    const inputIssue = getMedicationInputIssue(haystack);
    const remumeInfo = buildRemumeInfo(rule, haystack, city, inputIssue);

    if (!rule.inSus) {
      return {
        inSus: false,
        inRename: false,
        inAltoCusto: false,
        inFarmaciaPopular: false,
        farmaciaPopularStatus: "none",
        farmaciaPopularBadge: "",
        farmaciaPopularDetail: "",
        ...remumeInfo,
        status: "none",
        badge: rule.exactBadge,
        component: rule.component,
        detail: rule.detail,
      };
    }

    const isExact = Boolean(rule.exactTest?.(haystack)) && !detectReleaseForm(haystack) && !inputIssue;
    const fpExact =
      Boolean(rule.inFarmaciaPopular) &&
      Boolean((rule.fpExactTest || rule.exactTest)?.(haystack)) &&
      !inputIssue;
    const status = isExact ? "exact" : "variant";
    const farmaciaPopularStatus = rule.inFarmaciaPopular
      ? fpExact
        ? "exact"
        : "variant"
      : "none";

    return {
      inSus: true,
      inRename: rule.inRename,
      inAltoCusto: rule.inAltoCusto,
      inFarmaciaPopular: Boolean(rule.inFarmaciaPopular),
      farmaciaPopularStatus,
      farmaciaPopularBadge: rule.inFarmaciaPopular
        ? fpExact
          ? "Farmácia Popular • Gratuito"
          : "Farmácia Popular • Conferir dose"
        : "",
      farmaciaPopularDetail: rule.inFarmaciaPopular
        ? fpExact
          ? rule.fpExactDetail || rule.exactDetail
          : rule.fpVariantDetail || rule.variantDetail
        : "",
      ...remumeInfo,
      status,
      badge: isExact ? rule.exactBadge : `${rule.variantBadge} • Conferir apresentação`,
      component: rule.component,
      detail: isExact
        ? rule.exactDetail
        : `${rule.variantDetail} Confirme a apresentação, a indicação e os critérios de dispensação no SUS.`,
    };
  }

  return {
    inSus: null,
    inRename: null,
    inAltoCusto: null,
    inFarmaciaPopular: false,
    farmaciaPopularStatus: "none",
    farmaciaPopularBadge: "",
    farmaciaPopularDetail: "",
    inRemume: false,
    remumeStatus: "none",
    remumeCity: city?.label || "",
    remumeBadge: "",
    remumeDetail: "",
    status: "none",
    badge: "Verificar na RENAME/REMUME",
    component: "Não catalogado automaticamente",
    detail:
      "Item personalizado sem classificação automática na base local — confira na lista RENAME/CEAF, Farmácia Popular ou REMUME do seu município.",
  };
}
