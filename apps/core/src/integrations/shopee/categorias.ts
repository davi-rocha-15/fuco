import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { RuleError } from '../../errors.js';

const shopee = z.strictObject({
  /** null = lista geral (geral: true) ou aba ainda sem id (status sem_id). */
  productCatId: z.number().int().positive().nullable(),
  geral: z.boolean().optional(),
  nomeShopee: z.string().optional(),
  nivel: z.number().int().min(1).max(3).optional(),
  status: z.enum(['verificado', 'nao_verificado', 'sem_id']),
  fonte: z.string().min(1),
});

const aba = z.strictObject({
  slug: z.string().regex(/^[a-z-]+$/),
  nome: z.string().min(1),
  shopee,
});

const file = z
  .strictObject({ fonte: z.string(), verificadoEm: z.string(), abas: z.array(aba).min(1) })
  .superRefine((f, ctx) => {
    const slugs = new Set<string>();
    f.abas.forEach((a, i) => {
      if (slugs.has(a.slug)) ctx.addIssue({ code: 'custom', path: ['abas', i, 'slug'], message: 'slug repetido' });
      slugs.add(a.slug);
      const s = a.shopee;
      const semId = s.productCatId === null;
      if (s.status === 'sem_id' ? !semId || s.geral : semId !== Boolean(s.geral)) {
        ctx.addIssue({ code: 'custom', path: ['abas', i, 'shopee'], message: 'productCatId, geral e status incoerentes' });
      }
    });
  });

export type Categorias = z.infer<typeof file>;
export type Aba = z.infer<typeof aba>;

/** config/categorias.json na raiz do repo (vale para src/ e dist/). */
export const DEFAULT_CATEGORIAS_PATH = fileURLToPath(new URL('../../../../../config/categorias.json', import.meta.url));

export function loadCategorias(path: string = DEFAULT_CATEGORIAS_PATH): Categorias {
  return file.parse(JSON.parse(readFileSync(path, 'utf8')));
}

export interface AbaResolvida {
  slug: string;
  nome: string;
  productCatId: number | undefined;
  status: Aba['shopee']['status'];
}

/** Aba da vitrine → filtro da busca. 404 se não existe; 422 se a aba ainda não tem productCatId. */
export function resolveAba(c: Categorias, slug: string): AbaResolvida {
  const a = c.abas.find((x) => x.slug === slug);
  if (!a) throw new RuleError(404, 'aba_not_found');
  if (a.shopee.status === 'sem_id') throw new RuleError(422, 'aba_unmapped', `a aba ${a.nome} ainda não tem productCatId`);
  return { slug: a.slug, nome: a.nome, productCatId: a.shopee.productCatId ?? undefined, status: a.shopee.status };
}
