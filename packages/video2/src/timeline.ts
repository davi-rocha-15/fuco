// Linha do tempo do V2: tudo em quadros, calculado só das props (testável sem Chrome).
import type { Video2Props } from './schema.js';

export const WIDTH = 1080;
export const HEIGHT = 1920;
export const FPS = 30;
/** A voz entra 0,5 s depois do início e o vídeo termina 1 s depois dela (plano: áudio + 1,5 s). */
export const LEAD_FRAMES = 15;
export const TAIL_FRAMES = 30;
/** Fecho "Fuçô? Link na bio." fica pelo menos 2,5 s (sobre o fim da fala). */
export const FECHO_FRAMES = 75;

export const audioFrames = (audioMs: number) => Math.ceil((audioMs * FPS) / 1000);
export const durationInFrames = (audioMs: number) => LEAD_FRAMES + audioFrames(audioMs) + TAIL_FRAMES;

export interface Timeline {
  total: number;
  audioFrom: number;
  audioTo: number;
  /** Cartão da foto começa a entrar. */
  photoIn: number;
  /** Gancho termina a entrada grande e sobe para o topo. */
  hookSettle: number;
  /** Selo DE/POR carimba. */
  seloIn: number;
  /** Fecho entra (até o fim). */
  fechoIn: number;
}

export function timelineOf(p: Pick<Video2Props, 'audioDurationMs'>): Timeline {
  const total = durationInFrames(p.audioDurationMs);
  const audioTo = LEAD_FRAMES + audioFrames(p.audioDurationMs);
  const photoIn = Math.min(10, Math.floor(total * 0.05));
  const hookSettle = Math.min(75, Math.floor(total * 0.15));
  const seloIn = Math.min(hookSettle + 30, Math.floor(total * 0.3));
  const fechoIn = Math.max(seloIn + 45, total - FECHO_FRAMES);
  return { total, audioFrom: LEAD_FRAMES, audioTo, photoIn, hookSettle, seloIn, fechoIn: Math.min(fechoIn, total - 30) };
}

const MIN_PHRASE_CHARS = 8;
/** Uma legenda cabe em 2 linhas (42 px, Barlow Condensed 800, ~50 caracteres por linha). */
export const MAX_PHRASE_CHARS = 80;

/** Divide uma frase longa no ponto mais perto do meio: vírgula de preferência, senão espaço. */
function splitLong(s: string): string[] {
  if (s.length <= MAX_PHRASE_CHARS) return [s];
  const mid = s.length / 2;
  const cut = (re: RegExp) => {
    let best = -1;
    for (const m of s.matchAll(re)) {
      const i = m.index + m[0].length;
      if (i > 0 && i < s.length && (best < 0 || Math.abs(i - mid) < Math.abs(best - mid))) best = i;
    }
    return best;
  };
  let at = cut(/, /g);
  // vírgula muito longe do meio deixa um pedaço grande demais: usa espaço
  if (at < 0 || Math.max(at, s.length - at) > MAX_PHRASE_CHARS) at = cut(/ /g);
  if (at < 0) return [s];
  return [...splitLong(s.slice(0, at).trim()), ...splitLong(s.slice(at).trim())];
}

export interface Phrase {
  text: string;
  from: number;
  to: number;
}

/** Roteiro → frases (". ! ?"), cada uma com tempo proporcional ao tamanho, cobrindo toda a fala. */
export function phrasesOf(script: string, t: Pick<Timeline, 'audioFrom' | 'audioTo'>): Phrase[] {
  const parts = script
    .replace(/\s+/g, ' ')
    .trim()
    .split(/(?<=[.!?…])\s+/)
    .filter((s) => s.length > 0)
    // Pedaço muito curto ("Fuçô?") não vira legenda sozinho: junta com o seguinte.
    .reduce<string[]>((acc, s) => {
      const prev = acc.at(-1);
      if (prev !== undefined && prev.length < MIN_PHRASE_CHARS) acc[acc.length - 1] = `${prev} ${s}`;
      else acc.push(s);
      return acc;
    }, [])
    .flatMap(splitLong);
  const totalChars = parts.reduce((n, s) => n + s.length, 0);
  const span = t.audioTo - t.audioFrom;
  let acc = 0;
  return parts.map((text, i) => {
    const from = t.audioFrom + Math.round((acc / totalChars) * span);
    acc += text.length;
    const to = i === parts.length - 1 ? t.audioTo : t.audioFrom + Math.round((acc / totalChars) * span);
    return { text, from, to };
  });
}

// ---------------------------------------------------------------------------------------------
// Legenda por palavra (P10): tempos que o TTS devolve (ms desde o começo do áudio).

export interface WordTimingMs {
  text: string;
  startMs: number;
  endMs: number;
}

export interface TimedWord {
  text: string;
  /** Quadro em que a palavra começa a soar. */
  from: number;
  /** Até a próxima palavra começar (a última vai até o fim da frase). */
  to: number;
}

export interface WordPhrase extends Phrase {
  words: TimedWord[];
}

/** Palavras com tempo → frases (quebra no ponto ou antes de passar de MAX_PHRASE_CHARS). */
export function phrasesFromWords(words: readonly WordTimingMs[], t: Pick<Timeline, 'audioFrom' | 'audioTo'>): WordPhrase[] {
  const frameOf = (ms: number) => Math.min(t.audioTo, t.audioFrom + Math.round((ms * FPS) / 1000));
  const groups: WordTimingMs[][] = [];
  let cur: WordTimingMs[] = [];
  const len = (g: WordTimingMs[]) => g.reduce((n, w) => n + w.text.length, 0) + Math.max(0, g.length - 1);
  for (const w of words) {
    if (cur.length && len([...cur, w]) > MAX_PHRASE_CHARS) {
      groups.push(cur);
      cur = [];
    }
    cur.push(w);
    // Fim de frase; "Fuçô?" sozinho (curto) junta com a próxima, como no phrasesOf.
    if (/[.!?…]$/.test(w.text) && len(cur) >= MIN_PHRASE_CHARS) {
      groups.push(cur);
      cur = [];
    }
  }
  if (cur.length) groups.push(cur);

  const starts = groups.map((g) => frameOf(g[0]!.startMs));
  return groups.map((g, i) => {
    const from = starts[i]!;
    const to = i === groups.length - 1 ? t.audioTo : Math.max(from + 1, starts[i + 1]!);
    const ws = g.map((w, j) => ({ text: w.text, from: frameOf(w.startMs), to: j === g.length - 1 ? to : frameOf(g[j + 1]!.startMs) }));
    return { text: g.map((w) => w.text).join(' '), from, to, words: ws };
  });
}
