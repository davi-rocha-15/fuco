// Fila de render do V2 (Task P09) no Core: enfileirar, pegar (1 por vez), concluir, falhar.
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { creatives, listings, media, renderJobs } from '../src/db/schema.js';
import { loadMediaRules } from '../src/extract/media.js';
import { defaultScript } from '../src/render/jobs.js';
import { newProduct, setupTestApp, type TestCtx, FIX } from './support/app.js';

const RULES = loadMediaRules();
let ctx: TestCtx;
let root: string;
const unloads: number[] = [];

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'fuco-render-core-'));
  ctx = await setupTestApp({
    media: { root, rules: RULES },
    tts: {
      async synthesize() {
        throw new Error('não usado');
      },
      async unload() {
        unloads.push(Date.now());
        return { unloaded: 'kokoro' };
      },
    },
  });
});
afterAll(async () => ctx.close());
beforeEach(async () => {
  await ctx.reset();
  unloads.length = 0;
});

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);

/** Produto com listing Shopee (preço conferido) e 1 foto no disco. */
async function produtoPronto(opts: { price?: number; original?: number | null; host?: string; checkedAt?: Date } = {}) {
  const productId = await newProduct(ctx, `Mini processador ${Math.random()}`);
  const l = await ctx.post('/v1/listings', {
    productId,
    platform: 'shopee',
    affiliateUrl: FIX.shopee[0],
    linkSource: 'generated',
    sourceUrl: 'https://shopee.com.br/product/1/2',
  });
  expect(l.status).toBe(201);
  await ctx.db
    .update(listings)
    .set({
      priceCents: opts.price ?? 7990,
      originalPriceCents: opts.original === undefined ? 12990 : opts.original,
      priceCheckedAt: opts.checkedAt ?? new Date('2026-11-26T17:02:00Z'),
      title: 'Mini processador 3 em 1',
    })
    .where(eq(listings.id, l.body.id));
  const sha = createHash('sha256').update(JPEG).update(productId).digest('hex');
  const path = `produtos/${productId}/img/${sha}.jpg`;
  await mkdir(join(root, 'produtos', productId, 'img'), { recursive: true });
  await writeFile(join(root, path), JPEG);
  await ctx.db.insert(media).values({
    productId,
    kind: 'photo',
    path,
    sha256: sha,
    sourceUrl: `https://${opts.host ?? 'cf.shopee.com.br'}/file/abc`,
    origin: 'shopee_api',
    license: 'imagem do anúncio, uso afiliado',
    mimeType: 'image/jpeg',
    sizeBytes: JPEG.length,
  });
  return { productId, listingId: l.body.id as string, imagePath: path };
}

async function fakeMp4(productId: string, seed = 'x') {
  const bytes = Buffer.from(`\0\0\0\x18ftypisom-${seed}`);
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const path = `produtos/${productId}/video/${sha256}.mp4`;
  await mkdir(join(root, 'produtos', productId, 'video'), { recursive: true });
  await writeFile(join(root, path), bytes);
  const pb = Buffer.from(`\0\0\0\x18ftypisom-720p-${seed}`);
  const psha = createHash('sha256').update(pb).digest('hex');
  const ppath = `produtos/${productId}/video/${psha}-720p.mp4`;
  await writeFile(join(root, ppath), pb);
  const preview = { path: ppath, sha256: psha, sizeBytes: pb.length };
  return { path, sha256, sizeBytes: bytes.length, durationMs: 28_500, renderMs: 31_000, audioMediaId: null, preview };
}

