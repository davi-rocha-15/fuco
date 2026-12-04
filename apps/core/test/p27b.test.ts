// P27b: TikTok assistido "agora" (próximo item do canal, com recheck ≤ 60 min, vídeo + legenda + Postei/Pular) e
// aviso de fila vazia para amanhã, 1 vez por canal por dia.
import { createHash, randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { loadMediaRules } from '../src/extract/media.js';
import { approvalPackages, listings, media, publications, renderJobs, scheduleItems } from '../src/db/schema.js';
import { setFlag } from '../src/services/flags.js';
import { LINK } from './support/package.js';
import { setupTestApp, type TestCtx } from './support/app.js';

const ROOT = mkdtempSync(join(tmpdir(), 'fuco-p27b-'));
const notes: { text: string; buttons?: { text: string; data: string }[][] }[] = [];
const videos: { path: string; caption: string }[] = [];
const rechecks: string[] = [];

let ctx: TestCtx;
beforeAll(async () => {
  ctx = await setupTestApp({
    agentesNotify: () => async (text, buttons) => void notes.push({ text, ...(buttons ? { buttons } : {}) }),
    notifyVideo: () => async (path, caption) => void videos.push({ path, caption }),
    media: { root: ROOT, rules: loadMediaRules() },
    agentesPassos: {
      prepararProduto: async () => { throw new Error('não usado'); },
      enfileirar: async () => { throw new Error('não usado'); },
      recheck: async (productId: string) => {
        rechecks.push(productId);
        await ctx.db.update(listings).set({ priceCheckedAt: ctx.clock.now() }).where(eq(listings.productId, productId));
      },
    },
  });
});
afterAll(async () => { await ctx.close(); });
beforeEach(async () => {
  await ctx.reset();
  notes.length = 0; videos.length = 0; rechecks.length = 0;
});

const B = (day: string, hhmm: string) => new Date(`${day}T${hhmm}:00.000-03:00`);

async function aprovado(checkedAt: Date, category = 'casa') {
  const title = `Garrafa térmica inox ${randomBytes(2).toString('hex')}`;
  const productId = (await ctx.post('/v1/products', { title, category, researchReason: 'teste' })).body.id as string;
  const l = await ctx.post('/v1/listings', { productId, platform: 'shopee', affiliateUrl: LINK, linkSource: 'generated' });
  await ctx.db.update(listings).set({ priceCents: 3990, priceCheckedAt: checkedAt }).where(eq(listings.id, l.body.id));
  const path = `produtos/${productId}/video/v2.mp4`;
  mkdirSync(join(ROOT, 'produtos', productId, 'video'), { recursive: true });
  writeFileSync(join(ROOT, path), Buffer.from([0, 0, 0, 0x18]));
  const sha = createHash('sha256').update(randomBytes(8)).digest('hex');
  const [v] = await ctx.db.insert(media).values({ productId, kind: 'video', path, sha256: sha, origin: 'render', mimeType: 'video/mp4', sizeBytes: 4, durationMs: 30_000 }).returning({ id: media.id });
  await ctx.db.insert(renderJobs).values({ productId, status: 'done', finishedAt: checkedAt, mediaId: v!.id, props: {} });
  const snapshot = { listings: [{ id: l.body.id, platform: 'shopee', priceCents: 3990, priceCheckedAt: checkedAt.toISOString() }] };
  const [pkg] = await ctx.db.insert(approvalPackages).values({ productId, version: 1, status: 'approved', decidedAt: checkedAt, decidedVia: 'api', snapshot }).returning();
  return { productId, packageId: pkg!.id };
}

describe('publicar agora (TikTok assistido)', () => {
  test('manda já o próximo item: recheck (preço velho), vídeo + legenda pronta + Postei/Pular', async () => {
    await setFlag(ctx.db, 'canal_tiktok_manual', true);
    ctx.clock.set(B('2026-12-04', '16:40'));
    const p = await aprovado(B('2026-12-04', '09:00'));
    await ctx.app.agenda.planejarCanais();
    const [it] = await ctx.db.select().from(scheduleItems).where(eq(scheduleItems.channel, 'tiktok_manual'));
    expect(it).toMatchObject({ status: 'scheduled' });
    expect(it!.scheduledAt.getTime()).toBe(B('2026-12-04', '18:00').getTime());

    const r = await ctx.post('/v1/agenda/agora', { canal: 'tiktok_manual' });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ itemId: it!.id, desfecho: 'published' });
    expect(rechecks).toEqual([p.productId]);
    expect(videos).toHaveLength(1);
    const legenda = notes.at(-1)!;
    expect(legenda.text).toMatch(/Conferido hoje às 16:40\. Preço pode mudar\./);
    expect(legenda.text).toContain('Link na bio');
    expect(legenda.text).toContain('#publi');
    expect(legenda.buttons!.flat().map((b) => b.text)).toEqual(['✅ Postei', '⏭️ Pular']);
    const [pub] = await ctx.db.select().from(publications);
    expect(pub).toMatchObject({ channel: 'tiktok_manual', dryRun: false, manualStatus: 'enviado' });
    // nada mais na fila: nada a fazer
    expect((await ctx.post('/v1/agenda/agora', { canal: 'tiktok_manual' })).body).toMatchObject({ desfecho: 'nada' });
  });

  test('canal desligado ou silêncio: recusa; só admin', async () => {
    ctx.clock.set(B('2026-12-04', '16:40'));
    expect((await ctx.post('/v1/agenda/agora', { canal: 'tiktok_manual' })).body).toMatchObject({ reason: 'canal_desligado' });
    await setFlag(ctx.db, 'canal_tiktok_manual', true);
    ctx.clock.set(B('2026-12-04', '23:00'));
    expect((await ctx.post('/v1/agenda/agora', { canal: 'tiktok_manual' })).body).toMatchObject({ reason: 'janela_silencio' });
    expect((await ctx.post('/v1/agenda/agora', { canal: 'tiktok_manual' }, ctx.KEY.shopee)).status).toBe(403);
  });
});

