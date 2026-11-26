import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { LINK_REJECTION_MESSAGES } from '@fuco/shared';
import { listings, priceChecks } from '../src/db/schema.js';
import { FIX, newProduct, setupTestApp, type TestCtx } from './support/app.js';

let ctx: TestCtx;
beforeAll(async () => {
  ctx = await setupTestApp();
});
beforeEach(() => ctx.reset());
afterAll(() => ctx.close());

const post = (productId: string, affiliateUrl: string, extra: object = {}) =>
  ctx.post(
    '/v1/listings',
    { productId, sourceUrl: FIX.shopeeProduct, affiliateUrl, linkSource: 'generated', ...extra },
    ctx.KEY.shopee,
  );

describe('POST /v1/listings', () => {
  test('grava link válido com a plataforma da chave e a origem', async () => {
    const id = await newProduct(ctx);
    const r = await post(id, FIX.shopee[0]!);
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ id: expect.any(String), productId: id, platform: 'shopee', affiliateUrl: FIX.shopee[0], linkSource: 'generated' });
  });

  test('origem manual é aceita e guardada', async () => {
    const id = await newProduct(ctx);
    const r = await post(id, FIX.shopee[1]!, { linkSource: 'manual', sourceUrl: null });
    expect(r.status).toBe(201);
    expect(r.body.linkSource).toBe('manual');
    expect(r.body.sourceUrl).toBeNull();
  });

  test.each(['api', 'playwright', '', undefined])('origem inválida (%s) → 400', async (linkSource) => {
    const id = await newProduct(ctx);
    expect((await post(id, FIX.shopee[0]!, { linkSource })).status).toBe(400);
  });

  // Review Focus 1, no caminho da API: o link é limpo pelo validador antes de gravar.
  test('link colado com espaços e quebra de linha é gravado limpo', async () => {
    const id = await newProduct(ctx);
    const r = await post(id, `  ${FIX.shopee[0]}\n`);
    expect(r.status).toBe(201);
    expect(r.body.affiliateUrl).toBe(FIX.shopee[0]);
  });

  test('URL de produto é recusada com a mensagem certa', async () => {
    const id = await newProduct(ctx);
    const r = await post(id, FIX.shopeeProduct);
    expect(r.status).toBe(422);
    expect(r.body).toEqual({ reason: 'product_url_not_affiliate', message: 'isso é o link do produto, não o seu link de afiliado' });
  });

  test.each([
    ['', 'empty'],
    ['nao é url', 'not_url'],
    [FIX.shopee[0]!.replace('https:', 'http:'), 'not_https'],
    ['https://bit.ly/abc', 'third_party_shortener'],
    ['https://s.shopee.com.br.golpe.com/abc', 'untrusted_host'],
    ['https://s.shopee.com.br/abc/def', 'pattern_mismatch'],
  ] as const)('link %j → 422 %s', async (url, reason) => {
    const id = await newProduct(ctx);
    const r = await post(id, url);
    expect(r.status).toBe(422);
    expect(r.body).toEqual({ reason, message: LINK_REJECTION_MESSAGES[reason] });
  });

  test('único listing por produto e plataforma', async () => {
    const id = await newProduct(ctx);
    expect((await post(id, FIX.shopee[0]!)).status).toBe(201);
    const r = await post(id, FIX.shopee[1]!);
    expect(r.status).toBe(409);
    expect(r.body.reason).toBe('listing_exists');
  });

  test('o mesmo produto pode ter um link por plataforma', async () => {
    const id = await newProduct(ctx);
    expect((await post(id, FIX.shopee[0]!)).status).toBe(201);
    expect((await ctx.post('/v1/listings', { productId: id, sourceUrl: null, affiliateUrl: FIX.ml[0], linkSource: 'manual' }, ctx.KEY.ml)).status).toBe(201);
  });

  test('produto desconhecido → 404', async () => {
    const r = await post('00000000-0000-0000-0000-000000000000', FIX.shopee[0]!);
    expect(r.status).toBe(404);
  });

  test('sourceUrl que não é URL http(s) → 400', async () => {
    const id = await newProduct(ctx);
    expect((await post(id, FIX.shopee[0]!, { sourceUrl: 'javascript:alert(1)' })).status).toBe(400);
  });

  test('gravar link atualiza o last_worked_at do produto', async () => {
    const id = await newProduct(ctx);
    await ctx.db.execute(sql`update products set last_worked_at = now() - interval '40 days'`);
    await post(id, FIX.shopee[0]!);
    const [row] = await ctx.db.execute<{ recent: boolean }>(
      sql`select last_worked_at > now() - interval '1 minute' as recent from products`,
    );
    expect(row!.recent).toBe(true);
  });
});

