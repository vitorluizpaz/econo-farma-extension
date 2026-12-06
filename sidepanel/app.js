/** Controlador do Side Panel: gerencia receita, consulta VTEX + abas logadas e gera HTML. */

import {
  ALL_STORES,
  DEFAULT_CEP,
  createCustomMedication,
  createDefaultMedications,
  enrichMedicationSus,
} from "../src/core/catalog.js";
import {
  extractProductsFromSnapshot,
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
  openReportBtn: document.getElementById("open-report-btn"),
  exportPdfBtn: document.getElementById("export-pdf-btn"),
};

let state = {
  cep: DEFAULT_CEP,
  showAllStores: false,
  medications: createDefaultMedications(),
  enabledStores: Object.fromEntries(ALL_STORES.map((s) => [s.id, s.defaultEnabled])),
  lastResult: null,
};
let pendingRxItems = [];
let isComparing = false;
let rxKeySeq = 0;
const activeScraperTabIds = new Set();

function cleanupScraperTabs() {
  for (const tabId of activeScraperTabIds) {
    chrome.tabs.remove(tabId).catch(() => {});
  }
  activeScraperTabIds.clear();
}

window.addEventListener("pagehide", cleanupScraperTabs);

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
    })
    .catch(() => {});
}

function saveLastResult(result) {
  return chrome.storage.local.set({ lastResult: result }).catch(() => {});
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
  const hasResult = Boolean(result);
  els.openReportBtn.disabled = !hasResult;
  els.exportPdfBtn.disabled = !hasResult;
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

        const priceNoiseRe =
          /(?:\d+\s*x\s*(?:de\s*)?R\$\s*[\d.,]+|(?:economize|desconto(?:\s+de)?|cashback|ganhe|frete(?:\s+gr[aá]tis)?(?:\s+a\s+partir|\s+acima)?(?:\s+de)?)\s*R\$\s*[\d.,]+|R\$\s*(?:\d{1,3}(?:\.\d{3})*,\d{2}|\d+,\d{2}))/gi;

        const stripPrice = (text) =>
          String(text || "").replace(priceNoiseRe, " ").replace(/\s+/g, " ").trim();

        const validHref = (href) => {
          const cleaned = String(href || "").trim();
          return !cleaned || /^(#|javascript:|tel:|mailto:)/i.test(cleaned) ? "" : cleaned;
        };

        const spacedText = (el) => {
          if (!el) return "";
          const parts = [];
          const walk = (node) => {
            if (node.nodeType === 3) {
              const t = String(node.nodeValue || "").trim();
              if (t) parts.push(t);
              return;
            }
            if (node.nodeType === 1) {
              const tag = node.tagName;
              if (tag === "SCRIPT" || tag === "STYLE" || tag === "NOSCRIPT" || tag === "SVG") return;
              for (const child of node.childNodes || []) walk(child);
            }
          };
          walk(el);
          return (parts.length > 0 ? parts.join(" ") : el.textContent || "").replace(/\s+/g, " ").trim();
        };

        const isSimpleMultiWrapper = (card) => {
          if (card.querySelectorAll("h2, h3").length >= 2) return true;
          let pricedArticles = 0;
          for (const item of card.querySelectorAll("article, li")) {
            if ((item.textContent || "").includes("R$") && item.querySelector("a[href]")) {
              pricedArticles += 1;
              if (pricedArticles >= 2) return true;
            }
          }
          const productHrefs = new Set();
          for (const a of card.querySelectorAll("a[href]")) {
            const h = validHref(a.getAttribute("href"));
            if (h) productHrefs.add(h.split("?")[0]);
            if (productHrefs.size >= 3) return true;
          }
          return false;
        };

        const jsonTexts = [];
        for (const s of document.querySelectorAll("script#__NEXT_DATA__, script[type*='ld+json' i]")) {
          const raw = (s.textContent || "").trim();
          if (raw && raw.length <= 600000) jsonTexts.push(raw);
        }

        const titleSelectors = [
          "[data-target='nome_produto']",
          ".item-name",
          "h2",
          "h3",
          "h4",
          "[class*='product-name' i]",
          "[class*='title' i]",
          "[class*='name' i]",
          "[data-testid*='name' i]",
          "[data-testid*='title' i]",
        ];

        const seenCards = new Set();
        const candidateEls = [];
        const addCandidate = (el) => {
          if (!el || seenCards.has(el) || el.closest("header, nav, footer")) return;
          seenCards.add(el);
          candidateEls.push(el);
        };

        // 1. Seletores diretos e rápidos O(N) (Droga Raia, Drogasil, Panvel, Nissei)
        for (const el of document.querySelectorAll(
          "article[data-item-id], article[data-card], article, a[href*='/p-'], [data-testid*='product-card' i], .product-card, .card-produto"
        )) {
          addCandidate(el);
        }

        // Ancestrais de cards Nissei ([data-target='nome_produto'])
        for (const nameEl of document.querySelectorAll("[data-target='nome_produto']")) {
          let cur = nameEl.parentElement;
          for (let depth = 0; depth < 6 && cur; depth += 1) {
            const txt = cur.textContent || "";
            if (txt.includes("R$") && txt.length <= 1800 && cur.querySelector("a[href]")) {
              addCandidate(cur);
              break;
            }
            cur = cur.parentElement;
          }
        }

        const extractCard = (card, checkMulti) => {
          const rawQuick = card.textContent || "";
          if (!rawQuick.includes("R$") || rawQuick.length > 2200) return null;
          const anchor = card.tagName === "A" ? card : card.querySelector("a[href]");
          if (!anchor) return null;
          if (checkMulti && isSimpleMultiWrapper(card)) return null;

          const cardText = spacedText(card);
          if (!cardText.includes("R$") || cardText.length > 1800) return null;

          let pickedTitle = "";
          for (const sel of titleSelectors) {
            const el = card.querySelector(sel);
            if (el) {
              const txt = stripPrice(spacedText(el));
              if (txt.length >= 4) {
                pickedTitle = txt;
                break;
              }
            }
          }

          const seenAttr = new Set();
          const attrTexts = [];
          const pushAttr = (raw) => {
            const val = String(raw || "").replace(/\s+/g, " ").trim();
            if (val.length >= 6 && val.length <= 180 && !seenAttr.has(val.toLowerCase())) {
              seenAttr.add(val.toLowerCase());
              attrTexts.push(val);
            }
          };
          pushAttr(card.getAttribute("aria-label")?.replace(/^Produto:\s*/i, ""));
          pushAttr(anchor.getAttribute("title"));
          pushAttr(anchor.getAttribute("aria-label"));
          for (const img of card.querySelectorAll("img[alt]")) {
            pushAttr(img.getAttribute("alt"));
          }

          return {
            cardText,
            pickedTitle,
            anchorText: spacedText(anchor),
            attrTexts,
            href: anchor.getAttribute("href") || "",
          };
        };

        const cards = [];
        for (const el of candidateEls) {
          const isExplicitCard = el.tagName === "ARTICLE" || el.tagName === "A";
          const extracted = extractCard(el, !isExplicitCard);
          if (extracted) cards.push(extracted);
        }

        // 2. Fallback genérico O(N) somente se seletores estruturados não encontrarem cards
        if (cards.length < 2) {
          for (const el of document.querySelectorAll("li, [class*='product' i], [class*='card' i], a[href]")) {
            if (seenCards.has(el) || el.closest("header, nav, footer")) continue;
            seenCards.add(el);
            const extracted = extractCard(el, true);
            if (extracted) cards.push(extracted);
            if (cards.length >= 80) break;
          }
        }

        return { jsonTexts, cards };
      },
    });
    const snapshot = results?.[0]?.result;
    if (!snapshot) return [];
    return extractProductsFromSnapshot(snapshot, baseUrl);
  } catch {
    return [];
  }
}

