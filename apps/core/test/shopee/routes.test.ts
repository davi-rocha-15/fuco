import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { listings, priceChecks } from '../../src/db/schema.js';
import { createShopeeAdapter } from '../../src/integrations/shopee/index.js';
import { newProduct, RULES, setupTestApp, type TestCtx } from '../support/app.js';
import { ERROS, fakeFetch, fakeSleep, fixture, TEST_APP_ID, TEST_SECRET } from './support.js';

let ctx: TestCtx;
let current = fakeFetch([]);
const replies = (r: Parameters<typeof fakeFetch>[0]) => {
  current = fakeFetch(r);
  return current;
};

beforeAll(async () => {
  const shopee = createShopeeAdapter({
    appId: TEST_APP_ID,
    secret: TEST_SECRET,
    linkRules: RULES,
    fetch: ((...a: Parameters<typeof fetch>) => current.fetch(...a)) as typeof fetch,
    sleep: fakeSleep().sleep,
    minIntervalMs: 0,
  });
  ctx = await setupTestApp({ shopee });
});
beforeEach(async () => {
  await ctx.reset();
  replies([]);
});
afterAll(() => ctx.close());

const ops = () => current.sent.map((s) => (s.json.query.startsWith('mutation') ? 'generateShortLink' : 'productOfferV2'));

describe('GET /v1/shopee/categorias', () => {
  test('lista as abas da vitrine com o productCatId e se foi verificado', async () => {
    const r = await ctx.get('/v1/shopee/categorias', ctx.KEY.shopee);
    expect(r.status).toBe(200);
    expect(r.body.abas.length).toBeGreaterThan(3);
    for (const a of r.body.abas) {
      expect(a).toMatchObject({ slug: expect.stringMatching(/^[a-z-]+$/), nome: expect.any(String), status: expect.stringMatching(/^(verificado|nao_verificado|sem_id)$/) });
    }
  });
});

describe('GET /v1/shopee/offers', () => {
  test('busca pela aba, ordena por vendas e corta no limit', async () => {
    replies([{ body: fixture('productOfferV2') }]);
    const r = await ctx.get('/v1/shopee/offers?aba=casa&sortBy=sales&limit=2', ctx.KEY.shopee);
    expect(r.status).toBe(200);
    expect(r.body.offers.map((o: { itemId: string }) => o.itemId)).toEqual(['58217601055', '26444674638']);
    expect(r.body.aba).toMatchObject({ slug: 'casa', productCatId: 100636 });
    expect(current.sent[0]!.json.variables).toEqual({ page: 1, limit: 50, productCatId: 100636 });
  });

  test('aba "achadinhos" = lista geral, sem productCatId', async () => {
    replies([{ body: fixture('productOfferV2') }]);
    const r = await ctx.get('/v1/shopee/offers?aba=achadinhos&sortBy=commission&limit=5', ctx.KEY.shopee);
    expect(r.status).toBe(200);
    expect(current.sent[0]!.json.variables).toEqual({ page: 1, limit: 50 });
  });

  test('productCatId direto também vale', async () => {
    replies([{ body: fixture('productOfferV2') }]);
    expect((await ctx.get('/v1/shopee/offers?productCatId=100631&sortBy=sales&limit=1', ctx.KEY.shopee)).status).toBe(200);
    expect(current.sent[0]!.json.variables).toMatchObject({ productCatId: 100631 });
  });

  test('aba desconhecida → 404; keyword → 400; sem chamar a API', async () => {
    expect((await ctx.get('/v1/shopee/offers?aba=xyz&sortBy=sales&limit=5', ctx.KEY.shopee)).body).toEqual({ reason: 'aba_not_found' });
    expect((await ctx.get('/v1/shopee/offers?keyword=fone&sortBy=sales&limit=5', ctx.KEY.shopee)).status).toBe(400);
    expect((await ctx.get('/v1/shopee/offers?aba=casa&productCatId=1&sortBy=sales&limit=5', ctx.KEY.shopee)).status).toBe(400);
    expect(current.sent).toHaveLength(0);
  });

  test('chave da esteira ML não usa o adaptador da Shopee', async () => {
    expect((await ctx.get('/v1/shopee/offers?sortBy=sales&limit=5', ctx.KEY.ml)).status).toBe(403);
    expect(current.sent).toHaveLength(0);
  });

  test('erro da API vira 502 sem segredo', async () => {
    replies([{ body: ERROS['err-bad-signature'] }]);
    const r = await ctx.get('/v1/shopee/offers?sortBy=sales&limit=5', ctx.KEY.shopee);
    expect(r.status).toBe(502);
    expect(r.body).toEqual({ reason: 'shopee_error', kind: 'auth', code: 10020 });
  });
});

