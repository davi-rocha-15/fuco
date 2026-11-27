// Legenda na tela (P10b): mostra o texto escrito ("R$ 10,99") com o tempo das palavras faladas
// ("dez reais e noventa e nove centavos").
import { describe, expect, test } from 'vitest';
import { displayWordTimings } from '../src/tts/display-words.js';
import { loadPronuncia, normalizeForSpeech } from '../src/tts/normalize.js';

const P = loadPronuncia();
const speak = (s: string) => normalizeForSpeech(s, P);

/** Tempo falso: palavra i vai de i*100 a i*100+80. */
function timed(spoken: string) {
  return spoken
    .split(/\s+/)
    .filter((w) => /[\p{L}\p{N}]/u.test(w))
    .map((text, i) => ({ text, startMs: i * 100, endMs: i * 100 + 80 }));
}

describe('displayWordTimings', () => {
  test('preço: "R$ 10,99" vira uma palavra na tela com o tempo das 7 faladas', () => {
    const display = 'Na Shopee, tá por R$ 10,99.';
    const spoken = timed(speak(display));
    expect(spoken.map((w) => w.text).join(' ')).toBe('Na Shopee, tá por dez reais e noventa e nove centavos.');
    expect(displayWordTimings(display, spoken, speak)).toEqual([
      { text: 'Na', startMs: 0, endMs: 80 },
      { text: 'Shopee,', startMs: 100, endMs: 180 },
      { text: 'tá', startMs: 200, endMs: 280 },
      { text: 'por', startMs: 300, endMs: 380 },
      { text: 'R$ 10,99.', startMs: 400, endMs: 1080 },
    ]);
  });

  test('roteiro real do borrifador: palavras escritas e tempos crescentes, cobrindo tudo', () => {
    const display = 'Fucei e achei. Borrifador de vidro de 100 mililitros, para azeite ou vinagre. Na Shopee, tá por R$ 10,99. Fuçô? Link na bio.';
    const spoken = timed(speak(display));
    const out = displayWordTimings(display, spoken, speak)!;
    expect(out.map((w) => w.text).join(' ')).toBe(display.replace('Fuçô?', 'Fuçô?'));
    expect(out.find((w) => w.text.startsWith('R$'))).toBeDefined();
    expect(out.some((w) => /reais|centavos/.test(w.text))).toBe(false);
    expect(out[0]!.startMs).toBe(spoken[0]!.startMs);
    expect(out.at(-1)!.endMs).toBe(spoken.at(-1)!.endMs);
    for (let i = 1; i < out.length; i++) expect(out[i]!.startMs).toBeGreaterThan(out[i - 1]!.startMs);
  });

  test('número com gênero pela palavra seguinte ("2 peças" → "duas peças") e percentual', () => {
    const display = 'Leva 2 peças com 30% off.';
    const spoken = timed(speak(display));
    const out = displayWordTimings(display, spoken, speak)!;
    expect(out.map((w) => w.text)).toEqual(['Leva', '2 peças', 'com', '30%', 'off.']);
    expect(out[3]).toEqual({ text: '30%', startMs: spoken[4]!.startMs, endMs: spoken[6]!.endMs });
  });

  test('contagem de palavras não bate com o TTS → null (fica a legenda falada)', () => {
    const display = 'Tá por R$ 10,99.';
    expect(displayWordTimings(display, timed('Tá por dez reais.'), speak)).toBeNull();
    expect(displayWordTimings(display, [], speak)).toBeNull();
  });
});
