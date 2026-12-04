import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  decimalToCents, rateToBp, parseProductOffers, parseFeedRows, parseShortLink, parseConversions, graphqlError,
} from '../lib/parse.mjs';

const FX = new URL('../../../apps/core/test/fixtures/shopee/', import.meta.url);
const fx = (n) => JSON.parse(readFileSync(new URL(`${n}.json`, FX), 'utf8'));
const rules = JSON.parse(readFileSync(new URL('../../../config/link-rules.json', import.meta.url), 'utf8')).shopee;

test('decimalToCents: string decimal com ponto, até 2 casas', () => {
  assert.equal(decimalToCents('9.5'), 950);
  assert.equal(decimalToCents('35'), 3500);
  assert.equal(decimalToCents('119.95'), 11995);
  assert.equal(decimalToCents('0'), 0);
  assert.equal(decimalToCents('1.045'), null); // 3 casas não é preço
  assert.equal(decimalToCents('1,50'), null);
  assert.equal(decimalToCents(''), null);
});

test('rateToBp: "0.11" → 1100 pontos-base', () => {
  assert.equal(rateToBp('0.11'), 1100);
  assert.equal(rateToBp('0.03'), 300);
  assert.equal(rateToBp('1.0000'), 10000);
  assert.equal(rateToBp('x'), null);
});

test('productOfferV2: 5 ofertas reais em centavos, 1 imagem, offerLink de afiliado', () => {
  const offers = parseProductOffers(fx('productOfferV2'));
  assert.equal(offers.length, 5);
  const o = offers[0];
  assert.deepEqual(
    { itemId: o.itemId, shopId: o.shopId, priceCents: o.priceCents, priceMinCents: o.priceMinCents, priceMaxCents: o.priceMaxCents, discountPercent: o.discountPercent, commissionRateBp: o.commissionRateBp, sales: o.sales },
    { itemId: '26444674638', shopId: '383864148', priceCents: 950, priceMinCents: 950, priceMaxCents: 3799, discountPercent: 84, commissionRateBp: 1100, sales: 405 },
  );
  assert.equal(o.commission, '1.045');
  assert.equal(o.imageUrls.length, 1);
  assert.match(o.imageUrls[0], /^https:\/\/cf\.shopee\.com\.br\/file\//);
  assert.equal(o.productUrl, 'https://shopee.com.br/product/383864148/26444674638');
  assert.equal(o.originalPriceCents, null); // a API não dá preço cheio no productOfferV2
  for (const x of offers) {
    assert.ok(Number.isSafeInteger(x.priceCents));
    const u = new URL(x.offerLink);
    assert.ok(rules.affiliateHosts.includes(u.host));
    assert.match(u.pathname, new RegExp(rules.affiliatePathRegex));
  }
});

test('productOfferV2 por itemId devolve 1 nó igual ao da lista', () => {
  const [a] = parseProductOffers(fx('productOfferV2-itemId'));
  const [b] = parseProductOffers(fx('productOfferV2'));
  assert.equal(a.itemId, b.itemId);
  assert.equal(a.priceCents, b.priceCents);
});

test('feed: descrição, preço cheio só quando maior, até 2 imagens', () => {
  const rows = parseFeedRows(fx('getItemFeedData-recorte'));
  assert.equal(rows.length, 4);
  for (const r of rows) {
    assert.ok(r.itemId && r.title && typeof r.description === 'string');
    assert.ok(r.imageUrls.length >= 1 && r.imageUrls.length <= 2);
    if (r.originalPriceCents !== null) assert.ok(r.originalPriceCents > r.priceCents);
  }
  const promo = rows.filter((r) => r.discountPercent > 0);
  assert.equal(promo.length, 2);
  assert.ok(promo.every((r) => r.originalPriceCents !== null));
  assert.ok(rows.some((r) => r.imageUrls.length === 1));
  const plain = parseFeedRows(fx('getItemFeedData'));
  assert.equal(plain[0].priceCents, 8190);
  assert.equal(plain[0].originalPriceCents, null);
  assert.equal(plain[0].imageUrls.length, 2);
});

test('generateShortLink devolve link que passa nas regras da Shopee', () => {
  const link = parseShortLink(fx('generateShortLink'));
  const u = new URL(link);
  assert.equal(u.protocol, 'https:');
  assert.ok(rules.affiliateHosts.includes(u.host));
  assert.match(u.pathname, new RegExp(rules.affiliatePathRegex));
  assert.equal(u.search, '');
  // é o mesmo offerLink que o productOfferV2 deu para o mesmo produto
  assert.equal(link, parseProductOffers(fx('productOfferV2'))[0].offerLink);
});

test('conversionReport vazio → lista vazia e fim da paginação', () => {
  assert.deepEqual(parseConversions(fx('conversionReport-vazio')), { items: [], hasNextPage: false, scrollId: '' });
});

test('erros reais: código numérico em extensions.code, HTTP sempre 200', () => {
  const E = fx('erros');
  assert.deepEqual(graphqlError(E['err-bad-signature']), { code: 10020, message: 'Invalid Signature', kind: 'auth' });
  assert.deepEqual(graphqlError(E['err-ts-minus-10min']), { code: 10020, message: 'Request Expired', kind: 'auth' });
  assert.equal(graphqlError(E['err-unknown-appid']).kind, 'no_access');
  assert.equal(graphqlError(E['po-limit51']).kind, 'params');
  assert.equal(graphqlError(E['po-listType-unset']).kind, 'query');
  assert.equal(graphqlError(E['err-syntax']).kind, 'query');
  assert.equal(graphqlError(E['partnerOrderReport']).kind, 'access_denied');
  assert.equal(graphqlError(E['po-kw-fone']).kind, 'system');
  assert.equal(graphqlError({ data: { x: 1 } }), null);
  assert.equal(graphqlError({ errors: [{ message: 'x', extensions: { code: 99999 } }] }).kind, 'unknown');
});
