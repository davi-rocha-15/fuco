import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { normalizeTitle, parseBrlToCents } from '@fuco/shared';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { listings, media, priceChecks, products } from '../src/db/schema.js';
import { extractListing, pickOriginalPrice, type ExtractDeps, type ExtractSource } from '../src/extract/shopee.js';
import type { MediaRules } from '../src/extract/media.js';
import { SHOPEE_ENDPOINT } from '../src/integrations/shopee/client.js';
import { loadCategorias } from '../src/integrations/shopee/categorias.js';
import { createShopeeAdapter, type Offer } from '../src/integrations/shopee/index.js';
import { FIX, newProduct, RULES, setupTestApp, type TestCtx } from './support/app.js';
import { fakeSleep, fixture, TEST_APP_ID, TEST_SECRET } from './shopee/support.js';

const ITEM = '26444674638';
const PRODUCT_URL = `https://shopee.com.br/product/383864148/${ITEM}`;
const IMG = 'https://cf.shopee.com.br/file/sg-11134201-820lz-mnfixsgco7ie26';
const AFF = 'https://s.shopee.com.br/FICTsh01xx';
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from('jpeg do anúncio')]);
const JPEG2 = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from('outra foto')]);

const MEDIA_RULES: MediaRules = {
  allowedHosts: ['cf.shopee.com.br'],
  allowedTypes: ['image/jpeg', 'image/png', 'image/webp'],
  maxBytes: 10 * 1024 * 1024,
  timeoutMs: 2000,
  maxRedirects: 3,
  licenses: { shopee_api: 'imagem do anúncio, uso afiliado' },
};

/**
 * Rede falsa única para o adaptador da Shopee e para o download de mídia. Responde a API GraphQL
 * com a fila `api` e as imagens do CDN pelo mapa `images`. Toda URL vai para `calls`.
 */
function network() {
  const calls: { method: string; url: string }[] = [];
  const api: unknown[] = [];
  const images = new Map<string, Buffer | number>();
  const fn = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = String(input);
    calls.push({ method: init?.method ?? 'GET', url });
    if (url === SHOPEE_ENDPOINT) {
      const body = api.shift();
      if (body === undefined) throw new Error('network: sem resposta da API na fila');
      return new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });
    }
    const img = images.get(url);
    if (img === undefined) return new Response('não deveria ter sido chamada', { status: 599 });
    if (typeof img === 'number') return new Response(null, { status: img });
    return new Response(new Uint8Array(img), { headers: { 'content-type': 'image/jpeg' } });
  };
  return { fetch: fn as typeof fetch, calls, api, images };
}

let ctx: TestCtx;
let net = network();
let root: string;
const logs: unknown[] = [];

const shopee = createShopeeAdapter({
  appId: TEST_APP_ID,
  secret: TEST_SECRET,
  linkRules: RULES,
  fetch: ((...a: Parameters<typeof fetch>) => net.fetch(...a)) as typeof fetch,
  sleep: fakeSleep().sleep,
  minIntervalMs: 0,
  maxRetries: 0,
});
const categorias = loadCategorias();

function deps(source: ExtractSource = shopee): ExtractDeps {
  return {
    db: ctx.db,
    source,
    categorias,
    media: { root, rules: MEDIA_RULES, fetch: ((...a: Parameters<typeof fetch>) => net.fetch(...a)) as typeof fetch },
    log: (e) => logs.push(e),
  };
}

beforeAll(async () => {
  ctx = await setupTestApp({
    shopee,
    media: {
      root: await mkdtemp(join(tmpdir(), 'fuco-extract-rota-')),
      rules: MEDIA_RULES,
      fetch: ((...a: Parameters<typeof fetch>) => net.fetch(...a)) as typeof fetch,
    },
  });
});
beforeEach(async () => {
  await ctx.reset();
  net = network();
  logs.length = 0;
  root = await mkdtemp(join(tmpdir(), 'fuco-extract-'));
});
afterAll(async () => {
  await ctx.close();
});

async function newShopeeListing(sourceUrl: string | null = PRODUCT_URL): Promise<{ productId: string; listingId: string }> {
  const productId = await newProduct(ctx);
  const r = await ctx.post('/v1/listings', { productId, platform: 'shopee', sourceUrl, affiliateUrl: AFF, linkSource: 'generated' });
  if (r.status !== 201) throw new Error(`listing: ${r.status} ${JSON.stringify(r.body)}`);
  return { productId, listingId: r.body.id };
}

