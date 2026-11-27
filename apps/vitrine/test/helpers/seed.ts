import type { DatabaseSync } from 'node:sqlite';

export const NOW = new Date('2026-11-26T18:00:00Z');
export const iso = (minAgo: number) => new Date(NOW.getTime() - minAgo * 60_000).toISOString();

export type SeedOffer = { platform?: 'shopee' | 'ml'; price?: number; original?: number | null; minAgo?: number; url?: string };
export type SeedProduct = { slug?: string; number?: number; title?: string; category?: string; image?: string | null; blurb?: string | null; ai?: boolean; minAgo?: number; offers?: SeedOffer[] };

let n = 0;
export function seed(db: { raw: DatabaseSync }, products: SeedProduct[]) {
  const r = db.raw;
  r.prepare("INSERT OR IGNORE INTO categories (slug, name, position) VALUES ('casa', 'Casa e cozinha', 1), ('tech', 'Tech', 2)").run();
  for (const p of products) {
    n += 1;
    const slug = p.slug ?? `produto-${n}`;
    r.prepare('INSERT INTO products (slug, number, title, category_slug, image_url, image_width, image_height, blurb, blurb_ai, published_at) VALUES (?,?,?,?,?,?,?,?,?,?)')
      .run(slug, p.number ?? n, p.title ?? `Produto ${n}`, p.category ?? 'casa', p.image === undefined ? 'https://cf.shopee.com.br/file/abc' : p.image, 600, 600, p.blurb ?? null, p.ai ? 1 : 0, iso(p.minAgo ?? n));
    const id = (r.prepare('SELECT id FROM products WHERE slug = ?').get(slug) as { id: number }).id;
    for (const o of p.offers ?? [{}]) {
      const platform = o.platform ?? 'shopee';
      r.prepare('INSERT INTO offers (product_id, platform, price_cents, original_price_cents, checked_at, affiliate_url) VALUES (?,?,?,?,?,?)')
        .run(id, platform, o.price ?? 7990, o.original === undefined ? null : o.original, iso(o.minAgo ?? 10), o.url ?? (platform === 'shopee' ? 'https://s.shopee.com.br/EXEMPLO01' : 'https://meli.la/EXEMPLO'));
    }
    if (!(p.offers ?? [{}]).length) continue;
  }
  return n;
}
