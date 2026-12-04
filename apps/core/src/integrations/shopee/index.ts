import type { LinkRules } from '@fuco/shared';
import { createShopeeClient, type ShopeeClientOptions } from './client.js';
import { fetchConfirmedConversions, fetchConversions, type Conversion, type ConversionRow } from './conversions.js';
import { generateShortLink } from './links.js';
import { getOffer, searchOffers, type Offer, type SearchOptions } from './offers.js';

export { ShopeeApiError, type ShopeeLogEvent } from './client.js';
export { ShopeeLinkError } from './links.js';
export type { Offer, SearchOptions, SortBy } from './offers.js';
export type { Conversion, ConversionRow } from './conversions.js';

/** Adaptador da Shopee Affiliate Open API (BR). Só API oficial: nada de raspar página. */
export interface ShopeeAdapter {
  searchOffers(o: SearchOptions): Promise<Offer[]>;
  /** Detalhe pela API (productOfferV2 por itemId): 1 imagem, sem descrição, sem preço cheio. */
  getOffer(itemId: string): Promise<Offer | null>;
  /** Link curto de afiliado, já validado por validateAffiliateLink. Uma chamada real por uso. */
  generateShortLink(productUrl: string, subIds?: readonly string[]): Promise<string>;
  /** ⚠️ Campos não verificados (conta sem pedidos). */
  fetchConfirmedConversions(month: string): Promise<Conversion[]>;
  /** P20: conversões compradas no intervalo (segundos Unix), todos os status. ⚠️ Campos não verificados. */
  fetchConversions(range: { start: number; end: number }): Promise<ConversionRow[]>;
}

export function createShopeeAdapter(opts: ShopeeClientOptions & { linkRules: LinkRules }): ShopeeAdapter {
  const { linkRules, ...clientOpts } = opts;
  const client = createShopeeClient(clientOpts);
  return {
    searchOffers: (o) => searchOffers(client, o),
    getOffer: (id) => getOffer(client, id),
    generateShortLink: (url, subIds) => generateShortLink(client, url, linkRules, subIds),
    fetchConfirmedConversions: (m) => fetchConfirmedConversions(client, m),
    fetchConversions: (r) => fetchConversions(client, r),
  };
}
