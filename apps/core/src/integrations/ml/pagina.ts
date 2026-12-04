// P29: dados do anúncio do Mercado Livre pela página pública (JSON-LD do schema.org + o que o HTML mostra).
// A API oficial (api.mercadolibre.com/items) pede token de app: sem ele, esta é a fonte. Uma chamada por consulta;
// se o ML devolver a verificação de conta (anti-robô), a consulta falha com esse motivo e ninguém tenta contornar.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { idDaUrl, isHostMl, isVerificacao, MlErro } from './link.js';

const configSchema = z.object({
  fonte: z.string().optional(),
  userAgent: z.string().min(1),
  timeoutMs: z.number().int().positive(),
  maxRedirects: z.number().int().min(0).max(10),
  maxBytes: z.number().int().positive(),
  linksPorMensagem: z.number().int().min(1).max(50),
  pausaEntreChamadasMs: z.number().int().min(0),
  categorias: z.array(z.object({ aba: z.string().regex(/^[a-z-]+$/), palavras: z.array(z.string().min(1)).min(1) })),
});
export type MlConfig = z.infer<typeof configSchema>;
export const DEFAULT_ML_PATH = fileURLToPath(new URL('../../../../../config/mercado-livre.json', import.meta.url));
export const loadMlConfig = (path: string = DEFAULT_ML_PATH): MlConfig => configSchema.parse(JSON.parse(readFileSync(path, 'utf8')));

export interface MlItem {
  /** "MLB…" (o do anúncio; em página de catálogo, o do catálogo). */
  id: string;
  title: string;
  priceCents: number;
  /** Preço "de" só se a página mostrar (riscado). Nunca inventado. */
  originalPriceCents: number | null;
  imageUrls: string[];
  sellerId: string | null;
  sellerName: string | null;
  /** Caminho de categorias do anúncio (breadcrumb), do mais geral ao mais específico. */
  categorias: string[];
  rating: number | null;
  reviews: number | null;
  /** false = esgotado, pausado ou encerrado. */
  disponivel: boolean;
  /** URL estável do anúncio (canonical), para o recheck. */
  url: string;
  /** Descrição do JSON-LD (a fábrica de animados tira o benefício da 1ª frase). */
  description: string | null;
}

/**
 * Fotos do CDN do ML em JPEG: o mesmo arquivo existe em .webp e .jpg; o vídeo, o story e a fábrica de animados
 * (insumos só JPEG) usam a .jpg. Não conferido num anúncio real: a 1ª extração real confere o tipo baixado.
 */
export const fotoJpg = (u: string): string => {
  try {
    const url = new URL(u);
    if (url.hostname === 'http2.mlstatic.com' && /\.webp$/iu.test(url.pathname)) url.pathname = url.pathname.replace(/\.webp$/iu, '.jpg');
    return url.href;
  } catch {
    return u;
  }
};

/** Fonte de dados do ML (página pública hoje; a API oficial entra aqui quando houver token). */
export interface MlSource {
  /** null = o anúncio não existe mais (404/410). */
  getItem(url: string): Promise<MlItem | null>;
}

