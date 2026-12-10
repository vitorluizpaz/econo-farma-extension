/** Renderiza o relatório comparativo salvo em chrome.storage.local na aba da extensão. */

import { getAuthState } from "../src/core/auth.js";
import { formatCep } from "../src/core/matching.js";
import {
  REPORT_CSS,
  buildComparisonHtml,
  buildReportMainHtml,
  escapeHtml,
} from "../src/core/report_html.js";

function wireReportFilters() {
  const input = document.getElementById("med-filter");
  const susSelect = document.getElementById("sus-filter");
  const printBtn = document.getElementById("print-btn");
  const topPrintBtn = document.getElementById("top-print-btn");

  function applyFilters() {
    const term = input ? input.value.trim().toLowerCase() : "";
    const susMode = susSelect ? susSelect.value : "all";
    document.querySelectorAll("[data-med-row]").forEach((el) => {
      const name = el.getAttribute("data-med-name") || "";
      const susStatus = el.getAttribute("data-sus-status") || "none";
      const inFp = el.getAttribute("data-fp") === "1";
      const inRemume = el.getAttribute("data-remume") === "1";
      const matchesTerm = term === "" || name.includes(term);
      const matchesSus =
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
  if (printBtn) printBtn.addEventListener("click", () => window.print());
  if (topPrintBtn) topPrintBtn.addEventListener("click", () => window.print());
}

async function render() {
  document.getElementById("report-style").textContent = REPORT_CSS;
  const root = document.getElementById("report-root");
  const { currentAccount } = await getAuthState();
  if (!currentAccount) {
    root.innerHTML = `
      <div class="empty-state">
        <h2>Sessão encerrada</h2>
        <p>Faça login na extensão EconoFarma para visualizar o comparativo.</p>
      </div>`;
    return;
  }

  const { lastResult } = await chrome.storage.local.get("lastResult");

  if (!lastResult || (lastResult.accountId && lastResult.accountId !== currentAccount.id)) {
    root.innerHTML = `
      <div class="empty-state">
        <h2>Nenhuma comparação encontrada ainda</h2>
        <p>Abra o painel lateral da extensão EconoFarma e clique em <strong>Comparar Preços Agora</strong>.</p>
      </div>`;
    return;
  }

  document.title = `Comparativo_Medicamentos_CEP_${formatCep(lastResult.cep)}`;

  const reportOptions = {
    radiusKm: lastResult.radiusKm || 0,
    storeDistances: lastResult.storeDistances || {},
  };

  root.innerHTML = buildReportMainHtml(
    lastResult.medications,
    lastResult.quotesByStore,
    lastResult.cep,
    new Date(lastResult.generatedAt),
    Array.isArray(lastResult.warnings) ? lastResult.warnings : [],
    reportOptions
  );
  wireReportFilters();

  if (new URLSearchParams(window.location.search).get("autoprint") === "1") {
    requestAnimationFrame(() => setTimeout(() => window.print(), 200));
  }

  const downloadBtn = document.getElementById("download-html-btn");
  downloadBtn?.addEventListener("click", () => {
    const html = buildComparisonHtml(
      lastResult.medications,
      lastResult.quotesByStore,
      lastResult.cep,
      new Date(lastResult.generatedAt),
      Array.isArray(lastResult.warnings) ? lastResult.warnings : [],
      reportOptions
    );
    const blob = new Blob([html], { type: "text/html;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const dateTag = new Date().toISOString().slice(0, 10);
    const a = document.createElement("a");
    a.href = url;
    a.download = `comparacao_precos_${dateTag}.html`;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
}

render().catch((err) => {
  document.getElementById("report-root").innerHTML = `<div class="empty-state"><h2>Não foi possível abrir a comparação</h2><p>${escapeHtml(err.message)}</p></div>`;
});
