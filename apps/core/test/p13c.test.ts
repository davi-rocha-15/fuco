// P13c: o sistema volta a produzir sozinho. Busca agendada pelo próprio Core (respeita a cota do Groq), planejador
// por canal de hora em hora (canal ligado depois pega os aprovados antigos, sem duplicar) e pedido de novo criativo
// que falha 3 vezes vira `failed` com 1 aviso.
import { createHash, randomBytes } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { loadAberturas } from '../src/agentes/aberturas.js';
import { loadAgentesConfig } from '../src/agentes/config.js';
import { createAgentesService, type PassosDePreparo } from '../src/agentes/service.js';
import { startAgentesTick } from '../src/agentes/tick.js';
import { loadAgendaConfig, type Channel } from '../src/agenda/config.js';
import { createAgendaService, type Publisher } from '../src/agenda/service.js';
import { startPlanejador } from '../src/agenda/tick.js';
import { agentCandidates, approvalPackages, creativeRequests, listings, media, products, renderJobs, scheduleItems } from '../src/db/schema.js';
import { RuleError } from '../src/errors.js';
import { loadCategorias } from '../src/integrations/shopee/categorias.js';
import type { Offer, ShopeeAdapter } from '../src/integrations/shopee/index.js';
import { loadReviewRules } from '../src/review/rules.js';
import { setFlag } from '../src/services/flags.js';
import { RULES, setupTestApp, type TestCtx } from './support/app.js';
import { LINK, NOW } from './support/package.js';

let ctx: TestCtx;
beforeAll(async () => { ctx = await setupTestApp(); });
afterAll(() => ctx.close());
beforeEach(async () => { await ctx.reset(); ctx.clock.set(NOW); });

/** HH:MM em America/Bahia de um dia → Date (UTC-3 fixo). */
const B = (day: string, hhmm: string) => new Date(`${day}T${hhmm}:00.000-03:00`);
const hm = (d: Date) => new Intl.DateTimeFormat('en-GB', { timeZone: 'America/Bahia', hour: '2-digit', minute: '2-digit', hour12: false }).format(d);

// ------------------------------------------------------------------ busca agendada
const baseCfg = { ...loadAgentesConfig(), pausaEntreAbasMs: 0, llmEspacoMs: 0 };
const GROQ = baseCfg.reserva.modelo;
const oferta = (itemId: string, shopId: string, title: string): Offer => ({
  itemId, shopId, title, priceCents: 1099, originalPriceCents: null, discountPercent: null,
  imageUrls: ['https://cf.shopee.com.br/file/abc'], productUrl: `https://shopee.com.br/product/${shopId}/${itemId}`, offerLink: 'x',
  sales: 100, rating: 4.8, commissionRateBp: 500, productCatIds: [100636],
});

function servicoAgentes(o: { shopee?: ShopeeAdapter; gateway?: any; passos?: PassosDePreparo; notify?: any } = {}) {
  const passos: PassosDePreparo = o.passos ?? { prepararProduto: async () => null, recheck: async () => {}, enfileirar: async () => {} };
  return createAgentesService({
    db: ctx.db, cfg: baseCfg, aberturas: loadAberturas(), now: ctx.clock.now, random: Math.random,
    approval: ctx.app.approval, budget: ctx.controller, rules: { ...loadReviewRules(), links: RULES }, categorias: loadCategorias(), imageHosts: ['cf.shopee.com.br'],
    shopee: o.shopee, passos, gateway: o.gateway, notify: o.notify, log: () => {},
  });
}

