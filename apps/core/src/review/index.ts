// Revisor (Task P10): junta o pacote de um produto no banco e passa pelas regras (rules.ts).
//
// Pacote = listings (preço e hora do último recheck) + a legenda mais recente de cada rede + o vídeo
// V2 pronto mais recente de cada plataforma. Esteira só vê as próprias listings (isolamento P04).
import type { Platform } from '@fuco/shared';
import { and, desc, eq } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { captions, listings, NETWORKS, products, renderJobs } from '../db/schema.js';
import { RuleError } from '../errors.js';
import { reviewPackageInput, type ReviewInput, type ReviewResult, type ReviewRules } from './rules.js';

export { PROBLEM_CODES, type Problem, type ProblemCode, type ReviewResult } from './rules.js';

type Network = (typeof NETWORKS)[number];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export interface ReviewDeps {
  db: Db;
  rules: ReviewRules;
  now: () => Date;
}

/** 'all' = admin; senão, as plataformas que a chave enxerga. */
export type Scope = 'all' | Platform[];

async function requireProduct(db: Db, productId: string): Promise<void> {
  if (!UUID.test(productId)) throw new RuleError(404, 'product_not_found');
  const [p] = await db.select({ id: products.id }).from(products).where(eq(products.id, productId));
  if (!p) throw new RuleError(404, 'product_not_found');
}

async function loadInput(db: Db, productId: string, scope: Scope): Promise<ReviewInput> {
  const ls = (await db.select().from(listings).where(eq(listings.productId, productId))).filter((l) => scope === 'all' || scope.includes(l.platform));

  // Legenda mais recente de cada rede.
  const cs = await db.select().from(captions).where(eq(captions.productId, productId)).orderBy(desc(captions.createdAt), desc(captions.id));
  const latest = new Map<Network, string>();
  for (const c of cs) if (!latest.has(c.network)) latest.set(c.network, c.text);

  // Vídeo V2 pronto mais recente de cada plataforma (null = um vídeo para todas).
  const js = await db
    .select({ platform: renderJobs.platform, props: renderJobs.props })
    .from(renderJobs)
    .where(and(eq(renderJobs.productId, productId), eq(renderJobs.kind, 'v2'), eq(renderJobs.status, 'done')))
    .orderBy(desc(renderJobs.finishedAt), desc(renderJobs.createdAt));
  const videos = new Map<string, ReviewInput['videos'][number]>();
  for (const j of js) {
    const key = j.platform ?? 'all';
    if (videos.has(key) || (scope !== 'all' && j.platform !== null && !scope.includes(j.platform))) continue;
    const p = j.props as ReviewInput['videos'][number]['props'];
    videos.set(key, {
      platform: j.platform,
      props: { hook: p.hook, title: p.title, benefits: p.benefits ?? [], script: p.script, priceCents: p.priceCents, originalPriceCents: p.originalPriceCents },
    });
  }

  return {
    listings: ls.map((l) => ({
      platform: l.platform,
      affiliateUrl: l.affiliateUrl,
      priceCents: l.priceCents,
      originalPriceCents: l.originalPriceCents,
      priceCheckedAt: l.priceCheckedAt,
    })),
    captions: [...latest].map(([network, text]) => ({ network, text })),
    videos: [...videos.values()],
  };
}

/** Confere o pacote do produto: ok só sem nenhum problema. */
export async function reviewPackage(deps: ReviewDeps, productId: string, scope: Scope = 'all'): Promise<ReviewResult> {
  await requireProduct(deps.db, productId);
  return reviewPackageInput(await loadInput(deps.db, productId, scope), deps.rules, deps.now());
}

export interface CaptionInput {
  productId: string;
  network: Network;
  text: string;
}

/**
 * Guarda a legenda escrita pelo agente (o Core marca has_publi e ai_label pelo texto) e devolve os
 * problemas DESTA legenda, conferida contra o resto do pacote.
 */
export async function saveCaption(deps: ReviewDeps, input: CaptionInput, scope: Scope = 'all'): Promise<{ id: string } & ReviewResult> {
  await requireProduct(deps.db, input.productId);
  const text = input.text.normalize('NFC').trim();
  if (!text) throw new RuleError(422, 'empty_caption');
  const hashtags = [...new Set([...text.matchAll(/(?<![\p{L}\p{N}])#([\p{L}\p{N}_]+)/gu)].map((m) => m[1]!.toLocaleLowerCase('pt-BR')))];
  const [row] = await deps.db
    .insert(captions)
    .values({
      productId: input.productId,
      network: input.network,
      text,
      hashtags,
      hasPubli: hashtags.includes('publi'),
      aiLabel: text.toLocaleLowerCase('pt-BR').includes(deps.rules.rotuloIa.toLocaleLowerCase('pt-BR')),
    })
    .returning({ id: captions.id });
  const all = await loadInput(deps.db, input.productId, scope);
  const r = reviewPackageInput({ ...all, captions: [{ network: input.network, text }] }, deps.rules, deps.now());
  // Só o que é da legenda; preço velho e afins aparecem no POST /v1/review.
  const problems = r.problems.filter((p) => p.where === 'caption');
  return { id: row!.id, ok: problems.length === 0, problems };
}
