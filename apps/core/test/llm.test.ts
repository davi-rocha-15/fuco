import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { setupTestApp, type TestCtx } from './support/app.js';

let ctx: TestCtx;
beforeAll(async () => {
  ctx = await setupTestApp();
});
beforeEach(async () => {
  await ctx.reset();
  ctx.clock.set(new Date('2026-11-26T15:00:00Z'));
});
afterAll(() => ctx.close());

const llm = () => ctx.controller;
const quota = async (model: string) => (await llm().llmQuota()).models.find((m) => m.model === model) ?? { model, used: 0 };

describe('canCallLlm / recordLlmRequests', () => {
  test('requisições de IA param em 18 de 20', async () => {
    await llm().recordLlmRequests('pesquisador', 'gemini-3.8-flash', 18);
    expect(await llm().canCallLlm('criativos', 'gemini-3.8-flash')).toEqual({ allowed: false, reason: 'daily_requests' });
  });

  test('autoriza até a 18ª e cada autorização conta uma requisição', async () => {
    for (let i = 0; i < 18; i++) expect(await llm().canCallLlm('criativos', 'gemini-3.8-flash')).toEqual({ allowed: true });
    expect((await quota('gemini-3.8-flash')).used).toBe(18);
    expect((await llm().canCallLlm('criativos', 'gemini-3.8-flash')).allowed).toBe(false);
    // negar não consome cota
    expect((await quota('gemini-3.8-flash')).used).toBe(18);
  });

  test('contagem separada por modelo', async () => {
    await llm().recordLlmRequests('pesquisador', 'gemini-3.8-flash', 18);
    expect(await llm().canCallLlm('criativos', 'gemini-3.6-flash')).toEqual({ allowed: true });
  });

  test('alias 3.7-flash conta na cota do 3.8-flash', async () => {
    await llm().recordLlmRequests('revisor', 'gemini-3.7-flash', 18);
    expect((await llm().canCallLlm('criativos', 'gemini-3.8-flash')).allowed).toBe(false);
    expect((await quota('gemini-3.8-flash')).used).toBe(18);
  });

  test('alias 3.5-flash conta na cota do 3.6-flash', async () => {
    await llm().recordLlmRequests('revisor', 'gemini-3.5-flash', 18);
    expect((await llm().canCallLlm('criativos', 'gemini-3.6-flash')).allowed).toBe(false);
    expect((await llm().canCallLlm('criativos', 'gemini-3.5-flash')).allowed).toBe(false);
    expect((await llm().canCallLlm('criativos', 'gemini-3.8-flash')).allowed).toBe(true);
  });

  test('503 também conta', async () => {
    await llm().recordLlmRequests('criativos', 'gemini-3.6-flash', 1, { status: 503 });
    expect((await quota('gemini-3.6-flash')).used).toBe(1);
  });

  test('registro passa do bloqueio (tentativas já feitas contam todas)', async () => {
    await llm().recordLlmRequests('criativos', 'gemini-3.6-flash', 25);
    expect(await quota('gemini-3.6-flash')).toMatchObject({ used: 25, remaining: 0 });
  });

  test('modo zero recusa modelo que não é Flash', async () => {
    await expect(llm().recordLlmRequests('revisor', 'gemini-pro', 1)).rejects.toThrow('zero_mode_flash_only');
    expect(await llm().canCallLlm('revisor', 'gemini-4-carbon')).toEqual({ allowed: false, reason: 'zero_mode_flash_only' });
    expect((await quota('gemini-pro')).used).toBe(0);
  });

  test('fora do modo zero, modelo não Flash tem o próprio contador', async () => {
    expect((await ctx.put('/v1/flags/zero_mode', { enabled: false })).status).toBe(200);
    expect(await llm().canCallLlm('revisor', 'gemini-4-carbon')).toEqual({ allowed: true });
    expect((await quota('gemini-4-carbon')).used).toBe(1);
  });

  test('count precisa ser inteiro ≥ 1', async () => {
    for (const n of [0, -1, 1.5]) await expect(llm().recordLlmRequests('a', 'gemini-3.8-flash', n)).rejects.toThrow();
  });

  test('ao bloquear emite llm.quota_reached uma vez por modelo e dia', async () => {
    await llm().recordLlmRequests('pesquisador', 'gemini-3.8-flash', 18);
    await llm().canCallLlm('a', 'gemini-3.8-flash');
    await llm().canCallLlm('a', 'gemini-3.8-flash');
    expect(ctx.events.filter((e) => e.type === 'llm.quota_reached')).toEqual([
      { type: 'llm.quota_reached', model: 'gemini-3.8-flash', day: '2026-11-26', used: 18, limit: 20 },
    ]);
  });
});

