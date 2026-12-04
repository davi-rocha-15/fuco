// Agentes (P12): busca e seleção, limites, preparo, "Pedir outro", aprovação automática, despertares e reserva.
import { createHash, randomBytes } from 'node:crypto';
import { desc, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { loadAberturas } from '../src/agentes/aberturas.js';
import { loadAgentesConfig } from '../src/agentes/config.js';
import { createAgentesService, type PassosDePreparo } from '../src/agentes/service.js';
import { agentCandidates, agentOpenings, approvalPackages, captions, creativeRequests, listings, media, products, renderJobs, scheduleItems } from '../src/db/schema.js';
import { setFlag } from '../src/services/flags.js';
import { loadCategorias } from '../src/integrations/shopee/categorias.js';
import type { Offer, ShopeeAdapter } from '../src/integrations/shopee/index.js';
import { loadReviewRules } from '../src/review/rules.js';
import { RULES } from './support/app.js';
import { setupTestApp, type TestCtx } from './support/app.js';
import { LINK, NOW, produtoPronto } from './support/package.js';

let ctx: TestCtx;
beforeAll(async () => {
  ctx = await setupTestApp();
});
afterAll(() => ctx.close());
beforeEach(async () => {
  await ctx.reset();
  ctx.clock.set(NOW);
});

const baseCfg = { ...loadAgentesConfig(), pausaEntreAbasMs: 0, llmEspacoMs: 0 };
const categorias = loadCategorias();
const oferta = (itemId: string, shopId: string, title: string, over: Partial<Offer> = {}): Offer => ({
  itemId, shopId, title, priceCents: 1099, originalPriceCents: null, discountPercent: null,
  imageUrls: ['https://cf.shopee.com.br/file/abc'], productUrl: `https://shopee.com.br/product/${shopId}/${itemId}`, offerLink: 'x',
  sales: 100, rating: 4.8, commissionRateBp: 500, productCatIds: [100636], ...over,
});

/** Shopee de mentira: cada aba (productCatId) devolve a lista dada. */
const shopeeCom = (porCat: Record<number, Offer[]>): ShopeeAdapter =>
  ({ searchOffers: async (o: { productCatId?: number }) => porCat[o.productCatId ?? 0] ?? [], getOffer: async () => null, generateShortLink: async () => LINK, fetchConfirmedConversions: async () => [] }) as unknown as ShopeeAdapter;

const CAT = { casa: 100636, cozinha: 100717, pets: 100631, beleza: 100630 };

/** Passos de mentira: cria produto + listing conferido há 30 min; o render fica na fila até `concluirRender`. */
function passosFalsos(opts: { recheck?: boolean } = {}): PassosDePreparo & { scripts: string[] } {
  const scripts: string[] = [];
  return {
    scripts,
    async prepararProduto(c) {
      const r = await ctx.post('/v1/products', { title: c.title, category: c.aba, researchReason: 'agente' });
      const productId = r.body.id as string;
      const l = await ctx.post('/v1/listings', { productId, platform: 'shopee', affiliateUrl: LINK, linkSource: 'generated' });
      await ctx.db.update(listings).set({ priceCents: 1099, priceCheckedAt: new Date(NOW.getTime() - 30 * 60_000), title: c.title }).where(eq(listings.id, l.body.id));
      return { productId, priceCents: 1099, affiliateUrl: LINK };
    },
    async recheck(productId) {
      if (opts.recheck === false) return;
      await ctx.db.update(listings).set({ priceCheckedAt: ctx.clock.now() }).where(eq(listings.productId, productId));
    },
    async enfileirar(productId, { script }) {
      scripts.push(script);
      await ctx.db.insert(renderJobs).values({
        productId, status: 'queued',
        props: { hook: 'FUCEI E ACHEI', title: 'Produto', benefits: [], script, priceCents: 1099, originalPriceCents: null, checkedAt: NOW.toISOString(), vitrineNumber: 1, imagePath: 'x' },
      });
    },
  };
}

async function concluirRender(productId: string) {
  const [job] = await ctx.db.select().from(renderJobs).where(eq(renderJobs.productId, productId));
  const sha = createHash('sha256').update(randomBytes(8)).digest('hex');
  const [pv] = await ctx.db.insert(media).values({ productId, kind: 'preview', path: `produtos/${productId}/video/${sha}-720p.mp4`, sha256: sha, origin: 'render', mimeType: 'video/mp4', sizeBytes: 1_000_000, durationMs: 30_000 }).returning({ id: media.id });
  const props = { ...(job!.props as object), title: 'Produto', priceCents: 1099, checkedAt: ctx.clock.now().toISOString() };
  await ctx.db.update(renderJobs).set({ status: 'done', finishedAt: ctx.clock.now(), previewMediaId: pv!.id, props }).where(eq(renderJobs.id, job!.id));
}

function servico(o: { cfg?: Partial<typeof baseCfg>; shopee?: ShopeeAdapter; passos?: PassosDePreparo; gateway?: any; notify?: any; random?: () => number; agendaAmanha?: () => Promise<string>; capacidadeCanais?: () => Promise<number | null> } = {}) {
  const logs: Record<string, unknown>[] = [];
  const svc = createAgentesService({
    db: ctx.db, cfg: { ...baseCfg, ...o.cfg }, aberturas: loadAberturas(), now: ctx.clock.now, random: o.random ?? Math.random,
    approval: ctx.app.approval, budget: ctx.controller, rules: { ...loadReviewRules(), links: RULES }, categorias, imageHosts: ['cf.shopee.com.br'],
    shopee: o.shopee, passos: o.passos ?? passosFalsos(), gateway: o.gateway, notify: o.notify, agendaAmanha: o.agendaAmanha, capacidadeCanais: o.capacidadeCanais, log: (l) => logs.push(l),
  });
  return { svc, logs };
}
const cand = async () => ctx.db.select().from(agentCandidates).orderBy(agentCandidates.createdAt, agentCandidates.itemId);
const porItem = async (itemId: string) => (await cand()).find((c) => c.itemId === itemId)!;

describe('busca e seleção', () => {
  test('produto personalizado é pulado e registrado', async () => {
    const { svc } = servico({ shopee: shopeeCom({ [CAT.casa]: [oferta('1', 's1', 'Caneca Personalizada com Nome'), oferta('2', 's2', 'Organizador de gaveta')] }) });
    const r = await svc.buscar();
    expect(r).toMatchObject({ proposed: 1, skipped: 1 });
    expect(await porItem('1')).toMatchObject({ status: 'skipped', skipReason: 'personalizado' });
    expect(await porItem('2')).toMatchObject({ status: 'proposed' });
  });

  test('terceiro produto do mesmo vendedor no dia é pulado (e conta o que veio em buscas anteriores)', async () => {
    const lista = [oferta('1', 'S', 'Organizador de gaveta'), oferta('2', 'S', 'Prateleira de canto'), oferta('3', 'S', 'Cabide giratório')];
    const { svc } = servico({ shopee: shopeeCom({ [CAT.casa]: lista }) });
    await svc.buscar();
    expect((await cand()).filter((c) => c.status === 'proposed').map((c) => c.itemId).sort()).toEqual(['1', '2']);
    expect((await cand()).find((c) => c.itemId === '3')).toBeUndefined(); // limite do vendedor vale só no dia: não grava
    await svc.buscar();
    expect((await cand()).filter((c) => c.status === 'proposed')).toHaveLength(2);
  });

  test('no dia seguinte o mesmo vendedor volta a poder', async () => {
    const lista = [oferta('1', 'S', 'Organizador de gaveta'), oferta('2', 'S', 'Prateleira de canto'), oferta('3', 'S', 'Cabide giratório')];
    const { svc } = servico({ shopee: shopeeCom({ [CAT.casa]: lista }) });
    await svc.buscar();
    ctx.clock.set(new Date(NOW.getTime() + 24 * 3_600_000));
    await svc.buscar();
    expect((await porItem('3')).status).toBe('proposed');
  });

  test('só abas com id; variedade; meta de produtos novos por dia', async () => {
    const shopee = shopeeCom({
      [CAT.casa]: [oferta('c1', 'a', 'Organizador de gaveta'), oferta('c2', 'b', 'Cabide giratório')],
      [CAT.pets]: [oferta('p1', 'c', 'Comedouro para gato')],
      [CAT.beleza]: [oferta('b1', 'd', 'Escova de cabelo')],
    });
    const { svc } = servico({ cfg: { produtosNovosPorDia: 3 }, shopee });
    const r = await svc.buscar();
    expect(r.proposed).toBe(3);
    expect((await cand()).filter((c) => c.status === 'proposed').map((c) => c.aba).sort()).toEqual(['beleza', 'casa', 'pets']);
    expect((await svc.buscar()).proposed).toBe(0); // meta do dia cumprida
  });

  test('P14: a meta do dia é no máximo a capacidade somada dos canais ligados; sem canal ligado vale a meta da config', async () => {
    const ofertas = () => shopeeCom({
      [CAT.casa]: [oferta('c1', 'a', 'Organizador de gaveta'), oferta('c2', 'b', 'Cabide giratório')],
      [CAT.pets]: [oferta('p1', 'c', 'Comedouro para gato')],
      [CAT.beleza]: [oferta('b1', 'd', 'Escova de cabelo')],
    });
    const { svc } = servico({ cfg: { produtosNovosPorDia: 8, metaPelaCapacidadeDosCanais: true, metaMinimaPorDia: 0 }, shopee: ofertas(), capacidadeCanais: async () => 2 });
    expect((await svc.buscar()).proposed).toBe(2);
    expect((await svc.status()).limits).toMatchObject({ produtosNovosPorDia: 8, metaHoje: 2 });
    await ctx.reset();
    const sem = servico({ cfg: { produtosNovosPorDia: 3, metaPelaCapacidadeDosCanais: true }, shopee: ofertas(), capacidadeCanais: async () => null });
    expect((await sem.svc.buscar()).proposed).toBe(3);
    await ctx.reset();
    const desligada = servico({ cfg: { produtosNovosPorDia: 3, metaPelaCapacidadeDosCanais: false }, shopee: ofertas(), capacidadeCanais: async () => 1 });
    expect((await desligada.svc.buscar()).proposed).toBe(3);
  });

  test('P27b: a capacidade dos canais não baixa a meta abaixo de metaMinimaPorDia (6); a da config continua o teto', async () => {
    const { svc } = servico({ cfg: { produtosNovosPorDia: 8, metaPelaCapacidadeDosCanais: true, metaMinimaPorDia: 6 }, shopee: shopeeCom({}), capacidadeCanais: async () => 2 });
    expect((await svc.status()).limits).toMatchObject({ metaHoje: 6 });
    const grande = servico({ cfg: { produtosNovosPorDia: 8, metaPelaCapacidadeDosCanais: true, metaMinimaPorDia: 6 }, shopee: shopeeCom({}), capacidadeCanais: async () => 21 });
    expect((await grande.svc.status()).limits).toMatchObject({ metaHoje: 8 });
    const baixa = servico({ cfg: { produtosNovosPorDia: 4, metaPelaCapacidadeDosCanais: true, metaMinimaPorDia: 6 }, shopee: shopeeCom({}), capacidadeCanais: async () => 2 });
    expect((await baixa.svc.status()).limits).toMatchObject({ metaHoje: 4 });
  });

  test('P27b: config do repositório: busca 4x por dia (07, 10, 13, 16) e meta mínima 6', () => {
    const c = loadAgentesConfig();
    expect(c.buscaAgendada.horarios).toEqual(['07:00', '10:00', '13:00', '16:00']);
    expect(c.metaMinimaPorDia).toBe(6);
    expect(c.produtosNovosPorDia).toBeGreaterThanOrEqual(6);
  });

  test('uma aba que falha na Shopee não derruba a busca; todas falhando, sim', async () => {
    const quebrada = { searchOffers: async (o: { productCatId?: number }) => { if (o.productCatId === CAT.cozinha) throw new Error('System Error'); return o.productCatId === CAT.casa ? [oferta('1', 'a', 'Organizador de gaveta')] : []; } } as unknown as ShopeeAdapter;
    const { svc, logs } = servico({ shopee: quebrada });
    expect(await svc.buscar()).toMatchObject({ proposed: 1 });
    expect(logs.some((l) => l.type === 'agentes.aba_falhou')).toBe(true);
    const tudoQuebrado = { searchOffers: async () => { throw new Error('System Error'); } } as unknown as ShopeeAdapter;
    await expect(servico({ shopee: tudoQuebrado }).svc.buscar()).rejects.toThrow('System Error');
  });

  test('agente confirma um subconjunto; o resto sai como dispensado', async () => {
    const { svc } = servico({ shopee: shopeeCom({ [CAT.casa]: [oferta('1', 'a', 'Organizador de gaveta'), oferta('2', 'b', 'Cabide giratório')] }) });
    await svc.buscar();
    expect(await svc.selecionarPropostas(['1'])).toEqual({ selected: 1, dismissed: 1 });
    expect(await porItem('2')).toMatchObject({ status: 'skipped', skipReason: 'agente_dispensou' });
    await expect(svc.selecionarPropostas(['999'])).rejects.toThrow();
  });
});

async function selecionados(titulos: [string, string][], over: Parameters<typeof servico>[0] = {}) {
  const { svc, logs } = servico({ shopee: shopeeCom({ [CAT.casa]: titulos.map(([s, t], i) => oferta(String(i + 1), s, t)) }), ...over });
  await svc.buscar();
  await svc.selecionarPropostas();
  return { svc, logs };
}

describe('preparo e limites', () => {
  test('no máximo 1 render por vez', async () => {
    const { svc } = await selecionados([['a', 'Organizador de gaveta'], ['b', 'Cabide giratório'], ['c', 'Prateleira de canto']]);
    expect(await svc.preparar()).toMatchObject({ started: 1 });
    expect((await cand()).filter((c) => c.status === 'preparing')).toHaveLength(1);
    expect(await svc.preparar()).toMatchObject({ started: 0 });
    const p1 = (await cand()).find((c) => c.status === 'preparing')!;
    await concluirRender(p1.productId!);
    expect(await svc.preparar()).toMatchObject({ packaged: 1, started: 1 });
  });

  test('no máximo 3 pacotes pendentes no Telegram', async () => {
    const { svc } = await selecionados([['a', 'Organizador de gaveta'], ['b', 'Cabide giratório'], ['c', 'Prateleira de canto'], ['d', 'Gancho de parede'], ['e', 'Lixeira pequena']], { cfg: { produtosNovosPorDia: 8 } });
    for (let i = 0; i < 8; i++) {
      await svc.preparar();
      for (const c of (await cand()).filter((x) => x.status === 'preparing')) await concluirRender(c.productId!);
    }
    const pend = await ctx.db.select().from(approvalPackages).where(eq(approvalPackages.status, 'pending'));
    expect(pend).toHaveLength(3);
    expect((await cand()).filter((c) => c.status === 'selected')).toHaveLength(2);
  });

  test('personalizado que chegou até o preparo é pulado sem criar produto', async () => {
    const { svc } = servico();
    await ctx.db.insert(agentCandidates).values({ day: '2026-11-26', itemId: '9', shopId: 'z', title: 'Topo de bolo personalizado', aba: 'casa', status: 'selected' });
    await svc.preparar();
    expect(await porItem('9')).toMatchObject({ status: 'skipped', skipReason: 'personalizado', productId: null });
  });

  test('categoria proibida que chegou até o preparo é pulada sem criar produto', async () => {
    const { svc } = servico();
    await ctx.db.insert(agentCandidates).values({ day: '2026-11-26', itemId: '8', shopId: 'z', title: 'Faca tática militar', aba: 'casa', status: 'selected' });
    await svc.preparar();
    expect(await porItem('8')).toMatchObject({ status: 'skipped', skipReason: 'proibida:armas', productId: null });
  });

  test('aberturas não repetem no mesmo dia', async () => {
    const { svc } = await selecionados([['a', 'Organizador de gaveta'], ['b', 'Cabide giratório'], ['c', 'Prateleira de canto']], { cfg: { maxRendersSimultaneos: 5, maxPacotesPendentes: 5 } });
    await svc.preparar();
    const ops = await ctx.db.select().from(agentOpenings);
    expect(ops).toHaveLength(3);
    expect(new Set(ops.map((o) => o.text)).size).toBe(3);
  });

  test('roteiro: abertura do pool + preço do recheck + fecho da marca (sem LLM)', async () => {
    const passos = passosFalsos();
    const { svc } = await selecionados([['a', 'Organizador de gaveta']], { passos });
    await svc.preparar();
    expect(passos.scripts[0]).toMatch(/^.+ Tá por R\$ 10,99\. Preço conferido agora, pode mudar\. Fuçô\? Link na bio\.$/);
    expect(passos.scripts[0]).toContain('organizador de gaveta');
  });
});

/** Um pacote que o Davi aprovou antes, do vendedor e da aba dados. */
async function aprovadoAntes(shopId: string, aba = 'casa') {
  const p = await produtoPronto(ctx, { title: `Aprovado antes ${shopId}` });
  await ctx.db.update(products).set({ category: aba }).where(eq(products.id, p.productId));
  const pkg = (await ctx.post('/v1/packages', { productId: p.productId })).body;
  expect((await ctx.post(`/v1/packages/${pkg.id}/decision`, { version: 1, decision: 'approve' })).body.outcome).toBe('applied');
  await ctx.db.insert(agentCandidates).values({ day: '2026-11-20', itemId: `old-${shopId}`, shopId, title: 'x', aba, status: 'packaged', productId: p.productId });
}

async function ligarEPreparar(autoLigada: boolean, titulos: [string, string][]) {
  if (autoLigada) await ctx.put('/v1/flags/aprovacao_automatica', { enabled: true });
  const s = await selecionados(titulos, { cfg: { maxRendersSimultaneos: 9, maxPacotesPendentes: 9 } });
  await s.svc.preparar();
  for (const c of (await cand()).filter((x) => x.status === 'preparing')) await concluirRender(c.productId!);
  await s.svc.preparar();
  return s;
}
const pacotePor = async (itemId: string) => {
  const c = await porItem(itemId);
  return (await ctx.db.select().from(approvalPackages).where(eq(approvalPackages.productId, c.productId!)))[0]!;
};

describe('aprovação automática', () => {
  test('desligada (padrão): tudo vai para o Telegram, mesmo de vendedor e aba já aprovados', async () => {
    await aprovadoAntes('a');
    await ligarEPreparar(false, [['a', 'Organizador de gaveta'], ['novo', 'Cabide giratório']]);
    expect((await pacotePor('1')).status).toBe('pending');
    expect((await pacotePor('2')).status).toBe('pending');
    expect((await ctx.db.select().from(approvalPackages).where(eq(approvalPackages.autoApproved, true)))).toHaveLength(0);
  });

  test('ligada: aprova só quem cumpre todos os critérios; o resto fica pendente (Telegram)', async () => {
    await aprovadoAntes('a');
    await ligarEPreparar(true, [['a', 'Organizador de gaveta'], ['novo', 'Cabide giratório']]);
    const ok = await pacotePor('1');
    expect(ok).toMatchObject({ status: 'approved', autoApproved: true, decidedVia: 'auto' });
    expect((await pacotePor('2')).status).toBe('pending'); // vendedor novo: nunca aprovado por mim
  });

  test('ligada: aba que eu nunca aprovei fica pendente mesmo com vendedor conhecido', async () => {
    await aprovadoAntes('a', 'pets'); // vendedor a aprovado, mas só na aba pets
    await ligarEPreparar(true, [['a', 'Organizador de gaveta']]); // este é da aba casa
    expect((await pacotePor('1')).status).toBe('pending');
  });

  test('ligada: aprovação automática anterior não conta como "aprovado por mim"', async () => {
    await aprovadoAntes('a');
    await ctx.db.update(approvalPackages).set({ autoApproved: true, decidedVia: 'auto' });
    await ligarEPreparar(true, [['a', 'Organizador de gaveta']]);
    expect((await pacotePor('1')).status).toBe('pending');
  });

  test('ligada: recheck velho (> 60 min) não aprova nem embala', async () => {
    await aprovadoAntes('a');
    const passos = passosFalsos({ recheck: false });
    if (true) await ctx.put('/v1/flags/aprovacao_automatica', { enabled: true });
    const { svc } = await selecionados([['a', 'Organizador de gaveta']], { passos });
    await svc.preparar();
    await concluirRender((await porItem('1')).productId!);
    ctx.clock.set(new Date(NOW.getTime() + 40 * 60_000)); // recheck agora tem 70 min
    await svc.preparar();
    expect(await porItem('1')).toMatchObject({ status: 'failed', skipReason: 'review_failed' });
    expect((await ctx.db.select().from(approvalPackages).where(eq(approvalPackages.autoApproved, true)))).toHaveLength(0);
  });

  test('resumo diário lista os automáticos com botão; reprovar depois tira da vitrine; resumo não repete', async () => {
    await aprovadoAntes('a');
    const enviados: { text: string; buttons: any }[] = [];
    await ctx.put('/v1/flags/aprovacao_automatica', { enabled: true });
    const { svc } = await selecionados([['a', 'Organizador de gaveta']], { notify: async (text: string, buttons: any) => void enviados.push({ text, buttons }) });
    await svc.preparar();
    await concluirRender((await porItem('1')).productId!);
    await svc.preparar();
    expect(await svc.resumoDiario()).toEqual({ sent: 1 });
    expect(enviados[0]!.text).toContain('Aprovados automaticamente');
    const pkg = await pacotePor('1');
    expect(enviados[0]!.buttons[0][0]).toMatchObject({ data: `au:${pkg.id}:r` });
    expect(await svc.resumoDiario()).toEqual({ sent: 0 });
    expect(await ctx.app.approval.revertAuto(pkg.id, 'telegram')).toMatchObject({ status: 'rejected', decidedVia: 'telegram' });
    expect(await ctx.app.approval.revertAuto(pkg.id, 'telegram')).toBeNull(); // já reprovado
  });

  test('P13: o resumo das 20h traz a agenda do dia seguinte (com ou sem aprovados automáticos)', async () => {
    const enviados: { text: string; buttons: any }[] = [];
    const notify = async (text: string, buttons: any) => void enviados.push({ text, buttons });
    const { svc } = servico({ notify, agendaAmanha: async () => (await ctx.app.agenda.textoAgenda('2026-11-27')) });
    expect(await svc.resumoDiario()).toEqual({ sent: 0 });
    expect(enviados).toHaveLength(1);
    expect(enviados[0]!.text).toContain('Agenda de 27/11');
    expect(enviados[0]!.text).toContain('Nenhum canal ligado');
    expect(enviados[0]!.buttons).toBeUndefined();
    // pela rota do Core, a agenda é a de amanhã (relógio do Core: 26/11 → 27/11)
    expect(ctx.app.agenda.hoje()).toBe('2026-11-26');
  });

  test('P15b: o resumo das 20h traz também os aprovados por mim nas últimas 24 h, cada um com Reprovar', async () => {
    await aprovadoAntes('a');
    const [p] = await ctx.db.select().from(approvalPackages);
    const enviados: { text: string; buttons: any }[] = [];
    const { svc } = servico({ notify: async (text: string, buttons: any) => void enviados.push({ text, buttons }) });
    expect(await svc.resumoDiario()).toEqual({ sent: 0 });
    expect(enviados[0]!.text).toContain('Aprovados por você nas últimas 24 h (1)');
    expect(enviados[0]!.buttons.flat()).toEqual([expect.objectContaining({ data: `rp:${p!.id}` })]);
    expect(await ctx.app.approval.reprovarDepois(p!.id, 'telegram')).toMatchObject({ status: 'rejected' });
    ctx.clock.set(new Date(NOW.getTime() + 25 * 3_600_000)); // passou de 24 h: sai do resumo
    enviados.length = 0;
    await svc.resumoDiario();
    expect(enviados).toEqual([]);
  });

  test('revertAuto não mexe em pacote aprovado por mim', async () => {
    await aprovadoAntes('a');
    const [p] = await ctx.db.select().from(approvalPackages);
    expect(await ctx.app.approval.revertAuto(p!.id, 'telegram')).toBeNull();
  });
});

describe('"Pedir outro"', () => {
  test('gera criativo novo com abertura diferente, embala a v2 e fecha o pedido', async () => {
    const passos = passosFalsos();
    const { svc } = await selecionados([['a', 'Organizador de gaveta']], { passos });
    await svc.preparar();
    const p = (await porItem('1')).productId!;
    await concluirRender(p);
    await svc.preparar();
    const v1 = await pacotePor('1');
    expect((await ctx.post(`/v1/packages/${v1.id}/decision`, { version: 1, decision: 'regenerate' })).body.status).toBe('regenerate');
    expect(await svc.processarPedidos()).toMatchObject({ started: 1 });
    expect(passos.scripts).toHaveLength(2);
    const [a1, a2] = (await ctx.db.select().from(agentOpenings).where(eq(agentOpenings.productId, p))).map((o) => o.text);
    expect(a1).not.toBe(a2);
    expect(await svc.processarPedidos()).toMatchObject({ started: 0 }); // não enfileira duas vezes
    // render novo pronto
    const jobs = await ctx.db.select().from(renderJobs).where(eq(renderJobs.productId, p));
    const novo = jobs.find((j) => j.status === 'queued')!;
    ctx.clock.set(new Date(NOW.getTime() + 5 * 60_000));
    const sha = createHash('sha256').update(randomBytes(8)).digest('hex');
    const [pv] = await ctx.db.insert(media).values({ productId: p, kind: 'preview', path: `produtos/${p}/video/${sha}-720p.mp4`, sha256: sha, origin: 'render', mimeType: 'video/mp4', sizeBytes: 1_000_000, durationMs: 30_000 }).returning({ id: media.id });
    await ctx.db.update(renderJobs).set({ status: 'done', finishedAt: ctx.clock.now(), previewMediaId: pv!.id, props: { ...(novo.props as object), checkedAt: ctx.clock.now().toISOString() } }).where(eq(renderJobs.id, novo.id));
    expect(await svc.processarPedidos()).toMatchObject({ packaged: 1 });
    const pkgs = await ctx.db.select().from(approvalPackages).where(eq(approvalPackages.productId, p));
    expect(pkgs.map((x) => x.version).sort()).toEqual([1, 2]);
    expect((await ctx.db.select().from(creativeRequests))[0]!.status).toBe('done');
  });
});

describe('P27e: preço mudou', () => {
  /** Pacote v1 aprovado por mim, Reels ligado (item na agenda) e o preço mudou depois (o que a agenda faz no recheck). */
  async function aprovadoEPrecoMudou(notes: string[]) {
    const passos = passosFalsos();
    const { svc } = await selecionados([['a', 'Organizador de gaveta']], { passos, notify: async (t: string) => void notes.push(t) });
    await svc.preparar();
    const p = (await porItem('1')).productId!;
    await concluirRender(p);
    await svc.preparar();
    const v1 = await pacotePor('1');
    await setFlag(ctx.db, 'canal_instagram_reels', true);
    expect((await ctx.post(`/v1/packages/${v1.id}/decision`, { version: 1, decision: 'approve' })).body.status).toBe('approved');
    const [antes] = await ctx.db.select().from(scheduleItems).where(eq(scheduleItems.packageId, v1.id));
    expect(antes).toBeDefined();
    ctx.clock.set(new Date(NOW.getTime() + 10 * 60_000));
    await ctx.db.update(listings).set({ priceCents: 1299, priceCheckedAt: ctx.clock.now() }).where(eq(listings.productId, p));
    await ctx.db.update(scheduleItems).set({ status: 'changed', reason: 'preco_mudou', updatedAt: ctx.clock.now() }).where(eq(scheduleItems.packageId, v1.id));
    await ctx.db.insert(creativeRequests).values({ productId: p, sourcePackageId: v1.id, createdAt: ctx.clock.now() });
    return { svc, passos, p, v1, antes: antes! };
  }

  async function renderNovoPronto(p: string, priceCents: number) {
    const novo = (await ctx.db.select().from(renderJobs).where(eq(renderJobs.productId, p))).find((j) => j.status === 'queued')!;
    ctx.clock.set(new Date(ctx.clock.now().getTime() + 5 * 60_000));
    const sha = createHash('sha256').update(randomBytes(8)).digest('hex');
    const [pv] = await ctx.db.insert(media).values({ productId: p, kind: 'preview', path: `produtos/${p}/video/${sha}-720p.mp4`, sha256: sha, origin: 'render', mimeType: 'video/mp4', sizeBytes: 1_000_000, durationMs: 30_000 }).returning({ id: media.id });
    await ctx.db.update(renderJobs).set({ status: 'done', finishedAt: ctx.clock.now(), previewMediaId: pv!.id, props: { ...(novo.props as object), title: 'Produto', priceCents, checkedAt: ctx.clock.now().toISOString() } }).where(eq(renderJobs.id, novo.id));
  }

  test('refaz o V2 com o preço novo (mesma abertura, sem sortear nem LLM), Revisor, aprova sozinho e volta à fila no MESMO item', async () => {
    const notes: string[] = [];
    const { svc, passos, p, v1, antes } = await aprovadoEPrecoMudou(notes);
    // legenda de outra rede (YouTube) com o preço velho: troca o preço, mantém o resto
    await ctx.db.insert(captions).values({ productId: p, network: 'youtube', text: 'Organizador de gaveta. R$ 10,99. Conferido hoje. #publi #shorts Feito com IA', hashtags: ['publi', 'shorts'], createdAt: NOW });
    expect(await svc.processarPedidos()).toMatchObject({ started: 1 });
    expect(passos.scripts).toHaveLength(2);
    expect(await ctx.db.select().from(agentOpenings).where(eq(agentOpenings.productId, p))).toHaveLength(1);
    expect(passos.scripts[1]).toContain('12,99');
    expect(passos.scripts[1]!.replace('12,99', '10,99')).toBe(passos.scripts[0]);
    await renderNovoPronto(p, 1299);
    expect(await svc.processarPedidos()).toMatchObject({ packaged: 1 });
    const v2 = (await ctx.db.select().from(approvalPackages).where(eq(approvalPackages.productId, p))).find((x) => x.version === 2)!;
    expect(v2).toMatchObject({ status: 'approved', autoApproved: true });
    const [depois] = await ctx.db.select().from(scheduleItems).where(eq(scheduleItems.id, antes.id));
    expect(depois).toMatchObject({ packageId: v2.id, reason: null });
    expect(['queued', 'scheduled']).toContain(depois!.status);
    // nenhum item a mais: é o mesmo item, no mesmo lugar
    expect(await ctx.db.select().from(scheduleItems).where(eq(scheduleItems.channel, 'instagram_reels'))).toHaveLength(1);
    expect(notes.some((t) => t.includes('♻️ Vídeo refeito com o preço novo (R$ 12,99)'))).toBe(true);
    const [yt] = await ctx.db.select().from(captions).where(eq(captions.network, 'youtube')).orderBy(desc(captions.createdAt));
    expect(yt!.text).toBe('Organizador de gaveta. R$ 12,99. Conferido hoje. #publi #shorts Feito com IA');
    void v1;
  });

  test('Revisor barra o vídeo refeito: não aprova sozinho e o item segue fora da agenda', async () => {
    const notes: string[] = [];
    const { svc, p, antes } = await aprovadoEPrecoMudou(notes);
    await svc.processarPedidos();
    await renderNovoPronto(p, 1299);
    // preço mudou DE NOVO depois do render: a decisão automática não passa (o pacote fica pendente para o Telegram)
    await ctx.db.update(listings).set({ priceCents: 1399 }).where(eq(listings.productId, p));
    await svc.processarPedidos();
    const v2 = (await ctx.db.select().from(approvalPackages).where(eq(approvalPackages.productId, p))).find((x) => x.version === 2);
    if (v2) expect(v2.status).toBe('pending');
    expect((await ctx.db.select().from(scheduleItems).where(eq(scheduleItems.id, antes.id)))[0]).toMatchObject({ status: 'changed' });
    expect(notes.some((t) => t.includes('♻️'))).toBe(false);
  });
});

describe('Gemini desligado (flag llm_gemini, P12b)', () => {
  test('agentes não acordam e a decisão vai direto pelo Groq, sem esperar 3 h', async () => {
    const gateway = { complete: async () => ({ ok: true, text: '{"manter":["1"]}', provider: 'groq', model: 'm', attempts: 1 }) };
    const { svc } = servico({ shopee: shopeeCom({ [CAT.casa]: [oferta('1', 'a', 'Organizador de gaveta'), oferta('2', 'b', 'Cabide giratório')] }), gateway });
    expect(await svc.despertar('pesquisador')).toEqual({ allowed: false, reason: 'llm_gemini_off' });
    await svc.buscar();
    expect(await svc.confirmarSeParado()).toMatchObject({ selected: 1, via: 'groq' });
  });

  test('ligada: despertar volta a valer e propostas novas esperam o agente', async () => {
    await ctx.put('/v1/flags/llm_gemini', { enabled: true });
    const { svc } = servico({ shopee: shopeeCom({ [CAT.casa]: [oferta('1', 'a', 'Organizador de gaveta')] }) });
    expect((await svc.despertar('pesquisador')).allowed).toBe(true);
    await svc.buscar();
    expect(await svc.confirmarSeParado()).toBeNull();
  });
});

describe('despertares dos agentes (cota do Gemini)', () => {
  beforeEach(async () => {
    await ctx.put('/v1/flags/llm_gemini', { enabled: true });
  });
  test('no máximo 2 por dia por agente; reserva 4 requisições no contador do modelo', async () => {
    const { svc } = servico();
    expect(await svc.despertar('pesquisador')).toMatchObject({ allowed: true, reserved: 4 });
    expect(await svc.despertar('pesquisador')).toMatchObject({ allowed: true });
    expect(await svc.despertar('pesquisador')).toEqual({ allowed: false, reason: 'max_wakes_per_day' });
    expect((await ctx.controller.llmQuota()).models.find((m) => m.model === 'gemini-3.8-flash')!.used).toBe(8);
  });

  test('teto de 14 por modelo (70%): não acorda se passaria', async () => {
    const { svc } = servico();
    await ctx.controller.recordLlmRequests('x', 'gemini-3.8-flash', 11);
    expect(await svc.despertar('preparador')).toEqual({ allowed: false, reason: 'llm_soft_cap' });
    await ctx.controller.recordLlmRequests('x', 'gemini-3.6-flash', 1); // outro modelo não muda nada
    expect((await svc.despertar('pesquisador')).allowed).toBe(false);
  });

  test('encerrar: o que passou da reserva também entra no contador', async () => {
    const { svc } = servico();
    const w = await svc.despertar('pesquisador');
    if (!w.allowed) throw new Error('esperava allowed');
    expect(await svc.encerrar(w.wakeId, 6)).toMatchObject({ extraRecorded: 2 });
    expect((await ctx.controller.llmQuota()).models.find((m) => m.model === 'gemini-3.8-flash')!.used).toBe(6);
    expect(await svc.encerrar(w.wakeId, 3)).toMatchObject({ extraRecorded: 0 });
  });
});

describe('reserva quando o agente não confirma', () => {
  test('Core pergunta ao gateway (Groq de reserva) e confirma só o que ele manter', async () => {
    const gateway = { complete: async () => ({ ok: true, text: '{"manter":["1"]}', provider: 'groq', model: 'm', attempts: 1 }) };
    const { svc } = servico({ shopee: shopeeCom({ [CAT.casa]: [oferta('1', 'a', 'Organizador de gaveta'), oferta('2', 'b', 'Cabide giratório')] }), gateway });
    await svc.buscar();
    expect(await svc.confirmarPelaReserva()).toMatchObject({ selected: 1, dismissed: 1, via: 'groq' });
  });

  test('max limita o que a reserva confirma (rodada pequena), na ordem das propostas', async () => {
    const gateway = { complete: async () => ({ ok: true, text: '{"manter":["1","2","3"]}', provider: 'gemini', model: 'm', attempts: 1 }) };
    const { svc } = servico({ shopee: shopeeCom({ [CAT.casa]: [oferta('1', 'a', 'Organizador de gaveta'), oferta('2', 'b', 'Cabide giratório'), oferta('3', 'c', 'Gancho de parede')] }), gateway });
    await svc.buscar();
    expect(await svc.confirmarPelaReserva(2)).toMatchObject({ selected: 2, dismissed: 1, via: 'gemini' });
    const { svc: sem } = servico({ shopee: shopeeCom({ [CAT.pets]: [oferta('7', 'a', 'Comedouro para gato'), oferta('8', 'b', 'Brinquedo para gato')] }) });
    await sem.buscar();
    expect(await sem.confirmarPelaReserva(1)).toMatchObject({ selected: 1, via: 'regras' });
  });

  test('gateway sem resposta: vale a regra (todas as propostas)', async () => {
    const gateway = { complete: async () => ({ ok: false, reason: 'llm_unavailable' }) };
    const { svc } = servico({ shopee: shopeeCom({ [CAT.casa]: [oferta('1', 'a', 'Organizador de gaveta'), oferta('2', 'b', 'Cabide giratório')] }), gateway });
    await svc.buscar();
    expect(await svc.confirmarPelaReserva()).toMatchObject({ selected: 2, via: 'regras' });
  });
});
