// Sincronização Core → vitrine (P16b): janela de 7 dias, recheck, SQL do D1 e a saída HTTP pela API do D1.
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { approvalPackages, listings, media, priceChecks, products, publications, scheduleItems } from '../src/db/schema.js';
import { loadCategorias } from '../src/integrations/shopee/categorias.js';
import type { Offer, ShopeeAdapter } from '../src/integrations/shopee/index.js';
import { createD1Client, D1Error } from '../src/vitrine/d1.js';
import { startVitrineSync } from '../src/vitrine/schedule.js';
import { buildStatements, slugFor } from '../src/vitrine/sql.js';
import { collectWindow, runSync, type SyncOptions } from '../src/vitrine/sync.js';
import { RULES, setupTestApp, type TestCtx } from './support/app.js';

const NOW = new Date('2026-11-27T15:00:00Z');
const ago = (min: number) => new Date(NOW.getTime() - min * 60_000);
const DAY = 24 * 60;
const AFF = 'https://s.shopee.com.br/FICTsh01xx';
const IMG = 'https://cf.shopee.com.br/file/sg-11134201-820lz-abc';
const MIGRATION = readFileSync(new URL('../../vitrine/migrations/0000_init.sql', import.meta.url), 'utf8');
const categorias = loadCategorias();

let ctx: TestCtx;
beforeAll(async () => { ctx = await setupTestApp(); });
afterAll(async () => { await ctx.close(); });
beforeEach(async () => { await ctx.reset(); });

let seq = 0;
/** Produto com listing da Shopee e um evento de vitrine (publicado ou aprovado) há `eventMinAgo` minutos. */
async function seedProduct(o: { title?: string; event?: 'published' | 'approved' | 'pending' | 'none'; eventMinAgo?: number; platforms?: ('shopee' | 'ml')[]; priceCheckedMinAgo?: number; archived?: boolean; image?: boolean } = {}) {
  const n = ++seq;
  const [p] = await ctx.db.insert(products).values({
    title: o.title ?? `Produto ${n}`, normalizedTitle: `produto ${n} ${Math.random()}`, category: 'casa', researchReason: 'teste', status: o.archived ? 'archived' : 'published',
  }).returning();
  for (const platform of o.platforms ?? ['shopee']) {
    await ctx.db.insert(listings).values({
      productId: p!.id, platform, sourceUrl: platform === 'shopee' ? `https://shopee.com.br/product/383864148/${1000 + n}` : null,
      affiliateUrl: platform === 'shopee' ? `${AFF}${n}` : `https://meli.la/1EpSZq${n}`, linkSource: 'generated',
      priceCents: 5000, originalPriceCents: null, priceCheckedAt: ago(o.priceCheckedMinAgo ?? 300), fucoCategory: platform === 'shopee' ? 'casa' : null,
    });
  }
  if (o.image) await ctx.db.insert(media).values({ productId: p!.id, kind: 'photo', path: `p${n}.jpg`, sha256: String(n).padStart(64, '0'), sourceUrl: IMG + n, origin: 'shopee_api' });
  const event = o.event ?? 'published';
  if (event !== 'none') {
    const [pk] = await ctx.db.insert(approvalPackages).values({
      productId: p!.id, version: 1, status: event === 'pending' ? 'pending' : 'approved', decidedAt: event === 'pending' ? null : ago(o.eventMinAgo ?? 60),
    }).returning();
    if (event === 'published') {
      const [si] = await ctx.db.insert(scheduleItems).values({ packageId: pk!.id, network: 'instagram', scheduledAt: ago(o.eventMinAgo ?? 60), mode: 'auto', status: 'published' }).returning();
      await ctx.db.insert(publications).values({ scheduleItemId: si!.id, network: 'instagram', publishedAt: ago(o.eventMinAgo ?? 60) });
      // a aprovação foi antes da publicação, fora da janela, para provar que o que vale é o evento mais recente
      await ctx.db.update(approvalPackages).set({ decidedAt: ago((o.eventMinAgo ?? 60) + 20 * DAY) }).where(eq(approvalPackages.id, pk!.id));
    }
  }
  return p!;
}

