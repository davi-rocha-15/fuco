// Pacote de aprovação (P11): abrir, decidir uma vez, versão velha, preço que mudou, prazo.
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { approvalPackages, listings, renderJobs } from '../src/db/schema.js';
import { setupTestApp, type TestCtx } from './support/app.js';
import { NOW, produtoPronto } from './support/package.js';

let ctx: TestCtx;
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

const abrir = async (productId: string) => ctx.post('/v1/packages', { productId });
const decidir = (id: string, version: number, decision: string, extra: object = {}) =>
  ctx.post(`/v1/packages/${id}/decision`, { version, decision, ...extra });

describe('POST /v1/packages', () => {
  test('abre pendente, v1, com prazo de 24 h e envio agendado', async () => {
    const { productId } = await produtoPronto(ctx);
    const r = await abrir(productId);
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ version: 1, status: 'pending' });
    const [row] = await ctx.db.select().from(approvalPackages).where(eq(approvalPackages.id, r.body.id));
    expect(row!.expiresAt!.getTime()).toBe(NOW.getTime() + 24 * 3_600_000);
    expect(row!.nextSendAt).toEqual(NOW);
    expect(row!.sentAt).toBeNull();
  });

  test('não abre com revisão reprovada', async () => {
    const { productId } = await produtoPronto(ctx, { captions: false });
    await ctx.post('/v1/captions', { productId, network: 'instagram', text: 'Tá por R$ 10,99. Feito com IA' }); // sem #publi
    const r = await abrir(productId);
    expect(r.status).toBe(422);
    expect(r.body.reason).toBe('review_failed');
  });

  test('não abre sem prévia 720p', async () => {
    const { productId } = await produtoPronto(ctx);
    await ctx.db.update(renderJobs).set({ previewMediaId: null }).where(eq(renderJobs.productId, productId));
    const r = await abrir(productId);
    expect(r.status).toBe(422);
    expect(r.body.reason).toBe('no_preview');
  });

  test('só admin abre e decide', async () => {
    const { productId } = await produtoPronto(ctx);
    expect((await ctx.post('/v1/packages', { productId }, ctx.KEY.shopee)).status).toBe(403);
    const r = await abrir(productId);
    expect((await ctx.post(`/v1/packages/${r.body.id}/decision`, { version: 1, decision: 'approve' }, ctx.KEY.shopee)).status).toBe(403);
  });

  test('abrir de novo cria a v2; decidir a v1 é recusado como pacote desatualizado', async () => {
    const { productId } = await produtoPronto(ctx);
    const a = await abrir(productId);
    const b = await abrir(productId);
    expect(b.body.version).toBe(2);
    const r = await decidir(a.body.id, 1, 'approve');
    expect(r.status).toBe(409);
    expect(r.body).toMatchObject({ reason: 'stale_package', message: 'pacote desatualizado' });
    const [row] = await ctx.db.select().from(approvalPackages).where(eq(approvalPackages.id, a.body.id));
    expect(row!.status).toBe('pending');
  });
});

