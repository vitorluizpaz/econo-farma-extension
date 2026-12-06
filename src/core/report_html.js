/** Gerador de relatório HTML comparativo remédio a remédio com marcação SUS. */

import { formatCep } from "./matching.js";
import { summarizeQuotes } from "./summary.js";
import { classifyMedicationSus } from "./sus_catalog.js";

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

function resolveSus(spec) {
  return spec?.susInfo || classifyMedicationSus(spec);
}

function susFilterBucket(spec) {
  const sus = resolveSus(spec);
  if (sus.inAltoCusto) return "alto_custo";
  if (sus.inSus || sus.inRename) return "basico";
  return "none";
}

function renderSusBadge(spec, showDetail = false) {
  const sus = resolveSus(spec);
  const cls = sus.inAltoCusto
    ? "badge badge--sus-high"
    : sus.inSus
      ? sus.status === "exact"
        ? "badge badge--sus-exact"
        : "badge badge--sus-variant"
      : "badge badge--sus-none";
  const badge = `<span class="${cls}" title="${escapeHtml(sus.detail)}">${escapeHtml(sus.badge)}</span>`;
  if (showDetail && sus.inSus) {
    return `${badge}<div class="sus-detail">${escapeHtml(sus.detail)}</div>`;
  }
  return badge;
}

function renderKpiCards(activeMeds, summary, optimalPlan) {
  const coveredCount = activeMeds.filter((m) => summary.bestPerMed[m.key] != null).length;
  const [bestSingleName, bestSingleInfo] = bestSingleStore(summary.storeTotals);
  const savingsWorst = summary.savingsVsWorst;
  const savingsSingle = summary.savingsVsBestSingle;
  const worstTotal = savingsWorst != null ? summary.optimalTotal + savingsWorst : null;

  const singleValue = bestSingleName ? formatBrl(bestSingleInfo.total) : "Nenhuma";
  const singleHint = bestSingleName
    ? escapeHtml(bestSingleName)
    : "Nenhuma farmácia tem todos os itens";

  let savingsValue = formatBrl(0);
  let savingsHint = "Sem diferença entre loja única e combinada";
  if (savingsWorst != null && savingsWorst > 0 && worstTotal && worstTotal > 0) {
    const pct = ((savingsWorst / worstTotal) * 100).toFixed(1).replace(".", ",");
    savingsValue = formatBrl(savingsWorst);
    savingsHint = `${pct}% abaixo da loja mais cara`;
    if (savingsSingle != null && savingsSingle > 0) {
      savingsHint += ` (${formatBrl(savingsSingle)} vs. melhor única)`;
    }
  } else if (savingsSingle != null && savingsSingle > 0) {
    savingsValue = formatBrl(savingsSingle);
    savingsHint = "Economia dividindo entre farmácias";
  }

  const storesInPlan = Object.entries(optimalPlan);
  const splitValue =
    storesInPlan.length > 0
      ? `${storesInPlan.length} ${storesInPlan.length === 1 ? "farmácia" : "farmácias"}`
      : "—";
  const splitHint =
    storesInPlan.length > 0
      ? storesInPlan.map(([store, items]) => `${escapeHtml(store)} (${items.length})`).join(" • ")
      : "Nenhum item disponível encontrado";

  return `
  <section class="kpi-grid" aria-label="Resumo da cotação">
    <article class="kpi-card kpi-card--accent">
      <span class="kpi-label">Melhor Compra Combinada</span>
      <strong class="kpi-value">${formatBrl(summary.optimalTotal)}</strong>
      <span class="kpi-hint">${coveredCount} de ${activeMeds.length} medicamentos cotados</span>
    </article>
    <article class="kpi-card">
      <span class="kpi-label">Melhor Farmácia Única</span>
      <strong class="kpi-value">${singleValue}</strong>
      <span class="kpi-hint">${singleHint}</span>
    </article>
    <article class="kpi-card">
      <span class="kpi-label">Economia Máxima</span>
      <strong class="kpi-value">${savingsValue}</strong>
      <span class="kpi-hint">${escapeHtml(savingsHint)}</span>
    </article>
    <article class="kpi-card">
      <span class="kpi-label">Divisão Recomendada</span>
      <strong class="kpi-value">${splitValue}</strong>
      <span class="kpi-hint">${splitHint}</span>
    </article>
  </section>`;
}

