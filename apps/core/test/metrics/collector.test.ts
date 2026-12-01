// P20: coletor de insights (agenda de coletas, story antes de 24 h, limite de taxa, alerta 1 por dia).
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { asc, eq } from 'drizzle-orm';
import { createAlert } from '../../src/alerts.js';
import { CanalIndisponivel } from '../../src/channels/erros.js';
import { accountMetrics, alerts, approvalPackages, metrics, publications, scheduleItems } from '../../src/db/schema.js';
import { loadMetricasConfig, type MetricasConfig } from '../../src/metrics/config.js';
import { createMetricsCollector, type InsightsDeps } from '../../src/metrics/collector.js';
import { LimiteDeTaxa } from '../../src/metrics/insights.js';
import { newProduct, setupTestApp, type TestCtx } from '../support/app.js';

const H = 3_600_000;
const T0 = new Date('2026-12-01T13:00:00Z');
let ctx: TestCtx;
beforeAll(async () => (ctx = await setupTestApp()));
afterAll(async () => ctx.close());
beforeEach(async () => ctx.reset());

async function publicar(kind: 'reel' | 'story', at: Date, mediaId: string, o: { dryRun?: boolean } = {}): Promise<string> {
  const productId = await newProduct(ctx);
  const [pk] = await ctx.db.insert(approvalPackages).values({ productId, version: 1, status: 'approved', decidedAt: at }).returning();
  const channel = kind === 'reel' ? 'instagram_reels' : 'instagram_stories';
  const [si] = await ctx.db.insert(scheduleItems).values({ packageId: pk!.id, productId, network: 'instagram', channel, scheduledAt: at, mode: 'auto', status: 'published' }).returning();
  const [p] = await ctx.db.insert(publications).values({ scheduleItemId: si!.id, network: 'instagram', channel, externalId: mediaId, publishedAt: at, dryRun: o.dryRun ?? false }).returning();
  return p!.id;
}

function setup(o: { cfg?: Partial<MetricasConfig>; midia?: InsightsDeps['midia']; uso?: () => { pct: number; esperaMin: number } | null } = {}) {
  const calls: string[] = [];
  const avisos: string[] = [];
  let now = T0;
  const deps: InsightsDeps = {
    midia: o.midia ?? (async (id, _k, ms) => {
      calls.push(id);
      return { values: Object.fromEntries(ms.map((m) => [m, m === 'views' ? 120 : 1])), raw: { id } };
    }),
    conta: async (ms) => {
      calls.push('conta');
      return { values: Object.fromEntries(ms.map((m) => [m, 7])), raw: {} };
    },
    uso: o.uso ?? (() => null),
  };
  const wrapped: InsightsDeps = { ...deps, midia: async (id, k, ms) => (o.midia ? (calls.push(id), o.midia(id, k, ms)) : deps.midia(id, k, ms)) };
  const c = createMetricsCollector({
    db: ctx.db,
    cfg: { ...loadMetricasConfig(), ...o.cfg },
    insights: wrapped,
    now: () => now,
    alert: createAlert(ctx.db, async (t) => void avisos.push(t)),
    log: () => {},
  });
  return { c, calls, avisos, at: (h: number) => (now = new Date(T0.getTime() + h * H)) };
}