/** Fonte falsa: devolve a oferta dada (permite testar preço cheio e várias imagens). */
const fakeSource = (
  o: Partial<Omit<Offer, 'originalPriceCents'>> & { originalPriceCents?: number | null },
): ExtractSource & { calls: string[] } => {
  const calls: string[] = [];
  return {
    calls,
    async getOffer(itemId) {
      calls.push(itemId);
      return {
        itemId,
        shopId: '383864148',
        title: 'Pão Antiestresse',
        priceCents: 950,
        originalPriceCents: null,
        discountPercent: null,
        imageUrls: [IMG],
        productUrl: PRODUCT_URL,
        offerLink: AFF,
        sales: 10,
        rating: 4.5,
        commissionRateBp: 1100,
        productCatIds: [],
        ...o,
      };
    },
  };
};

describe('extractListing com a API real (fixture) da Shopee', () => {
  test('extrai título normalizado, preço, vendas, avaliação, categoria e 1 imagem; o resto fica null', async () => {
    const { productId, listingId } = await newShopeeListing();
    net.api.push(fixture('productOfferV2-itemId'));
    net.images.set(IMG, JPEG);

    const r = await extractListing(deps(), listingId);

    const title =
      'Brinquedo Criativo Do Alívio Estresse Da Série Pão De 5.5cm , Coque Mole Simulação Com Expressão Facial , De Descompress';
    expect(r).toMatchObject({
      listingId,
      productId,
      itemId: ITEM,
      title,
      normalizedTitle: normalizeTitle(title),
      description: null,
      priceCents: 950,
      originalPriceCents: null,
      discountPercent: 84,
      rating: 4.5,
      sales: 405,
      fucoCategory: 'bebes-e-brinquedos',
      mediaErrors: [],
      imagesFromApi: 1,
    });
    expect(r.mediaIds).toHaveLength(1);

    const [l] = await ctx.db.select().from(listings).where(eq(listings.id, listingId));
    expect(l).toMatchObject({
      title,
      normalizedTitle: normalizeTitle(title),
      description: null,
      rating: 4.5,
      salesCount: 405,
      fucoCategory: 'bebes-e-brinquedos',
      priceCents: 950,
      originalPriceCents: null,
    });
    expect(l!.extractedAt).toBeInstanceOf(Date);
    expect(l!.priceCheckedAt).toBeInstanceOf(Date);
    expect(await ctx.db.select().from(priceChecks).where(eq(priceChecks.listingId, listingId))).toHaveLength(1);

    const [m] = await ctx.db.select().from(media).where(eq(media.productId, productId));
    expect(m).toMatchObject({ kind: 'photo', sourceUrl: IMG, origin: 'shopee_api', license: 'imagem do anúncio, uso afiliado' });
    expect(m!.path).toBe(`produtos/${productId}/img/${m!.sha256}.jpg`);
    expect(Buffer.compare(await readFile(join(root, m!.path)), JPEG)).toBe(0);

    const [p] = await ctx.db.select().from(products).where(eq(products.id, productId));
    expect(p!.status).toBe('extracted');
    await rm(root, { recursive: true, force: true });
  });

  test('oferta com 1 só imagem na API: extração ok, sem nenhuma requisição à página do produto', async () => {
    const { listingId } = await newShopeeListing();
    net.api.push(fixture('productOfferV2-itemId'));
    net.images.set(IMG, JPEG);

    const r = await extractListing(deps(), listingId);
    expect(r.mediaIds).toHaveLength(1);

    // Só duas URLs na rede: a API GraphQL e a imagem do CDN. Nada em shopee.com.br.
    expect(net.calls).toEqual([
      { method: 'POST', url: SHOPEE_ENDPOINT },
      { method: 'GET', url: IMG },
    ]);
    expect(net.calls.some((c) => new URL(c.url).hostname === 'shopee.com.br')).toBe(false);
    expect(net.calls.some((c) => c.url.includes('/product/'))).toBe(false);
  });

  test('pede ratingStar e sales na query do detalhe (dados da API, não da página)', async () => {
    const { listingId } = await newShopeeListing();
    let query = '';
    const spy = network();
    spy.api.push(fixture('productOfferV2-itemId'));
    spy.images.set(IMG, JPEG);
    net = {
      ...spy,
      fetch: (async (input: string | URL | Request, init?: RequestInit) => {
        if (String(input) === SHOPEE_ENDPOINT) query = JSON.parse(String(init?.body)).query;
        return spy.fetch(input, init);
      }) as typeof fetch,
    };
    await extractListing(deps(), listingId);
    expect(query).toContain('ratingStar');
    expect(query).toContain('sales');
    expect(query).toContain('imageUrl');
  });

  test('extrair de novo não baixa a mesma imagem outra vez', async () => {
    const { productId, listingId } = await newShopeeListing();
    net.api.push(fixture('productOfferV2-itemId'), fixture('productOfferV2-itemId'));
    net.images.set(IMG, JPEG);
    const a = await extractListing(deps(), listingId);
    const b = await extractListing(deps(), listingId);
    expect(b.mediaIds).toEqual(a.mediaIds);
    expect(net.calls.filter((c) => c.url === IMG)).toHaveLength(1);
    expect(await ctx.db.select().from(media).where(eq(media.productId, productId))).toHaveLength(1);
  });

  test('oferta sumiu da API → 404 offer_not_found, sem baixar nada', async () => {
    const { listingId } = await newShopeeListing();
    net.api.push({ data: { productOfferV2: { nodes: [], pageInfo: { page: 1, limit: 20, hasNextPage: false } } } });
    await expect(extractListing(deps(), listingId)).rejects.toMatchObject({ status: 404, reason: 'offer_not_found' });
    expect(net.calls.filter((c) => c.url !== SHOPEE_ENDPOINT)).toHaveLength(0);
  });
});

