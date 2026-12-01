// P20: relatório de conversões da Shopee (todos os status), coleta diária, estornos e comissão líquida no teto.
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { eq } from 'drizzle-orm';
import { createAlert } from '../../src/alerts.js';
import { approvalPackages, conversions, listings, publications, revenueEntries, scheduleItems } from '../../src/db/schema.js';
import { createShopeeClient } from '../../src/integrations/shopee/client.js';
import { fetchConversions, type ConversionRow } from '../../src/integrations/shopee/conversions.js';
import { subIdDaPublicacao } from '../../src/metrics/attribution.js';
import { syncConversions } from '../../src/metrics/conversions.js';
import { FIX, newProduct, setupTestApp, type TestCtx } from '../support/app.js';
import { fakeFetch, fakeSleep, TEST_APP_ID, TEST_SECRET } from '../shopee/support.js';

// ⚠️ Sintético: a conta ainda não tem pedidos. Campos do schema real (shopee-schema.graphql); valores não vistos.
const node = (id: number, o: { net: string; total?: string; utm?: string; statuses: string[]; itemId?: number; complete?: number; purchase?: number }) => ({
  conversionId: id,
  purchaseTime: o.purchase ?? 1_764_500_000,
  netCommission: o.net,
  totalCommission: o.total ?? o.net,
  utmContent: o.utm ?? '',
  orders: o.statuses.map((orderStatus) => ({ orderStatus, items: [{ itemId: o.itemId ?? 1, completeTime: o.complete ?? 0, refundAmount: '0' }] })),
});
const page = (nodes: unknown[]) => ({ data: { conversionReport: { nodes, pageInfo: { hasNextPage: false, scrollId: '' } } } });

describe('fetchConversions', () => {
  test('busca por purchaseTime, sem filtro de status, com utmContent e itens; status por pedido', async () => {
    const f = fakeFetch([{ body: page([
      node(1, { net: '1.5', statuses: ['PENDING'] }),
      node(2, { net: '2', statuses: ['COMPLETED', 'CANCELLED'] }),
      node(3, { net: '0', statuses: ['CANCELLED'] }),
      node(4, { net: '3', statuses: ['UNPAID', 'COMPLETED'] }),
    ]) }]);
    const c = createShopeeClient({ appId: TEST_APP_ID, secret: TEST_SECRET, fetch: f.fetch, sleep: fakeSleep().sleep, minIntervalMs: 0 });
    const r = await fetchConversions(c, { start: 100, end: 200 });
    expect(r.map((x) => [x.conversionId, x.status, x.netCents])).toEqual([['1', 'pending', 150], ['2', 'confirmed', 200], ['3', 'cancelled', 0], ['4', 'pending', 300]]);
    const q = f.sent[0]!.json.query;
    expect(q).toContain('purchaseTimeStart: $start');
    expect(q).not.toContain('orderStatus: COMPLETED');
    for (const campo of ['netCommission', 'utmContent', 'purchaseTime', 'itemId', 'completeTime', 'orderStatus']) expect(q).toContain(campo);
    expect(f.sent[0]!.json.variables).toEqual({ start: '100', end: '200', limit: 50 });
  });
});

let ctx: TestCtx;
beforeAll(async () => (ctx = await setupTestApp()));
afterAll(async () => ctx.close());
beforeEach(async () => ctx.reset());

const NOV_COMPLETE = Math.floor(Date.parse('2026-11-20T15:00:00Z') / 1000);

function sync(rows: () => ConversionRow[], now = new Date('2026-12-01T09:00:00Z')) {
  const avisos: string[] = [];
  const run = () => syncConversions({ db: ctx.db, fetch: async () => rows(), now: () => now, alert: createAlert(ctx.db, async (t) => void avisos.push(t)), diasJanela: 89 });
  return { run, avisos };
}
const row = (o: Partial<ConversionRow> & { conversionId: string }): ConversionRow => ({
  status: 'pending', netCents: 0, purchasedAt: new Date('2026-11-18T12:00:00Z'), completedAt: null, utmContent: '', itemIds: ['1'], raw: {}, ...o,
});

