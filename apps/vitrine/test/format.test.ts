import { describe, expect, it } from 'vitest';
import { formatBrl, formatChecked, minutesSince, PRICE_MAX_AGE_MIN, isFresh } from '../src/format.ts';

describe('formatBrl', () => {
  it.each([
    [7990, 'R$ 79,90'],
    [5, 'R$ 0,05'],
    [0, 'R$ 0,00'],
    [100000, 'R$ 1.000,00'],
    [123456789, 'R$ 1.234.567,89'],
  ])('%i centavos → %s', (cents, out) => expect(formatBrl(cents)).toBe(out));

  it('recusa valor que não é inteiro não negativo', () => {
    expect(() => formatBrl(79.9)).toThrow();
    expect(() => formatBrl(-1)).toThrow();
    expect(() => formatBrl(Number.NaN)).toThrow();
  });
});

describe('conferência', () => {
  it('formata no fuso de São Paulo: "26/11 · 14:02"', () => {
    expect(formatChecked('2026-11-26T17:02:00Z')).toBe('26/11 · 14:02');
  });
  it('minutesSince e janela de 60 min', () => {
    const now = new Date('2026-11-26T18:00:00Z');
    expect(minutesSince('2026-11-26T17:00:00Z', now)).toBe(60);
    expect(PRICE_MAX_AGE_MIN).toBe(60);
    expect(isFresh('2026-11-26T17:00:00Z', now)).toBe(true);
    expect(isFresh('2026-11-26T16:59:59Z', now)).toBe(false);
  });
  it('data inválida ou no futuro nunca conta como fresca', () => {
    const now = new Date('2026-11-26T18:00:00Z');
    expect(isFresh('lixo', now)).toBe(false);
    expect(isFresh('2026-11-26T18:30:00Z', now)).toBe(false);
  });
});
