/** Gerador de relatório HTML comparativo remédio a remédio com marcação SUS. */

import { formatCep } from "./matching.js";
import { isValidQuote, summarizeQuotes } from "./summary.js";
import { classifyMedicationSus, resolveRemumeMunicipality } from "./sus_catalog.js";

export function formatBrl(value) {
  const num = Number(value || 0);
  const fixed = num.toFixed(2);
  const [intPart, decPart] = fixed.split(".");
  const grouped = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return `R$ ${grouped},${decPart}`;
}

export function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function safeUrl(rawUrl) {
  try {
    const parsed = new URL(String(rawUrl || "").trim());
    if ((parsed.protocol === "http:" || parsed.protocol === "https:") && parsed.host) {
      return escapeHtml(parsed.toString());
    }
  } catch {
    // URL inválida
  }
  return "#";
}

function isCheapest(quote, best) {
  return Boolean(best) && Math.abs(Number(quote.price) - Number(best.price)) < 1e-9;
}

function bestSingleStore(storeTotals) {
  const complete = Object.entries(storeTotals).filter(([, info]) => info.complete);
  if (complete.length === 0) return [null, null];
  return complete.reduce((best, cur) => (cur[1].total < best[1].total ? cur : best));
}

function groupOptimalPlan(activeMeds, bestPerMed) {
  const grouped = {};
  for (const spec of activeMeds) {
    const best = bestPerMed[spec.key];
    if (!best) continue;
    if (!grouped[best.store]) grouped[best.store] = [];
    grouped[best.store].push({ spec, qty: Number(spec.quantity || 1), quote: best });
  }
  return grouped;
}

function resolveSus(spec, cep = "") {
  return classifyMedicationSus(spec, cep ? { cep } : undefined);
}

function susFilterBucket(spec, cep = "") {
  const sus = resolveSus(spec, cep);
  if (sus.inAltoCusto) return "alto_custo";
  if (sus.inSus || sus.inRename) return "basico";
  return "none";
}

function cleanSellerLabel(rawName, sellerId) {
  const cleaned = String(rawName || "")
    .replace(/\s*-\s*\d{11,14}\s*-\s*/g, " • ")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return sellerId ? String(sellerId) : "";
  return cleaned;
}

function formatQuoteSource(quote) {
  if (!quote) return "";
  if (quote.seller === "browser-pbm") {
    return "Página do site (sessão/PBM)";
  }
  const sellerId = String(quote.seller || "").trim();
  const sellerLabel = cleanSellerLabel(quote.sellerName, sellerId);
  if (quote.availabilityVerified === false || quote.source === "vtex-catalog") {
    return sellerLabel && sellerLabel !== "1"
      ? `Catálogo online • ${sellerLabel}`
      : "Catálogo online";
  }
  if (sellerLabel && sellerLabel !== "1") {
    return `CEP • filial ${sellerLabel}`;
  }
  return "CEP • loja online";
}

function inferStoreChannelLabel(storeQuotes) {
  const quotes = Object.values(storeQuotes || {}).filter(isValidQuote);
  if (quotes.length === 0) return "";
  if (quotes.some((q) => q.seller === "browser-pbm")) return "Aba PBM";
  return "Sem PBM";
}

function renderSusBadge(spec, showDetail = false, cep = "") {
  const sus = resolveSus(spec, cep);
  const cls = sus.inAltoCusto
    ? "tag tag--sus-high"
    : sus.inSus
      ? sus.status === "exact"
        ? "tag tag--sus-exact"
        : "tag tag--sus-variant"
      : "tag tag--sus-none";
  const badge = `<span class="${cls}" title="${escapeHtml(sus.detail)}">${escapeHtml(sus.badge)}</span>`;
  const fpBadge = sus.inFarmaciaPopular
    ? `<span class="${sus.farmaciaPopularStatus === "exact" ? "tag tag--fp" : "tag tag--fp-warn"}" title="${escapeHtml(sus.farmaciaPopularDetail)}">${escapeHtml(sus.farmaciaPopularBadge)}</span>`
    : "";
  const remumeBadge =
    sus.inRemume && (!sus.inSus || sus.remumeStatus === "city")
      ? `<span class="${sus.remumeStatus === "city" ? "tag tag--remume" : "tag tag--remume-soft"}" title="${escapeHtml(sus.remumeDetail)}">${escapeHtml(sus.remumeBadge)}</span>`
      : "";
  if (showDetail && (sus.inSus || sus.inFarmaciaPopular || sus.inRemume)) {
    const parts = [sus.detail];
    if (sus.inFarmaciaPopular && sus.farmaciaPopularDetail && sus.farmaciaPopularDetail !== sus.detail) {
      parts.push(sus.farmaciaPopularDetail);
    }
    if (sus.inRemume && sus.remumeDetail && !parts.includes(sus.remumeDetail)) {
      parts.push(sus.remumeDetail);
    }
    return `${badge}${fpBadge}${remumeBadge}<div class="sus-detail">${escapeHtml(parts.join(" "))}</div>`;
  }
  return `${badge}${fpBadge}${remumeBadge}`;
}