describe('POST /v1/shopee/listings (link gerado só para produto que o Core pediu)', () => {
  const post = (body: object, key = ctx.KEY.shopee) => ctx.post('/v1/shopee/listings', body, key);

  test('detalhe pela API → generateShortLink → validateAffiliateLink → listing "generated" com preço', async () => {
    const productId = await newProduct(ctx);
    replies([{ body: fixture('productOfferV2-itemId') }, { body: fixture('generateShortLink') }]);
    const r = await post({ productId, itemId: '26444674638' });
    expect(r.status).toBe(201);
    expect(ops()).toEqual(['productOfferV2', 'generateShortLink']);
    // P20: o link do listing é o da vitrine, com subId "vitrine" (atribuição no relatório de conversões)
    expect(current.sent[1]!.json.query).toContain('subIds: ["vitrine"]');
    expect(r.body.listing).toMatchObject({
      productId,
      platform: 'shopee',
      sourceUrl: 'https://shopee.com.br/product/383864148/26444674638',
      affiliateUrl: 'https://s.shopee.com.br/FICTsh01xx',
      linkSource: 'generated',
      priceCents: 950,
      originalPriceCents: null,
      priceCheckedAt: expect.any(String),
    });
    expect(r.body.offer).toMatchObject({ itemId: '26444674638', imageUrls: ['https://cf.shopee.com.br/file/sg-11134201-820lz-mnfixsgco7ie26'] });
    const checks = await ctx.db.select().from(priceChecks).where(eq(priceChecks.listingId, r.body.listing.id));
    expect(checks).toHaveLength(1);
    // A rota pública da P04 enxerga o mesmo listing.
    const p = await ctx.get(`/v1/products/${productId}`, ctx.KEY.shopee);
    expect(p.body.listings).toHaveLength(1);
  });

  test('produto inexistente → 404 sem nenhuma chamada à Shopee', async () => {
    const r = await post({ productId: '00000000-0000-4000-8000-000000000000', itemId: '26444674638' });
    expect(r.status).toBe(404);
    expect(r.body.reason).toBe('product_not_found');
    expect(current.sent).toHaveLength(0);
  });

  test('produto que já tem listing da Shopee → 409 sem gerar outro link', async () => {
    const productId = await newProduct(ctx);
    replies([{ body: fixture('productOfferV2-itemId') }, { body: fixture('generateShortLink') }]);
    expect((await post({ productId, itemId: '26444674638' })).status).toBe(201);
    replies([]);
    const r = await post({ productId, itemId: '26444674638' });
    expect(r.status).toBe(409);
    expect(r.body.reason).toBe('listing_exists');
    expect(current.sent).toHaveLength(0);
  });

  test('item que a API não acha → 404 sem gerar link', async () => {
    const productId = await newProduct(ctx);
    replies([{ body: { data: { productOfferV2: { nodes: [], pageInfo: { page: 1, limit: 20, hasNextPage: false } } } } }]);
    const r = await post({ productId, itemId: '1' });
    expect(r.body).toEqual({ reason: 'offer_not_found' });
    expect(ops()).toEqual(['productOfferV2']);
  });

  test('link gerado que não passa no validador → 422 e nada gravado', async () => {
    const productId = await newProduct(ctx);
    replies([
      { body: fixture('productOfferV2-itemId') },
      { body: { data: { generateShortLink: { shortLink: 'https://bit.ly/x' } } } },
    ]);
    const r = await post({ productId, itemId: '26444674638' });
    expect(r.status).toBe(422);
    expect(r.body).toMatchObject({ reason: 'third_party_shortener' });
    expect(await ctx.db.select().from(listings)).toHaveLength(0);
  });

  test('chave da esteira ML → 403 sem chamar a Shopee', async () => {
    const productId = await newProduct(ctx);
    expect((await post({ productId, itemId: '26444674638' }, ctx.KEY.ml)).status).toBe(403);
    expect(current.sent).toHaveLength(0);
  });

  test.each([[{ itemId: '1' }], [{ productId: 'x', itemId: '1' }], [{ productId: '00000000-0000-4000-8000-000000000000', itemId: 'abc' }]])(
    'corpo inválido %j → 400',
    async (body) => expect((await post(body)).status).toBe(400),
  );

  test('nenhum log nem resposta carrega AppId ou Secret', async () => {
    const productId = await newProduct(ctx);
    replies([{ body: fixture('productOfferV2-itemId') }, { body: fixture('generateShortLink') }]);
    const r = await post({ productId, itemId: '26444674638' });
    replies([{ body: ERROS['err-bad-signature'] }]);
    const e = await ctx.get('/v1/shopee/offers?sortBy=sales&limit=5', ctx.KEY.shopee);
    const all = ctx.logs.join('\n') + JSON.stringify(r.body) + JSON.stringify(e.body);
    expect(all).not.toContain(TEST_APP_ID);
    expect(all).not.toContain(TEST_SECRET);
    expect(all).not.toMatch(/Signature=|gads_t_sig|utm_source=an_/);
  });
});

describe('Shopee sem chaves configuradas', () => {
  test('as rotas respondem 503 shopee_not_configured', async () => {
    const bare = await setupTestApp();
    try {
      await bare.reset();
      const r = await bare.get('/v1/shopee/offers?sortBy=sales&limit=5', bare.KEY.shopee);
      expect(r.status).toBe(503);
      expect(r.body).toEqual({ reason: 'shopee_not_configured' });
    } finally {
      await bare.close();
    }
  });
});
