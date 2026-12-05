import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { featureFlags } from '../src/db/schema.js';
import { setupTestApp, type TestCtx } from './support/app.js';

let ctx: TestCtx;
beforeAll(async () => {
  ctx = await setupTestApp();
});
beforeEach(() => ctx.reset());
afterAll(() => ctx.close());

const DEFAULTS = { zero_mode: true, v1: false, v3: false, openseo: false, tiktok_shop: false, esteira_ml: false, aprovacao_automatica: false, llm_gemini: false, canal_whatsapp: false, canal_instagram_reels: false, canal_instagram_stories: false, canal_tiktok: false, whatsapp_grupo_real: false, instagram_1o_reel: false, instagram_1o_story: false, canal_youtube_shorts: false, canal_tiktok_manual: false, youtube_1o_short: false, ml_linker: false };

describe('flags', () => {
  test('padrão: modo zero ligado, todo o resto desligado', async () => {
    const r = await ctx.get('/v1/flags', ctx.KEY.shopee);
    expect(r).toEqual({ status: 200, body: { flags: DEFAULTS } });
  });

  test('a migração grava as flags padrão no banco', async () => {
    const rows = await ctx.db.select().from(featureFlags);
    expect(Object.fromEntries(rows.map((r) => [r.key, r.enabled]))).toEqual(DEFAULTS);
  });

  test('sem linha no banco, o modo zero continua ligado (falha segura)', async () => {
    await ctx.db.delete(featureFlags);
    expect((await ctx.get('/v1/flags')).body.flags).toEqual(DEFAULTS);
  });

  test('admin liga e desliga', async () => {
    expect(await ctx.put('/v1/flags/v3', { enabled: true })).toEqual({ status: 200, body: { key: 'v3', enabled: true } });
    expect((await ctx.get('/v1/flags')).body.flags.v3).toBe(true);
    await ctx.put('/v1/flags/v3', { enabled: false });
    expect((await ctx.get('/v1/flags')).body.flags.v3).toBe(false);
  });

  test('chave de esteira não altera flag', async () => {
    expect(await ctx.put('/v1/flags/zero_mode', { enabled: false }, ctx.KEY.shopee)).toMatchObject({ status: 403, body: { reason: 'admin_only' } });
    expect((await ctx.get('/v1/flags')).body.flags.zero_mode).toBe(true);
  });

  test('flag desconhecida → 404; corpo inválido → 400', async () => {
    expect((await ctx.put('/v1/flags/turbo', { enabled: true })).status).toBe(404);
    expect((await ctx.put('/v1/flags/v3', { enabled: 'sim' })).status).toBe(400);
  });

  test('o banco recusa chave de flag fora da lista', async () => {
    await expect(ctx.db.insert(featureFlags).values({ key: 'turbo' as never, enabled: true })).rejects.toThrow();
  });
});
