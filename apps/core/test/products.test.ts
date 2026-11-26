import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { approvalPackages, media } from '../src/db/schema.js';
import { setupTestApp, type TestCtx } from './support/app.js';

let ctx: TestCtx;
beforeAll(async () => {
  ctx = await setupTestApp();
});
beforeEach(() => ctx.reset());
afterAll(() => ctx.close());

const body = (title: string) => ({ title, category: 'eletrônicos', researchReason: 'em alta na API de ofertas' });

describe('POST /v1/products', () => {
  test('cria com número de vitrine crescente', async () => {
    const a = await ctx.post('/v1/products', body('Fone Bluetooth'));
    const b = await ctx.post('/v1/products', body('Garrafa térmica'));
    expect(a.status).toBe(201);
    expect(a.body).toEqual({ id: expect.any(String), vitrineNumber: 1 });
    expect(b.body.vitrineNumber).toBe(2);
  });

  test('qualquer chave válida cria produto (produto não é de plataforma)', async () => {
    expect((await ctx.post('/v1/products', body('Luminária'), ctx.KEY.shopee)).status).toBe(201);
  });

  test('produto repetido em 30 dias', async () => {
    await ctx.post('/v1/products', body('Fone Bluetooth'));
    expect((await ctx.post('/v1/products', body('fone  bluetooth!'))).body.duplicateOf).toBeDefined();
  });

  // Review Focus 3: o mesmo produto pesquisado de novo com acento, caixa ou espaços diferentes.
  test.each(['fone  bluetooth!', 'FÓNE BLUETOOTH', '  Fone\tBluetooth  ', 'Fone-Bluetooth', 'fône bluetooth.'])(
    'reconhece "%s" como repetido e não cria outro',
    async (variant) => {
      const first = await ctx.post('/v1/products', body('Fone Bluetooth'));
      const again = await ctx.post('/v1/products', body(variant));
      expect(again.status).toBe(200);
      expect(again.body).toEqual({ id: first.body.id, vitrineNumber: 1, duplicateOf: first.body.id });
      const [row] = await ctx.db.execute<{ n: number }>(sql`select count(*)::int as n from products`);
      expect(row!.n).toBe(1);
    },
  );

  test('título diferente não é repetido', async () => {
    await ctx.post('/v1/products', body('Fone Bluetooth'));
    const r = await ctx.post('/v1/products', body('Fone Bluetooth Pro'));
    expect(r.status).toBe(201);
    expect(r.body.duplicateOf).toBeUndefined();
  });

  test('29 dias depois ainda é repetido; 31 dias depois vira produto novo', async () => {
    const first = await ctx.post('/v1/products', body('Fone Bluetooth'));
    await ctx.db.execute(sql`update products set last_worked_at = now() - interval '29 days'`);
    expect((await ctx.post('/v1/products', body('fone bluetooth'))).body.duplicateOf).toBe(first.body.id);
    await ctx.db.execute(sql`update products set last_worked_at = now() - interval '31 days'`);
    const r = await ctx.post('/v1/products', body('fone bluetooth'));
    expect(r.status).toBe(201);
    expect(r.body.id).not.toBe(first.body.id);
    expect(r.body.vitrineNumber).toBe(2);
  });

  test('duas criações simultâneas do mesmo título geram um produto só', async () => {
    const rs = await Promise.all([1, 2, 3, 4].map(() => ctx.post('/v1/products', body('Mop giratório'))));
    expect(new Set(rs.map((r) => r.body.id)).size).toBe(1);
    expect(rs.filter((r) => r.status === 201)).toHaveLength(1);
  });

  test.each([
    [{ title: '', category: 'x', researchReason: 'y' }],
    [{ title: '!!!', category: 'x', researchReason: 'y' }],
    [{ title: 'ok', category: 'x' }],
    [{ title: 'ok', category: 'x', researchReason: 'y', extra: 1 }],
  ])('corpo inválido → 400 (%j)', async (b) => {
    expect((await ctx.post('/v1/products', b)).status).toBe(400);
  });
});

describe('GET /v1/products/:id', () => {
  test('traz listings, mídia, criativos e o pacote atual', async () => {
    const { body: p } = await ctx.post('/v1/products', body('Fone Bluetooth'));
    const empty = await ctx.get(`/v1/products/${p.id}`);
    expect(empty.status).toBe(200);
    expect(empty.body).toMatchObject({
      id: p.id,
      vitrineNumber: 1,
      title: 'Fone Bluetooth',
      category: 'eletrônicos',
      researchReason: 'em alta na API de ofertas',
      status: 'researched',
      listings: [],
      media: [],
      creatives: [],
      currentPackage: null,
    });

    await ctx.db.insert(media).values({ productId: p.id, kind: 'photo', path: '/midia/x.jpg', sha256: 'a'.repeat(64) });
    await ctx.db.insert(approvalPackages).values([
      { productId: p.id, version: 1, status: 'rejected' },
      { productId: p.id, version: 2, status: 'pending' },
    ]);
    const full = await ctx.get(`/v1/products/${p.id}`);
    expect(full.body.media).toHaveLength(1);
    expect(full.body.currentPackage).toMatchObject({ version: 2, status: 'pending', items: [] });
  });

  test('id desconhecido → 404; id malformado → 400', async () => {
    expect((await ctx.get('/v1/products/00000000-0000-0000-0000-000000000000')).status).toBe(404);
    expect((await ctx.get('/v1/products/abc')).status).toBe(400);
  });
});
