/** Cliente VTEX regional usando fetch nativo (extensão Chrome e testes em Node). */

import { hasExplicitDosageMatch, matchesSpec, normalizeCep } from "./matching.js";

function toAbsUrl(baseUrl, rawLink) {
  const cleaned = String(rawLink || "").trim();
  if (!cleaned) return baseUrl;
  try {
    const resolved = new URL(cleaned, `${baseUrl.replace(/\/+$/, "")}/`);
    if (resolved.protocol === "http:" || resolved.protocol === "https:") {
      return resolved.toString();
    }
  } catch {
    // URL inválida
  }
  return baseUrl;
}

function makeTimeoutSignal(ms = 12000) {
  return typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function"
    ? AbortSignal.timeout(ms)
    : undefined;
}

export async function fetchRegionalSellerDirectory(store, cep, fetchImpl = fetch) {
  const sellerNamesById = {};
  try {
    const url = `${store.baseUrl}/api/checkout/pub/regions?country=BRA&postalCode=${encodeURIComponent(cep)}`;
    const resp = await fetchImpl(url, {
      headers: { Accept: "application/json" },
      signal: makeTimeoutSignal(10000),
    });
    if (!resp.ok) return { sellerIds: [], sellerNamesById };
    const payload = await resp.json();
    if (Array.isArray(payload) && payload.length > 0 && Array.isArray(payload[0].sellers)) {
      const sellerIds = [];
      for (const seller of payload[0].sellers) {
        const id = seller && seller.id ? String(seller.id).trim() : "";
        if (!id) continue;
        sellerIds.push(id);
        const name = seller.name ? String(seller.name).trim() : "";
        if (name) {
          sellerNamesById[id] = name;
        }
      }
      return { sellerIds, sellerNamesById };
    }
  } catch {
    // Falha silenciosa e fallback para seller principal "1"
  }
  return { sellerIds: [], sellerNamesById };
}

export async function fetchRegionalSellers(store, cep, fetchImpl = fetch) {
  const { sellerIds } = await fetchRegionalSellerDirectory(store, cep, fetchImpl);
  return sellerIds;
}

const MAX_SIMULATED_SKUS = 8;
const SIMULATION_CONCURRENCY = 8;
const ACTIVE_INGREDIENT_KEY_RE = /princ[ií]pio\s*ativo|subst[aâ]ncia/i;

async function runWithConcurrency(items, limit, worker) {
  const out = new Array(items.length);
  let cursor = 0;
  async function next() {
    while (cursor < items.length) {
      const idx = cursor;
      cursor += 1;
      out[idx] = await worker(items[idx], idx);
    }
  }
  const workers = Array.from({ length: Math.min(limit, items.length) }, () => next());
  await Promise.all(workers);
  return out;
}

export async function searchVtexProducts(store, query, fetchImpl = fetch) {
  const ranges = ["0&_to=49", "0&_to=24"];
  let lastStatus = 0;
  for (let i = 0; i < ranges.length; i += 1) {
    const url = `${store.baseUrl}/api/catalog_system/pub/products/search?ft=${encodeURIComponent(query)}&_from=${ranges[i]}`;
    const resp = await fetchImpl(url, {
      headers: { Accept: "application/json" },
      signal: makeTimeoutSignal(12000),
    });
    if (resp.status === 200 || resp.status === 206) {
      const payload = await resp.json();
      return Array.isArray(payload) ? payload : [];
    }
    lastStatus = resp.status;
    if (resp.status < 500 && resp.status !== 429) {
      throw new Error(`HTTP ${resp.status} ao consultar ${store.name}`);
    }
    if (i < ranges.length - 1) {
      await new Promise((r) => setTimeout(r, 250));
    }
  }
  throw new Error(`HTTP ${lastStatus} ao consultar ${store.name}`);
}

