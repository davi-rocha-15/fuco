// Parser das respostas reais da Shopee Affiliate Open API (BR). Spike P05b: referência para a P06.

const DEC = /^(\d+)(?:\.(\d{1,2}))?$/;

/** "9.5" → 950. Preços vêm como string decimal com ponto. Mais de 2 casas ou vírgula → null. */
export function decimalToCents(s) {
  const m = DEC.exec(String(s ?? '').trim());
  if (!m) return null;
  const c = Number(m[1]) * 100 + Number((m[2] ?? '0').padEnd(2, '0'));
  return Number.isSafeInteger(c) ? c : null;
}

/** Taxa decimal ("0.11" = 11%) → pontos-base (1100). */
export function rateToBp(s) {
  const m = /^(\d+)(?:\.(\d+))?$/.exec(String(s ?? '').trim());
  if (!m) return null;
  return Math.round(Number(`${m[1]}.${m[2] ?? '0'}`) * 10000);
}

const str = (v) => (v === null || v === undefined ? null : String(v));

export function parseProductOffers(body) {
  const nodes = body?.data?.productOfferV2?.nodes;
  if (!Array.isArray(nodes)) throw new Error('productOfferV2 sem nodes');
  return nodes.map((n) => ({
    itemId: str(n.itemId),
    shopId: str(n.shopId),
    title: n.productName,
    priceCents: decimalToCents(n.price),
    priceMinCents: decimalToCents(n.priceMin),
    priceMaxCents: decimalToCents(n.priceMax),
    originalPriceCents: null, // productOfferV2 não tem preço cheio; só priceDiscountRate
    discountPercent: n.priceDiscountRate ?? null,
    commissionRateBp: rateToBp(n.commissionRate),
    commission: n.commission ?? null, // string decimal em R$, pode ter 3 casas
    sales: n.sales ?? null,
    rating: n.ratingStar ?? null,
    imageUrls: n.imageUrl ? [n.imageUrl] : [],
    productUrl: n.productLink,
    offerLink: n.offerLink,
  }));
}

/** getItemFeedData: cada linha tem `columns` = JSON em string, chaves snake_case, tudo string. */
export function parseFeedRows(body) {
  const rows = body?.data?.getItemFeedData?.rows;
  if (!Array.isArray(rows)) throw new Error('getItemFeedData sem rows');
  return rows.map((r) => {
    const c = JSON.parse(r.columns);
    const priceCents = decimalToCents(c.sale_price);
    const full = decimalToCents(c.price);
    return {
      itemId: c.itemid,
      title: c.title,
      description: c.description ?? '',
      priceCents,
      originalPriceCents: full !== null && priceCents !== null && full > priceCents ? full : null,
      discountPercent: Number(c.discount_percentage ?? 0),
      imageUrls: [c.image_link, c.image_link_3].filter(Boolean),
      productUrl: c.product_link,
      updateType: r.updateType ?? null,
    };
  });
}

export function parseShortLink(body) {
  const l = body?.data?.generateShortLink?.shortLink;
  if (!l) throw new Error('generateShortLink sem shortLink');
  return l;
}

export function parseConversions(body) {
  const c = body?.data?.conversionReport;
  if (!c) throw new Error('conversionReport ausente');
  return { items: c.nodes, hasNextPage: c.pageInfo.hasNextPage, scrollId: c.pageInfo.scrollId };
}

// Só códigos observados na P05b. Rate limit não foi observado: não classificado.
const KINDS = { 10000: 'system', 10010: 'query', 10020: 'auth', 10031: 'access_denied', 10035: 'no_access', 11001: 'params' };

/** Erro GraphQL (a API responde HTTP 200 mesmo com erro). null se não houver erro. */
export function graphqlError(body) {
  const e = body?.errors?.[0];
  if (!e) return null;
  const code = Number(e.extensions?.code);
  return { code, message: e.extensions?.message ?? e.message, kind: KINDS[code] ?? 'unknown' };
}
