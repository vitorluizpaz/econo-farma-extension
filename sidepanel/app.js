/** Controlador do Side Panel: gerencia receita, consulta VTEX + abas logadas e gera HTML. */

import {
  ALL_STORES,
  DEFAULT_CEP,
  createCustomMedication,
  createStarterMedications,
  enrichMedicationSus,
  getMedicationPackageIssue,
} from "../src/core/catalog.js";
import {
  deleteAccount,
  getAuthMode,
  getAuthState,
  loadAccountData,
  loginAccount,
  logoutAccount,
  registerAccount,
  requestPasswordReset,
  saveAccountData,
} from "../src/core/auth.js";
import {
  buildBrowserTerms,
  computeSearchScrollOffset,
  extractProductsFromSnapshot,
  hasQueryMatch,
  shouldFinishSearchWait,
} from "../src/core/dom_extractor.js";
import {
  checkComparisonEligibility,
  consumeFreeTrial,
  consumeLifetimeComparison,
  getEntitlementState,
  redeemActivationCode,
  startMercadoPagoCheckout,
} from "../src/core/freemium.js";
import {
  formatCep,
  hasExplicitDosageMatch,
  matchesBrowserProduct,
  normalizeCep,
} from "../src/core/matching.js";
import { getStoresForCep } from "../src/core/regions.js";
import { DEFAULT_RADIUS_KM, filterStoresByRadius, normalizeRadiusKm } from "../src/core/radius.js";
import { extractTextFromPdfBuffer } from "../src/core/pdf_text.js";
import { parsePrescriptionText } from "../src/core/prescription_parser.js";
import { classifyMedicationSus } from "../src/core/sus_catalog.js";
import { findCheapestInVtexStore } from "../src/core/vtex.js";

const els = {
  authView: document.getElementById("auth-view"),
  authModeNote: document.getElementById("auth-mode-note"),
  authTabLogin: document.getElementById("auth-tab-login"),
  authTabSignup: document.getElementById("auth-tab-signup"),
  authStatusBox: document.getElementById("auth-status-box"),
  authLoginForm: document.getElementById("auth-login-form"),
  authLoginEmail: document.getElementById("auth-login-email"),
  authLoginPassword: document.getElementById("auth-login-password"),
  authLoginSubmit: document.getElementById("auth-login-submit"),
  authForgotBtn: document.getElementById("auth-forgot-btn"),
  authSignupForm: document.getElementById("auth-signup-form"),
  authSignupName: document.getElementById("auth-signup-name"),
  authSignupEmail: document.getElementById("auth-signup-email"),
  authSignupPassword: document.getElementById("auth-signup-password"),
  authSignupConfirm: document.getElementById("auth-signup-confirm"),
  authSignupSubmit: document.getElementById("auth-signup-submit"),
  authPrivacyNote: document.getElementById("auth-privacy-note"),
  appView: document.getElementById("app-view"),
  accountAvatar: document.getElementById("account-avatar"),
  accountName: document.getElementById("account-name"),
  accountEmail: document.getElementById("account-email"),
  toggleAccountBtn: document.getElementById("toggle-account-btn"),
  logoutBtn: document.getElementById("logout-btn"),
  accountPanel: document.getElementById("account-panel"),
  closeAccountBtn: document.getElementById("close-account-btn"),
  accountCreatedAt: document.getElementById("account-created-at"),
  deleteAccountForm: document.getElementById("delete-account-form"),
  deleteAccountPassword: document.getElementById("delete-account-password"),
  accountStatusBox: document.getElementById("account-status-box"),
  deleteAccountBtn: document.getElementById("delete-account-btn"),
  planBanner: document.getElementById("plan-banner"),
  planBannerText: document.getElementById("plan-banner-text"),
  planUpgradeLink: document.getElementById("plan-upgrade-link"),
  paywallCard: document.getElementById("paywall-card"),
  paywallCheckoutBtn: document.getElementById("paywall-checkout-btn"),
  paywallRefreshBtn: document.getElementById("paywall-refresh-btn"),
  paywallToggleCodeBtn: document.getElementById("paywall-toggle-code-btn"),
  activationCodeForm: document.getElementById("activation-code-form"),
  activationCodeInput: document.getElementById("activation-code-input"),
  activationCodeSubmit: document.getElementById("activation-code-submit"),
  paywallStatusBox: document.getElementById("paywall-status-box"),
  cepInput: document.getElementById("cep-input"),
  radiusSelect: document.getElementById("radius-select"),
  regionPill: document.getElementById("region-pill"),
  showAllStoresCb: document.getElementById("show-all-stores-cb"),
  storesList: document.getElementById("stores-list"),
  radiusNote: document.getElementById("radius-note"),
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
  couponFooter: document.getElementById("coupon-footer"),
  discreetCouponBtn: document.getElementById("discreet-coupon-btn"),
  discreetCouponForm: document.getElementById("discreet-coupon-form"),
  discreetCouponInput: document.getElementById("discreet-coupon-input"),
  discreetCouponSubmit: document.getElementById("discreet-coupon-submit"),
  discreetCouponStatus: document.getElementById("discreet-coupon-status"),
};

function buildDefaultUserState() {
  return {
    cep: DEFAULT_CEP,
    radiusKm: DEFAULT_RADIUS_KM,
    showAllStores: false,
    medications: createStarterMedications(),
    enabledStores: Object.fromEntries(ALL_STORES.map((s) => [s.id, s.defaultEnabled])),
  };
}

let currentAccount = null;
let currentEntitlement = null;
let pendingCheckoutCheck = false;
let radiusLookupSeq = 0;
let currentRadiusFilter = null;
let state = {
  ...buildDefaultUserState(),
  lastResult: null,
};
let pendingRxItems = [];
let isComparing = false;
let rxKeySeq = 0;
let rxImportSequence = 0;
let visibleScraperTask = Promise.resolve();
const comparisonDisabledControls = new Map();
const activeScraperTabIds = new Set();

function cleanupScraperTabs() {
  for (const tabId of activeScraperTabIds) {
    chrome.tabs.remove(tabId).catch(() => {});
  }
  activeScraperTabIds.clear();
}

