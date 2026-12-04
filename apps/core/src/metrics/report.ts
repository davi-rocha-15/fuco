// P20: a "tabela de métricas por publicação e por dia" (GET /v1/metricas, fuco metricas) e a linha do resumo das 20h.
import { and, desc, eq, gte, inArray, sql } from 'drizzle-orm';
import { brl } from '../channels/texto.js';
import type { Db } from '../db/client.js';
import { accountMetrics, clicks, conversions, listings, metrics, products, publications, revenueEntries, scheduleItems } from '../db/schema.js';
import { bahiaDay, bahiaMonth } from '../time.js';
import { inicioDiaBahia } from './collector.js';

export type Periodo = 'hoje' | 'semana';

const KIND: Record<string, string> = { instagram_reels: 'reel', instagram_stories: 'story' };

/** Primeiro dia do período (America/Bahia): hoje, ou hoje e os 6 dias antes. */
export function desdeDe(periodo: Periodo, now: Date): string {
  const hoje = bahiaDay(now);
  return periodo === 'hoje' ? hoje : bahiaDay(new Date(inicioDiaBahia(hoje).getTime() - 6 * 86_400_000));
}

export interface LinhaPublicacao {
  publicationId: string;
  canal: string | null;
  network: string;
  kind: string | null;
  productId: string | null;
  produto: string | null;
  vitrine: number | null;
  publishedAt: Date;
  /** Valores da coleta mais nova com status ok (null = nenhuma ainda ou rede sem insights). */
  ultimos: Record<string, number | null> | null;
  coletadoEm: Date | null;
  coletas: number;
  perdidas: number;
  conversoes: number;
  /** Comissão líquida das conversões não canceladas atribuídas à publicação (subId). */
  comissaoCents: number;
}

export async function publicacoesDesde(db: Db, desde: string): Promise<LinhaPublicacao[]> {
  const pubs = await db
    .select({ id: publications.id, channel: publications.channel, network: publications.network, publishedAt: publications.publishedAt, productId: scheduleItems.productId, produto: products.title, vitrine: products.vitrineNumber })
    .from(publications)
    .innerJoin(scheduleItems, eq(scheduleItems.id, publications.scheduleItemId))
    .leftJoin(products, eq(products.id, scheduleItems.productId))
    .where(and(eq(publications.dryRun, false), gte(publications.publishedAt, inicioDiaBahia(desde))))
    .orderBy(desc(publications.publishedAt));
  if (pubs.length === 0) return [];
  const ids = pubs.map((p) => p.id);
  const ms = await db
    .select({ pid: metrics.publicationId, status: metrics.status, values: metrics.values, at: metrics.collectedAt })
    .from(metrics)
    .where(inArray(metrics.publicationId, ids))
    .orderBy(desc(metrics.collectedAt));
  const cs = await db
    .select({ pid: conversions.publicationId, n: sql<number>`count(*)::int`, cents: sql<string>`coalesce(sum(${conversions.netCents}) filter (where ${conversions.status} <> 'cancelled'), 0)::int8` })
    .from(conversions)
    .where(inArray(conversions.publicationId, ids))
    .groupBy(conversions.publicationId);
  return pubs.map((p) => {
    const mine = ms.filter((m) => m.pid === p.id);
    const ok = mine.find((m) => m.status === 'ok');
    const c = cs.find((x) => x.pid === p.id);
    return {
      publicationId: p.id, canal: p.channel, network: p.network, kind: p.channel ? (KIND[p.channel] ?? null) : null,
      productId: p.productId, produto: p.produto, vitrine: p.vitrine, publishedAt: p.publishedAt,
      ultimos: (ok?.values as Record<string, number | null> | undefined) ?? null, coletadoEm: ok?.at ?? null,
      coletas: mine.filter((m) => m.status === 'ok').length, perdidas: mine.filter((m) => m.status === 'perdida').length,
      conversoes: Number(c?.n ?? 0), comissaoCents: Number(c?.cents ?? 0),
    };
  });
}

