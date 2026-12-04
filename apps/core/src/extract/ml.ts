// P29: extrator do Mercado Livre. Lê o anúncio pela fonte do ML (página pública hoje), baixa de 1 a 3 fotos do CDN
// liberado e grava preço (o "de" só se a página mostrar), título, nota e aba. Mesmo papel do extractListing da Shopee.
import { normalizeTitle } from '@fuco/shared';
import { and, eq, inArray, sql } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { listings, products } from '../db/schema.js';
import { RuleError } from '../errors.js';
import { abaDoMl, type MlConfig, type MlItem, type MlSource } from '../integrations/ml/pagina.js';
import { updatePrice } from '../services/listings.js';
import { MAX_IMAGES } from './shopee.js';
import { MediaRefusal, saveProductImage, type MediaDeps } from './media.js';

export interface ExtractMlDeps {
  db: Db;
  source: MlSource;
  media: MediaDeps;
  mlCfg: Pick<MlConfig, 'categorias'>;
  log?: (e: Record<string, unknown>) => void;
}

/** O anúncio sumiu (404) ou não vende mais (esgotado/pausado): mesma regra da oferta encerrada da Shopee. */
export async function itemVigente(source: MlSource, url: string): Promise<MlItem> {
  const item = await source.getItem(url);
  if (!item) throw new RuleError(404, 'offer_not_found', 'o anúncio do Mercado Livre não existe mais');
  if (!item.disponivel) throw new RuleError(404, 'offer_not_found', 'o anúncio do Mercado Livre está sem estoque ou pausado');
  return item;
}

export async function extractMl(deps: ExtractMlDeps, listingId: string) {
  const { db } = deps;
  const [l] = await db.select().from(listings).where(eq(listings.id, listingId));
  if (!l) throw new RuleError(404, 'listing_not_found');
  if (l.platform !== 'ml' || !l.sourceUrl) throw new RuleError(422, 'listing_without_item');
  const item = await itemVigente(deps.source, l.sourceUrl);

  const mediaIds: string[] = [];
  for (const url of item.imageUrls.slice(0, MAX_IMAGES)) {
    try {
      const saved = await saveProductImage(db, deps.media, { productId: l.productId, url, origin: 'ml_pagina' });
      if (!mediaIds.includes(saved.mediaId)) mediaIds.push(saved.mediaId);
    } catch (err) {
      deps.log?.({ type: 'extract.media_failed', listingId, url, reason: err instanceof MediaRefusal ? err.reason : 'error' });
    }
  }
  const row = await updatePrice(db, listingId, (p) => p === 'ml', { priceCents: item.priceCents, originalPriceCents: item.originalPriceCents, semHistorico: true });
  const title = item.title.trim();
  await db.transaction(async (tx) => {
    await tx
      .update(listings)
      .set({
        title,
        normalizedTitle: normalizeTitle(title),
        rating: item.rating,
        description: item.description,
        fucoCategory: abaDoMl(item.categorias, deps.mlCfg),
        extractedAt: sql`now()`,
        updatedAt: sql`now()`,
      })
      .where(eq(listings.id, listingId));
    await tx.update(products).set({ lastWorkedAt: sql`now()` }).where(eq(products.id, l.productId));
    if (mediaIds.length > 0) {
      await tx.update(products).set({ status: 'extracted' }).where(and(eq(products.id, l.productId), inArray(products.status, ['researched', 'linked'])));
    }
  });
  if (mediaIds.length === 0) throw new RuleError(422, 'image_missing', 'nenhuma foto do anúncio pôde ser baixada');
  return { item, priceCents: row.priceCents!, mediaIds };
}

/** Recheck do ML pela mesma fonte: sumiu/esgotou = offer_not_found; preço novo vai para o listing e o histórico. */
export async function recheckMl(db: Db, source: MlSource, listingId: string, sourceUrl: string): Promise<void> {
  const item = await itemVigente(source, sourceUrl);
  await updatePrice(db, listingId, (p) => p === 'ml', { priceCents: item.priceCents, originalPriceCents: item.originalPriceCents, semHistorico: true });
}
