import { describe, expect, test } from 'vitest';
import { createShopeeClient } from '../../src/integrations/shopee/client.js';
import { decimalToCents, getOffer, parseRating, rateToBp, searchOffers } from '../../src/integrations/shopee/offers.js';
import { fakeFetch, fakeSleep, fixture, TEST_APP_ID, TEST_SECRET } from './support.js';

const PO = fixture('productOfferV2');
const PO_ITEM = fixture('productOfferV2-itemId');

function setup(replies: Parameters<typeof fakeFetch>[0]) {
  const f = fakeFetch(replies);
  const c = createShopeeClient({ appId: TEST_APP_ID, secret: TEST_SECRET, fetch: f.fetch, sleep: fakeSleep().sleep, minIntervalMs: 0 });
  return { c, f };
}

/** Página com os nós dados e hasNextPage. */
const page = (nodes: unknown[], hasNextPage: boolean, n = 1) => ({
  data: { productOfferV2: { nodes, pageInfo: { page: n, limit: 50, hasNextPage, scrollId: null } } },
});

describe('conversões de valor', () => {
  test.each([
    ['9.5', 950],
    ['119.95', 11995],
    ['35', 3500],
    ['0.99', 99],
    ['1.045', null], // 3 casas: preço nunca vem assim; não arredonda em silêncio
    ['9,50', null],
    ['', null],
    [null, null],
    ['-1', null],
  ])('decimalToCents(%s) = %s', (s, c) => expect(decimalToCents(s as string)).toBe(c));

  test.each([
    ['0.11', 1100],
    ['0.23', 2300],
    ['0.035', 350],
    ['x', null],
  ])('rateToBp(%s) = %s', (s, bp) => expect(rateToBp(s)).toBe(bp));

  test.each([
    ['4.5', 4.5],
    ['4.9', 4.9],
    ['5', 5],
    ['0', 0],
    ['4.75', 4.75],
    ['5.1', null],
    ['4,5', null],
    ['', null],
    [null, null],
    [4.5, null], // a API manda string; número não é o formato visto
  ])('parseRating(%s) = %s', (s, r) => expect(parseRating(s as string)).toBe(r));
});

