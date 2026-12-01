// P20: insights de mídia e da conta (Graph API v27.0, login unificado), com fetch mockado.
import { describe, expect, test } from 'vitest';
import { CanalIndisponivel } from '../../src/channels/erros.js';
import { createMetaIgClient } from '../../src/channels/meta-ig.js';
import { fetchAccountInsights, fetchMediaInsights, LimiteDeTaxa } from '../../src/metrics/insights.js';

const TOKEN = 'EAAG-token-secreto-nunca-no-log';
const IG = '17841400000000000';

function mock(responder: (url: string) => { status?: number; body: unknown; headers?: Record<string, string> }) {
  const urls: string[] = [];
  const f = (async (input: string | URL) => {
    urls.push(String(input));
    const r = responder(String(input));
    return new Response(JSON.stringify(r.body), { status: r.status ?? 200, headers: { 'content-type': 'application/json', ...(r.headers ?? {}) } });
  }) as typeof fetch;
  return { meta: createMetaIgClient({ token: TOKEN, igUserId: IG, version: 'v27.0', fetch: f }), urls };
}
const buc = (pct: number, regain = 0) => ({
  'x-business-use-case-usage': JSON.stringify({ '123': [{ type: 'instagram', call_count: pct, total_cputime: 1, total_time: 1, estimated_time_to_regain_access: regain }] }),
});

describe('fetchMediaInsights', () => {
  test('Reel: GET /{id}/insights com as métricas da config; período lifetime; métrica ausente vira null', async () => {
    const { meta, urls } = mock(() => ({
      body: { data: [{ name: 'views', period: 'lifetime', values: [{ value: 9 }] }, { name: 'reach', period: 'lifetime', values: [{ value: 4 }] }] },
      headers: buc(1),
    }));
    const r = await fetchMediaInsights(meta, '18091137869305775', 'reel', ['views', 'reach', 'likes']);
    expect(r.values).toEqual({ views: 9, reach: 4, likes: null });
    expect(urls[0]).toBe('https://graph.facebook.com/v27.0/18091137869305775/insights?metric=views%2Creach%2Clikes');
    expect(meta.uso()).toEqual({ pct: 1, esperaMin: 0 });
  });

  test('erro 10 "Not enough viewers" (chamada real: vale para a chamada inteira) → todas null, sem erro', async () => {
    const { meta } = mock(() => ({ status: 400, body: { error: { message: '(#10) Not enough viewers for the media to show insights', code: 10 } } }));
    const r = await fetchMediaInsights(meta, '1', 'story', ['reach', 'views']);
    expect(r.values).toEqual({ reach: null, views: null });
  });

  test('erro 190 → CanalIndisponivel, sem o token na mensagem', async () => {
    const { meta } = mock(() => ({ status: 401, body: { error: { message: `Invalid OAuth access token ${TOKEN}`, code: 190 } } }));
    const e = await fetchMediaInsights(meta, '1', 'reel', ['views']).catch((x) => x);
    expect(e).toBeInstanceOf(CanalIndisponivel);
    expect(String(e.message)).not.toContain(TOKEN);
  });

  test('erro 10 de permissão (sem instagram_manage_insights) → CanalIndisponivel', async () => {
    const { meta } = mock(() => ({ status: 403, body: { error: { message: '(#10) Application does not have permission for this action', code: 10 } } }));
    await expect(fetchMediaInsights(meta, '1', 'reel', ['views'])).rejects.toBeInstanceOf(CanalIndisponivel);
  });

  test('limite de taxa (80002, Instagram BUC) → LimiteDeTaxa com a espera do cabeçalho', async () => {
    const { meta } = mock(() => ({ status: 400, body: { error: { message: 'too many calls', code: 80002 } }, headers: buc(100, 37) }));
    const e = await fetchMediaInsights(meta, '1', 'reel', ['views']).catch((x) => x);
    expect(e).toBeInstanceOf(LimiteDeTaxa);
    expect(e.esperaMin).toBe(37);
  });

  test('id inválido não sai do Core', async () => {
    const { meta, urls } = mock(() => ({ body: { data: [] } }));
    await expect(fetchMediaInsights(meta, '../x', 'reel', ['views'])).rejects.toThrow();
    expect(urls).toHaveLength(0);
  });
});

describe('fetchAccountInsights', () => {
  test('conta por dia: period=day, metric_type=total_value, since/until em Unix', async () => {
    const { meta, urls } = mock(() => ({ body: { data: [{ name: 'reach', period: 'day', total_value: { value: 4 } }, { name: 'views', period: 'day', total_value: { value: 9 } }] } }));
    const since = new Date('2026-12-01T03:00:00Z');
    const until = new Date('2026-12-02T03:00:00Z');
    const r = await fetchAccountInsights(meta, ['reach', 'views', 'saves'], since, until);
    expect(r.values).toEqual({ reach: 4, views: 9, saves: null });
    const u = new URL(urls[0]!);
    expect(u.pathname).toBe(`/v27.0/${IG}/insights`);
    expect(Object.fromEntries(u.searchParams)).toEqual({ metric: 'reach,views,saves', period: 'day', metric_type: 'total_value', since: String(since.getTime() / 1000), until: String(until.getTime() / 1000) });
  });
});