function renderKpiStrip(activeMeds, summary, optimalPlan) {
  const coveredCount = activeMeds.filter((m) => summary.bestPerMed[m.key] != null).length;
  const [bestSingleName, bestSingleInfo] = bestSingleStore(summary.storeTotals);
  const savingsWorst = summary.savingsVsWorst;
  const savingsSingle = summary.savingsVsBestSingle;
  const worstTotal = savingsWorst != null ? summary.optimalTotal + savingsWorst : null;

  const singleValue = bestSingleName ? formatBrl(bestSingleInfo.total) : "—";
  const singleHint = bestSingleName
    ? escapeHtml(bestSingleName)
    : "Nenhuma farmácia cobriu todos os itens";

  let savingsValue = formatBrl(0);
  let savingsBadge = "";
  let savingsHint = "Sem diferença entre loja única e combinada";
  if (savingsWorst != null && savingsWorst > 0 && worstTotal && worstTotal > 0) {
    const pct = ((savingsWorst / worstTotal) * 100).toFixed(0);
    savingsValue = formatBrl(savingsWorst);
    savingsBadge = `<span class="kpi-delta">-${pct}%</span>`;
    savingsHint =
      savingsSingle != null && savingsSingle > 0
        ? `vs. mais cara (${formatBrl(savingsSingle)} vs. melhor única)`
        : "abaixo da opção mais cara";
  } else if (savingsSingle != null && savingsSingle > 0) {
    savingsValue = formatBrl(savingsSingle);
    savingsHint = "economizado dividindo entre redes";
  }

  const storesInPlan = Object.entries(optimalPlan);
  const splitValue =
    storesInPlan.length > 0
      ? `${storesInPlan.length} ${storesInPlan.length === 1 ? "rede" : "redes"}`
      : "—";
  const splitHint =
    storesInPlan.length > 0
      ? storesInPlan.map(([store, items]) => `${escapeHtml(store)} (${items.length})`).join(" · ")
      : "Nenhum item encontrado";

  return `
  <section class="kpi-strip" aria-label="Resumo da cotação">
    <article class="kpi-cell kpi-cell--primary">
      <div class="kpi-head">
        <span class="kpi-dot" aria-hidden="true"></span>
        <span class="kpi-label">${coveredCount === activeMeds.length ? "Melhor Compra Combinada" : "Subtotal dos Itens Encontrados"}</span>
      </div>
      <strong class="kpi-value">${coveredCount > 0 ? formatBrl(summary.optimalTotal) : "—"}</strong>
      <span class="kpi-hint">${coveredCount} de ${activeMeds.length} itens cotados</span>
    </article>
    <article class="kpi-cell">
      <span class="kpi-label">Melhor Farmácia Única</span>
      <strong class="kpi-value">${singleValue}</strong>
      <span class="kpi-hint">${singleHint}</span>
    </article>
    <article class="kpi-cell">
      <span class="kpi-label">Economia estimada</span>
      <div class="kpi-value-row">
        <strong class="kpi-value">${savingsValue}</strong>
        ${savingsBadge}
      </div>
      <span class="kpi-hint">${escapeHtml(savingsHint)}</span>
    </article>
    <article class="kpi-cell">
      <span class="kpi-label">Roteiro Otimizado</span>
      <strong class="kpi-value">${splitValue}</strong>
      <span class="kpi-hint">${splitHint}</span>
    </article>
  </section>`;
}

function renderMatrixCell(quote, best, spec, qty) {
  if (!quote) {
    return '<td class="cell cell--empty"><span class="empty-dash" aria-hidden="true">—</span><span class="empty-label">Não encontrado na consulta</span></td>';
  }
  const winner = isCheapest(quote, best);
  const subtotal = quote.price * qty;
  const cellClass = winner ? "cell cell--winner" : "cell";

  let deltaHtml = "";
  if (winner) {
    deltaHtml = '<span class="tag tag--win">Menor preço</span>';
  } else if (best && best.price > 0) {
    const diff = (quote.price - best.price) * qty;
    const pct = (((quote.price - best.price) / best.price) * 100).toFixed(0);
    deltaHtml = `<span class="delta">+${formatBrl(diff)} (${pct}%)</span>`;
  }

  const unitNote = qty > 1 ? `<div class="unit-note">${formatBrl(quote.price)} por embalagem</div>` : "";
  const description = escapeHtml(describePurchase(spec, qty, quote.productName));
  const sourceText = formatQuoteSource(quote);
  const href = safeUrl(quote.url);

  return `
  <td class="${cellClass}">
    <div class="cell-top">
      <span class="price">${formatBrl(subtotal)}</span>
      ${deltaHtml}
    </div>
    <div class="prod-name" title="${description}">${description}</div>
    ${unitNote}
    ${quote.availabilityVerified === false ? '<span class="tag tag--warn">Estoque regional não confirmado</span>' : ""}
    ${sourceText ? `<div class="source-note" title="Origem da coleta">${escapeHtml(sourceText)}</div>` : ""}
    <a class="offer-link" href="${href}" target="_blank" rel="noopener noreferrer">Abrir oferta ↗</a>
  </td>`;
}

function isLiquidSpec(spec) {
  return Boolean(
    spec?.expectedVolumeMl != null ||
      spec?.packUnit === "ml" ||
      spec?.packUnit === "frasco" ||
      /\/\s*(?:\d+(?:[.,]\d+)?\s*)?ml\b|\bfrascos?\b/i.test(`${spec?.dosageMg || ""} ${spec?.label || ""}`)
  );
}

function formatPackQty(spec, qty) {
  if (spec.packUnit === "dose") return `${qty} ${qty === 1 ? "embalagem" : "embalagens"}`;
  if (isLiquidSpec(spec)) {
    if (/\b(?:ampolas?|seringas?|bisnagas?|tubos?|flaconetes?|sprays?)\b/i.test(spec.label || "")) {
      return `${qty} ${qty === 1 ? "embalagem" : "embalagens"}`;
    }
    return `${qty} ${qty === 1 ? "frasco" : "frascos"}`;
  }
  return `${qty} ${qty === 1 ? "caixa" : "caixas"}`;
}

function describePurchase(spec, qty, productName) {
  const name = String(productName || "").trim() || spec.label;
  return `${formatPackQty(spec, qty)} de ${name}`;
}

