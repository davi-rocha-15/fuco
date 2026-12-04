// Sincronização Core → vitrine (P16b). A cada rodada: pega os produtos postados/aprovados na janela (7 dias, máx. 50),
// reconfere o preço na Shopee (1 chamada por listing da Shopee) e grava o estado no D1 de uma vez.
// Recheck que falha: a oferta segue com a hora antiga e a vitrine esconde preço e botão depois de 60 min (regra da P16).
import type { LinkRules } from '@fuco/shared';
import { and, asc, desc, eq, inArray, isNull } from 'drizzle-orm';
import { sql } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { listings, media, ORIGENS_FOTO_ANUNCIO, products } from '../db/schema.js';
import type { Categorias } from '../integrations/shopee/categorias.js';
import type { ShopeeAdapter } from '../integrations/shopee/index.js';
import type { MlSource } from '../integrations/ml/pagina.js';
import { recheckMl } from '../extract/ml.js';
import { updatePrice } from '../services/listings.js';
import type { Stmt } from './d1.js';
import { buildStatements, slugFor, type SyncProduct } from './sql.js';

export interface WindowListing {
  id: string;
  platform: string;
  sourceUrl: string | null;
  affiliateUrl: string;
  priceCents: number | null;
  originalPriceCents: number | null;
  priceCheckedAt: Date | null;
  fucoCategory: string | null;
}
export interface WindowProduct {
  id: string;
  number: number;
  title: string;
  category: string | null;
  imageUrl: string | null;
  eventAt: Date;
  listings: WindowListing[];
}

/**
 * Produto entra se foi postado (publications) ou aprovado (approval_packages.approved) dentro da janela, e a decisão MAIS RECENTE
 * dele (maior versão entre aprovado/reprovado/pedir outro; pendente e expirado não contam) é "aprovado" ou "pedir outro".
 * "Pedir outro" só segura o produto porque há aprovação anterior na janela; "reprovado" na última tira o produto. O evento mais recente ordena.
 */
export async function collectWindow(db: Db, now: Date, o: { windowDays: number; max: number }): Promise<WindowProduct[]> {
  const since = new Date(now.getTime() - o.windowDays * 86_400_000).toISOString();
  const at = now.toISOString();
  const rows = (await db.execute(sql`
    select ev.product_id as id, max(ev.at) as at
    from (
      select ap.product_id, pub.published_at as at
        from publications pub
        join schedule_items si on si.id = pub.schedule_item_id
        join approval_packages ap on ap.id = si.package_id
      union all
      select product_id, decided_at as at from approval_packages where status = 'approved' and decided_at is not null
    ) ev
    join products p on p.id = ev.product_id and p.status <> 'archived'
    join lateral (
      select status from approval_packages
      where product_id = ev.product_id and status in ('approved', 'rejected', 'regenerate')
      order by version desc limit 1
    ) last on last.status in ('approved', 'regenerate')
    where ev.at >= ${since}::timestamptz and ev.at <= ${at}::timestamptz
    group by ev.product_id
    order by max(ev.at) desc, ev.product_id
    limit ${o.max}`)) as unknown as { id: string; at: string | Date }[];
  if (rows.length === 0) return [];
  const ids = rows.map((r) => r.id);
  const [prods, lists, photos] = await Promise.all([
    db.select().from(products).where(inArray(products.id, ids)),
    db.select().from(listings).where(inArray(listings.productId, ids)).orderBy(asc(listings.createdAt)),
    db
      .select({ productId: media.productId, sourceUrl: media.sourceUrl })
      .from(media)
      .where(and(inArray(media.productId, ids), eq(media.kind, 'photo'), inArray(media.origin, [...ORIGENS_FOTO_ANUNCIO]), isNull(media.deletedAt)))
      .orderBy(asc(media.createdAt)),
  ]);
  return rows.map((r) => {
    const p = prods.find((x) => x.id === r.id)!;
    const mine = lists.filter((l) => l.productId === r.id);
    return {
      id: p.id,
      number: p.vitrineNumber,
      title: p.title,
      category: mine.find((l) => l.fucoCategory)?.fucoCategory ?? null,
      imageUrl: photos.find((x) => x.productId === r.id && x.sourceUrl)?.sourceUrl ?? null,
      eventAt: new Date(r.at),
      listings: mine.map((l) => ({
        id: l.id, platform: l.platform, sourceUrl: l.sourceUrl, affiliateUrl: l.affiliateUrl, priceCents: l.priceCents,
        originalPriceCents: l.originalPriceCents, priceCheckedAt: l.priceCheckedAt, fucoCategory: l.fucoCategory,
      })),
    };
  });
}

