// P15b: fila de render do Story de oferta (kind = story) no Core.
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { creatives, listings, media, renderJobs } from '../src/db/schema.js';
import { loadMediaRules } from '../src/extract/media.js';
import { enqueueStory } from '../src/render/jobs.js';
import { FIX, newProduct, setupTestApp, type TestCtx } from './support/app.js';

const RULES = loadMediaRules();
let ctx: TestCtx;
let root: string;

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'fuco-story-core-'));
  ctx = await setupTestApp({ media: { root, rules: RULES } });
});
afterAll(async () => ctx.close());
beforeEach(async () => ctx.reset());

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 9, 9, 9]);
const deps = () => ({ db: ctx.db, root, rules: RULES, now: () => new Date() });

async function produto(o: { original?: number | null; checkedAt?: Date } = {}) {
  const productId = await newProduct(ctx, `Lanterna ${Math.random()}`);
  const l = await ctx.post('/v1/listings', { productId, platform: 'shopee', affiliateUrl: FIX.shopee[0], linkSource: 'generated', sourceUrl: 'https://shopee.com.br/product/1/2' });
  await ctx.db
    .update(listings)
    .set({ priceCents: 4990, originalPriceCents: o.original === undefined ? 8990 : o.original, priceCheckedAt: o.checkedAt ?? new Date(Date.now() - 5 * 60_000), title: 'Lanterna tática recarregável' })
    .where(eq(listings.id, l.body.id));
  const sha = createHash('sha256').update(JPEG).update(productId).digest('hex');
  const path = `produtos/${productId}/img/${sha}.jpg`;
  await mkdir(join(root, 'produtos', productId, 'img'), { recursive: true });
  await writeFile(join(root, path), JPEG);
  await ctx.db.insert(media).values({ productId, kind: 'photo', path, sha256: sha, sourceUrl: 'https://cf.shopee.com.br/file/x', origin: 'shopee_api', license: 'imagem do anúncio', mimeType: 'image/jpeg', sizeBytes: JPEG.length });
  return { productId, imagePath: path, listingId: l.body.id as string };
}

async function fakeMp4(productId: string) {
  const bytes = Buffer.from(`\0\0\0\x18ftypisom-story-${productId}`);
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const path = `produtos/${productId}/video/${sha256}.mp4`;
  await mkdir(join(root, 'produtos', productId, 'video'), { recursive: true });
  await writeFile(join(root, path), bytes);
  const pb = Buffer.from(`\0\0\0\x18ftypisom-story-720p-${productId}`);
  const psha = createHash('sha256').update(pb).digest('hex');
  const ppath = `produtos/${productId}/video/${psha}-720p.mp4`;
  await writeFile(join(root, ppath), pb);
  return { path, sha256, sizeBytes: bytes.length, durationMs: 7000, renderMs: 9000, audioMediaId: null, preview: { path: ppath, sha256: psha, sizeBytes: pb.length } };
}

describe('enqueueStory', () => {
  test('props do story: nome, POR, DE só se maior, número da vitrine, foto e item da agenda', async () => {
    const { productId, imagePath } = await produto();
    const j = await enqueueStory(deps(), { productId, scheduleItemId: null });
    const [row] = await ctx.db.select().from(renderJobs).where(eq(renderJobs.id, j.id));
    expect(row).toMatchObject({ kind: 'story', status: 'queued', platform: null });
    expect(row!.props).toMatchObject({ title: 'Lanterna tática recarregável', priceCents: 4990, originalPriceCents: 8990, imagePath, scheduleItemId: null });
    expect(row!.props).not.toHaveProperty('script');
  });

  test('DE ausente quando não existe ou não é maior que o POR', async () => {
    for (const original of [null, 4990]) {
      const { productId } = await produto({ original });
      const j = await enqueueStory(deps(), { productId, scheduleItemId: null });
      const [row] = await ctx.db.select().from(renderJobs).where(eq(renderJobs.id, j.id));
      expect((row!.props as { originalPriceCents: number | null }).originalPriceCents).toBeNull();
    }
  });

  test('preço conferido há mais de 60 min não renderiza (quem chama faz o recheck antes)', async () => {
    const { productId } = await produto({ checkedAt: new Date(Date.now() - 61 * 60_000) });
    await expect(enqueueStory(deps(), { productId, scheduleItemId: null })).rejects.toMatchObject({ reason: 'preco_velho' });
  });

  test('pedir de novo com o job na fila devolve o mesmo; não reaproveita job de v2', async () => {
    const { productId } = await produto();
    await ctx.post('/v1/render-jobs', { productId, script: 'Oi.' });
    const a = await enqueueStory(deps(), { productId, scheduleItemId: null });
    const b = await enqueueStory(deps(), { productId, scheduleItemId: null });
    expect(b).toMatchObject({ id: a.id, reused: true });
    const v2 = await ctx.post('/v1/render-jobs', { productId, script: 'Oi.' });
    expect(v2.body.jobs[0].id).not.toBe(a.id);
  });
});

describe('claim e complete do story', () => {
  test('claim entrega kind=story; complete grava o criativo story', async () => {
    const { productId } = await produto();
    await enqueueStory(deps(), { productId, scheduleItemId: null });
    const c = await ctx.post('/v1/render-jobs/claim', {});
    expect(c.body).toMatchObject({ kind: 'story', productId, input: { priceCents: 4990 } });
    const done = await ctx.post(`/v1/render-jobs/${c.body.id}/complete`, await fakeMp4(productId));
    expect(done.status).toBe(200);
    const [cr] = await ctx.db.select().from(creatives).where(eq(creatives.productId, productId));
    expect(cr).toMatchObject({ kind: 'story', status: 'ready', priceSnapshotCents: 4990 });
  });

  test('story na fila com o recheck vencido (> 60 min) vira failed preco_velho no claim e não renderiza', async () => {
    const { productId } = await produto();
    const j = await enqueueStory(deps(), { productId, scheduleItemId: null });
    await ctx.db.update(renderJobs).set({ props: { ...(await ctx.db.select().from(renderJobs).where(eq(renderJobs.id, j.id)))[0]!.props as object, checkedAt: new Date(Date.now() - 61 * 60_000).toISOString() } }).where(eq(renderJobs.id, j.id));
    expect((await ctx.post('/v1/render-jobs/claim', {})).status).toBe(204);
    const [row] = await ctx.db.select().from(renderJobs).where(and(eq(renderJobs.id, j.id)));
    expect(row).toMatchObject({ status: 'failed', error: 'preco_velho' });
  });
});