function renderMatrixTable(activeMeds, quotesByStore, summary, storeDistances = {}, cep = "") {
  const storeNames = Object.keys(quotesByStore || {});
  const [bestSingleName] = bestSingleStore(summary.storeTotals);
  const headerCols = storeNames
    .map((s) => {
      const dist = storeDistances?.[s];
      const channel = inferStoreChannelLabel(quotesByStore[s]);
      const subParts = [channel, dist ? `~${dist}` : ""].filter(Boolean).join(" · ");
      return `<th scope="col">${escapeHtml(s)}${subParts ? `<span class="th-dist">${escapeHtml(subParts)}</span>` : ""}</th>`;
    })
    .join("");

  const bodyRows = activeMeds
    .map((spec) => {
      const qty = Number(spec.quantity || 1);
      const best = summary.bestPerMed[spec.key];
      const storeCells = storeNames
        .map((store) => renderMatrixCell(quotesByStore[store]?.[spec.key], best, spec, qty))
        .join("");

      const bestCol = best
        ? `<td class="cell cell--best-summary">
            <strong class="best-summary-price">${formatBrl(best.price * qty)}</strong>
            <div class="unit-note">${escapeHtml(describePurchase(spec, qty))}</div>
            <span class="best-summary-store">${escapeHtml(best.store)}</span>
          </td>`
        : '<td class="cell cell--empty"><span class="empty-dash">—</span></td>';

      const packQtyLabel = formatPackQty(spec, qty);
      const sus = resolveSus(spec, cep);
      const inFp = sus.inFarmaciaPopular ? "1" : "0";
      const inRemume = sus.inRemume ? "1" : "0";
      return `
      <tr data-med-row data-med-name="${escapeHtml(spec.label.toLowerCase())}" data-sus-status="${susFilterBucket(spec, cep)}" data-fp="${inFp}" data-remume="${inRemume}">
        <th scope="row" class="sticky-col med-col">
          <div class="med-title">${escapeHtml(spec.label)}</div>
          <div class="med-pills">
            <span class="qty-pill">${packQtyLabel}</span>
            ${renderSusBadge(spec, false, cep)}
          </div>
        </th>
        ${storeCells}
        ${bestCol}
      </tr>`;
    })
    .join("");

  const footerCells = storeNames
    .map((storeName) => {
      const info = summary.storeTotals[storeName];
      const isBestSingle = storeName === bestSingleName;
      const footClass = isBestSingle ? "foot-cell foot-cell--winner" : "foot-cell";
      let badge;
      if (info.complete) {
        badge = isBestSingle
          ? '<span class="tag tag--win">Melhor loja única</span>'
          : '<span class="tag tag--ok">Cesta completa</span>';
      } else {
        const missingCount = info.missing.length;
        badge = `<span class="tag tag--warn" title="${escapeHtml(info.missing.join(", "))}">Faltam ${missingCount} ${missingCount === 1 ? "item" : "itens"}</span>`;
      }
      return `<td class="${footClass}"><div class="foot-total">${formatBrl(info.total)}</div>${badge}</td>`;
    })
    .join("");

  return `
  <section id="sec-tabela" class="section-block">
    <div class="section-head">
      <div>
        <h2>Comparativo por Farmácia</h2>
        <p class="section-sub">Subtotais pela quantidade informada. Valores em verde indicam o menor preço de cada item.</p>
      </div>
      <div class="toolbar no-print">
        <input id="med-filter" class="filter-input" type="search" placeholder="Buscar medicamento..." aria-label="Filtrar medicamento">
        <select id="sus-filter" class="filter-select" aria-label="Filtrar por disponibilidade no SUS">
          <option value="all">Todos os itens</option>
          <option value="fp">Farmácia Popular (Gratuito)</option>
          <option value="remume">REMUME Municipal (UBS)</option>
          <option value="sus">Disponíveis no SUS / RENAME</option>
          <option value="alto_custo">Alto Custo (CEAF)</option>
          <option value="none">Fora da base SUS</option>
        </select>
        <button id="print-btn" type="button" class="btn-outline">Imprimir / PDF</button>
      </div>
    </div>
    <div class="table-wrap">
      <table>
        <thead>
          <tr>
            <th scope="col" class="sticky-col">Medicamento</th>
            ${headerCols}
            <th scope="col" class="th-best">Melhor Preço</th>
          </tr>
        </thead>
        <tbody>${bodyRows}</tbody>
        <tfoot>
          <tr>
            <th scope="row" class="sticky-col">Total em 1 farmácia</th>
            ${footerCells}
            <td class="foot-cell foot-cell--optimal">
              <div class="foot-total">${formatBrl(summary.optimalTotal)}</div>
              <span class="tag tag--win">Compra combinada</span>
            </td>
          </tr>
        </tfoot>
      </table>
    </div>
  </section>`;
}

function renderOptimalPlanSection(optimalPlan, optimalTotal) {
  const entries = Object.entries(optimalPlan);
  if (entries.length === 0) return "";

  const planCards = entries
    .map(([storeName, items]) => {
      const subtotal = items.reduce((acc, item) => acc + item.quote.price * item.qty, 0);
      const rows = items
        .map(
          ({ spec, qty, quote }) => `
        <li>
          <div class="plan-item-info">
            <strong>${escapeHtml(describePurchase(spec, qty))}</strong>
            ${quote.productName && quote.productName !== spec.label ? `<div class="plan-product">${escapeHtml(quote.productName)}</div>` : ""}
          </div>
          <div class="plan-right">
            <strong>${formatBrl(quote.price * qty)}</strong>
            <a class="offer-link" href="${safeUrl(quote.url)}" target="_blank" rel="noopener noreferrer">Abrir ↗</a>
          </div>
        </li>`
        )
        .join("");

      return `
      <article class="surface-card plan-card">
        <header class="plan-card-head">
          <div>
            <h3>${escapeHtml(storeName)}</h3>
            <span class="plan-count">${items.length} ${items.length === 1 ? "item" : "itens"}</span>
          </div>
          <strong class="plan-subtotal">${formatBrl(subtotal)}</strong>
        </header>
        <ul class="plan-list">${rows}</ul>
      </article>`;
    })
    .join("");

  return `
  <section id="sec-lista" class="section-block">
    <div class="section-head">
      <div>
        <h2>Onde Comprar Cada Item (Menor Total)</h2>
        <p class="section-sub">Roteiro agrupado por rede para fechar a receita por <strong>${formatBrl(optimalTotal)}</strong>.</p>
      </div>
    </div>
    <div class="plan-grid">${planCards}</div>
  </section>`;
}