const cents = (v: unknown): number | null => {
  const n = typeof v === 'number' ? v : typeof v === 'string' && /^\d+(?:\.\d+)?$/.test(v.trim()) ? Number(v) : NaN;
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) : null;
};
const arr = <T>(v: T | T[] | undefined | null): T[] => (v === undefined || v === null ? [] : Array.isArray(v) ? v : [v]);
const decode = (s: string) =>
  s
    .replace(/&quot;/g, '"')
    .replace(/&#x27;|&#39;/gi, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#(\d+);/g, (_, d: string) => String.fromCodePoint(Number(d)))
    .replace(/&amp;/g, '&');

type Ld = Record<string, unknown>;
function blocosLd(html: string): Ld[] {
  const out: Ld[] = [];
  for (const m of html.matchAll(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/giu)) {
    try {
      const j = JSON.parse(m[1]!.trim()) as unknown;
      for (const x of arr(j as Ld | Ld[])) {
        out.push(x);
        for (const g of arr((x as { '@graph'?: Ld[] })['@graph'])) out.push(g);
      }
    } catch {
      /* bloco quebrado: ignora */
    }
  }
  return out;
}
const tipo = (x: Ld, t: string) => arr(x['@type'] as string | string[]).includes(t);

/** Preço riscado ("Antes: R$ 199,90") no HTML, ou `original_price` do estado da página. */
function precoAntigo(html: string): number | null {
  const s = /<s\b[^>]*andes-money-amount--previous[^>]*aria-label=["'](?:Antes:\s*)?(\d[\d.]*)\s*reais(?:\s*com\s*(\d{1,2})\s*centavos?)?["']/iu.exec(html);
  if (s) return Number(s[1]!.replace(/\./g, '')) * 100 + Number(s[2] ?? 0);
  const j = /"original_price"\s*:\s*(\d+(?:\.\d+)?)/u.exec(html);
  return j ? cents(j[1]) : null;
}

/**
 * Lê o anúncio do HTML. Exige JSON-LD Product com nome e preço; o resto (vendedor, categoria, avaliação, preço
 * antigo) é o que a página mostrar, ou null.
 */
export function parsePagina(html: string, url: string): MlItem {
  const lds = blocosLd(html);
  const prod = lds.find((x) => tipo(x, 'Product'));
  if (!prod) throw new MlErro('pagina_sem_dados', 'a página do anúncio não trouxe os dados do produto');
  const offers = arr(prod.offers as Ld | Ld[]);
  const of = offers[0] ?? {};
  const price = cents(of.price) ?? cents(of.lowPrice);
  const title = typeof prod.name === 'string' ? decode(prod.name).trim() : '';
  if (!title || price === null) throw new MlErro('pagina_sem_dados', 'a página do anúncio não trouxe título e preço');
  const imagens = arr(prod.image as string | string[] | Ld | Ld[])
    .map((i) => (typeof i === 'string' ? i : typeof (i as Ld).url === 'string' ? ((i as Ld).url as string) : ''))
    .filter((u) => /^https:\/\//.test(u))
    .map(fotoJpg);
  const disp = String(of.availability ?? 'InStock');
  const rating = prod.aggregateRating as Ld | undefined;
  const nota = rating ? Number(rating.ratingValue) : NaN;
  const qtd = rating ? Number(rating.reviewCount ?? rating.ratingCount) : NaN;
  const seller = (of.seller as Ld | undefined) ?? undefined;
  const sellerId = /"seller_id"\s*:\s*"?(\d{3,15})/u.exec(html)?.[1] ?? /"sellerId"\s*:\s*"?(\d{3,15})/u.exec(html)?.[1] ?? null;
  // Categorias: BreadcrumbList do JSON-LD; senão os links do breadcrumb da página.
  const bc = lds.find((x) => tipo(x, 'BreadcrumbList'));
  let categorias = bc
    ? arr(bc.itemListElement as Ld[])
        .map((e) => (typeof e.name === 'string' ? e.name : typeof (e.item as Ld | undefined)?.name === 'string' ? ((e.item as Ld).name as string) : ''))
        .map((s) => decode(s).trim())
        .filter(Boolean)
    : [];
  if (categorias.length === 0) {
    categorias = [...html.matchAll(/class=["'][^"']*andes-breadcrumb__link[^"']*["'][^>]*>([^<]+)</giu)].map((m) => decode(m[1]!).trim()).filter(Boolean);
  }
  const antigo = precoAntigo(html);
  const canon = /<link[^>]+rel=["']canonical["'][^>]*href=["']([^"']+)["']/iu.exec(html)?.[1];
  const canonical = canon && idDaUrl(decode(canon)) ? decode(canon) : url;
  const id = idDaUrl(url)?.id ?? idDaUrl(canonical)?.id ?? (typeof prod.productID === 'string' && /^MLB\d+$/.test(prod.productID) ? prod.productID : null);
  if (!id) throw new MlErro('sem_anuncio', 'não achei o código MLB do anúncio');
  return {
    id,
    title,
    priceCents: price,
    originalPriceCents: antigo !== null && antigo > price ? antigo : null,
    imageUrls: [...new Set(imagens)],
    sellerId,
    sellerName: typeof seller?.name === 'string' ? decode(seller.name).trim() : null,
    categorias,
    rating: Number.isFinite(nota) && nota >= 0 && nota <= 5 ? nota : null,
    reviews: Number.isFinite(qtd) && qtd >= 0 ? Math.round(qtd) : null,
    disponivel: !/OutOfStock|Discontinued|SoldOut/iu.test(disp),
    url: canonical,
    description: typeof prod.description === 'string' && prod.description.trim() ? decode(prod.description).trim().slice(0, 2000) : null,
  };
}

/** Fonte pela página pública. Segue redirect só por hosts do ML; a verificação de conta vira erro `bloqueado`. */
export function createFontePagina(o: { cfg: MlConfig; fetch?: typeof fetch }): MlSource {
  const doFetch = o.fetch ?? fetch;
  return {
    async getItem(url) {
      let atual = new URL(url);
      for (let passo = 0; passo <= o.cfg.maxRedirects; passo++) {
        if (atual.protocol !== 'https:' || !isHostMl(atual.hostname)) throw new MlErro('redirect_fora_do_ml', 'o anúncio leva para fora do Mercado Livre');
        if (isVerificacao(atual)) throw new MlErro('bloqueado', 'o Mercado Livre pediu verificação de conta (bloqueio anti-robô)');
        let res: Response;
        try {
          res = await doFetch(atual.href, {
            redirect: 'manual',
            headers: { 'User-Agent': o.cfg.userAgent, Accept: 'text/html', 'Accept-Language': 'pt-BR,pt;q=0.9' },
            signal: AbortSignal.timeout(o.cfg.timeoutMs),
          });
        } catch (e) {
          throw new MlErro('rede', `não consegui abrir o anúncio (${e instanceof Error ? e.message : String(e)})`);
        }
        const loc = res.headers.get('location');
        if (res.status >= 300 && res.status < 400 && loc) {
          await res.body?.cancel().catch(() => {});
          atual = new URL(loc, atual);
          continue;
        }
        if (res.status === 404 || res.status === 410) {
          await res.body?.cancel().catch(() => {});
          return null;
        }
        if (!res.ok) {
          await res.body?.cancel().catch(() => {});
          throw new MlErro('http', `o anúncio respondeu HTTP ${res.status}`);
        }
        const len = Number(res.headers.get('content-length') ?? 0);
        if (len > o.cfg.maxBytes) throw new MlErro('http', 'página grande demais');
        const html = (await res.text()).slice(0, o.cfg.maxBytes);
        if (/\/gz\/account-verification/u.test(html) && !/application\/ld\+json/u.test(html)) {
          throw new MlErro('bloqueado', 'o Mercado Livre pediu verificação de conta (bloqueio anti-robô)');
        }
        return parsePagina(html, atual.href);
      }
      throw new MlErro('muitos_redirects', 'o anúncio redireciona demais');
    },
  };
}

const semAcento = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase('pt-BR').trim();

/** Aba da vitrine pelo caminho de categorias: o nível mais específico que casar primeiro; nada casa = null. */
export function abaDoMl(categorias: string[], cfg: Pick<MlConfig, 'categorias'>): string | null {
  for (const nivel of [...categorias].reverse()) {
    const n = semAcento(nivel);
    for (const c of cfg.categorias) if (c.palavras.some((p) => semAcento(p) === n)) return c.aba;
  }
  for (const nivel of [...categorias].reverse()) {
    const n = semAcento(nivel);
    for (const c of cfg.categorias) if (c.palavras.some((p) => n.includes(semAcento(p)))) return c.aba;
  }
  return null;
}