function renderMatrixCell(quote, best, qty) {
  if (!quote) {
    return '<td class="cell cell--empty"><span class="badge badge--muted">Indisponível</span></td>';
  }
  const winner = isCheapest(quote, best);
  const subtotal = quote.price * qty;
  const cellClass = winner ? "cell cell--winner" : "cell";

  let deltaHtml = "";
  if (winner) {
    deltaHtml = '<span class="badge badge--win">Menor preço</span>';
  } else if (best && best.price > 0) {
    const diff = (quote.price - best.price) * qty;
    const pct = (((quote.price - best.price) / best.price) * 100).toFixed(1).replace(".", ",");
    deltaHtml = `<span class="delta">+${formatBrl(diff)} (+${pct}%)</span>`;
  }

  const qtyNote = qty > 1 ? `<div class="unit-note">${qty}x de ${formatBrl(quote.price)}</div>` : "";
  const safeName = escapeHtml(quote.productName);
  const href = safeUrl(quote.url);

  return `
  <td class="${cellClass}">
    <div class="cell-top">
      <span class="price">${formatBrl(subtotal)}</span>
      ${deltaHtml}
    </div>
    ${qtyNote}
    <div class="prod-name" title="${safeName}">${safeName}</div>
    <a class="offer-link" href="${href}" target="_blank" rel="noopener noreferrer">Ver oferta ↗</a>
  </td>`;
}