describe('preço cheio (originalPriceCents)', () => {
  test.each([
    [950, 1999, 1999],
    [950, 950, null],
    [950, 900, null],
    [950, null, null],
  ])('preço %s, cheio %s → %s', (p, o, want) => expect(pickOriginalPrice(p, o)).toBe(want));

  test('promoção → originalPriceCents preenchido', async () => {
    const { listingId } = await newShopeeListing();
    net.images.set(IMG, JPEG);
    const r = await extractListing(deps(fakeSource({ priceCents: 950, originalPriceCents: 1999 })), listingId);
    expect(r.originalPriceCents).toBe(1999);
    const [l] = await ctx.db.select().from(listings).where(eq(listings.id, listingId));
    expect(l!.originalPriceCents).toBe(1999);
  });

  test('sem promoção (cheio igual ao preço) → null', async () => {
    const { listingId } = await newShopeeListing();
    net.images.set(IMG, JPEG);
    const r = await extractListing(deps(fakeSource({ priceCents: 950, originalPriceCents: 950 })), listingId);
    expect(r.originalPriceCents).toBeNull();
  });

  test('a API da Shopee não tem preço cheio: sempre null, nunca derivado do desconto', async () => {
    const { listingId } = await newShopeeListing();
    net.api.push(fixture('productOfferV2-itemId'));
    net.images.set(IMG, JPEG);
    const r = await extractListing(deps(), listingId);
    expect(r.discountPercent).toBe(84);
    expect(r.originalPriceCents).toBeNull();
  });

  test('o preço da API ("9.5", ponto decimal) não serve no parseBrlToCents: o adaptador converte', () => {
    // Divergência registrada na nota da P07: parseBrlToCents é para texto em formato brasileiro.
    expect(parseBrlToCents('9.5')).toEqual({ ok: false, error: 'invalid' });
    expect(parseBrlToCents('R$ 9,50')).toEqual({ ok: true, cents: 950 });
  });
});

