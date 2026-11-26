import { describe, expect, test } from 'vitest';
import { createShopeeClient } from '../../src/integrations/shopee/client.js';
import { fetchConfirmedConversions, monthRangeBahia } from '../../src/integrations/shopee/conversions.js';
import { fakeFetch, fakeSleep, fixture, TEST_APP_ID, TEST_SECRET } from './support.js';

function setup(replies: Parameters<typeof fakeFetch>[0]) {
  const f = fakeFetch(replies);
  const c = createShopeeClient({ appId: TEST_APP_ID, secret: TEST_SECRET, fetch: f.fetch, sleep: fakeSleep().sleep, minIntervalMs: 0 });
  return { c, f };
}

// ⚠️ Sintético: a conta não tem pedidos, a P05b só viu a resposta vazia. Campos tirados do schema real
// (docs/integrations/shopee-schema.graphql); valores e formato NÃO verificados.
const node = (conversionId: number, netCommission: string, statuses: string[]) => ({
  conversionId,
  netCommission,
  orders: statuses.map((orderStatus) => ({ orderStatus })),
});
const conn = (nodes: unknown[], hasNextPage: boolean, scrollId: string) => ({
  data: { conversionReport: { nodes, pageInfo: { page: null, limit: 50, hasNextPage, scrollId } } },
});

describe('fetchConfirmedConversions (campos não verificados)', () => {
  test('mês em America/Bahia (UTC−3) vira segundos Unix', () => {
    expect(monthRangeBahia('2026-11')).toEqual({ start: Date.UTC(2026, 10, 1, 3) / 1000, end: Date.UTC(2026, 11, 1, 3) / 1000 - 1 });
    expect(monthRangeBahia('2026-12')).toEqual({ start: Date.UTC(2026, 11, 1, 3) / 1000, end: Date.UTC(2027, 0, 1, 3) / 1000 - 1 });
    expect(() => monthRangeBahia('2026-13')).toThrow(RangeError);
  });

  test('fixture real vazia → lista vazia; filtra por conclusão no mês e pedido COMPLETED', async () => {
    const { c, f } = setup([{ body: fixture('conversionReport-vazio') }]);
    expect(await fetchConfirmedConversions(c, '2026-11')).toEqual([]);
    const { start, end } = monthRangeBahia('2026-11');
    // Int64 como string (número JSON dá 10010 "wrong type" no productOfferV2)
    expect(f.sent[0]!.json.variables).toEqual({ start: String(start), end: String(end), limit: 50 });
    expect(f.sent[0]!.json.query).toContain('orderStatus: COMPLETED');
    expect(f.sent[0]!.json.query).toContain('completeTimeStart: $start');
    expect(f.sent[0]!.json.query).not.toContain('scrollId: $scrollId');
  });

  test('pagina pelo scrollId e converte netCommission para centavos (para baixo)', async () => {
    const { c, f } = setup([
      { body: conn([node(11, '1.045', ['COMPLETED'])], true, 'abc') },
      { body: conn([node(12, '20', ['COMPLETED']), node(13, '3.5', ['COMPLETED', 'CANCELLED'])], false, '') },
    ]);
    expect(await fetchConfirmedConversions(c, '2026-11')).toEqual([
      { externalId: 'shopee-conv-11', amountCents: 104, status: 'confirmed' },
      { externalId: 'shopee-conv-12', amountCents: 2000, status: 'confirmed' },
      { externalId: 'shopee-conv-13', amountCents: 350, status: 'pending' },
    ]);
    expect(f.sent[1]!.json.variables).toMatchObject({ scrollId: 'abc' });
  });

  test('valor ilegível falha em vez de gravar receita errada', async () => {
    const { c } = setup([{ body: conn([node(1, 'R$ 1,00', ['COMPLETED'])], false, '') }]);
    await expect(fetchConfirmedConversions(c, '2026-11')).rejects.toThrow(/netCommission/);
  });
});