export async function simulateVtexSku(store, skuId, sellerIds, cep, fetchImpl = fetch, quantity = 1) {
  const batches = sellerIds.includes("1") ? [sellerIds] : [sellerIds, ["1"]];
  let receivedAvailability = false;

  for (const batch of batches) {
    try {
      const resp = await fetchImpl(`${store.baseUrl}/api/checkout/pub/orderForms/simulation`, {
        method: "POST",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
        },
        signal: makeTimeoutSignal(6500),
        body: JSON.stringify({
          items: batch.map((seller) => ({ id: skuId, quantity, seller })),
          postalCode: cep,
          country: "BRA",
        }),
      });
      if (!resp.ok) continue;
      const data = await resp.json();
      if (!Array.isArray(data.items)) continue;
      receivedAvailability = true;
      const offers = [];
      for (const item of data.items || []) {
        const sellingPrice = Number(item.sellingPrice || 0);
        if (item.availability === "available" && Number.isFinite(sellingPrice) && sellingPrice > 0 &&
            (item.quantity == null || Number(item.quantity) >= quantity)) {
          offers.push({
            price: Number((sellingPrice / 100).toFixed(2)),
            seller: String(item.seller || "1"),
          });
        }
      }
      if (offers.length > 0) return offers;
    } catch {
      // Tenta próximo batch
    }
  }
  return receivedAvailability ? [] : null;
}

function extractCatalogOffers(skuItem, quantity) {
  const offers = [];
  for (const seller of skuItem?.sellers || []) {
    const offer = seller?.commertialOffer || {};
    const price = Number(offer.Price || 0);
    if (Number(offer.AvailableQuantity || 0) >= quantity && Number.isFinite(price) && price > 0) {
      offers.push({
        price: Number(price.toFixed(2)),
        seller: String(seller.sellerId || "1"),
      });
    }
  }
  return offers;
}

function buildProductMatchText(product) {
  const pname = String(product?.productName || "");
  const brand = String(product?.brand || "");
  const parts = [pname];
  if (brand && !pname.toLowerCase().includes(brand.toLowerCase())) {
    parts.push(brand);
  }
  if (product && typeof product === "object") {
    for (const [key, val] of Object.entries(product)) {
      if (!ACTIVE_INGREDIENT_KEY_RE.test(key) || val == null) continue;
      const rawValues = Array.isArray(val) ? val : [val];
      const cleaned = rawValues
        .map((v) => String(v || "").replace(/\s*;\s*/g, " + ").trim())
        .filter(Boolean)
        .join(" + ");
      if (cleaned) {
        parts.push(cleaned);
        break;
      }
    }
  }
  return parts.join(" ");
}

function getPrimaryVtexQuery(spec) {
  return String(spec?.browserQuery || spec?.query || "").trim();
}

function getFallbackVtexQueries(spec, primaryQuery) {
  const fallbacks = [];
  const baseQuery = String(spec?.query || "").trim();
  const is1000Mg =
    /\b1000\s*mg\b/i.test(`${spec?.label || ""} ${spec?.dosageMg || ""}`) ||
    String(spec?.dosageMg || "").trim() === "1000";
  if (is1000Mg && baseQuery) {
    fallbacks.push(`${baseQuery} 1g`);
  }
  const noGotas = primaryQuery.replace(/\bgotas\b/gi, "").replace(/\s+/g, " ").trim();
  if (noGotas && noGotas !== primaryQuery) {
    fallbacks.push(noGotas);
  }
  if (baseQuery && baseQuery !== primaryQuery) {
    fallbacks.push(baseQuery);
  }
  return [...new Set(fallbacks.filter((q) => q && q !== primaryQuery))];
}

function collectMatchingCandidates(products, spec) {
  const candidates = [];
  const seenSkuIds = new Set();
  for (const product of products || []) {
    const pname = String(product.productName || "");
    const matchText = buildProductMatchText(product);
    const items = Array.isArray(product.items) ? product.items : [];
    for (const skuItem of items) {
      const skuName = String(skuItem?.nameComplete || skuItem?.name || "");
      const combinedText = `${matchText} ${skuName}`;
      if (!matchesSpec(combinedText, spec)) continue;
      const skuId = String(skuItem?.itemId || "");
      if (!skuId || seenSkuIds.has(skuId)) continue;
      seenSkuIds.add(skuId);
      const catalogOffers = extractCatalogOffers(skuItem, Number(spec.quantity || 1));
      const minCatalogPrice =
        catalogOffers.length > 0
          ? catalogOffers.reduce((m, c) => (c.price < m ? c.price : m), Infinity)
          : Infinity;
      candidates.push({
        product,
        pname: skuName && !matchesSpec(matchText, spec) ? `${pname} ${skuName}` : pname,
        skuItem,
        skuId,
        catalogOffers,
        minCatalogPrice,
        explicitDosage: hasExplicitDosageMatch(combinedText, spec),
      });
    }
  }
  const explicitOnly = candidates.filter((c) => c.explicitDosage);
  return explicitOnly.length > 0 ? explicitOnly : candidates;
}

