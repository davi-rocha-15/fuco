import type { Platform } from './security.ts';

export type Offer = { platform: Platform; priceCents: number; originalPriceCents: number | null; checkedAt: string; affiliateUrl: string };
export type Category = { slug: string; name: string };
export type Product = {
  slug: string; number: number; title: string; categorySlug: string; categoryName: string;
  imageUrl: string | null; imageWidth: number | null; imageHeight: number | null;
  blurb: string | null; blurbAi: boolean; publishedAt: string; offers: Offer[];
};

export const LIST_LIMIT = 48;
export const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,79}$/;

type ProductRow = { id: number; slug: string; number: number; title: string; category_slug: string; category_name: string; image_url: string | null; image_width: number | null; image_height: number | null; blurb: string | null; blurb_ai: number; published_at: string };
type OfferRow = { product_id: number; platform: Platform; price_cents: number; original_price_cents: number | null; checked_at: string; affiliate_url: string };

const PRODUCT_COLS = 'p.id, p.slug, p.number, p.title, p.category_slug, c.name AS category_name, p.image_url, p.image_width, p.image_height, p.blurb, p.blurb_ai, p.published_at';

function assemble(products: ProductRow[], offers: OfferRow[]): Product[] {
  return products.map((p) => ({
    slug: p.slug, number: p.number, title: p.title, categorySlug: p.category_slug, categoryName: p.category_name,
    imageUrl: p.image_url, imageWidth: p.image_width, imageHeight: p.image_height,
    blurb: p.blurb, blurbAi: p.blurb_ai === 1, publishedAt: p.published_at,
    offers: offers.filter((o) => o.product_id === p.id).map((o) => ({
      platform: o.platform, priceCents: o.price_cents, originalPriceCents: o.original_price_cents, checkedAt: o.checked_at, affiliateUrl: o.affiliate_url,
    })),
  }));
}

/** P29: link de afiliado da oferta (produto pelo nº da vitrine + loja), para o redirecionamento /ir/. */
export async function affiliateFor(db: D1Database, number: number, platform: Platform): Promise<string | null> {
  const r = await db
    .prepare('SELECT o.affiliate_url FROM offers o JOIN products p ON p.id = o.product_id WHERE p.number = ?1 AND o.platform = ?2')
    .bind(number, platform)
    .first<{ affiliate_url: string }>();
  return r?.affiliate_url ?? null;
}

/** P29: um clique (sem dado de quem clicou). Falha aqui nunca impede o redirecionamento. */
export async function recordClick(db: D1Database, number: number, platform: Platform, at: Date): Promise<void> {
  await db.prepare('INSERT INTO clicks (product_number, platform, clicked_at) VALUES (?1, ?2, ?3)').bind(number, platform, at.toISOString()).run();
}

export async function listCategories(db: D1Database): Promise<Category[]> {
  const { results } = await db.prepare('SELECT slug, name FROM categories ORDER BY position, name').all<Category>();
  return results;
}

/** Produtos com pelo menos uma oferta, mais recentes primeiro. Duas consultas em um round-trip (batch). */
export async function listProducts(db: D1Database, opts: { category?: string | undefined; platform?: Platform | undefined; limit?: number } = {}): Promise<Product[]> {
  const where = ['EXISTS (SELECT 1 FROM offers o WHERE o.product_id = p.id' + (opts.platform ? ' AND o.platform = ?1' : '') + ')'];
  const args: unknown[] = opts.platform ? [opts.platform] : [];
  if (opts.category) { args.push(opts.category); where.push(`p.category_slug = ?${args.length}`); }
  args.push(opts.limit ?? LIST_LIMIT);
  const sub = `SELECT p.id FROM products p WHERE ${where.join(' AND ')} ORDER BY p.published_at DESC, p.id DESC LIMIT ?${args.length}`;
  const [prods, offs] = await db.batch([
    db.prepare(`SELECT ${PRODUCT_COLS} FROM products p JOIN categories c ON c.slug = p.category_slug WHERE p.id IN (${sub}) ORDER BY p.published_at DESC, p.id DESC`).bind(...args),
    db.prepare(`SELECT product_id, platform, price_cents, original_price_cents, checked_at, affiliate_url FROM offers WHERE product_id IN (${sub}) ORDER BY platform`).bind(...args),
  ]);
  return assemble(prods!.results as ProductRow[], offs!.results as OfferRow[]);
}

export async function getProduct(db: D1Database, slug: string): Promise<Product | null> {
  const [prods, offs] = await db.batch([
    db.prepare(`SELECT ${PRODUCT_COLS} FROM products p JOIN categories c ON c.slug = p.category_slug WHERE p.slug = ?1`).bind(slug),
    db.prepare('SELECT product_id, platform, price_cents, original_price_cents, checked_at, affiliate_url FROM offers WHERE product_id = (SELECT id FROM products WHERE slug = ?1) ORDER BY platform').bind(slug),
  ]);
  return assemble(prods!.results as ProductRow[], offs!.results as OfferRow[])[0] ?? null;
}
