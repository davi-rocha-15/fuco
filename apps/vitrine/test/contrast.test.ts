import { describe, expect, it } from 'vitest';
import { contrast, resolveTokens, PAIRS } from '../src/design/contrast.ts';

describe('contraste WCAG', () => {
  it('fórmula: preto/branco = 21, igual = 1', () => {
    expect(contrast('#000000', '#ffffff')).toBeCloseTo(21, 5);
    expect(contrast('#123456', '#123456')).toBeCloseTo(1, 5);
  });

  for (const theme of ['claro', 'escuro'] as const) {
    const t = resolveTokens(theme);
    describe(`tema ${theme}`, () => {
      for (const p of PAIRS.filter((x) => !x.temas || x.temas.includes(theme))) {
        const min = p.kind === 'texto' ? 4.5 : 3;
        it(`${p.fg} sobre ${p.bg} (${p.kind}) ≥ ${min}:1 — ${p.where}`, () => {
          const fg = t[p.fg] ?? p.fg, bg = t[p.bg] ?? p.bg;
          expect(contrast(fg, bg)).toBeGreaterThanOrEqual(min);
        });
      }
    });
  }
});