export async function findCheapestInVtexStore(store, medications, rawCep, fetchImpl = fetch) {
  const cep = normalizeCep(rawCep);
  const catalogCache = new Map();
  const simulationCache = new Map();
  let searchErrors = 0;

  const fetchQueryCached = (query) => {
    if (catalogCache.has(query)) return catalogCache.get(query);
    const pending = searchVtexProducts(store, query, fetchImpl).catch(() => {
      searchErrors += 1;
      return [];
    });
    catalogCache.set(query, pending);
    return pending;
  };

  const primaryQueries = [...new Set(medications.map(getPrimaryVtexQuery).filter(Boolean))];
  const [sellerDir] = await Promise.all([
    fetchRegionalSellerDirectory(store, cep, fetchImpl),
    runWithConcurrency(primaryQueries, 5, fetchQueryCached),
  ]);
  const { sellerIds: regionalSellers, sellerNamesById } = sellerDir;

  if (primaryQueries.length > 0 && searchErrors === primaryQueries.length) {
    throw new Error(`Falha ao consultar catálogo online de ${store.name}`);
  }

  const sellerIds = ["1", ...regionalSellers.slice(0, 5).filter((s) => s !== "1")];
  const results = {};

  await runWithConcurrency(medications, 4, async (spec) => {
    const simulateBest = async (candidates) => {
      if (candidates.length === 0) return null;
      candidates.sort((a, b) => a.minCatalogPrice - b.minCatalogPrice);
      for (let offset = 0; offset < candidates.length; offset += MAX_SIMULATED_SKUS) {
        const batch = candidates.slice(offset, offset + MAX_SIMULATED_SKUS);
        const simulatedQuotes = await runWithConcurrency(batch, SIMULATION_CONCURRENCY, async (cand) => {
          const quantity = Number(spec.quantity || 1);
          const cacheKey = `${cand.skuId}|${quantity}`;
          if (!simulationCache.has(cacheKey)) {
            simulationCache.set(cacheKey, simulateVtexSku(store, cand.skuId, sellerIds, cep, fetchImpl, quantity));
          }
          const simulated = await simulationCache.get(cacheKey);
          const offers = simulated ?? cand.catalogOffers;
          if (offers.length === 0) return null;

          const minOffer = offers.reduce((min, cur) => (cur.price < min.price ? cur : min));
          const rawLink = cand.product.link || (cand.product.linkText ? `/${cand.product.linkText}/p` : "");
          return {
            store: store.name,
            medicationKey: spec.key,
            productName: cand.pname.replace(/\s+/g, " ").trim(),
            price: minOffer.price,
            seller: minOffer.seller,
            sellerName: sellerNamesById[minOffer.seller] || "",
            source: simulated !== null ? "vtex-simulation" : "vtex-catalog",
            availabilityVerified: simulated !== null,
            url: toAbsUrl(store.baseUrl, rawLink),
          };
        });
        const best = simulatedQuotes.filter(Boolean)
          .reduce((lowest, quote) => (!lowest || quote.price < lowest.price ? quote : lowest), null);
        if (best) return best;
      }
      return null;
    };

    const primaryQuery = getPrimaryVtexQuery(spec);
    let bestQuote = await simulateBest(
      collectMatchingCandidates(await fetchQueryCached(primaryQuery), spec)
    );

    if (!bestQuote) {
      const fallbacks = getFallbackVtexQueries(spec, primaryQuery);
      for (const fbQuery of fallbacks) {
        const fbProducts = await fetchQueryCached(fbQuery);
        bestQuote = await simulateBest(collectMatchingCandidates(fbProducts, spec));
        if (bestQuote) break;
      }
    }

    if (bestQuote) {
      results[spec.key] = bestQuote;
    }
  });

  return results;
}