describe('collectDue', () => {
  test('Reel: coleta 1 h depois; coleta repetida grava 2 linhas com values e views', async () => {
    const pid = await publicar('reel', T0, 'R1');
    const s = setup();
    s.at(0.5);
    expect(await s.c.collectDue()).toMatchObject({ coletadas: 0 });
    s.at(1.1);
    expect(await s.c.collectDue()).toMatchObject({ coletadas: 1, perdidas: 0 });
    expect(await s.c.collectDue()).toMatchObject({ coletadas: 0 }); // o mesmo slot não repete
    s.at(24.2);
    await s.c.collectDue();
    const rows = await ctx.db.select().from(metrics).where(eq(metrics.publicationId, pid)).orderBy(asc(metrics.collectedAt));
    expect(rows.map((r) => [r.slotH, r.status, r.kind, r.views])).toEqual([[1, 'ok', 'reel', 120], [24, 'ok', 'reel', 120]]);
    expect(rows[0]!.values).toMatchObject({ views: 120, reach: 1, ig_reels_avg_watch_time: 1 });
    expect(s.calls).toEqual(['R1', 'R1']);
  });

  test('dry-run e publicação sem id de mídia não são coletadas', async () => {
    await publicar('reel', T0, 'R1', { dryRun: true });
    const s = setup();
    s.at(2);
    expect(await s.c.collectDue()).toMatchObject({ coletadas: 0 });
    expect(s.calls).toEqual([]);
  });

  test('story coletado antes de expirar (23 h)', async () => {
    await publicar('story', T0, 'S1');
    const s = setup();
    s.at(22.1);
    await s.c.collectDue();
    s.at(23.2);
    expect(await s.c.collectDue()).toMatchObject({ coletadas: 1 });
    const rows = await ctx.db.select().from(metrics).orderBy(asc(metrics.collectedAt));
    expect(rows.map((r) => r.slotH)).toEqual([22, 23]);
  });

  test('Review Focus 1: story com coleta pendente e now = publicado + 24h05 → perdida, 0 chamadas, 1 alerta', async () => {
    await publicar('story', T0, 'S1');
    const s = setup();
    s.at(24 + 5 / 60);
    expect(await s.c.collectDue()).toMatchObject({ coletadas: 0, perdidas: 1 });
    expect(s.calls).toEqual([]);
    const [row] = await ctx.db.select().from(metrics);
    expect(row).toMatchObject({ status: 'perdida', kind: 'story', slotH: 23, values: null });
    expect(s.avisos).toHaveLength(1);
    const [a] = await ctx.db.select().from(alerts);
    expect(a!.dedupeKey).toBe('metricas.story.perdida.2026-12-02');
    expect(await s.c.collectDue()).toMatchObject({ perdidas: 0 }); // não marca de novo
  });

  test('3 stories perdidos no mesmo dia → 1 alerta só', async () => {
    await publicar('story', T0, 'S1');
    await publicar('story', new Date(T0.getTime() + 10 * 60_000), 'S2');
    const s = setup();
    s.at(24.5);
    expect(await s.c.collectDue()).toMatchObject({ perdidas: 2 });
    await publicar('story', new Date(T0.getTime() + 20 * 60_000), 'S3');
    s.at(25);
    expect(await s.c.collectDue()).toMatchObject({ perdidas: 1 });
    expect(s.avisos).toHaveLength(1);
  });

  test('limite de taxa: no máximo maxChamadasPorCiclo chamadas; o resto fica para o próximo ciclo', async () => {
    for (const [i, id] of ['R1', 'R2', 'R3'].entries()) await publicar('reel', new Date(T0.getTime() - i * 60_000), id);
    const s = setup({ cfg: { maxChamadasPorCiclo: 2 } });
    s.at(1.5);
    expect(await s.c.collectDue()).toMatchObject({ coletadas: 2, parado: 'max_chamadas' });
    expect(await s.c.collectDue()).toMatchObject({ coletadas: 1 });
    expect(s.calls).toHaveLength(3);
  });

  test('limite de taxa: uso do app (X-Business-Use-Case-Usage) ≥ usoMaxPct → para antes de chamar', async () => {
    for (const [i, id] of ['R1', 'R2'].entries()) await publicar('reel', new Date(T0.getTime() - i * 60_000), id);
    let pct = 10;
    const s = setup({ uso: () => ({ pct, esperaMin: 0 }), midia: async (_id, _k, ms) => ((pct = 80), { values: Object.fromEntries(ms.map((m) => [m, 1])), raw: {} }) });
    s.at(1.5);
    expect(await s.c.collectDue()).toMatchObject({ coletadas: 1, parado: 'uso_alto' });
    expect(s.calls).toHaveLength(1);
  });

  test('limite de taxa: erro de limite pausa a coleta pela espera do cabeçalho (mínimo da config)', async () => {
    await publicar('reel', T0, 'R1');
    let falha = true;
    const s = setup({ midia: async (_id, _k, ms) => { if (falha) throw new LimiteDeTaxa(90); return { values: Object.fromEntries(ms.map((m) => [m, 1])), raw: {} }; } });
    s.at(1.5);
    expect(await s.c.collectDue()).toMatchObject({ coletadas: 0, parado: 'limite' });
    falha = false;
    s.at(2.5); // 60 min depois: ainda dentro dos 90
    expect(await s.c.collectDue()).toMatchObject({ coletadas: 0, parado: 'pausado' });
    expect(s.calls).toHaveLength(1);
    s.at(3.1);
    expect(await s.c.collectDue()).toMatchObject({ coletadas: 1 });
  });

  test('token ou permissão: para o ciclo e avisa 1 vez por dia', async () => {
    await publicar('reel', T0, 'R1');
    const s = setup({ midia: async () => { throw new CanalIndisponivel('token'); } });
    s.at(1.5);
    expect(await s.c.collectDue()).toMatchObject({ coletadas: 0, parado: 'canal_indisponivel' });
    await s.c.collectDue();
    expect(s.avisos).toHaveLength(1);
    expect(await ctx.db.select().from(metrics)).toHaveLength(0); // o slot continua pendente
  });
});

describe('collectAccountDay', () => {
  test('conta por dia: 1 linha por dia (America/Bahia), sem repetir', async () => {
    const s = setup();
    expect(await s.c.collectAccountDay('2026-11-30')).toBe(true);
    expect(await s.c.collectAccountDay('2026-11-30')).toBe(false);
    const rows = await ctx.db.select().from(accountMetrics);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ source: 'instagram', day: '2026-11-30', values: { reach: 7, views: 7 } });
    expect(s.calls).toEqual(['conta']);
  });
});
