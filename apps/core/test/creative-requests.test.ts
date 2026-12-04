// P11b: "Pedir outro" registra um pedido de novo criativo (produto, pacote de origem, data). Não renderiza nada; P12/P13 consomem.
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { approvalPackages, creativeRequests, renderJobs } from '../src/db/schema.js';
import { setupTestApp, type TestCtx } from './support/app.js';
import { NOW, produtoPronto } from './support/package.js';

let ctx: TestCtx;
beforeAll(async () => { ctx = await setupTestApp(); });
afterAll(async () => { await ctx.close(); });
beforeEach(async () => { await ctx.reset(); ctx.clock.set(NOW); });

const abrir = (productId: string) => ctx.post('/v1/packages', { productId });
const decidir = (id: string, version: number, decision: string) => ctx.post(`/v1/packages/${id}/decision`, { version, decision });

describe('pedir outro gera um pedido de novo criativo', () => {
  test('regenerate registra produto, pacote de origem e data; aparece em GET /v1/creative-requests', async () => {
    const { productId } = await produtoPronto(ctx);
    const p = (await abrir(productId)).body;
    const jobsAntes = await ctx.db.select().from(renderJobs);
    expect((await decidir(p.id, 1, 'regenerate')).body).toMatchObject({ outcome: 'applied', status: 'regenerate' });
    const r = await ctx.get('/v1/creative-requests');
    expect(r.status).toBe(200);
    expect(r.body.requests).toEqual([
      { id: expect.any(String), productId, productTitle: 'Spray Borrifador Azeite Vinagre Vidro 100ml', sourcePackageId: p.id, sourceVersion: 1, status: 'open', createdAt: NOW.toISOString() },
    ]);
    expect(await ctx.db.select().from(renderJobs)).toHaveLength(jobsAntes.length); // não renderiza nada agora
  });

  test('clique repetido e cliques simultâneos não duplicam o pedido', async () => {
    const { productId } = await produtoPronto(ctx);
    const p = (await abrir(productId)).body;
    await Promise.all([decidir(p.id, 1, 'regenerate'), decidir(p.id, 1, 'regenerate'), decidir(p.id, 1, 'regenerate')]);
    expect((await decidir(p.id, 1, 'regenerate')).body.outcome).toBe('already');
    expect(await ctx.db.select().from(creativeRequests)).toHaveLength(1);
  });

  test('aprovar e reprovar não geram pedido; um pedido por pacote (índice único)', async () => {
    const { productId } = await produtoPronto(ctx);
    const p1 = (await abrir(productId)).body;
    await decidir(p1.id, 1, 'reject');
    const p2 = (await abrir(productId)).body;
    await decidir(p2.id, 2, 'approve');
    expect(await ctx.db.select().from(creativeRequests)).toHaveLength(0);
    await ctx.db.insert(creativeRequests).values({ productId, sourcePackageId: p1.id });
    await expect(ctx.db.insert(creativeRequests).values({ productId, sourcePackageId: p1.id })).rejects.toThrow();
  });

  test('só pedidos abertos por padrão; ?status=all traz todos; qualquer chave autenticada lê', async () => {
    const { productId } = await produtoPronto(ctx);
    const p = (await abrir(productId)).body;
    await decidir(p.id, 1, 'regenerate');
    await ctx.db.update(creativeRequests).set({ status: 'done' }).where(eq(creativeRequests.sourcePackageId, p.id));
    expect((await ctx.get('/v1/creative-requests')).body.requests).toEqual([]);
    expect((await ctx.get('/v1/creative-requests?status=all')).body.requests).toHaveLength(1);
    expect((await ctx.get('/v1/creative-requests', ctx.KEY.shopee)).status).toBe(200);
    expect((await ctx.get('/v1/creative-requests?status=xx')).status).toBe(400);
  });

  test('o Telegram (mesmo decide) também gera: pedido nasce da decisão, não da rota', async () => {
    const { productId } = await produtoPronto(ctx);
    const p = (await abrir(productId)).body;
    await ctx.app.approval.decide(p.id, { decision: 'regenerate', via: 'telegram' });
    const [row] = await ctx.db.select().from(creativeRequests);
    expect(row).toMatchObject({ productId, sourcePackageId: p.id, status: 'open' });
    expect((await ctx.db.select().from(approvalPackages).where(eq(approvalPackages.id, p.id)))[0]!.status).toBe('regenerate');
  });
});
