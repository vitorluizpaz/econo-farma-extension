/** Controlador do Side Panel: gerencia receita, consulta VTEX + abas logadas e gera HTML. */

import {
  ALL_STORES,
  DEFAULT_CEP,
  createCustomMedication,
  createDefaultMedications,
  enrichMedicationSus,
} from "../src/core/catalog.js";
import {
  extractProductsFromDocument,
  hasQueryMatch,
} from "../src/core/dom_extractor.js";
import {
  formatCep,
  matchesBrowserProduct,
  normalizeCep,
} from "../src/core/matching.js";
import { getStoresForCep } from "../src/core/regions.js";
import { extractTextFromPdfBuffer } from "../src/core/pdf_text.js";
import { parsePrescriptionText } from "../src/core/prescription_parser.js";
import { buildComparisonHtml, formatBrl } from "../src/core/report_html.js";
import { summarizeQuotes } from "../src/core/summary.js";
import { classifyMedicationSus } from "../src/core/sus_catalog.js";
import { findCheapestInVtexStore } from "../src/core/vtex.js";

const els = {
  cepInput: document.getElementById("cep-input"),
  regionPill: document.getElementById("region-pill"),
  showAllStoresCb: document.getElementById("show-all-stores-cb"),
  storesList: document.getElementById("stores-list"),
  pbmActions: document.getElementById("pbm-actions"),
  medCount: document.getElementById("med-count"),
  toggleRxBtn: document.getElementById("toggle-rx-btn"),
  rxImportBox: document.getElementById("rx-import-box"),
  closeRxBtn: document.getElementById("close-rx-btn"),
  rxFileInput: document.getElementById("rx-file-input"),
  rxQrBox: document.getElementById("rx-qr-box"),
  rxTextInput: document.getElementById("rx-text-input"),
  rxParseTextBtn: document.getElementById("rx-parse-text-btn"),
  rxPreviewBox: document.getElementById("rx-preview-box"),
  rxPreviewList: document.getElementById("rx-preview-list"),
  rxReplaceBtn: document.getElementById("rx-replace-btn"),
  rxAppendBtn: document.getElementById("rx-append-btn"),
  toggleAddBtn: document.getElementById("toggle-add-btn"),
  clearMedsBtn: document.getElementById("clear-meds-btn"),
  addForm: document.getElementById("add-med-form"),
  cancelAddBtn: document.getElementById("cancel-add-btn"),
  newQuery: document.getElementById("new-query"),
  newDosage: document.getElementById("new-dosage"),
  newForm: document.getElementById("new-form"),
  newCount: document.getElementById("new-count"),
  newBrand: document.getElementById("new-brand"),
  newQty: document.getElementById("new-qty"),
  medsList: document.getElementById("meds-list"),
  compareBtn: document.getElementById("compare-btn"),
  statusBox: document.getElementById("status-box"),
  resultsCard: document.getElementById("results-card"),
  resultsTimestamp: document.getElementById("results-timestamp"),
  summaryKpis: document.getElementById("summary-kpis"),
  summaryItems: document.getElementById("summary-items"),
  susSummaryBox: document.getElementById("sus-summary-box"),
  openReportBtn: document.getElementById("open-report-btn"),
  exportHtmlBtn: document.getElementById("export-html-btn"),
};

let state = {
  cep: DEFAULT_CEP,
  showAllStores: false,
  medications: createDefaultMedications(),
  enabledStores: Object.fromEntries(ALL_STORES.map((s) => [s.id, s.defaultEnabled])),
  lastResult: null,
};
let pendingRxItems = [];

function setStatus(message, isError = false) {
  if (!message) {
    els.statusBox.classList.add("is-hidden");
    return;
  }
  els.statusBox.textContent = message;
  els.statusBox.classList.toggle("is-error", isError);
  els.statusBox.classList.remove("is-hidden");
}

function saveState() {
  return chrome.storage.local
    .set({
      cep: state.cep,
      showAllStores: state.showAllStores,
      medications: state.medications,
      enabledStores: state.enabledStores,
      lastResult: state.lastResult,
    })
    .catch(() => {});
}

