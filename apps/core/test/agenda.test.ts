// P13: agendador de publicações. Itens por canal ligado, no próximo horário livre; regras de repetição, vendedor,
// teto e variedade; recheck de preço ≤ 60 min antes de publicar; publicador dry-run (nunca chama rede).
import { createHash, randomBytes } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { loadAgendaConfig, type AgendaConfig, type Channel } from '../src/agenda/config.js';
import { createAgendaService, dryRunPublisher, type PublishPayload, type Publisher } from '../src/agenda/service.js';
import { agentCandidates, approvalPackages, creativeRequests, listings, media, publications, renderJobs, scheduleItems } from '../src/db/schema.js';
import { RuleError } from '../src/errors.js';
import { setFlag } from '../src/services/flags.js';
import { CanalIndisponivel, EnvioRecusado } from '../src/channels/erros.js';
import { LINK, NOW, produtoPronto } from './support/package.js';
import { newProduct, setupTestApp, type TestCtx } from './support/app.js';

let ctx: TestCtx;
beforeAll(async () => { ctx = await setupTestApp(); });
afterAll(async () => { await ctx.close(); });
beforeEach(async () => { await ctx.reset(); ctx.clock.set(NOW); });
afterEach(() => vi.restoreAllMocks());

const CFG = loadAgendaConfig();
const T = (iso: string) => new Date(iso);
/** HH:MM em America/Bahia de um dia → Date (UTC-3 fixo). */
const B = (day: string, hhmm: string) => new Date(`${day}T${hhmm}:00.000-03:00`);
const hm = (d: Date) => new Intl.DateTimeFormat('en-GB', { timeZone: 'America/Bahia', hour: '2-digit', minute: '2-digit', hour12: false }).format(d);

async function ligar(...canais: Channel[]) {
  // P15: o canal de Reels só liga pela API depois do 1º Reel aprovado no Telegram.
  if (canais.includes('instagram_reels')) await setFlag(ctx.db, 'instagram_1o_reel', true);
  // P15b: idem para o canal de stories (1º story pelo Telegram).
  if (canais.includes('instagram_stories')) await setFlag(ctx.db, 'instagram_1o_story', true);
  for (const c of canais) expect((await ctx.put(`/v1/flags/canal_${c}`, { enabled: true })).status).toBe(200);
}

interface Fake {
  clock: Date;
  rechecks: string[];
  notes: string[];
  published: PublishPayload[];
}

/** Agendador com relógio, recheck e Telegram de mentira. `recheck` padrão: confirma o preço atual agora. */
function agenda(o: { cfg?: AgendaConfig; recheck?: (productId: string, f: Fake) => Promise<void>; publishers?: Partial<Record<Channel, Publisher>>; linkDaPublicacao?: (sourceUrl: string, publicationId: string) => Promise<string> } = {}) {
  const f: Fake = { clock: NOW, rechecks: [], notes: [], published: [] };
  const recheck = o.recheck ?? (async (productId: string) => void (await ctx.db.update(listings).set({ priceCheckedAt: f.clock }).where(eq(listings.productId, productId))));
  const spy: Publisher = { dryRun: true, async publish(p) { f.published.push(p); return { externalId: null }; } };
  const svc = createAgendaService({
    db: ctx.db,
    cfg: o.cfg ?? CFG,
    now: () => f.clock,
    recheck: async (pid) => { f.rechecks.push(pid); await recheck(pid, f); },
    publishers: { whatsapp: spy, instagram_reels: spy, instagram_stories: spy, tiktok: spy, youtube_shorts: spy, tiktok_manual: spy, ...o.publishers },
    notify: async (t) => void f.notes.push(t),
    ...(o.linkDaPublicacao ? { linkDaPublicacao: o.linkDaPublicacao } : {}),
    log: () => {},
  });
  return { svc, f };
}

