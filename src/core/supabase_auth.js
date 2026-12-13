/** Cliente leve para Supabase Auth + PostgREST (zero-build MV3, via fetch). */

import { isSupabaseConfigured, normalizeSupabaseConfig } from "./supabase_config.js";

const SESSION_KEY = "supabaseSession";
const REFRESH_MARGIN_MS = 60_000;

function defaultFetch(url, options) {
  return globalThis.fetch(url, options);
}

function requireConfig(config) {
  if (!isSupabaseConfigured(config)) {
    throw new Error("Configure SUPABASE_URL e SUPABASE_ANON_KEY em src/core/supabase_config.js.");
  }
  return normalizeSupabaseConfig(config);
}

function buildAnonHeaders(anonKey) {
  const headers = {
    apikey: anonKey,
    "Content-Type": "application/json",
  };
  if (anonKey.startsWith("eyJ")) {
    headers.Authorization = `Bearer ${anonKey}`;
  }
  return headers;
}

export function mapSupabaseUser(user) {
  if (!user || typeof user !== "object") return null;
  const metaName = user.user_metadata?.full_name || user.user_metadata?.name || "";
  const email = String(user.email || "").trim().toLowerCase();
  return {
    id: String(user.id || ""),
    name: String(metaName || email || "Usuário").trim(),
    email,
    createdAt: String(user.created_at || ""),
  };
}

export function mapSupabaseError(payload, status = 400) {
  const raw = String(
    payload?.error_description || payload?.msg || payload?.message || payload?.error || ""
  ).trim();
  const lower = raw.toLowerCase();
  if (lower.includes("invalid login credentials")) {
    return "E-mail ou senha inválidos.";
  }
  if (lower.includes("email not confirmed")) {
    return "Confirme seu e-mail antes de entrar.";
  }
  if (lower.includes("user already registered") || lower.includes("already been registered")) {
    return "Já existe uma conta cadastrada com este e-mail.";
  }
  if (lower.includes("password should be at least") || lower.includes("weak_password")) {
    return "A senha deve ter pelo menos 6 caracteres.";
  }
  if (lower.includes("rate limit") || status === 429) {
    return "Muitas tentativas em sequência. Aguarde um instante e tente novamente.";
  }
  if (lower.includes("unable to validate email") || lower.includes("invalid format")) {
    return "Informe um e-mail válido.";
  }
  return raw || `Falha ao comunicar com o servidor de contas (HTTP ${status}).`;
}

async function supabaseFetchJson(url, options, fetchImpl = defaultFetch) {
  let response;
  try {
    response = await fetchImpl(url, options);
  } catch {
    throw new Error("Sem conexão com o servidor Supabase. Verifique sua internet.");
  }
  const text = await response.text();
  let data = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = { message: text };
    }
  }
  if (!response.ok) {
    const err = new Error(mapSupabaseError(data, response.status));
    err.status = response.status;
    throw err;
  }
  return data;
}

function buildSessionRecord(payload) {
  const expiresInSec = Number(payload?.expires_in || 3600);
  return {
    accessToken: String(payload.access_token || ""),
    refreshToken: String(payload.refresh_token || ""),
    expiresAt: Date.now() + expiresInSec * 1000,
    user: mapSupabaseUser(payload.user),
  };
}

async function getStoredSession(storage) {
  const raw = await storage.get([SESSION_KEY]);
  const session = raw?.[SESSION_KEY];
  if (!session || typeof session !== "object" || !session.accessToken || !session.user?.id) {
    return null;
  }
  return session;
}

async function clearStoredSession(storage) {
  await storage.set({ [SESSION_KEY]: null, lastResult: null });
  if (typeof storage.remove === "function") {
    await storage.remove([SESSION_KEY, "lastResult"]).catch(() => {});
  }
}

