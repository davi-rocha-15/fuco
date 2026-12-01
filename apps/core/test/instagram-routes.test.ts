// P15: 1º Reel só depois da aprovação no Telegram (prévia com o vídeo), e só então o canal liga.
import { createHash, randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import type { MetaIgClient } from '../src/channels/meta-ig.js';
import { loadMediaRules } from '../src/extract/media.js';
import { listings, media, renderJobs } from '../src/db/schema.js';
import { getFlags, setFlag } from '../src/services/flags.js';
import { NOW, produtoPronto } from './support/package.js';
import { setupTestApp, type TestCtx } from './support/app.js';

const IG = '17841400000000000';
const ROOT = mkdtempSync(join(tmpdir(), 'fuco-ig-rotas-'));
const meta = { log: [] as string[], falhaPublicar: null as Error | null };
const client: MetaIgClient = {
  igUserId: IG,
  async criarContainerReels() { meta.log.push('criar'); return { id: 'C1', uri: 'https://rupload.facebook.com/ig-api-upload/v27.0/C1' }; },
  async criarContainerStory() { meta.log.push('criar_story'); return { id: 'S1', uri: 'https://rupload.facebook.com/ig-api-upload/v27.0/S1' }; },
  async enviarVideo() { meta.log.push('enviar'); },
  async statusContainer() { meta.log.push('status'); return { statusCode: 'FINISHED', status: null }; },
  async publicar() { meta.log.push('publicar'); if (meta.falhaPublicar) throw meta.falhaPublicar; return { mediaId: 'M1' }; },
  async limitePublicacao() { meta.log.push('limite'); return { usado: 0, total: 50, duracaoSeg: 86400 }; },
  async permalink() { return 'https://www.instagram.com/reel/PRIMEIRO/'; },
  async insightsMidia() { return { data: [] }; },
  async insightsConta() { return { data: [] }; },
  uso: () => null,
};
const notes: { text: string; buttons?: { text: string; data: string }[][] }[] = [];
const videos: { path: string; caption: string }[] = [];

let ctx: TestCtx;
beforeAll(async () => {
  ctx = await setupTestApp({
    instagram: { meta: client, igUserId: IG, sleep: async () => {} },
    agentesNotify: () => async (text, buttons) => void notes.push({ text, ...(buttons ? { buttons } : {}) }),
    notifyVideo: () => async (path, caption) => void videos.push({ path, caption }),
    media: { root: ROOT, rules: loadMediaRules() },
  });
});
afterAll(async () => { await ctx.close(); });
beforeEach(async () => { await ctx.reset(); ctx.clock.set(NOW); meta.log = []; meta.falhaPublicar = null; notes.length = 0; videos.length = 0; });

async function aprovadoComVideo() {
  const { productId } = await produtoPronto(ctx);
  const p = (await ctx.post('/v1/packages', { productId })).body;
  expect((await ctx.post(`/v1/packages/${p.id}/decision`, { version: 1, decision: 'approve' })).status).toBe(200);
  mkdirSync(join(ROOT, 'produtos', productId, 'video'), { recursive: true });
  writeFileSync(join(ROOT, 'produtos', productId, 'video', 'v2.mp4'), Buffer.from([0, 0, 0, 0x18]));
  const sha = createHash('sha256').update(randomBytes(8)).digest('hex');
  const [v] = await ctx.db.insert(media).values({ productId, kind: 'video', path: `produtos/${productId}/video/v2.mp4`, sha256: sha, origin: 'render', mimeType: 'video/mp4', sizeBytes: 4, durationMs: 30_000 }).returning({ id: media.id });
  await ctx.db.update(renderJobs).set({ mediaId: v!.id }).where(eq(renderJobs.productId, productId));
  return productId;
}

describe('1º Reel: prévia → aprovação no Telegram → publica → liga o canal', () => {
  test('prévia manda o vídeo + legenda e pergunta "Publicar o 1º Reel?"; nada sai antes do botão', async () => {
    const productId = await aprovadoComVideo();
    const r = await ctx.post('/v1/channels/instagram_reels/previa', { productId });
    expect(r.status).toBe(200);
    expect(videos).toHaveLength(1);
    expect(videos[0]!.path).toBe(join(ROOT, 'produtos', productId, 'video', 'v2.mp4'));
    expect(videos[0]!.caption).toMatch(/#publi\nFeito com IA$/);
    expect(notes.at(-1)!.text).toMatch(/Publicar o 1º Reel\?/);
    expect(notes.at(-1)!.buttons!.flat().map((b) => b.data)).toEqual([`ig:1:${productId}`, 'ig:1:nao']);
    expect(meta.log).toEqual([]);
  });

  test('o canal e a marca do 1º Reel não ligam pela API', async () => {
    expect((await ctx.put('/v1/flags/canal_instagram_reels', { enabled: true })).body).toMatchObject({ reason: 'primeiro_reel_pelo_telegram' });
    expect((await ctx.put('/v1/flags/instagram_1o_reel', { enabled: true })).body).toMatchObject({ reason: 'so_pelo_telegram' });
    expect((await ctx.post('/v1/channels/instagram_reels/retomar', {})).body).toMatchObject({ reason: 'primeiro_reel_pelo_telegram' });
    expect(await ctx.app.canaisCallback('canal:instagram_reels:retomar')).toMatch(/1º Reel/);
    expect((await getFlags(ctx.db)).canal_instagram_reels).toBe(false);
  });

  test('"Ainda não" não publica nada', async () => {
    await aprovadoComVideo();
    expect(await ctx.app.canaisCallback('ig:1:nao')).toMatch(/Ok/);
    expect(meta.log).toEqual([]);
    expect((await getFlags(ctx.db)).canal_instagram_reels).toBe(false);
  });

  test('aprovado: publica 1 Reel, avisa com o link e liga o canal; 2º clique não publica de novo', async () => {
    const productId = await aprovadoComVideo();
    expect(await ctx.app.canaisCallback(`ig:1:${productId}`)).toMatch(/Publicando/);
    await ctx.app.instagramPrimeiro.aguardar();
    expect(meta.log).toEqual(['limite', 'criar', 'enviar', 'status', 'publicar']);
    const f = await getFlags(ctx.db);
    expect(f.canal_instagram_reels).toBe(true);
    expect(f.instagram_1o_reel).toBe(true);
    expect(notes.at(-1)!.text).toContain('https://www.instagram.com/reel/PRIMEIRO/');
    expect(await ctx.app.canaisCallback(`ig:1:${productId}`)).toMatch(/já/i);
    await ctx.app.instagramPrimeiro.aguardar();
    expect(meta.log.filter((x) => x === 'publicar')).toHaveLength(1);
    // depois do 1º, ligar/desligar pela API volta a valer
    expect((await ctx.put('/v1/flags/canal_instagram_reels', { enabled: false })).status).toBe(200);
    expect((await ctx.put('/v1/flags/canal_instagram_reels', { enabled: true })).status).toBe(200);
    expect((await ctx.get('/v1/channels/instagram_reels')).body).toMatchObject({ configurado: true, primeiroReel: true, ultimoLimite: { usado: 0, total: 50 } });
  });

  test('falha no 1º Reel: avisa o erro e o canal continua desligado', async () => {
    const productId = await aprovadoComVideo();
    meta.falhaPublicar = new Error('processamento_ERROR');
    await ctx.app.canaisCallback(`ig:1:${productId}`);
    await ctx.app.instagramPrimeiro.aguardar();
    const f = await getFlags(ctx.db);
    expect(f.canal_instagram_reels).toBe(false);
    expect(f.instagram_1o_reel).toBe(false);
    expect(notes.at(-1)!.text).toMatch(/não saiu/);
  });

  test('prévia só com chave de admin', async () => {
    expect((await ctx.post('/v1/channels/instagram_reels/previa', { productId: '00000000-0000-4000-8000-000000000000' }, ctx.KEY.renderWorker)).status).toBe(403);
  });

  test('canal pausado por erro de token volta pelo botão Retomar (depois do 1º Reel)', async () => {
    await setFlag(ctx.db, 'instagram_1o_reel', true);
    expect(await ctx.app.agenda.pausarCanal('instagram_reels', 'token: expirado')).toBe(false); // já estava desligado: sem aviso
    await setFlag(ctx.db, 'canal_instagram_reels', true);
    expect(await ctx.app.agenda.pausarCanal('instagram_reels', 'token: expirado')).toBe(true);
    expect(notes.at(-1)!.buttons!.flat().map((b) => b.data)).toEqual(['canal:instagram_reels:retomar']);
    expect(await ctx.app.canaisCallback('canal:instagram_reels:retomar')).toMatch(/Retomado/);
    expect((await getFlags(ctx.db)).canal_instagram_reels).toBe(true);
  });
});

// ---------------------------------------------------------------- P15b: 1º story

/** Produto aprovado com a foto da API no disco (o StoryOferta usa a foto). */
async function aprovadoComFoto() {
  const productId = await aprovadoComVideo();
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 7]);
  const sha = createHash('sha256').update(jpeg).update(productId).digest('hex');
  mkdirSync(join(ROOT, 'produtos', productId, 'img'), { recursive: true });
  writeFileSync(join(ROOT, 'produtos', productId, 'img', `${sha}.jpg`), jpeg);
  await ctx.db.insert(media).values({ productId, kind: 'photo', path: `produtos/${productId}/img/${sha}.jpg`, sha256: sha, sourceUrl: 'https://cf.shopee.com.br/file/a', origin: 'shopee_api', mimeType: 'image/jpeg', sizeBytes: jpeg.length });
  return productId;
}

