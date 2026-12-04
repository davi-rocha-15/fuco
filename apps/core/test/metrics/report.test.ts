// P20: tabela de métricas por publicação e por dia (GET /v1/metricas), linha do resumo das 20h e relógio da coleta.
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { accountMetrics, approvalPackages, conversions, metrics, publications, scheduleItems } from '../../src/db/schema.js';
import { linhaMetricas } from '../../src/metrics/report.js';
import { startMetricasTick } from '../../src/metrics/tick.js';
import { loadMetricasConfig } from '../../src/metrics/config.js';
import { newProduct, setupTestApp, type TestCtx } from '../support/app.js';

const NOW = new Date('2026-12-03T23:00:00Z'); // 20:00 em Bahia
let ctx: TestCtx;
beforeAll(async () => (ctx = await setupTestApp()));
afterAll(async () => ctx.close());
beforeEach(async () => {
  await ctx.reset();
  ctx.clock.set(NOW);
});

async function pub(channel: 'instagram_reels' | 'whatsapp', at: Date, externalId: string) {
  const productId = await newProduct(ctx, `Produto ${externalId}`);
  const [pk] = await ctx.db.insert(approvalPackages).values({ productId, version: 1, status: 'approved' }).returning();
  const network = channel === 'whatsapp' ? 'whatsapp' : 'instagram';
  const [si] = await ctx.db.insert(scheduleItems).values({ packageId: pk!.id, productId, network, channel, scheduledAt: at, mode: 'auto', status: 'published' }).returning();
  const [p] = await ctx.db.insert(publications).values({ scheduleItemId: si!.id, network, channel, externalId, publishedAt: at }).returning();
  return { id: p!.id, productId };
}

describe('GET /v1/metricas', () => {
  test('por publicação: últimos valores (a coleta mais nova), conversões e comissão; por dia: a conta; comissões por status', async () => {
    const reel = await pub('instagram_reels', new Date('2026-12-02T15:00:00Z'), 'R1');
    const wa = await pub('whatsapp', new Date('2026-12-03T11:30:00Z'), 'MSG1');
    await pub('whatsapp', new Date('2026-11-20T11:30:00Z'), 'VELHA');
    await ctx.db.insert(metrics).values([
      { publicationId: reel.id, kind: 'reel', status: 'ok', slotH: 1, collectedAt: new Date('2026-12-02T16:00:00Z'), values: { views: 50, reach: 20 }, views: 50 },
      { publicationId: reel.id, kind: 'reel', status: 'ok', slotH: 24, collectedAt: new Date('2026-12-03T15:00:00Z'), values: { views: 120, reach: 60 }, views: 120 },
    ]);
    await ctx.db.insert(accountMetrics).values({ source: 'instagram', day: '2026-12-02', values: { reach: 300, views: 900 } });
    const c = (id: string, status: 'pending' | 'confirmed' | 'cancelled', net: number, pubId: string | null, rev = 0) => ({
      platform: 'shopee' as const, externalId: id, status, netCents: net, confirmedCents: status === 'confirmed' ? net : 0, reversedCents: rev, purchasedAt: new Date('2026-12-03T12:00:00Z'), publicationId: pubId,
    });
    await ctx.db.insert(conversions).values([c('a', 'pending', 150, wa.id), c('b', 'confirmed', 300, wa.id), c('c', 'cancelled', 0, null, 0)]);

    const r = await ctx.get('/v1/metricas?periodo=semana');
    expect(r.status).toBe(200);
    expect(r.body.periodo).toBe('semana');
    expect(r.body.desde).toBe('2026-11-27');
    expect(r.body.publicacoes).toHaveLength(2);
    const rr = r.body.publicacoes.find((x: any) => x.publicationId === reel.id);
    expect(rr).toMatchObject({ canal: 'instagram_reels', kind: 'reel', productId: reel.productId, ultimos: { views: 120, reach: 60 }, coletas: 2, conversoes: 0, comissaoCents: 0 });
    const ww = r.body.publicacoes.find((x: any) => x.publicationId === wa.id);
    expect(ww).toMatchObject({ canal: 'whatsapp', ultimos: null, conversoes: 2, comissaoCents: 450 });
    expect(r.body.conta).toEqual([{ day: '2026-12-02', source: 'instagram', values: { reach: 300, views: 900 } }]);
    expect(r.body.comissoes).toEqual({ pendenteCents: 150, confirmadaCents: 300, canceladas: 1, estornoCents: 0 });

    const hoje = await ctx.get('/v1/metricas?periodo=hoje');
    expect(hoje.body.desde).toBe('2026-12-03');
    expect(hoje.body.publicacoes.map((x: any) => x.publicationId)).toEqual([wa.id]);
    expect((await ctx.get('/v1/metricas?periodo=mes')).status).toBe(400);
    const pubs = await ctx.get('/v1/metricas/publicacoes?desde=2026-12-03');
    expect(pubs.body.map((x: any) => x.publicationId)).toEqual([wa.id]);
  });

  test('sem chave → 401', async () => {
    expect((await ctx.get('/v1/metricas', null)).status).toBe(401);
  });
});

