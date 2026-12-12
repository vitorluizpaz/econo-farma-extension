/**
 * Teste gratuito de 1 comparação com até 3 medicamentos.
 * Acesso Vitalício via pagamento ou cupom, sem cota mensal.
 * lifetimeMonthlyLimit: null representa ausência de limite mensal.
 */

export const FREEMIUM_CONFIG = {
  freeMaxMedications: 3,
  freeMaxComparisons: 1,
  lifetimePriceBrl: 30,
  lifetimePriceLabel: "R$ 30,00",
  lifetimeMonthlyLimit: null,
  mercadoPagoFunction: "create-mp-checkout",
  checkoutUrl: "",
};
