import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { budgetMonths, revenueEntries, spendLedger } from '../src/db/schema.js';
import { setupTestApp, type TestCtx } from './support/app.js';

let ctx: TestCtx;
beforeAll(async () => {
  ctx = await setupTestApp();
});
beforeEach(async () => {
  await ctx.reset();
  ctx.clock.set(new Date('2026-11-26T15:00:00Z')); // 12:00 em Bahia, novembro: 5 dias restantes
});
afterAll(() => ctx.close());

const revenue = (b: Record<string, unknown>, key?: string) =>
  ctx.post('/v1/revenue', { platform: 'shopee', month: '2026-10', source: 'manual', ...b }, key);
const capNow = async () => (await ctx.get('/v1/budget/today')).body.capCents as number;
const flag = (key: string, enabled: boolean) => ctx.put(`/v1/flags/${key}`, { enabled });

describe('teto mensal a partir da receita', () => {
  test('teto = comissão confirmada do mês anterior', async () => {
    await revenue({ status: 'confirmed', amountCents: 25_000 });
    expect(await capNow()).toBe(25_000);
  });

  test('receita pendente não conta', async () => {
    await revenue({ status: 'pending', amountCents: 50_000 });
    expect(await capNow()).toBe(0);
  });

  test('só o mês anterior conta (nem o atual, nem dois meses atrás)', async () => {
    await revenue({ status: 'confirmed', amountCents: 9_000, month: '2026-11' });
    await revenue({ status: 'confirmed', amountCents: 8_000, month: '2026-09' });
    expect(await capNow()).toBe(0);
  });

  test('limitado a R$ 1.000, somando plataformas', async () => {
    await revenue({ status: 'confirmed', amountCents: 80_000 });
    await revenue({ status: 'confirmed', amountCents: 70_000, platform: 'ml' });
    expect(await capNow()).toBe(100_000);
  });

  test('estorno desconta e nunca fica negativo', async () => {
    await revenue({ status: 'confirmed', amountCents: 10_000 });
    await revenue({ status: 'reversed', amountCents: 3_000 });
    expect(await capNow()).toBe(7_000);
    await revenue({ status: 'reversed', amountCents: 9_000 });
    expect(await capNow()).toBe(0);
  });

  test('o teto calculado fica gravado em budget_months', async () => {
    await revenue({ status: 'confirmed', amountCents: 12_345 });
    const r = await ctx.get('/v1/budget/today');
    expect(r.body).toMatchObject({ month: '2026-11', capCents: 12_345, daysLeft: 5 });
    const rows = await ctx.db.select().from(budgetMonths);
    expect(rows.find((m) => m.month === '2026-11-01')?.capCents).toBe(12_345);
  });

  test('virada de ano: janeiro usa dezembro', async () => {
    ctx.clock.set(new Date('2027-01-10T15:00:00Z'));
    await revenue({ status: 'confirmed', amountCents: 4_000, month: '2026-12' });
    expect(await capNow()).toBe(4_000);
  });
});

describe('POST /v1/revenue', () => {
  test('só admin lança receita ou estorno', async () => {
    expect((await revenue({ status: 'confirmed', amountCents: 1 }, ctx.KEY.shopee)).body.reason).toBe('admin_only');
    expect((await revenue({ status: 'reversed', amountCents: 1 }, ctx.KEY.ml)).status).toBe(403);
    expect(await ctx.db.select().from(revenueEntries)).toEqual([]);
  });

  test('valida centavos, mês e status', async () => {
    for (const bad of [{ amountCents: 1.5 }, { amountCents: -1 }, { amountCents: 0 }, { amountCents: '100' }, { month: '2026-13' }, { month: '2026-10-01' }, { status: 'paid' }]) {
      expect((await revenue({ status: 'confirmed', amountCents: 100, ...bad })).status).toBe(400);
    }
  });

  test('mesmo externalId da mesma plataforma → 409', async () => {
    expect((await revenue({ status: 'confirmed', amountCents: 100, externalId: 'conv-1' })).status).toBe(201);
    expect((await revenue({ status: 'confirmed', amountCents: 100, externalId: 'conv-1' })).body.reason).toBe('revenue_exists');
  });

  test('devolve o lançamento', async () => {
    const r = await revenue({ status: 'reversed', amountCents: 500, externalId: 'est-1' });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ id: expect.any(String), platform: 'shopee', month: '2026-10', amountCents: 500, status: 'reversed', source: 'manual', externalId: 'est-1' });
  });

  test('GET /v1/revenue?month lista os lançamentos (admin)', async () => {
    await revenue({ status: 'confirmed', amountCents: 100 });
    const r = await ctx.get('/v1/revenue?month=2026-10');
    expect(r.body.entries).toHaveLength(1);
    expect((await ctx.get('/v1/revenue?month=2026-10', ctx.KEY.shopee)).status).toBe(403);
  });
});

