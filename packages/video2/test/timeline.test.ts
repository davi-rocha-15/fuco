import { describe, expect, test } from 'vitest';
import { parseVideo2Props } from '../src/schema.js';
import { FPS, HEIGHT, LEAD_FRAMES, MAX_PHRASE_CHARS, TAIL_FRAMES, WIDTH, durationInFrames, phrasesFromWords, phrasesOf, timelineOf } from '../src/timeline.js';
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

describe('legenda por palavra (P10)', () => {
  // Tempos em ms desde o começo do áudio (como o TTS devolve).
  const words = [
    { text: 'Fucei', startMs: 200, endMs: 600 },
    { text: 'e', startMs: 650, endMs: 700 },
    { text: 'achei.', startMs: 750, endMs: 1200 },
    { text: 'Tá', startMs: 1500, endMs: 1600 },
    { text: 'barato.', startMs: 1650, endMs: 2100 },
  ];
  const t = { audioFrom: 15, audioTo: 15 + 90 };

  test('frases quebram no ponto; cada palavra tem o quadro em que começa', () => {
    const ph = phrasesFromWords(words, t);
    expect(ph.map((p) => p.text)).toEqual(['Fucei e achei.', 'Tá barato.']);
    // 200 ms = 6 quadros depois da entrada da voz.
    expect(ph[0]!.words.map((w) => w.from)).toEqual([15 + 6, 15 + 20, 15 + 23]);
    expect(ph[0]!.from).toBe(15 + 6);
    // A frase fica até a próxima começar; a última, até o fim da voz.
    expect(ph[0]!.to).toBe(ph[1]!.from);
    expect(ph[1]!.to).toBe(t.audioTo);
  });

  test('a palavra atual vale até a próxima começar (sem buraco)', () => {
    const [p] = phrasesFromWords(words, t);
    expect(p!.words.map((w) => [w.from, w.to])).toEqual([
      [21, 35],
      [35, 38],
      [38, 60],
    ]);
  });

  test('preço escrito ("R$ 10,99.", P10b) é uma palavra só no destaque, com o tempo da fala inteira', () => {
    const ws = [
      { text: 'Tá', startMs: 0, endMs: 100 },
      { text: 'por', startMs: 120, endMs: 220 },
      { text: 'R$ 10,99.', startMs: 240, endMs: 1900 },
    ];
    const [p] = phrasesFromWords(ws, t);
    expect(p!.text).toBe('Tá por R$ 10,99.');
    expect(p!.words.at(-1)).toEqual({ text: 'R$ 10,99.', from: 15 + 7, to: t.audioTo });
  });

  test('frase longa quebra antes de passar de MAX_PHRASE_CHARS', () => {
    const many = Array.from({ length: 30 }, (_, i) => ({ text: 'palavra', startMs: i * 300, endMs: i * 300 + 250 }));
    const ph = phrasesFromWords(many, { audioFrom: 15, audioTo: 15 + 300 });
    expect(ph.length).toBeGreaterThan(1);
    expect(ph.every((p) => p.text.length <= MAX_PHRASE_CHARS)).toBe(true);
    expect(ph.flatMap((p) => p.words).length).toBe(30);
  });

  test('sem palavras, nenhuma frase', () => {
    expect(phrasesFromWords([], t)).toEqual([]);
  });
});