function renderStores() {
  const { region, stores } = getStoresForCep(ALL_STORES, state.cep, state.showAllStores);
  els.regionPill.textContent = `Região detectada: ${region.label} (${stores.length} farmácias disponíveis)`;

  els.storesList.innerHTML = "";
  els.pbmActions.innerHTML = "";

  for (const store of stores) {
    const label = document.createElement("label");
    label.className = "store-check";
    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.checked = state.enabledStores[store.id] ?? store.defaultEnabled;
    checkbox.addEventListener("change", () => {
      state.enabledStores[store.id] = checkbox.checked;
      saveState();
    });

    const nameSpan = document.createElement("span");
    nameSpan.textContent = store.name;
    label.append(checkbox, nameSpan);

    if (store.type === "browser") {
      const tag = document.createElement("span");
      tag.className = "store-tag";
      tag.textContent = "Aba PBM";
      label.append(tag);

      const chipBtn = document.createElement("button");
      chipBtn.type = "button";
      chipBtn.className = "btn-chip";
      chipBtn.textContent = `Abrir ${store.name} ↗`;
      chipBtn.addEventListener("click", () => {
        chrome.tabs.create({ url: store.baseUrl }).catch(() => {});
      });
      els.pbmActions.append(chipBtn);
    }
    els.storesList.append(label);
  }
}

function renderMedications() {
  const activeCount = state.medications.filter((m) => m.enabled !== false).length;
  els.medCount.textContent = String(activeCount);
  els.medsList.innerHTML = "";

  if (state.medications.length === 0) {
    const empty = document.createElement("div");
    empty.className = "meds-empty";
    empty.textContent = "Receita zerada. Clique em '+ Adicionar' para incluir seus medicamentos.";
    els.medsList.append(empty);
    return;
  }

  for (const med of state.medications) {
    const card = document.createElement("div");
    card.className = med.enabled === false ? "med-item med-item--off" : "med-item";

    const top = document.createElement("div");
    top.className = "med-top";

    const toggle = document.createElement("input");
    toggle.type = "checkbox";
    toggle.checked = med.enabled !== false;
    toggle.addEventListener("change", () => {
      med.enabled = toggle.checked;
      saveState();
      renderMedications();
    });

    const titleWrap = document.createElement("div");
    titleWrap.className = "med-title-wrap";
    const title = document.createElement("div");
    title.className = "med-title";
    title.textContent = med.label;

    const badges = document.createElement("div");
    badges.className = "med-badges";
    const sus = med.susInfo || classifyMedicationSus(med);
    const susPill = document.createElement("span");
    susPill.className = sus.inAltoCusto
      ? "pill pill--high"
      : sus.inSus
        ? "pill pill--sus"
        : "pill pill--none";
    susPill.textContent = sus.badge;
    susPill.title = sus.detail;
    badges.append(susPill);
    if (med.brand) {
      const brandPill = document.createElement("span");
      brandPill.className = "pill pill--brand";
      brandPill.textContent = `Lab: ${med.brand}`;
      badges.append(brandPill);
    }
    titleWrap.append(title, badges);

    const delBtn = document.createElement("button");
    delBtn.type = "button";
    delBtn.className = "del-btn";
    delBtn.textContent = "×";
    delBtn.title = "Remover medicamento";
    delBtn.addEventListener("click", () => {
      state.medications = state.medications.filter((item) => item.key !== med.key);
      saveState();
      renderMedications();
    });

    top.append(toggle, titleWrap, delBtn);

    const controls = document.createElement("div");
    controls.className = "med-controls";
    const qtyLabel = document.createElement("span");
    qtyLabel.className = "sp-muted";
    qtyLabel.textContent = "Caixas:";

    const qtyBox = document.createElement("div");
    qtyBox.className = "qty-box";

    const minusBtn = document.createElement("button");
    minusBtn.type = "button";
    minusBtn.className = "qty-btn";
    minusBtn.textContent = "-";
    minusBtn.addEventListener("click", () => {
      med.quantity = Math.max(1, Number(med.quantity || 1) - 1);
      saveState();
      renderMedications();
    });

    const qtyVal = document.createElement("span");
    qtyVal.className = "qty-val";
    qtyVal.textContent = String(med.quantity || 1);

    const plusBtn = document.createElement("button");
    plusBtn.type = "button";
    plusBtn.className = "qty-btn";
    plusBtn.textContent = "+";
    plusBtn.addEventListener("click", () => {
      med.quantity = Number(med.quantity || 1) + 1;
      saveState();
      renderMedications();
    });

    qtyBox.append(minusBtn, qtyVal, plusBtn);
    controls.append(qtyLabel, qtyBox);
    card.append(top, controls);
    els.medsList.append(card);
  }
}

