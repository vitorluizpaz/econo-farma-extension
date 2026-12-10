/** Controle Freemium (1 comparação gratuita de até 3 medicamentos) + Acesso Vitalício (R$ 30,00). */

import { FREEMIUM_CONFIG } from "./freemium_config.js";
import { supabaseEnsureValidAccessToken } from "./supabase_auth.js";
import { SUPABASE_CONFIG, isSupabaseConfigured, normalizeSupabaseConfig } from "./supabase_config.js";

const BROWSER_TRIAL_STORAGE_KEY = "feDeviceTrial";
const LOCAL_STORAGE_KEY = "fe_device_trial_v1";
const IDB_NAME = "fe_freemium_db";
const IDB_STORE = "state";
const IDB_RECORD_KEY = "trial";
const SESSION_KEY = "supabaseSession";
const ACCOUNT_ENTITLEMENTS_KEY = "accountEntitlements";

function defaultStorage() {
  const storage = globalThis.chrome?.storage?.local;
  if (!storage) {
    throw new Error("Armazenamento local da extensão indisponível.");
  }
  return storage;
}

function defaultLocalStorage() {
  try {
    return globalThis.localStorage || null;
  } catch {
    return null;
  }
}

function defaultIndexedDb() {
  try {
    return globalThis.indexedDB || null;
  } catch {
    return null;
  }
}

function defaultFetch(url, options) {
  return globalThis.fetch(url, options);
}

export function getCurrentMonthKey(now = new Date()) {
  try {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: "America/Sao_Paulo",
      year: "numeric",
      month: "2-digit",
    }).formatToParts(now);
    const year = parts.find((p) => p.type === "year")?.value;
    const month = parts.find((p) => p.type === "month")?.value;
    if (year && month) return `${year}-${month}`;
  } catch {
    // Fallback UTC
  }
  return now.toISOString().slice(0, 7);
}

function makeDeviceId() {
  if (typeof globalThis.crypto?.randomUUID === "function") {
    return `dev_${globalThis.crypto.randomUUID()}`;
  }
  const bytes = new Uint8Array(16);
  globalThis.crypto?.getRandomValues?.(bytes);
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return `dev_${hex || Date.now()}`;
}

function normalizeTrialRecord(raw) {
  if (!raw || typeof raw !== "object") return null;
  const deviceId = typeof raw.deviceId === "string" && raw.deviceId.trim() ? raw.deviceId.trim() : "";
  return {
    deviceId,
    freeTrialUsed: Boolean(raw.freeTrialUsed),
    usedAt: raw.usedAt ? String(raw.usedAt) : "",
    usedByAccountId: raw.usedByAccountId ? String(raw.usedByAccountId) : "",
  };
}

function readFromLocalStorage(ls) {
  if (!ls) return null;
  try {
    const raw = ls.getItem(LOCAL_STORAGE_KEY);
    return raw ? normalizeTrialRecord(JSON.parse(raw)) : null;
  } catch {
    return null;
  }
}

function writeToLocalStorage(ls, record) {
  if (!ls) return;
  try {
    ls.setItem(LOCAL_STORAGE_KEY, JSON.stringify(record));
  } catch {
    // Quota ou ambiente restrito
  }
}

async function readFromIndexedDb(idb) {
  if (!idb || typeof idb.open !== "function") return null;
  return new Promise((resolve) => {
    try {
      const req = idb.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE);
        }
      };
      req.onerror = () => resolve(null);
      req.onsuccess = () => {
        try {
          const db = req.result;
          if (!db.objectStoreNames.contains(IDB_STORE)) {
            db.close?.();
            resolve(null);
            return;
          }
          const tx = db.transaction(IDB_STORE, "readonly");
          const getReq = tx.objectStore(IDB_STORE).get(IDB_RECORD_KEY);
          getReq.onsuccess = () => {
            db.close?.();
            resolve(normalizeTrialRecord(getReq.result));
          };
          getReq.onerror = () => {
            db.close?.();
            resolve(null);
          };
        } catch {
          resolve(null);
        }
      };
    } catch {
      resolve(null);
    }
  });
}