describe('PATCH /v1/listings/:id/price', () => {
  const setup = async () => {
    const id = await newProduct(ctx);
    return (await post(id, FIX.shopee[0]!)).body.id as string;
  };

  test('grava preço, preço cheio e price_checked_at, e guarda o histórico', async () => {
    const lid = await setup();
    const r = await ctx.patch(`/v1/listings/${lid}/price`, { priceCents: 129990, originalPriceCents: 159990 }, ctx.KEY.shopee);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ id: lid, priceCents: 129990, originalPriceCents: 159990 });
    expect(Date.now() - Date.parse(r.body.priceCheckedAt)).toBeLessThan(60_000);
    await ctx.patch(`/v1/listings/${lid}/price`, { priceCents: 99, originalPriceCents: null }, ctx.KEY.shopee);
    const hist = await ctx.db.select().from(priceChecks);
    expect(hist.map((h) => [h.priceCents, h.originalPriceCents])).toEqual([
      [129990, 159990],
      [99, null],
    ]);
  });

  test.each([
    [{ priceCents: -1, originalPriceCents: null }],
    [{ priceCents: 12.5, originalPriceCents: null }],
    [{ priceCents: '129990', originalPriceCents: null }],
    [{ priceCents: 100 }],
    [{ priceCents: Number.MAX_SAFE_INTEGER + 1, originalPriceCents: null }],
  ])('corpo inválido → 400 (%j)', async (b) => {
    const lid = await setup();
    expect((await ctx.patch(`/v1/listings/${lid}/price`, b, ctx.KEY.shopee)).status).toBe(400);
  });

  test('preço cheio menor que o preço → 422', async () => {
    const lid = await setup();
    const r = await ctx.patch(`/v1/listings/${lid}/price`, { priceCents: 1000, originalPriceCents: 999 }, ctx.KEY.shopee);
    expect(r.status).toBe(422);
    expect(r.body.reason).toBe('original_below_price');
  });

  test('listing desconhecido → 404', async () => {
    const r = await ctx.patch('/v1/listings/00000000-0000-0000-0000-000000000000/price', { priceCents: 1, originalPriceCents: null }, ctx.KEY.shopee);
    expect(r.status).toBe(404);
  });
});

describe('travas no banco', () => {
  test('plataforma, origem e https são checados pelo Postgres', async () => {
    const id = await newProduct(ctx);
    const base = { productId: id, platform: 'shopee' as const, affiliateUrl: FIX.shopee[0]!, linkSource: 'generated' as const };
    await expect(ctx.db.insert(listings).values({ ...base, platform: 'amazon' as never })).rejects.toThrow();
    await expect(ctx.db.insert(listings).values({ ...base, linkSource: 'api' as never })).rejects.toThrow();
    await expect(ctx.db.insert(listings).values({ ...base, affiliateUrl: 'http://s.shopee.com.br/x' })).rejects.toThrow();
    await ctx.db.insert(listings).values(base);
    await expect(ctx.db.execute(sql`update listings set price_cents = -1`)).rejects.toThrow();
    await expect(ctx.db.insert(listings).values(base)).rejects.toThrow(); // único (product_id, platform)
  });
});
