// Pool de aberturas do roteiro falado (config/aberturas.json): sorteio sem repetir no mesmo dia, sem LLM.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

const schema = z.object({
  _regras: z.string().optional(),
  aberturas: z.array(z.string().includes('{produto}')).min(1),
  por_categoria: z.record(z.string(), z.array(z.string().includes('{produto}'))).default({}),
});
export type Aberturas = z.infer<typeof schema>;

export const DEFAULT_ABERTURAS_PATH = fileURLToPath(new URL('../../../../config/aberturas.json', import.meta.url));
export const loadAberturas = (path: string = DEFAULT_ABERTURAS_PATH): Aberturas => schema.parse(JSON.parse(readFileSync(path, 'utf8')));

/**
 * Sorteia uma abertura do pool da categoria + geral. Evita as de `usadasHoje` e as de `evitar` (as do próprio
 * produto, no "Pedir outro"); se acabaram, repete a menos usada hoje (nunca as de `evitar`, se houver outra).
 */
export function sortearAbertura(a: Aberturas, o: { aba: string; usadasHoje: string[]; evitar: string[]; random: () => number }): string {
  const pool = [...new Set([...(a.por_categoria[o.aba] ?? []), ...a.aberturas])];
  const pick = (l: string[]) => l[Math.min(l.length - 1, Math.floor(o.random() * l.length))]!;
  const livres = pool.filter((t) => !o.usadasHoje.includes(t) && !o.evitar.includes(t));
  if (livres.length > 0) return pick(livres);
  const semEvitar = pool.filter((t) => !o.evitar.includes(t));
  const base = semEvitar.length > 0 ? semEvitar : pool;
  const uso = (t: string) => o.usadasHoje.filter((u) => u === t).length;
  const min = Math.min(...base.map(uso));
  return pick(base.filter((t) => uso(t) === min));
}

const POSSESSIVO = /\b(?:(?:para|pra|pro|de|do|da|no|na|em)\s+(?:o|a|os|as)\s+|(?:para|pra|pro|de|do|da|no|na|em)\s+)?(?:seu|sua|seus|suas|teu|tua)\b/giu;
const STOP_FINAL = /^(de|da|do|das|dos|para|com|e|em|a|o|no|na|por|pra|pro|ou)$/iu;

const baixa1 = (n: string) => (/^\p{Lu}?[\p{Ll}]+$/u.test(n.split(' ')[0] ?? '') ? n.charAt(0).toLocaleLowerCase('pt-BR') + n.slice(1) : n);

/**
 * Nome curto para a abertura. Corta na primeira vírgula, hífen (com espaço ao redor), barra vertical, parêntese,
 * colchete, dois-pontos ou ponto e vírgula; tira "para o seu", "da sua" e variações; no máximo 5 palavras (sem
 * terminar em "de", "com"...). Marca e modelo ficam, porque vêm no começo do título.
 */
export function nomeCurto(title: string): string {
  const base = title
    .split(/\s[-–—]\s|\s[-–—]$|(?<!\d),|,(?!\d)|[|(\[:;]/u)[0]!
    .replace(POSSESSIVO, ' ')
    .trim();
  const cortado = base.split(/\s+/).filter(Boolean).slice(0, 5);
  while (cortado.length > 2 && STOP_FINAL.test(cortado[cortado.length - 1]!)) cortado.pop();
  return baixa1(cortado.join(' '));
}

const semAcento = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase('pt-BR');
const palavrasDe = (s: string) => s.split(/[^\p{L}\p{N}]+/u).filter(Boolean);

/**
 * `nomeCurto`, e se sobrar menos de 2 palavras pede um nome ao LLM (Groq, via gateway). A resposta só vale com
 * 2 a 5 palavras e todas vindas do título original; senão, as 5 primeiras palavras do título.
 */
export async function nomeCurtoFinal(title: string, pedir?: (prompt: string) => Promise<string | null>): Promise<string> {
  const regra = nomeCurto(title);
  if (palavrasDe(regra).length >= 2) return regra;
  const doTitulo = new Set(palavrasDe(title).map(semAcento));
  if (pedir) {
    const r = await pedir(
      `Dê um nome curto (2 a 5 palavras) para este produto, usando SÓ palavras do título, sem marca inventada. Responda só com o nome.\nTítulo: ${title.slice(0, 120)}`,
    ).catch(() => null);
    const nome = (r ?? '').split('\n')[0]!.replace(/^["'“”\s]+|["'“”.\s]+$/gu, '').trim();
    const ps = palavrasDe(nome);
    if (ps.length >= 2 && ps.length <= 5 && ps.every((p) => doTitulo.has(semAcento(p)))) return baixa1(nome);
  }
  return baixa1(palavrasDe(title).slice(0, 5).join(' '));
}

const brl = (cents: number) => `R$ ${String(Math.floor(cents / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, '.')},${String(cents % 100).padStart(2, '0')}`;

/** Roteiro determinístico: abertura + preço do último recheck + aviso + fecho fixo da marca. */
export function montarRoteiro(o: { abertura: string; produto: string; priceCents: number }): string {
  const abertura = o.abertura.replaceAll('{produto}', o.produto);
  return `${abertura} Tá por ${brl(o.priceCents)}. Preço conferido agora, pode mudar. Fuçô? Link na bio.`;
}

export function legendas(o: { produto: string; priceCents: number; affiliateUrl: string }): { instagram: string; whatsapp: string } {
  const nome = o.produto.charAt(0).toLocaleUpperCase('pt-BR') + o.produto.slice(1);
  return {
    instagram: `${nome}. Tá por ${brl(o.priceCents)}, conferido hoje. Fuçô? Link na bio. #publi Feito com IA`,
    whatsapp: `${nome}. Tá por ${brl(o.priceCents)}. ${o.affiliateUrl} #publi`,
  };
}
