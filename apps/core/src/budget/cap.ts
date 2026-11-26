// Regras puras do orçamento (Task P05). Tudo em centavos inteiros.
export const MONTH_CAP_LIMIT_CENTS = 100_000; // R$ 1.000

function assertCents(n: number, name: string): void {
  if (!Number.isSafeInteger(n) || n < 0) throw new RangeError(`${name} precisa ser centavos inteiros ≥ 0`);
}

/** Teto do mês = max(0, min(comissão confirmada do mês anterior, R$ 1.000) − estornos do mês anterior). */
export function computeMonthCap(confirmedPrevCents: number, reversedPrevCents: number): number {
  assertCents(confirmedPrevCents, 'confirmedPrevCents');
  assertCents(reversedPrevCents, 'reversedPrevCents');
  return Math.max(0, Math.min(confirmedPrevCents, MONTH_CAP_LIMIT_CENTS) - reversedPrevCents);
}

/** Quanto pode gastar hoje: o que sobra do teto dividido pelos dias restantes (contando hoje), para baixo. */
export function dailyAllowance(capCents: number, spentMonthCents: number, daysLeft: number): number {
  assertCents(capCents, 'capCents');
  assertCents(spentMonthCents, 'spentMonthCents');
  if (!Number.isSafeInteger(daysLeft) || daysLeft < 1) throw new RangeError('daysLeft precisa ser inteiro ≥ 1');
  return Math.floor(Math.max(0, capCents - spentMonthCents) / daysLeft);
}
