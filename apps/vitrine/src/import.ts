import { isAffiliateUrl, safeImage, type Platform } from './security.ts';
import { SLUG_RE } from './data.ts';

export type ImportOffer = { platform: Platform; priceCents: number; originalPriceCents: number | null; checkedAt: string; affiliateUrl: string };
export type ImportProduct = {
  slug: string; number: number; title: string; category: string;
  image: { url: string; width: number; height: number } | null;
  blurb: string | null; blurbAi: boolean; publishedAt: string; offers: ImportOffer[];
};
export type ImportData = { categories: { slug: string; name: string; position: number }[]; products: ImportProduct[] };

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Valida o JSON de importação. Junta todos os erros numa mensagem só. */
export function parseImport(input: unknown, now: Date): ImportData {
  const errs: string[] = [];
  const bad = (m: string) => { errs.push(m); };
  const root = isObj(input) ? input : {};
  const str = (v: unknown, where: string, max = 300): string => {
    if (typeof v !== 'string' || v.trim() === '' || v.length > max || v.includes('\0')) { bad(`${where}: texto obrigatório de até ${max} caracteres`); return ''; }
    return v;
  };
  const int = (v: unknown, where: string, min = 0): number => {
    if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < min) { bad(`${where}: inteiro ≥ ${min} (preço em centavos)`); return 0; }
    return v;
  };
  const when = (o: Obj, key: string, where: string): string => {
    const ago = o[`${key}MinutesAgo`], abs = o[`${key}At`];
    if ((ago === undefined) === (abs === undefined)) { bad(`${where}: informe ${key}At (ISO) ou ${key}MinutesAgo, só um`); return ''; }
    if (ago !== undefined) return new Date(now.getTime() - int(ago, `${where}.${key}MinutesAgo`) * 60_000).toISOString();
    const t = typeof abs === 'string' ? Date.parse(abs) : Number.NaN;
    if (Number.isNaN(t)) { bad(`${where}.${key}At: data ISO inválida`); return ''; }
    return new Date(t).toISOString();
  };

  const categories = (Array.isArray(root.categories) ? root.categories : []).map((c: unknown, i) => {
    const o = isObj(c) ? c : {};
    const slug = str(o.slug, `categories[${i}].slug`, 60);
    if (slug && !SLUG_RE.test(slug)) bad(`categories[${i}].slug: use a-z, 0-9 e hífen`);
    return { slug, name: str(o.name, `categories[${i}].name`, 60), position: o.position === undefined ? i : int(o.position, `categories[${i}].position`) };
  });
  const catSlugs = new Set(categories.map((c) => c.slug));

  const products = (Array.isArray(root.products) ? root.products : []).map((p: unknown, i): ImportProduct => {
    const w = `products[${i}]`;
    const o = isObj(p) ? p : {};
    const slug = str(o.slug, `${w}.slug`, 80);
    if (slug && !SLUG_RE.test(slug)) bad(`${w}.slug: use a-z minúsculo, 0-9 e hífen`);
    const category = str(o.category, `${w}.category`, 60);
    if (category && !catSlugs.has(category)) bad(`${w}.category: "${category}" não está em categories`);
    let image: ImportProduct['image'] = null;
    if (o.image !== undefined && o.image !== null) {
      const im = isObj(o.image) ? o.image : {};
      const url = str(im.url, `${w}.image.url`, 500);
      if (url && !safeImage(url)) bad(`${w}.image.url: host fora da lista permitida (config/media.json)`);
      image = { url, width: int(im.width, `${w}.image.width`, 1), height: int(im.height, `${w}.image.height`, 1) };
    }
    const offersIn = Array.isArray(o.offers) ? o.offers : [];
    if (!offersIn.length) bad(`${w}.offers: ao menos uma oferta`);
    const offers = offersIn.map((x: unknown, j): ImportOffer => {
      const ow = `${w}.offers[${j}]`;
      const f = isObj(x) ? x : {};
      const platform = f.platform === 'shopee' || f.platform === 'ml' ? f.platform : (bad(`${ow}.platform: shopee ou ml`), 'shopee' as Platform);
      const affiliateUrl = str(f.affiliateUrl, `${ow}.affiliateUrl`, 500);
      if (affiliateUrl && !isAffiliateUrl(affiliateUrl, platform)) bad(`${ow}.affiliateUrl: não passa nas regras de config/link-rules.json para ${platform}`);
      const priceCents = int(f.priceCents, `${ow}.priceCents`);
      let originalPriceCents: number | null = null;
      if (f.originalPriceCents !== undefined && f.originalPriceCents !== null) {
        const orig = int(f.originalPriceCents, `${ow}.originalPriceCents`);
        originalPriceCents = orig > priceCents ? orig : null; // DE só quando DE > POR
      }
      return { platform, priceCents, originalPriceCents, checkedAt: when(f, 'checked', ow), affiliateUrl };
    });
    const platforms = offers.map((x) => x.platform);
    if (new Set(platforms).size !== platforms.length) bad(`${w}.offers: uma oferta por plataforma`);
    return {
      slug, number: int(o.number, `${w}.number`, 1), title: str(o.title, `${w}.title`, 300), category, image,
      blurb: o.blurb === undefined || o.blurb === null ? null : str(o.blurb, `${w}.blurb`, 600), blurbAi: o.blurbAi === true,
      publishedAt: when(o, 'published', w), offers,
    };
  });

  if (errs.length) throw new Error(`Importação inválida:\n- ${errs.join('\n- ')}`);
  return { categories, products };
}