function renderResults(result) {
  if (!result) {
    els.resultsCard.classList.add("is-hidden");
    return;
  }
  const summary = summarizeQuotes(result.medications, result.quotesByStore);
  const dt = new Date(result.generatedAt);
  els.resultsTimestamp.textContent = dt.toLocaleTimeString("pt-BR", {
    hour: "2-digit",
    minute: "2-digit",
  });

  els.summaryKpis.innerHTML = "";
  const kpiOpt = document.createElement("div");
  kpiOpt.className = "sp-kpi";
  kpiOpt.innerHTML = `<span>Compra combinada</span><strong>${formatBrl(summary.optimalTotal)}</strong>`;

  const kpiSav = document.createElement("div");
  kpiSav.className = "sp-kpi";
  kpiSav.innerHTML = `<span>Economia máxima</span><strong>${formatBrl(summary.savingsVsWorst ?? summary.savingsVsBestSingle ?? 0)}</strong>`;
  els.summaryKpis.append(kpiOpt, kpiSav);

  els.summaryItems.innerHTML = "";
  for (const med of summary.activeMeds) {
    const best = summary.bestPerMed[med.key];
    const row = document.createElement("div");
    row.className = "sum-row";

    const left = document.createElement("div");
    const nameDiv = document.createElement("div");
    nameDiv.textContent = med.label;
    const storeDiv = document.createElement("div");
    storeDiv.className = "sum-store";
    storeDiv.textContent = best ? best.store : "Indisponível";
    left.append(nameDiv, storeDiv);

    const price = document.createElement("div");
    price.className = "sum-price";
    price.textContent = best ? formatBrl(best.price * Number(med.quantity || 1)) : "—";

    row.append(left, price);
    els.summaryItems.append(row);
  }

  renderSusSidepanelSummary(summary.activeMeds);
  els.resultsCard.classList.remove("is-hidden");
}

function renderSusSidepanelSummary(activeMeds) {
  els.susSummaryBox.innerHTML = "";
  const heading = document.createElement("div");
  heading.className = "sus-summary-title";
  heading.textContent = "Cobertura Automática: SUS, RENAME e Alto Custo";
  els.susSummaryBox.append(heading);

  const enriched = activeMeds.map((m) => ({
    med: m,
    sus: m.susInfo || classifyMedicationSus(m),
  }));
  const basico = enriched.filter((x) => x.sus.inSus && !x.sus.inAltoCusto);
  const altoCusto = enriched.filter((x) => x.sus.inAltoCusto);
  const fora = enriched.filter((x) => !x.sus.inSus);

  const buildGroup = (title, cssMod, items, emptyText) => {
    const group = document.createElement("div");
    group.className = `sus-group ${cssMod}`;
    const strong = document.createElement("strong");
    strong.textContent = `${title} (${items.length})`;
    group.append(strong);

    const ul = document.createElement("ul");
    if (items.length === 0) {
      const li = document.createElement("li");
      li.textContent = emptyText;
      ul.append(li);
    } else {
      for (const { med, sus } of items) {
        const li = document.createElement("li");
        li.textContent = `${med.label} — ${sus.detail}`;
        ul.append(li);
      }
    }
    group.append(ul);
    return group;
  };

  els.susSummaryBox.append(
    buildGroup("SUS • RENAME Básica (UBS)", "sus-group--basico", basico, "Nenhum item nesta receita."),
    buildGroup("Alto Custo • CEAF / RENAME", "sus-group--high", altoCusto, "Nenhum item nesta receita."),
    buildGroup("Fora da RENAME / Alto Custo", "sus-group--none", fora, "Todos possuem opção no SUS.")
  );
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function encodeSearchTerm(term) {
  return encodeURIComponent(String(term || "").trim()).replace(/%20/g, "+");
}

async function waitForInitialTabLoad(tabId, timeoutMs = 14000) {
  try {
    const info = await chrome.tabs.get(tabId);
    if (info?.status === "complete" && info.url && !info.url.startsWith("about:blank")) {
      return;
    }
  } catch {
    return;
  }

  let done = false;
  let listener;
  let timer;
  await new Promise((resolve) => {
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      chrome.tabs.onUpdated.removeListener(listener);
      resolve();
    };
    timer = setTimeout(finish, timeoutMs);
    listener = (id, info, updatedTab) => {
      if (id !== tabId || info.status !== "complete") return;
      const curUrl = updatedTab?.url || "";
      if (curUrl && !curUrl.startsWith("about:blank")) {
        finish();
      }
    };
    chrome.tabs.onUpdated.addListener(listener);
  });
}