function renderSusSection(activeMeds, cep = "") {
  if (activeMeds.length === 0) return "";
  const city = resolveRemumeMunicipality(cep);
  const enriched = activeMeds.map((m) => ({ med: m, sus: resolveSus(m, cep) }));
  const farmaciaPopular = enriched.filter((x) => x.sus.inFarmaciaPopular);
  const remumeItems = enriched.filter((x) => x.sus.inRemume);
  const renameBasico = enriched.filter((x) => x.sus.inSus && !x.sus.inAltoCusto);
  const altoCusto = enriched.filter((x) => x.sus.inAltoCusto);
  const foraRename = enriched.filter((x) => !x.sus.inSus && !x.sus.inRemume);

  const renderGroup = (list, badgeCls, emptyMsg, mode = "sus") =>
    list
      .map(({ med, sus }) => {
        const cls =
          mode === "fp"
            ? sus.farmaciaPopularStatus === "exact"
              ? "tag--fp"
              : "tag--fp-warn"
            : mode === "remume"
              ? sus.remumeStatus === "city"
                ? "tag--remume"
                : "tag--remume-soft"
              : badgeCls;
        const label =
          mode === "fp"
            ? sus.farmaciaPopularBadge
            : mode === "remume"
              ? sus.remumeBadge
              : sus.component;
        const text =
          mode === "fp"
            ? sus.farmaciaPopularDetail
            : mode === "remume"
              ? sus.remumeDetail
              : sus.detail;
        return `
      <li>
        <div class="sus-item-head">
          <strong>${escapeHtml(med.label)}</strong>
          <span class="tag ${cls}">${escapeHtml(label)}</span>
        </div>
        <p>${escapeHtml(text)}</p>
      </li>`;
      })
      .join("") || `<li class="sus-empty">${escapeHtml(emptyMsg)}</li>`;

  const remumeHeading = city ? `REMUME · ${escapeHtml(city.label)}` : "REMUME Municipal (UBS)";
  const remumeSubtitle = city
    ? `Inclui checagem do <strong>Programa Farmácia Popular</strong>, <strong>RENAME 2024</strong> e <strong>REMUME de ${escapeHtml(city.label)}</strong>.`
    : `Inclui checagem do <strong>Programa Farmácia Popular</strong>, <strong>RENAME 2024</strong> e sinalização <strong>REMUME Municipal</strong> por CEP.`;

  return `
  <section id="sec-sus" class="section-block" aria-label="Cobertura no SUS, Farmácia Popular, REMUME e Alto Custo">
    <div class="section-head">
      <div>
        <h2>Disponibilidade Automática: SUS, RENAME e Alto Custo (CEAF) + REMUME</h2>
        <p class="section-sub">${remumeSubtitle} <a class="offer-link" href="https://www.gov.br/saude/pt-br/composicao/sectics/rename" target="_blank" rel="noopener noreferrer">Consultar RENAME oficial ↗</a></p>
      </div>
    </div>
    <div class="sus-grid sus-grid--five">
      <article class="surface-card sus-col sus-col--fp">
        <h3>Farmácia Popular (Gratuito) <span>${farmaciaPopular.length}</span></h3>
        <ul class="sus-list">${renderGroup(farmaciaPopular, "tag--fp", "Nenhum item elegível à Farmácia Popular nesta receita.", "fp")}</ul>
      </article>
      <article class="surface-card sus-col sus-col--remume">
        <h3>${remumeHeading} <span>${remumeItems.length}</span></h3>
        <ul class="sus-list">${renderGroup(remumeItems, "tag--remume", "Nenhum item mapeado na REMUME municipal.", "remume")}</ul>
      </article>
      <article class="surface-card sus-col sus-col--basic">
        <h3>SUS · RENAME Básica <span>${renameBasico.length}</span></h3>
        <ul class="sus-list">${renderGroup(renameBasico, "tag--sus-variant", "Nenhum item na RENAME Básica.")}</ul>
      </article>
      <article class="surface-card sus-col sus-col--high">
        <h3>Alto Custo · CEAF <span>${altoCusto.length}</span></h3>
        <ul class="sus-list">${renderGroup(altoCusto, "tag--sus-high", "Nenhum item no Alto Custo (CEAF).")}</ul>
      </article>
      <article class="surface-card sus-col sus-col--none">
        <h3>Fora da base / não confirmado <span>${foraRename.length}</span></h3>
        <ul class="sus-list">${renderGroup(foraRename, "tag--sus-none", "Todos constam na RENAME, CEAF ou REMUME.")}</ul>
      </article>
    </div>
    <p class="editorial-note">
      <strong>Farmácia Popular, RENAME &amp; REMUME:</strong> nos itens do Programa Farmácia Popular, a retirada gratuita ocorre em farmácias privadas credenciadas com documento, CPF e receita médica válida. A REMUME (Relação Municipal de Medicamentos Essenciais) varia por prefeitura e exige receita/cadastro na rede do SUS do seu município; sempre confirme disponibilidade na UBS antes de alterar qualquer apresentação.
    </p>
  </section>`;
}

function renderMedBreakdown(activeMeds, quotesByStore, summary, cep = "") {
  const storeNames = Object.keys(quotesByStore || {});
  const cards = activeMeds
    .map((spec) => {
      const qty = Number(spec.quantity || 1);
      const best = summary.bestPerMed[spec.key];
      const found = storeNames
        .map((s) => quotesByStore[s]?.[spec.key])
        .filter(Boolean)
        .sort((a, b) => a.price - b.price);
      const missingStores = storeNames.filter((s) => !quotesByStore[s]?.[spec.key]);
      const maxPrice = found.length ? Math.max(...found.map((q) => q.price)) : 0;

      const foundRows = found
        .map((quote) => {
          const subtotal = quote.price * qty;
          const winner = isCheapest(quote, best);
          const widthPct = maxPrice > 0 ? ((quote.price / maxPrice) * 100).toFixed(1) : "100.0";
          const barClass = winner ? "rank-bar rank-bar--win" : "rank-bar";

          let diffTag = "";
          if (winner) {
            diffTag = '<span class="tag tag--win">Menor preço</span>';
          } else if (best && best.price > 0) {
            const diff = (quote.price - best.price) * qty;
            const pct = (((quote.price - best.price) / best.price) * 100).toFixed(0);
            diffTag = `<span class="rank-diff">+${formatBrl(diff)} (${pct}%)</span>`;
          }

          const sourceText = formatQuoteSource(quote);
          const description = escapeHtml(describePurchase(spec, qty, quote.productName));
          return `
          <div class="rank-row">
            <div class="rank-meta">
              <div class="rank-store-line">
                <strong>${escapeHtml(quote.store)}</strong>
                <a href="${safeUrl(quote.url)}" target="_blank" rel="noopener noreferrer" class="offer-link">Abrir ↗</a>
              </div>
              <div class="rank-product" title="${description}">${description}</div>
              ${sourceText ? `<div class="source-note">${escapeHtml(sourceText)}</div>` : ""}
            </div>
            <div class="rank-track" aria-hidden="true">
              <div class="${barClass}" style="width: ${widthPct}%"></div>
            </div>
            <div class="rank-price-col">
              <strong>${formatBrl(subtotal)}</strong>
              ${diffTag}
            </div>
          </div>`;
        })
        .join("");

      const missingFooter =
        missingStores.length > 0
          ? `<div class="med-missing-line">Não encontrado em: ${escapeHtml(missingStores.join(", "))}</div>`
          : "";

      const headerPrice = best
        ? `<div class="med-best-tag"><span class="med-best-val">${formatBrl(best.price * qty)}</span><span class="med-best-store">${escapeHtml(best.store)}</span></div>`
        : '<span class="tag tag--sus-none">Sem oferta</span>';

      const sus = resolveSus(spec, cep);
      const inFp = sus.inFarmaciaPopular ? "1" : "0";
      const inRemume = sus.inRemume ? "1" : "0";
      return `
      <article class="surface-card med-card" data-med-row data-med-name="${escapeHtml(spec.label.toLowerCase())}" data-sus-status="${susFilterBucket(spec, cep)}" data-fp="${inFp}" data-remume="${inRemume}">
        <header class="med-card-header">
          <div>
            <h3>${escapeHtml(spec.label)}</h3>
            <div class="med-pills">
              <span class="qty-pill">${formatPackQty(spec, qty)}</span>
              ${renderSusBadge(spec, true, cep)}
            </div>
          </div>
          ${headerPrice}
        </header>
        <div class="rank-list">${foundRows || '<div class="med-missing-line">Nenhuma oferta encontrada nas farmácias selecionadas.</div>'}</div>
        ${missingFooter}
      </article>`;
    })
    .join("");

  return `
  <section id="sec-detalhes" class="section-block">
    <div class="section-head">
      <div>
        <h2>Ranking por Medicamento</h2>
        <p class="section-sub">Comparação ordenada do menor para o maior preço encontrado.</p>
      </div>
    </div>
    <div class="med-grid">${cards}</div>
  </section>`;
}