describe('searchOffers', () => {
  test('converte a fixture real em Offer[] com centavos certos e sem preço cheio', async () => {
    const { c } = setup([{ body: PO }]);
    const offers = await searchOffers(c, { sortBy: 'sales', limit: 5 });
    const byId = Object.fromEntries(offers.map((o) => [o.itemId, o]));
    expect(byId['26444674638']).toEqual({
      itemId: '26444674638',
      shopId: '383864148',
      title: 'Brinquedo Criativo Do Alívio Estresse Da Série Pão De 5.5cm , Coque Mole Simulação Com Expressão Facial , De Descompress',
      priceCents: 950,
      originalPriceCents: null,
      discountPercent: 84,
      imageUrls: ['https://cf.shopee.com.br/file/sg-11134201-820lz-mnfixsgco7ie26'],
      productUrl: 'https://shopee.com.br/product/383864148/26444674638',
      offerLink: 'https://s.shopee.com.br/FICTsh01xx',
      sales: 405,
      rating: 4.5,
      commissionRateBp: 1100,
      productCatIds: [100632, 100684, 101014],
    });
    expect(byId['23493698532']!.priceCents).toBe(11995);
    expect(byId['58215800426']!.priceCents).toBe(3500);
    expect(offers.every((o) => o.originalPriceCents === null)).toBe(true);
  });

  test('ordena localmente por vendas', async () => {
    const { c } = setup([{ body: PO }]);
    const ids = (await searchOffers(c, { sortBy: 'sales', limit: 5 })).map((o) => o.itemId);
    expect(ids).toEqual(['58217601055', '26444674638', '58215800426', '46560301686', '23493698532']);
  });

  test('ordena localmente por commissionRate (empate desempata por vendas)', async () => {
    const { c } = setup([{ body: PO }]);
    const ids = (await searchOffers(c, { sortBy: 'commission', limit: 5 })).map((o) => o.itemId);
    expect(ids).toEqual(['58215800426', '46560301686', '58217601055', '23493698532', '26444674638']);
  });

  test('limit corta depois de ordenar, buscando a página cheia de 50', async () => {
    const { c, f } = setup([{ body: PO }]);
    const offers = await searchOffers(c, { sortBy: 'sales', limit: 2 });
    expect(offers.map((o) => o.itemId)).toEqual(['58217601055', '26444674638']);
    expect(f.sent[0]!.json.variables).toEqual({ page: 1, limit: 50 });
  });

  test('sem keyword, sem sortType e sem variável vazia; productCatId só quando dado', async () => {
    const { c, f } = setup([{ body: PO }, { body: PO }]);
    await searchOffers(c, { sortBy: 'sales', limit: 5 });
    await searchOffers(c, { productCatId: 100636, sortBy: 'commission', limit: 5 });
    const [a, b] = f.sent.map((s) => s.json);
    expect(a!.variables).toEqual({ page: 1, limit: 50 });
    expect(a!.query).not.toMatch(/\$(productCatId|itemId|shopId)\b|keyword|sortType|listType/);
    expect(b!.variables).toEqual({ page: 1, limit: 50, productCatId: 100636 });
    expect(b!.query).toContain('productCatId: $productCatId');
    expect(b!.query).not.toMatch(/keyword|sortType|listType/);
  });

  test('limit acima de 50 busca mais páginas, para quando não há próxima e remove repetidos', async () => {
    const nodes = PO.data.productOfferV2.nodes;
    const { c, f } = setup([{ body: page(nodes.slice(0, 3), true, 1) }, { body: page(nodes.slice(2), false, 2) }]);
    const offers = await searchOffers(c, { sortBy: 'sales', limit: 120 });
    expect(f.sent.map((s) => s.json.variables)).toEqual([
      { page: 1, limit: 50 },
      { page: 2, limit: 50 },
    ]);
    expect(offers).toHaveLength(5);
  });

  test('descarta nó com preço ou link inválido em vez de inventar valor', async () => {
    const [good, ...rest] = PO.data.productOfferV2.nodes;
    const bad = [
      { ...rest[0], price: '1.045' },
      { ...rest[1], productLink: 'https://evil.example/product/1/2' },
      { ...rest[2], offerLink: '' },
    ];
    const { c } = setup([{ body: page([good, ...bad], false) }]);
    const offers = await searchOffers(c, { sortBy: 'sales', limit: 10 });
    expect(offers.map((o) => o.itemId)).toEqual([String(good.itemId)]);
  });

  test.each([
    [{ sortBy: 'sales', limit: 0 }],
    [{ sortBy: 'sales', limit: 251 }],
    [{ sortBy: 'price', limit: 5 }],
    [{ sortBy: 'sales', limit: 5, productCatId: -1 }],
    [{ sortBy: 'sales', limit: 5, keyword: 'fone' }],
  ])('recusa opções inválidas %j sem chamar a API', async (opts) => {
    const { c, f } = setup([]);
    await expect(searchOffers(c, opts as never)).rejects.toThrow(RangeError);
    expect(f.sent).toHaveLength(0);
  });
});

describe('getOffer (detalhe pela API: productOfferV2 por itemId)', () => {
  test('devolve a oferta com 1 imagem e sem preço cheio', async () => {
    const { c, f } = setup([{ body: PO_ITEM }]);
    const o = await getOffer(c, '26444674638');
    expect(o).toMatchObject({ itemId: '26444674638', priceCents: 950, originalPriceCents: null, imageUrls: [expect.any(String)] });
    // Int64 vai como string: número JSON dá 10010 "wrong type" (visto na chamada real da P06)
    expect(f.sent[0]!.json.variables).toEqual({ itemId: '26444674638' });
    expect(f.sent[0]!.json.query).not.toMatch(/\$page|\$limit|keyword|sortType|listType/);
  });

  test('null quando a API não acha o item', async () => {
    const { c } = setup([{ body: page([], false) }]);
    expect(await getOffer(c, '1')).toBeNull();
  });

  test.each(['', 'abc', '12a', '99999999999999999999'])('itemId inválido %s → RangeError sem chamar a API', async (id) => {
    const { c, f } = setup([]);
    await expect(getOffer(c, id)).rejects.toThrow(RangeError);
    expect(f.sent).toHaveLength(0);
  });
});
