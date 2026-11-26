import { validateAffiliateLink } from '@fuco/shared';
import { describe, expect, test } from 'vitest';
import { createShopeeClient } from '../../src/integrations/shopee/client.js';
import { generateShortLink, ShopeeLinkError } from '../../src/integrations/shopee/links.js';
import { RULES } from '../support/app.js';
import { ERROS, fakeFetch, fakeSleep, fixture, TEST_APP_ID, TEST_SECRET } from './support.js';

const URL_PRODUTO = 'https://shopee.com.br/product/383864148/26444674638';

function setup(replies: Parameters<typeof fakeFetch>[0]) {
  const f = fakeFetch(replies);
  const c = createShopeeClient({ appId: TEST_APP_ID, secret: TEST_SECRET, fetch: f.fetch, sleep: fakeSleep().sleep, minIntervalMs: 0 });
  return { c, f };
}

const short = (shortLink: unknown) => ({ data: { generateShortLink: { shortLink, longLink: 'https://shopee.com.br/x?utm_source=an_123' } } });

describe('generateShortLink', () => {
  test('devolve o link real da fixture, que passa em validateAffiliateLink', async () => {
    const { c, f } = setup([{ body: fixture('generateShortLink') }]);
    const link = await generateShortLink(c, URL_PRODUTO, RULES);
    expect(link).toBe('https://s.shopee.com.br/AAJ2VpXdIH');
    expect(validateAffiliateLink('shopee', link, RULES)).toEqual({ ok: true, url: link });
    // mesma forma da chamada verificada na P05b; só pede shortLink (o longLink carrega o id da conta)
    expect(f.sent[0]!.json).toEqual({
      query: `mutation { generateShortLink(input: { originUrl: "${URL_PRODUTO}" }) { shortLink } }`,
    });
  });

  test.each([
    ['http://shopee.com.br/product/1/2'],
    ['https://evil.com/product/1/2'],
    ['https://shopee.com.br/product/1/2?x=1'],
    ['https://shopee.com.br/product/1/2"){x}'],
    ['https://s.shopee.com.br/AAJ2VpXdIH'],
    ['https://shopee.com.br/Health-cat.11059981'],
  ])('só aceita URL de produto da Shopee (%s), sem chamar a API', async (url) => {
    const { c, f } = setup([]);
    await expect(generateShortLink(c, url, RULES)).rejects.toMatchObject({ reason: 'invalid_product_url' });
    expect(f.sent).toHaveLength(0);
  });

  test.each([
    ['link de outro host', 'https://bit.ly/abc', 'third_party_shortener'],
    ['link sem https', 'http://s.shopee.com.br/AAJ2VpXdIH', 'not_https'],
    ['URL do produto', URL_PRODUTO, 'product_url_not_affiliate'],
  ])('%s gerado pela API é recusado pelo validateAffiliateLink', async (_n, link, reason) => {
    const { c } = setup([{ body: short(link) }]);
    const err = await generateShortLink(c, URL_PRODUTO, RULES).catch((x) => x);
    expect(err).toBeInstanceOf(ShopeeLinkError);
    expect(err).toMatchObject({ reason: 'invalid_generated_link', linkReason: reason });
  });

  test('resposta sem shortLink é erro claro', async () => {
    const { c } = setup([{ body: short(null) }]);
    await expect(generateShortLink(c, URL_PRODUTO, RULES)).rejects.toMatchObject({ reason: 'invalid_generated_link' });
  });

  test('erro da API sobe como ShopeeApiError', async () => {
    const { c } = setup([{ body: ERROS['err-bad-signature'] }]);
    await expect(generateShortLink(c, URL_PRODUTO, RULES)).rejects.toMatchObject({ kind: 'auth', code: 10020 });
  });
});
