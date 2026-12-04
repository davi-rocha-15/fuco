// Regras determinísticas de busca e seleção (P12). Nenhuma chamada de LLM aqui.
import type { AgentesConfig } from './config.js';

export interface Candidato {
  itemId: string;
  shopId: string;
  title: string;
  /** Slug da aba (config/categorias.json) de onde a oferta veio. */
  aba: string;
  sales: number | null;
  imageUrls: string[];
}

export type MotivoPulo =
  | 'personalizado'
  | 'categoria_proibida'
  | 'sem_registro'
  | `proibida:${string}`
  | 'host_nao_permitido'
  | 'vendedor_no_limite';

/** Minúscula, sem acento: "Personalizável" casa com "personalizavel". */
export const norm = (s: string): string =>
  s
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLocaleLowerCase('pt-BR');

const hasPhrase = (text: string, phrases: string[]): boolean => {
  const t = ` ${norm(text).replace(/[^\p{L}\p{N}]+/gu, ' ')} `;
  return phrases.some((p) => t.includes(` ${norm(p).replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `) || (!p.includes(' ') && t.includes(` ${norm(p)}`) && norm(p).length >= 8));
};

/** Nome/arte sob encomenda, "personalizado", MDF com nome etc. (config.personalizado). */
export const isPersonalizado = (title: string, cfg: AgentesConfig): boolean => hasPhrase(title, cfg.personalizado);

/**
 * Categorias proibidas (docs/marca/MARCA.md, config/agentes.json): aba inteira, palavras/padrões do título por
 * categoria (`proibida:<id>`) e itens que exigem Anvisa/Inmetro sem o registro no título (`sem_registro`).
 * Só o título é conferido: a busca não traz a página do anúncio.
 */
export function proibidoPelaMarca(c: { aba: string; title: string }, cfg: AgentesConfig): MotivoPulo | null {
  if (cfg.abasProibidas.includes(c.aba)) return 'categoria_proibida';
  const t = norm(c.title).replace(/[^\p{L}\p{N}:+]+/gu, ' ');
  for (const p of cfg.proibidas) {
    if (hasPhrase(c.title, p.palavras) || p.padroes.some((r) => new RegExp(r, 'u').test(t))) return `proibida:${p.id}`;
  }
  if (hasPhrase(c.title, cfg.registro.exigem) && !cfg.registro.marcadores.some((m) => t.includes(norm(m)))) return 'sem_registro';
  return null;
}

/**
 * P29 (ML): o anúncio traz o caminho de categorias (ex.: "Saúde > Suplementos"). Só as palavras das proibidas valem
 * aqui (não o "sem registro": "Brinquedos" no caminho não é motivo para exigir o registro no título).
 */
export function proibidoPeloCaminho(caminho: string[], cfg: AgentesConfig): MotivoPulo | null {
  for (const nivel of caminho) for (const p of cfg.proibidas) if (hasPhrase(nivel, p.palavras)) return `proibida:${p.id}`;
  return null;
}

export function imagemPermitida(urls: string[], hosts: string[]): boolean {
  if (urls.length === 0) return false;
  return urls.every((u) => {
    try {
      const url = new URL(u);
      return url.protocol === 'https:' && hosts.includes(url.hostname);
    } catch {
      return false;
    }
  });
}

export interface SelecaoInput {
  limit: number;
  hosts: string[];
  /** Quantos produtos cada vendedor já teve hoje (já escolhidos antes desta rodada). */
  doVendedorHoje: Map<string, number>;
  cfg: AgentesConfig;
}

/**
 * Filtra e escolhe. Ordem do filtro: personalizado → MARCA → host da imagem → vendedor. Entre os que passam,
 * variedade: uma de cada aba antes de repetir (cada aba ordenada por vendas); o limite do vendedor vale
 * durante a escolha, então o 3º do mesmo vendedor sai mesmo que a aba dele ainda tenha vez.
 */
export function selecionar(lista: Candidato[], o: SelecaoInput): { escolhidos: Candidato[]; pulados: { itemId: string; motivo: MotivoPulo }[] } {
  const pulados: { itemId: string; motivo: MotivoPulo }[] = [];
  const ok: Candidato[] = [];
  for (const c of lista) {
    const motivo: MotivoPulo | null = isPersonalizado(c.title, o.cfg)
      ? 'personalizado'
      : proibidoPelaMarca(c, o.cfg) ?? (imagemPermitida(c.imageUrls, o.hosts) ? null : 'host_nao_permitido');
    if (motivo) pulados.push({ itemId: c.itemId, motivo });
    else ok.push(c);
  }

  const porAba = new Map<string, Candidato[]>();
  for (const c of ok) porAba.set(c.aba, [...(porAba.get(c.aba) ?? []), c]);
  for (const l of porAba.values()) l.sort((a, b) => (b.sales ?? 0) - (a.sales ?? 0));
  const abas = [...porAba.keys()].sort((a, b) => (porAba.get(b)![0]!.sales ?? 0) - (porAba.get(a)![0]!.sales ?? 0));

  const usados = new Map(o.doVendedorHoje);
  const escolhidos: Candidato[] = [];
  const restantes = new Map(abas.map((a) => [a, [...porAba.get(a)!]]));
  while (escolhidos.length < o.limit && [...restantes.values()].some((l) => l.length > 0)) {
    for (const a of abas) {
      if (escolhidos.length >= o.limit) break;
      const fila = restantes.get(a)!;
      while (fila.length > 0) {
        const c = fila.shift()!;
        if ((usados.get(c.shopId) ?? 0) >= o.cfg.maxPorVendedorPorDia) {
          pulados.push({ itemId: c.itemId, motivo: 'vendedor_no_limite' });
          continue;
        }
        usados.set(c.shopId, (usados.get(c.shopId) ?? 0) + 1);
        escolhidos.push(c);
        break;
      }
    }
  }
  return { escolhidos, pulados };
}