function renderMatrixTable(activeMeds, quotesByStore, summary) {
  const storeNames = Object.keys(quotesByStore || {});
  const [bestSingleName] = bestSingleStore(summary.storeTotals);
  const headerCols = storeNames.map((s) => `<th scope="col">${escapeHtml(s)}</th>`).join("");

  const bodyRows = activeMeds
    .map((spec) => {
      const qty = Number(spec.quantity || 1);
      const best = summary.bestPerMed[spec.key];
      const storeCells = storeNames
        .map((store) => renderMatrixCell(quotesByStore[store]?.[spec.key], best, qty))
        .join("");

      const bestCol = best
        ? `<td class="cell cell--best-summary"><strong class="best-summary-price">${formatBrl(best.price * qty)}</strong><span class="best-summary-store">${escapeHtml(best.store)}</span></td>`
        : '<td class="cell cell--empty"><span class="badge badge--muted">—</span></td>';

      const boxWord = qty === 1 ? "caixa" : "caixas";
      return `
      <tr data-med-row data-med-name="${escapeHtml(spec.label.toLowerCase())}" data-sus-status="${susFilterBucket(spec)}">
        <th scope="row" class="sticky-col med-col">
          <div class="med-title">${escapeHtml(spec.label)}</div>
          <div class="med-pills">
            <span class="qty-pill">${qty} ${boxWord}</span>
            ${renderSusBadge(spec)}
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
          ? '<span class="badge badge--win">Melhor loja única</span>'
          : '<span class="badge badge--ok">Cesta completa</span>';
      } else {
        const missingCount = info.missing.length;
        badge = `<span class="badge badge--warn" title="${escapeHtml(info.missing.join(", "))}">Faltam ${missingCount} ${missingCount === 1 ? "item" : "itens"}</span>`;
      }
      return `<td class="${footClass}"><div class="foot-total">${formatBrl(info.total)}</div>${badge}</td>`;
    })
    .join("");

  return `
  <section class="panel">
    <div class="panel-header">
      <div>
        <h2>Tabela Comparativa Remédio a Remédio</h2>
        <p class="panel-subtitle">Valores exibem o subtotal pela quantidade informada. Células em verde indicam o menor preço de cada item.</p>
      </div>
      <div class="toolbar no-print">
        <input id="med-filter" class="filter-input" type="search" placeholder="Filtrar medicamento..." aria-label="Filtrar medicamento">
        <select id="sus-filter" class="filter-select" aria-label="Filtrar por disponibilidade no SUS">
          <option value="all">Todos os medicamentos</option>
          <option value="sus">Disponíveis no SUS / RENAME</option>
          <option value="alto_custo">Alto Custo (CEAF)</option>
          <option value="none">Fora da RENAME / Alto Custo</option>
        </select>
        <button id="print-btn" type="button" class="btn-secondary">Imprimir / PDF</button>
      </div>
    </div>
    <div class="table-wrap">
      <table>
        <thead>
          <tr>
            <th scope="col" class="sticky-col">Medicamento</th>
            ${headerCols}
            <th scope="col">Menor Preço</th>
          </tr>
        </thead>
        <tbody>${bodyRows}</tbody>
        <tfoot>
          <tr>
            <th scope="row" class="sticky-col">Total em 1 farmácia</th>
            ${footerCells}
            <td class="foot-cell foot-cell--optimal">
              <div class="foot-total">${formatBrl(summary.optimalTotal)}</div>
              <span class="badge badge--win">Compra combinada</span>
            </td>
          </tr>
        </tfoot>
      </table>
    </div>
  </section>`;
}

function renderSusSection(activeMeds) {
  if (activeMeds.length === 0) return "";
  const enriched = activeMeds.map((m) => ({ med: m, sus: resolveSus(m) }));
  const renameBasico = enriched.filter((x) => x.sus.inSus && !x.sus.inAltoCusto);
  const altoCusto = enriched.filter((x) => x.sus.inAltoCusto);
  const foraRename = enriched.filter((x) => !x.sus.inSus);

  const renderGroup = (list, badgeCls, emptyMsg) =>
    list
      .map(
        ({ med, sus }) => `
      <li>
        <div class="sus-item-head">
          <strong>${escapeHtml(med.label)}</strong>
          <span class="badge ${badgeCls}">${escapeHtml(sus.component)}</span>
        </div>
        <p>${escapeHtml(sus.detail)}</p>
      </li>`
      )
      .join("") || `<li class="sus-empty">${escapeHtml(emptyMsg)}</li>`;

  return `
  <section class="panel" aria-label="Cobertura no SUS, RENAME e Alto Custo">
    <div class="panel-header">
      <div>
        <h2>Disponibilidade Automática: SUS, RENAME e Alto Custo (CEAF)</h2>
        <p class="panel-subtitle">Classificação automática dos itens desta comparação na lista nacional RENAME 2024 e no Componente Especializado (Alto Custo).</p>
      </div>
    </div>
    <div class="sus-grid sus-grid--three">
      <article class="sus-box sus-box--available">
        <h3>SUS • RENAME Básica (${renameBasico.length})</h3>
        <ul class="sus-list">${renderGroup(renameBasico, "badge--sus-variant", "Nenhum medicamento na RENAME Básica nesta lista.")}</ul>
      </article>
      <article class="sus-box sus-box--high">
        <h3>Alto Custo • CEAF / RENAME (${altoCusto.length})</h3>
        <ul class="sus-list">${renderGroup(altoCusto, "badge--sus-high", "Nenhum medicamento no Alto Custo (CEAF) nesta lista.")}</ul>
      </article>
      <article class="sus-box sus-box--absent">
        <h3>Fora da RENAME / Alto Custo (${foraRename.length})</h3>
        <ul class="sus-list">${renderGroup(foraRename, "badge--sus-none", "Todos os itens constam na RENAME ou no CEAF.")}</ul>
      </article>
    </div>
    <p class="sus-disclaimer">
      <strong>Observação clínica e regional:</strong> para itens em que o SUS fornece outra apresentação/dosagem (ex.: Lítio 300mg em vez de CR 450mg, Ácido Valproico em vez de Divalcon ER, ou Pramipexol simples no CEAF em vez de LP 0,375mg), nunca altere dosagem ou liberação prolongada sem orientação médica. Consulte também a REMUME local do seu município.
    </p>
  </section>`;
}

function renderMedBreakdown(activeMeds, quotesByStore, summary) {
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
            diffTag = '<span class="badge badge--win">Menor preço</span>';
          } else if (best && best.price > 0) {
            const diff = (quote.price - best.price) * qty;
            const pct = (((quote.price - best.price) / best.price) * 100)
              .toFixed(1)
              .replace(".", ",");
            diffTag = `<span class="rank-diff">+${formatBrl(diff)} (${pct}%)</span>`;
          }

          return `
          <div class="rank-row">
            <div class="rank-meta">
              <div class="rank-store-line">
                <strong>${escapeHtml(quote.store)}</strong>
                <a href="${safeUrl(quote.url)}" target="_blank" rel="noopener noreferrer" class="offer-link">Ver oferta ↗</a>
              </div>
              <div class="rank-product" title="${escapeHtml(quote.productName)}">${escapeHtml(quote.productName)}</div>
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

      const missingRows = missingStores
        .map(
          (store) => `
          <div class="rank-row rank-row--missing">
            <div class="rank-meta"><strong>${escapeHtml(store)}</strong></div>
            <div class="rank-track rank-track--empty"></div>
            <div class="rank-price-col"><span class="badge badge--muted">Indisponível</span></div>
          </div>`
        )
        .join("");

      const headerBadge = best
        ? `<span class="badge badge--win">Melhor: ${formatBrl(best.price * qty)} (${escapeHtml(best.store)})</span>`
        : '<span class="badge badge--muted">Sem oferta</span>';

      return `
      <article class="med-card" data-med-row data-med-name="${escapeHtml(spec.label.toLowerCase())}" data-sus-status="${susFilterBucket(spec)}">
        <header class="med-card-header">
          <div>
            <h3>${escapeHtml(spec.label)}</h3>
            <div class="med-pills">
              <span class="qty-pill">${qty} ${qty === 1 ? "caixa" : "caixas"}</span>
              ${renderSusBadge(spec, true)}
            </div>
          </div>
          ${headerBadge}
        </header>
        <div class="rank-list">${foundRows}${missingRows}</div>
      </article>`;
    })
    .join("");

  return `
  <section class="panel">
    <div class="panel-header">
      <div>
        <h2>Análise Visual por Medicamento</h2>
        <p class="panel-subtitle">Farmácias ordenadas da opção mais barata para a mais cara em cada medicamento.</p>
      </div>
    </div>
    <div class="med-grid">${cards}</div>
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
          <div>
            <strong>${escapeHtml(spec.label)}</strong>
            <span class="plan-qty">(${qty}x)</span>
            <div class="plan-product">${escapeHtml(quote.productName)}</div>
          </div>
          <div class="plan-right">
            <strong>${formatBrl(quote.price * qty)}</strong>
            <a class="offer-link" href="${safeUrl(quote.url)}" target="_blank" rel="noopener noreferrer">Abrir ↗</a>
          </div>
        </li>`
        )
        .join("");

      return `
      <article class="plan-card">
        <header class="plan-card-header">
          <h3>${escapeHtml(storeName)}</h3>
          <strong>${formatBrl(subtotal)}</strong>
        </header>
        <ul class="plan-list">${rows}</ul>
      </article>`;
    })
    .join("");

  return `
  <section class="panel">
    <div class="panel-header">
      <div>
        <h2>Lista de Compra Recomendada (Menor Preço Combinado)</h2>
        <p class="panel-subtitle">Itens agrupados por farmácia para atingir o menor total de ${formatBrl(optimalTotal)}.</p>
      </div>
    </div>
    <div class="plan-grid">${planCards}</div>
  </section>`;
}