describe('POST /v1/render-jobs', () => {
  test('enfileira 1 job com as props do vídeo (centavos, hora do recheck, foto validada)', async () => {
    const { productId, imagePath } = await produtoPronto();
    const r = await ctx.post('/v1/render-jobs', { productId, script: 'Fucei e achei. Fuçô? Link na bio.' });
    expect(r.status).toBe(201);
    expect(r.body.jobs).toHaveLength(1);
    const job = r.body.jobs[0];
    expect(job).toMatchObject({ status: 'queued', platform: null, reused: false });
    const [row] = await ctx.db.select().from(renderJobs).where(eq(renderJobs.id, job.id));
    expect(row!.props).toMatchObject({
      title: 'Mini processador 3 em 1',
      priceCents: 7990,
      originalPriceCents: 12990,
      checkedAt: '2026-11-26T17:02:00.000Z',
      imagePath,
      script: 'Fucei e achei. Fuçô? Link na bio.',
      hook: 'ACHADINHO DO DIA',
      benefits: [],
    });
  });

  test('DE ≤ POR não vai para o vídeo (originalPriceCents = null)', async () => {
    const { productId } = await produtoPronto({ price: 7990, original: 7990 });
    const r = await ctx.post('/v1/render-jobs', { productId, script: 'Oi.' });
    const [row] = await ctx.db.select().from(renderJobs).where(eq(renderJobs.id, r.body.jobs[0].id));
    expect((row!.props as { originalPriceCents: unknown }).originalPriceCents).toBeNull();
  });

  test('falha com imagem de host não permitido', async () => {
    const { productId } = await produtoPronto({ host: 'evil.example.com' });
    const r = await ctx.post('/v1/render-jobs', { productId, script: 'Oi.' });
    expect(r.status).toBe(422);
    expect(r.body.reason).toBe('image_host_not_allowed');
    expect(await ctx.db.select().from(renderJobs)).toHaveLength(0);
  });

  test('sem foto, sem preço conferido ou produto inexistente: recusa clara', async () => {
    const p = await newProduct(ctx);
    expect((await ctx.post('/v1/render-jobs', { productId: p, script: 'Oi.' })).body.reason).toBe('price_not_checked');
    const { productId } = await produtoPronto();
    await ctx.db.delete(media).where(eq(media.productId, productId));
    expect((await ctx.post('/v1/render-jobs', { productId, script: 'Oi.' })).body.reason).toBe('image_missing');
    const r = await ctx.post('/v1/render-jobs', { productId: '00000000-0000-4000-8000-000000000000', script: 'Oi.' });
    expect(r.status).toBe(404);
  });

  test('benefits com 4 itens é recusado', async () => {
    const { productId } = await produtoPronto();
    const r = await ctx.post('/v1/render-jobs', { productId, script: 'Oi.', benefits: ['a', 'b', 'c', 'd'] });
    expect(r.status).toBe(400);
  });

  test('sem roteiro, usa o roteiro padrão (com o fecho da marca)', async () => {
    const { productId } = await produtoPronto();
    const r = await ctx.post('/v1/render-jobs', { productId });
    const [row] = await ctx.db.select().from(renderJobs).where(eq(renderJobs.id, r.body.jobs[0].id));
    const script = (row!.props as { script: string }).script;
    expect(script).toContain('R$ 79,90');
    expect(script).toContain('R$ 129,90');
    expect(script.endsWith('Fuçô? Link na bio.')).toBe(true);
    expect(defaultScript({ hook: 'ACHADINHO DO DIA', title: 'X', priceCents: 990, originalPriceCents: null })).not.toContain('De R$');
  });

  test('pedir de novo com job na fila é idempotente', async () => {
    const { productId } = await produtoPronto();
    const a = await ctx.post('/v1/render-jobs', { productId, script: 'Oi.' });
    const b = await ctx.post('/v1/render-jobs', { productId, script: 'Oi.' });
    expect(b.status).toBe(200);
    expect(b.body.jobs[0]).toMatchObject({ id: a.body.jobs[0].id, reused: true });
  });

  test('preços diferentes entre plataformas geram 2 jobs; iguais, 1', async () => {
    const { productId } = await produtoPronto();
    const ml = await ctx.post('/v1/listings', { productId, platform: 'ml', affiliateUrl: FIX.ml[0], linkSource: 'manual' });
    expect(ml.status).toBe(201);
    await ctx.db
      .update(listings)
      .set({ priceCents: 8490, originalPriceCents: null, priceCheckedAt: new Date('2026-11-26T17:10:00Z') })
      .where(eq(listings.id, ml.body.id));
    const r = await ctx.post('/v1/render-jobs', { productId, script: 'Oi.' });
    expect(r.body.jobs.map((j: { platform: string }) => j.platform).sort()).toEqual(['ml', 'shopee']);

    const { productId: p2 } = await produtoPronto({ original: null });
    const ml2 = await ctx.post('/v1/listings', { productId: p2, platform: 'ml', affiliateUrl: FIX.ml[0], linkSource: 'manual' });
    await ctx.db
      .update(listings)
      .set({ priceCents: 7990, originalPriceCents: null, priceCheckedAt: new Date('2026-11-26T16:00:00Z') })
      .where(eq(listings.id, ml2.body.id));
    const r2 = await ctx.post('/v1/render-jobs', { productId: p2, script: 'Oi.' });
    expect(r2.body.jobs).toHaveLength(1);
    expect(r2.body.jobs[0].platform).toBeNull();
    // um vídeo para os dois: mostra a conferência mais antiga (a mais conservadora)
    const [row] = await ctx.db.select().from(renderJobs).where(eq(renderJobs.id, r2.body.jobs[0].id));
    expect((row!.props as { checkedAt: string }).checkedAt).toBe('2026-11-26T16:00:00.000Z');
  });
});

