import { describe, expect, test } from 'vitest';
import { computeMonthCap, dailyAllowance, MONTH_CAP_LIMIT_CENTS } from '../src/budget/cap.js';

describe('computeMonthCap', () => {
  test('teto = comissão confirmada do mês anterior', () => expect(computeMonthCap(25_000, 0)).toBe(25_000));
  test('teto limitado a R$ 1.000', () => {
    expect(MONTH_CAP_LIMIT_CENTS).toBe(100_000);
    expect(computeMonthCap(250_000, 0)).toBe(100_000);
  });
  test('estorno desconta e nunca fica negativo', () => {
    expect(computeMonthCap(10_000, 3_000)).toBe(7_000);
    expect(computeMonthCap(1_000, 5_000)).toBe(0);
  });
  test('estorno desconta depois do limite de R$ 1.000', () => expect(computeMonthCap(250_000, 30_000)).toBe(70_000));
  test('sem receita, teto zero', () => expect(computeMonthCap(0, 0)).toBe(0));
  test.each([[1.5, 0], [0, 0.1], [-1, 0], [0, -1], [Number.NaN, 0]])('recusa valor que não é centavo inteiro ≥ 0 (%s, %s)', (a, b) => {
    expect(() => computeMonthCap(a, b)).toThrow(RangeError);
  });
});

describe('dailyAllowance', () => {
  test('divide o que sobra pelos dias restantes, arredondando para baixo', () => {
    expect(dailyAllowance(3_000, 0, 30)).toBe(100);
    expect(dailyAllowance(1_000, 0, 3)).toBe(333);
  });
  test('último dia: tudo que sobra', () => expect(dailyAllowance(3_000, 2_900, 1)).toBe(100));
  test('gastou mais que o teto: zero', () => expect(dailyAllowance(3_000, 5_000, 10)).toBe(0));
  test('dias restantes precisa ser ≥ 1', () => expect(() => dailyAllowance(3_000, 0, 0)).toThrow(RangeError));
});
