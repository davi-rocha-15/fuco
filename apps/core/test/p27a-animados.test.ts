// P27a: vídeos animados (~/fuco-videos) na agenda. Importar (idempotente pelo sha256, ffprobe, produtos aprovados e
// vigentes, Revisor na legenda), aprovar em lote no Telegram, planejar por canal sem repetir o vídeo, mix 2 animados
// + 1 V2 nos Reels e, na hora de publicar, recheck de TODOS os produtos e legenda com o preço de agora.
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { and, eq, inArray, isNotNull } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { run } from '../../cli/src/index.js';
import { loadAgendaConfig } from '../src/agenda/config.js';
import { loadMediaRules } from '../src/extract/media.js';
import { approvalPackages, creativeProducts, creatives, listings, media, publications, renderJobs, scheduleItems } from '../src/db/schema.js';
import { setFlag } from '../src/services/flags.js';
import { LINK, NOW } from './support/package.js';
import { setupTestApp, type TestCtx } from './support/app.js';

const ROOT = mkdtempSync(join(tmpdir(), 'fuco-p27a-'));
const notes: { text: string; buttons?: { text: string; data: string }[][] }[] = [];
const videos: { path: string; caption: string }[] = [];
const rechecks: string[] = [];
/** productId → preço que o recheck devolve (sem entrada: mantém). */
const precoNovo = new Map<string, number>();
const recheckFalha = new Set<string>();

let ctx: TestCtx;
beforeAll(async () => {
  ctx = await setupTestApp({
    agentesNotify: () => async (text, buttons) => void notes.push({ text, ...(buttons ? { buttons } : {}) }),
    notifyVideo: () => async (path, caption) => void videos.push({ path, caption }),
    media: { root: ROOT, rules: loadMediaRules() },
    // P27f: o F não mostra preço; para testar a regra de "preço na tela", o J faz esse papel aqui
    agendaCfg: (() => { const c = loadAgendaConfig(); c.animados.precoNaTela = ['J']; return c; })(),
    agentesPassos: {
      prepararProduto: async () => { throw new Error('não usado'); },
      enfileirar: async () => { throw new Error('não usado'); },
      recheck: async (productId: string) => {
        rechecks.push(productId);
        if (recheckFalha.has(productId)) throw new Error('shopee fora');
        const p = precoNovo.get(productId);
        await ctx.db.update(listings).set({ priceCheckedAt: ctx.clock.now(), ...(p !== undefined ? { priceCents: p } : {}) }).where(eq(listings.productId, productId));
      },
    },
  });
});
afterAll(async () => { await ctx.close(); });
beforeEach(async () => {
  await ctx.reset();
  ctx.clock.set(NOW);
  notes.length = 0; videos.length = 0; rechecks.length = 0; precoNovo.clear(); recheckFalha.clear();
});

const B = (day: string, hhmm: string) => new Date(`${day}T${hhmm}:00.000-03:00`);
const PROBE = { width: 1080, height: 1920, durationMs: 16_000, videoCodec: 'h264', audioCodec: 'aac' };
const LEGENDA = 'Achadinho do dia\n\n1. Borrifador de azeite\n\nFuçô? Link na bio.\n\n#publi #achadinhos #shopee\n\nFeito com IA.';

/** Produto com listing (preço conferido em `checkedAt`) e pacote aprovado v1 com esse preço. */
async function aprovado(o: { title?: string; priceCents?: number; checkedAt?: Date; category?: string; status?: 'approved' | 'pending' } = {}) {
  const title = o.title ?? `Borrifador de azeite ${randomBytes(2).toString('hex')}`;
  const productId = (await ctx.post('/v1/products', { title, category: o.category ?? 'casa', researchReason: 'teste' })).body.id as string;
  const l = await ctx.post('/v1/listings', { productId, platform: 'shopee', affiliateUrl: LINK, linkSource: 'generated' });
  const price = o.priceCents ?? 1099;
  const checkedAt = o.checkedAt ?? NOW;
  await ctx.db.update(listings).set({ priceCents: price, priceCheckedAt: checkedAt }).where(eq(listings.id, l.body.id));
  const snapshot = { listings: [{ id: l.body.id, platform: 'shopee', priceCents: price, priceCheckedAt: checkedAt.toISOString() }] };
  const [pkg] = await ctx.db.insert(approvalPackages).values({ productId, version: 1, status: o.status ?? 'approved', decidedAt: NOW, decidedVia: 'api', snapshot }).returning();
  return { productId, packageId: pkg!.id, listingId: l.body.id as string, title };
}