// Brand symbol from the manual (01 Logo): 24 x 24 grid, corner radius 6, cross 6 x 14.
const BRAND_SYMBOL_SVG =
  '<svg class="brand-symbol" viewBox="0 0 24 24" aria-hidden="true" focusable="false">' +
  '<rect class="brand-symbol__square" width="24" height="24" rx="6"/>' +
  '<path class="brand-symbol__cross" d="M9 5h6v4h4v6h-4v4H9v-4H5V9h4z"/>' +
  "</svg>";

// The exported HTML must work alone, so it cannot load src/assets/brand.css.
// Keep the --ef-* tokens equal to src/assets/brand.css. A unit test compares them.
export const REPORT_CSS = `
  :root {
    --ef-verde: #157A4F;
    --ef-verde-hover: #0F6640;
    --ef-tinta: #0B1A14;
    --ef-papel: #FAFAF7;
    --ef-menta: #EAF4EE;
    --ef-branco: #FFFFFF;
    --ef-texto-2: #4A5550;
    --ef-legenda: #6B756F;
    --ef-nota: #8A938E;
    --ef-controle: #B8BDB9;
    --ef-borda: #DFE0DB;
    --ef-divisor: #ECEDE9;
    --ef-trilho: #F1F2EE;
    --ef-erro: #B3261E;
    --ef-fonte: "Geist", system-ui, -apple-system, "Segoe UI", Roboto, Arial, sans-serif;
    --ef-raio-selo: 6px;
    --ef-raio-campo: 9px;
    --ef-raio-botao-l: 12px;
    --ef-raio-cartao: 16px;
    --ef-sombra-janela: 0 8px 24px rgba(11, 26, 20, 0.12);

    --bg: var(--ef-papel);
    --surface: var(--ef-branco);
    --surface-subtle: var(--ef-papel);
    --ink: var(--ef-tinta);
    --ink-soft: var(--ef-texto-2);
    --ink-muted: var(--ef-legenda);
    --hairline: var(--ef-borda);
    --hairline-strong: var(--ef-controle);
    --emerald: var(--ef-verde);
    --emerald-deep: var(--ef-verde);
    --emerald-tint: var(--ef-menta);
    --radius: var(--ef-raio-cartao);
  }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    font-family: var(--ef-fonte);
    background: var(--bg);
    color: var(--ink);
    font-size: 15px;
    line-height: 1.5;
    -webkit-font-smoothing: antialiased;
  }
  .container { max-width: 1320px; margin: 0 auto; padding: 28px 24px 64px; }

  .brand-symbol { width: 24px; height: 24px; flex-shrink: 0; }
  .brand-symbol__square { fill: var(--ef-verde); }
  .brand-symbol__cross { fill: var(--ef-branco); }
  /* The extension page shows the logo in its top bar. The exported file and the PDF show it here. */
  .report-brand {
    display: none;
    align-items: center;
    gap: 8px;
    margin-bottom: 14px;
    font-size: 18px;
    font-weight: 600;
    letter-spacing: -0.04em;
    line-height: 1;
  }
  .is-export .report-brand { display: flex; }

  .report-header {
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    align-items: flex-end;
    gap: 16px;
    padding-bottom: 20px;
    margin-bottom: 20px;
    border-bottom: 1px solid var(--ef-tinta);
  }
  .report-kicker {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: 13px;
    font-weight: 500;
    color: var(--ef-verde);
    margin-bottom: 6px;
  }
  .report-header h1 {
    margin: 0;
    font-size: clamp(28px, 3.2vw, 40px);
    font-weight: 600;
    letter-spacing: -0.035em;
    line-height: 1.1;
    color: var(--ink);
  }
  .meta-pills {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }
  .meta-pill {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 4px 10px;
    border-radius: var(--ef-raio-selo);
    background: var(--surface);
    border: 1px solid var(--hairline);
    font-size: 12px;
    color: var(--ink-soft);
    font-variant-numeric: tabular-nums;
  }
  .meta-pill strong { color: var(--ink); font-weight: 500; }

  .kpi-strip {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    background: var(--surface);
    border: 1px solid var(--hairline);
    border-radius: var(--radius);
    overflow: hidden;
    margin-bottom: 18px;
  }
  .kpi-cell {
    padding: 18px 20px;
    border-right: 1px solid var(--ef-divisor);
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .kpi-cell:last-child { border-right: none; }
  /* The only full-green block of the page (04 Componentes, Resumo e economia). */
  .kpi-cell--primary {
    background: var(--ef-verde);
    color: var(--ef-branco);
    border-right-color: var(--ef-verde);
  }
  .kpi-head { display: flex; align-items: center; gap: 6px; }
  .kpi-dot {
    width: 7px;
    height: 7px;
    border-radius: 999px;
    background: var(--ef-menta);
    flex-shrink: 0;
  }
  .kpi-label { font-size: 13px; font-weight: 500; color: var(--ink-soft); }
  .kpi-value-row { display: flex; align-items: baseline; gap: 8px; flex-wrap: wrap; }
  .kpi-value {
    font-size: 28px;
    font-weight: 600;
    letter-spacing: -0.02em;
    color: var(--ink);
    font-variant-numeric: tabular-nums;
    line-height: 1.15;
  }
  .kpi-cell--primary .kpi-value { color: var(--ef-branco); }
  .kpi-cell--primary .kpi-label,
  .kpi-cell--primary .kpi-hint { color: var(--ef-menta); }
  .kpi-delta {
    font-size: 12px;
    font-weight: 500;
    color: var(--ef-verde);
    background: var(--ef-menta);
    padding: 1px 7px;
    border-radius: var(--ef-raio-selo);
    font-variant-numeric: tabular-nums;
  }
  .kpi-hint { font-size: 13px; color: var(--ink-soft); }

  .notice-banner {
    margin: 0 0 18px;
    padding: 10px 14px;
    border-radius: var(--ef-raio-campo);
    background: var(--ef-trilho);
    font-size: 13px;
    color: var(--ink-soft);
  }
  .notice-banner strong { color: var(--ink); font-weight: 500; }
  .notice-banner--warn {
    background: var(--surface);
    border: 1px solid var(--ef-controle);
    border-left: 3px solid var(--ef-nota);
    color: var(--ink);
  }

  .section-block { margin-top: 32px; }
  .section-head {
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    align-items: flex-end;
    gap: 12px;
    margin-bottom: 12px;
  }
  .section-head h2 {
    margin: 0;
    font-size: 20px;
    font-weight: 600;
    letter-spacing: -0.02em;
  }
  .section-sub { margin: 4px 0 0; font-size: 14px; color: var(--ink-soft); }
  .section-sub strong { color: var(--ink); font-weight: 600; font-variant-numeric: tabular-nums; }

  .toolbar { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
  .filter-input, .filter-select {
    height: 40px;
    padding: 0 12px;
    border-radius: var(--ef-raio-campo);
    border: 1px solid var(--ef-controle);
    font: inherit;
    font-size: 14px;
    background: var(--surface);
    color: var(--ink);
  }
  .filter-input { min-width: 210px; }
  .filter-input:focus, .filter-select:focus { outline: none; border-color: var(--ef-verde); box-shadow: inset 0 0 0 1px var(--ef-verde); }
  .btn-outline {
    height: 40px;
    padding: 0 16px;
    border-radius: var(--ef-raio-campo);
    border: 1px solid var(--ef-tinta);
    background: var(--surface);
    color: var(--ink);
    font: inherit;
    font-weight: 500;
    font-size: 14px;
    cursor: pointer;
  }
  .btn-outline:hover { background: var(--ef-trilho); }

  .surface-card {
    background: var(--surface);
    border: 1px solid var(--hairline);
    border-radius: var(--radius);
    transition: border-color 0.15s ease;
  }
  .surface-card:hover { border-color: var(--hairline-strong); }

  .table-wrap {
    overflow-x: auto;
    background: var(--surface);
    border: 1px solid var(--hairline);
    border-radius: var(--radius);
  }
  table { width: 100%; border-collapse: collapse; min-width: 760px; font-size: 14px; }
  thead th {
    background: var(--ef-trilho);
    color: var(--ink-soft);
    text-align: left;
    font-size: 13px;
    font-weight: 500;
    padding: 12px 14px;
    border-bottom: 1px solid var(--hairline);
    white-space: nowrap;
  }
  .th-dist {
    display: block;
    font-size: 12px;
    font-weight: 400;
    color: var(--ink-muted);
    margin-top: 2px;
  }
  .th-best { color: var(--ef-verde); }
  tbody tr { border-bottom: 1px solid var(--ef-divisor); transition: background 0.12s ease; }
  tbody tr:hover { background: var(--ef-papel); }
  tbody tr:last-child { border-bottom: none; }
  .sticky-col {
    position: sticky;
    left: 0;
    z-index: 2;
    background: var(--surface);
    border-right: 1px solid var(--ef-divisor);
  }
  thead .sticky-col, tfoot .sticky-col { background: var(--ef-trilho); z-index: 3; }
  .med-col { min-width: 225px; padding: 14px; text-align: left; vertical-align: top; }
  .med-title { font-weight: 500; color: var(--ink); margin-bottom: 6px; }
  .med-pills { display: flex; flex-wrap: wrap; gap: 5px; align-items: center; }
  .qty-pill {
    display: inline-block;
    font-size: 12px;
    font-weight: 500;
    color: var(--ink-soft);
    background: var(--ef-trilho);
    padding: 1px 7px;
    border-radius: var(--ef-raio-selo);
  }

  .cell { padding: 14px; vertical-align: top; min-width: 165px; border-right: 1px solid var(--ef-divisor); }
  .cell:last-child { border-right: none; }
  .cell--winner { background: var(--ef-menta); box-shadow: inset 0 2px 0 var(--ef-verde); }
  .cell--best-summary { background: var(--ef-papel); min-width: 140px; }
  .cell--empty { text-align: center; vertical-align: middle; color: var(--ink-muted); }
  .empty-dash { display: block; font-size: 15px; color: var(--ef-controle); line-height: 1; }
  .empty-label { display: block; font-size: 12px; color: var(--ink-muted); margin-top: 3px; }
  .cell-top { display: flex; align-items: baseline; justify-content: space-between; gap: 6px; margin-bottom: 5px; flex-wrap: wrap; }
  .price { font-size: 15px; font-weight: 600; font-variant-numeric: tabular-nums; white-space: nowrap; color: var(--ink); }
  .cell--winner .price { color: var(--ef-verde); }
  .unit-note { font-size: 12px; color: var(--ink-muted); margin-bottom: 4px; font-variant-numeric: tabular-nums; }
  .delta { font-size: 12px; font-weight: 500; color: var(--ink-soft); font-variant-numeric: tabular-nums; }
  .prod-name {
    font-size: 12px;
    color: var(--ink-soft);
    display: -webkit-box;
    -webkit-line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
    margin-bottom: 4px;
    min-height: 2.3em;
  }
  .source-note {
    font-size: 11px;
    color: var(--ink-muted);
    margin-bottom: 5px;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .offer-link { font-size: 12px; font-weight: 500; color: var(--ef-verde); text-decoration: none; }
  .offer-link:hover { text-decoration: underline; }
  .best-summary-price { display: block; font-size: 15px; font-weight: 600; color: var(--ef-verde); font-variant-numeric: tabular-nums; white-space: nowrap; }
  .best-summary-store { font-size: 12px; font-weight: 500; color: var(--ink-soft); }

  tfoot tr { background: var(--ef-trilho); border-top: 1px solid var(--hairline); }
  tfoot th { padding: 14px; text-align: left; font-weight: 500; font-size: 13px; color: var(--ink-soft); }
  .foot-cell { padding: 14px; vertical-align: top; }
  .foot-cell--winner, .foot-cell--optimal { background: var(--ef-menta); }
  .foot-cell .tag { white-space: nowrap; }
  .foot-total { font-size: 16px; font-weight: 600; margin-bottom: 5px; font-variant-numeric: tabular-nums; white-space: nowrap; }

  /* Badges: radius 6. Menta marks public supply (SUS, Farmácia Popular). */
  .tag { display: inline-block; font-size: 12px; font-weight: 500; line-height: 1.4; padding: 1px 7px; border: 1px solid transparent; border-radius: var(--ef-raio-selo); width: fit-content; }
  .tag--win { background: var(--surface); color: var(--ef-verde); border-color: var(--ef-verde); }
  .tag--ok { background: var(--ef-trilho); color: var(--ink-soft); }
  .tag--warn { background: var(--surface); color: var(--ink); border-color: var(--ef-controle); }
  .tag--sus-exact, .tag--sus-variant, .tag--fp { background: var(--ef-menta); color: var(--ef-verde); }
  .tag--sus-high { background: var(--surface); color: var(--ef-verde); border-color: var(--ef-verde); }
  .tag--sus-none, .tag--remume-soft { background: var(--ef-trilho); color: var(--ink-soft); }
  .tag--fp-warn { background: var(--surface); color: var(--ink-soft); border-color: var(--ef-controle); }
  .tag--remume { background: var(--ef-trilho); color: var(--ink); border-color: var(--ef-borda); }
  .sus-detail { flex-basis: 100%; font-size: 12px; color: var(--ink-soft); margin-top: 2px; }

  .plan-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(290px, 1fr)); gap: 14px; }
  .plan-card { padding: 16px 18px; }
  .plan-card-head {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    gap: 12px;
    padding-bottom: 10px;
    margin-bottom: 12px;
    border-bottom: 1px solid var(--ef-divisor);
  }
  .plan-card-head h3 { margin: 0; font-size: 16px; font-weight: 600; }
  .plan-count { font-size: 12px; color: var(--ink-muted); }
  .plan-subtotal { font-size: 16px; font-weight: 600; color: var(--ef-verde); font-variant-numeric: tabular-nums; white-space: nowrap; }
  .plan-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 10px; }
  .plan-list li { display: flex; justify-content: space-between; gap: 12px; font-size: 14px; }
  .plan-list li strong { font-weight: 500; }
  .plan-item-info { min-width: 0; overflow-wrap: anywhere; }
  .plan-product { font-size: 12px; color: var(--ink-soft); }
  .plan-right { text-align: right; white-space: nowrap; display: flex; flex-direction: column; gap: 1px; font-variant-numeric: tabular-nums; }
  .plan-right strong { font-weight: 600; }

  .sus-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 14px; }
  .sus-grid--four { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .sus-grid--five { grid-template-columns: repeat(auto-fit, minmax(215px, 1fr)); }
  .sus-col { padding: 16px; border-top: 3px solid transparent; }
  .sus-col--fp, .sus-col--basic, .sus-col--high { border-top-color: var(--ef-verde); }
  .sus-col--remume { border-top-color: var(--ef-tinta); }
  .sus-col--none { border-top-color: var(--ef-controle); }
  .sus-col h3 {
    margin: 0 0 12px;
    font-size: 14px;
    font-weight: 600;
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 8px;
  }
  .sus-col h3 span {
    font-size: 12px;
    font-weight: 500;
    background: var(--ef-trilho);
    color: var(--ink-soft);
    padding: 1px 8px;
    border-radius: var(--ef-raio-selo);
  }
  .sus-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 8px; }
  .sus-list li { background: var(--ef-papel); border: 1px solid var(--ef-divisor); border-radius: var(--ef-raio-campo); padding: 9px 11px; }
  .sus-item-head { display: flex; justify-content: space-between; align-items: center; gap: 6px; flex-wrap: wrap; margin-bottom: 3px; font-size: 13px; }
  .sus-item-head strong { font-weight: 500; }
  .sus-list p { margin: 0; font-size: 12px; color: var(--ink-soft); }
  .sus-empty { font-size: 12px; color: var(--ink-muted); }
  .editorial-note {
    margin: 12px 0 0;
    font-size: 13px;
    color: var(--ink-soft);
    background: var(--ef-trilho);
    border-left: 3px solid var(--ef-verde);
    border-radius: var(--ef-raio-selo);
    padding: 10px 12px;
  }
  .editorial-note strong { color: var(--ink); font-weight: 600; }

  .med-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(430px, 1fr)); gap: 14px; }
  .med-card { padding: 16px 18px; }
  .med-card-header {
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    gap: 10px;
    margin-bottom: 12px;
    padding-bottom: 10px;
    border-bottom: 1px solid var(--ef-divisor);
  }
  .med-card-header h3 { margin: 0 0 5px; font-size: 16px; font-weight: 600; }
  .med-best-tag { text-align: right; white-space: nowrap; }
  .med-best-val { display: block; font-size: 16px; font-weight: 600; color: var(--ef-verde); font-variant-numeric: tabular-nums; }
  .med-best-store { font-size: 12px; font-weight: 500; color: var(--ink-soft); }
  .rank-list { display: flex; flex-direction: column; gap: 8px; }
  .rank-row {
    display: grid;
    grid-template-columns: minmax(145px, 1.3fr) minmax(70px, 1fr) auto;
    gap: 12px;
    align-items: center;
    padding: 8px 10px;
    border-radius: var(--ef-raio-campo);
    background: var(--ef-papel);
  }
  .rank-store-line { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; font-size: 13px; }
  .rank-store-line strong { font-weight: 500; }
  .rank-product { font-size: 12px; color: var(--ink-muted); overflow-wrap: anywhere; }
  .rank-track { height: 6px; background: var(--ef-trilho); border-radius: 999px; overflow: hidden; }
  .rank-bar { height: 100%; background: var(--ef-controle); border-radius: 999px; }
  .rank-bar--win { background: var(--ef-verde); }
  .rank-price-col { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
  .rank-price-col strong { display: block; font-size: 14px; font-weight: 600; }
  .rank-diff { font-size: 12px; color: var(--ink-soft); font-weight: 500; }
  .med-missing-line { margin-top: 10px; font-size: 12px; color: var(--ink-muted); }

  .report-note { margin-top: 32px; padding-top: 16px; border-top: 1px solid var(--hairline); font-size: 13px; color: var(--ink-soft); }
  .report-note p { margin: 0; }

  .nowrap { white-space: nowrap; }
  .is-hidden { display: none !important; }

  @media (max-width: 920px) {
    .kpi-strip { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .kpi-cell { border-bottom: 1px solid var(--ef-divisor); }
    .sus-grid { grid-template-columns: 1fr; }
  }
  @media (max-width: 680px) {
    .container { padding: 16px 14px 36px; }
    .kpi-strip { grid-template-columns: 1fr; }
    .kpi-cell { border-right: none; }
    .med-grid { grid-template-columns: 1fr; }
    .rank-row { grid-template-columns: 1fr; gap: 5px; }
    .rank-price-col { text-align: left; }
  }
  @media print {
    @page { size: A4 landscape; margin: 10mm; }
    html { font-size: 11.5px; }
    body {
      background: var(--ef-branco);
      font-size: 11.5px;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    .no-print { display: none !important; }
    .report-brand { display: flex; }
    .container { padding: 0; max-width: none; }
    .report-header h1 { font-size: 22px; }
    .kpi-strip { grid-template-columns: repeat(4, minmax(0, 1fr)); }
    .kpi-value { font-size: 18px; }
    .table-wrap { overflow: visible; }
    table { min-width: 0; width: 100%; table-layout: fixed; font-size: 7pt; }
    thead th { white-space: normal; padding: 4px; overflow-wrap: anywhere; }
    .cell, .med-col { min-width: 0; padding: 4px; overflow-wrap: anywhere; }
    .sticky-col { position: static; }
    .price, .best-summary-price, .foot-total { font-size: 8pt; white-space: normal; }
    .med-col { width: 15%; }
    .tag { max-width: 100%; overflow-wrap: anywhere; font-size: 7pt; }
    .foot-cell .tag { white-space: normal; }
    .foot-cell { padding: 4px; overflow-wrap: anywhere; }
    .med-card, .plan-card, .kpi-cell, tbody tr { break-inside: avoid; }
    .med-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .sus-grid { grid-template-columns: repeat(3, minmax(0, 1fr)); }
    thead { display: table-header-group; }
    tfoot { display: table-row-group; }
  }
`;

