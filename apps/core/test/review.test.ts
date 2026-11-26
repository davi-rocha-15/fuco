// Revisor (P10): rotas POST /v1/captions e POST /v1/review/:productId, com o banco de teste.
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { captions, listings, renderJobs } from '../src/db/schema.js';
import { FIX, newProduct, setupTestApp, type TestCtx } from './support/app.js';

let ctx: TestCtx;
const NOW = new Date('2026-11-26T22:00:00.000Z');

beforeAll(async () => {
  ctx = await setupTestApp();
});
afterAll(async () => {
  await ctx.close();
});
beforeEach(async () => {
  await ctx.reset();
  ctx.clock.set(NOW);
});

const LINK = FIX.shopee[0]!;
const IG = 'Borrifador de vidro para azeite. Tá por R$ 10,99, conferido hoje. Fuçô? Link na bio. #publi Feito com IA';
const WA = `Borrifador de vidro para azeite. Tá por R$ 10,99. ${LINK} #publi`;

async function pacote(opts: { checkedAt?: Date; videoPrice?: number } = {}) {
  const productId = await newProduct(ctx);
  const l = await ctx.post('/v1/listings', { productId, platform: 'shopee', affiliateUrl: LINK, linkSource: 'generated' });
  expect(l.status).toBe(201);
  await ctx.db
    .update(listings)
    .set({ priceCents: 1099, originalPriceCents: null, priceCheckedAt: opts.checkedAt ?? new Date(NOW.getTime() - 30 * 60_000) })
    .where(eq(listings.id, l.body.id));
  await ctx.db.insert(renderJobs).values({
    productId,
    status: 'done',
    finishedAt: NOW,
    props: {
      hook: 'TÁ BARATO, HEIN?',
      title: 'Spray Borrifador Azeite Vinagre Vidro 100ml',
      benefits: ['Vidro 100 ml'],
      script: 'Fucei e achei. Tá por R$ 10,99 na Shopee. Fuçô? Link na bio.',
      priceCents: opts.videoPrice ?? 1099,
      originalPriceCents: null,
      checkedAt: NOW.toISOString(),
      vitrineNumber: 1,
      imagePath: 'x',
    },
  });
  return productId;
}

describe('POST /v1/captions', () => {
  test('guarda a legenda (has_publi, ai_label, hashtags pelo texto) e devolve os problemas dela', async () => {
    const productId = await pacote();
    const r = await ctx.post('/v1/captions', { productId, network: 'instagram', text: IG });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ ok: true, problems: [] });
    const [row] = await ctx.db.select().from(captions).where(eq(captions.id, r.body.id));
    expect(row).toMatchObject({ network: 'instagram', hasPubli: true, aiLabel: true, hashtags: ['publi'] });
  });

  test('legenda ruim: reprovada com motivos', async () => {
    const productId = await pacote();
    const r = await ctx.post('/v1/captions', { productId, network: 'instagram', text: 'Só hoje! Tá por R$ 9,99.' });
    expect(r.status).toBe(201);
    expect(r.body.ok).toBe(false);
    expect(r.body.problems.map((p: { code: string }) => p.code).sort()).toEqual(['forbidden_promise', 'missing_ai_label', 'missing_publi', 'price_mismatch']);
  });

  test('produto inexistente → 404; rede desconhecida → 400', async () => {
    expect((await ctx.post('/v1/captions', { productId: '00000000-0000-4000-8000-000000000000', network: 'instagram', text: 'x' })).status).toBe(404);
    const productId = await pacote();
    expect((await ctx.post('/v1/captions', { productId, network: 'orkut', text: 'x' })).status).toBe(400);
  });

  test('sem chave → 401', async () => {
    expect((await ctx.post('/v1/captions', { productId: 'x', network: 'instagram', text: 'x' }, null)).status).toBe(401);
  });
});

describe('POST /v1/review/:productId', () => {
  test('pacote completo → aprovado', async () => {
    const productId = await pacote();
    await ctx.post('/v1/captions', { productId, network: 'instagram', text: IG });
    await ctx.post('/v1/captions', { productId, network: 'whatsapp', text: WA });
    const r = await ctx.post(`/v1/review/${productId}`, {});
    expect(r).toEqual({ status: 200, body: { ok: true, problems: [] } });
  });

  test('vale a legenda MAIS RECENTE de cada rede', async () => {
    const productId = await pacote();
    await ctx.post('/v1/captions', { productId, network: 'instagram', text: 'sem nada' });
    await ctx.post('/v1/captions', { productId, network: 'instagram', text: IG });
    expect((await ctx.post(`/v1/review/${productId}`, {})).body.ok).toBe(true);
  });

  test('recheck com mais de 60 min → reprovado (price_stale)', async () => {
    const productId = await pacote({ checkedAt: new Date(NOW.getTime() - 61 * 60_000) });
    await ctx.post('/v1/captions', { productId, network: 'instagram', text: IG });
    const r = await ctx.post(`/v1/review/${productId}`, {});
    expect(r.body.ok).toBe(false);
    expect(r.body.problems).toEqual([expect.objectContaining({ code: 'price_stale', platform: 'shopee' })]);
  });

  test('vídeo com preço velho → reprovado (price_mismatch no vídeo)', async () => {
    const productId = await pacote({ videoPrice: 1299 });
    await ctx.post('/v1/captions', { productId, network: 'instagram', text: IG });
    const r = await ctx.post(`/v1/review/${productId}`, {});
    expect(r.body.problems).toEqual([expect.objectContaining({ code: 'price_mismatch', where: 'video', detail: 'R$ 12,99' })]);
  });

  test('chave de esteira do ML não vê a listing da Shopee (isolamento): só missing_listing', async () => {
    const productId = await pacote();
    const r = await ctx.post(`/v1/review/${productId}`, {}, ctx.KEY.ml);
    expect(r.status).toBe(200);
    expect(r.body.problems.map((p: { code: string }) => p.code)).toContain('missing_listing');
    expect(JSON.stringify(r.body)).not.toContain(LINK);
  });
});