async function navigateAndWaitReady(tabId, url, timeoutMs = 14000) {
  let done = false;
  let listener;
  let timer;
  const finish = (resolve) => {
    if (done) return;
    done = true;
    clearTimeout(timer);
    chrome.tabs.onUpdated.removeListener(listener);
    resolve();
  };
  const waiter = new Promise((resolve) => {
    timer = setTimeout(() => finish(resolve), timeoutMs);
    listener = (id, info, updatedTab) => {
      if (id !== tabId || info.status !== "complete") return;
      const curUrl = updatedTab?.url || "";
      if (curUrl && !curUrl.startsWith("about:blank")) {
        finish(resolve);
      }
    };
    chrome.tabs.onUpdated.addListener(listener);
  });
  try {
    await chrome.tabs.update(tabId, { url });
  } catch {
    clearTimeout(timer);
    chrome.tabs.onUpdated.removeListener(listener);
    return;
  }
  await waiter;
}

async function readExtractedProductsFromTab(tabId, baseUrl, scrollY = 0) {
  try {
    const tabInfo = await chrome.tabs.get(tabId);
    const curUrl = tabInfo?.url || "";
    if (!curUrl || /^(about:|chrome:|chrome-error:|edge:|devtools:)/i.test(curUrl)) {
      return [];
    }
    const results = await chrome.scripting.executeScript({
      target: { tabId },
      args: [scrollY],
      func: (targetScrollY) => {
        if (targetScrollY > 0) {
          window.scrollTo(0, targetScrollY);
        }
        return document.documentElement ? document.documentElement.outerHTML : "";
      },
    });
    const html = results?.[0]?.result || "";
    if (!html) return [];
    const doc = new DOMParser().parseFromString(html, "text/html");
    return extractProductsFromDocument(doc, baseUrl);
  } catch {
    return [];
  }
}

async function waitForSearchResultsInTab(tabId, store, query) {
  const deadline = Date.now() + 10000;
  let last = [];
  let attempt = 0;
  while (Date.now() < deadline) {
    const scrollOffset = attempt === 1 ? 650 : attempt === 2 ? 1300 : 0;
    attempt += 1;
    last = await readExtractedProductsFromTab(tabId, store.baseUrl, scrollOffset);
    if (hasQueryMatch(last, query)) {
      await sleep(700);
      last = await readExtractedProductsFromTab(tabId, store.baseUrl, 900);
      await sleep(350);
      return readExtractedProductsFromTab(tabId, store.baseUrl, 0);
    }
    await sleep(600);
  }
  return last;
}

