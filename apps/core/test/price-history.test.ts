// "DE" (preço cheio) pelo histórico próprio (P10b). A Shopee não dá preço cheio no productOfferV2
// (docs/integrations/shopee-affiliate.md): o DE só aparece com 5+ observações em 30 dias e o maior
// preço delas acima do atual. Sem histórico suficiente, sem DE. Preço cheio da plataforma vence.
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { listings, priceChecks } from '../src/db/schema.js';
import { originalFromHistory } from '../src/services/price-history.js';
import { FIX, newProduct, setupTestApp, type TestCtx } from './support/app.js';

const NOW = new Date('2026-11-27T12:00:00Z');
const day = (n: number) => new Date(NOW.getTime() - n * 86_400_000);
const obs = (pairs: [number, number][]) => pairs.map(([priceCents, d]) => ({ priceCents, checkedAt: day(d) }));

describe('originalFromHistory (regra pura)', () => {
  test('5 observações em 30 dias e o maior acima do atual → DE = o maior', () => {
    expect(originalFromHistory(obs([[1499, 20], [1299, 15], [1399, 10], [1199, 5], [1099, 0]]), 1099, NOW)).toBe(1499);
  });

  test('menos de 5 observações → sem DE', () => {
    expect(originalFromHistory(obs([[1499, 20], [1299, 15], [1399, 10], [1099, 0]]), 1099, NOW)).toBeNull();
  });

  test('observação com mais de 30 dias não conta (nem para o total, nem para o maior)', () => {
    expect(originalFromHistory(obs([[2999, 31], [1299, 15], [1399, 10], [1199, 5], [1099, 0]]), 1099, NOW)).toBeNull();
    expect(originalFromHistory(obs([[2999, 31], [1299, 29], [1399, 10], [1199, 5], [1150, 2], [1099, 0]]), 1099, NOW)).toBe(1399);
  });

  test('maior preço igual ao atual (ou abaixo) → sem DE', () => {
    expect(originalFromHistory(obs([[1099, 20], [1099, 15], [1099, 10], [999, 5], [1099, 0]]), 1099, NOW)).toBeNull();
  });
});

describe('PATCH /v1/listings/:id/price com histórico', () => {
  let ctx: TestCtx;
  beforeAll(async () => {
    ctx = await setupTestApp();
  });
  afterAll(async () => {
    await ctx.close();
  });
  beforeEach(async () => {
    await ctx.reset();
  });

  async function listing(history: [number, number][]) {
    const productId = await newProduct(ctx);
    const r = await ctx.post('/v1/listings', { productId, platform: 'shopee', affiliateUrl: FIX.shopee[0]!, linkSource: 'generated' });
    const listingId = r.body.id as string;
    // Histórico com datas reais (relativas a agora, pois o Core usa now() do banco).
    const now = Date.now();
    if (history.length) {
      await ctx.db.insert(priceChecks).values(history.map(([priceCents, d]) => ({ listingId, priceCents, checkedAt: new Date(now - d * 86_400_000) })));
    }
    return listingId;
  }

  test('4 rechecks antigos + o de agora = 5 → DE vem do histórico', async () => {
    const lid = await listing([[1499, 20], [1299, 15], [1399, 10], [1199, 5]]);
    const r = await ctx.patch(`/v1/listings/${lid}/price`, { priceCents: 1099, originalPriceCents: null }, ctx.KEY.shopee);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ priceCents: 1099, originalPriceCents: 1499 });
    // O histórico guarda o que a plataforma disse (sem DE); o DE derivado fica só na listing.
    const hist = await ctx.db.select().from(priceChecks).where(eq(priceChecks.listingId, lid));
    expect(hist.every((h) => h.originalPriceCents === null)).toBe(true);
  });

  test('histórico curto → sem DE; e o DE some quando o histórico deixa de bastar', async () => {
    const lid = await listing([[1499, 20], [1299, 15], [1399, 10]]);
    const r = await ctx.patch(`/v1/listings/${lid}/price`, { priceCents: 1099, originalPriceCents: null }, ctx.KEY.shopee);
    expect(r.body.originalPriceCents).toBeNull();
    await ctx.db.update(listings).set({ originalPriceCents: 1499 }).where(eq(listings.id, lid));
    const again = await ctx.patch(`/v1/listings/${lid}/price`, { priceCents: 1599, originalPriceCents: null }, ctx.KEY.shopee);
    // 5 observações, mas o maior (1599) não é maior que o atual.
    expect(again.body.originalPriceCents).toBeNull();
  });

  test('preço cheio da plataforma (ex.: ML, feed) vence o histórico', async () => {
    const lid = await listing([[1499, 20], [1299, 15], [1399, 10], [1199, 5]]);
    const r = await ctx.patch(`/v1/listings/${lid}/price`, { priceCents: 1099, originalPriceCents: 1990 }, ctx.KEY.shopee);
    expect(r.body.originalPriceCents).toBe(1990);
  });
});