async function waitForSearchResultsInTab(tabId, store, query, spec = null) {
  const deadline = Date.now() + 7500;
  const accumulated = new Map();
  const mergeProducts = (items) => {
    for (const item of items || []) {
      const key = `${item.name.toLowerCase()}|${item.price}|${item.url}`;
      if (!accumulated.has(key)) accumulated.set(key, item);
    }
    return [...accumulated.values()];
  };

  let attempt = 0;
  let stableQueryPolls = 0;
  while (Date.now() < deadline) {
    const scrollOffset = attempt === 1 ? 650 : attempt === 2 ? 1300 : 0;
    attempt += 1;
    const latest = await readExtractedProductsFromTab(tabId, store.baseUrl, scrollOffset);
    const all = mergeProducts(latest);

    if (spec && all.some((p) => matchesBrowserProduct(p, spec))) {
      // Breve leitura complementar para capturar eventuais cards mais baratos logo abaixo
      await sleep(250);
      return mergeProducts(await readExtractedProductsFromTab(tabId, store.baseUrl, 700));
    }
    if (hasQueryMatch(all, query)) {
      stableQueryPolls += 1;
      if (stableQueryPolls >= 2 && attempt >= 3) {
        return all;
      }
    }
    await sleep(300);
  }
  return [...accumulated.values()];
}