const offer = (itemId: string, priceCents: number): Offer => ({
  itemId, shopId: '383864148', title: 't', priceCents, originalPriceCents: null, discountPercent: null, imageUrls: [IMG],
  productUrl: `https://shopee.com.br/product/383864148/${itemId}`, offerLink: AFF, sales: 1, rating: null, commissionRateBp: 100, productCatIds: [],
});
function fakeShopee(impl: (id: string) => Promise<Offer | null> = async (id) => offer(id, 4321)) {
  const getOffer = vi.fn(impl);
  return { adapter: { getOffer } as unknown as ShopeeAdapter, getOffer };
}
const opts = (shopee: ShopeeAdapter, extra: Partial<SyncOptions> = {}): SyncOptions => ({
  db: ctx.db, shopee, linkRules: RULES, categorias, imageHosts: ['cf.shopee.com.br'], windowDays: 7, max: 50, pauseMs: 0, now: () => NOW, sleep: async () => {}, ...extra,
});

describe('janela de produtos', () => {
  test('postados ou aprovados nos últimos 7 dias entram; fora da janela, pendentes, sem evento e arquivados não', async () => {
    const pub = await seedProduct({ event: 'published', eventMinAgo: 2 * DAY });
    const apr = await seedProduct({ event: 'approved', eventMinAgo: 6 * DAY });
    await seedProduct({ event: 'published', eventMinAgo: 8 * DAY });
    await seedProduct({ event: 'pending' });
    await seedProduct({ event: 'none' });
    await seedProduct({ event: 'approved', eventMinAgo: 60, archived: true });
    const got = await collectWindow(ctx.db, NOW, { windowDays: 7, max: 50 });
    expect(got.map((g) => g.id)).toEqual([pub.id, apr.id]);
  });

  test('limite máximo: os mais recentes ficam', async () => {
    const ids: string[] = [];
    for (let i = 0; i < 5; i++) ids.push((await seedProduct({ eventMinAgo: 100 + i * 10 })).id);
    const got = await collectWindow(ctx.db, NOW, { windowDays: 7, max: 3 });
    expect(got.map((g) => g.id)).toEqual(ids.slice(0, 3));
  });

  test('traz listings e a primeira foto da API da Shopee', async () => {
    const p = await seedProduct({ platforms: ['shopee', 'ml'], image: true });
    const [g] = await collectWindow(ctx.db, NOW, { windowDays: 7, max: 50 });
    expect(g!.id).toBe(p.id);
    expect(g!.listings.map((l) => l.platform).sort()).toEqual(['ml', 'shopee']);
    expect(g!.imageUrl).toMatch(/^https:\/\/cf\.shopee\.com\.br\//);
  });
});

describe('recheck de preço', () => {
  test('uma chamada à Shopee por listing da Shopee; ML não chama; grava preço e price_checks', async () => {
    const a = await seedProduct({ platforms: ['shopee', 'ml'] });
    await seedProduct({ platforms: ['shopee'] });
    const { adapter, getOffer } = fakeShopee();
    const r = await runSync(opts(adapter), { push: async () => {} });
    expect(getOffer).toHaveBeenCalledTimes(2);
    expect(r.shopeeCalls).toBe(2);
    const [l] = await ctx.db.select().from(listings).where(eq(listings.productId, a.id)).orderBy(listings.platform);
    expect(l!.platform).toBe('ml');
    const rows = await ctx.db.select().from(priceChecks);
    expect(rows).toHaveLength(2);
    expect(rows[0]!.priceCents).toBe(4321);
  });

  test('falha ou oferta sumida: não derruba, não regrava o preço e o produto segue com a hora antiga', async () => {
    await seedProduct({ title: 'Falha', priceCheckedMinAgo: 120 });
    await seedProduct({ title: 'Sumiu', priceCheckedMinAgo: 120 });
    const { adapter } = fakeShopee(async (id) => { if (id.endsWith('1')) throw new Error('boom'); return null; });
    const sent: string[][] = [];
    const checked: string[] = [];
    const r = await runSync(opts(adapter), { push: async (s) => { sent.push(s.map((x) => x.sql)); checked.push(...s.flatMap((x) => x.params ?? [])); } });
    expect(checked).toContain(ago(120).toISOString());
    expect(r.recheckFailed).toBe(2);
    expect(await ctx.db.select().from(priceChecks)).toHaveLength(0);
    const sql = sent[0]!.join('\n');
    expect(sql).toContain('INSERT INTO products');
    expect(sql).toContain('INSERT INTO offers'); // segue com o preço e a hora antigos: a vitrine esconde após 60 min
    expect(sql).not.toContain('4321');
  });

  test('espera entre chamadas, para não rajada na API (pauseMs)', async () => {
    await seedProduct(); await seedProduct(); await seedProduct();
    const sleep = vi.fn(async () => {});
    await runSync(opts(fakeShopee().adapter, { pauseMs: 1500, sleep }), { push: async () => {} });
    expect(sleep).toHaveBeenCalledTimes(2);
    expect(sleep).toHaveBeenCalledWith(1500);
  });

  test('sem adaptador da Shopee: sincroniza com o preço que já está no Core, sem chamar nada', async () => {
    await seedProduct({ priceCheckedMinAgo: 10 });
    const sent: string[] = [];
    const r = await runSync(opts(undefined as never, { shopee: undefined }), { push: async (s) => { sent.push(...s.map((x) => x.sql)); } });
    expect(r.shopeeCalls).toBe(0);
    expect(sent.join('\n')).toContain('INSERT INTO offers');
  });
});

describe('SQL do D1 (aplicado de verdade em SQLite com a migração da vitrine)', () => {
  const lite = () => { const d = new DatabaseSync(':memory:'); d.exec('PRAGMA foreign_keys = ON'); d.exec(MIGRATION); return d; };
  const apply = (d: DatabaseSync, stmts: { sql: string; params?: string[] }[]) => { for (const s of stmts) d.prepare(s.sql).run(...(s.params ?? [])); };
  const state = async () => buildStatementsFor(await collectWindow(ctx.db, NOW, { windowDays: 7, max: 50 }));
  const buildStatementsFor = (win: Awaited<ReturnType<typeof collectWindow>>) => buildStatements(win.map((w) => ({
    ...w, slug: slugFor(w.title, w.number), category: w.category, offers: w.listings.filter((l) => l.priceCents !== null).map((l) => ({ platform: l.platform as 'shopee' | 'ml', priceCents: l.priceCents!, originalPriceCents: l.originalPriceCents, checkedAt: l.priceCheckedAt!, affiliateUrl: l.affiliateUrl })),
  })), { categorias, linkRules: RULES, imageHosts: ['cf.shopee.com.br'] });

  test('cria categorias, produtos e ofertas; produto que sai da janela some, com as ofertas', async () => {
    const d = lite();
    const a = await seedProduct({ title: 'Borrifador de Azeite 500 ml', image: true, priceCheckedMinAgo: 5 });
    const b = await seedProduct({ title: 'Açaí & Co "premium"', event: 'approved', priceCheckedMinAgo: 5 });
    apply(d, await state());
    expect((d.prepare('SELECT count(*) c FROM products').get() as { c: number }).c).toBe(2);
    expect((d.prepare('SELECT count(*) c FROM offers').get() as { c: number }).c).toBe(2);
    expect((d.prepare('SELECT count(*) c FROM categories').get() as { c: number }).c).toBe(categorias.abas.length);
    const row = d.prepare('SELECT * FROM products WHERE number = ?').get(a.vitrineNumber) as { slug: string; image_url: string; title: string };
    expect(row.slug).toBe(`borrifador-de-azeite-500-ml-${a.vitrineNumber}`);
    expect(row.image_url).toContain('cf.shopee.com.br');
    expect((d.prepare('SELECT title FROM products WHERE number = ?').get(b.vitrineNumber) as { title: string }).title).toBe('Açaí & Co "premium"');
    // b sai da janela (evento de 8 dias atrás)
    await ctx.db.update(approvalPackages).set({ decidedAt: ago(8 * DAY) }).where(eq(approvalPackages.productId, b.id));
    apply(d, await state());
    expect((d.prepare('SELECT count(*) c FROM products').get() as { c: number }).c).toBe(1);
    expect((d.prepare('SELECT count(*) c FROM offers').get() as { c: number }).c).toBe(1);
  });

  test('rodar duas vezes dá o mesmo resultado, e produto sem mudança não é reescrito (poupa o limite de escrita do D1)', async () => {
    const d = lite();
    await seedProduct({ priceCheckedMinAgo: 5 });
    const s = await state();
    apply(d, s);
    const before = (d.prepare('SELECT total_changes() t').get() as { t: number }).t;
    apply(d, s);
    const prodStmts = s.filter((x) => x.sql.startsWith('INSERT INTO products'));
    expect(prodStmts.length).toBe(1);
    const row = () => JSON.stringify(d.prepare('SELECT * FROM products').all());
    const r1 = row(); apply(d, s); expect(row()).toBe(r1);
    expect(s.every((x) => x.sql.includes('WHERE') || !x.sql.startsWith('INSERT INTO products'))).toBe(true);
    expect(before).toBeGreaterThan(0);
  });

  test('texto vai como parâmetro (nunca no SQL) e inteiros como literais; nenhuma instrução passa de 100 parâmetros', async () => {
    await seedProduct({ title: "Robert'); DROP TABLE products;--", priceCheckedMinAgo: 5 });
    const s = await state();
    const all = s.map((x) => x.sql).join('\n');
    expect(all).not.toContain('DROP TABLE');
    expect(s.some((x) => x.params?.includes("Robert'); DROP TABLE products;--"))).toBe(true);
    for (const x of s) expect((x.params ?? []).length).toBeLessThanOrEqual(100);
    for (const x of s) for (const p of x.params ?? []) expect(typeof p).toBe('string');
  });

  test('link de afiliado que não passa nas regras e imagem de host não permitido ficam de fora', async () => {
    const d = lite();
    const p = await seedProduct({ priceCheckedMinAgo: 5, image: true });
    await ctx.db.update(listings).set({ affiliateUrl: 'https://evil.example/x' }).where(eq(listings.productId, p.id));
    await ctx.db.update(media).set({ sourceUrl: 'https://evil.example/i.jpg' }).where(eq(media.productId, p.id));
    apply(d, await state());
    expect((d.prepare('SELECT count(*) c FROM offers').get() as { c: number }).c).toBe(0);
    expect((d.prepare('SELECT image_url FROM products').get() as { image_url: string | null }).image_url).toBeNull();
  });
});

describe('cliente da API HTTP do D1', () => {
  const cfg = { accountId: 'acc123', databaseId: 'db456', apiToken: 'TOKEN-SECRETO-XYZ' };
  const okBody = { success: true, errors: [], messages: [], result: [{ success: true, results: [], meta: {} }] };

  test('POST /accounts/:id/d1/database/:id/query com Bearer e {batch:[{sql,params}]}', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify(okBody), { status: 200 }));
    await createD1Client({ ...cfg, fetch: fetchMock as unknown as typeof fetch }).batch([{ sql: 'SELECT ?', params: ['a'] }, { sql: 'SELECT 1' }]);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.cloudflare.com/client/v4/accounts/acc123/d1/database/db456/query');
    expect(init.method).toBe('POST');
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer TOKEN-SECRETO-XYZ');
    expect(JSON.parse(init.body as string)).toEqual({ batch: [{ sql: 'SELECT ?', params: ['a'] }, { sql: 'SELECT 1' }] });
    expect(init.signal).toBeDefined();
  });

  test('erro da Cloudflare (HTTP 500, success:false, rede) vira D1Error sem o token na mensagem', async () => {
    const cases: (() => Promise<Response>)[] = [
      async () => new Response('{"errors":[{"code":7500,"message":"boom"}]}', { status: 500 }),
      async () => new Response(JSON.stringify({ success: false, errors: [{ code: 7403, message: 'sem permissão' }], result: [] }), { status: 200 }),
      async () => { throw new TypeError('fetch failed TOKEN-SECRETO-XYZ'); },
      async () => new Response('<html>502</html>', { status: 502 }),
    ];
    for (const c of cases) {
      const err = await createD1Client({ ...cfg, fetch: vi.fn(c) as unknown as typeof fetch }).batch([{ sql: 'SELECT 1' }]).catch((e) => e);
      expect(err).toBeInstanceOf(D1Error);
      expect(String(err.message)).not.toContain('TOKEN-SECRETO-XYZ');
    }
  });

  test('resultado com instrução que falhou dentro do batch também é erro', async () => {
    const body = { success: true, errors: [], result: [{ success: true }, { success: false, error: 'x' }] };
    await expect(createD1Client({ ...cfg, fetch: (async () => new Response(JSON.stringify(body))) as unknown as typeof fetch }).batch([{ sql: 'a' }, { sql: 'b' }])).rejects.toBeInstanceOf(D1Error);
  });
});

