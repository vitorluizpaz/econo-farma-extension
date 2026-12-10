/**
 * Configuração do modelo Freemium + Acesso Vitalício (R$ 30,00) via Mercado Pago.
 *
 * Opção A (automática, recomendada): faça deploy das Edge Functions
 * `supabase/functions/create-mp-checkout` e `supabase/functions/mp-webhook`
 * no seu projeto Supabase com `MP_ACCESS_TOKEN`.
 *
 * Opção B (fallback manual): cole um Link de Pagamento fixo do Mercado Pago
 * (`https://mpago.la/...`) em `checkoutUrl`.
 */

export const FREEMIUM_CONFIG = {
  freeMaxMedications: 3,
  freeMaxComparisons: 1,
  lifetimePriceBrl: 30,
  lifetimePriceLabel: "R$ 30,00",
  lifetimeMonthlyLimit: 20,
  mercadoPagoFunction: "create-mp-checkout",
  checkoutUrl: "",
};