describe('linhaMetricas (resumo das 20h)', () => {
  test('alcance do dia e comissões pendentes/confirmadas do mês', async () => {
    await ctx.db.insert(conversions).values([
      { platform: 'shopee', externalId: 'x', status: 'pending', netCents: 1234, purchasedAt: NOW },
      { platform: 'shopee', externalId: 'y', status: 'confirmed', netCents: 500, confirmedCents: 500, purchasedAt: NOW, completedAt: NOW },
    ]);
    const l = await linhaMetricas({ db: ctx.db, now: () => NOW, alcanceHoje: async () => 321 });
    expect(l).toBe('📊 Hoje: alcance 321 no Instagram · comissões: R$ 12,34 pendentes, R$ 5,00 confirmadas no mês · cliques na vitrine: 0');
    expect(await linhaMetricas({ db: ctx.db, now: () => NOW, alcanceHoje: async () => { throw new Error('x'); } })).toContain('alcance indisponível');
  });
});

describe('relógio da coleta', () => {
  test('ciclo coleta insights; conta de ontem e conversões 1 vez por dia, depois da hora da config', async () => {
    const cfg = loadMetricasConfig();
    const log: string[] = [];
    let now = new Date('2026-12-03T05:00:00Z'); // 02:00 em Bahia: antes da hora da conta (3) e das conversões (6)
    const t = startMetricasTick({
      cfg,
      now: () => now,
      collectDue: async () => (log.push('due'), { coletadas: 0, perdidas: 0, erros: 0 }),
      collectAccountDay: async (d) => (log.push(`conta:${d}`), true),
      syncConversions: async () => void log.push('conv'),
      log: () => {},
      warn: () => {},
    });
    await t.runOnce();
    expect(log).toEqual(['due']);
    now = new Date('2026-12-03T10:00:00Z'); // 07:00
    await t.runOnce();
    await t.runOnce();
    expect(log).toEqual(['due', 'due', 'conta:2026-12-02', 'conv', 'due']);
    t.stop();
  });
});

describe('resumo das 20h no Telegram', () => {
  test('sai com a linha do alcance e das comissões, mesmo sem aprovados no dia', async () => {
    const msgs: string[] = [];
    const c2 = await setupTestApp({ agentesNotify: () => async (t: string) => void msgs.push(t), alcanceHoje: async () => 42 });
    await c2.reset();
    await c2.app.agentes.resumoDiario();
    expect(msgs[0]).toMatch(/^📊 Hoje: alcance 42 no Instagram · comissões: R\$ 0,00 pendentes, R\$ 0,00 confirmadas no mês/);
    await c2.close();
  });
});
