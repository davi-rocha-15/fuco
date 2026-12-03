// P24: Shorts e TikTok assistido pela agenda (recheck ≤ 60 min antes de sair), 1º Short só com aprovação no
// Telegram (prévia), pausa por token/cota com aviso, e os botões Postei / Pular do TikTok assistido.
import { createHash, randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { YoutubeError, type VideoMeta, type YoutubeClient } from '../src/channels/youtube-api.js';
import { loadMediaRules } from '../src/extract/media.js';
import { approvalPackages, listings, media, publications, renderJobs, scheduleItems } from '../src/db/schema.js';
import { getFlags, setFlag } from '../src/services/flags.js';
import { LINK, NOW } from './support/package.js';
import { setupTestApp, type TestCtx } from './support/app.js';

const ROOT = mkdtempSync(join(tmpdir(), 'fuco-p24-'));
const VITRINE = 'https://fuco-vitrine.exemplo.workers.dev';
const yt = { enviados: [] as { meta: VideoMeta; bytes: number }[], erro: null as Error | null };
const client: YoutubeClient = {
  async enviarVideo(meta, bytes) {
    if (yt.erro) throw yt.erro;
    yt.enviados.push({ meta, bytes: bytes.length });
    return { id: `VID${yt.enviados.length}`, channelId: 'UCfuco' };
  },
};
const notes: { text: string; buttons?: { text: string; data: string }[][] }[] = [];
const videos: { path: string; caption: string }[] = [];
const rechecks: string[] = [];
let recheckFalha = false;

let ctx: TestCtx;
beforeAll(async () => {
  ctx = await setupTestApp({
    youtube: { client, channelId: 'UCfuco' },
    vitrineUrl: VITRINE,
    agentesNotify: () => async (text, buttons) => void notes.push({ text, ...(buttons ? { buttons } : {}) }),
    notifyVideo: () => async (path, caption) => void videos.push({ path, caption }),
    media: { root: ROOT, rules: loadMediaRules() },
    agentesPassos: {
      prepararProduto: async () => { throw new Error('não usado'); },
      enfileirar: async () => { throw new Error('não usado'); },
      recheck: async (productId: string) => {
        rechecks.push(productId);
        if (recheckFalha) throw new Error('shopee fora');
        await ctx.db.update(listings).set({ priceCheckedAt: ctx.clock.now() }).where(eq(listings.productId, productId));
      },
    },
  });
});
afterAll(async () => { await ctx.close(); });
beforeEach(async () => {
  await ctx.reset();
  ctx.clock.set(NOW);
  yt.enviados = []; yt.erro = null; notes.length = 0; videos.length = 0; rechecks.length = 0; recheckFalha = false;
});

const B = (day: string, hhmm: string) => new Date(`${day}T${hhmm}:00.000-03:00`);

/** Produto aprovado com vídeo v2 de 30 s no disco, preço conferido em `checkedAt`. */
async function aprovado(o: { checkedAt?: Date; durationMs?: number } = {}) {
  const title = `Garrafa térmica inox ${randomBytes(2).toString('hex')}`;
  const r = await ctx.post('/v1/products', { title, category: 'casa', researchReason: 'teste' });
  const productId = r.body.id as string;
  const l = await ctx.post('/v1/listings', { productId, platform: 'shopee', affiliateUrl: LINK, linkSource: 'generated' });
  const checkedAt = o.checkedAt ?? NOW;
  await ctx.db.update(listings).set({ priceCents: 3990, priceCheckedAt: checkedAt }).where(eq(listings.id, l.body.id));
  const path = `produtos/${productId}/video/v2.mp4`;
  mkdirSync(join(ROOT, 'produtos', productId, 'video'), { recursive: true });
  writeFileSync(join(ROOT, path), Buffer.from([0, 0, 0, 0x18]));
  const sha = createHash('sha256').update(randomBytes(8)).digest('hex');
  const [v] = await ctx.db.insert(media).values({ productId, kind: 'video', path, sha256: sha, origin: 'render', mimeType: 'video/mp4', sizeBytes: 4, durationMs: o.durationMs ?? 30_000 }).returning({ id: media.id });
  await ctx.db.insert(renderJobs).values({ productId, status: 'done', finishedAt: NOW, mediaId: v!.id, props: {} });
  const snapshot = { listings: [{ id: l.body.id, platform: 'shopee', priceCents: 3990, priceCheckedAt: checkedAt.toISOString() }] };
  const [pkg] = await ctx.db.insert(approvalPackages).values({ productId, version: 1, status: 'approved', decidedAt: NOW, decidedVia: 'api', snapshot }).returning();
  return { productId, packageId: pkg!.id, title };
}

async function ligarShorts() {
  await setFlag(ctx.db, 'youtube_1o_short', true);
  await setFlag(ctx.db, 'canal_youtube_shorts', true);
}

/** Agenda o item do canal e leva o relógio até o horário dele; devolve o resultado do despacho. */
async function noHorario(packageId: string, canal: 'youtube_shorts' | 'tiktok_manual') {
  await ctx.app.agenda.planejar(packageId);
  const [it] = await ctx.db.select().from(scheduleItems).where(and(eq(scheduleItems.packageId, packageId), eq(scheduleItems.channel, canal)));
  expect(it?.status).toBe('scheduled');
  ctx.clock.set(it!.scheduledAt);
  return ctx.app.agenda.despachar();
}

describe('1º Short: prévia no Telegram → botão → publica → liga o canal', () => {
  test('a prévia manda o vídeo, título e descrição e pergunta; nada sobe antes do botão', async () => {
    const { productId } = await aprovado();
    const r = await ctx.post('/v1/channels/youtube_shorts/previa', { productId });
    expect(r.status).toBe(200);
    expect(videos).toHaveLength(1);
    const q = notes.at(-1)!;
    expect(q.text).toContain('Publicar o 1º Short?');
    expect(q.text).toContain('#publi');
    expect(q.text).toContain('Feito com IA');
    expect(q.buttons?.[0]?.[0]?.data).toBe(`yt:1:${productId}`);
    expect(yt.enviados).toHaveLength(0);
    expect((await getFlags(ctx.db)).canal_youtube_shorts).toBe(false);
  });

  test('o botão publica (com recheck se passou de 60 min), liga as flags e avisa com o link', async () => {
    const { productId } = await aprovado({ checkedAt: new Date(NOW.getTime() - 2 * 3600_000) });
    expect(await ctx.app.canaisCallback(`yt:1:${productId}`)).toMatch(/Publicando/);
    await ctx.app.youtubePrimeiro.aguardar();
    expect(rechecks).toContain(productId);
    expect(yt.enviados).toHaveLength(1);
    expect(yt.enviados[0]!.meta.status.containsSyntheticMedia).toBe(true);
    expect(yt.enviados[0]!.meta.snippet.description).toContain(VITRINE);
    const f = await getFlags(ctx.db);
    expect(f.youtube_1o_short).toBe(true);
    expect(f.canal_youtube_shorts).toBe(true);
    expect(notes.at(-1)!.text).toContain('https://www.youtube.com/shorts/VID1');
    expect(await ctx.app.canaisCallback(`yt:1:${productId}`)).toMatch(/já foi publicado/);
  });

  test('retomar Shorts sem o 1º Short aprovado não liga', async () => {
    expect(await ctx.app.canaisCallback('canal:youtube_shorts:retomar')).toMatch(/1º Short/);
    expect((await ctx.post('/v1/channels/youtube_shorts/retomar', {})).status).toBe(403);
  });
});

describe('Shorts pela agenda', () => {
  test('sai no horário com o recheck de agora na descrição e o link da vitrine', async () => {
    await ligarShorts();
    const { packageId } = await aprovado({ checkedAt: new Date(NOW.getTime() - 3 * 3600_000) });
    const r = await noHorario(packageId, 'youtube_shorts');
    expect(r.published).toBe(1);
    const hora = new Intl.DateTimeFormat('en-GB', { timeZone: 'America/Bahia', hour: '2-digit', minute: '2-digit', hour12: false }).format(ctx.clock.now());
    expect(yt.enviados[0]!.meta.snippet.description).toContain(`Conferido hoje às ${hora}. Preço pode mudar.`);
    const [p] = await ctx.db.select().from(publications);
    expect(p).toMatchObject({ channel: 'youtube_shorts', dryRun: false, externalId: 'VID1', manualStatus: null });
  });

  test('token expirado: item falha, canal pausa e sai 1 aviso no Telegram com Retomar', async () => {
    await ligarShorts();
    yt.erro = new YoutubeError('token', 'token', 400, 'invalid_grant', 'Token has been expired or revoked.');
    const { packageId } = await aprovado();
    const r = await noHorario(packageId, 'youtube_shorts');
    expect(r.failed).toBe(1);
    expect((await getFlags(ctx.db)).canal_youtube_shorts).toBe(false);
    const aviso = notes.find((n) => n.text.includes('Shorts pausado'));
    expect(aviso?.buttons?.[0]?.[0]?.data).toBe('canal:youtube_shorts:retomar');
  });

  test('cota da API: canal pausa e avisa', async () => {
    await ligarShorts();
    yt.erro = new YoutubeError('upload', 'cota', 403, 'quotaExceeded', 'quota');
    const { packageId } = await aprovado();
    await noHorario(packageId, 'youtube_shorts');
    expect((await getFlags(ctx.db)).canal_youtube_shorts).toBe(false);
    expect(notes.some((n) => n.text.includes('Shorts pausado') && n.text.includes('cota'))).toBe(true);
  });

  test('vídeo acima de 60 s não sobe (item pulado)', async () => {
    await ligarShorts();
    const { packageId } = await aprovado({ durationMs: 75_000 });
    const r = await noHorario(packageId, 'youtube_shorts');
    expect(r.skipped).toBe(1);
    expect(yt.enviados).toHaveLength(0);
  });

  test('2 Shorts por dia, FIFO: o 3º aprovado fica na fila para o dia seguinte', async () => {
    await ligarShorts();
    ctx.clock.set(B('2026-11-27', '09:00'));
    const a = await aprovado();
    const b = await aprovado();
    const c = await aprovado();
    for (const x of [a, b, c]) await ctx.app.agenda.planejar(x.packageId);
    const st = async (id: string) => (await ctx.db.select().from(scheduleItems).where(and(eq(scheduleItems.packageId, id), eq(scheduleItems.channel, 'youtube_shorts'))))[0]!;
    expect((await st(a.packageId)).status).toBe('scheduled');
    expect((await st(b.packageId)).status).toBe('scheduled');
    expect((await st(c.packageId)).status).toBe('queued');
  });
});

describe('TikTok assistido', () => {
  test('no horário: recheck antes, depois vídeo + legenda com Postei/Pular; publicação "enviado"', async () => {
    await setFlag(ctx.db, 'canal_tiktok_manual', true);
    const { packageId, productId } = await aprovado({ checkedAt: new Date(NOW.getTime() - 2 * 3600_000) });
    const r = await noHorario(packageId, 'tiktok_manual');
    expect(r.published).toBe(1);
    expect(rechecks).toEqual([productId]);
    expect(videos).toHaveLength(1);
    const msg = notes.at(-1)!;
    expect(msg.text).toContain('Link na bio');
    expect(msg.text).toContain('#publi');
    expect(msg.text).toContain('Feito com IA');
    const [p] = await ctx.db.select().from(publications);
    expect(p).toMatchObject({ channel: 'tiktok_manual', manualStatus: 'enviado' });
    expect(msg.buttons).toEqual([[{ text: '✅ Postei', data: `tk:ok:${p!.id}` }, { text: '⏭️ Pular', data: `tk:pula:${p!.id}` }]]);

    ctx.clock.set(new Date(ctx.clock.now().getTime() + 10 * 60_000));
    expect(await ctx.app.canaisCallback(`tk:ok:${p!.id}`)).toMatch(/Postado/);
    const [p2] = await ctx.db.select().from(publications);
    expect(p2).toMatchObject({ manualStatus: 'postado' });
    expect(p2!.manualAt).not.toBeNull();
    expect(await ctx.app.canaisCallback(`tk:pula:${p!.id}`)).toMatch(/Já marcado/);
  });

  test('Pular marca pulado', async () => {
    await setFlag(ctx.db, 'canal_tiktok_manual', true);
    const { packageId } = await aprovado();
    await noHorario(packageId, 'tiktok_manual');
    const [p] = await ctx.db.select().from(publications);
    expect(await ctx.app.canaisCallback(`tk:pula:${p!.id}`)).toMatch(/Pulado/);
    expect((await ctx.db.select().from(publications))[0]).toMatchObject({ manualStatus: 'pulado' });
  });

  test('sem recheck (falhou) não manda nada ao Telegram', async () => {
    await setFlag(ctx.db, 'canal_tiktok_manual', true);
    recheckFalha = true;
    const { packageId } = await aprovado({ checkedAt: new Date(NOW.getTime() - 2 * 3600_000) });
    const r = await noHorario(packageId, 'tiktok_manual');
    expect(r.skipped).toBe(1);
    expect(videos).toHaveLength(0);
    expect(notes.filter((n) => n.text.includes('#publi'))).toHaveLength(0);
    expect(await ctx.db.select().from(publications)).toHaveLength(0);
  });
});

describe('travas das flags', () => {
  test('youtube_1o_short só liga pelo Telegram; canal_youtube_shorts só depois do 1º Short', async () => {
    expect((await ctx.put('/v1/flags/youtube_1o_short', { enabled: true })).status).toBe(403);
    expect((await ctx.put('/v1/flags/canal_youtube_shorts', { enabled: true })).status).toBe(403);
    await setFlag(ctx.db, 'youtube_1o_short', true);
    expect((await ctx.put('/v1/flags/canal_youtube_shorts', { enabled: true })).status).toBe(200);
    expect((await ctx.put('/v1/flags/canal_tiktok_manual', { enabled: true })).status).toBe(200);
  });
});