describe('busca agendada (sem Paperclip)', () => {
  test('roda a busca e confirma pelo Groq, com todas as regras (personalizado fora)', async () => {
    let chamadas = 0;
    const shopee = { searchOffers: async (q: { productCatId?: number }) => { chamadas++; return q.productCatId === 100636 ? [oferta('1', 'a', 'Organizador de gaveta'), oferta('2', 'b', 'Caneca personalizada com nome')] : []; } } as unknown as ShopeeAdapter;
    const gateway = { complete: async () => ({ ok: true, text: '{"manter":["1"]}', provider: 'groq', model: GROQ, attempts: 1 }) };
    const svc = servicoAgentes({ shopee, gateway });
    const r = await svc.buscaAgendada();
    expect(r).toMatchObject({ status: 'ok', busca: { proposed: 1 }, confirmacao: { selected: 1, via: 'groq' } });
    expect(chamadas).toBeGreaterThan(0);
    const cs = await ctx.db.select().from(agentCandidates);
    expect(cs.find((c) => c.itemId === '1')!.status).toBe('selected');
    expect(cs.find((c) => c.itemId === '2')).toMatchObject({ status: 'skipped', skipReason: 'personalizado' });
  });

  test('respeita a cota do Groq: com pouca cota sobrando não busca nem chama LLM', async () => {
    let chamadas = 0;
    let llm = 0;
    const shopee = { searchOffers: async () => { chamadas++; return [oferta('1', 'a', 'Organizador de gaveta')]; } } as unknown as ShopeeAdapter;
    const gateway = { complete: async () => { llm++; return { ok: true, text: '{"manter":["1"]}', provider: 'groq', model: GROQ, attempts: 1 }; } };
    const q = (await ctx.controller.llmQuota()).models.find((m) => m.model === GROQ)!;
    await ctx.controller.recordLlmRequests('x', GROQ, q.remaining - baseCfg.buscaAgendada.cotaMinimaGroq + 1);
    const r = await servicoAgentes({ shopee, gateway }).buscaAgendada();
    expect(r).toMatchObject({ status: 'sem_cota' });
    expect(chamadas).toBe(0);
    expect(llm).toBe(0);
  });

  test('o relógio dos agentes roda a busca nos horários da config (07:00, 11:00, 15:00), 1 vez por horário', async () => {
    let clock = B('2026-12-04', '06:50');
    const runs: string[] = [];
    const svc = {
      confirmarSeParado: async () => null,
      preparar: async () => ({ packaged: 0, started: 0, failed: 0, autoApproved: 0 }),
      processarPedidos: async () => ({ started: 0, packaged: 0, failed: 0 }),
      resumoDiario: async () => ({ sent: 0 }),
      buscaAgendada: async () => { runs.push(hm(clock)); return { status: 'ok' as const }; },
    };
    const t = startAgentesTick({ svc: svc as any, cfg: { ...baseCfg, buscaAgendada: { ligada: true, horarios: ['07:00', '11:00', '15:00'], cotaMinimaGroq: 20 } }, now: () => clock, log: () => {}, warn: () => {} });
    await t.runOnce();
    expect(runs).toEqual([]);
    clock = B('2026-12-04', '07:01');
    await t.runOnce();
    clock = B('2026-12-04', '07:03');
    await t.runOnce();
    expect(runs).toEqual(['07:01']);
    clock = B('2026-12-04', '11:02');
    await t.runOnce();
    clock = B('2026-12-04', '16:00');
    await t.runOnce();
    clock = B('2026-12-05', '07:00');
    await t.runOnce();
    expect(runs).toEqual(['07:01', '11:02', '16:00', '07:00']);
    t.stop();
  });

  test('busca agendada desligada na config: o relógio não busca', async () => {
    const runs: number[] = [];
    const svc = {
      confirmarSeParado: async () => null,
      preparar: async () => ({ packaged: 0, started: 0, failed: 0, autoApproved: 0 }),
      processarPedidos: async () => ({ started: 0, packaged: 0, failed: 0 }),
      resumoDiario: async () => ({ sent: 0 }),
      buscaAgendada: async () => { runs.push(1); return { status: 'ok' as const }; },
    };
    const t = startAgentesTick({ svc: svc as any, cfg: { ...baseCfg, buscaAgendada: { ligada: false, horarios: ['07:00'], cotaMinimaGroq: 20 } }, now: () => B('2026-12-04', '08:00'), log: () => {}, warn: () => {} });
    await t.runOnce();
    expect(runs).toEqual([]);
    t.stop();
  });
});

// ------------------------------------------------------------------ planejador por canal
const CFG = loadAgendaConfig();

function agenda() {
  const spy: Publisher = { dryRun: true, async publish() { return { externalId: null }; } };
  let clock = NOW;
  const svc = createAgendaService({
    db: ctx.db, cfg: CFG, now: () => clock, recheck: async () => {},
    publishers: { whatsapp: spy, instagram_reels: spy, instagram_stories: spy, tiktok: spy, youtube_shorts: spy, tiktok_manual: spy },
    log: () => {},
  });
  return { svc, at: (d: Date) => { clock = d; } };
}

async function ligar(...canais: Channel[]) {
  for (const c of canais) await setFlag(ctx.db, `canal_${c}`, true);
}

