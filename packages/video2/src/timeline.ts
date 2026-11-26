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
    }, []);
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
