// Roteiro falado (Task P10): regras de ritmo aplicadas ANTES da normalização do TTS (normalize.ts).
//
// - Unidade depois de número por extenso: "100ml" → "100 mililitros" (o espeak lê "ML" como "mil e cinquenta").
// - Vírgula onde respira: antes de "mas", "então"... quando falta.
// - Frase curta: frase longa demais quebra numa ", então" (lista em config); senão, só avisa.
// - Preço no fim da frase: "Tá por R$ 9,90 na Shopee." → "Na Shopee, tá por R$ 9,90."
// - Sigla solta desconhecida: só avisa (não inventa pronúncia).
//
// Regras em config/roteiro-falado.json. Regra de ouro (igual à normalize.ts): só troca o que reconhece.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

const schema = z.object({
  fonte: z.string().optional(),
  maxPalavrasPorFrase: z.number().int().min(5),
  /** Frase longa quebra em ", <palavra>" (vira ". <Palavra>"). */
  quebrarAntes: z.array(z.string().min(1)),
  /** Põe vírgula antes destas palavras quando falta (nunca no começo da frase). */
  virgulaAntes: z.array(z.string().min(1)),
  precoNoFim: z.object({ maxPalavrasDepois: z.number().int().min(1) }),
  /** Unidade (sem caixa) → [singular, plural]. Só depois de número. */
  unidades: z.record(z.string().min(1), z.tuple([z.string().min(1), z.string().min(1)])),
  /** Siglas que o TTS já fala bem (ou que a normalize.ts troca): sem aviso. */
  siglasConhecidas: z.array(z.string().regex(/^[A-Z0-9]+$/)),
});
export type RoteiroRules = Omit<z.infer<typeof schema>, 'fonte'>;

export const DEFAULT_ROTEIRO_PATH = fileURLToPath(new URL('../../../../config/roteiro-falado.json', import.meta.url));

export function loadRoteiroRules(path: string = DEFAULT_ROTEIRO_PATH): RoteiroRules {
  return schema.parse(JSON.parse(readFileSync(path, 'utf8')));
}

export type RoteiroWarning =
  | { code: 'frase_longa'; sentence: string; words: number }
  | { code: 'preco_no_meio'; sentence: string }
  | { code: 'sigla_solta'; sigla: string };

export interface SpokenScript {
  text: string;
  warnings: RoteiroWarning[];
}

const L = '\\p{L}\\p{N}';
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const words = (s: string) => s.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
const upperFirst = (s: string) => s.charAt(0).toLocaleUpperCase('pt-BR') + s.slice(1);
/** Minúscula no começo, menos em sigla ou nome ("USB", "iPhone" ficam). */
const lowerFirst = (s: string) => (/^\p{Lu}\p{Ll}/u.test(s) ? s.charAt(0).toLocaleLowerCase('pt-BR') + s.slice(1) : s);

const PRICE = '(R\\$\\s?(?:\\d{1,3}(?:\\.\\d{3})+|\\d+)(?:,\\d{2})?)';

function units(s: string, r: RoteiroRules): string {
  // Mais longas primeiro: "mah" antes de "m", "mm" antes de "m".
  const keys = Object.keys(r.unidades).sort((a, b) => b.length - a.length);
  const alt = keys.map(escapeRe).join('|');
  const re = new RegExp(`(?<![${L}.,])(\\d{1,3}(?:\\.\\d{3})+|\\d+)(,\\d+)?\\s?(${alt})(?![${L}])`, 'giu');
  return s.replace(re, (_all, int: string, dec: string | undefined, unit: string) => {
    const [one, many] = r.unidades[unit.toLowerCase()]!;
    return `${int}${dec ?? ''} ${int === '1' && !dec ? one : many}`;
  });
}

function breathCommas(s: string, r: RoteiroRules): string {
  for (const w of r.virgulaAntes) {
    // Só depois de palavra (não no começo da frase, não depois de outra pontuação).
    s = s.replace(new RegExp(`(?<=[${L}])\\s+(${escapeRe(w)})(?![${L}])`, 'giu'), ', $1');
  }
  return s;
}

function splitLong(sentence: string, r: RoteiroRules): string[] {
  if (words(sentence) <= r.maxPalavrasPorFrase) return [sentence];
  const alt = r.quebrarAntes.map(escapeRe).join('|');
  const re = new RegExp(`,\\s+(${alt})(?![${L}])`, 'giu');
  // Corte mais perto do meio.
  const mid = sentence.length / 2;
  let best: RegExpMatchArray | null = null;
  for (const m of sentence.matchAll(re)) if (!best || Math.abs(m.index - mid) < Math.abs(best.index! - mid)) best = m;
  if (!best) return [sentence];
  const head = `${sentence.slice(0, best.index)}.`;
  const tail = upperFirst(sentence.slice(best.index! + best[0].length - best[1]!.length));
  return [...splitLong(head, r), ...splitLong(tail, r)];
}

function priceAtEnd(sentence: string, r: RoteiroRules, warn: (w: RoteiroWarning) => void): string {
  const m = new RegExp(`^(.*?${PRICE})\\s+([^.!?]+?)([.!?…]*)$`, 'u').exec(sentence);
  if (!m) return sentence;
  const [, before, , after, end] = m as unknown as [string, string, string, string, string];
  if (!/[\p{L}]/u.test(after)) return sentence;
  if (words(after) > r.precoNoFim.maxPalavrasDepois || /,/.test(after)) {
    warn({ code: 'preco_no_meio', sentence });
    return sentence;
  }
  return `${upperFirst(after)}, ${lowerFirst(before)}${end || '.'}`;
}

/** Roteiro do agente → texto pronto para a normalização do TTS, com avisos do que não deu para arrumar. */
export function prepareSpokenScript(script: string, r: RoteiroRules): SpokenScript {
  const warnings: RoteiroWarning[] = [];
  const warn = (w: RoteiroWarning) => warnings.push(w);
  const text = script.normalize('NFC').replace(/\s+/g, ' ').trim();
  if (!text) return { text: '', warnings };

  const sentences = units(text, r)
    .split(/(?<=[.!?…])\s+/)
    .map((x) => breathCommas(x, r))
    .flatMap((x) => splitLong(x, r))
    .map((x) => priceAtEnd(x, r, warn));

  for (const x of sentences) {
    const n = words(x);
    if (n > r.maxPalavrasPorFrase) warn({ code: 'frase_longa', sentence: x, words: n });
  }
  const out = sentences.join(' ');
  const known = new Set(r.siglasConhecidas);
  const seen = new Set<string>();
  for (const [sigla] of out.matchAll(new RegExp(`(?<![${L}])\\p{Lu}{2,}(?![${L}])`, 'gu'))) {
    if (!known.has(sigla) && !seen.has(sigla)) {
      seen.add(sigla);
      warn({ code: 'sigla_solta', sigla });
    }
  }
  return { text: out, warnings };
}
