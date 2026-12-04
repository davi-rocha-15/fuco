// P15b: stories automáticos na agenda. Render do StoryOferta perto do horário (preço ≤ 60 min), publicação só com
// o vídeo deste item e o preço igual ao do vídeo; teto compartilhado com os Reels; erro de conta pausa e avisa.
import { createHash, randomBytes } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { loadAgendaConfig, type AgendaConfig } from '../src/agenda/config.js';
import { createAgendaService, dryRunPublisher, type PublishPayload, type Publisher } from '../src/agenda/service.js';
import { CanalIndisponivel } from '../src/channels/erros.js';
import { approvalPackages, listings, media, publications, renderJobs, scheduleItems } from '../src/db/schema.js';
import { getFlags, setFlag } from '../src/services/flags.js';
import { LINK, NOW } from './support/package.js';
import { setupTestApp, type TestCtx } from './support/app.js';

let ctx: TestCtx;
beforeAll(async () => { ctx = await setupTestApp(); });
afterAll(async () => { await ctx.close(); });
beforeEach(async () => { await ctx.reset(); ctx.clock.set(NOW); });

const CFG = loadAgendaConfig();
const B = (day: string, hhmm: string) => new Date(`${day}T${hhmm}:00.000-03:00`);
const sha = () => createHash('sha256').update(randomBytes(8)).digest('hex');

interface Fake { clock: Date; rechecks: string[]; notes: string[]; published: PublishPayload[]; enfileirados: { productId: string; itemId: string | null; checkedAt: Date | null }[] }

/** Agenda com publicador REAL (não dry-run) de stories de mentira e um "render" que conclui na hora. */
function agenda(o: { cfg?: AgendaConfig; recheck?: (pid: string, f: Fake) => Promise<void>; stories?: Publisher; render?: boolean } = {}) {
  const f: Fake = { clock: NOW, rechecks: [], notes: [], published: [], enfileirados: [] };
  const recheck = o.recheck ?? (async (pid: string) => void (await ctx.db.update(listings).set({ priceCheckedAt: f.clock }).where(eq(listings.productId, pid))));
  const real: Publisher = o.stories ?? { dryRun: false, async publish(p) { f.published.push(p); return { externalId: `M${f.published.length}` }; } };
  const svc = createAgendaService({
    db: ctx.db,
    cfg: o.cfg ?? CFG,
    now: () => f.clock,
    recheck: async (pid) => { f.rechecks.push(pid); await recheck(pid, f); },
    publishers: { whatsapp: dryRunPublisher(), instagram_reels: dryRunPublisher(), instagram_stories: real, tiktok: dryRunPublisher(), youtube_shorts: dryRunPublisher(), tiktok_manual: dryRunPublisher() },
    enqueueStory: async (productId, itemId) => {
      const [l] = await ctx.db.select().from(listings).where(eq(listings.productId, productId));
      f.enfileirados.push({ productId, itemId, checkedAt: l!.priceCheckedAt });
      const props = { title: 't', priceCents: l!.priceCents, originalPriceCents: null, checkedAt: l!.priceCheckedAt!.toISOString(), vitrineNumber: 1, imagePath: 'x', scheduleItemId: itemId };
      if (o.render === false) {
        const [j] = await ctx.db.insert(renderJobs).values({ productId, kind: 'story', props }).returning({ id: renderJobs.id });
        return { id: j!.id };
      }
      const [m] = await ctx.db.insert(media).values({ productId, kind: 'video', path: `produtos/${productId}/video/story-${itemId}.mp4`, sha256: sha(), origin: 'render', mimeType: 'video/mp4', sizeBytes: 900, durationMs: 7000 }).returning({ id: media.id });
      const [j] = await ctx.db.insert(renderJobs).values({ productId, kind: 'story', status: 'done', finishedAt: f.clock, mediaId: m!.id, props }).returning({ id: renderJobs.id });
      return { id: j!.id };
    },
    storyRenderAntecedenciaMin: 40,
    notify: async (t) => void f.notes.push(t),
    log: () => {},
  });
  return { svc, f };
}

async function ligarStories() {
  await setFlag(ctx.db, 'instagram_1o_story', true);
  expect((await ctx.put('/v1/flags/canal_instagram_stories', { enabled: true })).status).toBe(200);
}