async function submitSearchViaInputInTab(tabId, store, query) {
  await navigateAndWaitReady(tabId, store.baseUrl, 14000);
  await sleep(1400);

  try {
    const submitted = await chrome.scripting.executeScript({
      target: { tabId },
      args: [query],
      func: (searchText) => {
        const selectors = [
          "input[type='search']",
          "input[name='w']",
          "input[name='termoPesquisa']",
          "input[name*='busca' i]",
          "input[id*='search' i]",
          "input[id*='busca' i]",
          "input[placeholder*='busca' i]",
          "input[placeholder*='procur' i]",
          "input[placeholder*='pesquis' i]",
          "input[placeholder*='medicament' i]",
          "input[placeholder*='o que' i]",
          "[role='search'] input",
          "header input[type='text']",
          "header input:not([type='hidden'])",
        ];

        function visible(el) {
          const rect = el.getBoundingClientRect();
          return rect.width > 0 && rect.height > 0 && !el.disabled;
        }

        for (const sel of selectors) {
          for (const field of document.querySelectorAll(sel)) {
            if (!visible(field)) continue;
            field.focus();
            const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")?.set;
            if (setter) setter.call(field, searchText);
            else field.value = searchText;
            field.dispatchEvent(new Event("input", { bubbles: true }));
            field.dispatchEvent(new Event("change", { bubbles: true }));

            field.dispatchEvent(
              new KeyboardEvent("keydown", { key: "Enter", code: "Enter", keyCode: 13, which: 13, bubbles: true })
            );
            const form = field.closest("form");
            if (form?.requestSubmit) {
              form.requestSubmit();
              return true;
            }

            const btnSelectors = [
              "button[type='submit']",
              "button[aria-label*='buscar' i]",
              "button[aria-label*='pesquis' i]",
              "button[data-testid*='search' i]",
            ];
            for (const bsel of btnSelectors) {
              for (const btn of document.querySelectorAll(bsel)) {
                if (visible(btn)) {
                  btn.click();
                  return true;
                }
              }
            }
            return true;
          }
        }
        return false;
      },
    });

    if (!submitted?.[0]?.result) return [];
  } catch {
    return [];
  }
  await sleep(1000);
  return waitForSearchResultsInTab(tabId, store, query);
}

async function queryBrowserStoreInTab(store, medications) {
  const tab = await chrome.tabs.create({ url: store.baseUrl, active: false });
  const quotes = {};
  const pageCache = new Map();
  let preferInputSearch = false;

  try {
    await waitForInitialTabLoad(tab.id, 14000);
    for (const spec of medications) {
      setStatus(`Consultando ${spec.label} em ${store.name} (sessão do Chrome)...`);
      const terms = [];
      if (spec.browserQuery) {
        terms.push(spec.browserQuery);
        if (spec.browserQuery.includes(",")) {
          terms.push(spec.browserQuery.replace(/,/g, "."));
        }
      }
      if (spec.query && !terms.includes(spec.query)) {
        terms.push(spec.query);
      }

      let matched = [];
      for (const term of terms) {
        if (!pageCache.has(term)) {
          let extracted = [];
          if (!preferInputSearch) {
            const url = store.searchTemplate.replace("{query}", encodeSearchTerm(term));
            await navigateAndWaitReady(tab.id, url, 14000);
            extracted = await waitForSearchResultsInTab(tab.id, store, term);
          }
          if (!hasQueryMatch(extracted, term)) {
            const viaInput = await submitSearchViaInputInTab(tab.id, store, term);
            if (hasQueryMatch(viaInput, term)) {
              extracted = viaInput;
              preferInputSearch = true;
            }
          }
          pageCache.set(term, extracted);
        }

        const products = pageCache.get(term) || [];
        matched = products.filter((p) => matchesBrowserProduct(p, spec));
        if (matched.length > 0) break;
      }

      if (matched.length > 0) {
        const cheapest = matched.reduce((best, cur) => (cur.price < best.price ? cur : best));
        quotes[spec.key] = {
          store: store.name,
          medicationKey: spec.key,
          productName: cheapest.name,
          price: cheapest.price,
          seller: "browser-pbm",
          url: cheapest.url,
        };
      }
    }
  } finally {
    await chrome.tabs.remove(tab.id).catch(() => {});
  }
  return quotes;
}