describe('claim / complete / fail (só admin: o render-worker)', () => {
  test('a fila nunca entrega 2 jobs ao mesmo tempo, nem com claims simultâneos', async () => {
    for (let i = 0; i < 3; i++) {
      const { productId } = await produtoPronto();
      await ctx.post('/v1/render-jobs', { productId, script: 'Oi.' });
    }
    const claims = await Promise.all([1, 2, 3, 4].map(() => ctx.post('/v1/render-jobs/claim', {})));
    expect(claims.filter((c) => c.status === 200)).toHaveLength(1);
    expect(claims.filter((c) => c.status === 204)).toHaveLength(3);
    const running = await ctx.db.select().from(renderJobs).where(eq(renderJobs.status, 'running'));
    expect(running).toHaveLength(1);
    // o índice único do banco também barra um segundo "running"
    const [queued] = await ctx.db.select().from(renderJobs).where(eq(renderJobs.status, 'queued'));
    await expect(ctx.db.update(renderJobs).set({ status: 'running' }).where(eq(renderJobs.id, queued!.id))).rejects.toThrow();
  });

  test('claim devolve o job com a foto; complete grava media (origin=render) e o criativo v2', async () => {
    const { productId, imagePath } = await produtoPronto();
    await ctx.post('/v1/render-jobs', { productId, script: 'Oi.' });
    const c = await ctx.post('/v1/render-jobs/claim', {});
    expect(c.status).toBe(200);
    expect(c.body).toMatchObject({ productId, attempts: 1, input: { imagePath, priceCents: 7990 } });
    const mp4 = await fakeMp4(productId);
    const done = await ctx.post(`/v1/render-jobs/${c.body.id}/complete`, mp4);
    expect(done.status).toBe(200);
    const [m] = await ctx.db.select().from(media).where(and(eq(media.productId, productId), eq(media.kind, 'video')));
    expect(m).toMatchObject({ origin: 'render', path: mp4.path, sha256: mp4.sha256, mimeType: 'video/mp4', durationMs: 28_500 });
    const [cr] = await ctx.db.select().from(creatives).where(eq(creatives.productId, productId));
    expect(cr).toMatchObject({ kind: 'v2', status: 'ready', mediaId: m!.id, priceSnapshotCents: 7990 });
    const [pv] = await ctx.db.select().from(media).where(and(eq(media.productId, productId), eq(media.kind, 'preview')));
    expect(pv).toMatchObject({ origin: 'render', path: mp4.preview.path, sha256: mp4.preview.sha256, mimeType: 'video/mp4', durationMs: 28_500 });
    const job = await ctx.get(`/v1/render-jobs/${c.body.id}`);
    expect(job.body).toMatchObject({ status: 'done', mediaId: m!.id, previewMediaId: pv!.id, renderMs: 31_000 });
    // e a fila libera o próximo
    expect((await ctx.post('/v1/render-jobs/claim', {})).status).toBe(204);
  });

  test('re-render com o mesmo MP4 não duplica media nem criativo', async () => {
    const { productId } = await produtoPronto();
    const ids: string[] = [];
    for (let i = 0; i < 2; i++) {
      await ctx.post('/v1/render-jobs', { productId, script: 'Oi.' });
      const c = await ctx.post('/v1/render-jobs/claim', {});
      const r = await ctx.post(`/v1/render-jobs/${c.body.id}/complete`, await fakeMp4(productId));
      ids.push(r.body.creativeId);
    }
    expect(ids[0]).toBe(ids[1]);
    expect(await ctx.db.select().from(creatives).where(eq(creatives.productId, productId))).toHaveLength(1);
    expect(await ctx.db.select().from(media).where(and(eq(media.productId, productId), eq(media.kind, 'video')))).toHaveLength(1);
  });

  test('complete recusa caminho fora do padrão ou sha que não bate com o arquivo', async () => {
    const { productId } = await produtoPronto();
    await ctx.post('/v1/render-jobs', { productId, script: 'Oi.' });
    const c = await ctx.post('/v1/render-jobs/claim', {});
    const mp4 = await fakeMp4(productId);
    expect((await ctx.post(`/v1/render-jobs/${c.body.id}/complete`, { ...mp4, path: `produtos/${productId}/../x.mp4` })).status).toBe(400);
    const wrong = await ctx.post(`/v1/render-jobs/${c.body.id}/complete`, {
      ...mp4,
      sha256: 'f'.repeat(64),
      path: `produtos/${productId}/video/${'f'.repeat(64)}.mp4`,
    });
    expect(wrong.status).toBe(422);
    expect(wrong.body.reason).toBe('video_file_missing');
  });

  test('prévia: obrigatória, < 50 MB e com o arquivo conferido', async () => {
    const { productId } = await produtoPronto();
    await ctx.post('/v1/render-jobs', { productId, script: 'Oi.' });
    const c = await ctx.post('/v1/render-jobs/claim', {});
    const mp4 = await fakeMp4(productId);
    const { preview, ...semPrevia } = mp4;
    expect((await ctx.post(`/v1/render-jobs/${c.body.id}/complete`, semPrevia)).status).toBe(400);
    const grande = { ...mp4, preview: { ...preview, sizeBytes: 50 * 1024 * 1024 } };
    expect((await ctx.post(`/v1/render-jobs/${c.body.id}/complete`, grande)).status).toBe(400);
    const errada = { ...mp4, preview: { ...preview, sha256: 'e'.repeat(64), path: `produtos/${productId}/video/${'e'.repeat(64)}-720p.mp4` } };
    const r = await ctx.post(`/v1/render-jobs/${c.body.id}/complete`, errada);
    expect(r.status).toBe(422);
    expect(r.body.reason).toBe('preview_file_missing');
    expect((await ctx.post(`/v1/render-jobs/${c.body.id}/complete`, mp4)).status).toBe(200);
  });

  test('preview_too_large não volta para a fila', async () => {
    const { productId } = await produtoPronto();
    await ctx.post('/v1/render-jobs', { productId, script: 'Oi.' });
    const c = await ctx.post('/v1/render-jobs/claim', {});
    expect((await ctx.post(`/v1/render-jobs/${c.body.id}/fail`, { reason: 'preview_too_large' })).body.status).toBe('failed');
  });

  test('falha volta para a fila 1 vez; na segunda, failed', async () => {
    const { productId } = await produtoPronto();
    await ctx.post('/v1/render-jobs', { productId, script: 'Oi.' });
    const c1 = await ctx.post('/v1/render-jobs/claim', {});
    expect((await ctx.post(`/v1/render-jobs/${c1.body.id}/fail`, { reason: 'render_failed' })).body.status).toBe('queued');
    const c2 = await ctx.post('/v1/render-jobs/claim', {});
    expect(c2.body.attempts).toBe(2);
    expect((await ctx.post(`/v1/render-jobs/${c2.body.id}/fail`, { reason: 'render_failed' })).body.status).toBe('failed');
    expect((await ctx.get(`/v1/render-jobs/${c2.body.id}`)).body).toMatchObject({ status: 'failed', error: 'render_failed' });
  });

  test('fila FIFO: sai na ordem em que entrou e anda depois de uma falha (P10)', async () => {
    const ids: string[] = [];
    for (let i = 0; i < 3; i++) {
      const { productId } = await produtoPronto();
      const r = await ctx.post('/v1/render-jobs', { productId, script: `Roteiro ${i}.` });
      ids.push(r.body.jobs[0].id);
    }
    // Ordem de chegada explícita (a mesma transação poderia dar o mesmo now()).
    for (const [i, id] of ids.entries()) {
      await ctx.db.update(renderJobs).set({ createdAt: new Date(Date.UTC(2026, 10, 26, 12, 0, i)) }).where(eq(renderJobs.id, id));
    }
    const claim = async () => (await ctx.post('/v1/render-jobs/claim', {})).body as { id: string; attempts: number } | null;
    const [a, b, c] = ids;

    // 1º: A. Falha que dá para repetir → A volta para a fila no MESMO lugar (é o mais antigo).
    expect(await claim()).toMatchObject({ id: a, attempts: 1 });
    expect((await ctx.post(`/v1/render-jobs/${a}/fail`, { reason: 'render_failed' })).body.status).toBe('queued');
    expect(await claim()).toMatchObject({ id: a, attempts: 2 });
    // Segunda falha: A sai da fila e a fila anda para B, não trava.
    expect((await ctx.post(`/v1/render-jobs/${a}/fail`, { reason: 'render_failed' })).body.status).toBe('failed');
    expect(await claim()).toMatchObject({ id: b, attempts: 1 });
    // Falha permanente em B: não volta; a fila anda para C.
    expect((await ctx.post(`/v1/render-jobs/${b}/fail`, { reason: 'invalid_props' })).body.status).toBe('failed');
    expect(await claim()).toMatchObject({ id: c, attempts: 1 });
    expect((await ctx.post(`/v1/render-jobs/${c}/fail`, { reason: 'invalid_props' })).body.status).toBe('failed');
    // Fila vazia.
    expect((await ctx.post('/v1/render-jobs/claim', {})).status).toBe(204);
  });

  test('job preso em running além do timeout volta para a fila', async () => {
    const { productId } = await produtoPronto();
    await ctx.post('/v1/render-jobs', { productId, script: 'Oi.' });
    const c = await ctx.post('/v1/render-jobs/claim', {});
    await ctx.db.update(renderJobs).set({ startedAt: new Date(Date.now() - 11 * 60_000) }).where(eq(renderJobs.id, c.body.id));
    const again = await ctx.post('/v1/render-jobs/claim', {});
    expect(again.status).toBe(200);
    expect(again.body).toMatchObject({ id: c.body.id, attempts: 2 });
  });

  test('chave de esteira não pega nem conclui job', async () => {
    expect((await ctx.post('/v1/render-jobs/claim', {}, ctx.KEY.shopee)).status).toBe(403);
  });

  test('POST /v1/tts/unload pede ao TTS para soltar o modelo (só admin)', async () => {
    expect((await ctx.post('/v1/tts/unload', {}, ctx.KEY.shopee)).status).toBe(403);
    const r = await ctx.post('/v1/tts/unload', {});
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ unloaded: 'kokoro' });
    expect(unloads).toHaveLength(1);
  });
});