async function writeToIndexedDb(idb, record) {
  if (!idb || typeof idb.open !== "function") return;
  return new Promise((resolve) => {
    try {
      const req = idb.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE);
        }
      };
      req.onerror = () => resolve();
      req.onsuccess = () => {
        try {
          const db = req.result;
          const tx = db.transaction(IDB_STORE, "readwrite");
          tx.objectStore(IDB_STORE).put(record, IDB_RECORD_KEY);
          tx.oncomplete = () => {
            db.close?.();
            resolve();
          };
          tx.onerror = () => {
            db.close?.();
            resolve();
          };
        } catch {
          resolve();
        }
      };
    } catch {
      resolve();
    }
  });
}

export async function readBrowserTrialState(deps = {}) {
  const storage = deps.storage || defaultStorage();
  const ls = deps.localStorage !== undefined ? deps.localStorage : defaultLocalStorage();
  const idb = deps.indexedDB !== undefined ? deps.indexedDB : defaultIndexedDb();

  const [storedObj, idbRec] = await Promise.all([
    storage.get([BROWSER_TRIAL_STORAGE_KEY]).catch(() => ({})),
    readFromIndexedDb(idb),
  ]);
  const chromeRec = normalizeTrialRecord(storedObj?.[BROWSER_TRIAL_STORAGE_KEY]);
  const lsRec = readFromLocalStorage(ls);

  const records = [chromeRec, lsRec, idbRec].filter(Boolean);
  const deviceId = records.find((r) => r.deviceId)?.deviceId || makeDeviceId();
  const usedRecord = records.find((r) => r.freeTrialUsed) || null;
  const merged = {
    deviceId,
    freeTrialUsed: Boolean(usedRecord),
    usedAt: usedRecord?.usedAt || "",
    usedByAccountId: usedRecord?.usedByAccountId || "",
  };

  // Se qualquer uma das camadas perdeu o estado (ex.: exclusão de conta ou limpeza parcial), re-sincroniza todas
  const needsSync =
    !chromeRec ||
    !lsRec ||
    chromeRec.deviceId !== merged.deviceId ||
    chromeRec.freeTrialUsed !== merged.freeTrialUsed ||
    lsRec?.deviceId !== merged.deviceId ||
    lsRec?.freeTrialUsed !== merged.freeTrialUsed ||
    (idb && (!idbRec || idbRec.freeTrialUsed !== merged.freeTrialUsed || idbRec.deviceId !== merged.deviceId));

  if (needsSync) {
    await persistBrowserTrialState(merged, { storage, localStorage: ls, indexedDB: idb });
  }

  return merged;
}

async function persistBrowserTrialState(record, deps = {}) {
  const storage = deps.storage || defaultStorage();
  const ls = deps.localStorage !== undefined ? deps.localStorage : defaultLocalStorage();
  const idb = deps.indexedDB !== undefined ? deps.indexedDB : defaultIndexedDb();

  writeToLocalStorage(ls, record);
  await Promise.all([
    storage.set({ [BROWSER_TRIAL_STORAGE_KEY]: record }).catch(() => {}),
    writeToIndexedDb(idb, record),
  ]);
}

async function getAccessToken(storage, config, fetchImpl = defaultFetch) {
  if (isSupabaseConfigured(config)) {
    try {
      const refreshed = await supabaseEnsureValidAccessToken(storage, config, fetchImpl);
      if (refreshed) return refreshed;
    } catch {
      // Fallback para sessão armazenada se houver erro transitório
    }
  }
  const raw = await storage.get([SESSION_KEY]).catch(() => ({}));
  return raw?.[SESSION_KEY]?.accessToken || "";
}

async function fetchSupabaseEntitlement(accountId, deviceId, deps = {}) {
  const config = deps.supabaseConfig === undefined ? SUPABASE_CONFIG : deps.supabaseConfig;
  if (!accountId || !isSupabaseConfigured(config)) return null;

  const storage = deps.storage || defaultStorage();
  const fetchImpl = deps.fetchImpl || defaultFetch;
  const accessToken = await getAccessToken(storage, config, fetchImpl);
  if (!accessToken) return null;

  const { url, anonKey } = normalizeSupabaseConfig(config);
  try {
    const resp = await fetchImpl(`${url}/rest/v1/rpc/get_my_entitlement`, {
      method: "POST",
      headers: {
        apikey: anonKey,
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ p_device_id: deviceId }),
    });
    if (!resp.ok) return null;
    const data = await resp.json();
    const row = Array.isArray(data) ? data[0] : data;
    if (!row || typeof row !== "object") return null;
    return {
      plan: row.plan === "lifetime" ? "lifetime" : "free",
      freeComparisonsUsed: Number(row.free_comparisons_used || 0),
      deviceTrialUsed: Boolean(row.device_trial_used),
      lifetimeUnlockedAt: row.lifetime_unlocked_at ? String(row.lifetime_unlocked_at) : "",
      monthlyPeriod: row.monthly_period ? String(row.monthly_period) : "",
      monthlyComparisonsUsed:
        row.monthly_comparisons_used != null ? Number(row.monthly_comparisons_used) : null,
    };
  } catch {
    return null;
  }
}

