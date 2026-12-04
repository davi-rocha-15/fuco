-- Vitrine pública (somente leitura no Worker). Preços sempre em centavos; datas em ISO-8601 UTC.
CREATE TABLE categories (
  slug     TEXT PRIMARY KEY CHECK (slug GLOB '[a-z0-9]*' AND length(slug) <= 60),
  name     TEXT NOT NULL,
  position INTEGER NOT NULL DEFAULT 0
) STRICT;

CREATE TABLE products (
  id            INTEGER PRIMARY KEY,
  slug          TEXT NOT NULL UNIQUE CHECK (slug GLOB '[a-z0-9]*' AND length(slug) <= 80),
  number        INTEGER NOT NULL UNIQUE,          -- "procura o nº N" (vitrineNumber do Core)
  title         TEXT NOT NULL,
  category_slug TEXT NOT NULL REFERENCES categories (slug),
  image_url     TEXT,
  image_width   INTEGER,
  image_height  INTEGER,
  blurb         TEXT,                             -- texto curto sobre o achado (pode ser gerado por IA)
  blurb_ai      INTEGER NOT NULL DEFAULT 0 CHECK (blurb_ai IN (0, 1)),
  published_at  TEXT NOT NULL
) STRICT;
CREATE INDEX products_published_idx ON products (published_at DESC, id DESC);
CREATE INDEX products_category_idx ON products (category_slug, published_at DESC);

CREATE TABLE offers (
  id                   INTEGER PRIMARY KEY,
  product_id           INTEGER NOT NULL REFERENCES products (id) ON DELETE CASCADE,
  platform             TEXT NOT NULL CHECK (platform IN ('shopee', 'ml')),
  price_cents          INTEGER NOT NULL CHECK (price_cents >= 0),
  original_price_cents INTEGER CHECK (original_price_cents IS NULL OR original_price_cents >= price_cents),
  checked_at           TEXT NOT NULL,
  affiliate_url        TEXT NOT NULL,             -- só links já validados pelo Core
  UNIQUE (product_id, platform)
) STRICT;
CREATE INDEX offers_product_idx ON offers (product_id);