export const REPORT_CSS = `
  :root {
    --bg: #f4f6f9;
    --surface: #ffffff;
    --surface-alt: #f8fafc;
    --text: #0f172a;
    --muted: #475569;
    --border: #e2e8f0;
    --win-bg: #ecfdf5;
    --win-border: #6ee7b7;
    --win-text: #065f46;
    --accent: #0f766e;
    --warn-bg: #fffbeb;
    --warn-text: #92400e;
    --bar-default: #cbd5e1;
    --bar-win: #10b981;
    --shadow: 0 1px 3px rgba(15, 23, 42, 0.06), 0 8px 24px rgba(15, 23, 42, 0.04);
    --radius: 14px;
  }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Inter, Helvetica, Arial, sans-serif;
    background: var(--bg);
    color: var(--text);
    line-height: 1.45;
    -webkit-font-smoothing: antialiased;
  }
  .container { max-width: 1380px; margin: 0 auto; padding: 28px 20px 48px; }
  .hero {
    background: linear-gradient(135deg, #0f172a 0%, #134e4a 100%);
    color: #f8fafc;
    border-radius: 18px;
    padding: 26px 28px;
    margin-bottom: 22px;
    box-shadow: var(--shadow);
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    align-items: flex-end;
    gap: 16px;
  }
  .hero-eyebrow {
    display: inline-block;
    font-size: 0.78rem;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    color: #5eead4;
    margin-bottom: 6px;
  }
  .hero h1 { margin: 0; font-size: clamp(1.4rem, 2.5vw, 1.9rem); font-weight: 700; letter-spacing: -0.02em; }
  .hero-meta { font-size: 0.9rem; color: #cbd5e1; display: flex; flex-wrap: wrap; gap: 10px 18px; }
  .kpi-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(230px, 1fr)); gap: 14px; margin-bottom: 22px; }
  .kpi-card {
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 18px 20px;
    box-shadow: var(--shadow);
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .kpi-card--accent { border-color: var(--win-border); background: linear-gradient(180deg, #ffffff 0%, var(--win-bg) 100%); }
  .kpi-label { font-size: 0.8rem; font-weight: 600; color: var(--muted); text-transform: uppercase; letter-spacing: 0.04em; }
  .kpi-value { font-size: 1.65rem; font-weight: 700; letter-spacing: -0.02em; font-variant-numeric: tabular-nums; }
  .kpi-hint { font-size: 0.85rem; color: var(--muted); }
  .panel { background: var(--surface); border: 1px solid var(--border); border-radius: var(--radius); padding: 22px; margin-bottom: 22px; box-shadow: var(--shadow); }
  .panel-header { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 12px; margin-bottom: 16px; }
  .panel-header h2 { margin: 0; font-size: 1.18rem; font-weight: 700; }
  .panel-subtitle { margin: 4px 0 0; font-size: 0.88rem; color: var(--muted); }
  .toolbar { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
  .filter-input, .filter-select {
    padding: 8px 12px;
    border-radius: 9px;
    border: 1px solid var(--border);
    font-size: 0.88rem;
    background: var(--surface-alt);
    color: var(--text);
  }
  .filter-input { min-width: 210px; }
  .filter-input:focus, .filter-select:focus { outline: 2px solid var(--accent); border-color: transparent; }
  .btn-secondary {
    padding: 8px 14px;
    border-radius: 9px;
    border: 1px solid var(--border);
    background: var(--surface);
    color: var(--text);
    font-weight: 600;
    font-size: 0.86rem;
    cursor: pointer;
  }
  .btn-secondary:hover { background: var(--surface-alt); }
  .table-wrap { overflow-x: auto; border: 1px solid var(--border); border-radius: 10px; }
  table { width: 100%; border-collapse: collapse; min-width: 760px; font-size: 0.9rem; }
  thead th { background: var(--surface-alt); color: var(--text); text-align: left; font-weight: 700; padding: 13px 14px; border-bottom: 2px solid var(--border); white-space: nowrap; }
  tbody tr { border-bottom: 1px solid var(--border); }
  tbody tr:last-child { border-bottom: none; }
  .sticky-col { position: sticky; left: 0; z-index: 2; background: var(--surface); border-right: 1px solid var(--border); }
  thead .sticky-col, tfoot .sticky-col { background: var(--surface-alt); z-index: 3; }
  .med-col { min-width: 230px; padding: 14px; text-align: left; vertical-align: top; }
  .med-title { font-weight: 700; margin-bottom: 6px; }
  .med-pills { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
  .qty-pill { display: inline-block; font-size: 0.75rem; font-weight: 600; color: var(--muted); background: #f1f5f9; padding: 2px 8px; border-radius: 999px; }
  .cell { padding: 13px 14px; vertical-align: top; min-width: 175px; border-right: 1px solid #f1f5f9; }
  .cell:last-child { border-right: none; }
  .cell--winner { background: var(--win-bg); box-shadow: inset 0 3px 0 #10b981; }
  .cell--best-summary { background: #f0fdfa; min-width: 145px; }
  .cell--empty { text-align: center; vertical-align: middle; background: #fafafa; }
  .cell-top { display: flex; flex-direction: column; gap: 4px; margin-bottom: 6px; }
  .price { font-size: 1.06rem; font-weight: 700; font-variant-numeric: tabular-nums; }
  .unit-note { font-size: 0.77rem; color: var(--muted); margin-bottom: 4px; }
  .delta { font-size: 0.76rem; font-weight: 600; color: #b45309; }
  .prod-name {
    font-size: 0.79rem;
    color: var(--muted);
    display: -webkit-box;
    -webkit-line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
    margin-bottom: 6px;
    min-height: 2.2em;
  }
  .offer-link { font-size: 0.78rem; font-weight: 600; color: var(--accent); text-decoration: none; }
  .offer-link:hover { text-decoration: underline; }
  .best-summary-price { display: block; font-size: 1.05rem; color: var(--win-text); font-variant-numeric: tabular-nums; }
  .best-summary-store { font-size: 0.8rem; font-weight: 600; color: var(--accent); }
  tfoot tr { background: var(--surface-alt); border-top: 2px solid var(--border); }
  tfoot th { padding: 14px; text-align: left; font-weight: 700; }
  .foot-cell { padding: 14px; vertical-align: top; }
  .foot-cell--winner, .foot-cell--optimal { background: var(--win-bg); }
  .foot-total { font-size: 1.05rem; font-weight: 700; margin-bottom: 5px; font-variant-numeric: tabular-nums; }
  .badge { display: inline-block; font-size: 0.72rem; font-weight: 700; padding: 2px 8px; border-radius: 999px; width: fit-content; }
  .badge--win { background: #d1fae5; color: var(--win-text); }
  .badge--ok { background: #e0f2fe; color: #0369a1; }
  .badge--warn { background: var(--warn-bg); color: var(--warn-text); }
  .badge--muted { background: #e2e8f0; color: #475569; }
  .badge--sus-exact { background: #ccfbf1; color: #0f766e; }
  .badge--sus-variant { background: #dbeafe; color: #1d4ed8; }
  .badge--sus-high { background: #ede9fe; color: #6d28d9; }
  .badge--sus-none { background: #f1f5f9; color: #475569; }
  .sus-detail { flex-basis: 100%; font-size: 0.76rem; color: #1e40af; margin-top: 2px; }
  .sus-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(300px, 1fr)); gap: 14px; }
  .sus-grid--three { grid-template-columns: repeat(auto-fit, minmax(280px, 1fr)); }
  .sus-box { border: 1px solid var(--border); border-radius: 12px; padding: 16px; background: var(--surface-alt); }
  .sus-box--available { border-color: #93c5fd; background: #f8fbff; }
  .sus-box--high { border-color: #c4b5fd; background: #faf8ff; }
  .sus-box h3 { margin: 0 0 12px; font-size: 0.98rem; }
  .sus-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 10px; }
  .sus-list li { background: var(--surface); border: 1px solid var(--border); border-radius: 9px; padding: 10px 12px; }
  .sus-item-head { display: flex; justify-content: space-between; align-items: center; gap: 8px; flex-wrap: wrap; margin-bottom: 4px; font-size: 0.9rem; }
  .sus-list p { margin: 0; font-size: 0.8rem; color: var(--muted); }
  .sus-disclaimer { margin: 14px 0 0; font-size: 0.8rem; color: var(--muted); background: #f8fafc; border-left: 3px solid #2563eb; padding: 10px 12px; border-radius: 6px; }
  .med-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(440px, 1fr)); gap: 16px; }
  .med-card { border: 1px solid var(--border); border-radius: 12px; padding: 16px 18px; background: var(--surface-alt); }
  .med-card-header { display: flex; justify-content: space-between; align-items: flex-start; gap: 10px; margin-bottom: 14px; padding-bottom: 10px; border-bottom: 1px solid var(--border); }
  .med-card-header h3 { margin: 0 0 4px; font-size: 1rem; }
  .rank-list { display: flex; flex-direction: column; gap: 10px; }
  .rank-row { display: grid; grid-template-columns: minmax(150px, 1.3fr) minmax(90px, 1fr) auto; gap: 12px; align-items: center; background: var(--surface); border: 1px solid var(--border); border-radius: 10px; padding: 9px 12px; }
  .rank-row--missing { opacity: 0.65; }
  .rank-store-line { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; font-size: 0.88rem; }
  .rank-product { font-size: 0.76rem; color: var(--muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 240px; }
  .rank-track { height: 9px; background: #e2e8f0; border-radius: 999px; overflow: hidden; }
  .rank-track--empty { background: transparent; }
  .rank-bar { height: 100%; background: var(--bar-default); border-radius: 999px; }
  .rank-bar--win { background: var(--bar-win); }
  .rank-price-col { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
  .rank-price-col strong { display: block; font-size: 0.94rem; }
  .rank-diff { font-size: 0.74rem; color: #b45309; font-weight: 600; }
  .plan-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(290px, 1fr)); gap: 14px; }
  .plan-card { border: 1px solid var(--border); border-radius: 12px; padding: 16px; background: var(--surface-alt); }
  .plan-card-header { display: flex; justify-content: space-between; align-items: center; padding-bottom: 10px; margin-bottom: 10px; border-bottom: 1px solid var(--border); }
  .plan-card-header h3 { margin: 0; font-size: 1rem; }
  .plan-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 10px; }
  .plan-list li { display: flex; justify-content: space-between; gap: 12px; font-size: 0.88rem; }
  .plan-qty { font-size: 0.8rem; color: var(--muted); }
  .plan-product { font-size: 0.77rem; color: var(--muted); }
  .plan-right { text-align: right; white-space: nowrap; display: flex; flex-direction: column; gap: 2px; }
  .is-hidden { display: none !important; }
  @media (max-width: 720px) {
    .container { padding: 14px 12px 32px; }
    .panel { padding: 14px; }
    .med-grid { grid-template-columns: 1fr; }
    .rank-row { grid-template-columns: 1fr; gap: 6px; }
    .rank-price-col { text-align: left; }
  }
  @media print {
    body {
      background: #ffffff;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    .no-print { display: none !important; }
    .panel, .kpi-card, .hero { box-shadow: none; }
    .table-wrap { overflow: visible; }
    table { min-width: 0; font-size: 0.78rem; }
  }
`;

