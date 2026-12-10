/** Geocodificação de CEP e filtro de farmácias por raio geográfico (km). */

import { normalizeCep, stripAccents } from "./matching.js";

export const DEFAULT_RADIUS_KM = 5;
export const RADIUS_OPTIONS_KM = [1, 2, 3, 5, 10, 15, 25];

const STORE_NAME_MATCHERS = [
  { id: "catarinense", re: /\bdrogaria\s+catarinense\b|\bcatarinense\b/ },
  { id: "precopopular", re: /\bpreco\s+popular\b/ },
  { id: "saojoao", re: /\bsao\s+joao\b/ },
  { id: "pacheco", re: /\bdrogarias?\s+pacheco\b|\bpacheco\b/ },
  { id: "drogariasp", re: /\bdrogaria\s+sao\s+paulo\b/ },
  { id: "venancio", re: /\bvenancio\b/ },
  { id: "indiana", re: /\bfarmacia\s+indiana\b|\bindiana\b/ },
  { id: "extrafarma", re: /\bextrafarma\b/ },
  { id: "paguemenos", re: /\bpague\s+menos\b/ },
  { id: "nissei", re: /\bnissei\b/ },
  { id: "panvel", re: /\bpanvel\b/ },
  { id: "drogaraia", re: /\bdroga\s+raia\b|\braia\b/ },
  { id: "drogasil", re: /\bdrogasil\b/ },
  { id: "araujo", re: /\bdrogaria\s+araujo\b|\baraujo\b/ },
];

const geoCache = new Map();
const nearbyCache = new Map();

export function clearRadiusCaches() {
  geoCache.clear();
  nearbyCache.clear();
}

export function normalizeRadiusKm(value, fallbackKm = DEFAULT_RADIUS_KM) {
  const num = Number(value);
  if (!Number.isFinite(num) || num <= 0) return fallbackKm;
  return Math.min(100, Math.round(num * 10) / 10);
}

export function formatDistanceKm(km) {
  const num = Number(km);
  if (!Number.isFinite(num) || num < 0) return "";
  if (num < 1) {
    return `${Math.max(10, Math.round(num * 1000))} m`;
  }
  return `${num.toFixed(1).replace(".", ",")} km`;
}