/** Produto com listing (R$ 10,99 conferido em `checkedAt`), foto, vídeo, legendas e pacote aprovado (direto no banco). */
async function aprovado(o: { title?: string; category?: string; shopId?: string; checkedAt?: Date; priceCents?: number } = {}) {
  const title = o.title ?? `Produto ${randomBytes(3).toString('hex')}`;
  const r = await ctx.post('/v1/products', { title, category: o.category ?? 'casa', researchReason: 'teste' });
  const productId = r.body.id as string;
  const l = await ctx.post('/v1/listings', { productId, platform: 'shopee', affiliateUrl: LINK, linkSource: 'generated' });
  const checkedAt = o.checkedAt ?? NOW;
  await ctx.db.update(listings).set({ priceCents: o.priceCents ?? 1099, priceCheckedAt: checkedAt }).where(eq(listings.id, l.body.id));
  await ctx.post('/v1/captions', { productId, network: 'whatsapp', text: `${title}. Tá por R$ 10,99. ${LINK} #publi` });
  await ctx.post('/v1/captions', { productId, network: 'instagram', text: `${title}. Link na bio. #publi` });
  const sha = () => createHash('sha256').update(randomBytes(8)).digest('hex');
  await ctx.db.insert(media).values({ productId, kind: 'photo', path: `produtos/${productId}/foto.jpg`, sha256: sha(), origin: 'shopee_api', mimeType: 'image/jpeg', sizeBytes: 1000 });
  const [v] = await ctx.db.insert(media).values({ productId, kind: 'video', path: `produtos/${productId}/video/v2.mp4`, sha256: sha(), origin: 'render', mimeType: 'video/mp4', sizeBytes: 1000, durationMs: 30_000 }).returning({ id: media.id });
  await ctx.db.insert(renderJobs).values({ productId, status: 'done', finishedAt: NOW, mediaId: v!.id, props: {} });
  if (o.shopId) {
    await ctx.db.insert(agentCandidates).values({ day: '2026-11-26', itemId: randomBytes(6).toString('hex'), shopId: o.shopId, title, aba: o.category ?? 'casa', status: 'packaged', productId });
  }
  const snapshot = { listings: [{ id: l.body.id, platform: 'shopee', priceCents: o.priceCents ?? 1099, priceCheckedAt: checkedAt.toISOString() }] };
  const [pkg] = await ctx.db.insert(approvalPackages).values({ productId, version: 1, status: 'approved', decidedAt: NOW, decidedVia: 'api', snapshot }).returning();
  return { productId, listingId: l.body.id as string, packageId: pkg!.id };
}

const itens = (packageId?: string) => ctx.db.select().from(scheduleItems).where(packageId ? eq(scheduleItems.packageId, packageId) : undefined).orderBy(scheduleItems.scheduledAt);
const doCanal = async (packageId: string, c: Channel) => (await itens(packageId)).find((i) => i.channel === c);

