import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { setupTestApp, type TestCtx } from './support/app.js';

let ctx: TestCtx;
beforeAll(async () => {
  ctx = await setupTestApp();
});
afterAll(() => ctx.close());
beforeEach(async () => {
  await ctx.reset();
});

describe('/v1/agentes', () => {
  test('admin e esteira da Shopee entram; esteira do ML e sem chave não', async () => {
    expect((await ctx.get('/v1/agentes/status')).status).toBe(200);
    expect((await ctx.get('/v1/agentes/status', ctx.KEY.shopee)).status).toBe(200);
    expect((await ctx.get('/v1/agentes/status', ctx.KEY.ml)).status).toBe(403);
    expect((await ctx.get('/v1/agentes/status', null)).status).toBe(401);
  });

  test('despertar: 200 com reserva; o terceiro do dia volta 429', async () => {
    await ctx.put('/v1/flags/llm_gemini', { enabled: true });
    const a = await ctx.post('/v1/agentes/despertar', { agent: 'pesquisador' }, ctx.KEY.shopee);
    expect(a).toMatchObject({ status: 200, body: { allowed: true, reserved: 4 } });
    await ctx.post('/v1/agentes/despertar', { agent: 'pesquisador' }, ctx.KEY.shopee);
    const c = await ctx.post('/v1/agentes/despertar', { agent: 'pesquisador' }, ctx.KEY.shopee);
    expect(c).toMatchObject({ status: 429, body: { allowed: false, reason: 'max_wakes_per_day' } });
    const e = await ctx.post('/v1/agentes/encerrar', { wakeId: a.body.wakeId, requests: 5 }, ctx.KEY.shopee);
    expect(e.body).toMatchObject({ extraRecorded: 1 });
    expect((await ctx.get('/v1/agentes/status')).body.wakes).toEqual([{ agent: 'pesquisador', wakes: 2, requests: 9 }]);
  });

  test('sem Shopee configurada, buscar responde 503; sem gateway, /v1/llm/complete responde 503', async () => {
    expect((await ctx.post('/v1/agentes/buscar', {})).body.reason).toBe('shopee_not_configured');
    expect((await ctx.post('/v1/llm/complete', { agent: 'preparador', prompt: 'oi' })).body.reason).toBe('llm_not_configured');
  });

  test('selecionar sem propostas é vazio; itemId inválido é 400', async () => {
    expect((await ctx.post('/v1/agentes/selecionar', {})).body).toEqual({ selected: 0, dismissed: 0 });
    expect((await ctx.post('/v1/agentes/selecionar', { itemIds: ['abc'] })).status).toBe(400);
  });
});