async function ensureValidSession(storage, config, fetchImpl = defaultFetch) {
  const session = await getStoredSession(storage);
  if (!session) return null;
  if (session.expiresAt == null && !session.refreshToken) {
    return session;
  }
  if (Number(session.expiresAt || 0) > Date.now() + REFRESH_MARGIN_MS) {
    return session;
  }
  if (!session.refreshToken) {
    await clearStoredSession(storage);
    return null;
  }

  const { url, anonKey } = requireConfig(config);
  try {
    const refreshed = await supabaseFetchJson(
      `${url}/auth/v1/token?grant_type=refresh_token`,
      {
        method: "POST",
        headers: buildAnonHeaders(anonKey),
        body: JSON.stringify({ refresh_token: session.refreshToken }),
      },
      fetchImpl
    );
    if (!refreshed?.access_token || !refreshed?.user) {
      await clearStoredSession(storage);
      return null;
    }
    const nextSession = buildSessionRecord(refreshed);
    await storage.set({ [SESSION_KEY]: nextSession });
    return nextSession;
  } catch (err) {
    if (err.status === 400 || err.status === 401 || err.status === 403) {
      await clearStoredSession(storage);
      return null;
    }
    return session;
  }
}

export async function supabaseEnsureValidAccessToken(storage, config, fetchImpl = defaultFetch) {
  const session = await ensureValidSession(storage, config, fetchImpl);
  return session?.accessToken || "";
}

export async function supabaseGetAuthState(storage, config, fetchImpl = defaultFetch) {
  const session = await ensureValidSession(storage, config, fetchImpl);
  const currentAccount = session?.user || null;
  return {
    mode: "supabase",
    accounts: currentAccount ? [currentAccount] : [],
    currentAccountId: currentAccount ? currentAccount.id : null,
    currentAccount,
  };
}

export async function supabaseRegisterAccount(
  { name, email, password },
  storage,
  fallbackDefaults,
  config,
  fetchImpl = defaultFetch
) {
  const { url, anonKey } = requireConfig(config);
  const payload = await supabaseFetchJson(
    `${url}/auth/v1/signup`,
    {
      method: "POST",
      headers: buildAnonHeaders(anonKey),
      body: JSON.stringify({
        email,
        password,
        data: { full_name: name },
      }),
    },
    fetchImpl
  );

  // Quando confirmação de e-mail está ativa no Supabase, não retorna access_token imediatamente
  if (!payload?.access_token) {
    const pendingUser = mapSupabaseUser(payload?.user || payload) || {
      id: "",
      name,
      email,
      createdAt: new Date().toISOString(),
    };
    return {
      ...pendingUser,
      needsEmailConfirmation: true,
    };
  }

  const session = buildSessionRecord(payload);
  await storage.set({
    [SESSION_KEY]: session,
    lastResult: null,
  });

  if (fallbackDefaults) {
    const legacy = await storage.get(["cep", "showAllStores", "medications", "enabledStores"]);
    const initialData = {
      cep: legacy.cep || fallbackDefaults.cep,
      showAllStores:
        typeof legacy.showAllStores === "boolean"
          ? legacy.showAllStores
          : fallbackDefaults.showAllStores,
      medications: Array.isArray(legacy.medications)
        ? legacy.medications
        : fallbackDefaults.medications,
      enabledStores:
        legacy.enabledStores && typeof legacy.enabledStores === "object"
          ? { ...fallbackDefaults.enabledStores, ...legacy.enabledStores }
          : fallbackDefaults.enabledStores,
    };
    await supabaseSaveAccountData(session.user.id, initialData, storage, config, fetchImpl).catch(
      () => {}
    );
    if (typeof storage.remove === "function") {
      await storage
        .remove(["cep", "showAllStores", "medications", "enabledStores", "lastResult"])
        .catch(() => {});
    }
  }

  return {
    ...session.user,
    needsEmailConfirmation: false,
  };
}

export async function supabaseLoginAccount(
  { email, password },
  storage,
  config,
  fetchImpl = defaultFetch
) {
  const { url, anonKey } = requireConfig(config);
  const payload = await supabaseFetchJson(
    `${url}/auth/v1/token?grant_type=password`,
    {
      method: "POST",
      headers: buildAnonHeaders(anonKey),
      body: JSON.stringify({ email, password }),
    },
    fetchImpl
  );

  if (!payload?.access_token || !payload?.user) {
    throw new Error("Resposta inválida do servidor de autenticação.");
  }

  const session = buildSessionRecord(payload);
  await storage.set({
    [SESSION_KEY]: session,
    lastResult: null,
  });
  return session.user;
}

