// Formatação de preço e horário. Sem Intl de moeda (o separador muda entre versões do ICU): à mão.
export const TIME_ZONE = 'America/Bahia';

/** 129990 → "R$ 1.299,90". Só centavos inteiros. */
export function formatCents(cents: number): string {
  if (!Number.isSafeInteger(cents) || cents < 0) throw new RangeError(`centavos inválidos: ${cents}`);
  const reais = Math.floor(cents / 100);
  const cent = String(cents % 100).padStart(2, '0');
  const milhar = String(reais).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `R$ ${milhar},${cent}`;
}

const PARTS = new Intl.DateTimeFormat('pt-BR', {
  timeZone: TIME_ZONE,
  day: '2-digit',
  month: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

/** "Conferido 26/11 · 14:02. Preço pode mudar." (hora do último recheck, fuso da Bahia). */
export function conferidoLabel(checkedAtIso: string): string {
  const d = new Date(checkedAtIso);
  if (Number.isNaN(d.getTime())) throw new RangeError('data inválida');
  const p = Object.fromEntries(PARTS.formatToParts(d).map((x) => [x.type, x.value]));
  return `Conferido ${p.day}/${p.month} · ${p.hour}:${p.minute}. Preço pode mudar.`;
}

/** Desconto em % (para baixo), só quando DE > POR. */
export function discountPercent(priceCents: number, originalPriceCents: number | null): number | null {
  if (originalPriceCents === null || originalPriceCents <= priceCents) return null;
  return Math.floor(((originalPriceCents - priceCents) * 100) / originalPriceCents);
}
