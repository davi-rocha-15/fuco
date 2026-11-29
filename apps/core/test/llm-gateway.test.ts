// Gateway de LLM (P12): tudo passa pelo contador do Core; 503 tenta no máximo 2 vezes; Groq é a reserva.
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { createLlmGateway, type ProviderReply } from '../src/llm/gateway.js';
import { setupTestApp, type TestCtx } from './support/app.js';

let ctx: TestCtx;
beforeAll(async () => {
  ctx = await setupTestApp();
});
beforeEach(async () => {
  await ctx.reset();
  ctx.clock.set(new Date('2026-11-29T15:00:00Z'));
});
afterAll(() => ctx.close());

const GEM = 'gemini-3.8-flash';
const GROQ = 'openai/gpt-oss-120b';
const used = async (m: string) => (await ctx.controller.llmQuota()).models.find((x) => x.model === m)?.used ?? 0;

function setup(gemini: ProviderReply[], groq: ProviderReply[] = [{ ok: false, status: 400 }]) {
  const calls = { gemini: 0, groq: 0 };
  const sleeps: number[] = [];
  const logs: Record<string, unknown>[] = [];
  const next = (list: ProviderReply[], k: 'gemini' | 'groq') => async () => {
    calls[k]++;
    return list[Math.min(calls[k] - 1, list.length - 1)]!;
  };
  const gw = createLlmGateway({
    budget: ctx.controller,
    primary: { model: GEM, call: next(gemini, 'gemini') },
    reserve: { model: GROQ, call: next(groq, 'groq') },
    maxRetries: 2,
    baseMs: 1000,
    sleep: async (ms) => void sleeps.push(ms),
    random: () => 0.5,
    log: (o) => logs.push(o),
  });
  return { gw, calls, sleeps, logs };
}

const OK = (text: string): ProviderReply => ({ ok: true, text });
const E503: ProviderReply = { ok: false, status: 503 };

describe('cota', () => {
  test('autorizado: conta 1 e devolve o texto', async () => {
    const { gw, calls } = setup([OK('oi')]);
    expect(await gw.complete({ agent: 'pesquisador', prompt: 'x' })).toMatchObject({ ok: true, text: 'oi', provider: 'gemini', model: GEM, attempts: 1 });
    expect(calls.gemini).toBe(1);
    expect(await used(GEM)).toBe(1);
  });

  test('cota a 18 bloqueia: não chama o Gemini (sem reserva ligada, desiste e registra)', async () => {
    await ctx.controller.recordLlmRequests('pesquisador', GEM, 18);
    const calls = { n: 0 };
    const gw = createLlmGateway({
      budget: ctx.controller,
      primary: { model: GEM, call: async () => (calls.n++, OK('x')) },
      maxRetries: 2,
      baseMs: 1,
      sleep: async () => {},
      random: () => 0,
      log: () => {},
    });
    expect(await gw.complete({ agent: 'pesquisador', prompt: 'x' })).toMatchObject({ ok: false, reason: 'daily_requests' });
    expect(calls.n).toBe(0);
    expect(await used(GEM)).toBe(18);
  });
});

describe('503', () => {
  test('tenta no máximo 2 vezes de novo (3 chamadas) e cada tentativa conta', async () => {
    const { gw, calls, sleeps, logs } = setup([E503]);
    const r = await gw.complete({ agent: 'preparador', prompt: 'x' });
    expect(r).toMatchObject({ ok: false, reason: 'llm_unavailable' });
    expect(calls.gemini).toBe(3);
    expect(await used(GEM)).toBe(3);
    expect(sleeps).toHaveLength(2);
    expect(logs.some((l) => l.type === 'llm.gave_up')).toBe(true);
  });

  test('espera cresce e tem jitter (random 0.5 → 1000×(1+0,5) e 2000×(1+0,5))', async () => {
    const { gw, sleeps } = setup([E503]);
    await gw.complete({ agent: 'preparador', prompt: 'x' });
    expect(sleeps).toEqual([1500, 3000]);
  });

  test('503 e depois sucesso: 2 tentativas, devolve o texto', async () => {
    const { gw, calls } = setup([E503, OK('ok')]);
    expect(await gw.complete({ agent: 'preparador', prompt: 'x' })).toMatchObject({ ok: true, text: 'ok', attempts: 2 });
    expect(calls.gemini).toBe(2);
    expect(await used(GEM)).toBe(2);
  });

  test('erro que não é 503/429 (ex.: 400) não repete', async () => {
    const { gw, calls } = setup([{ ok: false, status: 400 }], [{ ok: false, status: 400 }]);
    await gw.complete({ agent: 'preparador', prompt: 'x' });
    expect(calls.gemini).toBe(1);
  });

  test('a retentativa também passa pelo contador: o bloqueio no meio para o retry', async () => {
    await ctx.controller.recordLlmRequests('x', GEM, 17);
    const { gw, calls } = setup([E503]);
    const r = await gw.complete({ agent: 'preparador', prompt: 'x' });
    expect(calls.gemini).toBe(1); // 17 + 1 = 18; a próxima autorização é negada
    expect(r).toMatchObject({ ok: false });
    expect(await used(GEM)).toBe(18);
  });
});

describe('reserva (Groq)', () => {
  test('Gemini bloqueado → Groq responde, contado no próprio modelo', async () => {
    await ctx.controller.recordLlmRequests('x', GEM, 18);
    const { gw, calls } = setup([OK('g')], [OK('da reserva')]);
    expect(await gw.complete({ agent: 'preparador', prompt: 'x' })).toMatchObject({ ok: true, text: 'da reserva', provider: 'groq', model: GROQ });
    expect(calls.gemini).toBe(0);
    expect(await used(GROQ)).toBe(1);
  });

  test('Gemini cai em 503 nas 3 vezes → Groq', async () => {
    const { gw, calls } = setup([E503], [OK('groq')]);
    expect(await gw.complete({ agent: 'preparador', prompt: 'x' })).toMatchObject({ ok: true, provider: 'groq' });
    expect(calls.gemini).toBe(3);
    expect(calls.groq).toBe(1);
  });

  test('Groq 429 respeita o retry-after (segundos) e para depois de 2 novas tentativas', async () => {
    await ctx.controller.recordLlmRequests('x', GEM, 18);
    const { gw, calls, sleeps } = setup([OK('g')], [{ ok: false, status: 429, retryAfterMs: 7000 }]);
    const r = await gw.complete({ agent: 'preparador', prompt: 'x' });
    expect(r).toMatchObject({ ok: false, reason: 'llm_unavailable' });
    expect(calls.groq).toBe(3);
    expect(sleeps).toEqual([7000, 7000]);
    expect(await used(GROQ)).toBe(3);
  });
});
