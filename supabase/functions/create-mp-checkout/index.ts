// Supabase Edge Function: cria preferência Checkout Pro no Mercado Pago (R$ 30,00 Vitalício).
// Variáveis de ambiente necessárias nos Secrets do Supabase:
// - MP_ACCESS_TOKEN (Token de Produção do Mercado Pago)
// - SUPABASE_URL (fornecida automaticamente)
// - SUPABASE_SERVICE_ROLE_KEY (fornecida automaticamente)

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
  });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: CORS_HEADERS });
  }
  if (req.method !== "POST") {
    return jsonResponse({ error: "Method not allowed" }, 405);
  }

  const mpAccessToken = Deno.env.get("MP_ACCESS_TOKEN") || "";
  const supabaseUrl = (Deno.env.get("SUPABASE_URL") || "").replace(/\/+$/, "");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY") || serviceKey;

  if (!mpAccessToken || !supabaseUrl || !serviceKey) {
    return jsonResponse({ error: "Configuração do Mercado Pago incompleta no servidor." }, 500);
  }

  const authHeader = req.headers.get("Authorization") || "";
  if (!authHeader.startsWith("Bearer ")) {
    return jsonResponse({ error: "Sessão inválida. Faça login novamente." }, 401);
  }

  const userResp = await fetch(`${supabaseUrl}/auth/v1/user`, {
    headers: {
      apikey: anonKey,
      Authorization: authHeader,
    },
  });
  if (!userResp.ok) {
    return jsonResponse({ error: "Sessão expirada. Entre novamente na extensão." }, 401);
  }
  const user = await userResp.json();
  if (!user?.id) {
    return jsonResponse({ error: "Usuário não identificado." }, 401);
  }

  // Evita cobrança duplicada se a conta já for vitalícia
  const entResp = await fetch(
    `${supabaseUrl}/rest/v1/user_entitlements?user_id=eq.${encodeURIComponent(user.id)}&select=plan`,
    {
      headers: {
        apikey: serviceKey,
        Authorization: `Bearer ${serviceKey}`,
        Accept: "application/json",
      },
    }
  );
  if (entResp.ok) {
    const rows = await entResp.json();
    if (Array.isArray(rows) && rows[0]?.plan === "lifetime") {
      return jsonResponse({ alreadyLifetime: true });
    }
  }

  const preferencePayload = {
    items: [
      {
        id: "econofarma-vitalicio",
        title: "EconoFarma — Acesso Vitalício",
        description: "Comparação de receitas médicas em até 14 farmácias (uso justo 20/mês)",
        quantity: 1,
        currency_id: "BRL",
        unit_price: 30,
      },
    ],
    payer: user.email ? { email: user.email } : undefined,
    external_reference: String(user.id),
    metadata: {
      user_id: String(user.id),
      plan: "lifetime",
    },
    notification_url: `${supabaseUrl}/functions/v1/mp-webhook`,
    statement_descriptor: "ECONOFARMA",
  };

  const mpResp = await fetch("https://api.mercadopago.com/checkout/preferences", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${mpAccessToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(preferencePayload),
  });

  const mpData = await mpResp.json().catch(() => null);
  if (!mpResp.ok || !mpData?.init_point) {
    return jsonResponse(
      { error: mpData?.message || "Não foi possível gerar o checkout no Mercado Pago." },
      502
    );
  }

  return jsonResponse({
    url: mpData.init_point,
    preferenceId: mpData.id,
  });
});