/** Faz o papel do render-worker: pega o job do story e conclui com um MP4 de mentira. */
async function workerConclui(productId: string) {
  const c = await ctx.post('/v1/render-jobs/claim', {}, ctx.KEY.renderWorker);
  expect(c.body).toMatchObject({ kind: 'story', productId });
  const bytes = randomBytes(16);
  const s1 = createHash('sha256').update(bytes).digest('hex');
  writeFileSync(join(ROOT, 'produtos', productId, 'video', `${s1}.mp4`), bytes);
  const pv = randomBytes(8);
  const s2 = createHash('sha256').update(pv).digest('hex');
  writeFileSync(join(ROOT, 'produtos', productId, 'video', `${s2}-720p.mp4`), pv);
  const done = await ctx.post(`/v1/render-jobs/${c.body.id}/complete`, { path: `produtos/${productId}/video/${s1}.mp4`, sha256: s1, sizeBytes: 16, durationMs: 7000, renderMs: 100, audioMediaId: null, preview: { path: `produtos/${productId}/video/${s2}-720p.mp4`, sha256: s2, sizeBytes: 8 } }, ctx.KEY.renderWorker);
  expect(done.status).toBe(200);
  await new Promise((r) => setTimeout(r, 50)); // a prévia vai ao Telegram sem bloquear o complete
  return { jobId: c.body.id as string, path: `produtos/${productId}/video/${s1}.mp4` };
}

