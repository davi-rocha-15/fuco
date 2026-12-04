/** Preço sempre em centavos no dado; só aqui vira texto pt-BR. */
export function formatBrl(cents: number): string {
  if (!Number.isSafeInteger(cents) || cents < 0) throw new RangeError(`centavos inválidos: ${cents}`);
  const reais = Math.floor(cents / 100).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `R$ ${reais},${String(cents % 100).padStart(2, '0')}`;
}

/** Janela em que o preço ainda pode ser mostrado com botão de compra (MARCA.md, regra 3). */
export const PRICE_MAX_AGE_MIN = 60;

export function minutesSince(iso: string, now: Date): number {
  const t = Date.parse(iso);
  return Number.isNaN(t) ? Number.NaN : Math.floor((now.getTime() - t) / 60_000);
}

/** Fresco = data válida, não no futuro, com no máximo 60 min. */
export function isFresh(iso: string, now: Date): boolean {
  const age = now.getTime() - Date.parse(iso);
  return Number.isFinite(age) && age >= 0 && age <= PRICE_MAX_AGE_MIN * 60_000;
}

const dayFmt = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit' });
const hourFmt = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

/** "26/11 · 14:02", horário de Brasília. */
export function formatChecked(iso: string): string {
  const d = new Date(iso);
  return `${dayFmt.format(d)} · ${hourFmt.format(d)}`;
}