export function haversineDistanceKm(lat1, lon1, lat2, lon2) {
  const R = 6371;
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function matchStoreIdFromPharmacyName(rawName) {
  const normalized = stripAccents(String(rawName || ""))
    .toLowerCase()
    .replace(/[^a-z0-9\s]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!normalized) return null;
  for (const { id, re } of STORE_NAME_MATCHERS) {
    if (re.test(normalized)) return id;
  }
  return null;
}

function makeTimeoutSignal(ms = 6000) {
  return typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function"
    ? AbortSignal.timeout(ms)
    : undefined;
}

function parseFiniteCoord(val) {
  if (val === null || val === undefined || val === "") return null;
  const num = Number(val);
  return Number.isFinite(num) ? num : null;
}

export async function geocodeCep(rawCep, fetchImpl = fetch) {
  const cep = normalizeCep(rawCep);
  if (geoCache.has(cep)) {
    return geoCache.get(cep);
  }

  // 1. AwesomeAPI CEP costuma retornar coordenadas precisas do logradouro/bairro
  try {
    const resp = await fetchImpl(`https://cep.awesomeapi.com.br/json/${cep}`, {
      headers: { Accept: "application/json" },
      signal: makeTimeoutSignal(5000),
    });
    if (resp.ok) {
      const data = await resp.json();
      const lat = parseFiniteCoord(data?.lat);
      const lon = parseFiniteCoord(data?.lng);
      if (lat != null && lon != null) {
        const result = {
          cep,
          lat,
          lon,
          city: String(data.city || ""),
          district: String(data.district || ""),
          state: String(data.state || ""),
          street: String(data.address || ""),
          source: "awesomeapi",
        };
        geoCache.set(cep, result);
        return result;
      }
    }
  } catch {
    // Tenta próximo provedor
  }

  // 2. BrasilAPI v2 (fallback com coordenadas quando disponíveis)
  let addressHint = null;
  try {
    const resp = await fetchImpl(`https://brasilapi.com.br/api/cep/v2/${cep}`, {
      headers: { Accept: "application/json" },
      signal: makeTimeoutSignal(5000),
    });
    if (resp.ok) {
      const data = await resp.json();
      addressHint = {
        city: String(data.city || ""),
        district: String(data.neighborhood || ""),
        state: String(data.state || ""),
        street: String(data.street || ""),
      };
      const lat = parseFiniteCoord(data?.location?.coordinates?.latitude);
      const lon = parseFiniteCoord(data?.location?.coordinates?.longitude);
      if (lat != null && lon != null) {
        const result = { cep, lat, lon, ...addressHint, source: "brasilapi" };
        geoCache.set(cep, result);
        return result;
      }
    }
  } catch {
    // Tenta próximo provedor
  }

  // 3. ViaCEP + Nominatim por endereço ou código postal
  if (!addressHint) {
    try {
      const resp = await fetchImpl(`https://viacep.com.br/ws/${cep}/json/`, {
        headers: { Accept: "application/json" },
        signal: makeTimeoutSignal(5000),
      });
      if (resp.ok) {
        const data = await resp.json();
        if (!data?.erro) {
          addressHint = {
            city: String(data.localidade || ""),
            district: String(data.bairro || ""),
            state: String(data.uf || ""),
            street: String(data.logradouro || ""),
          };
        }
      }
    } catch {
      // Segue para busca por código postal
    }
  }

  const queries = [];
  if (addressHint?.city) {
    const parts = [addressHint.street, addressHint.district, addressHint.city, addressHint.state, "Brasil"]
      .filter(Boolean)
      .join(", ");
    queries.push(`q=${encodeURIComponent(parts)}`);
  }
  queries.push(`postalcode=${encodeURIComponent(`${cep.slice(0, 5)}-${cep.slice(5)}`)}&countrycodes=br`);

  for (const qs of queries) {
    try {
      const resp = await fetchImpl(
        `https://nominatim.openstreetmap.org/search?format=json&${qs}&limit=1`,
        {
          headers: { Accept: "application/json", "User-Agent": "EconoFarma/1.0" },
          signal: makeTimeoutSignal(5500),
        }
      );
      if (!resp.ok) continue;
      const rows = await resp.json();
      if (Array.isArray(rows) && rows.length > 0) {
        const lat = parseFiniteCoord(rows[0].lat);
        const lon = parseFiniteCoord(rows[0].lon);
        if (lat != null && lon != null) {
          const result = {
            cep,
            lat,
            lon,
            city: addressHint?.city || "",
            district: addressHint?.district || "",
            state: addressHint?.state || "",
            street: addressHint?.street || "",
            source: "nominatim",
          };
          geoCache.set(cep, result);
          return result;
        }
      }
    } catch {
      // Tenta próxima query
    }
  }

  throw new Error(`Não foi possível localizar as coordenadas do CEP ${cep}.`);
}

function buildViewbox(lat, lon, radiusKm) {
  const padKm = radiusKm * 1.1;
  const dLat = padKm / 111.32;
  const cosLat = Math.max(0.15, Math.cos((lat * Math.PI) / 180));
  const dLon = padKm / (111.32 * cosLat);
  return `${(lon - dLon).toFixed(6)},${(lat + dLat).toFixed(6)},${(lon + dLon).toFixed(6)},${(lat - dLat).toFixed(6)}`;
}

export async function findNearbyPharmacies(geo, radiusKm, fetchImpl = fetch) {
  const cleanRadius = Number(radiusKm) === 0 ? 0 : normalizeRadiusKm(radiusKm);
  if (cleanRadius <= 0) return [];
  const cacheKey = `${geo.cep}:${cleanRadius}`;
  if (nearbyCache.has(cacheKey)) {
    return nearbyCache.get(cacheKey);
  }

  const viewbox = buildViewbox(geo.lat, geo.lon, cleanRadius);
  const nomUrl = `https://nominatim.openstreetmap.org/search?format=json&q=pharmacy&viewbox=${viewbox}&bounded=1&limit=50`;
  const photonUrl = `https://photon.komoot.io/api/?q=farmacia&lat=${geo.lat}&lon=${geo.lon}&limit=40`;

  const [nomRes, photonRes] = await Promise.allSettled([
    fetchImpl(nomUrl, {
      headers: { Accept: "application/json", "User-Agent": "EconoFarma/1.0" },
      signal: makeTimeoutSignal(6500),
    }).then((r) => (r.ok ? r.json() : [])),
    fetchImpl(photonUrl, {
      headers: { Accept: "application/json" },
      signal: makeTimeoutSignal(6500),
    }).then((r) => (r.ok ? r.json() : { features: [] })),
  ]);

  const rawCandidates = [];
  if (nomRes.status === "fulfilled" && Array.isArray(nomRes.value)) {
    for (const row of nomRes.value) {
      const lat = parseFiniteCoord(row?.lat);
      const lon = parseFiniteCoord(row?.lon);
      if (lat == null || lon == null) continue;
      const primaryName = String(row.name || row.display_name?.split(",")?.[0] || "").trim();
      if (!primaryName) continue;
      rawCandidates.push({
        name: primaryName,
        displayName: String(row.display_name || primaryName),
        lat,
        lon,
      });
    }
  }

  if (photonRes.status === "fulfilled" && Array.isArray(photonRes.value?.features)) {
    for (const feature of photonRes.value.features) {
      const coords = feature?.geometry?.coordinates;
      const lon = parseFiniteCoord(coords?.[0]);
      const lat = parseFiniteCoord(coords?.[1]);
      if (lat == null || lon == null) continue;
      const props = feature?.properties || {};
      const primaryName = String(props.name || "").trim();
      if (!primaryName) continue;
      rawCandidates.push({
        name: primaryName,
        displayName: [primaryName, props.street, props.district, props.city].filter(Boolean).join(", "),
        lat,
        lon,
      });
    }
  }

  if (nomRes.status === "rejected" && photonRes.status === "rejected") {
    throw new Error("Serviço de localização de farmácias indisponível no momento.");
  }

  const deduped = [];
  for (const item of rawCandidates) {
    const distanceKm = haversineDistanceKm(geo.lat, geo.lon, item.lat, item.lon);
    if (distanceKm > cleanRadius) continue;

    const normName = stripAccents(item.name);
    const duplicate = deduped.find(
      (existing) =>
        stripAccents(existing.name) === normName &&
        haversineDistanceKm(existing.lat, existing.lon, item.lat, item.lon) < 0.1
    );
    if (duplicate) continue;

    deduped.push({
      ...item,
      distanceKm: Number(distanceKm.toFixed(2)),
      storeId: matchStoreIdFromPharmacyName(item.name),
    });
  }

  deduped.sort((a, b) => a.distanceKm - b.distanceKm);
  nearbyCache.set(cacheKey, deduped);
  return deduped;
}

export async function filterStoresByRadius(
  regionalStores,
  rawCep,
  radiusKm,
  fetchImpl = fetch
) {
  const cleanRadius = Number(radiusKm) === 0 ? 0 : normalizeRadiusKm(radiusKm);
  if (cleanRadius <= 0) {
    return {
      radiusKm: 0,
      geo: null,
      stores: regionalStores,
      excludedStores: [],
      distancesByStoreId: {},
      unmappedNearby: [],
    };
  }

  const geo = await geocodeCep(rawCep, fetchImpl);
  const nearby = await findNearbyPharmacies(geo, cleanRadius, fetchImpl);

  const distancesByStoreId = {};
  const unmappedNearby = [];

  for (const item of nearby) {
    if (!item.storeId) {
      if (unmappedNearby.length < 4) {
        unmappedNearby.push({
          name: item.name,
          distanceKm: item.distanceKm,
          formattedDistance: formatDistanceKm(item.distanceKm),
        });
      }
      continue;
    }
    const current = distancesByStoreId[item.storeId];
    if (!current) {
      distancesByStoreId[item.storeId] = {
        distanceKm: item.distanceKm,
        formattedDistance: formatDistanceKm(item.distanceKm),
        branchName: item.name,
        count: 1,
      };
    } else {
      current.count += 1;
      if (item.distanceKm < current.distanceKm) {
        current.distanceKm = item.distanceKm;
        current.formattedDistance = formatDistanceKm(item.distanceKm);
        current.branchName = item.name;
      }
    }
  }

  const matchedStores = regionalStores
    .filter((store) => Boolean(distancesByStoreId[store.id]))
    .sort((a, b) => distancesByStoreId[a.id].distanceKm - distancesByStoreId[b.id].distanceKm);

  const excludedStores = regionalStores.filter((store) => !distancesByStoreId[store.id]);

  return {
    radiusKm: cleanRadius,
    geo,
    stores: matchedStores,
    excludedStores,
    distancesByStoreId,
    unmappedNearby,
  };
}
