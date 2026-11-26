import { describe, expect, test } from 'vitest';
import { createShopeeClient, ShopeeApiError, type ShopeeLogEvent } from '../../src/integrations/shopee/client.js';
import { ERROS, fakeFetch, fakeSleep, fixture, TEST_APP_ID, TEST_SECRET } from './support.js';

const Q = '{ __typename }';

function client(replies: Parameters<typeof fakeFetch>[0], extra: { minIntervalMs?: number; nowMs?: () => number } = {}) {
  const f = fakeFetch(replies);
  const s = fakeSleep();
  const logs: ShopeeLogEvent[] = [];
  const c = createShopeeClient({
    appId: TEST_APP_ID,
    secret: TEST_SECRET,
    fetch: f.fetch,
    sleep: s.sleep,
    now: extra.nowMs ?? (() => 1_800_000_000_000),
    minIntervalMs: extra.minIntervalMs ?? 0,
    log: (e) => logs.push(e),
  });
  return { c, f, s, logs };
}

describe('cliente GraphQL', () => {
  test('POST no endpoint BR, corpo assinado e dados devolvidos', async () => {
    const { c, f } = client([{ body: fixture('productOfferV2') }]);
    const data = await c.graphql<any>('teste', Q);
    expect(data.productOfferV2.nodes).toHaveLength(5);
    expect(f.sent[0]!.url).toBe('https://open-api.affiliate.shopee.com.br/graphql');
    expect(f.sent[0]!.headers.Authorization).toMatch(new RegExp(`^SHA256 Credential=${TEST_APP_ID}, Timestamp=1800000000, Signature=[0-9a-f]{64}$`));
  });

  test('variáveis sem valor (undefined/null) não são enviadas', async () => {
    const { c, f } = client([{ body: { data: {} } }]);
    await c.graphql('teste', Q, { a: 1, b: undefined, c: null, d: 'x' });
    expect(f.sent[0]!.json).toEqual({ query: Q, variables: { a: 1, d: 'x' } });
  });

  // Rate limit sem código confirmado na P05b: 10000 (erro genérico) e código desconhecido fazem backoff.
  test('10000 vira retry com backoff (máx. 3) e depois falha clara', async () => {
    const e = ERROS['po-kw-fone'];
    const { c, f, s, logs } = client([{ body: e }, { body: e }, { body: e }, { body: e }]);
    const err = (await c.graphql('ofertas', Q).catch((x) => x)) as ShopeeApiError;
    expect(err).toBeInstanceOf(ShopeeApiError);
    expect(err).toMatchObject({ kind: 'system', code: 10000, attempts: 4, retryable: true });
    expect(err.message).toBe('shopee ofertas: system 10000 "System Error" depois de 4 tentativas');
    expect(f.sent).toHaveLength(4);
    expect(s.waits).toEqual([1000, 2000, 4000]);
    expect(logs.filter((l) => l.type === 'shopee.retry')).toHaveLength(3);
  });

  test('retry que dá certo devolve os dados', async () => {
    const { c, f, s } = client([{ body: ERROS['po-kw-fone'] }, { status: 503, body: 'x' }, { body: { data: { ok: 1 } } }]);
    expect(await c.graphql('teste', Q)).toEqual({ ok: 1 });
    expect(f.sent).toHaveLength(3);
    expect(s.waits).toEqual([1000, 2000]);
  });

  test.each([
    ['HTTP 429', { status: 429, body: '' }],
    ['HTTP 500', { status: 500, body: '' }],
    ['erro de rede', new TypeError('fetch failed')],
    ['corpo que não é JSON', { status: 200, body: '<html>' }],
    ['código desconhecido', { body: { errors: [{ message: 'x', extensions: { code: 10030, message: 'rate?' } }] } }],
  ])('%s também faz retry', async (_n, reply) => {
    const { c, f } = client([reply as never, { body: { data: { ok: 1 } } }]);
    expect(await c.graphql('teste', Q)).toEqual({ ok: 1 });
    expect(f.sent).toHaveLength(2);
  });

  test.each([
    ['po-listType-unset', 'query', 10010],
    ['po-limit51', 'params', 11001],
    ['err-bad-signature', 'auth', 10020],
    ['err-ts-minus-10min', 'auth', 10020],
    ['partnerOrderReport', 'access_denied', 10031],
    ['err-unknown-appid', 'no_access', 10035],
  ])('erro documentado %s não faz retry', async (label, kind, code) => {
    const { c, f, s } = client([{ body: ERROS[label] }]);
    const err = (await c.graphql('teste', Q).catch((x) => x)) as ShopeeApiError;
    expect(err).toMatchObject({ kind, code, attempts: 1, retryable: false });
    expect(f.sent).toHaveLength(1);
    expect(s.waits).toEqual([]);
  });

  test('HTTP 4xx (exceto 429) não faz retry', async () => {
    const { c, f } = client([{ status: 400, body: '' }]);
    expect(await c.graphql('teste', Q).catch((x) => x)).toMatchObject({ kind: 'http', code: 400, attempts: 1 });
    expect(f.sent).toHaveLength(1);
  });

  test('respeita o intervalo mínimo entre chamadas', async () => {
    let now = 1_000_000;
    const f = fakeFetch([{ body: { data: {} } }, { body: { data: {} } }]);
    const waits: number[] = [];
    const c = createShopeeClient({
      appId: TEST_APP_ID,
      secret: TEST_SECRET,
      fetch: f.fetch,
      now: () => now,
      sleep: async (ms) => {
        waits.push(ms);
        now += ms;
      },
      minIntervalMs: 1000,
    });
    await c.graphql('a', Q);
    now += 300;
    await c.graphql('b', Q);
    expect(waits).toEqual([700]);
  });

  test('nunca expõe AppId, Secret nem assinatura em erro ou log', async () => {
    let sig = '';
    const echo = (req: { headers: Record<string, string> }) => {
      sig = req.headers.Authorization!.split('Signature=')[1]!;
      const msg = `bad ${TEST_APP_ID} ${TEST_SECRET} ${sig} ${req.headers.Authorization}`;
      return { body: { errors: [{ message: msg, extensions: { code: 10000, message: msg } }] } };
    };
    const { c, logs } = client([echo, echo, echo, echo]);
    const err = (await c.graphql('teste', Q).catch((x) => x)) as ShopeeApiError;
    const all = JSON.stringify({ m: err.message, e: { ...err }, logs, stack: err.stack });
    expect(sig).toMatch(/^[0-9a-f]{64}$/);
    for (const secret of [TEST_APP_ID, TEST_SECRET, sig]) expect(all).not.toContain(secret);
    expect(all).toContain('***');
  });

  test('o cliente não guarda as chaves em campos visíveis', () => {
    const { c } = client([]);
    const dump = JSON.stringify(c) + Object.keys(c).join(',');
    expect(dump).not.toContain(TEST_SECRET);
    expect(dump).not.toContain(TEST_APP_ID);
  });
});
