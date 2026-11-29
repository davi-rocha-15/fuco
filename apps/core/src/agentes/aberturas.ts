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

/** Nome curto para a abertura: corta no primeiro separador de especificação e limita a 5 palavras. */
export function nomeCurto(title: string): string {
  const base = title.split(/\s[-–|/]\s|,|\(|\[/u)[0]!.trim();
  const palavras = base.split(/\s+/).filter(Boolean);
  const cortado = palavras.slice(0, 5);
  while (cortado.length > 2 && /^(de|da|do|para|com|e|em|a|o)$/iu.test(cortado[cortado.length - 1]!)) cortado.pop();
  const nome = cortado.join(' ');
  return nome.charAt(0).toLocaleLowerCase('pt-BR') + nome.slice(1);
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