export async function getEntitlementState(accountId, deps = {}) {
  const storage = deps.storage || defaultStorage();
  const browserTrial = await readBrowserTrialState(deps);
  const currentMonth = getCurrentMonthKey(deps.now || new Date());
  const monthlyLimit = Number(FREEMIUM_CONFIG.lifetimeMonthlyLimit || 20);

  const cachedObj = await storage.get([ACCOUNT_ENTITLEMENTS_KEY]).catch(() => ({}));
  const cachedAccount = accountId ? cachedObj?.[ACCOUNT_ENTITLEMENTS_KEY]?.[accountId] : null;
  const remote = await fetchSupabaseEntitlement(accountId, browserTrial.deviceId, deps);

  const plan =
    remote?.plan === "lifetime" || (!remote && cachedAccount?.plan === "lifetime")
      ? "lifetime"
      : "free";
  const trialUsed =
    plan !== "lifetime" &&
    (browserTrial.freeTrialUsed ||
      Boolean(remote?.deviceTrialUsed) ||
      Number(remote?.freeComparisonsUsed || 0) >= FREEMIUM_CONFIG.freeMaxComparisons);

  const cachedMonthlyUsed =
    cachedAccount?.monthlyPeriod === currentMonth
      ? Number(cachedAccount.monthlyComparisonsUsed || 0)
      : 0;
  const remoteMonthlyUsed =
    remote && remote.monthlyComparisonsUsed != null
      ? remote.monthlyPeriod && remote.monthlyPeriod !== currentMonth
        ? 0
        : Number(remote.monthlyComparisonsUsed || 0)
      : null;
  const monthlyComparisonsUsed =
    plan === "lifetime"
      ? Math.max(0, remoteMonthlyUsed != null ? remoteMonthlyUsed : cachedMonthlyUsed)
      : 0;
  const monthlyLimitReached = plan === "lifetime" && monthlyComparisonsUsed >= monthlyLimit;

  // Se o servidor sabe que este navegador já usou o teste, propaga a trava para o navegador local
  if ((remote?.deviceTrialUsed || Number(remote?.freeComparisonsUsed || 0) >= 1) && !browserTrial.freeTrialUsed) {
    await persistBrowserTrialState(
      {
        deviceId: browserTrial.deviceId,
        freeTrialUsed: true,
        usedAt: new Date().toISOString(),
        usedByAccountId: accountId || "",
      },
      deps
    );
  }

  if (accountId && remote) {
    const prev = cachedObj?.[ACCOUNT_ENTITLEMENTS_KEY] || {};
    await storage
      .set({
        [ACCOUNT_ENTITLEMENTS_KEY]: {
          ...prev,
          [accountId]: {
            plan,
            freeComparisonsUsed: remote.freeComparisonsUsed,
            lifetimeUnlockedAt: remote.lifetimeUnlockedAt,
            monthlyPeriod: currentMonth,
            monthlyComparisonsUsed,
          },
        },
      })
      .catch(() => {});
  }

  return {
    plan,
    isLifetime: plan === "lifetime",
    deviceId: browserTrial.deviceId,
    trialUsed,
    remainingFreeComparisons: plan === "lifetime" ? 0 : trialUsed ? 0 : 1,
    maxFreeMedications: FREEMIUM_CONFIG.freeMaxMedications,
    monthlyPeriod: currentMonth,
    monthlyComparisonsUsed,
    lifetimeMonthlyLimit: monthlyLimit,
    remainingMonthlyComparisons: plan === "lifetime" ? Math.max(0, monthlyLimit - monthlyComparisonsUsed) : 0,
    monthlyLimitReached,
    lifetimePriceLabel: FREEMIUM_CONFIG.lifetimePriceLabel,
    checkoutUrl: String(FREEMIUM_CONFIG.checkoutUrl || "").trim(),
  };
}