describe('canSpend', () => {
  async function setup(capCents: number) {
    await revenue({ status: 'confirmed', amountCents: capCents });
    await flag('zero_mode', false);
    await flag('v3', true);
  }

  test('modo zero bloqueia gasto pago (padrão)', async () => {
    await revenue({ status: 'confirmed', amountCents: 100_000 });
    expect(await ctx.controller.canSpend('v3', 250)).toEqual({ allowed: false, reason: 'zero_mode' });
    expect(await ctx.controller.canSpend('llm_paid', 1)).toEqual({ allowed: false, reason: 'zero_mode' });
  });

  test('modo zero bloqueia mesmo com a flag do recurso ligada', async () => {
    await revenue({ status: 'confirmed', amountCents: 100_000 });
    await flag('v3', true);
    expect((await ctx.controller.canSpend('v3', 250)).reason).toBe('zero_mode');
  });

  test('flag do recurso desligada', async () => {
    await setup(100_000);
    expect(await ctx.controller.canSpend('v1', 100)).toEqual({ allowed: false, reason: 'flag_off' });
    expect(await ctx.controller.canSpend('openseo', 100)).toEqual({ allowed: false, reason: 'flag_off' });
  });

  test('libera dentro do teto do dia', async () => {
    await setup(5_000); // 5 dias → R$ 10/dia
    expect(await ctx.controller.canSpend('v3', 1_000)).toEqual({ allowed: true });
    expect(await ctx.controller.canSpend('v3', 1_001)).toEqual({ allowed: false, reason: 'daily_cap' });
  });

  test('teto diário bloqueia (último dia do mês)', async () => {
    ctx.clock.set(new Date('2026-11-30T15:00:00Z'));
    await setup(3_000);
    expect((await ctx.post('/v1/spend', { provider: 'fal', feature: 'v3', amountCents: 2_900, ref: 'job-1' })).status).toBe(201);
    expect((await ctx.controller.canSpend('v3', 200)).reason).toBe('daily_cap');
    expect(await ctx.controller.canSpend('v3', 100)).toEqual({ allowed: true });
  });

  test('sem receita, nenhum gasto passa', async () => {
    await setup(0);
    expect((await ctx.controller.canSpend('v3', 1)).reason).toBe('daily_cap');
  });

  test('ao bater o teto do dia emite budget.cap_reached (uma vez por dia)', async () => {
    await setup(5_000);
    await ctx.controller.canSpend('v3', 5_000);
    await ctx.controller.canSpend('v3', 5_000);
    expect(ctx.events.filter((e) => e.type === 'budget.cap_reached')).toEqual([
      { type: 'budget.cap_reached', day: '2026-11-26', feature: 'v3', estimateCents: 5_000, remainingTodayCents: 1_000 },
    ]);
  });

  test('estimativa precisa ser centavo inteiro ≥ 1', async () => {
    for (const n of [0, -5, 1.5]) await expect(ctx.controller.canSpend('v3', n)).rejects.toThrow();
  });
});

describe('POST /v1/spend', () => {
  test('modo zero: recusa com 422 e não grava', async () => {
    await revenue({ status: 'confirmed', amountCents: 100_000 });
    const r = await ctx.post('/v1/spend', { provider: 'fal', feature: 'v3', amountCents: 100, ref: 'x' });
    expect(r).toMatchObject({ status: 422, body: { reason: 'zero_mode' } });
    expect(await ctx.db.select().from(spendLedger)).toEqual([]);
  });

  test('só admin grava gasto', async () => {
    expect((await ctx.post('/v1/spend', { provider: 'fal', feature: 'v3', amountCents: 100 }, ctx.KEY.shopee)).status).toBe(403);
  });

  test('feature fora da lista → 400', async () => {
    expect((await ctx.post('/v1/spend', { provider: 'fal', feature: 'tudo', amountCents: 100 })).status).toBe(400);
  });

  test('gastos simultâneos não passam do teto do dia', async () => {
    await revenue({ status: 'confirmed', amountCents: 5_000 });
    await flag('zero_mode', false);
    await flag('v3', true);
    const rs = await Promise.all(Array.from({ length: 10 }, (_, i) => ctx.post('/v1/spend', { provider: 'fal', feature: 'v3', amountCents: 300, ref: `j${i}` })));
    expect(rs.filter((r) => r.status === 201)).toHaveLength(3); // R$ 10/dia → 3 × R$ 3
    expect((await ctx.get('/v1/budget/today')).body.spentTodayCents).toBe(900);
  });
});

describe('GET /v1/budget/today', () => {
  test('resumo do dia, com requisições de IA', async () => {
    await revenue({ status: 'confirmed', amountCents: 5_000 });
    await ctx.controller.recordLlmRequests('a', 'gemini-3.8-flash', 4);
    const r = await ctx.get('/v1/budget/today', ctx.KEY.shopee);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({
      day: '2026-11-26',
      month: '2026-11',
      zeroMode: true,
      capCents: 5_000,
      spentMonthCents: 0,
      spentTodayCents: 0,
      daysLeft: 5,
      allowanceTodayCents: 1_000,
      remainingTodayCents: 1_000,
      llm: { limit: 20, blockAt: 18 },
    });
    expect(r.body.llm.models).toContainEqual({ model: 'gemini-3.8-flash', used: 4, remaining: 14 });
  });
});
