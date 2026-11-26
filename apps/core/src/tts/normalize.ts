// Normalização de texto pt-BR antes do TTS (Task P08).
//
// Por quê: o espeak-ng (fonemas do Kokoro e do Piper) lê "R$ 79,90" como "real dólar setenta e nove
// vírgula noventa", "ML" como "mil e cinquenta" (número romano) e "12x" como "doze xis".
//
// Regra de ouro: NUNCA inventar. Só troca o que reconhece com certeza; o resto passa como está.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

const schema = z.object({
  fonte: z.string().optional(),
  /** Sigla (maiúsculas, palavra inteira) → como falar. Ex.: ML → Mercado Livre. */
  siglas: z.record(z.string().regex(/^[A-Z0-9]+$/), z.string().min(1)),
  /** Palavra (sem caixa, palavra inteira) → forma canônica. Ex.: fuçô → Fuçô. */
  palavras: z.record(z.string().min(1), z.string().min(1)),
  /** Substantivos femininos: o número antes deles vai no feminino ("duas peças"). */
  femininos: z.array(z.string().min(1)),
});
export type Pronuncia = Omit<z.infer<typeof schema>, 'fonte'>;

export const DEFAULT_PRONUNCIA_PATH = fileURLToPath(new URL('../../../../config/tts-pronuncia.json', import.meta.url));

export function loadPronuncia(path: string = DEFAULT_PRONUNCIA_PATH): Pronuncia {
  return schema.parse(JSON.parse(readFileSync(path, 'utf8')));
}

// ---------------------------------------------------------------------------------------------
// Número por extenso (0 a 999.999.999.999), pt-BR.

type Gender = 'm' | 'f';
const UNITS = ['zero', 'um', 'dois', 'três', 'quatro', 'cinco', 'seis', 'sete', 'oito', 'nove', 'dez', 'onze', 'doze', 'treze', 'catorze', 'quinze', 'dezesseis', 'dezessete', 'dezoito', 'dezenove'];
const TENS = ['', '', 'vinte', 'trinta', 'quarenta', 'cinquenta', 'sessenta', 'setenta', 'oitenta', 'noventa'];
const HUNDREDS = ['', 'cento', 'duzentos', 'trezentos', 'quatrocentos', 'quinhentos', 'seiscentos', 'setecentos', 'oitocentos', 'novecentos'];
const MAX = 999_999_999_999;

function unit(n: number, g: Gender): string {
  if (g === 'f' && n === 1) return 'uma';
  if (g === 'f' && n === 2) return 'duas';
  return UNITS[n]!;
}

/** 1..999 */
function below1000(n: number, g: Gender): string {
  if (n === 100) return 'cem';
  const h = Math.floor(n / 100);
  const rest = n % 100;
  const parts: string[] = [];
  if (h) parts.push(g === 'f' && h > 1 ? HUNDREDS[h]!.replace(/os$/, 'as') : HUNDREDS[h]!);
  if (rest) {
    if (rest < 20) parts.push(unit(rest, g));
    else {
      const t = Math.floor(rest / 10);
      const u = rest % 10;
      parts.push(u ? `${TENS[t]} e ${unit(u, g)}` : TENS[t]!);
    }
  }
  return parts.join(' e ');
}