describe('gerar itens ao aprovar', () => {
  test('canal desligado não gera item (todos começam desligados)', async () => {
    const { packageId } = await aprovado();
    const { svc } = agenda();
    expect(await svc.planejar(packageId)).toEqual([]);
    expect(await itens()).toHaveLength(0);
  });

  test('aprovar pela API (manual) gera um item por canal ligado, no próximo horário livre; aprovar de novo não duplica', async () => {
    await ligar('whatsapp', 'instagram_reels', 'instagram_stories', 'tiktok');
    const { productId } = await produtoPronto(ctx);
    const p = (await ctx.post('/v1/packages', { productId })).body;
    expect((await ctx.post(`/v1/packages/${p.id}/decision`, { version: 1, decision: 'approve' })).status).toBe(200);
    // NOW = 19:00 em Bahia (26/11)
    const got = Object.fromEntries((await itens(p.id)).map((i) => [i.channel, `${i.day} ${hm(i.scheduledAt)} ${i.status}`]));
    expect(got).toEqual({
      whatsapp: '2026-11-26 21:30 scheduled',
      instagram_stories: '2026-11-26 21:00 scheduled',
      tiktok: '2026-11-26 19:30 scheduled',
      instagram_reels: '2026-11-26 20:30 scheduled', // P13c: 3º horário dos Reels (20:30) ainda livre hoje
    });
    expect((await ctx.post(`/v1/packages/${p.id}/decision`, { version: 1, decision: 'approve' })).body.outcome).toBe('already');
    await ctx.app.agenda.planejar(p.id);
    expect(await itens(p.id)).toHaveLength(4);
    const [i] = await itens(p.id);
    expect(i).toMatchObject({ productId, platform: 'shopee', mode: 'semi' });
  });

  test('aprovação automática também gera (mode auto)', async () => {
    await ligar('whatsapp');
    const { productId } = await produtoPronto(ctx);
    const p = (await ctx.post('/v1/packages', { productId })).body;
    expect((await ctx.app.approval.decide(p.id, { decision: 'approve', via: 'auto' })).outcome).toBe('applied');
    expect(await itens(p.id)).toMatchObject([{ channel: 'whatsapp', mode: 'auto', status: 'scheduled' }]);
  });

  test('slot ocupado → próximo livre; sem horário livre no dia → fica na fila (queued) e sai no dia seguinte', async () => {
    await ligar('whatsapp');
    const { svc, f } = agenda();
    f.clock = B('2026-11-27', '14:00');
    const a = await aprovado();
    const b = await aprovado({ category: 'cozinha' });
    const c = await aprovado({ category: 'pets' });
    const d = await aprovado({ category: 'beleza' });
    await svc.planejar(a.packageId);
    await svc.planejar(b.packageId);
    await svc.planejar(c.packageId);
    await svc.planejar(d.packageId);
    expect(hm((await doCanal(a.packageId, 'whatsapp'))!.scheduledAt)).toBe('15:30');
    expect(hm((await doCanal(b.packageId, 'whatsapp'))!.scheduledAt)).toBe('18:30');
    expect(hm((await doCanal(c.packageId, 'whatsapp'))!.scheduledAt)).toBe('21:30');
    expect(await doCanal(d.packageId, 'whatsapp')).toMatchObject({ status: 'queued', day: null });
    expect((await itens()).filter((i) => i.status === 'scheduled' && i.day !== '2026-11-27')).toHaveLength(0);
    // depois do último horário de hoje, o dia da agenda vira amanhã: o relógio preenche com quem está na fila
    f.clock = B('2026-11-27', '21:45');
    await svc.preencher();
    const i = (await doCanal(d.packageId, 'whatsapp'))!;
    expect(i).toMatchObject({ status: 'scheduled', day: '2026-11-28' });
    expect(hm(i.scheduledAt)).toBe('08:00');
  });

  test('fila FIFO: cada canal publica o produto mais antigo ainda não publicado nele', async () => {
    await ligar('whatsapp');
    const cfg = structuredClone(CFG);
    cfg.canais.whatsapp.tetoDiario = 1;
    const { svc, f } = agenda({ cfg });
    f.clock = B('2026-11-27', '07:00');
    const ps: Awaited<ReturnType<typeof aprovado>>[] = [];
    for (const [k, cat] of ['casa', 'cozinha', 'pets', 'beleza'].entries()) {
      f.clock = new Date(B('2026-11-27', '07:00').getTime() + k * 60_000); // aprovados um minuto depois do outro
      const p = await aprovado({ category: cat });
      await svc.planejar(p.packageId);
      ps.push(p);
    }
    const st = async () => Promise.all(ps.map(async (p) => (await doCanal(p.packageId, 'whatsapp'))!.status));
    expect(await st()).toEqual(['scheduled', 'queued', 'queued', 'queued']);
    // dia seguinte: sai o 2º aprovado (o mais antigo na fila), não o último
    f.clock = B('2026-11-27', '21:45');
    await svc.preencher();
    expect(await st()).toEqual(['scheduled', 'scheduled', 'queued', 'queued']);
    expect((await doCanal(ps[1]!.packageId, 'whatsapp'))!.day).toBe('2026-11-28');
    // um aprovado agora entra no fim da fila, atrás do 3º e do 4º
    f.clock = B('2026-11-28', '21:45');
    const novo = await aprovado({ category: 'games' });
    await svc.planejar(novo.packageId);
    expect(await st()).toEqual(['scheduled', 'scheduled', 'scheduled', 'queued']);
    expect(await doCanal(novo.packageId, 'whatsapp')).toMatchObject({ status: 'queued' });
  });

  test('fila: depois de filaDias (3) sem horário, o item vira skipped (expirado)', async () => {
    await ligar('whatsapp');
    const cfg = structuredClone(CFG);
    cfg.canais.whatsapp.tetoDiario = 1;
    expect(cfg.filaDias).toBe(3);
    const { svc, f } = agenda({ cfg });
    f.clock = B('2026-11-27', '07:00');
    const a = await aprovado();
    await svc.planejar(a.packageId);
    // b, c e d na fila; só 1 por dia: b sai no dia 28, c no 29, d no 30 (3 dias e 14 h depois: expira antes)
    const fila = [];
    for (const cat of ['cozinha', 'pets', 'beleza']) {
      const p = await aprovado({ category: cat });
      await svc.planejar(p.packageId);
      fila.push(p);
    }
    for (const dia of ['2026-11-27', '2026-11-28', '2026-11-29']) {
      f.clock = B(dia, '21:45');
      await svc.despachar();
    }
    // (os horários das 08:00 já passaram no despacho das 21:45 e viraram `atrasado`: aqui só importa o dia que pegaram)
    expect((await doCanal(fila[0]!.packageId, 'whatsapp'))!.day).toBe('2026-11-28');
    expect((await doCanal(fila[1]!.packageId, 'whatsapp'))!.day).toBe('2026-11-29');
    expect((await doCanal(fila[2]!.packageId, 'whatsapp'))!.status).toBe('queued');
    f.clock = B('2026-11-30', '07:01'); // 3 dias + 1 min depois de entrar na fila
    await svc.despachar();
    expect(await doCanal(fila[2]!.packageId, 'whatsapp')).toMatchObject({ status: 'skipped', reason: 'expirado' });
  });

  test('janela de silêncio: aprovado às 23:00 não agenda na madrugada; vai para as 08:00', async () => {
    await ligar('whatsapp');
    const { svc, f } = agenda();
    f.clock = B('2026-11-27', '23:00');
    const a = await aprovado();
    await svc.planejar(a.packageId);
    const i = (await doCanal(a.packageId, 'whatsapp'))!;
    expect(i.day).toBe('2026-11-28');
    expect(hm(i.scheduledAt)).toBe('08:00');
  });

  test('o mesmo produto não repete no mesmo canal em 7 dias', async () => {
    await ligar('whatsapp', 'tiktok');
    const { svc, f } = agenda();
    f.clock = B('2026-11-27', '07:00');
    const a = await aprovado();
    // publicado no WhatsApp há 3 dias
    await ctx.db.insert(scheduleItems).values({ packageId: a.packageId, productId: a.productId, network: 'whatsapp', channel: 'whatsapp', scheduledAt: B('2026-11-24', '10:30'), day: '2026-11-24', mode: 'semi', status: 'published' });
    const [velho] = await ctx.db.select().from(scheduleItems);
    // nova versão do pacote do mesmo produto
    await ctx.db.update(approvalPackages).set({ status: 'rejected' }).where(eq(approvalPackages.id, a.packageId));
    const [v2] = await ctx.db.insert(approvalPackages).values({ productId: a.productId, version: 2, status: 'approved', decidedAt: f.clock, snapshot: (await ctx.db.select().from(approvalPackages))[0]!.snapshot }).returning();
    await svc.planejar(v2!.id);
    expect(await doCanal(v2!.id, 'whatsapp')).toMatchObject({ status: 'skipped', reason: 'repeticao_7d' });
    expect(await doCanal(v2!.id, 'tiktok')).toMatchObject({ status: 'scheduled' }); // outro canal: pode
    // 8 dias depois: pode de novo
    await ctx.db.update(scheduleItems).set({ scheduledAt: B('2026-11-19', '10:30'), day: '2026-11-19' }).where(eq(scheduleItems.id, velho!.id));
    await ctx.db.delete(scheduleItems).where(and(eq(scheduleItems.packageId, v2!.id), eq(scheduleItems.channel, 'whatsapp')));
    await svc.planejar(v2!.id);
    expect(await doCanal(v2!.id, 'whatsapp')).toMatchObject({ status: 'scheduled' });
  });

  test('no máximo 2 produtos do mesmo vendedor por canal por dia', async () => {
    await ligar('whatsapp', 'instagram_stories');
    const { svc, f } = agenda();
    f.clock = B('2026-11-27', '07:00');
    const ps = [await aprovado({ shopId: 'loja1' }), await aprovado({ shopId: 'loja1', category: 'cozinha' }), await aprovado({ shopId: 'loja1', category: 'pets' }), await aprovado({ shopId: 'loja2' })];
    for (const p of ps) await svc.planejar(p.packageId);
    expect((await doCanal(ps[0]!.packageId, 'whatsapp'))!.status).toBe('scheduled');
    expect((await doCanal(ps[1]!.packageId, 'whatsapp'))!.status).toBe('scheduled');
    // 3º da mesma loja no dia: fica na fila (pode sair noutro dia); o da loja2, que veio depois, passa na frente
    expect(await doCanal(ps[2]!.packageId, 'whatsapp')).toMatchObject({ status: 'queued' });
    expect((await doCanal(ps[3]!.packageId, 'whatsapp'))!.status).toBe('scheduled');
    // o teto é por canal
    expect(await doCanal(ps[2]!.packageId, 'instagram_stories')).toMatchObject({ status: 'queued' });
  });

  test('teto diário do canal e teto compartilhado do Instagram', async () => {
    await ligar('whatsapp', 'instagram_reels', 'instagram_stories');
    const cfg = structuredClone(CFG);
    cfg.canais.whatsapp.tetoDiario = 1;
    cfg.tetosCompartilhados[0]!.tetoDiario = 3;
    const { svc, f } = agenda({ cfg });
    f.clock = B('2026-11-27', '07:00');
    const a = await aprovado();
    const b = await aprovado({ category: 'cozinha' });
    await svc.planejar(a.packageId);
    await svc.planejar(b.packageId);
    expect((await doCanal(a.packageId, 'whatsapp'))!.status).toBe('scheduled');
    expect(await doCanal(b.packageId, 'whatsapp')).toMatchObject({ status: 'queued' });
    // Instagram: a ocupa reels + stories (2), b ocupa reels (3) e o stories de b passa do teto compartilhado
    expect((await doCanal(b.packageId, 'instagram_reels'))!.status).toBe('scheduled');
    expect(await doCanal(b.packageId, 'instagram_stories')).toMatchObject({ status: 'queued' });
  });

  test('variedade de categoria: não põe a mesma categoria em horários vizinhos quando há outra opção', async () => {
    await ligar('whatsapp');
    const { svc, f } = agenda();
    f.clock = B('2026-11-27', '07:00');
    const a = await aprovado({ category: 'casa' });
    const b = await aprovado({ category: 'casa' });
    const c = await aprovado({ category: 'cozinha' });
    for (const p of [a, b, c]) await svc.planejar(p.packageId);
    const h = async (p: { packageId: string }) => hm((await doCanal(p.packageId, 'whatsapp'))!.scheduledAt);
    expect(await h(a)).toBe('08:00');
    expect(await h(b)).toBe('13:00'); // 10:30 ficaria colado no 08:00 (casa)
    expect(await h(c)).toBe('10:30');
  });

  test('variedade: quando todo horário livre tem vizinho igual, escolhe o com menos vizinhos iguais', async () => {
    await ligar('whatsapp');
    const { svc, f } = agenda();
    f.clock = B('2026-11-27', '07:00');
    const ps = [];
    for (let i = 0; i < 4; i++) ps.push(await aprovado({ category: 'cozinha' }));
    for (const p of ps) await svc.planejar(p.packageId);
    const hs = await Promise.all(ps.map(async (p) => hm((await doCanal(p.packageId, 'whatsapp'))!.scheduledAt)));
    // 08:00, 13:00, 18:30 sem vizinho igual; o 4º: 10:30 e 15:30 têm 2 vizinhos cozinha, 21:30 só 1
    expect(hs).toEqual(['08:00', '13:00', '18:30', '21:30']);
  });

  test('pedido de novo criativo: só agenda o criativo novo depois de aprovado; a versão nova cancela a velha', async () => {
    await ligar('whatsapp');
    const { productId } = await produtoPronto(ctx);
    const p1 = (await ctx.post('/v1/packages', { productId })).body;
    await ctx.post(`/v1/packages/${p1.id}/decision`, { version: 1, decision: 'regenerate' });
    expect(await itens()).toHaveLength(0);
    const p2 = (await ctx.post('/v1/packages', { productId })).body;
    expect(await itens()).toHaveLength(0); // aberto, ainda não aprovado
    await ctx.post(`/v1/packages/${p2.id}/decision`, { version: 2, decision: 'approve' });
    expect(await itens(p2.id)).toMatchObject([{ channel: 'whatsapp', status: 'scheduled' }]);
    // aprovado de novo numa v3: o item da v2 que ainda não saiu é cancelado
    const p3 = (await ctx.post('/v1/packages', { productId })).body;
    await ctx.post(`/v1/packages/${p3.id}/decision`, { version: 3, decision: 'approve' });
    expect(await doCanal(p2.id, 'whatsapp')).toMatchObject({ status: 'cancelled', reason: 'nova_versao' });
    expect(await doCanal(p3.id, 'whatsapp')).toMatchObject({ status: 'scheduled' });
  });

  test('reprovar depois da aprovação automática cancela os itens que ainda não saíram', async () => {
    await ligar('whatsapp');
    const { productId } = await produtoPronto(ctx);
    const p = (await ctx.post('/v1/packages', { productId })).body;
    await ctx.app.approval.decide(p.id, { decision: 'approve', via: 'auto' });
    await ctx.app.approval.revertAuto(p.id, 'telegram');
    expect(await doCanal(p.id, 'whatsapp')).toMatchObject({ status: 'cancelled', reason: 'reprovado' });
  });
});

