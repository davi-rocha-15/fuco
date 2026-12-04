// Passos reais do preparo (P12): tudo pelas funções que as rotas já usam, nunca raspando página.
import type { LinkRules } from '@fuco/shared';
import { eq } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { listings } from '../db/schema.js';
import { RuleError } from '../errors.js';
import { extractListing } from '../extract/shopee.js';
import type { MediaDeps } from '../extract/media.js';
import type { Categorias } from '../integrations/shopee/categorias.js';
import type { ShopeeAdapter } from '../integrations/shopee/index.js';
import { enqueueVideo2 } from '../render/jobs.js';
import { createProduct } from '../services/products.js';
import { createShopeeListing } from '../services/shopee-listings.js';
import { updatePrice } from '../services/listings.js';
import type { PassosDePreparo } from './service.js';

export function passosReais(o: { db: Db; linkRules: LinkRules; shopee: ShopeeAdapter; categorias: Categorias; media: MediaDeps; now: () => Date }): PassosDePreparo {
  const { db } = o;
  const itemIdDe = async (productId: string): Promise<{ listingId: string; itemId: string }> => {
    const [l] = await db.select().from(listings).where(eq(listings.productId, productId));
    const m = /\/(\d+)$/.exec(l?.sourceUrl ?? '');
    if (!l || !m) throw new RuleError(422, 'listing_without_item');
    return { listingId: l.id, itemId: m[1]! };
  };
  return {
    async prepararProduto(c) {
      const p = await createProduct(db, { title: c.title, category: c.aba, researchReason: `agente: mais vendidos da aba ${c.aba}` });
      if (!p.created) return null;
      // Link de afiliado gerado e validado (P06), preço e hora do recheck gravados junto.
      const { listing } = await createShopeeListing(db, o.linkRules, o.shopee, { productId: p.id, itemId: c.itemId });
      await extractListing({ db, source: o.shopee, categorias: o.categorias, media: o.media }, listing.id);
      return { productId: p.id, priceCents: listing.priceCents!, affiliateUrl: listing.affiliateUrl };
    },
    async recheck(productId) {
      const { listingId, itemId } = await itemIdDe(productId);
      const offer = await o.shopee.getOffer(itemId);
      if (!offer) throw new RuleError(404, 'offer_not_found');
      await updatePrice(db, listingId, (pl) => pl === 'shopee', { priceCents: offer.priceCents, originalPriceCents: offer.originalPriceCents });
    },
    async enfileirar(productId, { script }) {
      await enqueueVideo2({ db, root: o.media.root, rules: o.media.rules, now: o.now }, { productId, script });
    },
  };
}