describe('aviso de fila vazia', () => {
  test('canal ligado sem nada para amanhã: 1 aviso por dia, a partir das 19:00; canal com fila não avisa', async () => {
    await setFlag(ctx.db, 'canal_tiktok_manual', true);
    await setFlag(ctx.db, 'canal_whatsapp', true);
    ctx.clock.set(B('2026-12-04', '09:00'));
    // WhatsApp com 7 aprovados: 6 no dia, 1 fica na fila
    for (let i = 0; i < 7; i++) await aprovado(B('2026-12-04', '09:00'), ['casa', 'pets', 'cozinha', 'beleza', 'casa', 'pets', 'cozinha'][i]);
    await ctx.db.update(scheduleItems).set({ status: 'published' }).where(eq(scheduleItems.channel, 'tiktok_manual'));
    await ctx.app.agenda.planejarCanais();
    await ctx.db.update(scheduleItems).set({ status: 'published' }).where(eq(scheduleItems.channel, 'tiktok_manual'));
    expect(await ctx.app.agenda.avisarFilaVazia()).toEqual([]); // antes das 19:00
    ctx.clock.set(B('2026-12-04', '19:05'));
    expect(await ctx.app.agenda.avisarFilaVazia()).toEqual(['tiktok_manual']);
    expect(notes.at(-1)!.text).toMatch(/Fila do TikTok.*vazia amanhã/);
    ctx.clock.set(B('2026-12-04', '21:00'));
    expect(await ctx.app.agenda.avisarFilaVazia()).toEqual([]);
    ctx.clock.set(B('2026-12-05', '19:00'));
    expect(await ctx.app.agenda.avisarFilaVazia()).toEqual(['tiktok_manual']);
  });
});

describe('P27d: slot que falha tenta o próximo da fila', () => {
  test('preço mudou no 1º: o 2º da fila sai no MESMO horário; aviso com o motivo', async () => {
    await setFlag(ctx.db, 'canal_instagram_reels', true);
    ctx.clock.set(B('2026-12-04', '09:00'));
    const a = await aprovado(B('2026-12-04', '11:40'), 'casa');
    const b = await aprovado(B('2026-12-04', '11:40'), 'pets');
    const c = await aprovado(B('2026-12-04', '11:40'), 'cozinha');
    const d = await aprovado(B('2026-12-04', '11:40'), 'beleza');
    await ctx.app.agenda.planejarCanais(); // 3 com horário, 1 na fila
    const fila = (await ctx.db.select().from(scheduleItems).where(eq(scheduleItems.status, 'queued')));
    expect(fila).toHaveLength(1);
    const [primeiro] = (await ctx.db.select().from(scheduleItems).where(eq(scheduleItems.status, 'scheduled'))).sort((x, y) => x.scheduledAt.getTime() - y.scheduledAt.getTime());
    // o preço do 1º mudou desde a aprovação
    await ctx.db.update(listings).set({ priceCents: 4990 }).where(eq(listings.productId, primeiro!.productId!));
    ctx.clock.set(primeiro!.scheduledAt);
    const r = await ctx.app.agenda.despachar();
    expect(r).toMatchObject({ changed: 1, published: 1 });
    const [pub] = await ctx.db.select().from(publications);
    const [saiu] = await ctx.db.select().from(scheduleItems).where(eq(scheduleItems.id, pub!.scheduleItemId));
    expect(saiu!.id).toBe(fila[0]!.id);
    expect(saiu!.scheduledAt.getTime()).toBe(primeiro!.scheduledAt.getTime());
    expect(notes.some((n) => /Reels 12:00: .*não saiu \(preco_mudou\)\. Tentando o próximo da fila \(1\/3\)/.test(n.text))).toBe(true);
    expect(notes.some((n) => /✅ Reels 12:00: saiu/.test(n.text))).toBe(true);
    void [a, b, c, d];
  });

  test('3 tentativas falhando: slot perdido e aviso', async () => {
    await setFlag(ctx.db, 'canal_instagram_reels', true);
    ctx.clock.set(B('2026-12-04', '09:00'));
    const ps = [];
    for (let i = 0; i < 6; i++) ps.push(await aprovado(B('2026-12-04', '11:40'), ['casa', 'pets', 'cozinha', 'beleza', 'casa', 'pets'][i]));
    await ctx.app.agenda.planejarCanais();
    // todos com preço diferente do aprovado
    for (const p of ps) await ctx.db.update(listings).set({ priceCents: 4990 }).where(eq(listings.productId, p.productId));
    const [primeiro] = (await ctx.db.select().from(scheduleItems).where(eq(scheduleItems.status, 'scheduled'))).sort((x, y) => x.scheduledAt.getTime() - y.scheduledAt.getTime());
    ctx.clock.set(primeiro!.scheduledAt);
    const r = await ctx.app.agenda.despachar();
    expect(r).toMatchObject({ published: 0, changed: 4 });
    expect(notes.some((n) => /Tentei 3 da fila: slot perdido/.test(n.text))).toBe(true);
    expect(await ctx.db.select().from(scheduleItems).where(eq(scheduleItems.status, 'queued'))).toHaveLength(0);
  });
});
