import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { FIX, newProduct, setupTestApp, type TestCtx } from './support/app.js';

let ctx: TestCtx;
beforeAll(async () => {
  ctx = await setupTestApp();
});
beforeEach(() => ctx.reset());
afterAll(() => ctx.close());

const listing = (productId: string, affiliateUrl: string, extra: object = {}) => ({
  productId,
  sourceUrl: FIX.shopeeProduct,
  affiliateUrl,
  linkSource: 'generated',
  ...extra,
});

describe('auth', () => {
  test('sem chave → 401', async () => {
    const r = await ctx.get('/v1/products/00000000-0000-0000-0000-000000000000', null);
    expect(r.status).toBe(401);
  });
  test('chave errada → 401', async () => {
    expect((await ctx.get('/v1/me', 'chave-que-nao-existe')).status).toBe(401);
  });
  test('/v1/me diz o papel e a plataforma da chave', async () => {
    expect((await ctx.get('/v1/me', ctx.KEY.shopee)).body).toEqual({ role: 'esteira', platform: 'shopee' });
    expect((await ctx.get('/v1/me')).body).toEqual({ role: 'admin' });
  });
  test('chave revogada → 401', async () => {
    const me = await ctx.get('/v1/esteira-keys');
    const ml = me.body.keys.find((k: { platform: string }) => k.platform === 'ml');
    expect((await ctx.post(`/v1/esteira-keys/${ml.id}/revoke`, {})).status).toBe(200);
    expect((await ctx.get('/v1/me', ctx.KEY.ml)).status).toBe(401);
  });
  test('só o admin cria chave de esteira; a chave aparece uma vez e não é guardada em claro', async () => {
    expect((await ctx.post('/v1/esteira-keys', { platform: 'ml', name: 'x' }, ctx.KEY.shopee)).status).toBe(403);
    const r = await ctx.post('/v1/esteira-keys', { platform: 'ml', name: 'nova' });
    expect(r.status).toBe(201);
    expect(r.body.key).toMatch(/^fuco_ml_[A-Za-z0-9_-]{40,}$/);
    expect((await ctx.get('/v1/me', r.body.key)).body.platform).toBe('ml');
    const list = await ctx.get('/v1/esteira-keys');
    expect(JSON.stringify(list.body)).not.toContain(r.body.key);
  });
  test('nenhuma chave aparece nos logs', async () => {
    await ctx.get('/v1/me', ctx.KEY.shopee);
    await ctx.get('/v1/me', 'chave-errada-123');
    await ctx.post('/v1/esteira-keys', { platform: 'ml', name: 'log' });
    const all = ctx.logs.join('\n');
    expect(all.length).toBeGreaterThan(0);
    for (const k of [ctx.KEY.admin, ctx.KEY.shopee, 'chave-errada-123']) expect(all).not.toContain(k);
    expect(all).not.toMatch(/fuco_ml_/);
  });
});

describe('isolamento por esteira', () => {
  test('chave da esteira shopee não grava listing do ML', async () => {
    const id = await newProduct(ctx);
    const r = await ctx.post('/v1/listings', listing(id, FIX.ml[0]!), ctx.KEY.shopee);
    expect(r.status).toBe(422);
    expect(r.body.reason).toBe('wrong_platform');
    expect((await ctx.get(`/v1/products/${id}`)).body.listings).toEqual([]);
  });

  test('chave da esteira ml não lê listings da shopee', async () => {
    expect((await ctx.get('/v1/listings?platform=shopee', ctx.KEY.ml)).status).toBe(403);
  });

  test('chave da esteira só lista a própria plataforma', async () => {
    const id = await newProduct(ctx);
    expect((await ctx.post('/v1/listings', listing(id, FIX.shopee[0]!), ctx.KEY.shopee)).status).toBe(201);
    expect((await ctx.post('/v1/listings', listing(id, FIX.ml[0]!), ctx.KEY.ml)).status).toBe(201);
    const mine = await ctx.get('/v1/listings', ctx.KEY.ml);
    expect(mine.status).toBe(200);
    expect(mine.body.listings.map((l: { platform: string }) => l.platform)).toEqual(['ml']);
    const all = await ctx.get('/v1/listings');
    expect(all.body.listings).toHaveLength(2);
  });

  test('chave da esteira não manda plataforma diferente da sua no corpo', async () => {
    const id = await newProduct(ctx);
    const r = await ctx.post('/v1/listings', listing(id, FIX.ml[0]!, { platform: 'ml' }), ctx.KEY.shopee);
    expect(r.status).toBe(403);
  });

  test('admin precisa dizer a plataforma', async () => {
    const id = await newProduct(ctx);
    expect((await ctx.post('/v1/listings', listing(id, FIX.ml[0]!))).status).toBe(400);
    expect((await ctx.post('/v1/listings', listing(id, FIX.ml[0]!, { platform: 'ml', linkSource: 'manual' }))).status).toBe(201);
  });

  test('chave da esteira ml não grava preço em listing da shopee', async () => {
    const id = await newProduct(ctx);
    const l = await ctx.post('/v1/listings', listing(id, FIX.shopee[0]!), ctx.KEY.shopee);
    const r = await ctx.patch(`/v1/listings/${l.body.id}/price`, { priceCents: 100, originalPriceCents: null }, ctx.KEY.ml);
    expect(r.status).toBe(403);
  });

  test('chave da esteira ml não lê o listing da shopee pelo id', async () => {
    const id = await newProduct(ctx);
    const l = await ctx.post('/v1/listings', listing(id, FIX.shopee[0]!), ctx.KEY.shopee);
    expect((await ctx.get(`/v1/listings/${l.body.id}`, ctx.KEY.ml)).status).toBe(403);
    expect((await ctx.get(`/v1/listings/${l.body.id}`, ctx.KEY.shopee)).status).toBe(200);
  });

  test('GET /v1/products/:id com chave de esteira só mostra os listings dela', async () => {
    const id = await newProduct(ctx);
    await ctx.post('/v1/listings', listing(id, FIX.shopee[0]!), ctx.KEY.shopee);
    await ctx.post('/v1/listings', listing(id, FIX.ml[0]!), ctx.KEY.ml);
    const r = await ctx.get(`/v1/products/${id}`, ctx.KEY.shopee);
    expect(r.body.listings.map((l: { platform: string }) => l.platform)).toEqual(['shopee']);
  });

  test('esteira tiktok recusa qualquer link (regras não verificadas)', async () => {
    const id = await newProduct(ctx);
    const r = await ctx.post('/v1/listings', listing(id, FIX.shopee[0]!), ctx.KEY.tiktok);
    expect(r.status).toBe(422);
    expect(r.body.reason).toBe('wrong_platform');
  });
});
