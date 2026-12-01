// P20: quando coletar (Reel 1 h, 24 h, 7 d, 28 d; story a cada 2 h e a última antes de 24 h).
import { describe, expect, test } from 'vitest';
import { loadMetricasConfig } from '../../src/metrics/config.js';
import { planCollections, proximaAcao } from '../../src/metrics/schedule.js';

const cfg = loadMetricasConfig();
const H = 3_600_000;
const pub = new Date('2026-12-01T13:00:00Z'); // 10:00 em America/Bahia

describe('planCollections', () => {
  test('Reel: 1 h, 24 h, 7 dias e 28 dias depois de publicar', () => {
    expect(planCollections(pub, 'reel', cfg).map((d) => (d.getTime() - pub.getTime()) / H)).toEqual([1, 24, 168, 672]);
  });

  test('story às 10:00 → a cada 2 h e a última às 09:00 do dia seguinte; nunca ≥ 24 h', () => {
    const d = planCollections(pub, 'story', cfg);
    expect(d.map((x) => (x.getTime() - pub.getTime()) / H)).toEqual([2, 4, 6, 8, 10, 12, 14, 16, 18, 20, 22, 23]);
    expect(d.at(-1)!.toISOString()).toBe('2026-12-02T12:00:00.000Z');
    for (const x of d) expect(x.getTime() - pub.getTime()).toBeLessThan(24 * H);
  });

  test('config com coleta de story em 24 h ou mais não carrega', () => {
    expect(() => loadMetricasConfig(undefined, { ...cfg, stories: { ...cfg.stories, coletasHoras: [2, 24] } })).toThrow(/24 h/);
  });
});

describe('proximaAcao', () => {
  const at = (h: number) => new Date(pub.getTime() + h * H);
  test('antes da 1ª coleta: nada', () => {
    expect(proximaAcao(pub, 'reel', null, at(0.5), cfg)).toEqual({ acao: 'nada' });
  });
  test('vencida: coleta a mais recente, uma vez só', () => {
    expect(proximaAcao(pub, 'reel', null, at(1.2), cfg)).toEqual({ acao: 'coletar', slotH: 1 });
    expect(proximaAcao(pub, 'reel', 1, at(2), cfg)).toEqual({ acao: 'nada' });
    // servidor parado 3 dias: uma coleta só, a de 24 h
    expect(proximaAcao(pub, 'reel', 1, at(72), cfg)).toEqual({ acao: 'coletar', slotH: 24 });
    expect(proximaAcao(pub, 'reel', 168, at(700), cfg)).toEqual({ acao: 'coletar', slotH: 672 });
    expect(proximaAcao(pub, 'reel', 672, at(900), cfg)).toEqual({ acao: 'nada' });
  });
  test('story: última coleta antes de expirar', () => {
    expect(proximaAcao(pub, 'story', 22, at(23.1), cfg)).toEqual({ acao: 'coletar', slotH: 23 });
  });
  test('story com coleta pendente e 24 h passadas: perdida, sem chamada', () => {
    expect(proximaAcao(pub, 'story', 20, at(24 + 5 / 60), cfg)).toEqual({ acao: 'perdida', slotH: 23 });
    expect(proximaAcao(pub, 'story', 23, at(30), cfg)).toEqual({ acao: 'nada' });
  });
});
