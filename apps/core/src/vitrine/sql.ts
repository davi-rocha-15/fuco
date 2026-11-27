// SQL idempotente para o D1 da vitrine (apps/vitrine/migrations/0000_init.sql). Rodar de novo dá o mesmo resultado, e
// linha sem mudança não é reescrita (o plano gratuito do D1 tem 100 mil linhas escritas por dia, contando índices).
import { validateAffiliateLink, type LinkRules } from '@fuco/shared';
import type { Categorias } from '../integrations/shopee/categorias.js';
import type { Stmt } from './d1.js';

export const GENERAL_CATEGORY = 'achadinhos';
/** O Core não guarda dimensões. As imagens da API da Shopee são quadradas; a vitrine usa isto só para reservar espaço (sem CLS). */
export const IMAGE_SIZE = 800;

export interface SyncOffer {
  platform: 'shopee' | 'ml';
  priceCents: number;
  originalPriceCents: number | null;
  checkedAt: Date;
  affiliateUrl: string;
}
export interface SyncProduct {
  number: number;
  title: string;
  slug: string;
  category: string | null;
  imageUrl: string | null;
  eventAt: Date;
  offers: SyncOffer[];
}

export function slugFor(title: string, number: number): string {
  const base = title.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60).replace(/-+$/g, '');
  return `${base || 'achado'}-${number}`;
}

const int = (v: number): string => {
  if (!Number.isSafeInteger(v) || v < 0) throw new RangeError('inteiro inválido para o SQL');
  return String(v);
};
const imageOk = (url: string | null, hosts: readonly string[]): string | null => {
  if (!url) return null;
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && hosts.includes(u.hostname.toLowerCase()) ? u.toString() : null;
  } catch {
    return null;
  }
};

export function buildStatements(
  items: SyncProduct[],
  o: { categorias: Categorias; linkRules: LinkRules; imageHosts: readonly string[] },
): Stmt[] {
  const out: Stmt[] = [];
  const slugs = new Set(o.categorias.abas.map((a) => a.slug));
  o.categorias.abas.forEach((a, i) => {
    out.push({
      sql: `INSERT INTO categories (slug, name, position) VALUES (?, ?, ${int(i)}) ON CONFLICT(slug) DO UPDATE SET name = excluded.name, position = excluded.position WHERE categories.name IS NOT excluded.name OR categories.position IS NOT excluded.position`,
      params: [a.slug, a.nome],
    });
  });
  for (const p of items) {
    const image = imageOk(p.imageUrl, o.imageHosts);
    const cat = p.category && slugs.has(p.category) ? p.category : GENERAL_CATEGORY;
    const size = image ? int(IMAGE_SIZE) : 'NULL';
    // O slug não muda depois de criado (a URL fica estável); o número do Core é a chave.
    out.push({
      sql: `INSERT INTO products (slug, number, title, category_slug, image_url, image_width, image_height, blurb, blurb_ai, published_at) VALUES (?, ${int(p.number)}, ?, ?, ${image ? '?' : 'NULL'}, ${size}, ${size}, NULL, 0, ?) ON CONFLICT(number) DO UPDATE SET title = excluded.title, category_slug = excluded.category_slug, image_url = excluded.image_url, image_width = excluded.image_width, image_height = excluded.image_height, published_at = excluded.published_at WHERE products.title IS NOT excluded.title OR products.category_slug IS NOT excluded.category_slug OR products.image_url IS NOT excluded.image_url OR products.published_at IS NOT excluded.published_at`,
      params: [p.slug, p.title, cat, ...(image ? [image] : []), p.eventAt.toISOString()],
    });
    const pid = `(SELECT id FROM products WHERE number = ${int(p.number)})`;
    const valid = p.offers.filter((x) => validateAffiliateLink(x.platform, x.affiliateUrl, o.linkRules).ok);
    for (const x of valid) {
      out.push({
        sql: `INSERT INTO offers (product_id, platform, price_cents, original_price_cents, checked_at, affiliate_url) VALUES (${pid}, '${x.platform}', ${int(x.priceCents)}, ${x.originalPriceCents !== null && x.originalPriceCents > x.priceCents ? int(x.originalPriceCents) : 'NULL'}, ?, ?) ON CONFLICT(product_id, platform) DO UPDATE SET price_cents = excluded.price_cents, original_price_cents = excluded.original_price_cents, checked_at = excluded.checked_at, affiliate_url = excluded.affiliate_url WHERE offers.price_cents IS NOT excluded.price_cents OR offers.original_price_cents IS NOT excluded.original_price_cents OR offers.checked_at IS NOT excluded.checked_at OR offers.affiliate_url IS NOT excluded.affiliate_url`,
        params: [x.checkedAt.toISOString(), x.affiliateUrl],
      });
    }
    const keep = valid.map((x) => `'${x.platform}'`).join(', ');
    out.push({ sql: `DELETE FROM offers WHERE product_id = ${pid}${keep ? ` AND platform NOT IN (${keep})` : ''}` });
  }
  // Saiu da janela: some da vitrine (as ofertas junto).
  const nums = items.map((p) => int(p.number)).join(', ');
  const notIn = nums ? ` WHERE number NOT IN (${nums})` : '';
  out.push({ sql: `DELETE FROM offers WHERE product_id IN (SELECT id FROM products${notIn})` });
  out.push({ sql: `DELETE FROM products${notIn}` });
  return out;
}
