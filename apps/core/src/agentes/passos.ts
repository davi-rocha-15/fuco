// Passos reais do preparo (P12): tudo pelas funções que as rotas já usam, nunca raspando página.
import type { LinkRules } from '@fuco/shared';
import { eq } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { listings } from '../db/schema.js';
import { RuleError } from '../errors.js';
import { extractListing } from '../extract/shopee.js';
import { extractMl, recheckMl } from '../extract/ml.js';
import type { MlConfig, MlSource } from '../integrations/ml/pagina.js';
import type { MediaDeps } from '../extract/media.js';
import type { Categorias } from '../integrations/shopee/categorias.js';
import type { ShopeeAdapter } from '../integrations/shopee/index.js';
import { enqueueVideo2 } from '../render/jobs.js';
import { createProduct } from '../services/products.js';
import { createShopeeListing } from '../services/shopee-listings.js';
import { createListing, updatePrice } from '../services/listings.js';
import type { PassosDePreparo } from './service.js';

export interface PassosMl {
  source: MlSource;
  cfg: Pick<MlConfig, 'categorias'>;
}

export function passosReais(o: { db: Db; linkRules: LinkRules; shopee: ShopeeAdapter; categorias: Categorias; media: MediaDeps; now: () => Date; ml?: PassosMl | undefined }): PassosDePreparo {
  const { db } = o;
  const ml = (): PassosMl => {
    if (!o.ml) throw new RuleError(503, 'ml_not_configured');
    return o.ml;
  };
  return {
    async prepararProduto(c) {
      if (c.platform === 'ml') {
        // P29: link colado pelo Davi. O link de afiliado é o dele, tal como veio (createListing só valida).
        if (!c.affiliateUrl || !c.sourceUrl) throw new RuleError(422, 'listing_without_item');
        const p = await createProduct(db, { title: c.title, category: c.aba, researchReason: `telegram: link do Mercado Livre ${c.itemId}` });
        if (!p.created) return null;
        const listing = await createListing(db, o.linkRules, { productId: p.id, platform: 'ml', sourceUrl: c.sourceUrl, affiliateUrl: c.affiliateUrl, linkSource: 'manual' });
        const r = await extractMl({ db, source: ml().source, media: o.media, mlCfg: ml().cfg }, listing.id);
        return { productId: p.id, priceCents: r.priceCents, affiliateUrl: listing.affiliateUrl };
      }
      const p = await createProduct(db, { title: c.title, category: c.aba, researchReason: `agente: mais vendidos da aba ${c.aba}` });
      if (!p.created) return null;
      // Link de afiliado gerado e validado (P06), preço e hora do recheck gravados junto.
      const { listing } = await createShopeeListing(db, o.linkRules, o.shopee, { productId: p.id, itemId: c.itemId });
      await extractListing({ db, source: o.shopee, categorias: o.categorias, media: o.media }, listing.id);
      return { productId: p.id, priceCents: listing.priceCents!, affiliateUrl: listing.affiliateUrl };
    },
    async recheck(productId) {
      // Todos os listings do produto (Shopee e ML podem coexistir): cada um pela fonte da sua loja.
      const ls = await db.select().from(listings).where(eq(listings.productId, productId));
      if (ls.length === 0) throw new RuleError(422, 'listing_without_item');
      let erro: unknown = null;
      for (const l of ls) {
        try {
          if (l.platform === 'ml') {
            // P29: mesma fonte da entrada; anúncio sumido ou esgotado = offer_not_found (oferta encerrada).
            if (!l.sourceUrl) throw new RuleError(422, 'listing_without_item');
            await recheckMl(db, ml().source, l.id, l.sourceUrl);
            continue;
          }
          const m = /\/(\d+)$/.exec(l.sourceUrl ?? '');
          if (!m) throw new RuleError(422, 'listing_without_item');
          const offer = await o.shopee.getOffer(m[1]!);
          if (!offer) throw new RuleError(404, 'offer_not_found');
          await updatePrice(db, l.id, (pl) => pl === 'shopee', { priceCents: offer.priceCents, originalPriceCents: offer.originalPriceCents });
        } catch (e) {
          erro ??= e;
        }
      }
      if (erro) throw erro;
    },
    async enfileirar(productId, { script }) {
      await enqueueVideo2({ db, root: o.media.root, rules: o.media.rules, now: o.now }, { productId, script });
    },
  };
}
