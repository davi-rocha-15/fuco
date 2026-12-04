// Datas de calendário sem float nem biblioteca: Intl resolve fuso e horário de verão.
export const PACIFIC_TZ = 'America/Los_Angeles';
export const BAHIA_TZ = 'America/Bahia';

const fmt = (timeZone: string) => new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' });
const PACIFIC = fmt(PACIFIC_TZ);
const BAHIA = fmt(BAHIA_TZ);

/** `YYYY-MM-DD` no Pacífico: o dia da cota do Gemini (zera à meia-noite de lá). */
export const pacificDay = (d: Date): string => PACIFIC.format(d);

/** `YYYY-MM-DD` em America/Bahia: o dia do orçamento. */
export const bahiaDay = (d: Date): string => BAHIA.format(d);

/** Primeiro dia do mês em America/Bahia (`YYYY-MM-01`), a chave de `budget_months`. */
export const bahiaMonth = (d: Date): string => `${bahiaDay(d).slice(0, 7)}-01`;

export function prevMonth(month: string): string {
  const y = Number(month.slice(0, 4));
  const m = Number(month.slice(5, 7));
  return m === 1 ? `${y - 1}-12-01` : `${y}-${String(m - 1).padStart(2, '0')}-01`;
}

/** Dias que faltam no mês em Bahia, contando hoje (≥ 1). */
export function daysLeftInMonth(d: Date): number {
  const [y, m, day] = bahiaDay(d).split('-').map(Number) as [number, number, number];
  const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return daysInMonth - day + 1;
}