export async function supabaseLogoutAccount(storage, config, fetchImpl = defaultFetch) {
  const session = await getStoredSession(storage);
  if (session?.accessToken && isSupabaseConfigured(config)) {
    const { url, anonKey } = normalizeSupabaseConfig(config);
    await fetchImpl(`${url}/auth/v1/logout`, {
      method: "POST",
      headers: {
        apikey: anonKey,
        Authorization: `Bearer ${session.accessToken}`,
      },
    }).catch(() => {});
  }
  await clearStoredSession(storage);
}

export async function supabaseRequestPasswordReset(email, config, fetchImpl = defaultFetch) {
  const { url, anonKey } = requireConfig(config);
  await supabaseFetchJson(
    `${url}/auth/v1/recover`,
    {
      method: "POST",
      headers: buildAnonHeaders(anonKey),
      body: JSON.stringify({ email }),
    },
    fetchImpl
  );
}

export async function supabaseDeleteAccount(
  accountId,
  password,
  storage,
  config,
  fetchImpl = defaultFetch
) {
  const session = await ensureValidSession(storage, config, fetchImpl);
  if (!session || session.user?.id !== accountId) {
    throw new Error("Sessão expirada. Entre novamente para excluir a conta.");
  }

  const { url, anonKey } = requireConfig(config);
  // Confirma a senha atual antes de remover a conta
  try {
    await supabaseFetchJson(
      `${url}/auth/v1/token?grant_type=password`,
      {
        method: "POST",
        headers: buildAnonHeaders(anonKey),
        body: JSON.stringify({ email: session.user.email, password }),
      },
      fetchImpl
    );
  } catch {
    throw new Error("Senha incorreta. A conta não foi excluída.");
  }

  await supabaseFetchJson(
    `${url}/rest/v1/rpc/delete_own_account`,
    {
      method: "POST",
      headers: {
        apikey: anonKey,
        Authorization: `Bearer ${session.accessToken}`,
        "Content-Type": "application/json",
      },
      body: "{}",
    },
    fetchImpl
  );

  const raw = await storage.get(["accountStates", "accountEntitlements", "accountLocalPrefs"]);
  const nextStates = { ...(raw?.accountStates || {}) };
  delete nextStates[accountId];
  const nextEntitlements = { ...(raw?.accountEntitlements || {}) };
  delete nextEntitlements[accountId];
  const nextPrefs = { ...(raw?.accountLocalPrefs || {}) };
  delete nextPrefs[accountId];
  await storage.set({
    accountStates: nextStates,
    accountEntitlements: nextEntitlements,
    accountLocalPrefs: nextPrefs,
  });
  await clearStoredSession(storage);
}