export async function checkComparisonEligibility(accountId, medicationCount, deps = {}) {
  const entitlement = await getEntitlementState(accountId, deps);
  if (entitlement.isLifetime) {
    if (entitlement.monthlyLimitReached) {
      return {
        allowed: false,
        reason: "monthly_limit_reached",
        message: `Você atingiu o limite mensal de uso justo (${entitlement.lifetimeMonthlyLimit} comparações em ${entitlement.monthlyPeriod}) do Acesso Vitalício. O contador renova automaticamente no dia 1º do próximo mês.`,
        entitlement,
      };
    }
    return { allowed: true, reason: "lifetime", entitlement };
  }
  if (entitlement.trialUsed) {
    return {
      allowed: false,
      reason: "trial_exhausted",
      message: `Seu teste gratuito (1 comparação de até ${FREEMIUM_CONFIG.freeMaxMedications} medicamentos) já foi utilizado neste navegador. Desbloqueie o Acesso Vitalício por ${FREEMIUM_CONFIG.lifetimePriceLabel} para continuar.`,
      entitlement,
    };
  }
  if (Number(medicationCount || 0) > FREEMIUM_CONFIG.freeMaxMedications) {
    return {
      allowed: false,
      reason: "too_many_meds",
      message: `No teste gratuito você pode comparar até ${FREEMIUM_CONFIG.freeMaxMedications} medicamentos por 1 vez. Deixe no máximo ${FREEMIUM_CONFIG.freeMaxMedications} itens marcados ou desbloqueie o Acesso Vitalício (${FREEMIUM_CONFIG.lifetimePriceLabel}).`,
      entitlement,
    };
  }
  return { allowed: true, reason: "free_trial", entitlement };
}

