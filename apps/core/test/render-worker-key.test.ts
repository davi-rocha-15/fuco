// Chave do render-worker (P10b): só as rotas que o worker usa (fila de render e TTS), no lugar da ADMIN_KEY.
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { newProduct, setupTestApp, type TestCtx } from './support/app.js';

let ctx: TestCtx;
beforeAll(async () => {
  ctx = await setupTestApp();
});
afterAll(async () => {
  await ctx.close();
});
beforeEach(async () => {
  await ctx.reset();
});

const W = () => ctx.KEY.renderWorker;

describe('RENDER_WORKER_KEY', () => {
  test('entra nas rotas do worker: claim, complete, fail, tts e tts/unload', async () => {
    expect((await ctx.post('/v1/render-jobs/claim', {}, W())).status).toBe(503); // sem MEDIA_ROOT no teste: passou da auth
    const id = '00000000-0000-4000-8000-000000000000';
    for (const url of [`/v1/render-jobs/${id}/complete`, `/v1/render-jobs/${id}/fail`, '/v1/tts', '/v1/tts/unload']) {
      const r = await ctx.post(url, {}, W());
      expect([400, 404, 503]).toContain(r.status);
    }
  });

  test('fora dessas rotas: 403 render_worker_only (nem leitura)', async () => {
    const productId = await newProduct(ctx);
    const calls = [
      ctx.get('/v1/me', W()),
      ctx.get(`/v1/products/${productId}`, W()),
      ctx.post('/v1/products', { title: 'x', category: 'casa', researchReason: 'y' }, W()),
      ctx.post('/v1/render-jobs', { productId }, W()),
      ctx.get(`/v1/render-jobs/${productId}`, W()),
      ctx.post('/v1/media/cleanup', { dryRun: true }, W()),
      ctx.post('/v1/llm/authorize', { agent: 'a', model: 'm' }, W()),
      ctx.get('/v1/budget/today', W()),
      ctx.post(`/v1/review/${productId}`, {}, W()),
    ];
    for (const r of await Promise.all(calls)) expect(r).toEqual({ status: 403, body: { reason: 'render_worker_only' } });
  });

  test('chave de esteira continua sem acesso às rotas do worker; admin continua com', async () => {
    expect((await ctx.post('/v1/render-jobs/claim', {}, ctx.KEY.shopee)).status).toBe(403);
    expect((await ctx.post('/v1/tts/unload', {}, ctx.KEY.shopee)).status).toBe(403);
    expect((await ctx.post('/v1/render-jobs/claim', {})).status).toBe(503);
  });

  test('chave errada → 401; a chave nunca vai para o log', async () => {
    expect((await ctx.post('/v1/render-jobs/claim', {}, `${W()}x`)).status).toBe(401);
    expect(ctx.logs.join('\n')).not.toContain(W());
  });
});
