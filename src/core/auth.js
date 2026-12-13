/** Autenticação unificada: Supabase (multi-dispositivo) quando configurado, ou PBKDF2 local. */

import { SUPABASE_CONFIG, isSupabaseConfigured } from "./supabase_config.js";
import {
  supabaseDeleteAccount,
  supabaseGetAuthState,
  supabaseLoadAccountData,
  supabaseLoginAccount,
  supabaseLogoutAccount,
  supabaseRegisterAccount,
  supabaseRequestPasswordReset,
  supabaseSaveAccountData,
} from "./supabase_auth.js";

const PBKDF2_ITERATIONS = 100000;
const SALT_BYTES = 16;
const HASH_BITS = 256;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const accountSaveQueues = new WeakMap();

function getCrypto() {
  if (!globalThis.crypto?.subtle || typeof globalThis.crypto.getRandomValues !== "function") {
    throw new Error("API criptográfica indisponível neste navegador.");
  }
  return globalThis.crypto;
}

function defaultStorage() {
  const storage = globalThis.chrome?.storage?.local;
  if (!storage) {
    throw new Error("Armazenamento local da extensão indisponível.");
  }
  return storage;
}

function bytesToHex(bytes) {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

function hexToBytes(hex) {
  const clean = String(hex || "").trim();
  if (!/^[0-9a-f]+$/i.test(clean) || clean.length % 2 !== 0) {
    return new Uint8Array(0);
  }
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i += 1) {
    out[i] = Number.parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function timingSafeEqualHex(aHex, bHex) {
  const a = String(aHex || "");
  const b = String(bHex || "");
  if (!a || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export function getAuthMode(config = SUPABASE_CONFIG) {
  return isSupabaseConfigured(config) ? "supabase" : "local";
}

export function normalizeFullName(name) {
  const cleaned = String(name || "").replace(/\s+/g, " ").trim();
  if (cleaned.length < 3) {
    throw new Error("Informe seu nome completo (mínimo de 3 caracteres).");
  }
  if (cleaned.length > 100) {
    throw new Error("O nome pode ter no máximo 100 caracteres.");
  }
  return cleaned;
}

export function normalizeEmail(email) {
  const cleaned = String(email || "").trim().toLowerCase();
  if (!cleaned || cleaned.length > 254 || !EMAIL_RE.test(cleaned)) {
    throw new Error("Informe um e-mail válido.");
  }
  return cleaned;
}

export function validatePassword(password) {
  const value = typeof password === "string" ? password : "";
  if (value.trim().length === 0 || value.length < 6) {
    throw new Error("A senha deve ter pelo menos 6 caracteres.");
  }
  if (value.length > 128) {
    throw new Error("A senha pode ter no máximo 128 caracteres.");
  }
  return value;
}

export async function hashPassword(password, providedSaltHex = null, iterations = PBKDF2_ITERATIONS) {
  const cryptoApi = getCrypto();
  const encoder = new TextEncoder();
  const saltBytes = providedSaltHex
    ? hexToBytes(providedSaltHex)
    : cryptoApi.getRandomValues(new Uint8Array(SALT_BYTES));
  if (saltBytes.length === 0) {
    throw new Error("Salt de senha inválido.");
  }
  const keyMaterial = await cryptoApi.subtle.importKey(
    "raw",
    encoder.encode(password),
    "PBKDF2",
    false,
    ["deriveBits"]
  );
  const derivedBits = await cryptoApi.subtle.deriveBits(
    {
      name: "PBKDF2",
      salt: saltBytes,
      iterations,
      hash: "SHA-256",
    },
    keyMaterial,
    HASH_BITS
  );
  return {
    passwordHash: bytesToHex(new Uint8Array(derivedBits)),
    passwordSalt: bytesToHex(saltBytes),
    iterations,
  };
}

export async function verifyPassword(password, passwordHash, passwordSalt, iterations = PBKDF2_ITERATIONS) {
  if (typeof password !== "string" || !password || !passwordHash || !passwordSalt) {
    return false;
  }
  const derived = await hashPassword(password, passwordSalt, iterations);
  return timingSafeEqualHex(derived.passwordHash, passwordHash);
}

export function toPublicAccount(account) {
  if (!account || typeof account !== "object") return null;
  return {
    id: String(account.id || ""),
    name: String(account.name || ""),
    email: String(account.email || ""),
    createdAt: String(account.createdAt || ""),
  };
}

function makeAccountId() {
  const cryptoApi = getCrypto();
  if (typeof cryptoApi.randomUUID === "function") {
    return `acc_${cryptoApi.randomUUID()}`;
  }
  const bytes = cryptoApi.getRandomValues(new Uint8Array(16));
  return `acc_${bytesToHex(bytes)}`;
}

async function readAccountsStore(storage) {
  const raw = await storage.get(["accounts", "currentAccountId", "accountStates"]);
  const accounts = Array.isArray(raw.accounts) ? raw.accounts : [];
  const accountStates = raw.accountStates && typeof raw.accountStates === "object" ? raw.accountStates : {};
  const currentAccountId = typeof raw.currentAccountId === "string" ? raw.currentAccountId : null;
  return { accounts, accountStates, currentAccountId };
}

export async function getAuthState(storage = defaultStorage(), options = {}) {
  const config = options.supabaseConfig === undefined ? SUPABASE_CONFIG : options.supabaseConfig;
  if (isSupabaseConfigured(config)) {
    return supabaseGetAuthState(storage, config, options.fetchImpl);
  }

  const { accounts, currentAccountId } = await readAccountsStore(storage);
  const found = currentAccountId ? accounts.find((acc) => acc.id === currentAccountId) || null : null;
  return {
    mode: "local",
    accounts: accounts.map(toPublicAccount),
    currentAccountId: found ? found.id : null,
    currentAccount: toPublicAccount(found),
  };
}

export async function registerAccount(
  { name, email, password, confirmPassword },
  storage = defaultStorage(),
  fallbackDefaults = null,
  options = {}
) {
  const cleanName = normalizeFullName(name);
  const cleanEmail = normalizeEmail(email);
  const validPassword = validatePassword(password);
  if (validPassword !== String(confirmPassword ?? "")) {
    throw new Error("As senhas não conferem.");
  }

  const config = options.supabaseConfig === undefined ? SUPABASE_CONFIG : options.supabaseConfig;
  if (isSupabaseConfigured(config)) {
    return supabaseRegisterAccount(
      { name: cleanName, email: cleanEmail, password: validPassword },
      storage,
      fallbackDefaults,
      config,
      options.fetchImpl
    );
  }

  const { accounts, accountStates } = await readAccountsStore(storage);
  if (accounts.some((acc) => String(acc.email || "").toLowerCase() === cleanEmail)) {
    throw new Error("Já existe uma conta cadastrada com este e-mail.");
  }

  const { passwordHash, passwordSalt, iterations } = await hashPassword(validPassword);
  const newAccount = {
    id: makeAccountId(),
    name: cleanName,
    email: cleanEmail,
    passwordHash,
    passwordSalt,
    iterations,
    createdAt: new Date().toISOString(),
  };

  let initialState = fallbackDefaults ? structuredClone(fallbackDefaults) : {};
  if (accounts.length === 0) {
    const legacy = await storage.get(["cep", "showAllStores", "medications", "enabledStores"]);
    if (legacy.cep || Array.isArray(legacy.medications) || legacy.enabledStores) {
      initialState = {
        ...initialState,
        ...(legacy.cep ? { cep: legacy.cep } : {}),
        ...(typeof legacy.showAllStores === "boolean" ? { showAllStores: legacy.showAllStores } : {}),
        ...(Array.isArray(legacy.medications) ? { medications: legacy.medications } : {}),
        ...(legacy.enabledStores && typeof legacy.enabledStores === "object"
          ? { enabledStores: { ...(initialState.enabledStores || {}), ...legacy.enabledStores } }
          : {}),
      };
    }
  }

  const nextAccountStates = {
    ...accountStates,
    [newAccount.id]: initialState,
  };

  await storage.set({
    accounts: [...accounts, newAccount],
    currentAccountId: newAccount.id,
    accountStates: nextAccountStates,
    lastResult: null,
  });

  if (accounts.length === 0 && typeof storage.remove === "function") {
    await storage.remove(["cep", "showAllStores", "medications", "enabledStores", "lastResult"]).catch(() => {});
  }

  return {
    ...toPublicAccount(newAccount),
    needsEmailConfirmation: false,
  };
}

export async function loginAccount(
  { email, password },
  storage = defaultStorage(),
  options = {}
) {
  const cleanEmail = normalizeEmail(email);
  if (typeof password !== "string" || password.length === 0) {
    throw new Error("Informe sua senha.");
  }

  const config = options.supabaseConfig === undefined ? SUPABASE_CONFIG : options.supabaseConfig;
  if (isSupabaseConfigured(config)) {
    return supabaseLoginAccount(
      { email: cleanEmail, password },
      storage,
      config,
      options.fetchImpl
    );
  }

  const { accounts } = await readAccountsStore(storage);
  const account = accounts.find((acc) => String(acc.email || "").toLowerCase() === cleanEmail);
  if (!account) {
    throw new Error("E-mail ou senha inválidos.");
  }

  const ok = await verifyPassword(
    password,
    account.passwordHash,
    account.passwordSalt,
    account.iterations || PBKDF2_ITERATIONS
  );
  if (!ok) {
    throw new Error("E-mail ou senha inválidos.");
  }

  await storage.set({
    currentAccountId: account.id,
    lastResult: null,
  });
  return toPublicAccount(account);
}

export async function logoutAccount(storage = defaultStorage(), options = {}) {
  const config = options.supabaseConfig === undefined ? SUPABASE_CONFIG : options.supabaseConfig;
  if (isSupabaseConfigured(config)) {
    return supabaseLogoutAccount(storage, config, options.fetchImpl);
  }

  await storage.set({
    currentAccountId: null,
    lastResult: null,
  });
  if (typeof storage.remove === "function") {
    await storage.remove(["lastResult"]).catch(() => {});
  }
}

export async function requestPasswordReset(email, options = {}) {
  const cleanEmail = normalizeEmail(email);
  const config = options.supabaseConfig === undefined ? SUPABASE_CONFIG : options.supabaseConfig;
  if (!isSupabaseConfigured(config)) {
    throw new Error("Recuperação por e-mail disponível apenas com Supabase configurado.");
  }
  await supabaseRequestPasswordReset(cleanEmail, config, options.fetchImpl);
}

export async function deleteAccount(
  accountId,
  password,
  storage = defaultStorage(),
  options = {}
) {
  if (!accountId) {
    throw new Error("Nenhuma conta ativa para excluir.");
  }
  if (typeof password !== "string" || password.length === 0) {
    throw new Error("Informe sua senha atual para excluir a conta.");
  }

  const config = options.supabaseConfig === undefined ? SUPABASE_CONFIG : options.supabaseConfig;
  if (isSupabaseConfigured(config)) {
    return supabaseDeleteAccount(accountId, password, storage, config, options.fetchImpl);
  }

  const { accounts, accountStates, currentAccountId } = await readAccountsStore(storage);
  const account = accounts.find((acc) => acc.id === accountId);
  if (!account) {
    throw new Error("Conta não encontrada.");
  }

  const ok = await verifyPassword(
    password,
    account.passwordHash,
    account.passwordSalt,
    account.iterations || PBKDF2_ITERATIONS
  );
  if (!ok) {
    throw new Error("Senha incorreta. A conta não foi excluída.");
  }

  const nextAccounts = accounts.filter((acc) => acc.id !== accountId);
  const nextStates = { ...accountStates };
  delete nextStates[accountId];
  const extras = await storage.get(["accountEntitlements", "accountLocalPrefs"]).catch(() => ({}));
  const nextEntitlements = { ...(extras?.accountEntitlements || {}) };
  delete nextEntitlements[accountId];
  const nextPrefs = { ...(extras?.accountLocalPrefs || {}) };
  delete nextPrefs[accountId];

  await storage.set({
    accounts: nextAccounts,
    accountStates: nextStates,
    accountEntitlements: nextEntitlements,
    accountLocalPrefs: nextPrefs,
    currentAccountId: currentAccountId === accountId ? null : currentAccountId,
    lastResult: null,
  });
  if (typeof storage.remove === "function") {
    await storage.remove(["lastResult"]).catch(() => {});
  }
}

export async function loadAccountData(
  accountId,
  fallbackDefaults,
  storage = defaultStorage(),
  options = {}
) {
  await accountSaveQueues.get(storage)?.catch(() => {});
  if (!accountId) return structuredClone(fallbackDefaults);
  const config = options.supabaseConfig === undefined ? SUPABASE_CONFIG : options.supabaseConfig;
  if (isSupabaseConfigured(config)) {
    return supabaseLoadAccountData(
      accountId,
      fallbackDefaults,
      storage,
      config,
      options.fetchImpl
    );
  }

  const { accountStates } = await readAccountsStore(storage);
  const saved = accountStates[accountId];
  if (!saved || typeof saved !== "object") {
    return structuredClone(fallbackDefaults);
  }
  return {
    cep: saved.cep || fallbackDefaults.cep,
    radiusKm: Number.isFinite(Number(saved.radiusKm))
      ? Number(saved.radiusKm)
      : Number(fallbackDefaults.radiusKm || 0),
    showAllStores:
      typeof saved.showAllStores === "boolean" ? saved.showAllStores : fallbackDefaults.showAllStores,
    medications: Array.isArray(saved.medications)
      ? saved.medications
      : structuredClone(fallbackDefaults.medications),
    enabledStores:
      saved.enabledStores && typeof saved.enabledStores === "object"
        ? { ...fallbackDefaults.enabledStores, ...saved.enabledStores }
        : structuredClone(fallbackDefaults.enabledStores),
  };
}

export function saveAccountData(
  accountId,
  data,
  storage = defaultStorage(),
  options = {}
) {
  // Capture agora: o painel continua editável enquanto a rede está ocupada.
  const snapshot = structuredClone(data);
  const previous = accountSaveQueues.get(storage) || Promise.resolve();
  const next = previous.catch(() => {}).then(() => saveAccountDataNow(accountId, snapshot, storage, options));
  accountSaveQueues.set(storage, next);
  return next;
}

async function saveAccountDataNow(accountId, data, storage, options) {
  if (!accountId) return;
  const config = options.supabaseConfig === undefined ? SUPABASE_CONFIG : options.supabaseConfig;
  if (isSupabaseConfigured(config)) {
    return supabaseSaveAccountData(accountId, data, storage, config, options.fetchImpl);
  }

  const { accountStates } = await readAccountsStore(storage);
  const nextStates = {
    ...accountStates,
    [accountId]: {
      cep: data.cep,
      radiusKm: Number.isFinite(Number(data.radiusKm)) ? Number(data.radiusKm) : 0,
      showAllStores: Boolean(data.showAllStores),
      medications: Array.isArray(data.medications) ? data.medications : [],
      enabledStores: data.enabledStores && typeof data.enabledStores === "object" ? data.enabledStores : {},
    },
  };
  await storage.set({ accountStates: nextStates });
}
