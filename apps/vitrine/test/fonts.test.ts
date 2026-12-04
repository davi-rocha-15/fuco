import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const dir = join(import.meta.dirname, '..', 'dist', 'public', 'a');
const css = readFileSync(join(dir, readdirSync(dir).find((f) => /^fuco\..*\.css$/.test(f))!), 'utf8');

describe('fontes de reserva com métrica ajustada', () => {
  it('cada fonte da marca tem reserva sobre Arial e sobre Roboto (Android)', () => {
    for (const fam of ['Anton', 'Barlow Condensed', 'Barlow']) {
      expect(css).toContain(`"${fam} Fallback"`);
      expect(css).toContain(`"${fam} Fallback Roboto"`);
    }
    expect(css).toContain('local("Roboto")');
    expect(css).toContain('local("Roboto Bold")');
  });
  it('as reservas vêm depois da fonte da marca e antes da genérica', () => {
    const stack = /--font-sans:([^;]+)/.exec(css)?.[1] ?? '';
    expect(stack.indexOf('Barlow,')).toBeLessThan(stack.indexOf('Barlow Fallback"'));
    expect(stack.indexOf('Barlow Fallback"')).toBeLessThan(stack.indexOf('Barlow Fallback Roboto'));
  });
  it('toda reserva ajusta tamanho, ascent e descent', () => {
    const faces = css.match(/@font-face\{font-family:"[^"]* Fallback[^}]*\}/g) ?? [];
    expect(faces.length).toBeGreaterThanOrEqual(8);
    for (const f of faces) expect(f).toMatch(/size-adjust:[\d.]+%;ascent-override:[\d.]+%;descent-override:[\d.]+%/);
  });
  it('nunca carrega fonte de terceiros', () => {
    expect(css).not.toMatch(/googleapis|gstatic|https?:\/\//);
  });
});