export function buildReportMainHtml(
  medications,
  quotesByStore,
  cep,
  generatedAt = new Date(),
  warnings = [],
  options = {}
) {
  quotesByStore = Object.fromEntries(Object.entries(quotesByStore || {}).map(([store, quotes]) => [
    store, Object.fromEntries(Object.entries(quotes || {}).filter(([, quote]) => isValidQuote(quote)))
  ]));
  const summary = summarizeQuotes(medications, quotesByStore);
  const { activeMeds } = summary;
  const optimalPlan = groupOptimalPlan(activeMeds, summary.bestPerMed);
  const rawDt = generatedAt instanceof Date ? generatedAt : new Date(generatedAt);
  const dt = Number.isNaN(rawDt.getTime()) ? new Date() : rawDt;
  const pad = (n) => String(n).padStart(2, "0");
  const timestamp = `${pad(dt.getDate())}/${pad(dt.getMonth() + 1)}/${dt.getFullYear()} às ${pad(dt.getHours())}:${pad(dt.getMinutes())}`;
  const formattedCep = formatCep(cep);
  const storeCount = Object.keys(quotesByStore || {}).length;
  const radiusKm = Number(options?.radiusKm || 0);
  const storeDistances = options?.storeDistances || {};

  return `
  <main class="container">
    <div class="report-brand">${BRAND_SYMBOL_SVG}<span>Comprimi</span></div>
    <header class="report-header">
      <div>
        <span class="report-kicker">Comparativo Regional de Receita</span>
        <h1>Orçamento — CEP <span class="nowrap">${escapeHtml(formattedCep)}</span></h1>
      </div>
      <div class="meta-pills">
        <span class="meta-pill"><strong>CEP</strong> ${escapeHtml(formattedCep)}</span>
        ${radiusKm > 0 ? `<span class="meta-pill"><strong>Raio</strong> até ${escapeHtml(String(radiusKm).replace(".", ","))} km</span>` : ""}
        <span class="meta-pill"><strong>Redes</strong> ${storeCount}</span>
        <span class="meta-pill"><strong>Atualizado</strong> ${escapeHtml(timestamp)}</span>
      </div>
    </header>
    ${renderKpiStrip(activeMeds, summary, optimalPlan)}
    ${warnings.length > 0 ? `<p class="notice-banner notice-banner--warn"><strong>Avisos da consulta:</strong> ${escapeHtml(warnings.join(" | "))}</p>` : ""}
    <p class="notice-banner">Preços consultados no momento da busca, sem frete. <strong>Origem dos valores:</strong> redes <em>Sem PBM</em> usam a simulação pública de e-commerce/filial regional por CEP (indicada em cada oferta); redes com <em>Aba PBM</em> leem os preços da página aberta com seu login/CEP no Chrome.</p>
    ${renderMatrixTable(activeMeds, quotesByStore, summary, storeDistances, cep)}
    ${renderOptimalPlanSection(optimalPlan, summary.optimalTotal)}
    ${renderSusSection(activeMeds, cep)}
    ${renderMedBreakdown(activeMeds, quotesByStore, summary, cep)}
    <footer class="report-note">
      <p>Confirme preço, estoque e regras de dispensação diretamente na farmácia ou UBS.</p>
    </footer>
  </main>`;
}

