import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { COLORS, FONT } from '../src/tokens.js';

const tokens = JSON.parse(readFileSync(new URL('../../../docs/marca/tokens.json', import.meta.url), 'utf8')) as {
  color: { tokens: { name: string; value: unknown }[] };
};

describe('tokens do vídeo = docs/marca/tokens.json', () => {
  test('cores fixas iguais às da marca (tema claro)', () => {
    const v = (n: string) => tokens.color.tokens.find((t) => t.name === n)!.value;
    expect(COLORS.amarelo).toBe(v('amarelo'));
    expect(COLORS.laranja).toBe(v('laranja'));
    expect(COLORS.preto).toBe(v('preto'));
    expect(COLORS.creme).toBe(v('creme'));
    expect(COLORS.inkMuted).toBe((v('ink-muted') as { claro: string }).claro);
  });

  test('famílias locais, sem Google Fonts', () => {
    expect(FONT.display).toMatch(/^Anton/);
    expect(FONT.condensed).toMatch(/^"Barlow Condensed"/);
    expect(FONT.sans).toMatch(/^Barlow/);
  });

  test('as fontes estão na pasta public (servidas localmente)', () => {
    for (const f of [
      'Anton-Regular.ttf',
      'BarlowCondensed-SemiBold.ttf',
      'BarlowCondensed-Bold.ttf',
      'BarlowCondensed-ExtraBold.ttf',
      'Barlow-Regular.ttf',
      'Barlow-SemiBold.ttf',
    ]) {
      expect(readFileSync(new URL(`../public/fonts/${f}`, import.meta.url)).length).toBeGreaterThan(50_000);
    }
  });
});