export function buildReportMainHtml(medications, quotesByStore, cep, generatedAt = new Date()) {
  const summary = summarizeQuotes(medications, quotesByStore);
  const { activeMeds } = summary;
  const optimalPlan = groupOptimalPlan(activeMeds, summary.bestPerMed);
  const rawDt = generatedAt instanceof Date ? generatedAt : new Date(generatedAt);
  const dt = Number.isNaN(rawDt.getTime()) ? new Date() : rawDt;
  const pad = (n) => String(n).padStart(2, "0");
  const timestamp = `${pad(dt.getDate())}/${pad(dt.getMonth() + 1)}/${dt.getFullYear()} às ${pad(dt.getHours())}:${pad(dt.getMinutes())}`;
  const formattedCep = formatCep(cep);
  const storeCount = Object.keys(quotesByStore || {}).length;

  return `
  <main class="container">
    <header class="hero">
      <div>
        <span class="hero-eyebrow">FarmaEconomia — Comparação Regional de Farmácias</span>
        <h1>Preços de Medicamentos — CEP ${escapeHtml(formattedCep)}</h1>
      </div>
      <div class="hero-meta">
        <span><strong>CEP:</strong> ${escapeHtml(formattedCep)}</span>
        <span><strong>Farmácias:</strong> ${storeCount}</span>
        <span><strong>Gerado em:</strong> ${escapeHtml(timestamp)}</span>
      </div>
    </header>
    ${renderKpiCards(activeMeds, summary, optimalPlan)}
    ${renderMatrixTable(activeMeds, quotesByStore, summary)}
    ${renderSusSection(activeMeds)}
    ${renderMedBreakdown(activeMeds, quotesByStore, summary)}
    ${renderOptimalPlanSection(optimalPlan, summary.optimalTotal)}
  </main>`;
}

export function buildComparisonHtml(medications, quotesByStore, cep, generatedAt = new Date()) {
  const formattedCep = formatCep(cep);
  const mainHtml = buildReportMainHtml(medications, quotesByStore, cep, generatedAt);
  return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Comparação de Preços — Medicamentos (CEP ${escapeHtml(formattedCep)})</title>
  <style>${REPORT_CSS}</style>
</head>
<body>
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
          var matchesTerm = term === "" || name.indexOf(term) !== -1;
          var matchesSus =
            susMode === "all" ||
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