describe('agendador de hora em hora', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  test('falha da Cloudflare não derruba o Core e a próxima hora tenta de novo', async () => {
    const unhandled = vi.fn();
    process.on('unhandledRejection', unhandled);
    const logs: { type: string }[] = [];
    let n = 0;
    const run = vi.fn(async () => { n++; if (n === 1) throw new D1Error('cloudflare fora do ar'); return { products: 2, shopeeCalls: 2, recheckFailed: 0 }; });
    const h = startVitrineSync({ run, intervalMs: 3_600_000, firstDelayMs: 1000, log: (e) => logs.push(e) });
    await vi.advanceTimersByTimeAsync(1000);
    expect(run).toHaveBeenCalledTimes(1);
    expect(logs.map((l) => l.type)).toEqual(['vitrine.sync.failed']);
    await vi.advanceTimersByTimeAsync(3_600_000);
    expect(run).toHaveBeenCalledTimes(2);
    expect(logs.map((l) => l.type)).toEqual(['vitrine.sync.failed', 'vitrine.sync.ok']);
    await vi.advanceTimersByTimeAsync(3_600_000);
    expect(run).toHaveBeenCalledTimes(3);
    h.stop();
    await vi.advanceTimersByTimeAsync(3 * 3_600_000);
    expect(run).toHaveBeenCalledTimes(3);
    expect(unhandled).not.toHaveBeenCalled();
    process.off('unhandledRejection', unhandled);
  });

  test('erro síncrono também é contido, e rodada lenta não empilha outra por cima', async () => {
    const logs: { type: string }[] = [];
    let release!: () => void;
    const run = vi.fn(() => { if (run.mock.calls.length === 1) throw new Error('síncrono'); return new Promise<{ products: number; shopeeCalls: number; recheckFailed: number }>((r) => { release = () => r({ products: 0, shopeeCalls: 0, recheckFailed: 0 }); }); });
    const h = startVitrineSync({ run, intervalMs: 1000, firstDelayMs: 10, log: (e) => logs.push(e) });
    await vi.advanceTimersByTimeAsync(10);
    expect(logs[0]!.type).toBe('vitrine.sync.failed');
    await vi.advanceTimersByTimeAsync(1000); // 2ª rodada fica pendurada
    await vi.advanceTimersByTimeAsync(5000); // as próximas são puladas
    expect(run).toHaveBeenCalledTimes(2);
    expect(logs.some((l) => l.type === 'vitrine.sync.skipped')).toBe(true);
    release();
    await vi.advanceTimersByTimeAsync(0);
    h.stop();
  });
});

describe('configuração', () => {
  const base = { DATABASE_URL: 'postgres://x' };
  test('padrões: 50 produtos, 7 dias, 60 min; credenciais vazias = desligada', async () => {
    const { loadConfig } = await import('../src/config.js');
    const c = loadConfig(base);
    expect([c.VITRINE_SYNC_MAX, c.VITRINE_SYNC_WINDOW_DAYS, c.VITRINE_SYNC_INTERVAL_MIN]).toEqual([50, 7, 60]);
    expect(c.VITRINE_D1_API_TOKEN).toBeUndefined();
    expect(loadConfig({ ...base, VITRINE_D1_API_TOKEN: '' }).VITRINE_D1_API_TOKEN).toBeUndefined();
  });
  test('limites inválidos são recusados sem ecoar valores', async () => {
    const { loadConfig } = await import('../src/config.js');
    expect(() => loadConfig({ ...base, VITRINE_SYNC_MAX: '0' })).toThrow(/VITRINE_SYNC_MAX/);
    expect(() => loadConfig({ ...base, VITRINE_SYNC_INTERVAL_MIN: '1' })).toThrow(/VITRINE_SYNC_INTERVAL_MIN/);
  });
});