/** Inteiro por extenso; `null` fora de 0..999.999.999.999 ou se não for inteiro. */
export function numberToWords(n: number, g: Gender = 'm'): string | null {
  if (!Number.isSafeInteger(n) || n < 0 || n > MAX) return null;
  if (n === 0) return 'zero';
  const groups: { value: number; text: string }[] = [];
  const b = Math.floor(n / 1e9);
  const m = Math.floor((n % 1e9) / 1e6);
  const k = Math.floor((n % 1e6) / 1e3);
  const u = n % 1e3;
  // bilhão e milhão são masculinos: o multiplicador fica no masculino ("dois milhões de peças").
  if (b) groups.push({ value: b, text: b === 1 ? 'um bilhão' : `${below1000(b, 'm')} bilhões` });
  if (m) groups.push({ value: m, text: m === 1 ? 'um milhão' : `${below1000(m, 'm')} milhões` });
  if (k) groups.push({ value: k, text: k === 1 ? 'mil' : `${below1000(k, g)} mil` });
  if (u) groups.push({ value: u, text: below1000(u, g) });
  // "e" antes do último grupo só se ele for < 100 ou centena redonda: "mil e quinhentos", "mil duzentos e noventa e nove".
  let out = groups[0]!.text;
  for (let i = 1; i < groups.length; i++) {
    const last = i === groups.length - 1;
    const { value, text } = groups[i]!;
    out += last && (value < 100 || value % 100 === 0) ? ` e ${text}` : ` ${text}`;
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Peças reconhecidas.

/** "1.299" ou "1299" (sem zero à esquerda) → número; senão null. */
function parseInt(raw: string): number | null {
  if (!/^(?:[1-9]\d{0,2}(?:\.\d{3})+|[1-9]\d*|0)$/.test(raw)) return null;
  const v = Number(raw.replace(/\./g, ''));
  return Number.isSafeInteger(v) && v <= MAX ? v : null;
}

/** Parte decimal dígito a dígito nos zeros à esquerda: "05" → "zero cinco", "75" → "setenta e cinco". */
function decimalWords(digits: string): string {
  const zeros = /^0*/.exec(digits)![0].length;
  const rest = digits.slice(zeros);
  const head = Array(zeros).fill('zero');
  if (rest) head.push(numberToWords(Number(rest))!);
  return head.join(' ');
}

function moneyWords(reais: number, centavos: number): string {
  const r = reais === 1 ? 'um real' : `${numberToWords(reais)}${reais >= 1e6 && reais % 1e6 === 0 ? ' de' : ''} reais`;
  if (!centavos) return r;
  const c = centavos === 1 ? 'um centavo' : `${numberToWords(centavos)} centavos`;
  return reais ? `${r} e ${c}` : c;
}

// Limites de "palavra" que valem para letras acentuadas e dígitos.
const L = '\\p{L}\\p{N}';
const NOT_AFTER_NUMBER = `(?![${L}])(?![.,/:\\-]\\d)`;
const INT = '\\d{1,3}(?:\\.\\d{3})+|\\d+';

const RE_PRICE = new RegExp(`R\\$\\s?(${INT})(?:,(\\d{2}))?${NOT_AFTER_NUMBER}`, 'gu');
const RE_PERCENT = new RegExp(`(?<![${L}.,])([-−–+]?)(${INT})(?:,(\\d+))?\\s?%`, 'gu');
const RE_TIMES = new RegExp(`(?<![${L}.,])(\\d{1,2})x(?![${L}])(?![.,/:\\-]?\\d)`, 'gu');
const RE_HASHTAG = new RegExp(`(?<![${L}])#(?=\\p{L})`, 'gu');
const RE_NUMBER = new RegExp(`(?<!R\\$\\s?)(?<![${L}.,/:\\-−–+])(${INT})(?:,(\\d+))?${NOT_AFTER_NUMBER}`, 'gu');
const RE_EMOJI = /[\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}\u{FE0F}\u{200D}\u{20E3}\u{1F3FB}-\u{1F3FF}]/gu;

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function numberPhrase(intRaw: string, decRaw: string | undefined, g: Gender): string | null {
  const v = parseInt(intRaw);
  if (v === null) return null;
  const words = numberToWords(v, decRaw ? 'm' : g)!;
  return decRaw ? `${words} vírgula ${decimalWords(decRaw)}` : words;
}

/**
 * Texto de roteiro → texto para falar. Troca preços, percentuais, "Nx", números, hashtags, siglas e
 * palavras do dicionário. O que não reconhece com certeza passa como está.
 */
export function normalizeForSpeech(text: string, p: Pronuncia): string {
  const fem = new Set(p.femininos.map((w) => w.toLocaleLowerCase('pt-BR')));
  const genderAt = (s: string, end: number): Gender => {
    const next = /^\s+([\p{L}]+)/u.exec(s.slice(end));
    return next && fem.has(next[1]!.toLocaleLowerCase('pt-BR')) ? 'f' : 'm';
  };

  let s = text.normalize('NFC').replace(RE_EMOJI, ' ');

  // 1. Preços: "R$ 1.299,90". Centavos só com 2 dígitos; senão passa como está.
  s = s.replace(RE_PRICE, (all, intRaw: string, cents: string | undefined) => {
    const reais = parseInt(intRaw);
    return reais === null ? all : moneyWords(reais, cents ? Number(cents) : 0);
  });

  // 2. Percentuais: "-38%" → "menos trinta e oito por cento".
  s = s.replace(RE_PERCENT, (all, sign: string, intRaw: string, dec: string | undefined) => {
    const words = numberPhrase(intRaw, dec, 'm');
    if (words === null) return all;
    const prefix = sign === '+' ? 'mais ' : sign ? 'menos ' : '';
    return `${prefix}${words} por cento`;
  });

  // 3. "12x" (parcelas, "2x mais") → "doze vezes". "vez" é feminino: "duas vezes", "uma vez".
  s = s.replace(RE_TIMES, (all, nRaw: string) => {
    const v = parseInt(nRaw);
    if (v === null || v === 0) return all;
    return v === 1 ? 'uma vez' : `${numberToWords(v, 'f')} vezes`;
  });

  // 4. Siglas (antes dos números, para ver o dígito) (caixa exata, palavra inteira). Depois de número, não: "500 ML" é medida.
  for (const [sigla, fala] of Object.entries(p.siglas)) {
    const re = new RegExp(`(?<![${L}])(?<!\\d\\s?)${escapeRe(sigla)}(?![${L}])`, 'gu');
    s = s.replace(re, fala);
  }

  // 5. Números soltos: "1.299", "79", "4,8". Grudado em letra, data, hora ou faixa: passa como está.
  s = s.replace(RE_NUMBER, (all, intRaw: string, dec: string | undefined, offset: number, whole: string) => {
    return numberPhrase(intRaw, dec, genderAt(whole, offset + all.length)) ?? all;
  });

  // 6. Hashtag: não ler o "#" ("#publi" → "publi").
  s = s.replace(RE_HASHTAG, '');

  // 7. Palavras do dicionário (qualquer caixa, palavra inteira): "FUÇÔ" → "Fuçô".
  for (const [palavra, forma] of Object.entries(p.palavras)) {
    const re = new RegExp(`(?<![${L}])${escapeRe(palavra)}(?![${L}])`, 'giu');
    s = s.replace(re, forma);
  }

  return s.replace(/\s+/g, ' ').replace(/\s+([.,!?;:)])/g, '$1').trim();
}