async function submitSearchViaInputInTab(tabId, store, query, spec = null) {
  await navigateAndWaitReady(tabId, store.baseUrl, 9000);
  await sleep(1000);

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
  await sleep(700);
  return waitForSearchResultsInTab(tabId, store, query, spec);
}

function buildBrowserTerms(spec) {
  const terms = [];
  if (spec.browserQuery) {
    terms.push(spec.browserQuery);
    if (spec.browserQuery.includes(",")) {
      terms.push(spec.browserQuery.replace(/,/g, "."));
    }
  }
  const is1000Mg =
    /\b1000\s*mg\b/i.test(`${spec.label || ""} ${spec.dosageMg || ""}`) ||
    String(spec.dosageMg || "").trim() === "1000";
  if (is1000Mg && spec.query) {
    terms.push(`${spec.query} 1g`);
  }
  if (spec.query && !terms.includes(spec.query)) {
    terms.push(spec.query);
  }
  return [...new Set(terms.filter(Boolean))];
}

async function queryBrowserStoreInTab(store, medications) {
  const firstTerms = medications.length > 0 ? buildBrowserTerms(medications[0]) : [];
  const initialUrl =
    firstTerms.length > 0
      ? store.searchTemplate.replace("{query}", encodeSearchTerm(firstTerms[0]))
      : store.baseUrl;
  const tab = await chrome.tabs.create({ url: initialUrl, active: false });
  activeScraperTabIds.add(tab.id);
  const quotes = {};
  const pageCache = new Map();
  let preferInputSearch = false;
  let initialConsumed = false;

  try {
    await waitForInitialTabLoad(tab.id, 9000);
    for (const spec of medications) {
      const terms = buildBrowserTerms(spec);

      let matched = [];
      for (const term of terms) {
        if (!pageCache.has(term)) {
          let extracted = [];
          if (!preferInputSearch) {
            if (!initialConsumed && term === firstTerms[0]) {
              initialConsumed = true;
            } else {
              const url = store.searchTemplate.replace("{query}", encodeSearchTerm(term));
              await navigateAndWaitReady(tab.id, url, 9000);
            }
            extracted = await waitForSearchResultsInTab(tab.id, store, term, spec);
          }
          if (extracted.length === 0) {
            const viaInput = await submitSearchViaInputInTab(tab.id, store, term, spec);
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
    activeScraperTabIds.delete(tab.id);
    await chrome.tabs.remove(tab.id).catch(() => {});
  }
  return quotes;
}

async function runBrowserStoresInParallel(stores, medications, quotesByStore, warnings, maxTabs = 3) {
  let cursor = 0;
  const worker = async () => {
    while (cursor < stores.length) {
      const idx = cursor;
      cursor += 1;
      const bStore = stores[idx];
      try {
        quotesByStore[bStore.name] = await queryBrowserStoreInTab(bStore, medications);
      } catch (err) {
        warnings.push(`${bStore.name}: ${err.message}`);
        quotesByStore[bStore.name] = {};
      }
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(maxTabs, stores.length) }, () => worker())
  );
}

let audioCtx = null;

function ensureAudioContext() {
  try {
    const AudioCtor = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtor) return null;
    if (!audioCtx || audioCtx.state === "closed") {
      audioCtx = new AudioCtor();
    }
    if (audioCtx.state === "suspended") {
      audioCtx.resume().catch(() => {});
    }
    return audioCtx;
  } catch {
    return null;
  }
}

async function playCompletionSound(isError = false) {
  try {
    const ctx = ensureAudioContext();
    if (!ctx) return;
    if (ctx.state === "suspended") {
      await ctx.resume().catch(() => {});
    }
    const notes = isError
      ? [
          { freq: 440, start: 0, duration: 0.14, peak: 0.06 },
          { freq: 349.23, start: 0.14, duration: 0.22, peak: 0.06 },
        ]
      : [
          { freq: 523.25, start: 0, duration: 0.12, peak: 0.07 },
          { freq: 659.25, start: 0.1, duration: 0.14, peak: 0.08 },
          { freq: 783.99, start: 0.21, duration: 0.24, peak: 0.07 },
        ];
    const now = ctx.currentTime;
    for (const note of notes) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(note.freq, now + note.start);
      gain.gain.setValueAtTime(0.0001, now + note.start);
      gain.gain.exponentialRampToValueAtTime(note.peak, now + note.start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + note.start + note.duration);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + note.start);
      osc.stop(now + note.start + note.duration + 0.02);
    }
  } catch {
    // Sem suporte de áudio no ambiente
  }
}

