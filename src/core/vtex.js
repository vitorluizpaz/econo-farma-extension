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

export async function searchVtexProducts(store, query, fetchImpl = fetch) {
  const url = `${store.baseUrl}/api/catalog_system/pub/products/search?ft=${encodeURIComponent(query)}&_from=0&_to=49`;
  const resp = await fetchImpl(url, {
    headers: { Accept: "application/json" },
    signal: makeTimeoutSignal(12000),
  });
  if (resp.status !== 200 && resp.status !== 206) {
    throw new Error(`VTEX HTTP ${resp.status} em ${store.name}`);
  }
  const payload = await resp.json();
  return Array.isArray(payload) ? payload : [];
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

export async function findCheapestInVtexStore(store, medications, rawCep, fetchImpl = fetch) {
  const cep = normalizeCep(rawCep);
  const regionalSellers = await fetchRegionalSellers(store, cep, fetchImpl);
  const sellerIds = ["1", ...regionalSellers.slice(0, 6).filter((s) => s !== "1")];
  const catalogCache = new Map();
  const results = {};

  for (const spec of medications) {
    if (!catalogCache.has(spec.query)) {
      try {
        catalogCache.set(spec.query, await searchVtexProducts(store, spec.query, fetchImpl));
      } catch {
        catalogCache.set(spec.query, []);
      }
    }

    let bestQuote = null;
    for (const product of catalogCache.get(spec.query)) {
      const pname = String(product.productName || "");
      const brand = String(product.brand || "");
      const matchText =
        brand && !pname.toLowerCase().includes(brand.toLowerCase()) ? `${pname} ${brand}` : pname;

      if (!matchesSpec(matchText, spec)) continue;

      const items = Array.isArray(product.items) ? product.items : [];
      if (items.length === 0) continue;
      const skuId = String(items[0].itemId || "");
      if (!skuId) continue;

      let offers = await simulateVtexSku(store, skuId, sellerIds, cep, fetchImpl);
      if (offers.length === 0) {
        offers = [];
        for (const seller of items[0].sellers || []) {
          const offer = seller.commertialOffer || {};
          const price = Number(offer.Price || 0);
          if (Number(offer.AvailableQuantity || 0) > 0 && price > 0) {
            offers.push({
              price: Number(price.toFixed(2)),
              seller: String(seller.sellerId || "1"),
            });
          }
        }
      }
      if (offers.length === 0) continue;

      const minOffer = offers.reduce((min, cur) => (cur.price < min.price ? cur : min));
      const rawLink =
        product.link || (product.linkText ? `/${product.linkText}/p` : "");
      const candidate = {
        store: store.name,
        medicationKey: spec.key,
        productName: pname.replace(/\s+/g, " ").trim(),
        price: minOffer.price,
        seller: minOffer.seller,
        url: toAbsUrl(store.baseUrl, rawLink),
      };
      if (!bestQuote || candidate.price < bestQuote.price) {
        bestQuote = candidate;
      }
    }

    if (bestQuote) {
      results[spec.key] = bestQuote;
    }
  }

  return results;
}