/** MP4 (bytes falsos) já copiado para o MEDIA_ROOT, como o `fuco animados importar` deixa. */
function noDisco(mainId: string, bytes: Uint8Array = randomBytes(64)) {
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const caminho = `produtos/${mainId}/video/${sha256}.mp4`;
  mkdirSync(join(ROOT, 'produtos', mainId, 'video'), { recursive: true });
  writeFileSync(join(ROOT, caminho), bytes);
  return { sha256, caminho, tamanhoBytes: bytes.length };
}

async function importar(productIds: string[], o: { modelo?: string; legenda?: string; probe?: Partial<typeof PROBE>; bytes?: Uint8Array } = {}) {
  const f = noDisco(productIds[0]!, o.bytes);
  return ctx.post('/v1/animados', { arquivo: 'x.mp4', ...f, probe: { ...PROBE, ...o.probe }, modelo: o.modelo ?? 'C', productIds, legenda: o.legenda ?? LEGENDA });
}

/** Animado importado e aprovado (pelo lote). */
async function animadoAprovado(productIds: string[]) {
  const r = await importar(productIds);
  expect(r.status).toBe(201);
  await ctx.db.update(creatives).set({ status: 'ready', decidedAt: NOW }).where(eq(creatives.id, r.body.id));
  return r.body.id as string;
}

/** V2 aprovado com vídeo no disco (vai para Reels/Shorts/TikTok). */
async function v2Aprovado(category = 'pets') {
  const p = await aprovado({ category });
  const f = noDisco(p.productId);
  const [v] = await ctx.db.insert(media).values({ productId: p.productId, kind: 'video', path: f.caminho, sha256: f.sha256, origin: 'render', mimeType: 'video/mp4', sizeBytes: 64, durationMs: 30_000 }).returning({ id: media.id });
  await ctx.db.insert(renderJobs).values({ productId: p.productId, status: 'done', finishedAt: NOW, mediaId: v!.id, props: {} });
  return p;
}

const itensAnimados = () => ctx.db.select().from(scheduleItems).where(isNotNull(scheduleItems.creativeId));

describe('importar', () => {
  test('idempotente pelo sha256: importar de novo devolve o mesmo criativo, sem duplicar mídia nem produtos', async () => {
    const a = await aprovado();
    const b = await aprovado({ title: 'Hamburgueira de isopor' });
    const bytes = randomBytes(80);
    const r1 = await importar([a.productId, b.productId], { bytes, modelo: 'A' });
    expect(r1.status).toBe(201);
    expect(r1.body).toMatchObject({ novo: true });
    const r2 = await importar([a.productId, b.productId], { bytes, modelo: 'A' });
    expect(r2.status).toBe(200);
    expect(r2.body).toEqual({ id: r1.body.id, novo: false });
    const cs = await ctx.db.select().from(creatives);
    expect(cs).toHaveLength(1);
    expect(cs[0]).toMatchObject({ kind: 'animado', modelo: 'A', productId: a.productId, status: 'pending', legenda: LEGENDA });
    const ms = await ctx.db.select().from(media).where(eq(media.origin, 'animado'));
    expect(ms).toHaveLength(1);
    expect(ms[0]).toMatchObject({ kind: 'video', productId: a.productId, durationMs: 16_000, mimeType: 'video/mp4' });
    const ps = await ctx.db.select().from(creativeProducts).where(eq(creativeProducts.creativeId, r1.body.id));
    expect(ps.sort((x, y) => x.position - y.position).map((p) => p.productId)).toEqual([a.productId, b.productId]);
  });

  test('vídeo fora da regra (16:9, > 60 s, sem AAC) não entra', async () => {
    const a = await aprovado();
    const r = await importar([a.productId], { probe: { width: 1920, height: 1080, durationMs: 61_000, audioCodec: null as unknown as string } });
    expect(r.status).toBe(422);
    expect(r.body).toMatchObject({ reason: 'video_invalido' });
    expect(r.body.message).toMatch(/nao_9x16.*mais_de_60s.*audio_nao_aac/);
    expect(await ctx.db.select().from(creatives)).toHaveLength(0);
  });

  test('todos os produtos precisam estar aprovados e vigentes', async () => {
    const a = await aprovado();
    const pend = await aprovado({ status: 'pending' });
    let r = await importar([a.productId, pend.productId]);
    expect(r.status).toBe(422);
    expect(r.body).toMatchObject({ reason: 'produto_nao_vigente' });
    // v2 pendente: a v1 aprovada deixou de ser vigente
    await ctx.db.insert(approvalPackages).values({ productId: a.productId, version: 2, status: 'pending' });
    r = await importar([a.productId]);
    expect(r.status).toBe(422);
    r = await importar(['00000000-0000-4000-8000-000000000000']);
    expect(r.status).toBe(422);
    expect(await ctx.db.select().from(creatives)).toHaveLength(0);
  });

  test('a legenda sugerida passa pelo Revisor', async () => {
    const a = await aprovado();
    let r = await importar([a.productId], { legenda: 'Achadinho do dia\nMenor preço do Brasil!\n#publi\nFeito com IA' });
    expect(r.status).toBe(422);
    expect(r.body).toMatchObject({ reason: 'review_failed' });
    r = await importar([a.productId], { legenda: 'Achadinho do dia\n#publi' });
    expect(r.status).toBe(422);
    expect(r.body.message).toMatch(/Feito com IA/);
    r = await importar([a.productId], { legenda: 'Achadinho do dia\nPor R$ 5,00\n#publi\nFeito com IA' });
    expect(r.status).toBe(422);
  });

  test('o MP4 tem de estar no MEDIA_ROOT, no caminho do produto principal, com o mesmo sha256', async () => {
    const a = await aprovado();
    const f = noDisco(a.productId);
    const base = { arquivo: 'x.mp4', probe: PROBE, modelo: 'C', productIds: [a.productId], legenda: LEGENDA, tamanhoBytes: 64 };
    let r = await ctx.post('/v1/animados', { ...base, sha256: f.sha256, caminho: `produtos/${a.productId}/video/nao-existe.mp4` });
    expect(r.status).toBe(422);
    r = await ctx.post('/v1/animados', { ...base, sha256: 'a'.repeat(64), caminho: f.caminho });
    expect(r.status).toBe(422);
    r = await ctx.post('/v1/animados', { ...base, sha256: f.sha256, caminho: '../../etc/passwd' });
    expect(r.status).toBe(422);
  });
});