const PRODUCT_URL = /^https:\/\/shopee\.com\.br\/product\/\d+\/([1-9]\d{0,18})$/;

export interface SyncOptions {
  db: Db;
  /** Sem adaptador (credenciais vazias): sincroniza com o preço que o Core já tem, sem chamar a Shopee. */
  shopee?: ShopeeAdapter | undefined;
  /** P29: fonte do Mercado Livre (página pública). Sem ela, o ML vai com o preço que o Core já tem. */
  ml?: MlSource | undefined;
  linkRules: LinkRules;
  categorias: Categorias;
  imageHosts: readonly string[];
  windowDays: number;
  max: number;
  /** Espera entre duas chamadas à Shopee (o limite da API não é documentado; nas medições da P05b foram 1 a 2 s entre chamadas). */
  pauseMs: number;
  now?: () => Date;
  sleep?: (ms: number) => Promise<void>;
}
export interface SyncResult {
  products: number;
  /** Consultas de preço feitas (Shopee e, desde a P29, Mercado Livre). */
  shopeeCalls: number;
  recheckFailed: number;
  /** P29: cliques importados da vitrine nesta rodada. */
  cliques?: number;
}

export async function runSync(o: SyncOptions, out: { push: (s: Stmt[]) => Promise<void> }): Promise<SyncResult> {
  const now = (o.now ?? (() => new Date()))();
  const sleep = o.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const win = await collectWindow(o.db, now, { windowDays: o.windowDays, max: o.max });
  let shopeeCalls = 0;
  let recheckFailed = 0;
  const items: SyncProduct[] = [];
  for (const w of win) {
    for (const l of w.listings) {
      if (l.platform === 'ml' && o.ml && l.sourceUrl) {
        // P29: mesma fonte da entrada; sumiu/esgotou = recheck falho (a vitrine esconde preço e botão depois de 60 min).
        if (shopeeCalls > 0 && o.pauseMs > 0) await sleep(o.pauseMs);
        shopeeCalls++;
        try {
          await recheckMl(o.db, o.ml, l.id, l.sourceUrl);
          const [row] = await o.db.select().from(listings).where(eq(listings.id, l.id));
          l.priceCents = row!.priceCents;
          l.originalPriceCents = row!.originalPriceCents;
          l.priceCheckedAt = row!.priceCheckedAt;
        } catch {
          recheckFailed++;
        }
        continue;
      }
      if (l.platform !== 'shopee' || !o.shopee) continue;
      const itemId = l.sourceUrl ? PRODUCT_URL.exec(l.sourceUrl)?.[1] : undefined;
      if (!itemId) { recheckFailed++; continue; }
      if (shopeeCalls > 0 && o.pauseMs > 0) await sleep(o.pauseMs);
      shopeeCalls++;
      try {
        const offer = await o.shopee.getOffer(itemId);
        if (!offer) { recheckFailed++; continue; }
        const row = await updatePrice(o.db, l.id, (p) => p === 'shopee', { priceCents: offer.priceCents, originalPriceCents: offer.originalPriceCents });
        l.priceCents = row.priceCents;
        l.originalPriceCents = row.originalPriceCents;
        l.priceCheckedAt = row.priceCheckedAt;
      } catch {
        recheckFailed++;
      }
    }
    items.push({
      number: w.number, title: w.title, slug: slugFor(w.title, w.number), category: w.category, imageUrl: w.imageUrl, eventAt: w.eventAt,
      offers: w.listings
        .filter((l) => (l.platform === 'shopee' || l.platform === 'ml') && l.priceCents !== null && l.priceCheckedAt !== null)
        .map((l) => ({ platform: l.platform as 'shopee' | 'ml', priceCents: l.priceCents!, originalPriceCents: l.originalPriceCents, checkedAt: l.priceCheckedAt!, affiliateUrl: l.affiliateUrl })),
    });
  }
  await out.push(buildStatements(items, { categorias: o.categorias, linkRules: o.linkRules, imageHosts: o.imageHosts }));
  return { products: items.length, shopeeCalls, recheckFailed };
}
