// Limpeza de mídia (P10b): fica só o último render e a última prévia por produto (e plataforma);
// arquivo órfão sai; nada de produto com job ativo (queued/running) é tocado.
import { createHash, randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, readdir, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { creatives, media, renderJobs } from '../src/db/schema.js';
import { loadMediaRules } from '../src/extract/media.js';
import { cleanMedia } from '../src/media/cleanup.js';
import { newProduct, setupTestApp, type TestCtx } from './support/app.js';

let ctx: TestCtx;
let root: string;
const OLD = new Date('2026-11-01T10:00:00Z');

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'fuco-cleanup-'));
  ctx = await setupTestApp({ media: { root, rules: loadMediaRules() } });
});
afterAll(async () => {
  await ctx.close();
});
beforeEach(async () => {
  await ctx.reset();
  await rm(join(root, 'produtos'), { recursive: true, force: true });
});

/** Grava o arquivo (com mtime antigo) e devolve caminho e sha256. */
async function file(productId: string, dir: string, ext: string, old = true): Promise<{ path: string; sha256: string; size: number }> {
  const bytes = randomBytes(64);
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const path = `produtos/${productId}/${dir}/${sha256}${ext}`;
  await mkdir(join(root, 'produtos', productId, dir), { recursive: true });
  await writeFile(join(root, path), bytes);
  if (old) await utimes(join(root, path), OLD, OLD);
  return { path, sha256, size: bytes.length };
}

/** Um render pronto: vídeo + prévia + job done + criativo. */
async function render(productId: string, createdAt: Date, platform: 'shopee' | 'ml' | null = null) {
  const v = await file(productId, 'video', '.mp4');
  const p = await file(productId, 'video', '-720p.mp4');
  const base = { productId, origin: 'render' as const, mimeType: 'video/mp4', durationMs: 20_000, createdAt };
  const [vm] = await ctx.db.insert(media).values({ ...base, kind: 'video', path: v.path, sha256: v.sha256, sizeBytes: v.size }).returning();
  const [pm] = await ctx.db.insert(media).values({ ...base, kind: 'preview', path: p.path, sha256: p.sha256, sizeBytes: p.size }).returning();
  const [c] = await ctx.db.insert(creatives).values({ productId, kind: 'v2', platform, mediaId: vm!.id, status: 'ready' }).returning();
  await ctx.db.insert(renderJobs).values({ productId, platform, status: 'done', props: {}, mediaId: vm!.id, previewMediaId: pm!.id, creativeId: c!.id, createdAt, finishedAt: createdAt });
  return { video: vm!, preview: pm!, creative: c! };
}

const exists = async (path: string) => (await readdir(join(root, path, '..'))).includes(path.split('/').pop()!);

