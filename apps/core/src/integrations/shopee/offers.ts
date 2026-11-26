import type { ShopeeClient } from './client.js';

/** Oferta de produto do productOfferV2 (docs/integrations/shopee-affiliate.md). */
export interface Offer {
  itemId: string;
  shopId: string;
  title: string;
  priceCents: number;
  /** Sempre null vindo do productOfferV2: a API não tem preço cheio e não derivamos do desconto. */
  originalPriceCents: null;
  discountPercent: number | null;
  /** 1 a 3 imagens, só as que a API devolve (o productOfferV2 dá 1). */
  imageUrls: string[];
  productUrl: string;
  /** Link de afiliado que já vem na oferta. O listing usa o generateShortLink, não este. */
  offerLink: string;
  /** Vendas como a API devolve; null se não vier (para ordenar, conta como 0). */
  sales: number | null;
  /** ratingStar da API (0 a 5, string decimal "4.5"). null se não vier ou vier em formato estranho. */
  rating: number | null;
  /** commissionRate em pontos-base ("0.11" = 1100). */
  commissionRateBp: number;
  productCatIds: number[];
}

export type SortBy = 'sales' | 'commission';

export interface SearchOptions {
  productCatId?: number;
  sortBy: SortBy;
  /** Quantas ofertas devolver (1 a 250). */
  limit: number;
  /** Páginas de 50 a varrer antes de ordenar (padrão: as necessárias para o limit; máx. 5). */
  pages?: number;
}

export const PAGE_SIZE = 50; // máximo da API (11001 acima disso)
export const MAX_PAGES = 5;
const MAX_LIMIT = PAGE_SIZE * MAX_PAGES;

/** "9.5" → 950. Preço vem em reais, string decimal com ponto. 3+ casas, vírgula ou sinal → null. */
export function decimalToCents(s: string | null | undefined): number | null {
  const m = /^(\d+)(?:\.(\d{1,2}))?$/.exec(String(s ?? '').trim());
  if (!m) return null;
  const c = Number(m[1]) * 100 + Number((m[2] ?? '0').padEnd(2, '0'));
  return Number.isSafeInteger(c) ? c : null;
}

/** Taxa decimal ("0.11" = 11%) → pontos-base (1100). */
export function rateToBp(s: string | null | undefined): number | null {
  const m = /^(\d+)(?:\.(\d+))?$/.exec(String(s ?? '').trim());
  if (!m) return null;
  return Math.round(Number(`${m[1]}.${m[2] ?? '0'}`) * 10_000);
}

/** ratingStar "4.5" → 4.5 (0 a 5, até 2 casas). Qualquer outra coisa → null. */
export function parseRating(s: string | null | undefined): number | null {
  if (typeof s !== 'string') return null;
  const m = /^(\d)(?:\.(\d{1,2}))?$/.exec(s.trim());
  if (!m) return null;
  const r = Number(`${m[1]}.${m[2] ?? '0'}`);
  return r <= 5 ? r : null;
}

const FIELDS =
  'itemId productName price priceDiscountRate commissionRate sales ratingStar imageUrl productLink offerLink shopId productCatIds';

const PRODUCT_URL = /^https:\/\/shopee\.com\.br\/product\/(\d+)\/(\d+)$/;
const OFFER_LINK = /^https:\/\/s\.shopee\.com\.br\/[A-Za-z0-9]+$/;
const IMAGE_URL = /^https:\/\/[a-z0-9.-]+\.shopee\.com\.br\//;

type ArgSpec = { name: string; type: string };
const ARGS: Record<string, ArgSpec> = {
  page: { name: 'page', type: 'Int' },
  limit: { name: 'limit', type: 'Int' },
  productCatId: { name: 'productCatId', type: 'Int' },
  itemId: { name: 'itemId', type: 'Int64' },
};

/**
 * Monta a query declarando só as variáveis que têm valor (P05b: variável sem valor → 10010).
 * Int64 (itemId) vai como string: número JSON dá 10010 "wrong type" (chamada real da P06).
 */
export function buildOfferQuery(vars: { page?: number; limit?: number; productCatId?: number; itemId?: string }) {
  const used = Object.entries(vars).filter(([, v]) => v !== undefined) as [keyof typeof ARGS, number | string][];
  const decl = used.map(([k]) => `$${k}: ${ARGS[k]!.type}`).join(', ');
  const args = used.map(([k]) => `${ARGS[k]!.name}: $${k}`).join(', ');
  const query = `query${decl ? ` (${decl})` : ''} { productOfferV2${args ? `(${args})` : ''} { nodes { ${FIELDS} } pageInfo { page limit hasNextPage } } }`;
  return { query, variables: Object.fromEntries(used) };
}

interface RawNode {
  itemId?: unknown;
  shopId?: unknown;
  productName?: unknown;
  price?: unknown;
  priceDiscountRate?: unknown;
  commissionRate?: unknown;
  sales?: unknown;
  ratingStar?: unknown;
  imageUrl?: unknown;
  productLink?: unknown;
  offerLink?: unknown;
  productCatIds?: unknown;
}

interface RawConn {
  productOfferV2?: { nodes?: RawNode[]; pageInfo?: { hasNextPage?: boolean } };
}

const safeId = (v: unknown): string | null =>
  typeof v === 'number' && Number.isSafeInteger(v) && v > 0 ? String(v) : null;