export function buildComparisonHtml(
  medications,
  quotesByStore,
  cep,
  generatedAt = new Date(),
  warnings = [],
  options = {}
) {
  const formattedCep = formatCep(cep);
  const mainHtml = buildReportMainHtml(medications, quotesByStore, cep, generatedAt, warnings, options);
  return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Comparação de Preços — Medicamentos (CEP ${escapeHtml(formattedCep)})</title>
  <style>${REPORT_CSS}</style>
</head>
<body class="is-export">
  ${mainHtml}
  <script>
    (function () {
      var input = document.getElementById("med-filter");
      var susSelect = document.getElementById("sus-filter");
      var printBtn = document.getElementById("print-btn");

      function applyFilters() {
        var term = input ? input.value.trim().toLowerCase() : "";
        var susMode = susSelect ? susSelect.value : "all";
        document.querySelectorAll("[data-med-row]").forEach(function (el) {
          var name = el.getAttribute("data-med-name") || "";
          var susStatus = el.getAttribute("data-sus-status") || "none";
          var inFp = el.getAttribute("data-fp") === "1";
          var inRemume = el.getAttribute("data-remume") === "1";
          var matchesTerm = term === "" || name.indexOf(term) !== -1;
          var matchesSus =
            susMode === "all" ||
            (susMode === "fp" && inFp) ||
            (susMode === "remume" && inRemume) ||
            (susMode === "sus" && (susStatus === "basico" || susStatus === "alto_custo")) ||
            (susMode === "alto_custo" && susStatus === "alto_custo") ||
            (susMode === "none" && susStatus === "none");
          el.classList.toggle("is-hidden", !(matchesTerm && matchesSus));
        });
      }

      if (input) input.addEventListener("input", applyFilters);
      if (susSelect) susSelect.addEventListener("change", applyFilters);
      if (printBtn) printBtn.addEventListener("click", function () { window.print(); });
    })();
  </script>
</body>
</html>`;
}
