/** Cliente VTEX regional usando fetch nativo (extensão Chrome e testes em Node). */

import { matchesSpec, normalizeCep } from "./matching.js";

function toAbsUrl(baseUrl, rawLink) {
  if (!rawLink) return baseUrl;
  try {
    return new URL(rawLink.replace(/^\/+/, ""), `${baseUrl.replace(/\/+$/, "")}/`).toString();
  } catch {
    return baseUrl;
  }
}

function makeTimeoutSignal(ms = 12000) {
  return typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function"
    ? AbortSignal.timeout(ms)
    : undefined;
}

export async function fetchRegionalSellers(store, cep, fetchImpl = fetch) {
  try {
    const url = `${store.baseUrl}/api/checkout/pub/regions?country=BRA&postalCode=${encodeURIComponent(cep)}`;
    const resp = await fetchImpl(url, {
      headers: { Accept: "application/json" },
      signal: makeTimeoutSignal(10000),
    });
    if (!resp.ok) return [];
    const payload = await resp.json();
    if (Array.isArray(payload) && payload.length > 0 && Array.isArray(payload[0].sellers)) {
      return payload[0].sellers.map((s) => s && s.id).filter(Boolean);
    }
  } catch {
    // Falha silenciosa e fallback para seller principal "1"
  }
  return [];
}

const MAX_SIMULATED_SKUS = 10;
const SIMULATION_CONCURRENCY = 4;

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
      throw new Error(`VTEX HTTP ${resp.status} em ${store.name}`);
    }
    if (i < ranges.length - 1) {
      await new Promise((r) => setTimeout(r, 250));
    }
  }
  throw new Error(`VTEX HTTP ${lastStatus} em ${store.name}`);
}

export async function simulateVtexSku(store, skuId, sellerIds, cep, fetchImpl = fetch) {
  const isOnlyDefault = sellerIds.length === 1 && sellerIds[0] === "1";
  const batches = isOnlyDefault ? [sellerIds] : [sellerIds, ["1"]];

  for (const batch of batches) {
    try {
      const resp = await fetchImpl(`${store.baseUrl}/api/checkout/pub/orderForms/simulation`, {
        method: "POST",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
        },
        signal: makeTimeoutSignal(10000),
        body: JSON.stringify({
          items: batch.map((seller) => ({ id: skuId, quantity: 1, seller })),
          postalCode: cep,
          country: "BRA",
        }),
      });
      if (!resp.ok) continue;
      const data = await resp.json();
      const offers = [];
      for (const item of data.items || []) {
        const sellingPrice = Number(item.sellingPrice || 0);
        if (item.availability === "available" && sellingPrice > 0) {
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
  return [];
}

function extractCatalogOffers(skuItem) {
  const offers = [];
  for (const seller of skuItem?.sellers || []) {
    const offer = seller?.commertialOffer || {};
    const price = Number(offer.Price || 0);
    if (Number(offer.AvailableQuantity || 0) > 0 && price > 0) {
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
  const activeField =
    product?.["Princípio ativo"] ||
    product?.["Princípio Ativo"] ||
    product?.["Principio Ativo"] ||
    product?.["Substância Ativa"];
  if (Array.isArray(activeField) && activeField.length > 0) {
    parts.push(activeField.map((v) => String(v || "").trim()).filter(Boolean).join(" + "));
  } else if (typeof activeField === "string" && activeField.trim()) {
    parts.push(activeField.trim());
  }
  return parts.join(" ");
}

export async function findCheapestInVtexStore(store, medications, rawCep, fetchImpl = fetch) {
  const cep = normalizeCep(rawCep);
  const regionalSellers = await fetchRegionalSellers(store, cep, fetchImpl);
  const sellerIds = ["1", ...regionalSellers.slice(0, 6).filter((s) => s !== "1")];
  const catalogCache = new Map();
  const uniqueQueries = [...new Set(medications.map((m) => m.query).filter(Boolean))];
  let searchErrors = 0;

  await runWithConcurrency(uniqueQueries, 4, async (query) => {
    try {
      catalogCache.set(query, await searchVtexProducts(store, query, fetchImpl));
    } catch {
      searchErrors += 1;
      catalogCache.set(query, []);
    }
  });

  if (uniqueQueries.length > 0 && searchErrors === uniqueQueries.length) {
    throw new Error(`Falha ao consultar catálogo VTEX em ${store.name}`);
  }

  const results = {};

  for (const spec of medications) {
    const candidates = [];
    for (const product of catalogCache.get(spec.query) || []) {
      const pname = String(product.productName || "");
      const matchText = buildProductMatchText(product);

      if (!matchesSpec(matchText, spec)) continue;

      const items = Array.isArray(product.items) ? product.items : [];
      for (const skuItem of items) {
        const skuId = String(skuItem?.itemId || "");
        if (!skuId) continue;
        const catalogOffers = extractCatalogOffers(skuItem);
        const minCatalogPrice =
          catalogOffers.length > 0
            ? catalogOffers.reduce((m, c) => (c.price < m ? c.price : m), Infinity)
            : Infinity;
        candidates.push({
          product,
          pname,
          skuItem,
          skuId,
          catalogOffers,
          minCatalogPrice,
        });
      }
    }

    candidates.sort((a, b) => a.minCatalogPrice - b.minCatalogPrice);
    const toSimulate = candidates.slice(0, MAX_SIMULATED_SKUS);

    const simulatedQuotes = await runWithConcurrency(
      toSimulate,
      SIMULATION_CONCURRENCY,
      async (cand) => {
        let offers = await simulateVtexSku(store, cand.skuId, sellerIds, cep, fetchImpl);
        if (offers.length === 0) {
          offers = cand.catalogOffers;
        }
        if (offers.length === 0) return null;

        const minOffer = offers.reduce((min, cur) => (cur.price < min.price ? cur : min));
        const rawLink =
          cand.product.link || (cand.product.linkText ? `/${cand.product.linkText}/p` : "");
        return {
          store: store.name,
          medicationKey: spec.key,
          productName: cand.pname.replace(/\s+/g, " ").trim(),
          price: minOffer.price,
          seller: minOffer.seller,
          url: toAbsUrl(store.baseUrl, rawLink),
        };
      }
    );

    const bestQuote = simulatedQuotes
      .filter(Boolean)
      .reduce((best, cur) => (!best || cur.price < best.price ? cur : best), null);

    if (bestQuote) {
      results[spec.key] = bestQuote;
    }
  }

  return results;
}
