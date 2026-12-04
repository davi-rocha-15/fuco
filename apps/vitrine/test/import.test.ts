import { describe, expect, it } from 'vitest';
import { buildSql, parseImport } from '../src/import.ts';
import { makeDb } from './helpers/d1.ts';
import { NOW } from './helpers/seed.ts';

const base = () => ({
  categories: [{ slug: 'casa', name: 'Casa e cozinha', position: 1 }],
  products: [{
    slug: 'borrifador-azeite', number: 12, title: 'Borrifador de azeite', category: 'casa',
    image: { url: 'https://cf.shopee.com.br/file/abc', width: 800, height: 600 },
    blurb: 'Achei.', blurbAi: true, publishedMinutesAgo: 30,
    offers: [{ platform: 'shopee', priceCents: 1999, originalPriceCents: 2999, checkedMinutesAgo: 5, affiliateUrl: 'https://s.shopee.com.br/EXEMPLO01' }],
  }],
});
const apply = (db: ReturnType<typeof makeDb>, data: unknown) => db.raw.exec(buildSql(parseImport(data, NOW)));
const count = (db: ReturnType<typeof makeDb>, t: string) => (db.raw.prepare(`SELECT count(*) AS n FROM ${t}`).get() as { n: number }).n;

describe('importação a partir de JSON', () => {
  it('grava categorias, produtos e ofertas; *MinutesAgo vira data absoluta', () => {
    const db = makeDb();
    apply(db, base());
    expect(count(db, 'categories')).toBe(1);
    expect(count(db, 'products')).toBe(1);
    const o = db.raw.prepare('SELECT * FROM offers').get() as Record<string, unknown>;
    expect(o.price_cents).toBe(1999);
    expect(o.original_price_cents).toBe(2999);
    expect(o.checked_at).toBe('2026-11-26T17:55:00.000Z');
  });
  it('é idempotente e atualiza o preço sem duplicar', () => {
    const db = makeDb();
    apply(db, base());
    const d = base();
    d.products[0]!.offers[0]!.priceCents = 1500;
    apply(db, d);
    apply(db, d);
    expect(count(db, 'products')).toBe(1);
    expect(count(db, 'offers')).toBe(1);
    expect((db.raw.prepare('SELECT price_cents AS p FROM offers').get() as { p: number }).p).toBe(1500);
  });
  it('oferta que saiu do JSON some do banco', () => {
    const db = makeDb();
    const d = base();
    d.products[0]!.offers.push({ platform: 'ml', priceCents: 2100, originalPriceCents: null as never, checkedMinutesAgo: 5, affiliateUrl: 'https://meli.la/EXEMPLO' });
    apply(db, d);
    expect(count(db, 'offers')).toBe(2);
    apply(db, base());
    expect(count(db, 'offers')).toBe(1);
  });
  it('aspas e SQL no texto ficam como texto', () => {
    const db = makeDb();
    const d = base();
    d.products[0]!.title = "O'Brien'); DROP TABLE products;--";
    apply(db, d);
    expect(count(db, 'products')).toBe(1);
    expect((db.raw.prepare('SELECT title FROM products').get() as { title: string }).title).toBe("O'Brien'); DROP TABLE products;--");
  });
  it('DE ≤ POR vira "sem DE"', () => {
    const db = makeDb();
    const d = base();
    d.products[0]!.offers[0]!.originalPriceCents = 1999;
    apply(db, d);
    expect((db.raw.prepare('SELECT original_price_cents AS o FROM offers').get() as { o: number | null }).o).toBeNull();
  });
  it.each([
    ['link de afiliado de outro host', (d: ReturnType<typeof base>) => { d.products[0]!.offers[0]!.affiliateUrl = 'https://evil.example/AAA'; }],
    ['link da Shopee numa oferta do ML', (d: ReturnType<typeof base>) => { d.products[0]!.offers[0]!.platform = 'ml'; }],
    ['imagem de host fora da lista', (d: ReturnType<typeof base>) => { d.products[0]!.image.url = 'https://evil.example/a.jpg'; }],
    ['preço com vírgula flutuante', (d: ReturnType<typeof base>) => { d.products[0]!.offers[0]!.priceCents = 19.99; }],
    ['preço negativo', (d: ReturnType<typeof base>) => { d.products[0]!.offers[0]!.priceCents = -1; }],
    ['slug maiúsculo', (d: ReturnType<typeof base>) => { d.products[0]!.slug = 'Slug Ruim'; }],
    ['categoria que não existe', (d: ReturnType<typeof base>) => { d.products[0]!.category = 'nada'; }],
    ['sem data de conferência', (d: ReturnType<typeof base>) => { delete (d.products[0]!.offers[0] as Record<string, unknown>).checkedMinutesAgo; }],
    ['produto sem oferta', (d: ReturnType<typeof base>) => { d.products[0]!.offers = []; }],
  ])('recusa: %s', (_n, mutate) => {
    const d = base();
    mutate(d);
    expect(() => parseImport(d, NOW)).toThrow(/importação inválida/i);
  });
  it('o arquivo de exemplo do repositório é válido e não tem código real de afiliado', async () => {
    const { readFileSync } = await import('node:fs');
    const raw = readFileSync(new URL('../data/amostras.exemplo.json', import.meta.url), 'utf8');
    const data = parseImport(JSON.parse(raw), NOW);
    expect(data.products.length).toBeGreaterThanOrEqual(2);
    for (const p of data.products) for (const o of p.offers) expect(o.affiliateUrl).toMatch(/\/(EXEMPLO|XXXX)[A-Z0-9]*$/);
  });
});