export async function supabaseLoadAccountData(
  accountId,
  fallbackDefaults,
  storage,
  config,
  fetchImpl = defaultFetch
) {
  // Uma edição local ainda não sincronizada (inclusive receita vazia) tem
  // prioridade sobre a cópia antiga da nuvem, também após reabrir o painel.
  const cached = (await storage.get(["accountStates"]))?.accountStates?.[accountId];
  if (cached?._pendingSync) {
    await supabaseSaveAccountData(accountId, cached, storage, config, fetchImpl).catch(() => {});
    return structuredClone(cached);
  }
  const session = await ensureValidSession(storage, config, fetchImpl);
  const { url, anonKey } = requireConfig(config);

  if (session?.accessToken && session.user?.id === accountId) {
    try {
      let rows;
      try {
        rows = await supabaseFetchJson(
          `${url}/rest/v1/user_states?user_id=eq.${encodeURIComponent(accountId)}&select=cep,radius_km,show_all_stores,medications,enabled_stores`,
          {
            method: "GET",
            headers: {
              apikey: anonKey,
              Authorization: `Bearer ${session.accessToken}`,
              Accept: "application/json",
            },
          },
          fetchImpl
        );
      } catch (colErr) {
        if (colErr?.status === 400) {
          rows = await supabaseFetchJson(
            `${url}/rest/v1/user_states?user_id=eq.${encodeURIComponent(accountId)}&select=cep,show_all_stores,medications,enabled_stores`,
            {
              method: "GET",
              headers: {
                apikey: anonKey,
                Authorization: `Bearer ${session.accessToken}`,
                Accept: "application/json",
              },
            },
            fetchImpl
          );
        } else {
          throw colErr;
        }
      }
      if (Array.isArray(rows) && rows.length > 0) {
        const row = rows[0];
        const merged = {
          cep: row.cep || fallbackDefaults.cep,
          radiusKm: Number.isFinite(Number(row.radius_km))
            ? Number(row.radius_km)
            : Number(fallbackDefaults.radiusKm || 0),
          showAllStores:
            typeof row.show_all_stores === "boolean"
              ? row.show_all_stores
              : fallbackDefaults.showAllStores,
          medications: Array.isArray(row.medications)
            ? row.medications
            : structuredClone(fallbackDefaults.medications),
          enabledStores:
            row.enabled_stores && typeof row.enabled_stores === "object"
              ? { ...fallbackDefaults.enabledStores, ...row.enabled_stores }
              : structuredClone(fallbackDefaults.enabledStores),
        };
        const raw = await storage.get(["accountStates"]);
        await storage.set({
          accountStates: { ...(raw?.accountStates || {}), [accountId]: merged },
        });
        return merged;
      }
      // Primeira sessão neste usuário na nuvem: semeia defaults
      await supabaseSaveAccountData(accountId, fallbackDefaults, storage, config, fetchImpl).catch(
        () => {}
      );
      return structuredClone(fallbackDefaults);
    } catch {
      // Fallback para cache local caso esteja momentaneamente offline
    }
  }

  const raw = await storage.get(["accountStates"]);
  const saved = raw?.accountStates?.[accountId];
  if (!saved || typeof saved !== "object") {
    return structuredClone(fallbackDefaults);
  }
  return {
    cep: saved.cep || fallbackDefaults.cep,
    radiusKm: Number.isFinite(Number(saved.radiusKm))
      ? Number(saved.radiusKm)
      : Number(fallbackDefaults.radiusKm || 0),
    showAllStores:
      typeof saved.showAllStores === "boolean"
        ? saved.showAllStores
        : fallbackDefaults.showAllStores,
    medications: Array.isArray(saved.medications)
      ? saved.medications
      : structuredClone(fallbackDefaults.medications),
    enabledStores:
      saved.enabledStores && typeof saved.enabledStores === "object"
        ? { ...fallbackDefaults.enabledStores, ...saved.enabledStores }
        : structuredClone(fallbackDefaults.enabledStores),
  };
}

export async function supabaseSaveAccountData(
  accountId,
  data,
  storage,
  config,
  fetchImpl = defaultFetch
) {
  if (!accountId) return;
  const raw = await storage.get(["accountStates"]);
  const payloadData = {
    cep: data.cep,
    radiusKm: Number.isFinite(Number(data.radiusKm)) ? Number(data.radiusKm) : 0,
    showAllStores: Boolean(data.showAllStores),
    medications: Array.isArray(data.medications) ? data.medications : [],
    enabledStores:
      data.enabledStores && typeof data.enabledStores === "object" ? data.enabledStores : {},
  };
  await storage.set({
    accountStates: { ...(raw?.accountStates || {}), [accountId]: { ...payloadData, _pendingSync: true } },
  });

  const session = await ensureValidSession(storage, config, fetchImpl);
  if (!session?.accessToken || session.user?.id !== accountId) {
    throw new Error("Dados salvos neste navegador. Entre novamente para sincronizar sua receita.");
  }

  const { url, anonKey } = requireConfig(config);
  const baseBody = {
    user_id: accountId,
    cep: payloadData.cep,
    show_all_stores: payloadData.showAllStores,
    medications: payloadData.medications,
    enabled_stores: payloadData.enabledStores,
    updated_at: new Date().toISOString(),
  };
  const headers = {
    apikey: anonKey,
    Authorization: `Bearer ${session.accessToken}`,
    "Content-Type": "application/json",
    Prefer: "resolution=merge-duplicates,return=minimal",
  };
  try {
    await supabaseFetchJson(
      `${url}/rest/v1/user_states?on_conflict=user_id`,
      {
        method: "POST",
        headers,
        body: JSON.stringify({ ...baseBody, radius_km: payloadData.radiusKm }),
      },
      fetchImpl
    );
  } catch (err) {
    if (err?.status === 400) {
      await supabaseFetchJson(
        `${url}/rest/v1/user_states?on_conflict=user_id`,
        {
          method: "POST",
          headers,
          body: JSON.stringify(baseBody),
        },
        fetchImpl
      );
    } else {
      throw err;
    }
  }
  const latest = await storage.get(["accountStates"]);
  await storage.set({ accountStates: { ...(latest?.accountStates || {}), [accountId]: payloadData } });
}