describe('disparo: recheck de preço e publicador dry-run', () => {
  async function agendado(o: Parameters<typeof aprovado>[0] = {}) {
    await ligar('whatsapp', 'instagram_reels');
    const p = await aprovado({ checkedAt: B('2026-11-27', '07:00'), ...o });
    return p;
  }

  test('preço igual → publica (dry-run grava texto, mídia e link)', async () => {
    const { svc, f } = agenda({ publishers: { whatsapp: dryRunPublisher(), instagram_reels: dryRunPublisher() } });
    f.clock = B('2026-11-27', '07:30');
    const p = await agendado();
    await svc.planejar(p.packageId);
    f.clock = B('2026-11-27', '08:00'); // conferido às 07:00: 60 min, ainda vale
    expect(await svc.despachar()).toMatchObject({ published: 1 });
    expect(f.rechecks).toEqual([]);
    const wa = (await doCanal(p.packageId, 'whatsapp'))!;
    expect(wa.status).toBe('published');
    const [pub] = await ctx.db.select().from(publications);
    expect(pub).toMatchObject({ scheduleItemId: wa.id, network: 'whatsapp', channel: 'whatsapp', dryRun: true, externalId: null });
    expect(pub!.payload).toMatchObject({ canal: 'whatsapp', texto: expect.stringContaining('#publi'), midia: { tipo: 'photo', caminho: `produtos/${p.productId}/foto.jpg` }, link: LINK, precoCents: 1099 });
    // P14: texto gerado na hora, com a hora do recheck (07:00) e 1 link só
    const texto = (pub!.payload as PublishPayload).texto;
    expect(texto).toContain('Conferido hoje às 07:00. Preço pode mudar.');
    expect(texto.match(/https?:\/\/\S+/g)).toEqual([LINK]);
    expect(texto).toContain('Por R$ 10,99');
    // Reels (12:00) usa o vídeo; preço conferido há > 60 min → recheck antes
    f.clock = B('2026-11-27', '12:00');
    expect(await svc.despachar()).toMatchObject({ published: 1 });
    expect(f.rechecks).toEqual([p.productId]);
    const reels = await ctx.db.select().from(publications).where(eq(publications.channel, 'instagram_reels'));
    expect(reels[0]!.payload).toMatchObject({ midia: { tipo: 'video', caminho: `produtos/${p.productId}/video/v2.mp4` } });
    // P15: a legenda do Reel sai na hora: nome curto, POR, conferido às 12:00 (o recheck), Link na bio, #publi, Feito com IA
    const tr = (reels[0]!.payload as PublishPayload).texto;
    expect(tr).toMatch(/\nPor R\$ 10,99\nConferido hoje às 12:00\. Preço pode mudar\.\nLink na bio\n#publi\nFeito com IA$/);
    expect(tr).not.toMatch(/https?:\/\//);
  });

  test('preço mudou → não publica, marca changed (o pacote todo), pede novo criativo e avisa "preço mudou, refaço o vídeo" uma vez', async () => {
    const { svc, f } = agenda({ recheck: async (pid, ff) => void (await ctx.db.update(listings).set({ priceCents: 1299, priceCheckedAt: ff.clock }).where(eq(listings.productId, pid))) });
    f.clock = B('2026-11-27', '07:30');
    const p = await agendado({ checkedAt: B('2026-11-27', '06:00') });
    await svc.planejar(p.packageId);
    f.clock = B('2026-11-27', '08:00');
    expect(await svc.despachar()).toMatchObject({ changed: 1, published: 0 });
    expect(f.published).toEqual([]);
    expect(await doCanal(p.packageId, 'whatsapp')).toMatchObject({ status: 'changed', reason: 'preco_mudou' });
    expect(await doCanal(p.packageId, 'instagram_reels')).toMatchObject({ status: 'changed', reason: 'preco_mudou' });
    // P27d: + 1 aviso do slot (fila vazia, slot perdido)
    const reaprove = f.notes.filter((t) => /preço mudou:.*refaço o vídeo com o preço novo/is.test(t));
    expect(reaprove).toHaveLength(1);
    expect(reaprove[0]).toContain('R$ 10,99');
    expect(reaprove[0]).toContain('R$ 12,99');
    expect(f.notes.filter((t) => /Fila vazia: slot perdido/.test(t))).toHaveLength(1);
    expect(await ctx.db.select().from(creativeRequests).where(eq(creativeRequests.sourcePackageId, p.packageId))).toHaveLength(1);
    expect(await ctx.db.select().from(publications)).toHaveLength(0);
    // nada mais sai desse pacote
    f.clock = B('2026-11-27', '12:00');
    expect(await svc.despachar()).toMatchObject({ published: 0, changed: 0 });
    expect(f.notes).toHaveLength(2);
  });

  test('falha no recheck → skipped com motivo; não publica', async () => {
    const { svc, f } = agenda({ recheck: async () => { throw new RuleError(404, 'offer_not_found'); } });
    f.clock = B('2026-11-27', '07:30');
    const p = await agendado({ checkedAt: B('2026-11-27', '06:00') });
    await svc.planejar(p.packageId);
    f.clock = B('2026-11-27', '08:00');
    expect(await svc.despachar()).toMatchObject({ skipped: 1 });
    expect(await doCanal(p.packageId, 'whatsapp')).toMatchObject({ status: 'skipped', reason: 'recheck_falhou:offer_not_found' });
    expect(f.published).toEqual([]);
  });

  test('recheck que não atualiza a hora também não publica (preço sem conferência ≤ 60 min)', async () => {
    const { svc, f } = agenda({ recheck: async () => {} });
    f.clock = B('2026-11-27', '07:30');
    const p = await agendado({ checkedAt: B('2026-11-27', '06:00') });
    await svc.planejar(p.packageId);
    f.clock = B('2026-11-27', '08:00');
    await svc.despachar();
    expect(await doCanal(p.packageId, 'whatsapp')).toMatchObject({ status: 'skipped', reason: 'recheck_falhou:sem_conferencia' });
  });

  test('item vencido há muito tempo (Core parado) ou dentro do silêncio não publica', async () => {
    const { svc, f } = agenda();
    f.clock = B('2026-11-27', '07:30');
    const p = await agendado();
    await svc.planejar(p.packageId);
    f.clock = B('2026-11-27', '09:00'); // 08:00 + 60 min > tolerância de 30
    await svc.despachar();
    expect(await doCanal(p.packageId, 'whatsapp')).toMatchObject({ status: 'skipped', reason: 'atrasado' });
    // item posto à mão às 21:59 e despachado às 22:05 (silêncio)
    const q = await aprovado({ category: 'pets' });
    await ctx.db.insert(scheduleItems).values({ packageId: q.packageId, productId: q.productId, network: 'whatsapp', channel: 'whatsapp', platform: 'shopee', scheduledAt: B('2026-11-27', '21:59'), day: '2026-11-27', mode: 'semi' });
    f.clock = B('2026-11-27', '22:05');
    await svc.despachar();
    expect(await doCanal(q.packageId, 'whatsapp')).toMatchObject({ status: 'skipped', reason: 'janela_silencio' });
  });

  test('pacote que deixou de valer (reprovado depois) → cancelled, nada publica', async () => {
    const { svc, f } = agenda();
    f.clock = B('2026-11-27', '07:30');
    const p = await agendado();
    await svc.planejar(p.packageId);
    await ctx.db.update(approvalPackages).set({ status: 'rejected' }).where(eq(approvalPackages.id, p.packageId));
    f.clock = B('2026-11-27', '08:00');
    await svc.despachar();
    expect(await doCanal(p.packageId, 'whatsapp')).toMatchObject({ status: 'cancelled', reason: 'pacote_desatualizado' });
    expect(f.published).toEqual([]);
  });

  test('dry-run nunca chama rede', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => { throw new Error('rede chamada no dry-run'); });
    const { svc, f } = agenda({ publishers: { whatsapp: dryRunPublisher(), instagram_reels: dryRunPublisher(), instagram_stories: dryRunPublisher(), tiktok: dryRunPublisher() } });
    await ligar('instagram_stories', 'tiktok');
    f.clock = B('2026-11-27', '07:30');
    const p = await agendado();
    await svc.planejar(p.packageId);
    for (const h of ['08:00', '09:00', '12:00', '12:30']) {
      f.clock = B('2026-11-27', h);
      await svc.despachar();
    }
    expect((await ctx.db.select().from(publications)).map((x) => x.channel).sort()).toEqual(['instagram_reels', 'instagram_stories', 'tiktok', 'whatsapp']);
    expect((await ctx.db.select().from(publications)).every((x) => x.dryRun)).toBe(true);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(dryRunPublisher().dryRun).toBe(true);
  });

  test('P20: WhatsApp real sai com link próprio da publicação (subId = id da publicação) e a publicação guarda esse id', async () => {
    const enviados: PublishPayload[] = [];
    const wa: Publisher = { dryRun: false, async publish(p) { enviados.push(p); return { externalId: 'MSG1' }; } };
    const pedidos: [string, string][] = [];
    const { svc, f } = agenda({ publishers: { whatsapp: wa }, linkDaPublicacao: async (u, id) => (pedidos.push([u, id]), 'https://s.shopee.com.br/FICTsh09x') });
    f.clock = B('2026-11-27', '07:30');
    const p = await agendado();
    await ctx.db.update(listings).set({ sourceUrl: 'https://shopee.com.br/product/383864148/26444674638' }).where(eq(listings.id, p.listingId));
    await svc.planejar(p.packageId);
    f.clock = B('2026-11-27', '08:00');
    expect(await svc.despachar()).toMatchObject({ published: 1 });
    expect(enviados[0]!.link).toBe('https://s.shopee.com.br/FICTsh09x');
    expect(enviados[0]!.texto).toContain('https://s.shopee.com.br/FICTsh09x');
    expect(enviados[0]!.texto).not.toContain(LINK);
    const [pub] = await ctx.db.select().from(publications);
    expect(pedidos).toEqual([['https://shopee.com.br/product/383864148/26444674638', pub!.id]]);
  });

  test('P20: falha ao gerar o link da publicação → sai com o link do listing (sem atribuição), não deixa de publicar', async () => {
    const enviados: PublishPayload[] = [];
    const wa: Publisher = { dryRun: false, async publish(p) { enviados.push(p); return { externalId: 'MSG1' }; } };
    const { svc, f } = agenda({ publishers: { whatsapp: wa }, linkDaPublicacao: async () => { throw new Error('shopee fora'); } });
    f.clock = B('2026-11-27', '07:30');
    const p = await agendado();
    await ctx.db.update(listings).set({ sourceUrl: 'https://shopee.com.br/product/383864148/26444674638' }).where(eq(listings.id, p.listingId));
    await svc.planejar(p.packageId);
    f.clock = B('2026-11-27', '08:00');
    expect(await svc.despachar()).toMatchObject({ published: 1 });
    expect(enviados[0]!.link).toBe(LINK);
  });

  test('publicador que falha → failed com o erro; os outros itens seguem', async () => {
    const quebra: Publisher = { dryRun: false, async publish() { throw new Error('evolution fora'); } };
    const { svc, f } = agenda({ publishers: { whatsapp: quebra } });
    f.clock = B('2026-11-27', '07:30');
    const p = await agendado();
    await svc.planejar(p.packageId);
    f.clock = B('2026-11-27', '08:00');
    expect(await svc.despachar()).toMatchObject({ failed: 1 });
    expect(await doCanal(p.packageId, 'whatsapp')).toMatchObject({ status: 'failed', error: 'evolution fora' });
    expect((await doCanal(p.packageId, 'instagram_reels'))!.status).toBe('scheduled');
  });

  test('P14: canal indisponível (desconectado / erro de envio) → failed, o canal pausa sozinho e avisa 1 vez; retomar volta os itens', async () => {
    let n = 0;
    const caiu: Publisher = { dryRun: false, async publish() { n++; throw new CanalIndisponivel('desconectado:close'); } };
    const { svc, f } = agenda({ publishers: { whatsapp: caiu } });
    await ligar('whatsapp');
    f.clock = B('2026-11-27', '07:30');
    const ps: Awaited<ReturnType<typeof aprovado>>[] = [];
    for (const cat of ['casa', 'cozinha', 'pets']) {
      const p = await aprovado({ category: cat, checkedAt: B('2026-11-27', '07:00') });
      await svc.planejar(p.packageId);
      ps.push(p);
    }
    f.clock = B('2026-11-27', '08:00');
    expect(await svc.despachar()).toMatchObject({ failed: 1 });
    expect(await doCanal(ps[0]!.packageId, 'whatsapp')).toMatchObject({ status: 'failed' });
    expect(await doCanal(ps[1]!.packageId, 'whatsapp')).toMatchObject({ status: 'paused' });
    expect(await doCanal(ps[2]!.packageId, 'whatsapp')).toMatchObject({ status: 'paused' });
    expect((await ctx.get('/v1/flags')).body.flags.canal_whatsapp).toBe(false);
    // 5 tentativas seguidas de pausar (watchdog, outro despacho) → 1 aviso só
    for (let i = 0; i < 5; i++) await svc.pausarCanal('whatsapp', 'desconectado:close');
    expect(f.notes.filter((t) => t.includes('WhatsApp pausado'))).toHaveLength(1);
    // pausado: nada sai, nem chama o publicador
    f.clock = B('2026-11-27', '10:30');
    await svc.despachar();
    expect(n).toBe(1);
    // retomar: os itens em pausa voltam para a agenda e saem no horário
    expect(await svc.retomarCanal('whatsapp')).toBe(2);
    expect(await doCanal(ps[1]!.packageId, 'whatsapp')).toMatchObject({ status: 'scheduled' });
  });

  test('P14: trava do publicador (EnvioRecusado) → skipped com o motivo, sem pausar o canal', async () => {
    const recusa: Publisher = { dryRun: false, async publish() { throw new EnvioRecusado('intervalo_minimo'); } };
    const { svc, f } = agenda({ publishers: { whatsapp: recusa } });
    await ligar('whatsapp');
    f.clock = B('2026-11-27', '07:30');
    const p = await aprovado({ checkedAt: B('2026-11-27', '07:00') });
    await svc.planejar(p.packageId);
    f.clock = B('2026-11-27', '08:00');
    expect(await svc.despachar()).toMatchObject({ skipped: 1 });
    expect(await doCanal(p.packageId, 'whatsapp')).toMatchObject({ status: 'skipped', reason: 'intervalo_minimo' });
    expect(f.notes).toHaveLength(0);
  });
});

