/** Cálculo de menor preço por medicamento, totais por farmácia e compra combinada. */

export function isValidQuote(quote) {
  return Boolean(quote) && Number.isFinite(Number(quote.price)) && Number(quote.price) > 0;
}

export function summarizeQuotes(medications, quotesByStore) {
  const activeMeds = (medications || []).filter(
    (m) => m && m.enabled !== false && Number.isSafeInteger(Number(m.quantity)) && Number(m.quantity) > 0
  );

  const bestPerMed = {};
  for (const spec of activeMeds) {
    const candidates = [];
    for (const storeQuotes of Object.values(quotesByStore || {})) {
      const q = storeQuotes ? storeQuotes[spec.key] : null;
      if (isValidQuote(q)) {
        candidates.push({ ...q, price: Number(q.price) });
      }
    }
    bestPerMed[spec.key] = candidates.length
      ? candidates.reduce((best, cur) => (cur.price < best.price ? cur : best))
      : null;
  }

  const storeTotals = {};
  for (const [storeName, storeQuotes] of Object.entries(quotesByStore || {})) {
    const missing = [];
    let total = 0;
    for (const spec of activeMeds) {
      const qty = Number(spec.quantity || 0);
      const quote = storeQuotes ? storeQuotes[spec.key] : null;
      if (!isValidQuote(quote)) {
        missing.push(spec.label);
      } else {
        total += Number(quote.price) * qty;
      }
    }
    storeTotals[storeName] = {
      total: Number(total.toFixed(2)),
      complete: activeMeds.length > 0 && missing.length === 0,
      missing,
    };
  }

  const optimalTotal = Number(
    activeMeds
      .reduce((acc, spec) => {
        const best = bestPerMed[spec.key];
        return best ? acc + best.price * Number(spec.quantity || 0) : acc;
      }, 0)
      .toFixed(2)
  );

  const completeTotals = Object.values(storeTotals)
    .filter((info) => info.complete)
    .map((info) => info.total);

  const bestSingleTotal = completeTotals.length ? Math.min(...completeTotals) : null;
  const worstSingleTotal = completeTotals.length ? Math.max(...completeTotals) : null;

  return {
    activeMeds,
    bestPerMed,
    storeTotals,
    optimalTotal,
    bestSingleTotal,
    worstSingleTotal,
    savingsVsBestSingle:
      bestSingleTotal != null ? Number((bestSingleTotal - optimalTotal).toFixed(2)) : null,
    savingsVsWorst:
      worstSingleTotal != null ? Number((worstSingleTotal - optimalTotal).toFixed(2)) : null,
  };
}