describe('syncConversions', () => {
  test('pendente não vira receita; confirmada vira receita com a comissão LÍQUIDA no mês da conclusão; teto usa esse valor', async () => {
    let atual = [row({ conversionId: '9', netCents: 1050 })];
    const s = sync(() => atual);
    expect(await s.run()).toMatchObject({ novas: 1, confirmadas: 0 });
    expect(await ctx.db.select().from(revenueEntries)).toHaveLength(0);
    expect(s.avisos).toHaveLength(1); // 1ª conversão real: conferir netCommission
    atual = [row({ conversionId: '9', status: 'confirmed', netCents: 1050, completedAt: new Date(NOV_COMPLETE * 1000) })];
    expect(await s.run()).toMatchObject({ confirmadas: 1 });
    expect(await s.run()).toMatchObject({ confirmadas: 0 }); // idempotente
    const rev = await ctx.db.select().from(revenueEntries);
    expect(rev.map((r) => [r.status, r.amountCents, r.month, r.source, r.externalId])).toEqual([['confirmed', 1050, '2026-11-01', 'api', 'shopee-conv-9']]);
    // dezembro: teto = comissão líquida confirmada de novembro (P05: min(confirmada, R$ 1.000) − estornos)
    ctx.clock.set(new Date('2026-12-01T12:00:00Z'));
    const b = await ctx.get('/v1/budget/today');
    expect(b.body.capCents).toBe(1050);
  });

  test('cancelada depois de confirmada → estorno (reversed) do que já foi lançado, no mês em que apareceu', async () => {
    let atual = [row({ conversionId: '7', status: 'confirmed', netCents: 800, completedAt: new Date(NOV_COMPLETE * 1000) })];
    const s = sync(() => atual);
    await s.run();
    atual = [row({ conversionId: '7', status: 'cancelled', netCents: 0 })];
    expect(await s.run()).toMatchObject({ estornos: 1 });
    await s.run();
    const rev = await ctx.db.select().from(revenueEntries);
    expect(rev.map((r) => [r.status, r.amountCents, r.month]).sort()).toEqual([['confirmed', 800, '2026-11-01'], ['reversed', 800, '2026-12-01']]);
    const [c] = await ctx.db.select().from(conversions);
    expect(c).toMatchObject({ status: 'cancelled', confirmedCents: 800, reversedCents: 800 });
  });

  test('comissão líquida menor depois de confirmada (reembolso parcial) → estorno da diferença', async () => {
    let atual = [row({ conversionId: '5', status: 'confirmed', netCents: 1000, completedAt: new Date(NOV_COMPLETE * 1000) })];
    const s = sync(() => atual);
    await s.run();
    atual = [row({ conversionId: '5', status: 'confirmed', netCents: 600, completedAt: new Date(NOV_COMPLETE * 1000) })];
    await s.run();
    const rev = await ctx.db.select().from(revenueEntries).where(eq(revenueEntries.status, 'reversed'));
    expect(rev.map((r) => r.amountCents)).toEqual([400]);
  });

  test('cancelada antes de confirmar: nada na receita', async () => {
    const s = sync(() => [row({ conversionId: '3', status: 'cancelled' })]);
    await s.run();
    expect(await ctx.db.select().from(revenueEntries)).toHaveLength(0);
  });

  test('atribuição: subId da publicação → publicationId; itemId de um listing → listingId; o resto sem atribuição', async () => {
    const productId = await newProduct(ctx);
    const l = await ctx.post('/v1/listings', { productId, platform: 'shopee', affiliateUrl: FIX.shopee[0], linkSource: 'generated', sourceUrl: 'https://shopee.com.br/product/383864148/26444674638' });
    expect(l.status).toBe(201);
    const [pk] = await ctx.db.insert(approvalPackages).values({ productId, version: 1, status: 'approved' }).returning();
    const [si] = await ctx.db.insert(scheduleItems).values({ packageId: pk!.id, productId, network: 'whatsapp', channel: 'whatsapp', scheduledAt: new Date(), mode: 'auto', status: 'published' }).returning();
    const [p] = await ctx.db.insert(publications).values({ scheduleItemId: si!.id, network: 'whatsapp', channel: 'whatsapp' }).returning();
    const s = sync(() => [
      row({ conversionId: '1', utmContent: `${subIdDaPublicacao(p!.id)}----`, itemIds: ['26444674638'] }),
      row({ conversionId: '2', utmContent: 'vitrine----', itemIds: ['26444674638'] }),
      row({ conversionId: '3', utmContent: '', itemIds: ['999'] }),
      row({ conversionId: '4', utmContent: `${subIdDaPublicacao('0f3c2a9e-8b7d-4c1a-9e6f-5b4a3c2d1e0f')}----`, itemIds: ['999'] }),
    ]);
    await s.run();
    const cs = await ctx.db.select().from(conversions);
    const by = (id: string) => cs.find((c) => c.externalId === `shopee-conv-${id}`)!;
    expect(by('1')).toMatchObject({ publicationId: p!.id, listingId: l.body.id });
    expect(by('2')).toMatchObject({ publicationId: null, listingId: l.body.id });
    expect(by('3')).toMatchObject({ publicationId: null, listingId: null });
    expect(by('4')).toMatchObject({ publicationId: null, listingId: null }); // publicação que não existe
    const [x] = await ctx.db.select().from(listings);
    expect(x!.id).toBe(l.body.id);
  });
});
