// Supabase Edge Function: recebe notificações do Mercado Pago e ativa Acesso Vitalício.
// Variáveis de ambiente necessárias nos Secrets do Supabase:
// - MP_ACCESS_TOKEN (Token de Produção do Mercado Pago)
// - MP_WEBHOOK_SECRET (opcional, recomendado para validar assinatura x-signature)
// - SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY (fornecidas automaticamente)

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function timingSafeEqualHex(a: string, b: string): boolean {
  if (!a || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

async function verifySignature(req: Request, dataId: string, secret: string): Promise<boolean> {
  if (!secret) return true;
  const sigHeader = req.headers.get("x-signature") || "";
  const reqId = req.headers.get("x-request-id") || "";
  const parts = Object.fromEntries(
    sigHeader.split(",").map((kv) => {
      const idx = kv.indexOf("=");
      return idx > 0 ? [kv.slice(0, idx).trim(), kv.slice(idx + 1).trim()] : ["", ""];
    })
  );
  if (!parts.ts || !parts.v1) return false;

  const manifest = `id:${dataId.toLowerCase()};request-id:${reqId};ts:${parts.ts};`;
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(manifest));
  const hex = Array.from(new Uint8Array(sig), (b) => b.toString(16).padStart(2, "0")).join("");
  return timingSafeEqualHex(hex, parts.v1.toLowerCase());
}

Deno.serve(async (req) => {
  if (req.method !== "POST" && req.method !== "GET") {
    return new Response("Method not allowed", { status: 405 });
  }

  const mpAccessToken = Deno.env.get("MP_ACCESS_TOKEN") || "";
  const webhookSecret = Deno.env.get("MP_WEBHOOK_SECRET") || "";
  const supabaseUrl = (Deno.env.get("SUPABASE_URL") || "").replace(/\/+$/, "");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";

  if (!mpAccessToken || !supabaseUrl || !serviceKey) {
    return new Response("Server misconfigured", { status: 500 });
  }

  const url = new URL(req.url);
  let body: Record<string, unknown> = {};
  if (req.method === "POST") {
    body = await req.json().catch(() => ({}));
  }

  const topic = String(
    body.type || body.topic || url.searchParams.get("type") || url.searchParams.get("topic") || ""
  ).toLowerCase();
  const dataObj = body.data && typeof body.data === "object" ? (body.data as Record<string, unknown>) : {};
  const paymentId = String(
    dataObj.id || url.searchParams.get("data.id") || url.searchParams.get("id") || ""
  ).trim();

  if (!paymentId || (topic && !topic.includes("payment"))) {
    return new Response(JSON.stringify({ ok: true, ignored: true }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  }

  if (webhookSecret) {
    const valid = await verifySignature(req, paymentId, webhookSecret);
    if (!valid) {
      return new Response("Invalid signature", { status: 401 });
    }
  }

  // Confirma status e valor direto na API oficial do Mercado Pago
  const mpResp = await fetch(`https://api.mercadopago.com/v1/payments/${encodeURIComponent(paymentId)}`, {
    headers: { Authorization: `Bearer ${mpAccessToken}` },
  });
  if (!mpResp.ok) {
    return new Response("Failed to verify payment", { status: 502 });
  }
  const payment = await mpResp.json();

  const status = String(payment?.status || "").toLowerCase();
  const amount = Number(payment?.transaction_amount || 0);
  const currency = String(payment?.currency_id || "").toUpperCase();
  const userId = String(payment?.external_reference || payment?.metadata?.user_id || "").trim();

  if (status !== "approved" || amount < 30 || currency !== "BRL" || !UUID_RE.test(userId)) {
    return new Response(JSON.stringify({ ok: true, activated: false, status }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  }

  const upsertResp = await fetch(`${supabaseUrl}/rest/v1/user_entitlements?on_conflict=user_id`, {
    method: "POST",
    headers: {
      apikey: serviceKey,
      Authorization: `Bearer ${serviceKey}`,
      "Content-Type": "application/json",
      Prefer: "resolution=merge-duplicates,return=minimal",
    },
    body: JSON.stringify({
      user_id: userId,
      plan: "lifetime",
      lifetime_unlocked_at: new Date().toISOString(),
      payment_ref: `mp:${payment.id}`,
      updated_at: new Date().toISOString(),
    }),
  });

  if (!upsertResp.ok) {
    return new Response("Failed to update entitlement", { status: 500 });
  }

  return new Response(JSON.stringify({ ok: true, activated: true, userId }), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
});
