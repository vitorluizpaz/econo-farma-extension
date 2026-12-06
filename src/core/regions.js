/** Mapeamento automático de CEP para UF/região e seleção de redes regionais. */

import { formatCep, normalizeCep } from "./matching.js";

const CEP_RANGES = [
  [1000, 9999, "SP", "Grande São Paulo (SP)"],
  [11000, 19999, "SP", "São Paulo — Interior/Litoral (SP)"],
  [20000, 23999, "RJ", "Rio de Janeiro (RJ)"],
  [24000, 28999, "RJ", "Estado do Rio de Janeiro (RJ)"],
  [29000, 29999, "ES", "Espírito Santo (ES)"],
  [30000, 31999, "MG", "Belo Horizonte / Região (MG)"],
  [32000, 39999, "MG", "Minas Gerais (MG)"],
  [40000, 42999, "BA", "Salvador / Região (BA)"],
  [43000, 48999, "BA", "Bahia (BA)"],
  [49000, 49999, "SE", "Sergipe (SE)"],
  [50000, 54999, "PE", "Recife / Região (PE)"],
  [55000, 56999, "PE", "Pernambuco (PE)"],
  [57000, 57999, "AL", "Alagoas (AL)"],
  [58000, 58999, "PB", "Paraíba (PB)"],
  [59000, 59999, "RN", "Rio Grande do Norte (RN)"],
  [60000, 61999, "CE", "Fortaleza / Região (CE)"],
  [62000, 63999, "CE", "Ceará (CE)"],
  [64000, 64999, "PI", "Piauí (PI)"],
  [65000, 65999, "MA", "Maranhão (MA)"],
  [66000, 67999, "PA", "Belém / Região (PA)"],
  [68000, 68899, "PA", "Pará (PA)"],
  [68900, 68999, "AP", "Amapá (AP)"],
  [69000, 69299, "AM", "Manaus / Amazonas (AM)"],
  [69300, 69399, "RR", "Roraima (RR)"],
  [69400, 69899, "AM", "Amazonas (AM)"],
  [69900, 69999, "AC", "Acre (AC)"],
  [70000, 73699, "DF", "Brasília / DF"],
  [73700, 76799, "GO", "Goiás (GO)"],
  [76800, 76999, "RO", "Rondônia (RO)"],
  [77000, 77999, "TO", "Tocantins (TO)"],
  [78000, 78899, "MT", "Mato Grosso (MT)"],
  [79000, 79999, "MS", "Mato Grosso do Sul (MS)"],
  [80000, 82999, "PR", "Curitiba / Região (PR)"],
  [83000, 87999, "PR", "Paraná (PR)"],
  [88000, 88499, "SC", "Florianópolis / Região (SC)"],
  [88500, 89999, "SC", "Santa Catarina (SC)"],
  [90000, 91999, "RS", "Porto Alegre / Região (RS)"],
  [92000, 99999, "RS", "Rio Grande do Sul (RS)"],
];

export function resolveCepRegion(rawCep) {
  const cep = normalizeCep(rawCep);
  const prefix = Number(cep.slice(0, 5));
  for (const [start, end, uf, label] of CEP_RANGES) {
    if (prefix >= start && prefix <= end) {
      return { cep, formattedCep: formatCep(cep), uf, label };
    }
  }
  return { cep, formattedCep: formatCep(cep), uf: "BR", label: "Brasil (nacional)" };
}

export function storeOperatesInUf(store, uf) {
  if (!uf || uf === "BR" || store.ufs === "ALL") return true;
  return Array.isArray(store.ufs) && store.ufs.includes(uf);
}

export function getStoresForCep(allStores, rawCep, includeAll = false) {
  let region;
  try {
    region = resolveCepRegion(rawCep);
  } catch {
    return {
      region: { cep: "", formattedCep: String(rawCep || ""), uf: "BR", label: "CEP inválido" },
      stores: allStores,
    };
  }
  const stores = includeAll
    ? allStores
    : allStores.filter((store) => storeOperatesInUf(store, region.uf));
  return { region, stores };
}