/** Produto com listing, pacote aprovado (decidido em `decidedAt`) direto no banco. */
async function aprovado(o: { category?: string; decidedAt?: Date; shopId?: string } = {}) {
  const title = `Produto ${randomBytes(3).toString('hex')}`;
  const productId = (await ctx.post('/v1/products', { title, category: o.category ?? 'casa', researchReason: 'teste' })).body.id as string;
  const l = await ctx.post('/v1/listings', { productId, platform: 'shopee', affiliateUrl: LINK, linkSource: 'generated' });
  await ctx.db.update(listings).set({ priceCents: 1099, priceCheckedAt: NOW }).where(eq(listings.id, l.body.id));
  if (o.shopId) await ctx.db.insert(agentCandidates).values({ day: '2026-11-26', itemId: randomBytes(6).toString('hex'), shopId: o.shopId, title, aba: o.category ?? 'casa', status: 'packaged', productId });
  const snapshot = { listings: [{ id: l.body.id, platform: 'shopee', priceCents: 1099, priceCheckedAt: NOW.toISOString() }] };
  const [pkg] = await ctx.db.insert(approvalPackages).values({ productId, version: 1, status: 'approved', decidedAt: o.decidedAt ?? NOW, decidedVia: 'api', snapshot }).returning();
  return { productId, packageId: pkg!.id };
}
const itens = () => ctx.db.select().from(scheduleItems);

describe('planejador por canal', () => {
  test('canal ligado depois recebe os aprovados antigos (FIFO pela aprovação), dentro do teto do dia', async () => {
    await ligar('whatsapp');
    const { svc, at } = agenda();
    at(B('2026-11-26', '09:00'));
    const velho = await aprovado({ decidedAt: B('2026-11-24', '10:00'), category: 'casa' });
    const medio = await aprovado({ decidedAt: B('2026-11-25', '10:00'), category: 'pets' });
    const novo = await aprovado({ decidedAt: B('2026-11-26', '08:00'), category: 'cozinha' });
    // aprovados quando só o WhatsApp estava ligado
    for (const p of [velho, medio, novo]) await svc.planejar(p.packageId);
    expect((await itens()).every((i) => i.channel === 'whatsapp')).toBe(true);
    // Reels ligado depois: o planejador completa a agenda com os aprovados antigos
    await ligar('instagram_reels');
    const r = await svc.planejarCanais();
    expect(r.enfileirados).toBe(3);
    const reels = (await itens()).filter((i) => i.channel === 'instagram_reels');
    expect(reels).toHaveLength(3);
    const agendados = reels.filter((i) => i.status === 'scheduled').sort((a, b) => a.scheduledAt.getTime() - b.scheduledAt.getTime());
    expect(agendados.length).toBe(Math.min(3, CFG.canais.instagram_reels.tetoDiario, CFG.canais.instagram_reels.slots.length));
    // FIFO: o aprovado mais antigo pega o primeiro horário
    expect(agendados[0]!.packageId).toBe(velho.packageId);
    expect(agendados.every((i) => i.day === '2026-11-26')).toBe(true);
  });

  test('não duplica item: rodar de novo não cria nada (índice pacote+canal)', async () => {
    await ligar('whatsapp', 'youtube_shorts');
    const { svc, at } = agenda();
    at(B('2026-11-26', '09:00'));
    await aprovado();
    await aprovado({ category: 'pets' });
    const a = await svc.planejarCanais();
    expect(a.enfileirados).toBe(4);
    const antes = (await itens()).length;
    const b = await svc.planejarCanais();
    expect(b.enfileirados).toBe(0);
    expect((await itens()).length).toBe(antes);
  });

  test('só pacote aprovado e vigente (versão atual); canal desligado não recebe', async () => {
    await ligar('whatsapp');
    const { svc, at } = agenda();
    at(B('2026-11-26', '09:00'));
    const p = await aprovado();
    // v2 pendente do mesmo produto: a v1 aprovada deixou de ser vigente
    await ctx.db.insert(approvalPackages).values({ productId: p.productId, version: 2, status: 'pending' });
    const q = await aprovado({ category: 'pets' });
    await ctx.db.update(approvalPackages).set({ status: 'rejected' }).where(eq(approvalPackages.id, q.packageId));
    expect((await svc.planejarCanais()).enfileirados).toBe(0);
    expect(await itens()).toHaveLength(0);
  });

  test('regras valem: 7 dias sem repetir no canal e teto por vendedor', async () => {
    await ligar('whatsapp');
    const { svc, at } = agenda();
    at(B('2026-11-26', '07:00'));
    // produto já publicado no WhatsApp há 2 dias por outra versão: a versão nova vira skipped (repetição)
    const p = await aprovado();
    await ctx.db.update(approvalPackages).set({ status: 'regenerate' }).where(eq(approvalPackages.id, p.packageId));
    await ctx.db.insert(scheduleItems).values({ packageId: p.packageId, productId: p.productId, network: 'whatsapp', channel: 'whatsapp', scheduledAt: B('2026-11-24', '10:30'), day: '2026-11-24', mode: 'semi', status: 'published' });
    await ctx.db.insert(approvalPackages).values({ productId: p.productId, version: 2, status: 'approved', decidedAt: NOW, decidedVia: 'api', snapshot: {} });
    // 3 do mesmo vendedor: só 2 por dia no canal
    for (const cat of ['pets', 'cozinha', 'beleza']) await aprovado({ shopId: 'S', category: cat });
    await svc.planejarCanais();
    const w = (await itens()).filter((i) => i.channel === 'whatsapp' && i.status !== 'published');
    expect(w.find((i) => i.productId === p.productId)).toMatchObject({ status: 'skipped', reason: `repeticao_${CFG.repeticaoDias}d` });
    expect(w.filter((i) => i.status === 'scheduled')).toHaveLength(2);
    expect(w.filter((i) => i.status === 'queued')).toHaveLength(1);
  });

  test('o relógio do planejador roda de hora em hora; erro vira aviso', async () => {
    const warns: any[] = [];
    let n = 0;
    let falha = false;
    const t = startPlanejador({ svc: { planejarCanais: async () => { n++; if (falha) throw new Error('banco fora'); return { enfileirados: 1, agendados: 1 }; } }, everyMs: 3_600_000, log: () => {}, warn: (e) => warns.push(e) });
    await t.runOnce();
    falha = true;
    await t.runOnce();
    expect(n).toBe(2);
    expect(warns).toEqual([{ type: 'agenda.planejador_falhou', err: 'banco fora' }]);
    t.stop();
  });
});