const q = (s: string): string => `'${s.replaceAll("'", "''")}'`;
const n = (v: number | null): string => (v === null ? 'NULL' : String(v));

/** SQL idempotente (upsert) para `wrangler d1 execute --file`. Textos entram como literais escapados. */
export function buildSql(d: ImportData): string {
  const out: string[] = [];
  for (const c of d.categories) {
    out.push(`INSERT INTO categories (slug, name, position) VALUES (${q(c.slug)}, ${q(c.name)}, ${c.position}) ON CONFLICT(slug) DO UPDATE SET name = excluded.name, position = excluded.position;`);
  }
  for (const p of d.products) {
    const im = p.image;
    out.push(`INSERT INTO products (slug, number, title, category_slug, image_url, image_width, image_height, blurb, blurb_ai, published_at) VALUES (${q(p.slug)}, ${p.number}, ${q(p.title)}, ${q(p.category)}, ${im ? q(im.url) : 'NULL'}, ${n(im?.width ?? null)}, ${n(im?.height ?? null)}, ${p.blurb === null ? 'NULL' : q(p.blurb)}, ${p.blurbAi ? 1 : 0}, ${q(p.publishedAt)}) ON CONFLICT(slug) DO UPDATE SET number = excluded.number, title = excluded.title, category_slug = excluded.category_slug, image_url = excluded.image_url, image_width = excluded.image_width, image_height = excluded.image_height, blurb = excluded.blurb, blurb_ai = excluded.blurb_ai, published_at = excluded.published_at;`);
    const pid = `(SELECT id FROM products WHERE slug = ${q(p.slug)})`;
    for (const o of p.offers) {
      out.push(`INSERT INTO offers (product_id, platform, price_cents, original_price_cents, checked_at, affiliate_url) VALUES (${pid}, ${q(o.platform)}, ${o.priceCents}, ${n(o.originalPriceCents)}, ${q(o.checkedAt)}, ${q(o.affiliateUrl)}) ON CONFLICT(product_id, platform) DO UPDATE SET price_cents = excluded.price_cents, original_price_cents = excluded.original_price_cents, checked_at = excluded.checked_at, affiliate_url = excluded.affiliate_url;`);
    }
    out.push(`DELETE FROM offers WHERE product_id = ${pid} AND platform NOT IN (${p.offers.map((o) => q(o.platform)).join(', ')});`);
  }
  return out.join('\n') + '\n';
}