/** Nó → Offer, ou null se faltar algo essencial (nunca inventa valor). */
export function toOffer(n: RawNode): Offer | null {
  const itemId = safeId(n.itemId);
  const shopId = safeId(n.shopId);
  const priceCents = decimalToCents(typeof n.price === 'string' ? n.price : null);
  const commissionRateBp = rateToBp(typeof n.commissionRate === 'string' ? n.commissionRate : null);
  const productUrl = typeof n.productLink === 'string' ? n.productLink : '';
  const offerLink = typeof n.offerLink === 'string' ? n.offerLink : '';
  const title = typeof n.productName === 'string' ? n.productName.trim() : '';
  const m = PRODUCT_URL.exec(productUrl);
  if (!itemId || !shopId || priceCents === null || commissionRateBp === null || !title) return null;
  if (!m || m[1] !== shopId || m[2] !== itemId || !OFFER_LINK.test(offerLink)) return null;
  const image = typeof n.imageUrl === 'string' && IMAGE_URL.test(n.imageUrl) ? [n.imageUrl] : [];
  return {
    itemId,
    shopId,
    title,
    priceCents,
    originalPriceCents: null,
    discountPercent: typeof n.priceDiscountRate === 'number' ? n.priceDiscountRate : null,
    imageUrls: image.slice(0, 3),
    productUrl,
    offerLink,
    sales: typeof n.sales === 'number' && Number.isSafeInteger(n.sales) && n.sales >= 0 ? n.sales : null,
    rating: parseRating(typeof n.ratingStar === 'string' ? n.ratingStar : null),
    commissionRateBp,
    productCatIds: Array.isArray(n.productCatIds) ? n.productCatIds.filter((x): x is number => Number.isSafeInteger(x)) : [],
  };
}

function compare(sortBy: SortBy) {
  return (a: Offer, b: Offer) => {
    const [p, s] = sortBy === 'sales' ? (['sales', 'commissionRateBp'] as const) : (['commissionRateBp', 'sales'] as const);
    const v = (o: Offer, k: typeof p) => o[k] ?? 0;
    return v(b, p) - v(a, p) || v(b, s) - v(a, s) || (a.itemId < b.itemId ? -1 : a.itemId > b.itemId ? 1 : 0);
  };
}

function checkOptions(o: SearchOptions): number {
  const allowed = new Set(['productCatId', 'sortBy', 'limit', 'pages']);
  for (const k of Object.keys(o)) if (!allowed.has(k)) throw new RangeError(`opção desconhecida: ${k}`);
  if (o.sortBy !== 'sales' && o.sortBy !== 'commission') throw new RangeError('sortBy precisa ser sales ou commission');
  if (!Number.isInteger(o.limit) || o.limit < 1 || o.limit > MAX_LIMIT) throw new RangeError(`limit entre 1 e ${MAX_LIMIT}`);
  if (o.productCatId !== undefined && (!Number.isInteger(o.productCatId) || o.productCatId <= 0)) {
    throw new RangeError('productCatId precisa ser inteiro positivo');
  }
  const pages = o.pages ?? Math.ceil(o.limit / PAGE_SIZE);
  if (!Number.isInteger(pages) || pages < 1 || pages > MAX_PAGES) throw new RangeError(`pages entre 1 e ${MAX_PAGES}`);
  return Math.max(pages, Math.ceil(o.limit / PAGE_SIZE));
}

/**
 * Ofertas por categoria (productCatId) ou da lista geral. Sem keyword (10000 na API) e sem sortType
 * (não ordena): busca páginas de 50 e ordena do nosso lado por vendas ou commissionRate.
 */
export async function searchOffers(client: ShopeeClient, o: SearchOptions): Promise<Offer[]> {
  const pages = checkOptions(o);
  const seen = new Map<string, Offer>();
  for (let page = 1; page <= pages; page++) {
    const q = buildOfferQuery({ page, limit: PAGE_SIZE, ...(o.productCatId === undefined ? {} : { productCatId: o.productCatId }) });
    const data = await client.graphql<RawConn>('productOfferV2', q.query, q.variables);
    const conn = data.productOfferV2;
    if (!conn || !Array.isArray(conn.nodes)) throw new Error('shopee productOfferV2: resposta sem nodes');
    for (const n of conn.nodes) {
      const offer = toOffer(n);
      if (offer && !seen.has(offer.itemId)) seen.set(offer.itemId, offer);
    }
    if (!conn.pageInfo?.hasNextPage) break;
  }
  return [...seen.values()].sort(compare(o.sortBy)).slice(0, o.limit);
}

/** Detalhe pela API: productOfferV2(itemId). Mesmos campos da lista (1 imagem, sem descrição). */
export async function getOffer(client: ShopeeClient, itemId: string): Promise<Offer | null> {
  if (!/^[1-9]\d{0,18}$/.test(itemId) || !Number.isSafeInteger(Number(itemId))) throw new RangeError('itemId inválido');
  const q = buildOfferQuery({ itemId });
  const data = await client.graphql<RawConn>('productOfferV2', q.query, q.variables);
  const nodes = data.productOfferV2?.nodes;
  if (!Array.isArray(nodes)) throw new Error('shopee productOfferV2: resposta sem nodes');
  const offer = nodes.map(toOffer).find((x) => x?.itemId === itemId);
  return offer ?? null;
}