// ------------------------------------------------------------------ pedido que falha na revisão
describe('pedido de novo criativo que falha na revisão', () => {
  test('falha 3 vezes → failed, para de tentar e manda 1 aviso com o motivo', async () => {
    const title = 'Organizador de gaveta';
    const productId = (await ctx.post('/v1/products', { title, category: 'casa', researchReason: 'teste' })).body.id as string;
    const l = await ctx.post('/v1/listings', { productId, platform: 'shopee', affiliateUrl: LINK, linkSource: 'generated' });
    await ctx.db.update(listings).set({ priceCents: 1099, priceCheckedAt: NOW }).where(eq(listings.id, l.body.id));
    const [src] = await ctx.db.insert(approvalPackages).values({ productId, version: 1, status: 'regenerate', decidedAt: new Date(NOW.getTime() - 3_600_000), decidedVia: 'telegram' }).returning();
    // render novo já pronto (depois da decisão)
    const sha = createHash('sha256').update(randomBytes(8)).digest('hex');
    const [v] = await ctx.db.insert(media).values({ productId, kind: 'video', path: `produtos/${productId}/video/${sha}.mp4`, sha256: sha, origin: 'render', mimeType: 'video/mp4', sizeBytes: 1000, durationMs: 30_000 }).returning({ id: media.id });
    await ctx.db.insert(renderJobs).values({ productId, status: 'done', finishedAt: NOW, mediaId: v!.id, props: {} });
    const [req] = await ctx.db.insert(creativeRequests).values({ productId, sourcePackageId: src!.id }).returning();
    let rechecks = 0;
    const notes: string[] = [];
    const passos: PassosDePreparo = {
      prepararProduto: async () => null,
      recheck: async () => { rechecks++; throw new RuleError(422, 'review_failed', 'legenda sem #publi'); },
      enfileirar: async () => {},
    };
    const svc = servicoAgentes({ passos, notify: async (t: string) => void notes.push(t) });
    await svc.processarPedidos();
    await svc.processarPedidos();
    expect((await ctx.db.select().from(creativeRequests).where(eq(creativeRequests.id, req!.id)))[0]).toMatchObject({ status: 'open', attempts: 2 });
    expect(notes).toEqual([]);
    expect(await svc.processarPedidos()).toMatchObject({ failed: 1 });
    expect((await ctx.db.select().from(creativeRequests).where(eq(creativeRequests.id, req!.id)))[0]).toMatchObject({ status: 'failed', attempts: 3, lastError: 'review_failed: legenda sem #publi' });
    await svc.processarPedidos();
    expect(rechecks).toBe(3);
    expect(notes).toHaveLength(1);
    expect(notes[0]).toContain('review_failed');
    expect(notes[0]).toContain('legenda sem #publi');
    expect(notes[0]).toContain((await ctx.db.select().from(products).where(eq(products.id, productId)))[0]!.title);
  });
});

describe('rotas P13c', () => {
  test('POST /v1/agenda/planejar roda o planejador (admin)', async () => {
    await ligar('whatsapp');
    ctx.clock.set(B('2026-11-26', '09:00'));
    await aprovado();
    const r = await ctx.post('/v1/agenda/planejar', {});
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ enfileirados: 1, agendados: 1 });
  });
});
