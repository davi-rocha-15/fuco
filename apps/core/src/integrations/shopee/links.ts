import { validateAffiliateLink, type LinkRejection, type LinkRules } from '@fuco/shared';
import type { ShopeeClient } from './client.js';
import { subIdsValidos } from '../../metrics/attribution.js';

export class ShopeeLinkError extends Error {
  override readonly name = 'ShopeeLinkError';
  constructor(
    readonly reason: 'invalid_product_url' | 'invalid_generated_link' | 'invalid_sub_id',
    readonly linkReason?: LinkRejection,
  ) {
    super(linkReason ? `${reason}: ${linkReason}` : reason);
  }
}

/** Só a página de produto, no formato que o productOfferV2 devolve (shopee.com.br/product/<shopId>/<itemId>). */
const PRODUCT_URL = /^https:\/\/shopee\.com\.br\/product\/\d{1,19}\/\d{1,19}$/;

/**
 * Gera o link curto de afiliado pela API (mutation generateShortLink) e passa o resultado pelo
 * validateAffiliateLink. Mesma forma da única chamada verificada na P05b, com a URL embutida
 * (o formato estrito acima garante que ela não quebra a string). Pede só o shortLink: o longLink
 * carrega o id da conta (utm_source=an_<AppId>) e o gads_t_sig, e nunca sai daqui.
 * P20: `subIds` (até 5, só letras e números) marcam a publicação; voltam no utmContent do relatório.
 */
export async function generateShortLink(client: ShopeeClient, productUrl: string, rules: LinkRules, subIds?: readonly string[]): Promise<string> {
  if (!PRODUCT_URL.test(productUrl)) throw new ShopeeLinkError('invalid_product_url');
  if (subIds !== undefined && !subIdsValidos(subIds)) throw new ShopeeLinkError('invalid_sub_id');
  const sub = subIds ? `, subIds: ${JSON.stringify(subIds)}` : '';
  const query = `mutation { generateShortLink(input: { originUrl: ${JSON.stringify(productUrl)}${sub} }) { shortLink } }`;
  const data = await client.graphql<{ generateShortLink?: { shortLink?: unknown } }>('generateShortLink', query);
  const link = data.generateShortLink?.shortLink;
  if (typeof link !== 'string' || link === '') throw new ShopeeLinkError('invalid_generated_link');
  const v = validateAffiliateLink('shopee', link, rules);
  if (!v.ok) throw new ShopeeLinkError('invalid_generated_link', v.reason);
  return v.url;
}
