/**
 * Configuração do projeto Supabase para autenticação e sincronização entre dispositivos.
 *
 * Preencha SUPABASE_URL e SUPABASE_ANON_KEY (Publishable / anon key pública do projeto)
 * e execute o SQL de `supabase/schema.sql` no SQL Editor do Supabase.
 * Nunca coloque a chave `service_role` aqui.
 */

export const SUPABASE_CONFIG = {
  url: "https://dxalkiwhoqdrzbjpozeh.supabase.co",
  anonKey: "sb_publishable_RxrMjxwZdEcE03Gm2nS8-A_d8yBZQgv",
};

export function normalizeSupabaseConfig(config = SUPABASE_CONFIG) {
  const url = String(config?.url || "").trim().replace(/\/+$/, "");
  const anonKey = String(config?.anonKey || "").trim();
  return { url, anonKey };
}

export function isSupabaseConfigured(config = SUPABASE_CONFIG) {
  const { url, anonKey } = normalizeSupabaseConfig(config);
  if (!url || !anonKey) return false;
  if (/SEU_PROJETO|YOUR_PROJECT|SUA_CHAVE|YOUR_ANON_KEY/i.test(`${url} ${anonKey}`)) {
    return false;
  }
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:";
  } catch {
    return false;
  }
}