/** Produto aprovado (R$ 10,99 conferido em `checkedAt`), com foto e vídeo v2 (o story não pode usar nenhum dos dois). */
async function aprovado(checkedAt: Date) {
  const r = await ctx.post('/v1/products', { title: `Produto ${randomBytes(3).toString('hex')}`, category: 'casa', researchReason: 'teste' });
  const productId = r.body.id as string;
  const l = await ctx.post('/v1/listings', { productId, platform: 'shopee', affiliateUrl: LINK, linkSource: 'generated' });
  await ctx.db.update(listings).set({ priceCents: 1099, priceCheckedAt: checkedAt }).where(eq(listings.id, l.body.id));
  await ctx.db.insert(media).values({ productId, kind: 'photo', path: `produtos/${productId}/foto.jpg`, sha256: sha(), origin: 'shopee_api', mimeType: 'image/jpeg', sizeBytes: 1000 });
  const [v] = await ctx.db.insert(media).values({ productId, kind: 'video', path: `produtos/${productId}/video/v2.mp4`, sha256: sha(), origin: 'render', mimeType: 'video/mp4', sizeBytes: 1000, durationMs: 30_000 }).returning({ id: media.id });
  await ctx.db.insert(renderJobs).values({ productId, status: 'done', finishedAt: NOW, mediaId: v!.id, props: {} });
  const snapshot = { listings: [{ id: l.body.id, platform: 'shopee', priceCents: 1099, priceCheckedAt: checkedAt.toISOString() }] };
  const [pkg] = await ctx.db.insert(approvalPackages).values({ productId, version: 1, status: 'approved', decidedAt: NOW, decidedVia: 'api', snapshot }).returning();
  return { productId, listingId: l.body.id as string, packageId: pkg!.id };
}

const story = async (packageId: string) => (await ctx.db.select().from(scheduleItems).where(and(eq(scheduleItems.packageId, packageId), eq(scheduleItems.channel, 'instagram_stories'))))[0]!;