describe('concorrência', () => {
  test('30 chamadas simultâneas a canCallLlm autorizam no máximo 18', async () => {
    const results = await Promise.all(Array.from({ length: 30 }, (_, i) => llm().canCallLlm(`agente-${i}`, 'gemini-3.8-flash')));
    expect(results.filter((r) => r.allowed)).toHaveLength(18);
    expect(results.filter((r) => !r.allowed).every((r) => r.reason === 'daily_requests')).toBe(true);
    expect((await quota('gemini-3.8-flash')).used).toBe(18);
  });

  test('simultâneas por alias e nome real somam no mesmo contador', async () => {
    const models = ['gemini-3.8-flash', 'gemini-3.7-flash', 'gemini-flash-latest'];
    const results = await Promise.all(Array.from({ length: 30 }, (_, i) => llm().canCallLlm('a', models[i % 3]!)));
    expect(results.filter((r) => r.allowed)).toHaveLength(18);
  });
});

describe('virada do dia no Pacífico', () => {
  async function fillThenCheck(before: string, after: string) {
    ctx.clock.set(new Date(before));
    await llm().recordLlmRequests('a', 'gemini-3.8-flash', 18);
    expect((await llm().canCallLlm('a', 'gemini-3.8-flash')).allowed).toBe(false);
    ctx.clock.set(new Date(after));
    expect(await llm().canCallLlm('a', 'gemini-3.8-flash')).toEqual({ allowed: true });
    expect((await quota('gemini-3.8-flash')).used).toBe(1);
  }

  test('inverno (PST): 07:59:59Z ainda é ontem, 08:00Z zera', () => fillThenCheck('2026-11-26T07:59:59.999Z', '2026-11-26T08:00:00.000Z'));
  test('verão (PDT): 06:59:59Z ainda é ontem, 07:00Z zera', () => fillThenCheck('2026-07-15T06:59:59.999Z', '2026-07-15T07:00:00.000Z'));
  test('começo do horário de verão: dia de 23 h zera às 07:00Z', () => fillThenCheck('2026-03-09T06:59:59.999Z', '2026-03-09T07:00:00.000Z'));
  test('fim do horário de verão: dia de 25 h zera às 08:00Z', () => fillThenCheck('2026-11-02T07:59:59.999Z', '2026-11-02T08:00:00.000Z'));

  test('não zera antes da meia-noite do Pacífico (meia-noite UTC e de Bahia não contam)', async () => {
    ctx.clock.set(new Date('2026-11-26T02:00:00Z')); // 23:00 de 25/11 em Bahia, 18:00 em LA
    await llm().recordLlmRequests('a', 'gemini-3.8-flash', 18);
    for (const iso of ['2026-11-26T03:00:00Z', '2026-11-26T04:00:00Z', '2026-11-26T07:59:59Z']) {
      ctx.clock.set(new Date(iso));
      expect((await llm().canCallLlm('a', 'gemini-3.8-flash')).allowed).toBe(false);
    }
  });
});

describe('API /v1/llm', () => {
  test('POST /v1/llm/authorize com chave de esteira', async () => {
    const r = await ctx.post('/v1/llm/authorize', { agent: 'criativos', model: 'gemini-3.8-flash' }, ctx.KEY.shopee);
    expect(r).toEqual({ status: 200, body: { allowed: true } });
  });

  test('POST /v1/llm/requests registra, inclusive 503', async () => {
    const r = await ctx.post('/v1/llm/requests', { agent: 'criativos', model: 'gemini-3.5-flash', count: 2, status: 503 }, ctx.KEY.shopee);
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ quotaModel: 'gemini-3.6-flash', used: 2 });
  });

  test('POST /v1/llm/requests no modo zero com modelo pago → 422', async () => {
    const r = await ctx.post('/v1/llm/requests', { agent: 'revisor', model: 'gemini-pro', count: 1 }, ctx.KEY.shopee);
    expect(r).toMatchObject({ status: 422, body: { reason: 'zero_mode_flash_only' } });
  });

  test('GET /v1/llm/quota: usado e restante por modelo', async () => {
    await llm().recordLlmRequests('a', 'gemini-3.7-flash', 5);
    const r = await ctx.get('/v1/llm/quota', ctx.KEY.ml);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ day: '2026-11-26', timezone: 'America/Los_Angeles', limit: 20, blockAt: 18 });
    expect(r.body.models).toEqual(
      expect.arrayContaining([
        { model: 'gemini-3.8-flash', used: 5, remaining: 13 },
        { model: 'gemini-3.6-flash', used: 0, remaining: 18 },
      ]),
    );
  });

  test('sem chave → 401', async () => {
    expect((await ctx.get('/v1/llm/quota', null)).status).toBe(401);
  });
});
