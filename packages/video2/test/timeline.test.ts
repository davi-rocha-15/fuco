import { describe, expect, test } from 'vitest';
import { parseVideo2Props } from '../src/schema.js';
import { FPS, HEIGHT, LEAD_FRAMES, MAX_PHRASE_CHARS, TAIL_FRAMES, WIDTH, durationInFrames, phrasesOf, timelineOf } from '../src/timeline.js';
import { baseProps } from './fixtures.js';

describe('timeline', () => {
  test('9:16, 1080×1920, 30 fps', () => {
    expect([WIDTH, HEIGHT, FPS]).toEqual([1080, 1920, 30]);
  });

  test('duração = áudio + 45 quadros (0,5 s antes e 1 s depois)', () => {
    expect(LEAD_FRAMES + TAIL_FRAMES).toBe(45);
    expect(durationInFrames(27_000)).toBe(810 + 45);
    expect(durationInFrames(28_510)).toBe(Math.ceil(28.51 * 30) + 45);
  });

  test('quadros-chave em ordem: gancho → foto → selo → fecho', () => {
    const t = timelineOf(parseVideo2Props(baseProps()));
    expect(t.total).toBe(855);
    expect(t.audioFrom).toBe(LEAD_FRAMES);
    expect(0).toBeLessThan(t.photoIn);
    expect(t.photoIn).toBeLessThan(t.hookSettle);
    expect(t.hookSettle).toBeLessThan(t.seloIn);
    expect(t.seloIn).toBeLessThan(t.fechoIn);
    expect(t.fechoIn).toBeLessThan(t.total);
    // o fecho fica pelo menos 2 s na tela
    expect(t.total - t.fechoIn).toBeGreaterThanOrEqual(60);
  });

  test('áudio curto ainda tem todos os quadros-chave dentro do vídeo', () => {
    const t = timelineOf(parseVideo2Props(baseProps({ audioDurationMs: 3000 })));
    expect(t.total).toBe(135);
    expect(t.photoIn).toBeLessThan(t.hookSettle);
    expect(t.hookSettle).toBeLessThan(t.seloIn);
    expect(t.seloIn).toBeLessThan(t.fechoIn);
    expect(t.fechoIn).toBeLessThan(t.total);
  });

  test('roteiro vira frases distribuídas na duração do áudio, sem sobrepor', () => {
    const p = parseVideo2Props(baseProps());
    const t = timelineOf(p);
    const ph = phrasesOf(p.script, t);
    expect(ph.map((x) => x.text)).toEqual([
      'Fucei e achei.',
      'Esse mini processador pica tudo em segundos.',
      'Tá por setenta e nove e noventa.',
      'Fuçô? Link na bio.',
    ]);
    expect(ph[0]!.from).toBe(LEAD_FRAMES);
    for (let i = 1; i < ph.length; i++) expect(ph[i]!.from).toBe(ph[i - 1]!.to);
    expect(ph.at(-1)!.to).toBe(LEAD_FRAMES + Math.ceil(27 * 30));
  });

  test('frase longa vira pedaços de até 80 caracteres, cortados em vírgula ou espaço, sem perder texto', () => {
    const longa =
      'A haste dobra em trezentos e sessenta graus, então alcança o fogão, a vela no pote fundo e a churrasqueira sem queimar o dedo.';
    const ph = phrasesOf(`Fucei e achei. ${longa} Fuçô? Link na bio.`, { audioFrom: 15, audioTo: 615 });
    for (const p of ph) expect(p.text.length, p.text).toBeLessThanOrEqual(MAX_PHRASE_CHARS);
    expect(ph.map((p) => p.text).join(' ')).toBe(`Fucei e achei. ${longa} Fuçô? Link na bio.`);
    expect(ph.length).toBeGreaterThanOrEqual(4);
  });
});
