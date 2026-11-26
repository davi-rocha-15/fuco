import { normalizeTitle } from '@fuco/shared';
import { and, eq, inArray, sql } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { listings, products } from '../db/schema.js';
import { RuleError } from '../errors.js';
import type { Categorias } from '../integrations/shopee/categorias.js';
import type { Offer } from '../integrations/shopee/index.js';
import { updatePrice } from '../services/listings.js';
import { MediaRefusal, saveProductImage, type MediaDeps, type MediaRefusalReason } from './media.js';

/** Máximo de imagens por produto (spec: o v2 usa de 1 a 3 imagens da própria API). */
export const MAX_IMAGES = 3;

/**
 * De onde vêm os dados: só a API (o ShopeeAdapter da P06 serve). Aceita preço cheio numérico
 * para outras fontes; o productOfferV2 sempre dá null.
 */
export interface ExtractSource {
  getOffer(itemId: string): Promise<(Omit<Offer, 'originalPriceCents'> & { originalPriceCents: number | null }) | null>;
}

export type ExtractLogEvent =
  | { type: 'extract.media_failed'; listingId: string; url: string; reason: MediaRefusalReason | 'error' }
  | { type: 'extract.done'; listingId: string; images: number; failed: number };

export interface ExtractDeps {
  db: Db;
  source: ExtractSource;
  categorias: Categorias;
  media: MediaDeps;
  log?: (e: ExtractLogEvent) => void;
}

export interface ExtractResult {
  listingId: string;
  productId: string;
  itemId: string;
  title: string;
  normalizedTitle: string;
  /** O productOfferV2 não tem descrição: sempre null na Shopee (P05b). */
  description: string | null;
  priceCents: number;
  originalPriceCents: number | null;
  discountPercent: number | null;
  rating: number | null;
  sales: number | null;
  /** Aba da vitrine (config/categorias.json) ou null se nenhum id da API está mapeado. */
  fucoCategory: string | null;
  /** Quantas imagens a API devolveu (antes do corte em 3). */
  imagesFromApi: number;
  mediaIds: string[];
  mediaErrors: { url: string; reason: MediaRefusalReason | 'error' }[];
}

/** Só preenche o preço cheio quando ele é maior que o preço (promoção de verdade). */
export function pickOriginalPrice(priceCents: number, originalPriceCents: number | null): number | null {
  return originalPriceCents !== null && originalPriceCents > priceCents ? originalPriceCents : null;
}

/** Aba pelo id de categoria mais específico que estiver no mapa (a API dá nível 1, 2, 3 em ordem). */
export function fucoCategoryFor(c: Categorias, productCatIds: readonly number[]): string | null {
  for (const id of [...productCatIds].reverse()) {
    const aba = c.abas.find((a) => a.shopee.productCatId === id);
    if (aba) return aba.slug;
  }
  return null;
}

const PRODUCT_URL = /^https:\/\/shopee\.com\.br\/product\/(\d+)\/(\d+)$/;

/**
 * Extrator da Shopee (P07). Lê o listing, pega o itemId da URL do produto (só o texto: a página
 * NUNCA é buscada), consulta a API, baixa de 1 a 3 imagens do CDN liberado e grava os dados.
 * O que a API não tem fica null.
 */
export async function extractListing(deps: ExtractDeps, listingId: string): Promise<ExtractResult> {
  const { db } = deps;
  const log = deps.log ?? (() => {});
  const [l] = await db.select().from(listings).where(eq(listings.id, listingId));
  if (!l) throw new RuleError(404, 'listing_not_found');
  if (l.platform !== 'shopee') throw new RuleError(422, 'extract_unsupported_platform');
  const m = PRODUCT_URL.exec(l.sourceUrl ?? '');
  if (!m) throw new RuleError(422, 'listing_without_item', 'o listing não tem a URL do produto (shopee.com.br/product/<loja>/<item>)');
  const itemId = m[2]!;

  const offer = await deps.source.getOffer(itemId);
  if (!offer) throw new RuleError(404, 'offer_not_found');

  const mediaIds: string[] = [];
  const mediaErrors: ExtractResult['mediaErrors'] = [];
  for (const url of offer.imageUrls.slice(0, MAX_IMAGES)) {
    try {
      const saved = await saveProductImage(db, deps.media, { productId: l.productId, url, origin: 'shopee_api' });
      if (!mediaIds.includes(saved.mediaId)) mediaIds.push(saved.mediaId);
    } catch (err) {
      // Uma imagem com problema não derruba as outras: vai para mediaErrors e para o log.
      const reason = err instanceof MediaRefusal ? err.reason : 'error';
      mediaErrors.push({ url, reason });
      log({ type: 'extract.media_failed', listingId, url, reason });
    }
  }

  const originalPriceCents = pickOriginalPrice(offer.priceCents, offer.originalPriceCents);
  await updatePrice(db, listingId, (p) => p === 'shopee', { priceCents: offer.priceCents, originalPriceCents });

  const title = offer.title.trim();
  const normalizedTitle = normalizeTitle(title);
  const fucoCategory = fucoCategoryFor(deps.categorias, offer.productCatIds);
  await db.transaction(async (tx) => {
    await tx
      .update(listings)
      .set({
        title,
        normalizedTitle,
        description: null,
        rating: offer.rating,
        salesCount: offer.sales,
        fucoCategory,
        extractedAt: sql`now()`,
        updatedAt: sql`now()`,
      })
      .where(eq(listings.id, listingId));
    await tx.update(products).set({ lastWorkedAt: sql`now()` }).where(eq(products.id, l.productId));
    // Só avança o produto se ao menos 1 imagem ficou salva (o v2 precisa de pelo menos 1).
    if (mediaIds.length > 0) {
      await tx
        .update(products)
        .set({ status: 'extracted' })
        .where(and(eq(products.id, l.productId), inArray(products.status, ['researched', 'linked'])));
    }
  });
  log({ type: 'extract.done', listingId, images: mediaIds.length, failed: mediaErrors.length });

  return {
    listingId,
    productId: l.productId,
    itemId,
    title,
    normalizedTitle,
    description: null,
    priceCents: offer.priceCents,
    originalPriceCents,
    discountPercent: offer.discountPercent,
    rating: offer.rating,
    sales: offer.sales,
    fucoCategory,
    imagesFromApi: offer.imageUrls.length,
    mediaIds,
    mediaErrors,
  };
}