describe('visibilidade', () => {
  test('GET /v1/agenda?dia=hoje|amanha|AAAA-MM-DD', async () => {
    await ligar('whatsapp', 'instagram_reels');
    const { productId } = await produtoPronto(ctx, { title: 'Organizador de Gaveta' });
    const p = (await ctx.post('/v1/packages', { productId })).body;
    await ctx.post(`/v1/packages/${p.id}/decision`, { version: 1, decision: 'approve' });
    const hoje = await ctx.get('/v1/agenda?dia=hoje');
    expect(hoje.status).toBe(200);
    expect(hoje.body).toMatchObject({ dia: '2026-11-26', canais: { whatsapp: true, instagram_reels: true, instagram_stories: false, tiktok: false } });
    expect(hoje.body.itens).toEqual([
      expect.objectContaining({ canal: 'instagram_reels', hora: '20:30', status: 'scheduled' }),
      expect.objectContaining({ canal: 'whatsapp', hora: '21:30', status: 'scheduled', produto: 'Organizador de Gaveta', categoria: 'casa', vitrine: expect.any(Number) }),
    ]);
    const amanha = await ctx.get('/v1/agenda?dia=amanha');
    expect(amanha.body.dia).toBe('2026-11-27');
    expect(amanha.body.itens).toEqual([]);
    expect((await ctx.get('/v1/agenda?dia=2026-11-26')).body.itens).toHaveLength(2);
    expect((await ctx.get('/v1/agenda')).body.dia).toBe('2026-11-26');
    expect((await ctx.get('/v1/agenda?dia=ontem')).status).toBe(400);
    expect((await ctx.get('/v1/agenda', ctx.KEY.shopee)).status).toBe(200);
  });

  test('texto da agenda para o Telegram: horários por canal e canais desligados', async () => {
    await ligar('whatsapp');
    const { svc, f } = agenda();
    f.clock = B('2026-11-27', '07:00');
    const a = await aprovado({ title: 'Organizador de Gaveta' });
    await svc.planejar(a.packageId);
    const t = await svc.textoAgenda('2026-11-27');
    expect(t).toContain('27/11');
    expect(t).toContain('08:00');
    expect(t).toContain('Organizador de Gaveta');
    expect(t).toMatch(/desligad/);
    // P14: a fila aparece no texto
    const cfg = structuredClone(CFG);
    cfg.canais.whatsapp.tetoDiario = 1;
    const outro = agenda({ cfg });
    outro.f.clock = f.clock;
    const b = await aprovado({ title: 'Cabide' });
    await outro.svc.planejar(b.packageId);
    expect(await outro.svc.textoAgenda('2026-11-27')).toContain('Na fila: 1');
  });
});
