import { LINK_REJECTION_MESSAGES, type LinkRules } from '@fuco/shared';
import { and, eq } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { listings, products } from '../db/schema.js';
import { RuleError } from '../errors.js';
import { ShopeeLinkError, type Offer, type ShopeeAdapter } from '../integrations/shopee/index.js';
import { createListing, updatePrice } from './listings.js';
import { SUBID_VITRINE } from '../metrics/attribution.js';

/**
 * Link da Shopee para um produto que o Core já tem. Ordem:
 * 1. checa produto e listing antes de gastar chamada na Shopee;
 * 2. detalhe pela API (productOfferV2 por itemId);
 * 3. generateShortLink (1 chamada, P20: subId "vitrine": é o link da vitrine e do pacote) → validateAffiliateLink;
 * 4. createListing (P04: valida o link de novo, único por produto e plataforma, origem 'generated');
 * 5. updatePrice (P04: preço e price_checked_at; preço cheio null, a API não tem).
 */
export async function createShopeeListing(
  db: Db,
  rules: LinkRules,
  shopee: ShopeeAdapter,
  input: { productId: string; itemId: string },
) {
  const [p] = await db.select({ id: products.id }).from(products).where(eq(products.id, input.productId));
  if (!p) throw new RuleError(404, 'product_not_found');
  const [l] = await db
    .select({ id: listings.id })
    .from(listings)
    .where(and(eq(listings.productId, input.productId), eq(listings.platform, 'shopee')));
  if (l) throw new RuleError(409, 'listing_exists');

  const offer = await shopee.getOffer(input.itemId);
  if (!offer) throw new RuleError(404, 'offer_not_found');

  let affiliateUrl: string;
  try {
    affiliateUrl = await shopee.generateShortLink(offer.productUrl, [SUBID_VITRINE]);
  } catch (err) {
    if (err instanceof ShopeeLinkError) {
      if (err.linkReason) throw new RuleError(422, err.linkReason, LINK_REJECTION_MESSAGES[err.linkReason]);
      throw new RuleError(422, err.reason);
    }
    throw err;
  }

  const listing = await createListing(db, rules, {
    productId: input.productId,
    platform: 'shopee',
    sourceUrl: offer.productUrl,
    affiliateUrl,
    linkSource: 'generated',
  });
  const priced = await updatePrice(db, listing.id, (pl) => pl === 'shopee', {
    priceCents: offer.priceCents,
    originalPriceCents: offer.originalPriceCents,
  });
  return { listing: priced, offer: publicOffer(offer) };
}

/** O que sai na resposta: sem offerLink (o link que vale é o do listing). */
export function publicOffer(o: Offer) {
  const { offerLink: _l, ...rest } = o;
  return rest;
}