describe('aprovação em lote no Telegram', () => {
  test('um único pacote "Lote de N vídeos animados" com Aprovar todos / Ver um a um', async () => {
    const a = await aprovado();
    const b = await aprovado({ title: 'Hamburgueira de isopor' });
    await importar([a.productId]);
    await importar([b.productId]);
    await importar([a.productId, b.productId], { modelo: 'A' });
    const r = await ctx.post('/v1/animados/lote', {});
    expect(r.status).toBe(201);
    expect(r.body.total).toBe(3);
    expect(notes).toHaveLength(1);
    expect(notes[0]!.text).toContain('Lote de 3 vídeos animados');
    const botoes = notes[0]!.buttons!.flat();
    expect(botoes.map((x) => x.text)).toEqual(['✅ Aprovar todos', '👀 Ver um a um']);
    // de novo: nada novo para pôr em lote
    const r2 = await ctx.post('/v1/animados/lote', {});
    expect(r2.body.total).toBe(0);
    expect(notes).toHaveLength(1);
  });

  test('Aprovar todos: todos ficam prontos e entram no planejador dos canais de vídeo ligados', async () => {
    await setFlag(ctx.db, 'canal_instagram_reels', true);
    await setFlag(ctx.db, 'canal_whatsapp', true);
    ctx.clock.set(B('2026-12-04', '09:00'));
    const a = await aprovado({ checkedAt: B('2026-12-04', '09:00') });
    const b = await aprovado({ title: 'Hamburgueira de isopor', category: 'cozinha', checkedAt: B('2026-12-04', '09:00') });
    await importar([a.productId]);
    await importar([b.productId]);
    const lote = (await ctx.post('/v1/animados/lote', {})).body.id as string;
    const data = notes[0]!.buttons!.flat()[0]!.data;
    expect(data).toBe(`al:${lote}:a`);
    expect(await ctx.app.canaisCallback(data)).toMatch(/2 aprovado/);
    expect((await ctx.db.select().from(creatives)).every((c) => c.status === 'ready')).toBe(true);
    const its = await itensAnimados();
    expect(its.map((i) => i.channel).sort()).toEqual(['instagram_reels', 'instagram_reels']); // WhatsApp não é canal de animado
    // clique duplo não duplica
    await ctx.app.canaisCallback(data);
    expect(await itensAnimados()).toHaveLength(2);
  });

  test('Ver um a um: manda cada vídeo com Aprovar / Reprovar', async () => {
    const a = await aprovado();
    const c1 = (await importar([a.productId])).body.id as string;
    const c2 = (await importar([a.productId], { modelo: 'B' })).body.id as string;
    const lote = (await ctx.post('/v1/animados/lote', {})).body.id as string;
    notes.length = 0;
    await ctx.app.canaisCallback(`al:${lote}:v`);
    expect(videos).toHaveLength(2);
    expect(videos[0]!.path).toContain(join(ROOT, 'produtos', a.productId, 'video'));
    const datas = notes.flatMap((n) => n.buttons ?? []).flat().map((x) => x.data);
    expect(datas).toEqual([`an:${c1}:a`, `an:${c1}:r`, `an:${c2}:a`, `an:${c2}:r`]);
    await ctx.app.canaisCallback(`an:${c1}:a`);
    await ctx.app.canaisCallback(`an:${c2}:r`);
    const st = Object.fromEntries((await ctx.db.select().from(creatives)).map((c) => [c.id, c.status]));
    expect(st).toEqual({ [c1]: 'ready', [c2]: 'discarded' });
    // decidido não volta
    expect(await ctx.app.canaisCallback(`an:${c2}:a`)).toMatch(/já/i);
  });
});