describe('stories na agenda', () => {
  test('render só perto do horário (≤ 40 min antes), com preço conferido há ≤ 60 min; publica o vídeo do story, sem legenda', async () => {
    const { svc, f } = agenda();
    await ligarStories();
    f.clock = B('2026-11-27', '07:00');
    const p = await aprovado(B('2026-11-27', '06:00'));
    await svc.planejar(p.packageId);
    const it = await story(p.packageId);
    expect(it.scheduledAt).toEqual(B('2026-11-27', '09:00'));
    f.clock = B('2026-11-27', '08:00'); // 60 min antes: ainda não renderiza
    await svc.despachar();
    expect(f.enfileirados).toEqual([]);
    f.clock = B('2026-11-27', '08:25'); // 35 min antes: preço de 06:00 (> 60 min) → recheck, depois render
    await svc.despachar();
    expect(f.rechecks).toEqual([p.productId]);
    expect(f.enfileirados).toEqual([{ productId: p.productId, itemId: it.id, checkedAt: B('2026-11-27', '08:25') }]);
    await svc.despachar(); // não pede outro render para o mesmo item
    expect(f.enfileirados).toHaveLength(1);
    f.clock = B('2026-11-27', '09:00'); // conferido às 08:25 (35 min): vale sem novo recheck
    expect(await svc.despachar()).toMatchObject({ published: 1 });
    expect(f.published[0]).toMatchObject({ canal: 'instagram_stories', texto: '', midia: { tipo: 'video', caminho: `produtos/${p.productId}/video/story-${it.id}.mp4` } });
    expect(await story(p.packageId)).toMatchObject({ status: 'published' });
    const [pub] = await ctx.db.select().from(publications);
    expect(pub).toMatchObject({ channel: 'instagram_stories', dryRun: false, externalId: 'M1' });
  });

  test('recheck velho não publica: na hora do story o recheck falha → skipped, nada sai', async () => {
    let falhar = false;
    const { svc, f } = agenda({
      recheck: async (pid, ff) => {
        if (falhar) throw new Error('shopee fora');
        await ctx.db.update(listings).set({ priceCheckedAt: ff.clock }).where(eq(listings.productId, pid));
      },
    });
    await ligarStories();
    f.clock = B('2026-11-27', '07:00');
    const p = await aprovado(B('2026-11-27', '06:00'));
    await svc.planejar(p.packageId);
    f.clock = B('2026-11-27', '08:21');
    await svc.despachar(); // renderizado com o preço de 08:21
    falhar = true;
    // o despacho atrasou: às 09:25 a conferência de 08:21 já passou de 60 min e o recheck falha
    f.clock = B('2026-11-27', '09:25');
    expect(await svc.despachar()).toMatchObject({ published: 0, skipped: 1 });
    expect(await story(p.packageId)).toMatchObject({ status: 'skipped', reason: 'recheck_falhou:erro' });
    expect(f.published).toEqual([]);
  });

  test('sem o vídeo do story pronto (render atrasado) → skipped story_sem_render; nunca cai na foto nem no v2', async () => {
    const { svc, f } = agenda({ render: false });
    await ligarStories();
    f.clock = B('2026-11-27', '08:30');
    const p = await aprovado(B('2026-11-27', '08:30'));
    await svc.planejar(p.packageId);
    await svc.despachar();
    f.clock = B('2026-11-27', '09:00');
    expect(await svc.despachar()).toMatchObject({ skipped: 1 });
    expect(await story(p.packageId)).toMatchObject({ status: 'skipped', reason: 'story_sem_render' });
    expect(f.published).toEqual([]);
  });

  test('preço do vídeo diferente do conferido na hora → não publica (story_preco_diferente)', async () => {
    const { svc, f } = agenda();
    await ligarStories();
    f.clock = B('2026-11-27', '08:30');
    const p = await aprovado(B('2026-11-27', '08:30'));
    await svc.planejar(p.packageId);
    await svc.despachar();
    // o vídeo saiu com outro preço (ex.: DE mudou entre o render e a publicação)
    await ctx.db.update(renderJobs).set({ props: sql`jsonb_set(${renderJobs.props}, '{originalPriceCents}', '1999')` }).where(eq(renderJobs.kind, 'story'));
    f.clock = B('2026-11-27', '09:00');
    expect(await svc.despachar()).toMatchObject({ skipped: 1 });
    expect(await story(p.packageId)).toMatchObject({ status: 'skipped', reason: 'story_preco_diferente' });
  });

  test('limite compartilhado com os Reels: teto "instagram" cheio no dia → o story não ganha horário', async () => {
    const cfg: AgendaConfig = { ...CFG, tetosCompartilhados: [{ nome: 'instagram', canais: ['instagram_reels', 'instagram_stories'], tetoDiario: 1 }] };
    const { svc, f } = agenda({ cfg });
    await setFlag(ctx.db, 'instagram_1o_reel', true);
    await setFlag(ctx.db, 'canal_instagram_reels', true);
    await ligarStories();
    f.clock = B('2026-11-27', '07:00');
    const a = await aprovado(B('2026-11-27', '07:00'));
    await svc.planejar(a.packageId); // story 09:00 ocupa o único lugar do teto compartilhado
    const b = await aprovado(B('2026-11-27', '07:00'));
    await svc.planejar(b.packageId);
    const doB = await ctx.db.select().from(scheduleItems).where(eq(scheduleItems.packageId, b.packageId));
    expect(doB.map((i) => i.status).sort()).toEqual(['queued', 'queued']); // nem Reel nem story do B no dia
  });

  test('erro de token/permissão/limite no story → failed, canal pausa e avisa no Telegram com Retomar', async () => {
    const { svc, f } = agenda({ stories: { dryRun: false, async publish() { throw new CanalIndisponivel('limite: 50/50 publicações em 24 h'); } } });
    await ligarStories();
    f.clock = B('2026-11-27', '08:30');
    const p = await aprovado(B('2026-11-27', '08:30'));
    await svc.planejar(p.packageId);
    await svc.despachar();
    f.clock = B('2026-11-27', '09:00');
    expect(await svc.despachar()).toMatchObject({ failed: 1 });
    expect(await story(p.packageId)).toMatchObject({ status: 'failed' });
    expect((await getFlags(ctx.db)).canal_instagram_stories).toBe(false);
    expect(f.notes.at(-1)).toMatch(/Stories pausado sozinho: limite/);
  });

  test('canal de stories só liga pela API depois do 1º story aprovado no Telegram', async () => {
    expect((await ctx.put('/v1/flags/canal_instagram_stories', { enabled: true })).body).toMatchObject({ reason: 'primeiro_story_pelo_telegram' });
    expect((await ctx.put('/v1/flags/instagram_1o_story', { enabled: true })).body).toMatchObject({ reason: 'so_pelo_telegram' });
    expect((await ctx.post('/v1/channels/instagram_stories/retomar', {})).body).toMatchObject({ reason: 'primeiro_story_pelo_telegram' });
    expect(await ctx.app.canaisCallback('canal:instagram_stories:retomar')).toMatch(/1º story/);
  });
});