async function runComparison() {
  let cep;
  try {
    cep = normalizeCep(els.cepInput.value);
  } catch (err) {
    setStatus(err.message, true);
    return;
  }
  state.cep = cep;
  els.cepInput.value = formatCep(cep);

  const activeMeds = state.medications.filter((m) => m.enabled !== false && Number(m.quantity || 0) > 0);
  if (activeMeds.length === 0) {
    setStatus("Selecione ou adicione pelo menos um medicamento ativo.", true);
    return;
  }

  const { stores: regionalStores } = getStoresForCep(ALL_STORES, cep, state.showAllStores);
  const activeVtex = regionalStores.filter(
    (s) => s.type === "vtex" && (state.enabledStores[s.id] ?? s.defaultEnabled)
  );
  const activeBrowser = regionalStores.filter(
    (s) => s.type === "browser" && (state.enabledStores[s.id] ?? s.defaultEnabled)
  );
  if (activeVtex.length === 0 && activeBrowser.length === 0) {
    setStatus("Marque pelo menos uma farmácia para consultar.", true);
    return;
  }

  els.compareBtn.disabled = true;
  const quotesByStore = {};
  const warnings = [];

  try {
    if (activeVtex.length > 0) {
      setStatus(`Consultando ${activeVtex.map((s) => s.name).join(", ")}...`);
      const vtexResults = await Promise.all(
        activeVtex.map(async (store) => {
          try {
            return [store.name, await findCheapestInVtexStore(store, activeMeds, cep)];
          } catch (err) {
            warnings.push(`${store.name}: ${err.message}`);
            return [store.name, {}];
          }
        })
      );
      for (const [name, storeQuotes] of vtexResults) {
        quotesByStore[name] = storeQuotes;
      }
    }

    for (const bStore of activeBrowser) {
      try {
        quotesByStore[bStore.name] = await queryBrowserStoreInTab(bStore, activeMeds);
      } catch (err) {
        warnings.push(`${bStore.name}: ${err.message}`);
        quotesByStore[bStore.name] = {};
      }
    }

    state.lastResult = {
      cep,
      generatedAt: new Date().toISOString(),
      medications: state.medications,
      quotesByStore,
    };
    await saveState();
    renderResults(state.lastResult);
    setStatus(
      warnings.length > 0
        ? `Comparação concluída com avisos: ${warnings.join(" | ")}`
        : "Comparação concluída com sucesso!",
      warnings.length > 0 && Object.values(quotesByStore).every((q) => Object.keys(q).length === 0)
    );
  } catch (err) {
    setStatus(`Erro durante a consulta: ${err.message}`, true);
  } finally {
    els.compareBtn.disabled = false;
  }
}