async function runComparison() {
  if (isComparing) return;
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

  isComparing = true;
  ensureAudioContext();
  els.compareBtn.disabled = true;
  renderResults(null);
  const quotesByStore = {};
  const warnings = [];

  try {
    const allNames = [...activeVtex, ...activeBrowser].map((s) => s.name).join(", ");
    setStatus(`Consultando em paralelo: ${allNames}...`);

    const vtexTask =
      activeVtex.length > 0
        ? Promise.all(
            activeVtex.map(async (store) => {
              try {
                quotesByStore[store.name] = await findCheapestInVtexStore(store, activeMeds, cep);
              } catch (err) {
                warnings.push(`${store.name}: ${err.message}`);
                quotesByStore[store.name] = {};
              }
            })
          )
        : Promise.resolve();

    const browserTask =
      activeBrowser.length > 0
        ? runBrowserStoresInParallel(activeBrowser, activeMeds, quotesByStore, warnings, 3)
        : Promise.resolve();

    await Promise.all([vtexTask, browserTask]);

    state.lastResult = {
      cep,
      generatedAt: new Date().toISOString(),
      medications: state.medications,
      quotesByStore,
    };
    await Promise.all([saveState(), saveLastResult(state.lastResult)]);
    renderResults(state.lastResult);
    const allEmpty =
      warnings.length > 0 && Object.values(quotesByStore).every((q) => Object.keys(q).length === 0);
    setStatus(
      warnings.length > 0
        ? `Comparação concluída com avisos: ${warnings.join(" | ")}`
        : "Comparação concluída com sucesso!",
      allEmpty
    );
    playCompletionSound(allEmpty);
  } catch (err) {
    setStatus(`Erro durante a consulta: ${err.message}`, true);
    playCompletionSound(true);
  } finally {
    isComparing = false;
    els.compareBtn.disabled = false;
  }
}

function openReportTab(autoPrint = false) {
  if (!state.lastResult) return;
  const path = autoPrint ? "report/report.html?autoprint=1" : "report/report.html";
  chrome.tabs.create({ url: chrome.runtime.getURL(path) }).catch(() => {});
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

    let safeHref = "";
    try {
      const parsedUrl = new URL(entry.value);
      if (parsedUrl.protocol === "http:" || parsedUrl.protocol === "https:") {
        safeHref = parsedUrl.toString();
      }
    } catch {
      // Não é uma URL válida
    }

    if (safeHref) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "btn-chip";
      btn.style.marginTop = "4px";
      btn.textContent = "Abrir página da receita ↗";
      btn.addEventListener("click", () => {
        chrome.tabs.create({ url: safeHref }).catch(() => {});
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

function ensureUniqueMedKeys(items, existingMeds = []) {
  const used = new Set(existingMeds.map((m) => m.key));
  return items.map((med) => {
    let candidateKey = med.key || `rx_${Date.now()}_${++rxKeySeq}`;
    while (used.has(candidateKey)) {
      candidateKey = `${med.key || "rx"}_${Date.now()}_${++rxKeySeq}`;
    }
    used.add(candidateKey);
    return { ...med, key: candidateKey };
  });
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
    state.medications = ensureUniqueMedKeys(chosen, []);
    state.lastResult = null;
    saveLastResult(null);
    renderResults(null);
  } else {
    state.medications = [
      ...state.medications,
      ...ensureUniqueMedKeys(chosen, state.medications),
    ];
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
    event.target.value = "";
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
    saveLastResult(null);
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
  els.openReportBtn.addEventListener("click", () => openReportTab(false));
  els.exportPdfBtn.addEventListener("click", () => openReportTab(true));
}

async function init() {
  const stored = await chrome.storage.local.get([
    "cep",
    "showAllStores",
    "medications",
    "enabledStores",
  ]);
  if (stored.cep) state.cep = stored.cep;
  if (typeof stored.showAllStores === "boolean") state.showAllStores = stored.showAllStores;
  if (Array.isArray(stored.medications)) {
    state.medications = stored.medications.map(enrichMedicationSus);
  }
  if (stored.enabledStores && typeof stored.enabledStores === "object") {
    state.enabledStores = { ...state.enabledStores, ...stored.enabledStores };
  }
  state.lastResult = null;

  els.cepInput.value = formatCep(state.cep);
  els.showAllStoresCb.checked = state.showAllStores;
  renderStores();
  renderMedications();
  renderResults(null);
  wireEvents();
}

init().catch((err) => {
  setStatus(`Erro ao iniciar extensão: ${err.message}`, true);
});
