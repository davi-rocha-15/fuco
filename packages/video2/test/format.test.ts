import { describe, expect, test } from 'vitest';
import { discountPercent, formatCents } from '../src/format.js';

describe('formatação', () => {
  test('centavos → reais no padrão brasileiro', () => {
    expect(formatCents(7990)).toBe('R$ 79,90');
    expect(formatCents(129990)).toBe('R$ 1.299,90');
    expect(formatCents(99)).toBe('R$ 0,99');
    expect(formatCents(100000000)).toBe('R$ 1.000.000,00');
  });

  test('não aceita centavos quebrados', () => {
    expect(() => formatCents(79.9)).toThrow();
  });

  test('desconto só com DE > POR, arredondado para baixo', () => {
    expect(discountPercent(7990, 12990)).toBe(38);
    expect(discountPercent(7990, 7990)).toBeNull();
    expect(discountPercent(7990, null)).toBeNull();
  });
});