function downloadComparisonHtml() {
  if (!state.lastResult) return;
  const html = buildComparisonHtml(
    state.lastResult.medications,
    state.lastResult.quotesByStore,
    state.lastResult.cep,
    new Date(state.lastResult.generatedAt)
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
}

function renderRxQrBox(qrPayloads = [], pdfLinks = []) {
  els.rxQrBox.innerHTML = "";
  const allEntries = [
    ...qrPayloads.map((v) => ({ source: "QR Code lido", value: v })),
    ...pdfLinks.map((v) => ({ source: "Link encontrado no PDF", value: v })),
  ];
  if (allEntries.length === 0) {
    els.rxQrBox.classList.add("is-hidden");
    return;
  }

  for (const entry of allEntries) {
    const row = document.createElement("div");
    const label = document.createElement("div");
    label.textContent = `${entry.source}: ${entry.value}`;
    row.append(label);

    if (/^https?:\/\//i.test(entry.value)) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "btn-chip";
      btn.style.marginTop = "4px";
      btn.textContent = "Abrir página da receita ↗";
      btn.addEventListener("click", () => {
        chrome.tabs.create({ url: entry.value }).catch(() => {});
      });
      row.append(btn);
    }
    els.rxQrBox.append(row);
  }
  els.rxQrBox.classList.remove("is-hidden");
}

function renderRxPreview(items) {
  pendingRxItems = items.map((item) => ({ ...item, _selected: true }));
  els.rxPreviewList.innerHTML = "";
  if (pendingRxItems.length === 0) {
    els.rxPreviewBox.classList.add("is-hidden");
    return;
  }

  for (const item of pendingRxItems) {
    const row = document.createElement("label");
    row.className = "rx-preview-item";
    const cb = document.createElement("input");
    cb.type = "checkbox";
    cb.checked = true;
    cb.addEventListener("change", () => {
      item._selected = cb.checked;
    });

    const wrap = document.createElement("div");
    const title = document.createElement("strong");
    title.textContent = `${item.label} (${item.quantity}x)`;
    const susSpan = document.createElement("div");
    susSpan.className = "sp-muted";
    susSpan.textContent = item.susInfo?.badge || "";
    wrap.append(title, susSpan);

    row.append(cb, wrap);
    els.rxPreviewList.append(row);
  }
  els.rxPreviewBox.classList.remove("is-hidden");
}

async function detectQrCodesFromImageFile(file) {
  if (typeof BarcodeDetector !== "function") return [];
  try {
    const detector = new BarcodeDetector({ formats: ["qr_code"] });
    const bitmap = await createImageBitmap(file);
    try {
      const codes = await detector.detect(bitmap);
      return codes.map((c) => (c.rawValue || "").trim()).filter(Boolean);
    } finally {
      bitmap.close?.();
    }
  } catch {
    return [];
  }
}

async function handleRxFileUpload(file) {
  if (!file) return;
  setStatus(`Lendo receita "${file.name}"...`);
  renderRxQrBox([], []);
  renderRxPreview([]);

  try {
    const isPdf = file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf");
    if (isPdf) {
      const buffer = await file.arrayBuffer();
      const { text, links } = await extractTextFromPdfBuffer(buffer);
      if (text) {
        els.rxTextInput.value = text;
      }
      renderRxQrBox([], links);
      const parsed = parsePrescriptionText(text);
      renderRxPreview(parsed);
      if (parsed.length > 0) {
        setStatus(`${parsed.length} medicamento(s) extraído(s) do PDF da receita.`);
      } else if (links.length > 0) {
        setStatus("PDF sem texto selecionável (imagem escaneada), mas o link do QR foi detectado. Abra ou cole o texto abaixo.");
      } else {
        setStatus("Não foi possível ler texto neste PDF (parece escaneado). Cole o texto da receita abaixo.", true);
      }
      return;
    }

    const qrValues = await detectQrCodesFromImageFile(file);
    renderRxQrBox(qrValues, []);
    const textFromQr = qrValues.filter((v) => !/^https?:\/\//i.test(v)).join("\n");
    const parsed = textFromQr ? parsePrescriptionText(textFromQr) : [];
    renderRxPreview(parsed);

    if (parsed.length > 0) {
      setStatus(`${parsed.length} medicamento(s) extraído(s) do QR Code.`);
    } else if (qrValues.length > 0) {
      setStatus("QR Code da receita lido! Abra o link acima e, se preferir, cole o texto dos remédios na caixa abaixo.");
    } else {
      setStatus(
        typeof BarcodeDetector === "function"
          ? "Nenhum QR Code detectado nesta imagem. Envie o PDF da receita digital ou cole o texto abaixo."
          : "Leitor nativo de QR indisponível neste navegador. Envie o PDF ou cole o texto abaixo.",
        true
      );
    }
  } catch (err) {
    setStatus(`Erro ao ler arquivo da receita: ${err.message}`, true);
  }
}

function applyRxItems(replaceExisting) {
  const chosen = pendingRxItems
    .filter((item) => item._selected)
    .map(({ _selected, ...med }) => med);
  if (chosen.length === 0) {
    setStatus("Marque pelo menos um medicamento extraído para importar.", true);
    return;
  }
  if (replaceExisting) {
    state.medications = chosen;
    state.lastResult = null;
    renderResults(null);
  } else {
    state.medications = [...state.medications, ...chosen];
  }
  saveState();
  renderMedications();
  renderRxPreview([]);
  els.rxImportBox.classList.add("is-hidden");
  setStatus(`${chosen.length} medicamento(s) ${replaceExisting ? "definido(s) na" : "adicionado(s) à"} receita!`);
}

function wireEvents() {
  const applyCepUpdate = () => {
    const digits = els.cepInput.value.replace(/\D/g, "");
    if (digits.length !== 8) return;
    state.cep = digits;
    els.cepInput.value = formatCep(digits);
    renderStores();
    saveState();
    setStatus("");
  };

  els.cepInput.addEventListener("input", applyCepUpdate);
  els.cepInput.addEventListener("blur", () => {
    try {
      state.cep = normalizeCep(els.cepInput.value);
      els.cepInput.value = formatCep(state.cep);
      renderStores();
      saveState();
      setStatus("");
    } catch {
      // Usuário pode estar editando
    }
  });

  els.showAllStoresCb.addEventListener("change", () => {
    state.showAllStores = els.showAllStoresCb.checked;
    renderStores();
    saveState();
  });

  els.toggleRxBtn.addEventListener("click", () => {
    els.rxImportBox.classList.toggle("is-hidden");
  });
  els.closeRxBtn.addEventListener("click", () => {
    els.rxImportBox.classList.add("is-hidden");
  });
  els.rxFileInput.addEventListener("change", (event) => {
    const file = event.target.files?.[0];
    handleRxFileUpload(file).catch(() => {});
  });
  els.rxParseTextBtn.addEventListener("click", () => {
    const parsed = parsePrescriptionText(els.rxTextInput.value);
    renderRxPreview(parsed);
    setStatus(
      parsed.length > 0
        ? `${parsed.length} medicamento(s) identificado(s) no texto.`
        : "Nenhum medicamento reconhecido. Inclua dosagem (ex.: 450mg) ou quantidade (ex.: 60cp).",
      parsed.length === 0
    );
  });
  els.rxReplaceBtn.addEventListener("click", () => applyRxItems(true));
  els.rxAppendBtn.addEventListener("click", () => applyRxItems(false));

  els.toggleAddBtn.addEventListener("click", () => {
    els.addForm.classList.toggle("is-hidden");
  });
  els.cancelAddBtn.addEventListener("click", () => {
    els.addForm.classList.add("is-hidden");
    els.addForm.reset();
  });

  els.clearMedsBtn.addEventListener("click", () => {
    state.medications = [];
    state.lastResult = null;
    saveState();
    renderMedications();
    renderResults(null);
    setStatus("Lista de medicamentos zerada.");
  });

  els.addForm.addEventListener("submit", (event) => {
    event.preventDefault();
    try {
      const med = createCustomMedication({
        query: els.newQuery.value,
        dosageMg: els.newDosage.value,
        form: els.newForm.value,
        expectedCount: els.newCount.value,
        brand: els.newBrand.value,
        quantity: els.newQty.value,
      });
      state.medications.push(med);
      saveState();
      renderMedications();
      els.addForm.reset();
      els.newQty.value = "1";
      els.addForm.classList.add("is-hidden");
      setStatus(`"${med.label}" adicionado à receita.`);
    } catch (err) {
      setStatus(err.message, true);
    }
  });

  els.compareBtn.addEventListener("click", runComparison);
  els.openReportBtn.addEventListener("click", () => {
    chrome.tabs.create({ url: chrome.runtime.getURL("report/report.html") }).catch(() => {});
  });
  els.exportHtmlBtn.addEventListener("click", downloadComparisonHtml);
}

async function init() {
  const stored = await chrome.storage.local.get([
    "cep",
    "showAllStores",
    "medications",
    "enabledStores",
    "lastResult",
  ]);
  if (stored.cep) state.cep = stored.cep;
  if (typeof stored.showAllStores === "boolean") state.showAllStores = stored.showAllStores;
  if (Array.isArray(stored.medications)) {
    state.medications = stored.medications.map(enrichMedicationSus);
  }
  if (stored.enabledStores && typeof stored.enabledStores === "object") {
    state.enabledStores = { ...state.enabledStores, ...stored.enabledStores };
  }
  if (stored.lastResult) state.lastResult = stored.lastResult;

  els.cepInput.value = formatCep(state.cep);
  els.showAllStoresCb.checked = state.showAllStores;
  renderStores();
  renderMedications();
  renderResults(state.lastResult);
  wireEvents();
}

init().catch((err) => {
  setStatus(`Erro ao iniciar extensão: ${err.message}`, true);
});