window.addEventListener("pagehide", cleanupScraperTabs);

function setBoxStatus(box, message, isError = false) {
  if (!message) {
    box.classList.add("is-hidden");
    return;
  }
  box.textContent = message;
  box.classList.toggle("is-error", isError);
  box.classList.remove("is-hidden");
}

function setStatus(message, isError = false) {
  setBoxStatus(els.statusBox, message, isError);
}

function setAuthStatus(message, isError = false) {
  setBoxStatus(els.authStatusBox, message, isError);
}

function setAccountStatus(message, isError = false) {
  setBoxStatus(els.accountStatusBox, message, isError);
}

function setPaywallStatus(message, isError = false) {
  setBoxStatus(els.paywallStatusBox, message, isError);
}

function setDiscreetCouponStatus(message, isError = false) {
  setBoxStatus(els.discreetCouponStatus, message, isError);
}

function renderPlanUI(entitlement, forceShowPaywall = false) {
  currentEntitlement = entitlement;
  if (!entitlement) {
    els.paywallCard.classList.add("is-hidden");
    els.couponFooter.classList.add("is-hidden");
    return;
  }

  if (entitlement.isLifetime) {
    if (entitlement.monthlyLimitReached) {
      els.planBanner.className = "plan-banner plan-banner--locked";
      els.planBannerText.textContent = `Limite mensal atingido (${entitlement.monthlyComparisonsUsed}/${entitlement.lifetimeMonthlyLimit})`;
      els.compareBtn.textContent = "Limite mensal atingido";
    } else {
      els.planBanner.className = "plan-banner plan-banner--pro";
      els.planBannerText.textContent = `Acesso Vitalício ✓ • ${entitlement.monthlyComparisonsUsed}/${entitlement.lifetimeMonthlyLimit} no mês`;
      els.compareBtn.textContent = "Comparar Preços Agora";
    }
    els.planUpgradeLink.classList.add("is-hidden");
    els.paywallCard.classList.add("is-hidden");
    els.couponFooter.classList.add("is-hidden");
    return;
  }

  els.couponFooter.classList.remove("is-hidden");

  if (entitlement.trialUsed) {
    els.planBanner.className = "plan-banner plan-banner--locked";
    els.planBannerText.textContent = "Teste gratuito usado (1/1)";
    els.planUpgradeLink.classList.remove("is-hidden");
    els.planUpgradeLink.textContent = `Desbloquear ${entitlement.lifetimePriceLabel}`;
    els.paywallCard.classList.remove("is-hidden");
    els.compareBtn.textContent = `Desbloquear Vitalício — ${entitlement.lifetimePriceLabel}`;
    return;
  }

  els.planBanner.className = "plan-banner";
  els.planBannerText.textContent = `Plano Gratuito • 1 comparação grátis (até ${entitlement.maxFreeMedications} remédios)`;
  els.planUpgradeLink.classList.remove("is-hidden");
  els.planUpgradeLink.textContent = `Vitalício ${entitlement.lifetimePriceLabel}`;
  els.paywallCard.classList.toggle("is-hidden", !forceShowPaywall);
  els.compareBtn.textContent = "Comparar Preços Agora (1 grátis)";
}