describe('cleanMedia', () => {
  test('fica só o último vídeo e a última prévia; os velhos saem (linha e arquivo); criativo velho vira discarded', async () => {
    const productId = await newProduct(ctx);
    const a = await render(productId, new Date('2026-11-20T10:00:00Z'));
    const b = await render(productId, new Date('2026-11-21T10:00:00Z'));
    const c = await render(productId, new Date('2026-11-22T10:00:00Z'));

    const r = await cleanMedia({ db: ctx.db, root }, { dryRun: false });
    expect(r.rows.map((x) => x.id).sort()).toEqual([a.video.id, a.preview.id, b.video.id, b.preview.id].sort());
    expect(r.bytes).toBe(4 * 64);

    const left = await ctx.db.select({ id: media.id }).from(media).where(eq(media.productId, productId));
    expect(left.map((x) => x.id).sort()).toEqual([c.video.id, c.preview.id].sort());
    for (const m of [a.video, a.preview, b.video, b.preview]) expect(await exists(m.path)).toBe(false);
    for (const m of [c.video, c.preview]) expect(await exists(m.path)).toBe(true);
    const [ca] = await ctx.db.select().from(creatives).where(eq(creatives.id, a.creative.id));
    expect(ca).toMatchObject({ mediaId: null, status: 'discarded' });
    const [cc] = await ctx.db.select().from(creatives).where(eq(creatives.id, c.creative.id));
    expect(cc).toMatchObject({ mediaId: c.video.id, status: 'ready' });
  });

  test('vídeo por plataforma: guarda o último de cada uma', async () => {
    const productId = await newProduct(ctx);
    const s1 = await render(productId, new Date('2026-11-20T10:00:00Z'), 'shopee');
    const m1 = await render(productId, new Date('2026-11-21T10:00:00Z'), 'ml');
    const s2 = await render(productId, new Date('2026-11-22T10:00:00Z'), 'shopee');
    const r = await cleanMedia({ db: ctx.db, root }, { dryRun: false });
    expect(r.rows.map((x) => x.id).sort()).toEqual([s1.video.id, s1.preview.id].sort());
    const left = (await ctx.db.select({ id: media.id }).from(media)).map((x) => x.id).sort();
    expect(left).toEqual([m1.video.id, m1.preview.id, s2.video.id, s2.preview.id].sort());
  });

  test('--dry-run: lista tudo e não apaga nada', async () => {
    const productId = await newProduct(ctx);
    const a = await render(productId, new Date('2026-11-20T10:00:00Z'));
    await render(productId, new Date('2026-11-21T10:00:00Z'));
    const orphan = await file(productId, 'video', '.mp4');
    const r = await cleanMedia({ db: ctx.db, root }, { dryRun: true });
    expect(r.dryRun).toBe(true);
    expect(r.rows).toHaveLength(2);
    expect(r.files.sort()).toEqual([a.video.path, a.preview.path, orphan.path].sort());
    expect(await ctx.db.select().from(media)).toHaveLength(4);
    expect(await exists(a.video.path)).toBe(true);
    expect(await exists(orphan.path)).toBe(true);
  });

  test('arquivo órfão (sem linha em media) sai; arquivo novo (< 15 min) fica', async () => {
    const productId = await newProduct(ctx);
    const c = await render(productId, new Date('2026-11-22T10:00:00Z'));
    const orphan = await file(productId, 'audio', '.wav');
    const fresh = await file(productId, 'video', '.mp4', false);
    const r = await cleanMedia({ db: ctx.db, root }, { dryRun: false });
    expect(r.rows).toEqual([]);
    expect(r.files).toEqual([orphan.path]);
    expect(await exists(orphan.path)).toBe(false);
    expect(await exists(fresh.path)).toBe(true);
    expect(await exists(c.video.path)).toBe(true);
  });

  test('NUNCA apaga arquivo de produto com job ativo (queued ou running)', async () => {
    for (const status of ['queued', 'running'] as const) {
      await ctx.reset();
      await rm(join(root, 'produtos'), { recursive: true, force: true });
      const productId = await newProduct(ctx);
      const a = await render(productId, new Date('2026-11-20T10:00:00Z'));
      await render(productId, new Date('2026-11-21T10:00:00Z'));
      // O worker já escreveu o mp4 novo, mas ainda não chamou /complete: sem linha em media.
      const inProgress = await file(productId, 'video', '.mp4');
      const photo = await file(productId, 'img', '.jpg');
      await ctx.db.insert(renderJobs).values({ productId, status, props: { imagePath: photo.path }, ...(status === 'running' ? { startedAt: new Date(), attempts: 1 } : {}) });

      const r = await cleanMedia({ db: ctx.db, root }, { dryRun: false });
      expect(r).toMatchObject({ rows: [], files: [], skippedProducts: [productId] });
      for (const p of [a.video.path, a.preview.path, inProgress.path, photo.path]) expect(await exists(p)).toBe(true);
      expect(await ctx.db.select().from(media)).toHaveLength(4);
    }
  });

  test('foto e áudio com linha em media não são tocados', async () => {
    const productId = await newProduct(ctx);
    const ph = await file(productId, 'img', '.jpg');
    await ctx.db.insert(media).values({ productId, kind: 'photo', path: ph.path, sha256: ph.sha256, origin: 'shopee_api', createdAt: OLD });
    const r = await cleanMedia({ db: ctx.db, root }, { dryRun: false });
    expect(r).toMatchObject({ rows: [], files: [] });
    expect(await exists(ph.path)).toBe(true);
  });
});

describe('POST /v1/media/cleanup', () => {
  test('só admin; dryRun padrão é true', async () => {
    const productId = await newProduct(ctx);
    await render(productId, new Date('2026-11-20T10:00:00Z'));
    await render(productId, new Date('2026-11-21T10:00:00Z'));
    expect((await ctx.post('/v1/media/cleanup', {}, ctx.KEY.shopee)).status).toBe(403);
    const r = await ctx.post('/v1/media/cleanup', {});
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ dryRun: true, bytes: 2 * 64 });
    expect(r.body.rows).toHaveLength(2);
    expect(await ctx.db.select().from(media)).toHaveLength(4);
    const d = await ctx.post('/v1/media/cleanup', { dryRun: false });
    expect(d.body).toMatchObject({ dryRun: false });
    expect(await ctx.db.select().from(media)).toHaveLength(2);
  });
});