describe('imagens', () => {
  test('usa no máximo 3 imagens da API; falha em 1 não derruba as outras e é registrada', async () => {
    const { productId, listingId } = await newShopeeListing();
    const ok1 = 'https://cf.shopee.com.br/file/a';
    const bad = 'https://cf.shopee.com.br/file/quebrada';
    const ok2 = 'https://cf.shopee.com.br/file/b';
    const extra = 'https://cf.shopee.com.br/file/quarta';
    net.images.set(ok1, JPEG);
    net.images.set(bad, 500);
    net.images.set(ok2, JPEG2);
    net.images.set(extra, JPEG);
    const r = await extractListing(deps(fakeSource({ imageUrls: [ok1, bad, ok2, extra] })), listingId);
    expect(r.mediaIds).toHaveLength(2);
    expect(r.mediaErrors).toEqual([{ url: bad, reason: 'http_error' }]);
    expect(net.calls.some((c) => c.url === extra)).toBe(false);
    expect(logs).toContainEqual(expect.objectContaining({ type: 'extract.media_failed', listingId, url: bad, reason: 'http_error' }));
    expect(await ctx.db.select().from(media).where(eq(media.productId, productId))).toHaveLength(2);
  });

  test('imagem fora da allowlist é recusada e registrada, sem requisição', async () => {
    const { listingId } = await newShopeeListing();
    const r = await extractListing(deps(fakeSource({ imageUrls: ['https://evil.example/x.jpg'] })), listingId);
    expect(r.mediaIds).toEqual([]);
    expect(r.mediaErrors).toEqual([{ url: 'https://evil.example/x.jpg', reason: 'host_not_allowed' }]);
    expect(net.calls).toHaveLength(0);
  });

  test('sem nenhuma imagem salva o produto não vira "extracted"', async () => {
    const { productId, listingId } = await newShopeeListing();
    net.images.set(IMG, 404);
    const r = await extractListing(deps(fakeSource({})), listingId);
    expect(r.mediaIds).toEqual([]);
    const [p] = await ctx.db.select().from(products).where(eq(products.id, productId));
    expect(p!.status).toBe('researched');
  });
});

describe('dados que faltam ficam null', () => {
  test('sem avaliação, sem categoria mapeada e sem desconto → null (nunca inventa)', async () => {
    const { listingId } = await newShopeeListing();
    net.images.set(IMG, JPEG);
    const r = await extractListing(
      deps(fakeSource({ rating: null, productCatIds: [999999], discountPercent: null })),
      listingId,
    );
    expect(r).toMatchObject({ rating: null, fucoCategory: null, discountPercent: null, description: null });
  });

  test('categoria: o id mais específico mapeado vence (cozinha, nível 2, antes de casa)', async () => {
    const { listingId } = await newShopeeListing();
    net.images.set(IMG, JPEG);
    const r = await extractListing(deps(fakeSource({ productCatIds: [100636, 100717, 123] })), listingId);
    expect(r.fucoCategory).toBe('cozinha');
  });
});

describe('listing sem dados para a API', () => {
  test('listing sem sourceUrl (link colado à mão) → 422, sem chamar a API', async () => {
    const { listingId } = await newShopeeListing(null);
    const src = fakeSource({});
    await expect(extractListing(deps(src), listingId)).rejects.toMatchObject({ status: 422, reason: 'listing_without_item' });
    expect(src.calls).toHaveLength(0);
  });

  test('listing inexistente → 404', async () => {
    await expect(extractListing(deps(), '00000000-0000-4000-8000-000000000000')).rejects.toMatchObject({
      status: 404,
      reason: 'listing_not_found',
    });
  });
});

describe('POST /v1/extract/:listingId', () => {
  test('chave da esteira Shopee extrai; resposta sem offerLink', async () => {
    const { listingId } = await newShopeeListing();
    net.api.push(fixture('productOfferV2-itemId'));
    net.images.set(IMG, JPEG);
    const r = await ctx.post(`/v1/extract/${listingId}`, {}, ctx.KEY.shopee);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ listingId, priceCents: 950, originalPriceCents: null, sales: 405, rating: 4.5 });
    expect(JSON.stringify(r.body)).not.toContain('s.shopee.com.br');
  });

  test('chave da esteira ML → 403, sem chamar a API', async () => {
    const { listingId } = await newShopeeListing();
    const r = await ctx.post(`/v1/extract/${listingId}`, {}, ctx.KEY.ml);
    expect(r.status).toBe(403);
    expect(net.calls).toHaveLength(0);
  });

  test('listing do ML → 422 extract_unsupported_platform', async () => {
    const productId = await newProduct(ctx);
    const l = await ctx.post('/v1/listings', {
      productId,
      platform: 'ml',
      sourceUrl: null,
      affiliateUrl: FIX.ml[0],
      linkSource: 'manual',
    });
    expect(l.status).toBe(201);
    const r = await ctx.post(`/v1/extract/${l.body.id}`, {}, ctx.KEY.admin);
    expect(r).toMatchObject({ status: 422, body: { reason: 'extract_unsupported_platform' } });
  });

  test('id inválido → 400', async () => {
    expect((await ctx.post('/v1/extract/nao-e-uuid', {}, ctx.KEY.admin)).status).toBe(400);
  });
});
