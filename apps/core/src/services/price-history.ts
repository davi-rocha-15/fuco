// "DE" pelo histórico próprio de preço (Task P10b).
// O productOfferV2 da Shopee não tem preço cheio (só priceDiscountRate, que não dá para converter
// com segurança: docs/integrations/shopee-affiliate.md). Então cada recheck grava preço e hora em
// price_checks, e o DE só aparece com histórico que sustente: 5+ observações nos últimos 30 dias e
// o maior preço delas acima do atual. Sem isso, sem DE.

export const HISTORY_DAYS = 30;
export const HISTORY_MIN_OBSERVATIONS = 5;

export function originalFromHistory(observations: { priceCents: number; checkedAt: Date }[], currentCents: number, now: Date): number | null {
  const since = now.getTime() - HISTORY_DAYS * 86_400_000;
  const recent = observations.filter((o) => o.checkedAt.getTime() >= since && o.checkedAt.getTime() <= now.getTime());
  if (recent.length < HISTORY_MIN_OBSERVATIONS) return null;
  const max = Math.max(...recent.map((o) => o.priceCents));
  return max > currentCents ? max : null;
}
