// Validação manual com chamada real (plano P06, Step 5). Gasto zero: a API de afiliados é gratuita.
// Uso (depois do build):
//   node dist/integrations/shopee/smoke.js categoria <productCatId>   → 1 leitura (productOfferV2, 50 itens)
//   node dist/integrations/shopee/smoke.js gerar <itemId>             → 1 leitura + 1 generateShortLink
//   DATABASE_URL=<banco local> node dist/integrations/shopee/smoke.js core <itemId>
//     → fluxo inteiro pela API do Core (POST /v1/products, POST /v1/shopee/listings): 1 leitura + 1 geração
// Lê SHOPEE_APP_ID/SHOPEE_SECRET de ENV_FILE (padrão: .env na raiz do repo) e nunca os imprime.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createDb } from '../../db/client.js';
import { runMigrations } from '../../db/migrate.js';
import { loadLinkRules } from '../../rules.js';
import { buildServer } from '../../server.js';
import { createEsteiraKey } from '../../services/keys.js';
import { createShopeeAdapter, type ShopeeLogEvent } from './index.js';

const envFile = process.env.ENV_FILE ?? fileURLToPath(new URL('../../../../../.env', import.meta.url));
const env: Record<string, string> = {};
for (const line of readFileSync(envFile, 'utf8').split('\n')) {
  const m = /^(SHOPEE_APP_ID|SHOPEE_SECRET)=(.*)$/.exec(line.trim());
  if (m) env[m[1]!] = m[2]!.trim().replace(/^["']|["']$/g, '');
}
if (!env.SHOPEE_APP_ID || !env.SHOPEE_SECRET) {
  console.error('faltam SHOPEE_APP_ID/SHOPEE_SECRET no ENV_FILE');
  process.exit(3);
}

const calls: ShopeeLogEvent[] = [];
const shopee = createShopeeAdapter({
  appId: env.SHOPEE_APP_ID,
  secret: env.SHOPEE_SECRET,
  linkRules: loadLinkRules(),
  log: (e) => calls.push(e),
});

const [mode, arg] = process.argv.slice(2);
const out = (o: unknown) => console.log(JSON.stringify(o, null, 2));
const summary = () =>
  calls.map((c) =>
    c.type === 'shopee.call' ? `${c.op}#${c.attempt}:${c.ok ? 'ok' : 'erro'}:${c.ms}ms` : `retry ${c.kind} ${c.code ?? ''} espera ${c.waitMs}ms`,
  );

try {
  if (mode === 'categoria' && arg) {
    const id = Number(arg);
    const offers = await shopee.searchOffers({ productCatId: id, sortBy: 'sales', limit: 50, pages: 1 });
    const firstIds = new Map<number, number>();
    for (const o of offers) firstIds.set(o.productCatIds[0] ?? -1, (firstIds.get(o.productCatIds[0] ?? -1) ?? 0) + 1);
    out({
      productCatId: id,
      ofertas: offers.length,
      comOIdEmProductCatIds: offers.filter((o) => o.productCatIds.includes(id)).length,
      primeiroIdDeProductCatIds: Object.fromEntries(firstIds),
      exemplos: offers.slice(0, 5).map((o) => ({ itemId: o.itemId, title: o.title.slice(0, 60), productCatIds: o.productCatIds, sales: o.sales })),
      chamadas: summary(),
    });
  } else if (mode === 'gerar' && arg) {
    const offer = await shopee.getOffer(arg);
    if (!offer) throw new Error('oferta não encontrada');
    const link = await shopee.generateShortLink(offer.productUrl);
    out({ itemId: offer.itemId, productUrl: offer.productUrl, priceCents: offer.priceCents, imageUrls: offer.imageUrls, shortLink: link, validado: true, chamadas: summary() });
  } else if (mode === 'core' && arg) {
    const url = process.env.DATABASE_URL ?? '';
    if (!['127.0.0.1', 'localhost'].includes(new URL(url || 'x:').hostname)) throw new Error('DATABASE_URL precisa ser um banco local');
    const { db, sql } = createDb(url);
    try {
      await runMigrations(db);
      const app = buildServer({ db, linkRules: loadLinkRules(), shopee, logger: { level: 'warn' } });
      await app.ready();
      const key = (await createEsteiraKey(db, 'shopee', 'smoke P06')).key;
      const call = async (method: 'GET' | 'POST', u: string, payload?: object) => {
        const r = await app.inject({ method, url: u, headers: { authorization: `Bearer ${key}` }, ...(payload ? { payload } : {}) });
        return { status: r.statusCode, body: r.json() };
      };
      const p = await call('POST', '/v1/products', { title: `smoke P06 ${arg} ${Date.now()}`, category: 'saude', researchReason: 'smoke P06' });
      const l = await call('POST', '/v1/shopee/listings', { productId: p.body.id, itemId: arg });
      const v = await call('GET', `/v1/products/${p.body.id}`);
      out({ produto: p, listing: l, produtoComListing: { status: v.status, listings: v.body.listings }, chamadas: summary() });
      await app.close();
    } finally {
      await sql.end();
    }
  } else {
    console.error('uso: smoke.js categoria <productCatId> | gerar <itemId> | core <itemId>');
    process.exit(2);
  }
} catch (err) {
  // Mensagens do cliente já vêm mascaradas.
  console.error(JSON.stringify({ erro: err instanceof Error ? err.message : String(err), chamadas: summary() }));
  process.exit(1);
}
