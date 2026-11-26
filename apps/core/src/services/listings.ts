import { validateAffiliateLink, LINK_REJECTION_MESSAGES, type LinkRules, type Platform } from '@fuco/shared';
import { and, asc, eq, sql } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { listings, priceChecks, products, type LINK_SOURCES } from '../db/schema.js';
import { isUniqueViolation, RuleError } from '../errors.js';

export type LinkSource = (typeof LINK_SOURCES)[number];

export interface NewListing {
  productId: string;
  platform: Platform;
  sourceUrl: string | null;
  affiliateUrl: string;
  linkSource: LinkSource;
}

/**
 * ÚNICO caminho de gravação de link de afiliado: todo link passa por validateAffiliateLink
 * antes do INSERT, e o que vai para o banco é a URL limpa que o validador devolve.
 */
export async function createListing(db: Db, rules: LinkRules, input: NewListing) {
  const v = validateAffiliateLink(input.platform, input.affiliateUrl, rules);
  if (!v.ok) throw new RuleError(422, v.reason, LINK_REJECTION_MESSAGES[v.reason]);

  return db.transaction(async (tx) => {
    const [p] = await tx
      .update(products)
      .set({ lastWorkedAt: sql`now()` })
      .where(eq(products.id, input.productId))
      .returning({ id: products.id });
    if (!p) throw new RuleError(404, 'product_not_found');
    try {
      const [row] = await tx
        .insert(listings)
        .values({
          productId: input.productId,
          platform: input.platform,
          sourceUrl: input.sourceUrl,
          affiliateUrl: v.url,
          linkSource: input.linkSource,
        })
        .returning();
      return row!;
    } catch (err) {
      if (isUniqueViolation(err, 'listings_product_platform_uq')) throw new RuleError(409, 'listing_exists');
      throw err;
    }
  });
}

export async function getListing(db: Db, id: string) {
  const [row] = await db.select().from(listings).where(eq(listings.id, id));
  if (!row) throw new RuleError(404, 'listing_not_found');
  return row;
}

export async function listListings(db: Db, platform: Platform | undefined) {
  const q = db.select().from(listings);
  return (platform ? q.where(eq(listings.platform, platform)) : q).orderBy(asc(listings.createdAt));
}

export interface PriceUpdate {
  priceCents: number;
  originalPriceCents: number | null;
}

/** Grava o preço checado agora (price_checked_at) e guarda o histórico em price_checks. */
export async function updatePrice(db: Db, id: string, platformAllowed: (p: Platform) => boolean, input: PriceUpdate) {
  if (input.originalPriceCents !== null && input.originalPriceCents < input.priceCents) {
    throw new RuleError(422, 'original_below_price');
  }
  return db.transaction(async (tx) => {
    const [cur] = await tx.select({ platform: listings.platform }).from(listings).where(eq(listings.id, id)).for('update');
    if (!cur) throw new RuleError(404, 'listing_not_found');
    if (!platformAllowed(cur.platform)) throw new RuleError(403, 'forbidden_platform');
    const [row] = await tx
      .update(listings)
      .set({
        priceCents: input.priceCents,
        originalPriceCents: input.originalPriceCents,
        priceCheckedAt: sql`now()`,
        updatedAt: sql`now()`,
      })
      .where(and(eq(listings.id, id)))
      .returning();
    await tx.insert(priceChecks).values({
      listingId: id,
      priceCents: input.priceCents,
      originalPriceCents: input.originalPriceCents,
      checkedAt: row!.priceCheckedAt!,
    });
    return row!;
  });
}