function getInitials(name) {
  const parts = String(name || "")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return "CO";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

function setAuthTab(mode) {
  const isSignup = mode === "signup";
  els.authTabLogin.classList.toggle("is-active", !isSignup);
  els.authTabSignup.classList.toggle("is-active", isSignup);
  els.authTabLogin.setAttribute("aria-selected", String(!isSignup));
  els.authTabSignup.setAttribute("aria-selected", String(isSignup));
  els.authLoginForm.classList.toggle("is-hidden", isSignup);
  els.authSignupForm.classList.toggle("is-hidden", !isSignup);
  setAuthStatus("");
}

function showAuthGate(mode = "login") {
  currentAccount = null;
  currentEntitlement = null;
  pendingCheckoutCheck = false;
  radiusLookupSeq += 1;
  currentRadiusFilter = null;
  state = {
    ...buildDefaultUserState(),
    lastResult: null,
  };
  els.accountPanel.classList.add("is-hidden");
  setPrescriptionDrawer(null);
  els.deleteAccountForm.reset();
  setAccountStatus("");
  setStatus("");
  renderResults(null);
  els.authForgotBtn.classList.toggle("is-hidden", getAuthMode() !== "supabase");
  els.authModeNote.textContent =
    getAuthMode() === "supabase"
      ? "Entre ou crie sua conta para sincronizar sua receita entre dispositivos."
      : "Entre ou crie sua conta local neste navegador para salvar sua receita e preferências.";
  els.appView.classList.add("is-hidden");
  els.authView.classList.remove("is-hidden");
  setAuthTab(mode);
}

async function loadAccountRadiusPref(accountId) {
  if (!accountId) return 0;
  try {
    const stored = await chrome.storage.local.get(["accountLocalPrefs"]);
    return normalizeRadiusKm(stored?.accountLocalPrefs?.[accountId]?.radiusKm ?? DEFAULT_RADIUS_KM);
  } catch {
    return DEFAULT_RADIUS_KM;
  }
}

async function saveAccountRadiusPref(accountId, radiusKm) {
  if (!accountId) return;
  try {
    const stored = await chrome.storage.local.get(["accountLocalPrefs"]);
    const prev = stored?.accountLocalPrefs && typeof stored.accountLocalPrefs === "object"
      ? stored.accountLocalPrefs
      : {};
    await chrome.storage.local.set({
      accountLocalPrefs: {
        ...prev,
        [accountId]: { ...(prev[accountId] || {}), radiusKm: normalizeRadiusKm(radiusKm) },
      },
    });
  } catch {
    // Ignora falha não-crítica de preferência local
  }
}

async function enterAuthenticatedApp(account) {
  currentAccount = account;
  const defaults = buildDefaultUserState();
  const [userData, savedRadiusKm, entitlement] = await Promise.all([
    loadAccountData(account.id, defaults),
    loadAccountRadiusPref(account.id),
    getEntitlementState(account.id),
  ]);
  currentRadiusFilter = null;
  const effectiveRadiusKm = normalizeRadiusKm(
    Number(userData.radiusKm || 0) > 0 ? userData.radiusKm : savedRadiusKm
  );
  state = {
    cep: userData.cep || DEFAULT_CEP,
    radiusKm: effectiveRadiusKm,
    showAllStores: Boolean(userData.showAllStores),
    medications: Array.isArray(userData.medications)
      ? userData.medications.map(enrichMedicationSus)
      : defaults.medications,
    enabledStores: { ...defaults.enabledStores, ...(userData.enabledStores || {}) },
    lastResult: null,
  };

  els.accountAvatar.textContent = getInitials(account.name);
  els.accountName.textContent = account.name;
  els.accountEmail.textContent = account.email;
  const createdDate = account.createdAt ? new Date(account.createdAt) : null;
  const syncLabel = getAuthMode() === "supabase" ? "sincronizada via Supabase" : "local neste navegador";
  els.accountCreatedAt.textContent =
    createdDate && !Number.isNaN(createdDate.getTime())
      ? `Conta criada em ${createdDate.toLocaleDateString("pt-BR")} (${syncLabel}).`
      : `Conta ativa (${syncLabel}).`;

  els.cepInput.value = formatCep(state.cep);
  els.radiusSelect.value = String(normalizeRadiusKm(state.radiusKm));
  els.showAllStoresCb.checked = state.showAllStores;
  els.radiusSelect.disabled = state.showAllStores;
  els.activationCodeForm.classList.add("is-hidden");
  els.activationCodeForm.reset();
  els.paywallToggleCodeBtn.classList.remove("is-active");
  els.paywallToggleCodeBtn.setAttribute("aria-expanded", "false");
  setPaywallStatus("");
  els.discreetCouponForm.classList.add("is-hidden");
  els.discreetCouponForm.reset();
  els.discreetCouponBtn.classList.remove("is-active");
  els.discreetCouponBtn.setAttribute("aria-expanded", "false");
  setDiscreetCouponStatus("");
  renderPlanUI(entitlement);
  refreshRadiusAndRenderStores();
  renderMedications();
  renderResults(null);
  els.accountPanel.classList.add("is-hidden");
  els.deleteAccountForm.reset();
  setAccountStatus("");
  setStatus("");
  setAuthStatus("");
  els.authLoginForm.reset();
  els.authSignupForm.reset();
  els.authView.classList.add("is-hidden");
  els.appView.classList.remove("is-hidden");
}

function saveState(invalidateResult = true) {
  if (invalidateResult) {
    state.lastResult = null;
    renderResults(null);
  }
  if (!currentAccount?.id) return Promise.resolve();
  return saveAccountData(currentAccount.id, {
    cep: state.cep,
    radiusKm: state.radiusKm,
    showAllStores: state.showAllStores,
    medications: state.medications,
    enabledStores: state.enabledStores,
  }).catch((err) => setStatus(`Erro ao salvar preferências: ${err.message}`, true));
}

function saveLastResult(result) {
  return chrome.storage.local.set({ lastResult: result });
}

function setComparisonBusy(busy) {
  if (busy) {
    for (const control of document.querySelectorAll("input, button, textarea, select")) {
      if ([els.compareBtn, els.openReportBtn, els.exportPdfBtn].includes(control)) continue;
      comparisonDisabledControls.set(control, control.disabled);
      control.disabled = true;
    }
  } else {
    for (const [control, disabled] of comparisonDisabledControls) control.disabled = disabled;
    comparisonDisabledControls.clear();
  }
  els.compareBtn.disabled = busy;
}

function getEffectiveRadiusKm() {
  return state.showAllStores ? 0 : normalizeRadiusKm(state.radiusKm);
}

function getActiveRadiusKey() {
  const digits = String(state.cep || "").replace(/\D/g, "");
  return `${digits}:${getEffectiveRadiusKm()}`;
}

function renderStores(radiusState = null) {
  const { region, stores: regionalStores } = getStoresForCep(ALL_STORES, state.cep, state.showAllStores);
  const cleanRadius = getEffectiveRadiusKm();
  const activeFilter =
    cleanRadius > 0 && radiusState && radiusState.key === getActiveRadiusKey() ? radiusState : null;
  const stores = activeFilter ? activeFilter.stores : regionalStores;
  const distancesByStoreId = activeFilter ? activeFilter.distancesByStoreId : {};

  if (cleanRadius > 0 && activeFilter) {
    const place = activeFilter.geo?.district || activeFilter.geo?.city || region.label;
    els.regionPill.textContent = `${place}: ${stores.length} ${stores.length === 1 ? "rede encontrada" : "redes encontradas"} em até ${cleanRadius} km`;
  } else if (cleanRadius > 0) {
    els.regionPill.textContent = `Buscando farmácias em até ${cleanRadius} km de ${formatCep(state.cep)}...`;
  } else {
    els.regionPill.textContent = `Região detectada: ${region.label} (${stores.length} farmácias disponíveis)`;
  }

  els.storesList.innerHTML = "";
  els.pbmActions.innerHTML = "";

  if (activeFilter?.error) {
    els.radiusNote.className = "radius-note radius-note--warn";
    els.radiusNote.textContent = `Não foi possível filtrar pelo raio agora (${activeFilter.error}). Exibindo todas as farmácias da região.`;
    els.radiusNote.classList.remove("is-hidden");
  } else if (activeFilter && stores.length === 0) {
    const localHint =
      activeFilter.unmappedNearby?.length > 0
        ? ` Farmácias locais próximas no mapa: ${activeFilter.unmappedNearby.map((u) => `${u.name} (${u.formattedDistance})`).join(", ")}.`
        : "";
    els.radiusNote.className = "radius-note radius-note--warn";
    els.radiusNote.textContent = `Nenhuma das 14 redes consultáveis foi encontrada em até ${cleanRadius} km.${localHint} Aumente o raio máximo (ex.: 10 km ou 25 km).`;
    els.radiusNote.classList.remove("is-hidden");
  } else if (activeFilter && activeFilter.excludedStores.length > 0) {
    els.radiusNote.className = "radius-note";
    els.radiusNote.textContent = `Fora do raio de ${cleanRadius} km (ou sem filial mapeada no OpenStreetMap): ${activeFilter.excludedStores.map((s) => s.name).join(", ")}.`;
    els.radiusNote.classList.remove("is-hidden");
  } else {
    els.radiusNote.classList.add("is-hidden");
  }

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

    const distInfo = distancesByStoreId[store.id];
    if (distInfo?.formattedDistance) {
      const distBadge = document.createElement("span");
      distBadge.className = "store-dist";
      distBadge.textContent = distInfo.formattedDistance;
      distBadge.title = distInfo.branchName ? `Filial mais próxima: ${distInfo.branchName}` : "";
      label.append(distBadge);
    }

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

async function resolveCurrentRadiusFilter() {
  const cleanRadius = getEffectiveRadiusKm();
  if (cleanRadius <= 0) {
    currentRadiusFilter = null;
    return null;
  }
  const key = getActiveRadiusKey();
  if (currentRadiusFilter && currentRadiusFilter.key === key && !currentRadiusFilter.error) {
    return currentRadiusFilter;
  }
  const { stores: regionalStores } = getStoresForCep(ALL_STORES, state.cep, state.showAllStores);
  try {
    const filtered = await filterStoresByRadius(regionalStores, state.cep, cleanRadius);
    const record = { key, ...filtered, error: "" };
    currentRadiusFilter = record;
    return record;
  } catch (err) {
    const fallback = {
      key,
      radiusKm: cleanRadius,
      geo: null,
      stores: regionalStores,
      excludedStores: [],
      distancesByStoreId: {},
      unmappedNearby: [],
      error: err.message,
    };
    currentRadiusFilter = fallback;
    return fallback;
  }
}

async function refreshRadiusAndRenderStores() {
  const seq = ++radiusLookupSeq;
  const cleanRadius = getEffectiveRadiusKm();
  if (cleanRadius <= 0) {
    currentRadiusFilter = null;
    renderStores(null);
    return;
  }
  const cachedKey = getActiveRadiusKey();
  if (currentRadiusFilter && currentRadiusFilter.key === cachedKey) {
    renderStores(currentRadiusFilter);
    return;
  }
  renderStores(null);
  const resolved = await resolveCurrentRadiusFilter();
  if (seq !== radiusLookupSeq) return;
  renderStores(resolved);
}

function renderMedications() {
  const activeCount = state.medications.filter((m) => m.enabled !== false).length;
  els.medCount.textContent = String(activeCount);
  els.medsList.innerHTML = "";

  if (state.medications.length === 0) {
    const empty = document.createElement("div");
    empty.className = "meds-empty";
    empty.textContent = "Sua receita está vazia. Clique em '+ Adicionar' ou use 'Receita QR/PDF' para incluir seus medicamentos.";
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
    const sus = classifyMedicationSus(med, { cep: state.cep });
    const susPill = document.createElement("span");
    susPill.className = sus.inAltoCusto
      ? "pill pill--high"
      : sus.inSus
        ? "pill pill--sus"
        : "pill pill--none";
    susPill.textContent = sus.badge;
    susPill.title = sus.detail;
    badges.append(susPill);
    if (sus.inFarmaciaPopular) {
      const fpPill = document.createElement("span");
      fpPill.className =
        sus.farmaciaPopularStatus === "exact" ? "pill pill--fp" : "pill pill--fp-warn";
      fpPill.textContent = sus.farmaciaPopularBadge;
      fpPill.title = sus.farmaciaPopularDetail;
      badges.append(fpPill);
    }
    if (sus.inRemume && (!sus.inSus || sus.remumeStatus === "city")) {
      const remumePill = document.createElement("span");
      remumePill.className =
        sus.remumeStatus === "city" ? "pill pill--remume" : "pill pill--remume-soft";
      remumePill.textContent = sus.remumeBadge;
      remumePill.title = sus.remumeDetail;
      badges.append(remumePill);
    }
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
  let snapshot;
  try {
    const tabInfo = await chrome.tabs.get(tabId);
    const curUrl = tabInfo?.url || "";
    if (!curUrl || /^(about:|chrome:|chrome-error:|edge:|devtools:)/i.test(curUrl)) {
      return { products: [], pendingPrices: false };
    }
    const results = await chrome.scripting.executeScript({
      target: { tabId },
      args: [scrollY],
      func: (targetScrollY) => {
        const pageText = (document.body?.innerText || "").slice(0, 2000);
        if (/access denied|acesso negado|attention required/i.test(document.title) ||
            (!pageText.includes("R$") && /access denied|acesso negado|verify you are human|verifique que voc[eê] [eé] humano/i.test(pageText))) {
          return { error: "A farmácia bloqueou o acesso automatizado. Abra o site no Chrome para conferir a oferta e o login." };
        }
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
          "article[data-item-id], article[data-card], [data-item-id], [data-card], article, a[href*='/p-'], [data-testid*='product-card' i], [class*='product-card' i], .product-card, .card-produto"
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
          if (!rawQuick.includes("R$") || rawQuick.length > 2800) return null;
          const anchor = card.tagName === "A" ? card : card.querySelector("a[href]");
          if (!anchor) return null;
          if (checkMulti && isSimpleMultiWrapper(card)) return null;

          const cardText = spacedText(card);
          if (!cardText.includes("R$") || cardText.length > 2400) return null;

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

        const pendingPrices = [
          ...document.querySelectorAll(
            "article[data-item-id], article[data-card], [data-item-id], [data-card], [data-testid*='product-card' i], .product-card, .card-produto"
          ),
        ].some(
          (card) =>
            (card.tagName === "A" || Boolean(card.querySelector("a[href]"))) &&
            (card.textContent || "").length < 2800 &&
            !card.textContent.includes("R$") &&
            !/indispon[ií]vel|esgotado|avise-?me/i.test(card.textContent)
        );
        return { jsonTexts, cards, pendingPrices };
      },
    });
    snapshot = results?.[0]?.result;
  } catch {
    return { products: [], pendingPrices: false };
  }
  if (snapshot?.error) throw new Error(snapshot.error);
  return { products: extractProductsFromSnapshot(snapshot, baseUrl), pendingPrices: Boolean(snapshot?.pendingPrices) };
}

async function waitForSearchResultsInTab(tabId, store, query, spec = null) {
  const startedAt = Date.now();
  let deadline = startedAt + 9000;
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
  let prevCount = 0;
  let stagnantPolls = 0;
  while (Date.now() < deadline) {
    const scrollOffset = computeSearchScrollOffset(attempt);
    attempt += 1;
    const latest = await readExtractedProductsFromTab(tabId, store.baseUrl, scrollOffset);
    if (latest.pendingPrices) deadline = startedAt + 25000;
    const all = mergeProducts(latest.products);

    if (all.length > prevCount) {
      prevCount = all.length;
      stagnantPolls = 0;
    } else {
      stagnantPolls += 1;
    }

    const specMatched = Boolean(spec && all.some((p) => matchesBrowserProduct(p, spec)));
    if (specMatched) {
      // Breve leitura complementar para capturar eventuais cards mais baratos logo abaixo
      await sleep(250);
      const extra = await readExtractedProductsFromTab(tabId, store.baseUrl, 700);
      return mergeProducts(extra.products);
    }

    const hasQuery = hasQueryMatch(all, query);
    if (hasQuery) {
      stableQueryPolls += 1;
    }
    if (
      shouldFinishSearchWait({
        hasSpec: Boolean(spec),
        specMatched,
        hasQuery,
        pendingPrices: latest.pendingPrices,
        attempt,
        stableQueryPolls,
        stagnantPolls,
      })
    ) {
      return all;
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

async function queryBrowserStoreInTab(store, medications, restoreTabId = null) {
  const firstTerms = medications.length > 0 ? buildBrowserTerms(medications[0]) : [];
  const initialUrl =
    firstTerms.length > 0
      ? store.searchTemplate.replace("{query}", encodeSearchTerm(firstTerms[0]))
      : store.baseUrl;
  const tab = await chrome.tabs.create({ url: initialUrl, active: Boolean(store.requiresActiveTab) });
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
          if (extracted.length === 0 || !hasQueryMatch(extracted, term)) {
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
        const explicitMatched = matched.filter(
          (p) => hasExplicitDosageMatch(p.name, spec) || (p.context && hasExplicitDosageMatch(p.context, spec))
        );
        const pool = explicitMatched.length > 0 ? explicitMatched : matched;
        const cheapest = pool.reduce((best, cur) => (cur.price < best.price ? cur : best));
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
    if (store.requiresActiveTab && restoreTabId != null) {
      const [currentTab] = await chrome.tabs.query({ active: true, windowId: tab.windowId }).catch(() => []);
      if (currentTab?.id === tab.id) {
        await chrome.tabs.update(restoreTabId, { active: true }).catch(() => {});
      }
    }
    activeScraperTabIds.delete(tab.id);
    await chrome.tabs.remove(tab.id).catch(() => {});
  }
  return quotes;
}

function queryBrowserStore(store, medications) {
  if (!store.requiresActiveTab) return queryBrowserStoreInTab(store, medications);
  const task = visibleScraperTask.then(async () => {
    const [originalTab] = await chrome.tabs.query({ active: true, currentWindow: true });
    return queryBrowserStoreInTab(store, medications, originalTab?.id);
  });
  visibleScraperTask = task.catch(() => {});
  return task;
}

async function runBrowserStoresInParallel(stores, medications, quotesByStore, warnings, maxTabs = 3) {
  let cursor = 0;
  const worker = async () => {
    while (cursor < stores.length) {
      const idx = cursor;
      cursor += 1;
      const bStore = stores[idx];
      try {
        quotesByStore[bStore.name] = await queryBrowserStore(bStore, medications);
        if (Object.keys(quotesByStore[bStore.name]).length === 0) {
          warnings.push(`${bStore.name}: nenhuma oferta lida. Confira o carregamento, o login e o CEP no site da farmácia.`);
        }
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
  if (isComparing || !currentAccount) return;

  const preCheck = await checkComparisonEligibility(currentAccount.id, 1);
  if (!preCheck.allowed && (preCheck.reason === "trial_exhausted" || preCheck.reason === "monthly_limit_reached")) {
    renderPlanUI(preCheck.entitlement, preCheck.reason === "trial_exhausted");
    setStatus(preCheck.message, true);
    if (preCheck.reason === "trial_exhausted") {
      els.paywallCard.scrollIntoView?.({ behavior: "smooth", block: "nearest" });
    }
    return;
  }

  let cep;
  try {
    cep = normalizeCep(els.cepInput.value);
  } catch (err) {
    setStatus(err.message, true);
    return;
  }
  state.cep = cep;
  els.cepInput.value = formatCep(cep);

  const activeMeds = structuredClone(state.medications.filter(
    (m) => m.enabled !== false && Number.isSafeInteger(Number(m.quantity)) && Number(m.quantity) > 0
  ));
  if (activeMeds.length === 0) {
    setStatus("Selecione ou adicione pelo menos um medicamento ativo.", true);
    return;
  }
  const packageIssue = activeMeds.map(getMedicationPackageIssue).find(Boolean);
  if (packageIssue) {
    setStatus(`${packageIssue} Remova e adicione o item novamente para corrigir, ou desmarque-o para comparar os demais.`, true);
    return;
  }

  const eligibility = await checkComparisonEligibility(currentAccount.id, activeMeds.length);
  renderPlanUI(eligibility.entitlement, !eligibility.allowed);
  if (!eligibility.allowed) {
    setStatus(eligibility.message, true);
    els.paywallCard.scrollIntoView?.({ behavior: "smooth", block: "nearest" });
    return;
  }

  const { stores: regionalStores } = getStoresForCep(ALL_STORES, cep, state.showAllStores);
  let targetStores = regionalStores;
  const storeDistances = {};
  const activeRadiusKm = getEffectiveRadiusKm();
  if (activeRadiusKm > 0) {
    setStatus(`Localizando farmácias em até ${activeRadiusKm} km de ${formatCep(cep)}...`);
    const radiusResult = await resolveCurrentRadiusFilter();
    renderStores(radiusResult);
    targetStores = radiusResult.stores;
    for (const st of targetStores) {
      const dist = radiusResult.distancesByStoreId?.[st.id];
      if (dist?.formattedDistance) {
        storeDistances[st.name] = dist.formattedDistance;
      }
    }
    if (targetStores.length === 0) {
      setStatus(`Nenhuma das 14 redes foi encontrada em até ${activeRadiusKm} km deste CEP. Tente aumentar o raio máximo (ex.: 10 km ou 25 km).`, true);
      return;
    }
  }

  const activeVtex = targetStores.filter(
    (s) => s.type === "vtex" && (state.enabledStores[s.id] ?? s.defaultEnabled)
  );
  const activeBrowser = targetStores.filter(
    (s) => s.type === "browser" && (state.enabledStores[s.id] ?? s.defaultEnabled)
  );
  if (activeVtex.length === 0 && activeBrowser.length === 0) {
    setStatus("Marque pelo menos uma farmácia para consultar.", true);
    return;
  }

  isComparing = true;
  ensureAudioContext();
  state.lastResult = null;
  setComparisonBusy(true);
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

    const result = {
      accountId: currentAccount.id,
      cep,
      radiusKm: activeRadiusKm,
      storeDistances,
      generatedAt: new Date().toISOString(),
      medications: activeMeds,
      quotesByStore,
      warnings,
    };
    await Promise.all([saveState(false), saveLastResult(result)]);
    state.lastResult = result;
    renderResults(state.lastResult);

    const allEmpty = Object.values(quotesByStore).every((q) => Object.keys(q).length === 0);
    if (!allEmpty) {
      if (eligibility.reason === "free_trial") {
        const updatedEntitlement = await consumeFreeTrial(currentAccount.id);
        renderPlanUI(updatedEntitlement);
      } else if (eligibility.reason === "lifetime") {
        const updatedEntitlement = await consumeLifetimeComparison(currentAccount.id);
        renderPlanUI(updatedEntitlement);
      }
    }

    setStatus(
      allEmpty
        ? "Nenhuma oferta encontrada (seu limite de comparações não foi descontado). Confira os medicamentos, o CEP e as farmácias selecionadas."
        : warnings.length > 0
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
    setComparisonBusy(false);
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
    const sus = classifyMedicationSus(item);
    const susSpan = document.createElement("div");
    susSpan.className = "sp-muted";
    susSpan.textContent = [sus.badge, sus.farmaciaPopularBadge].filter(Boolean).join(" • ");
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
  const importSequence = ++rxImportSequence;
  setStatus(`Lendo receita "${file.name}"...`);
  renderRxQrBox([], []);
  renderRxPreview([]);
  els.rxTextInput.value = "";

  try {
    if (file.size > 20 * 1024 * 1024) throw new Error("O arquivo deve ter no máximo 20 MB.");
    const isPdf = file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf");
    if (isPdf) {
      const buffer = await file.arrayBuffer();
      const { text, links } = await extractTextFromPdfBuffer(buffer);
      if (importSequence !== rxImportSequence) return;
      if (text) {
        els.rxTextInput.value = text;
      }
      renderRxQrBox([], links);
      const warnings = [];
      const parsed = parsePrescriptionText(text, warnings);
      renderRxPreview(parsed);
      if (warnings.length > 0) {
        setStatus(`${parsed.length} medicamento(s) identificado(s). ${warnings.join(" ")}`, true);
      } else if (parsed.length > 0) {
        setStatus(`${parsed.length} medicamento(s) extraído(s) do PDF da receita.`);
      } else if (links.length > 0) {
        setStatus("PDF sem texto selecionável (imagem escaneada), mas o link do QR foi detectado. Abra ou cole o texto abaixo.");
      } else {
        setStatus("Não foi possível ler texto neste PDF (parece escaneado). Cole o texto da receita abaixo.", true);
      }
      return;
    }

    const qrValues = await detectQrCodesFromImageFile(file);
    if (importSequence !== rxImportSequence) return;
    renderRxQrBox(qrValues, []);
    const textFromQr = qrValues.filter((v) => !/^https?:\/\//i.test(v)).join("\n");
    const warnings = [];
    const parsed = textFromQr ? parsePrescriptionText(textFromQr, warnings) : [];
    renderRxPreview(parsed);

    if (warnings.length > 0) {
      setStatus(`${parsed.length} medicamento(s) identificado(s). ${warnings.join(" ")}`, true);
    } else if (parsed.length > 0) {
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
    if (importSequence !== rxImportSequence) return;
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
    saveLastResult(null).catch((err) => setStatus(`Erro ao apagar comparação: ${err.message}`, true));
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
  setPrescriptionDrawer(null);
  setStatus(`${chosen.length} medicamento(s) ${replaceExisting ? "definido(s) na" : "adicionado(s) à"} receita!`);
}

function setPrescriptionDrawer(mode) {
  const rxOpen = mode === "rx";
  const addOpen = mode === "add";
  els.rxImportBox.classList.toggle("is-hidden", !rxOpen);
  els.addForm.classList.toggle("is-hidden", !addOpen);
  els.toggleRxBtn.classList.toggle("is-active", rxOpen);
  els.toggleAddBtn.classList.toggle("is-active", addOpen);
  els.toggleRxBtn.setAttribute("aria-expanded", String(rxOpen));
  els.toggleAddBtn.setAttribute("aria-expanded", String(addOpen));
  if (addOpen) {
    els.newQuery.focus?.();
  }
}

function wireEvents() {
  els.authTabLogin.addEventListener("click", () => setAuthTab("login"));
  els.authTabSignup.addEventListener("click", () => setAuthTab("signup"));

  els.authLoginForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    els.authLoginSubmit.disabled = true;
    setAuthStatus("Verificando credenciais...");
    try {
      const account = await loginAccount({
        email: els.authLoginEmail.value,
        password: els.authLoginPassword.value,
      });
      await enterAuthenticatedApp(account);
    } catch (err) {
      setAuthStatus(err.message, true);
    } finally {
      els.authLoginSubmit.disabled = false;
    }
  });

  els.authSignupForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    els.authSignupSubmit.disabled = true;
    setAuthStatus("Criando conta...");
    try {
      const account = await registerAccount(
        {
          name: els.authSignupName.value,
          email: els.authSignupEmail.value,
          password: els.authSignupPassword.value,
          confirmPassword: els.authSignupConfirm.value,
        },
        undefined,
        buildDefaultUserState()
      );
      if (account.needsEmailConfirmation) {
        const email = els.authSignupEmail.value.trim();
        els.authSignupForm.reset();
        setAuthTab("login");
        els.authLoginEmail.value = email;
        setAuthStatus("Conta criada! Confirme seu e-mail para entrar no Comprimi.");
        return;
      }
      await enterAuthenticatedApp(account);
    } catch (err) {
      setAuthStatus(err.message, true);
    } finally {
      els.authSignupSubmit.disabled = false;
    }
  });

  els.authForgotBtn.addEventListener("click", async () => {
    const email = els.authLoginEmail.value.trim();
    if (!email) {
      setAuthStatus("Digite seu e-mail acima e clique novamente em Esqueci minha senha.", true);
      return;
    }
    els.authForgotBtn.disabled = true;
    setAuthStatus("Enviando link de redefinição de senha...");
    try {
      await requestPasswordReset(email);
      setAuthStatus("Se o e-mail estiver cadastrado, enviamos um link de redefinição para sua caixa de entrada.");
    } catch (err) {
      setAuthStatus(err.message, true);
    } finally {
      els.authForgotBtn.disabled = false;
    }
  });

  els.toggleAccountBtn.addEventListener("click", () => {
    els.accountPanel.classList.toggle("is-hidden");
    setAccountStatus("");
  });
  els.closeAccountBtn.addEventListener("click", () => {
    els.accountPanel.classList.add("is-hidden");
    els.deleteAccountForm.reset();
    setAccountStatus("");
  });

  els.logoutBtn.addEventListener("click", async () => {
    if (isComparing) return;
    cleanupScraperTabs();
    await logoutAccount().catch(() => {});
    showAuthGate("login");
    setAuthStatus("Sessão encerrada com sucesso.");
  });

  els.deleteAccountForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (isComparing || !currentAccount) return;
    els.deleteAccountBtn.disabled = true;
    setAccountStatus("Excluindo conta...");
    try {
      await deleteAccount(currentAccount.id, els.deleteAccountPassword.value);
      const auth = await getAuthState();
      showAuthGate(getAuthMode() === "supabase" ? "login" : auth.accounts.length === 0 ? "signup" : "login");
      setAuthStatus("Conta e dados excluídos.");
    } catch (err) {
      setAccountStatus(err.message, true);
    } finally {
      els.deleteAccountBtn.disabled = false;
    }
  });

  els.planUpgradeLink.addEventListener("click", () => {
    if (currentEntitlement?.trialUsed) {
      els.paywallCard.classList.remove("is-hidden");
    } else {
      els.paywallCard.classList.toggle("is-hidden");
    }
    setPaywallStatus("");
  });

  els.paywallCheckoutBtn.addEventListener("click", async () => {
    if (!currentAccount) return;
    els.paywallCheckoutBtn.disabled = true;
    setPaywallStatus("Preparando checkout seguro no Mercado Pago...");
    try {
      const res = await startMercadoPagoCheckout(currentAccount.id);
      if (res.alreadyLifetime) {
        pendingCheckoutCheck = false;
        renderPlanUI(res.entitlement);
        setStatus("Esta conta já possui Acesso Vitalício ativo!");
        return;
      }
      pendingCheckoutCheck = true;
      await chrome.tabs.create({ url: res.url });
      setPaywallStatus(
        "Checkout do Mercado Pago aberto (R$ 30,00 via Pix ou cartão). Após pagar, clique em 'Já paguei — Verificar acesso'."
      );
    } catch (err) {
      els.activationCodeForm.classList.remove("is-hidden");
      setPaywallStatus(err.message, true);
    } finally {
      els.paywallCheckoutBtn.disabled = false;
    }
  });

  const refreshPendingCheckout = async () => {
    if (!pendingCheckoutCheck || !currentAccount || currentEntitlement?.isLifetime) return;
    try {
      const ent = await getEntitlementState(currentAccount.id);
      if (ent.isLifetime) {
        pendingCheckoutCheck = false;
        renderPlanUI(ent);
        setStatus("Pagamento Mercado Pago confirmado! Acesso Vitalício ativo.");
      }
    } catch {
      // Usuário pode verificar manualmente no botão
    }
  };
  window.addEventListener("focus", refreshPendingCheckout);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") refreshPendingCheckout();
  });

  els.paywallRefreshBtn.addEventListener("click", async () => {
    if (!currentAccount) return;
    els.paywallRefreshBtn.disabled = true;
    setPaywallStatus("Verificando plano na sua conta...");
    try {
      const ent = await getEntitlementState(currentAccount.id);
      renderPlanUI(ent, !ent.isLifetime);
      if (ent.isLifetime) {
        setStatus("Acesso Vitalício liberado! Até 20 comparações/mês ativas.");
      } else {
        setPaywallStatus("Pagamento ainda não identificado nesta conta. Aguarde alguns segundos e tente novamente.", true);
      }
    } catch (err) {
      setPaywallStatus(err.message, true);
    } finally {
      els.paywallRefreshBtn.disabled = false;
    }
  });

  const bindCouponForm = ({ formEl, inputEl, submitBtn, setFormStatus }) => {
    formEl.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (!currentAccount) return;
      submitBtn.disabled = true;
      setFormStatus("Validando cupom...");
      try {
        const ent = await redeemActivationCode(currentAccount.id, inputEl.value);
        renderPlanUI(ent);
        if (ent.isLifetime) {
          formEl.reset();
          formEl.classList.add("is-hidden");
          setFormStatus("");
          setStatus("Cupom aplicado! Acesso Vitalício ativo.");
        } else {
          setFormStatus("Não foi possível confirmar a ativação.", true);
        }
      } catch (err) {
        setFormStatus(err.message, true);
      } finally {
        submitBtn.disabled = false;
      }
    });
  };

  const toggleCouponDrawer = (formEl, btnEl, statusFn, inputEl) => {
    const isOpen = formEl.classList.contains("is-hidden");
    formEl.classList.toggle("is-hidden", !isOpen);
    btnEl.classList.toggle("is-active", isOpen);
    btnEl.setAttribute("aria-expanded", String(isOpen));
    statusFn("");
    if (isOpen && inputEl) {
      inputEl.focus();
    }
  };

  els.paywallToggleCodeBtn.addEventListener("click", () => {
    toggleCouponDrawer(
      els.activationCodeForm,
      els.paywallToggleCodeBtn,
      setPaywallStatus,
      els.activationCodeInput
    );
  });

  els.discreetCouponBtn.addEventListener("click", () => {
    toggleCouponDrawer(
      els.discreetCouponForm,
      els.discreetCouponBtn,
      setDiscreetCouponStatus,
      els.discreetCouponInput
    );
  });

  bindCouponForm({
    formEl: els.activationCodeForm,
    inputEl: els.activationCodeInput,
    submitBtn: els.activationCodeSubmit,
    setFormStatus: setPaywallStatus,
  });

  bindCouponForm({
    formEl: els.discreetCouponForm,
    inputEl: els.discreetCouponInput,
    submitBtn: els.discreetCouponSubmit,
    setFormStatus: setDiscreetCouponStatus,
  });

  const applyCepUpdate = () => {
    const digits = els.cepInput.value.replace(/\D/g, "");
    if (digits.length !== 8) return;
    if (state.cep === digits) return;
    state.cep = digits;
    els.cepInput.value = formatCep(digits);
    currentRadiusFilter = null;
    refreshRadiusAndRenderStores();
    renderMedications();
    saveState();
    setStatus("");
  };

  els.cepInput.addEventListener("input", applyCepUpdate);
  els.cepInput.addEventListener("blur", () => {
    try {
      const normalized = normalizeCep(els.cepInput.value);
      const changed = state.cep !== normalized;
      state.cep = normalized;
      els.cepInput.value = formatCep(state.cep);
      if (changed) {
        currentRadiusFilter = null;
        refreshRadiusAndRenderStores();
        renderMedications();
        saveState();
      }
      setStatus("");
    } catch {
      // Usuário pode estar editando
    }
  });

  els.radiusSelect.addEventListener("change", () => {
    state.radiusKm = normalizeRadiusKm(els.radiusSelect.value);
    if (state.showAllStores) {
      state.showAllStores = false;
      els.showAllStoresCb.checked = false;
      els.radiusSelect.disabled = false;
      saveState();
    } else {
      state.lastResult = null;
      renderResults(null);
    }
    saveAccountRadiusPref(currentAccount?.id, state.radiusKm);
    saveState(false);
    currentRadiusFilter = null;
    refreshRadiusAndRenderStores();
    setStatus("");
  });

  els.showAllStoresCb.addEventListener("change", () => {
    state.showAllStores = els.showAllStoresCb.checked;
    els.radiusSelect.disabled = state.showAllStores;
    currentRadiusFilter = null;
    refreshRadiusAndRenderStores();
    saveState();
  });

  els.toggleRxBtn.addEventListener("click", () => {
    const isCurrentlyOpen = !els.rxImportBox.classList.contains("is-hidden");
    setPrescriptionDrawer(isCurrentlyOpen ? null : "rx");
  });
  els.closeRxBtn.addEventListener("click", () => {
    setPrescriptionDrawer(null);
  });
  els.rxFileInput.addEventListener("change", (event) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    handleRxFileUpload(file).catch(() => {});
  });
  els.rxParseTextBtn.addEventListener("click", () => {
    rxImportSequence += 1;
    const warnings = [];
    const parsed = parsePrescriptionText(els.rxTextInput.value, warnings);
    renderRxPreview(parsed);
    setStatus(
      warnings.length > 0
        ? `${parsed.length} medicamento(s) identificado(s). ${warnings.join(" ")}`
        : parsed.length > 0
        ? `${parsed.length} medicamento(s) identificado(s) no texto.`
        : "Nenhum medicamento reconhecido. Inclua dosagem (ex.: 450mg) ou quantidade (ex.: 60cp).",
      parsed.length === 0 || warnings.length > 0
    );
  });
  els.rxReplaceBtn.addEventListener("click", () => applyRxItems(true));
  els.rxAppendBtn.addEventListener("click", () => applyRxItems(false));

  els.toggleAddBtn.addEventListener("click", () => {
    const isCurrentlyOpen = !els.addForm.classList.contains("is-hidden");
    setPrescriptionDrawer(isCurrentlyOpen ? null : "add");
  });
  els.cancelAddBtn.addEventListener("click", () => {
    setPrescriptionDrawer(null);
    els.addForm.reset();
  });

  els.clearMedsBtn.addEventListener("click", () => {
    state.medications = [];
    state.lastResult = null;
    saveState();
    saveLastResult(null).catch((err) => setStatus(`Erro ao apagar comparação: ${err.message}`, true));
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
      setPrescriptionDrawer(null);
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
  wireEvents();
  const auth = await getAuthState();
  if (auth.currentAccount) {
    await enterAuthenticatedApp(auth.currentAccount);
  } else {
    showAuthGate(auth.accounts.length === 0 ? "signup" : "login");
  }
}

init().catch((err) => {
  setAuthStatus(`Erro ao iniciar extensão: ${err.message}`, true);
  setStatus(`Erro ao iniciar extensão: ${err.message}`, true);
});