/** P29: cliques no botão da loja na vitrine (/ir/), por loja, desde o início de `desde`. */
export async function cliquesDesde(db: Db, desde: Date): Promise<{ shopee: number; ml: number }> {
  const rows = await db
    .select({ platform: listings.platform, n: sql<number>`count(*)::int` })
    .from(clicks)
    .innerJoin(listings, eq(listings.id, clicks.listingId))
    .where(gte(clicks.clickedAt, desde))
    .groupBy(listings.platform);
  return { shopee: Number(rows.find((r) => r.platform === 'shopee')?.n ?? 0), ml: Number(rows.find((r) => r.platform === 'ml')?.n ?? 0) };
}

export async function resumoMetricas(db: Db, periodo: Periodo, now: Date) {
  const desde = desdeDe(periodo, now);
  const conta = await db
    .select({ day: accountMetrics.day, source: accountMetrics.source, values: accountMetrics.values })
    .from(accountMetrics)
    .where(gte(accountMetrics.day, desde))
    .orderBy(accountMetrics.day);
  const [c] = await db
    .select({
      pend: sql<string>`coalesce(sum(${conversions.netCents}) filter (where ${conversions.status} = 'pending'), 0)::int8`,
      conf: sql<string>`coalesce(sum(${conversions.netCents}) filter (where ${conversions.status} = 'confirmed'), 0)::int8`,
      canc: sql<number>`count(*) filter (where ${conversions.status} = 'cancelled')::int`,
      est: sql<string>`coalesce(sum(${conversions.reversedCents}), 0)::int8`,
    })
    .from(conversions)
    .where(gte(conversions.purchasedAt, inicioDiaBahia(desde)));
  return {
    periodo,
    desde,
    publicacoes: await publicacoesDesde(db, desde),
    conta,
    comissoes: { pendenteCents: Number(c?.pend ?? 0), confirmadaCents: Number(c?.conf ?? 0), canceladas: Number(c?.canc ?? 0), estornoCents: Number(c?.est ?? 0) },
    cliquesVitrine: await cliquesDesde(db, inicioDiaBahia(desde)),
  };
}

/** Linha do resumo das 20h: alcance do dia (Instagram, chamada na hora) e comissões pendentes e confirmadas no mês. */
export async function linhaMetricas(deps: { db: Db; now: () => Date; alcanceHoje?: (() => Promise<number | null>) | undefined }): Promise<string> {
  const now = deps.now();
  let alcance = 'alcance indisponível';
  try {
    const n = deps.alcanceHoje ? await deps.alcanceHoje() : null;
    if (n !== null) alcance = `alcance ${n.toLocaleString('pt-BR')} no Instagram`;
  } catch {
    // fica "indisponível"; a falha da coleta já avisa pelo coletor
  }
  const inicioMes = inicioDiaBahia(bahiaMonth(now));
  const [c] = await deps.db
    .select({
      pend: sql<string>`coalesce(sum(${conversions.netCents}) filter (where ${conversions.status} = 'pending'), 0)::int8`,
      conf: sql<string>`coalesce(sum(${conversions.netCents}) filter (where ${conversions.status} = 'confirmed' and coalesce(${conversions.completedAt}, ${conversions.purchasedAt}) >= ${inicioMes.toISOString()}::timestamptz), 0)::int8`,
    })
    .from(conversions);
  // P29: cliques da vitrine hoje e a comissão do ML lançada à mão no mês (fuco receita lancar --plataforma ml).
  const cl = await cliquesDesde(deps.db, inicioDiaBahia(bahiaDay(now)));
  const [ml] = await deps.db
    .select({ cents: sql<string>`coalesce(sum(case when ${revenueEntries.status} = 'reversed' then -${revenueEntries.amountCents} else ${revenueEntries.amountCents} end), 0)::int8` })
    .from(revenueEntries)
    .where(and(eq(revenueEntries.platform, 'ml'), eq(revenueEntries.month, bahiaMonth(now))));
  const mlCents = Number(ml?.cents ?? 0);
  return `📊 Hoje: ${alcance} · comissões: ${brl(Number(c?.pend ?? 0))} pendentes, ${brl(Number(c?.conf ?? 0))} confirmadas no mês${mlCents !== 0 ? ` · ML (manual): ${brl(mlCents)} no mês` : ''} · cliques na vitrine: ${cl.shopee + cl.ml}${cl.ml > 0 ? ` (ML ${cl.ml})` : ''}`;
}