describe('POST /v1/packages/:id/decision', () => {
  test('aprovar; clicar de novo é idempotente (200, sem mudar nada)', async () => {
    const { productId } = await produtoPronto(ctx);
    const { body: p } = await abrir(productId);
    const first = await decidir(p.id, 1, 'approve');
    expect(first).toMatchObject({ status: 200, body: { outcome: 'applied', status: 'approved' } });
    const [a] = await ctx.db.select().from(approvalPackages).where(eq(approvalPackages.id, p.id));
    ctx.clock.set(new Date(NOW.getTime() + 1000));
    const again = await decidir(p.id, 1, 'approve');
    expect(again).toMatchObject({ status: 200, body: { outcome: 'already', status: 'approved' } });
    const [b] = await ctx.db.select().from(approvalPackages).where(eq(approvalPackages.id, p.id));
    expect(b!.decidedAt).toEqual(a!.decidedAt);
  });

  test('dois cliques ao mesmo tempo: só um vale', async () => {
    const { productId } = await produtoPronto(ctx);
    const { body: p } = await abrir(productId);
    const rs = await Promise.all([decidir(p.id, 1, 'approve'), decidir(p.id, 1, 'approve'), decidir(p.id, 1, 'reject')]);
    expect(rs.filter((r) => r.body.outcome === 'applied')).toHaveLength(1);
    const [row] = await ctx.db.select().from(approvalPackages).where(eq(approvalPackages.id, p.id));
    expect(['approved', 'rejected']).toContain(row!.status);
    expect(rs.every((r) => r.body.status === row!.status)).toBe(true);
  });

  test('reprovar e pedir outro (regenerate) guardam o comentário; depois de decidido, outro botão não muda', async () => {
    const a = await produtoPronto(ctx);
    const p1 = (await abrir(a.productId)).body;
    expect((await decidir(p1.id, 1, 'reject', { comment: 'foto ruim' })).body.status).toBe('rejected');
    expect((await decidir(p1.id, 1, 'approve')).body).toMatchObject({ outcome: 'already', status: 'rejected' });
    const p2 = (await abrir(a.productId)).body;
    expect((await decidir(p2.id, 2, 'regenerate')).body.status).toBe('regenerate');
    const [row] = await ctx.db.select().from(approvalPackages).where(eq(approvalPackages.id, p1.id));
    expect(row).toMatchObject({ comment: 'foto ruim', decidedVia: 'api' });
  });

  test('decisão inválida: 400', async () => {
    const { productId } = await produtoPronto(ctx);
    const { body: p } = await abrir(productId);
    expect((await decidir(p.id, 1, 'talvez')).status).toBe(400);
  });

  test('aprovar não pula o Revisor: legenda ruim depois de aberto bloqueia', async () => {
    const { productId } = await produtoPronto(ctx);
    const { body: p } = await abrir(productId);
    await ctx.post('/v1/captions', { productId, network: 'instagram', text: 'Menor preço do Brasil! #publi Feito com IA' });
    const r = await decidir(p.id, 1, 'approve');
    expect(r.status).toBe(422);
    expect(r.body.reason).toBe('review_failed');
    expect(r.body.problems.map((x: any) => x.code)).toContain('forbidden_promise');
    const [row] = await ctx.db.select().from(approvalPackages).where(eq(approvalPackages.id, p.id));
    expect(row!.status).toBe('pending');
  });

  test('aprovar não pula o recheck: preço conferido há mais de 60 min bloqueia', async () => {
    const { productId, listingId } = await produtoPronto(ctx);
    const { body: p } = await abrir(productId);
    ctx.clock.set(new Date(NOW.getTime() + 40 * 60_000)); // recheck agora tem 70 min
    const r = await decidir(p.id, 1, 'approve');
    expect(r.status).toBe(422);
    expect(r.body.problems.map((x: any) => x.code)).toContain('price_stale');
    // recheck novo, mesmo preço: aprova
    await ctx.db.update(listings).set({ priceCheckedAt: new Date(NOW.getTime() + 40 * 60_000) }).where(eq(listings.id, listingId));
    ctx.clock.set(new Date(NOW.getTime() + 41 * 60_000));
    expect((await decidir(p.id, 1, 'approve')).body).toMatchObject({ outcome: 'applied', status: 'approved' });
  });

  test('preço mudou desde a abertura: volta como "preço mudou, reaprove" (continua pendente)', async () => {
    const { productId, listingId } = await produtoPronto(ctx);
    const { body: p } = await abrir(productId);
    await ctx.db.update(listings).set({ priceCents: 1299, priceCheckedAt: NOW }).where(eq(listings.id, listingId));
    const r = await decidir(p.id, 1, 'approve');
    expect(r.status).toBe(409);
    expect(r.body).toMatchObject({ reason: 'price_changed', message: 'preço mudou, reaprove' });
    const [row] = await ctx.db.select().from(approvalPackages).where(eq(approvalPackages.id, p.id));
    expect(row!.status).toBe('pending');
    // o vídeo ainda tem o preço velho: reaprovar sem re-render continua barrado pelo Revisor
    const again = await decidir(p.id, 1, 'approve');
    expect(again.status).toBe(422);
    expect(again.body.problems.map((x: any) => x.code)).toContain('price_mismatch');
  });

  test('pacote expirado: vira expired e não aprova', async () => {
    const { productId } = await produtoPronto(ctx);
    const { body: p } = await abrir(productId);
    ctx.clock.set(new Date(NOW.getTime() + 24 * 3_600_000 + 1));
    const r = await decidir(p.id, 1, 'approve');
    expect(r.status).toBe(409);
    expect(r.body.reason).toBe('expired');
    const [row] = await ctx.db.select().from(approvalPackages).where(eq(approvalPackages.id, p.id));
    expect(row!.status).toBe('expired');
    expect((await decidir(p.id, 1, 'approve')).body).toMatchObject({ outcome: 'already', status: 'expired' });
  });

  test('sweepExpired expira os pendentes vencidos e devolve quais', async () => {
    const a = await produtoPronto(ctx);
    const b = await produtoPronto(ctx, { title: 'Outro produto de teste' });
    const pa = (await abrir(a.productId)).body;
    ctx.clock.set(new Date(NOW.getTime() + 12 * 3_600_000));
    await ctx.db.update(listings).set({ priceCheckedAt: ctx.clock.now() }).where(eq(listings.id, b.listingId));
    const pb = (await abrir(b.productId)).body;
    ctx.clock.set(new Date(NOW.getTime() + 25 * 3_600_000));
    const expired = await ctx.app.approval.sweepExpired();
    expect(expired.map((x) => x.id)).toEqual([pa.id]);
    const [row] = await ctx.db.select().from(approvalPackages).where(eq(approvalPackages.id, pb.id));
    expect(row!.status).toBe('pending');
  });
});