describe('1º story: prévia em vídeo → aprovação no Telegram → publica → liga o canal', () => {
  test('prévia renderiza o story; pronto, o vídeo vai ao Telegram com "Publicar o 1º story?"; nada sai antes do botão', async () => {
    const productId = await aprovadoComFoto();
    const r = await ctx.post('/v1/channels/instagram_stories/previa', { productId });
    expect(r.status).toBe(202);
    expect(videos).toHaveLength(0);
    const { jobId, path } = await workerConclui(productId);
    expect(videos).toEqual([{ path: join(ROOT, path), caption: expect.stringMatching(/Prévia do 1º story/) }]);
    expect(notes.at(-1)!.text).toMatch(/Publicar o 1º story\?/);
    expect(notes.at(-1)!.buttons!.flat().map((b) => b.data)).toEqual([`igs:1:${jobId}`, 'igs:1:nao']);
    expect(meta.log).toEqual([]);
    expect((await getFlags(ctx.db)).canal_instagram_stories).toBe(false);
  });

  test('aprovado: publica o story (contêiner STORIES), avisa com o link e liga o canal; 2º clique não publica de novo', async () => {
    const productId = await aprovadoComFoto();
    await ctx.post('/v1/channels/instagram_stories/previa', { productId });
    const { jobId } = await workerConclui(productId);
    expect(await ctx.app.canaisCallback('igs:1:nao')).toMatch(/Ok/);
    expect(await ctx.app.canaisCallback(`igs:1:${jobId}`)).toMatch(/Publicando/);
    await ctx.app.storyPrimeiro.aguardar();
    expect(meta.log).toEqual(['limite', 'criar_story', 'enviar', 'status', 'publicar']);
    const f = await getFlags(ctx.db);
    expect(f).toMatchObject({ instagram_1o_story: true, canal_instagram_stories: true });
    expect(notes.at(-1)!.text).toMatch(/1º story publicado: https:\/\/www\.instagram\.com\//);
    expect(await ctx.app.canaisCallback(`igs:1:${jobId}`)).toMatch(/já/);
    expect((await ctx.get('/v1/channels/instagram_stories')).body).toMatchObject({ configurado: true, primeiroStory: true });
  });

  test('preço mudou entre a prévia e o botão → não publica e o canal continua desligado', async () => {
    const productId = await aprovadoComFoto();
    await ctx.post('/v1/channels/instagram_stories/previa', { productId });
    const { jobId } = await workerConclui(productId);
    await ctx.db.update(listings).set({ priceCents: 1299, priceCheckedAt: NOW }).where(eq(listings.productId, productId));
    await ctx.app.canaisCallback(`igs:1:${jobId}`);
    await ctx.app.storyPrimeiro.aguardar();
    expect(meta.log).toEqual([]);
    expect(notes.at(-1)!.text).toMatch(/não saiu: story_preco_diferente/);
    expect((await getFlags(ctx.db)).canal_instagram_stories).toBe(false);
  });

  test('prévia só com chave de admin', async () => {
    expect((await ctx.post('/v1/channels/instagram_stories/previa', { productId: '00000000-0000-4000-8000-000000000000' }, ctx.KEY.renderWorker)).status).toBe(403);
  });
});