export async function consumeLifetimeComparison(accountId, deps = {}) {
  if (!accountId) return getEntitlementState(accountId, deps);
  const storage = deps.storage || defaultStorage();
  const currentMonth = getCurrentMonthKey(deps.now || new Date());
  const monthlyLimit = Number(FREEMIUM_CONFIG.lifetimeMonthlyLimit || 20);

  const cachedObj = await storage.get([ACCOUNT_ENTITLEMENTS_KEY]).catch(() => ({}));
  const prevMap = cachedObj?.[ACCOUNT_ENTITLEMENTS_KEY] || {};
  const prevAcc = prevMap[accountId] || { plan: "lifetime" };
  const prevCount = prevAcc.monthlyPeriod === currentMonth ? Number(prevAcc.monthlyComparisonsUsed || 0) : 0;
  let nextCount = prevCount + 1;
  let nextPeriod = currentMonth;

  const config = deps.supabaseConfig === undefined ? SUPABASE_CONFIG : deps.supabaseConfig;
  if (isSupabaseConfigured(config)) {
    const fetchImpl = deps.fetchImpl || defaultFetch;
    const accessToken = await getAccessToken(storage, config, fetchImpl);
    if (accessToken) {
      const { url, anonKey } = normalizeSupabaseConfig(config);
      try {
        const resp = await fetchImpl(`${url}/rest/v1/rpc/consume_lifetime_comparison`, {
          method: "POST",
          headers: {
            apikey: anonKey,
            Authorization: `Bearer ${accessToken}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ p_monthly_limit: monthlyLimit }),
        });
        if (resp.ok) {
          const data = await resp.json().catch(() => null);
          const row = Array.isArray(data) ? data[0] : data;
          if (row && typeof row === "object") {
            nextPeriod = row.monthly_period ? String(row.monthly_period) : currentMonth;
            nextCount = Number(row.monthly_comparisons_used ?? nextCount);
          }
        } else if (resp.status !== 404) {
          const payload = await resp.json().catch(() => null);
          const msg = String(payload?.message || "").trim();
          if (msg) throw new Error(msg);
        }
      } catch (err) {
        if (/limite mensal/i.test(err.message)) throw err;
      }
    }
  }

  await storage
    .set({
      [ACCOUNT_ENTITLEMENTS_KEY]: {
        ...prevMap,
        [accountId]: {
          ...prevAcc,
          plan: "lifetime",
          monthlyPeriod: nextPeriod,
          monthlyComparisonsUsed: nextCount,
        },
      },
    })
    .catch(() => {});

  return getEntitlementState(accountId, deps);
}

export async function consumeFreeTrial(accountId, deps = {}) {
  const storage = deps.storage || defaultStorage();
  const browserTrial = await readBrowserTrialState(deps);
  const updated = {
    deviceId: browserTrial.deviceId,
    freeTrialUsed: true,
    usedAt: browserTrial.usedAt || new Date().toISOString(),
    usedByAccountId: browserTrial.usedByAccountId || String(accountId || ""),
  };
  await persistBrowserTrialState(updated, deps);

  const config = deps.supabaseConfig === undefined ? SUPABASE_CONFIG : deps.supabaseConfig;
  if (accountId && isSupabaseConfigured(config)) {
    const fetchImpl = deps.fetchImpl || defaultFetch;
    const accessToken = await getAccessToken(storage, config, fetchImpl);
    if (accessToken) {
      const { url, anonKey } = normalizeSupabaseConfig(config);
      await fetchImpl(`${url}/rest/v1/rpc/consume_free_trial`, {
        method: "POST",
        headers: {
          apikey: anonKey,
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ p_device_id: updated.deviceId }),
      }).catch(() => {});
    }
  }

  return getEntitlementState(accountId, deps);
}

export async function redeemActivationCode(accountId, rawCode, deps = {}) {
  const code = String(rawCode || "").trim().toUpperCase();
  if (!code || code.length < 4) {
    throw new Error("Digite um cupom válido.");
  }

  const config = deps.supabaseConfig === undefined ? SUPABASE_CONFIG : deps.supabaseConfig;
  if (!isSupabaseConfigured(config)) {
    throw new Error("Configure o Supabase para validar cupons.");
  }

  const storage = deps.storage || defaultStorage();
  const fetchImpl = deps.fetchImpl || defaultFetch;
  const accessToken = await getAccessToken(storage, config, fetchImpl);
  if (!accessToken || !accountId) {
    throw new Error("Faça login antes de aplicar o cupom.");
  }

  const { url, anonKey } = normalizeSupabaseConfig(config);
  const resp = await fetchImpl(`${url}/rest/v1/rpc/redeem_activation_code`, {
    method: "POST",
    headers: {
      apikey: anonKey,
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ p_code: code }),
  });

  const text = await resp.text();
  let data = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = { message: text };
    }
  }

  if (!resp.ok) {
    const msg = String(data?.message || data?.hint || "").trim();
    throw new Error(msg || "Cupom inválido ou já utilizado.");
  }

  return getEntitlementState(accountId, deps);
}

export async function startMercadoPagoCheckout(accountId, deps = {}) {
  const storage = deps.storage || defaultStorage();
  const fetchImpl = deps.fetchImpl || defaultFetch;
  const fallbackUrl = String(deps.checkoutUrl ?? FREEMIUM_CONFIG.checkoutUrl ?? "").trim();
  const config = deps.supabaseConfig === undefined ? SUPABASE_CONFIG : deps.supabaseConfig;
  const fnName = String(FREEMIUM_CONFIG.mercadoPagoFunction || "create-mp-checkout").trim();

  if (accountId && isSupabaseConfigured(config) && fnName) {
    const accessToken = await getAccessToken(storage, config, fetchImpl);
    if (accessToken) {
      const { url, anonKey } = normalizeSupabaseConfig(config);
      try {
        const resp = await fetchImpl(`${url}/functions/v1/${fnName}`, {
          method: "POST",
          headers: {
            apikey: anonKey,
            Authorization: `Bearer ${accessToken}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ plan: "lifetime" }),
        });
        const data = await resp.json().catch(() => null);
        if (resp.ok && data?.alreadyLifetime) {
          return { alreadyLifetime: true, url: "", entitlement: await getEntitlementState(accountId, deps) };
        }
        if (resp.ok && data?.url) {
          return { alreadyLifetime: false, url: String(data.url), preferenceId: data.preferenceId || "" };
        }
        if (resp.status !== 404 && !fallbackUrl) {
          throw new Error(data?.error || "Não foi possível abrir o checkout do Mercado Pago.");
        }
      } catch (err) {
        if (!fallbackUrl && !/Failed to fetch|NetworkError/i.test(String(err?.message || ""))) {
          throw err;
        }
      }
    }
  }

  if (fallbackUrl) {
    return { alreadyLifetime: false, url: fallbackUrl };
  }

  throw new Error(
    "Checkout do Mercado Pago ainda não publicado no Supabase (create-mp-checkout) e sem link fallback configurado."
  );
}