describe('agenda', () => {
  test('o mesmo vídeo não repete no mesmo canal', async () => {
    await setFlag(ctx.db, 'canal_instagram_reels', true);
    ctx.clock.set(B('2026-12-04', '09:00'));
    const a = await aprovado({ checkedAt: B('2026-12-04', '11:30') });
    const id = await animadoAprovado([a.productId]);
    await ctx.app.agenda.planejarCanais();
    const [it] = await itensAnimados();
    expect(it).toMatchObject({ creativeId: id, channel: 'instagram_reels', status: 'scheduled', productId: a.productId, packageId: a.packageId });
    ctx.clock.set(it!.scheduledAt);
    expect(await ctx.app.agenda.despachar()).toMatchObject({ published: 1 });
    ctx.clock.set(B('2026-12-05', '09:00'));
    await ctx.app.agenda.planejarCanais();
    expect(await itensAnimados()).toHaveLength(1);
  });

  test('mix dos Reels: 2 animados + 1 V2 enquanto houver animados; sem animados, V2 pega tudo', async () => {
    await setFlag(ctx.db, 'canal_instagram_reels', true);
    ctx.clock.set(B('2026-12-04', '09:00'));
    for (let i = 0; i < 3; i++) await v2Aprovado(['pets', 'cozinha', 'beleza'][i]);
    const a = await aprovado({ category: 'casa' });
    for (let i = 0; i < 3; i++) await animadoAprovado([a.productId]);
    await ctx.app.agenda.planejarCanais();
    const hoje = (await ctx.db.select().from(scheduleItems).where(and(eq(scheduleItems.channel, 'instagram_reels'), eq(scheduleItems.status, 'scheduled'))));
    expect(hoje).toHaveLength(3);
    expect(hoje.filter((i) => i.creativeId !== null)).toHaveLength(2);
    expect(hoje.filter((i) => i.creativeId === null)).toHaveLength(1);
  });

  test('sem animados na fila, os 3 Reels são V2', async () => {
    await setFlag(ctx.db, 'canal_instagram_reels', true);
    ctx.clock.set(B('2026-12-04', '09:00'));
    for (let i = 0; i < 3; i++) await v2Aprovado(['pets', 'cozinha', 'beleza'][i]);
    await ctx.app.agenda.planejarCanais();
    const hoje = await ctx.db.select().from(scheduleItems).where(and(eq(scheduleItems.channel, 'instagram_reels'), eq(scheduleItems.status, 'scheduled')));
    expect(hoje).toHaveLength(3);
    expect(hoje.every((i) => i.creativeId === null)).toBe(true);
  });

  test('na hora de publicar: recheck de TODOS os produtos do vídeo e legenda com o preço de agora', async () => {
    await setFlag(ctx.db, 'canal_instagram_reels', true);
    ctx.clock.set(B('2026-12-04', '09:00'));
    // conferidos há mais de 60 min quando o horário chegar
    const a = await aprovado({ title: 'Borrifador de azeite', priceCents: 1099, checkedAt: B('2026-12-04', '09:00') });
    const b = await aprovado({ title: 'Hamburgueira de isopor', priceCents: 2490, checkedAt: B('2026-12-04', '09:00') });
    await animadoAprovado([a.productId, b.productId]);
    await ctx.app.agenda.planejarCanais();
    const [it] = await itensAnimados();
    ctx.clock.set(it!.scheduledAt);
    expect(await ctx.app.agenda.despachar()).toMatchObject({ published: 1 });
    expect(rechecks.sort()).toEqual([a.productId, b.productId].sort());
    const [pub] = await ctx.db.select().from(publications);
    const texto = (pub!.payload as { texto: string }).texto;
    expect(texto).toMatch(/Borrifador.*R\$ 10,99/);
    expect(texto).toMatch(/Hamburgueira.*R\$ 24,90/);
    expect(texto).toContain(`Conferido hoje às ${new Intl.DateTimeFormat('en-GB', { timeZone: 'America/Bahia', hour: '2-digit', minute: '2-digit', hour12: false }).format(it!.scheduledAt)}`);
    expect(texto).toContain('Link na bio');
    expect((pub!.payload as { midia: { caminho: string } }).midia.caminho).toMatch(new RegExp(`^produtos/${a.productId}/video/`));
  });

  test('um produto com recheck falho: não publica e avisa', async () => {
    await setFlag(ctx.db, 'canal_instagram_reels', true);
    ctx.clock.set(B('2026-12-04', '09:00'));
    const a = await aprovado({ checkedAt: B('2026-12-04', '09:00') });
    const b = await aprovado({ title: 'Hamburgueira de isopor', checkedAt: B('2026-12-04', '09:00') });
    await animadoAprovado([a.productId, b.productId]);
    await ctx.app.agenda.planejarCanais();
    const [it] = await itensAnimados();
    recheckFalha.add(b.productId);
    ctx.clock.set(it!.scheduledAt);
    expect((await ctx.app.agenda.despachar()).published).toBe(0); // os V2 dos produtos (sem vídeo) também pulam
    expect(await ctx.db.select().from(publications)).toHaveLength(0);
    const [depois] = await ctx.db.select().from(scheduleItems).where(eq(scheduleItems.id, it!.id));
    expect(depois!.reason).toMatch(/^recheck_falhou/);
    expect(notes.some((n) => /animado/i.test(n.text) && /n[ãa]o saiu/i.test(n.text))).toBe(true);
  });

  test('preço de um produto mudou: não publica, avisa, e não sai com o preço velho', async () => {
    await setFlag(ctx.db, 'canal_instagram_reels', true);
    ctx.clock.set(B('2026-12-04', '09:00'));
    const a = await aprovado({ checkedAt: B('2026-12-04', '09:00') });
    const b = await aprovado({ title: 'Hamburgueira de isopor', priceCents: 2490, checkedAt: B('2026-12-04', '09:00') });
    await animadoAprovado([a.productId, b.productId]);
    await ctx.app.agenda.planejarCanais();
    const [it] = await itensAnimados();
    precoNovo.set(b.productId, 1990);
    ctx.clock.set(it!.scheduledAt);
    expect(await ctx.app.agenda.despachar()).toMatchObject({ published: 0, changed: 1 });
    expect(await ctx.db.select().from(publications)).toHaveLength(0);
    expect(notes.some((n) => /animado/i.test(n.text) && /pre[çc]o mudou/i.test(n.text))).toBe(true);

    // reaprovado com o preço novo (v2 do produto): o vídeo volta à fila e sai com R$ 19,90, nunca R$ 24,90
    const [l] = await ctx.db.select().from(listings).where(eq(listings.productId, b.productId));
    await ctx.db.insert(approvalPackages).values({ productId: b.productId, version: 2, status: 'approved', decidedAt: ctx.clock.now(), snapshot: { listings: [{ id: l!.id, platform: 'shopee', priceCents: 1990, priceCheckedAt: null }] } });
    ctx.clock.set(B('2026-12-05', '09:00'));
    await ctx.app.agenda.planejarCanais();
    const novo = (await itensAnimados()).find((i) => i.status === 'scheduled')!;
    expect(novo).toBeDefined();
    ctx.clock.set(novo.scheduledAt);
    expect(await ctx.app.agenda.despachar()).toMatchObject({ published: 1 });
    const [pub] = await ctx.db.select().from(publications);
    const texto = (pub!.payload as { texto: string }).texto;
    expect(texto).toContain('R$ 19,90');
    expect(texto).not.toContain('R$ 24,90');
  });

  test('P27e: preço mudou em animado SEM preço na tela: volta à fila no MESMO item quando o pacote novo é aprovado', async () => {
    await setFlag(ctx.db, 'canal_instagram_reels', true);
    ctx.clock.set(B('2026-12-04', '09:00'));
    const a = await aprovado({ checkedAt: B('2026-12-04', '09:00') });
    await animadoAprovado([a.productId]);
    await ctx.app.agenda.planejarCanais();
    const [it] = await itensAnimados();
    precoNovo.set(a.productId, 1990);
    ctx.clock.set(it!.scheduledAt);
    expect(await ctx.app.agenda.despachar()).toMatchObject({ changed: 1 });
    // ainda sem pacote novo: o planejador não devolve
    await ctx.app.agenda.planejarCanais();
    expect((await ctx.db.select().from(scheduleItems).where(eq(scheduleItems.id, it!.id)))[0]).toMatchObject({ status: 'changed' });
    const [l] = await ctx.db.select().from(listings).where(eq(listings.productId, a.productId));
    await ctx.db.insert(approvalPackages).values({ productId: a.productId, version: 2, status: 'approved', decidedAt: ctx.clock.now(), snapshot: { listings: [{ id: l!.id, platform: 'shopee', priceCents: 1990, priceCheckedAt: null }] } });
    await ctx.app.agenda.planejarCanais();
    const todos = await itensAnimados();
    expect(todos).toHaveLength(1);
    expect(todos[0]!.id).toBe(it!.id);
    expect(['queued', 'scheduled']).toContain(todos[0]!.status);
  });

  test('P27e: animado com preço na tela (config precoNaTela): preço mudou → descartado em todos os canais; a fábrica refaz se o produto seguir aprovado', async () => {
    await setFlag(ctx.db, 'canal_instagram_reels', true);
    await setFlag(ctx.db, 'canal_youtube_shorts', true);
    ctx.clock.set(B('2026-12-04', '09:00'));
    const a = await aprovado({ checkedAt: B('2026-12-04', '09:00') });
    const b = await aprovado({ title: 'Hamburgueira de isopor', checkedAt: B('2026-12-04', '09:00') });
    for (const p of [a, b]) {
      const path = `produtos/${p.productId}/img/foto.jpg`;
      mkdirSync(join(ROOT, 'produtos', p.productId, 'img'), { recursive: true });
      writeFileSync(join(ROOT, path), Buffer.from([0xff, 0xd8, 0xff]));
      await ctx.db.insert(media).values({ productId: p.productId, kind: 'photo', path, sha256: createHash('sha256').update(randomBytes(8)).digest('hex'), origin: 'shopee_api', mimeType: 'image/jpeg', sizeBytes: 3 });
    }
    const fa = (await importar([a.productId], { modelo: 'J' })).body.id as string;
    const fb = (await importar([b.productId], { modelo: 'J' })).body.id as string;
    await ctx.db.update(creatives).set({ status: 'ready', decidedAt: NOW }).where(inArray(creatives.id, [fa, fb]));
    await ctx.app.agenda.planejarCanais();
    const reels = (await itensAnimados()).filter((i) => i.creativeId === fa && i.channel === 'instagram_reels' && i.status === 'scheduled');
    expect(reels).toHaveLength(1);
    precoNovo.set(a.productId, 1990);
    ctx.clock.set(reels[0]!.scheduledAt);
    await ctx.app.agenda.despachar();
    expect((await ctx.db.select().from(creatives).where(eq(creatives.id, fa)))[0]).toMatchObject({ status: 'discarded', descarteMotivo: 'preco_mudou' });
    const doFa = (await itensAnimados()).filter((i) => i.creativeId === fa);
    expect(doFa.filter((i) => ['queued', 'scheduled', 'paused'].includes(i.status))).toHaveLength(0);
    expect(notes.some((n) => /preço na tela descartado/.test(n.text))).toBe(true);
    // não volta pelo planejador, nem com pacote novo
    const [l] = await ctx.db.select().from(listings).where(eq(listings.productId, a.productId));
    await ctx.db.insert(approvalPackages).values({ productId: a.productId, version: 2, status: 'approved', decidedAt: ctx.clock.now(), snapshot: { listings: [{ id: l!.id, platform: 'shopee', priceCents: 1990, priceCheckedAt: null }] } });
    await ctx.app.agenda.planejarCanais();
    expect((await itensAnimados()).filter((i) => i.creativeId === fa && ['queued', 'scheduled'].includes(i.status))).toHaveLength(0);
    // insumos: refazer F do produto (segue aprovado)
    const ins = (await ctx.get('/v1/animados/insumos')).body;
    expect(ins.refazer).toEqual([{ creativeId: fa, modelo: 'J', nome: 'cinco-em-15s', productIds: [a.productId] }]);
    // F do b também descartado, mas b deixou de ser aprovado: não refaz
    await ctx.db.update(creatives).set({ status: 'discarded', descarteMotivo: 'preco_mudou' }).where(eq(creatives.id, fb));
    await ctx.db.update(approvalPackages).set({ status: 'rejected' }).where(eq(approvalPackages.id, b.packageId));
    expect((await ctx.get('/v1/animados/insumos')).body.refazer.map((r: { creativeId: string }) => r.creativeId)).toEqual([fa]);
    // a fábrica refez: vídeo F novo do produto importado → sai da lista
    ctx.clock.set(new Date(ctx.clock.now().getTime() + 60_000));
    expect((await importar([a.productId], { modelo: 'J' })).status).toBe(201);
    expect((await ctx.get('/v1/animados/insumos')).body.refazer).toEqual([]);
  });

  test('P27f: F (adivinha o preço) não revela na tela: preço mudou → NÃO descarta, volta no mesmo item; legenda com conferido + "Acertou?"', async () => {
    await setFlag(ctx.db, 'canal_instagram_reels', true);
    ctx.clock.set(B('2026-12-04', '09:00'));
    const a = await aprovado({ checkedAt: B('2026-12-04', '09:00') });
    const f = (await importar([a.productId], { modelo: 'F' })).body.id as string;
    await ctx.db.update(creatives).set({ status: 'ready', decidedAt: NOW }).where(eq(creatives.id, f));
    await ctx.app.agenda.planejarCanais();
    const [it] = await itensAnimados();
    precoNovo.set(a.productId, 1990);
    ctx.clock.set(it!.scheduledAt);
    expect(await ctx.app.agenda.despachar()).toMatchObject({ changed: 1 });
    expect((await ctx.db.select().from(creatives).where(eq(creatives.id, f)))[0]).toMatchObject({ status: 'ready', descarteMotivo: null });
    const [l] = await ctx.db.select().from(listings).where(eq(listings.productId, a.productId));
    await ctx.db.insert(approvalPackages).values({ productId: a.productId, version: 2, status: 'approved', decidedAt: ctx.clock.now(), snapshot: { listings: [{ id: l!.id, platform: 'shopee', priceCents: 1990, priceCheckedAt: null }] } });
    ctx.clock.set(B('2026-12-05', '09:00'));
    await ctx.app.agenda.planejarCanais();
    const [volta] = await itensAnimados();
    expect(volta!.id).toBe(it!.id);
    expect(volta!.status).toBe('scheduled');
    ctx.clock.set(volta!.scheduledAt);
    expect(await ctx.app.agenda.despachar()).toMatchObject({ published: 1 });
    const texto = ((await ctx.db.select().from(publications))[0]!.payload as { texto: string }).texto;
    expect(texto).toMatch(/Por R\$ 19,90\n\nConferido hoje às \d\d:\d\d\. Preço pode mudar\.\nAcertou\?\n/);
  });

  test('produto deixou de ser vigente: o vídeo não sai', async () => {
    await setFlag(ctx.db, 'canal_instagram_reels', true);
    ctx.clock.set(B('2026-12-04', '09:00'));
    const a = await aprovado({ checkedAt: B('2026-12-04', '11:30') });
    const b = await aprovado({ title: 'Hamburgueira de isopor', checkedAt: B('2026-12-04', '11:30') });
    await animadoAprovado([a.productId, b.productId]);
    await ctx.app.agenda.planejarCanais();
    const [it] = await itensAnimados();
    await ctx.db.update(approvalPackages).set({ status: 'rejected' }).where(eq(approvalPackages.id, b.packageId));
    ctx.clock.set(it!.scheduledAt);
    const r = await ctx.app.agenda.despachar();
    expect(r.published).toBe(0);
    const [depois] = await ctx.db.select().from(scheduleItems).where(eq(scheduleItems.id, it!.id));
    expect(depois).toMatchObject({ status: 'cancelled', reason: 'produto_nao_vigente' });
    // nem volta pelo planejador
    await ctx.app.agenda.planejarCanais();
    expect((await itensAnimados()).filter((i) => i.status === 'queued' || i.status === 'scheduled')).toHaveLength(0);
  });
});

