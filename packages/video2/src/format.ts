// Formatação de preço. (P14: a data do recheck saiu do vídeo e foi para o texto da publicação, no Core.) Sem Intl de moeda (o separador muda entre versões do ICU): à mão.
export const TIME_ZONE = 'America/Bahia';

/** 129990 → "R$ 1.299,90". Só centavos inteiros. */
export function formatCents(cents: number): string {
  if (!Number.isSafeInteger(cents) || cents < 0) throw new RangeError(`centavos inválidos: ${cents}`);
  const reais = Math.floor(cents / 100);
  const cent = String(cents % 100).padStart(2, '0');
  const milhar = String(reais).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `R$ ${milhar},${cent}`;
}

/** Desconto em % (para baixo), só quando DE > POR. */
export function discountPercent(priceCents: number, originalPriceCents: number | null): number | null {
  if (originalPriceCents === null || originalPriceCents <= priceCents) return null;
  return Math.floor(((originalPriceCents - priceCents) * 100) / originalPriceCents);
}