describe('fuco animados importar (CLI contra a API real)', () => {
  test('lê MP4 + .txt, copia para o MEDIA_ROOT, importa; rodar de novo não duplica; um lote só', async () => {
    await ctx.app.listen({ port: 0, host: '127.0.0.1' }).catch(() => undefined);
    const url = `http://127.0.0.1:${(ctx.app.server.address() as AddressInfo).port}`;
    const a = await aprovado({ title: 'Borrifador de azeite' });
    const b = await aprovado({ title: 'Hamburgueira de isopor' });
    const dir = mkdtempSync(join(tmpdir(), 'fuco-saida-'));
    writeFileSync(join(dir, 'v1.mp4'), randomBytes(50));
    writeFileSync(join(dir, 'v1.txt'), `Modelo: achado-do-dia\nIDs: ${a.productId}\n\n${LEGENDA}\n`);
    writeFileSync(join(dir, 'v2.mp4'), randomBytes(50));
    writeFileSync(join(dir, 'v2.txt'), `Modelo: quati-fucou\nIDs: ${a.productId}, ${b.productId}\n\n${LEGENDA}\n`);
    writeFileSync(join(dir, 'v3.mp4'), randomBytes(50)); // 16:9: recusado antes de copiar
    writeFileSync(join(dir, 'v3.txt'), `Modelo: B\nIDs: ${a.productId}\n\n${LEGENDA}\n`);
    writeFileSync(join(dir, 'v4.mp4'), randomBytes(50)); // sem .txt
    // o Core confere o arquivo no MEDIA_ROOT dele: no teste, o mesmo ROOT
    const cli = async () => {
      let out = '';
      const code = await run(['animados', 'importar', '--dir', dir, '--midia', ROOT], {
        env: { FUCO_URL: url, FUCO_KEY: ctx.KEY.admin },
        stdout: (s) => (out += s),
        stderr: () => {},
        probe: async (p) => (p.endsWith('v3.mp4') ? { ...PROBE, width: 1920, height: 1080 } : PROBE),
      });
      return { code, json: JSON.parse(out) };
    };
    const r1 = await cli();
    expect(r1.code).toBe(0);
    expect(r1.json).toMatchObject({ importados: 2, jaExistiam: 0, recusados: 2, lote: { total: 2, enviado: true } });
    const motivos = Object.fromEntries(r1.json.arquivos.map((x: { arquivo: string; status: string; motivo?: string }) => [x.arquivo, x.motivo ?? x.status]));
    expect(motivos).toEqual({ 'v1.mp4': 'importado', 'v2.mp4': 'importado', 'v3.mp4': 'video_invalido', 'v4.mp4': 'sem_txt' });
    const v2 = r1.json.arquivos.find((x: { arquivo: string }) => x.arquivo === 'v2.mp4');
    expect(v2).toMatchObject({ modelo: 'A', produtos: 2 });
    expect(readdirSync(join(ROOT, 'produtos', a.productId, 'video'))).toHaveLength(2);
    expect(existsSync(join(ROOT, 'produtos', b.productId))).toBe(false);
    expect(notes.filter((n) => n.text.includes('Lote de 2 vídeos animados'))).toHaveLength(1);

    const r2 = await cli();
    expect(r2.json).toMatchObject({ importados: 0, jaExistiam: 2, lote: { total: 0 } });
    expect(await ctx.db.select().from(creatives)).toHaveLength(2);
    expect(notes.filter((n) => n.text.includes('Lote de'))).toHaveLength(1);
  });

  test('produto não vigente: recusado e a cópia sai do MEDIA_ROOT', async () => {
    await ctx.app.listen({ port: 0, host: '127.0.0.1' }).catch(() => undefined);
    const url = `http://127.0.0.1:${(ctx.app.server.address() as AddressInfo).port}`;
    const p = await aprovado({ status: 'pending' });
    const dir = mkdtempSync(join(tmpdir(), 'fuco-saida-'));
    writeFileSync(join(dir, 'x.mp4'), randomBytes(50));
    writeFileSync(join(dir, 'x.txt'), `Modelo: C\nIDs: ${p.productId}\n\n${LEGENDA}\n`);
    let out = '';
    await run(['animados', 'importar', '--dir', dir, '--midia', ROOT], { env: { FUCO_URL: url, FUCO_KEY: ctx.KEY.admin }, stdout: (s) => (out += s), stderr: () => {}, probe: async () => PROBE });
    expect(JSON.parse(out)).toMatchObject({ recusados: 1, arquivos: [{ status: 'recusado', motivo: 'produto_nao_vigente' }] });
    expect(existsSync(join(ROOT, 'produtos', p.productId, 'video')) ? readdirSync(join(ROOT, 'produtos', p.productId, 'video')) : []).toHaveLength(0);
  });
});
