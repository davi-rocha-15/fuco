import { affiliateFor, getProduct, listCategories, listProducts, recordClick, SLUG_RE } from './data.ts';
import { aboutPage, contactPage, endedPage, errorPage, homePage, isActive, notFoundPage, policyPage, productPage, tiktokReturnPage, type Ctx } from './render/pages.ts';
import { readSocial, type SocialEnv } from './social.ts';
import { isAffiliateUrl, securityHeaders, type Platform } from './security.ts';

export interface Env extends SocialEnv {
  DB: D1Database;
  ASSETS: Fetcher;
  SITE_URL?: string;
}

/** Só páginas que não expiram: produto vive horas e categoria muda de conteúdo a toda hora. */
const SITEMAP_PAGES = ['/', '/sobre', '/privacidade', '/termos'];
const NOINDEX = { 'X-Robots-Tag': 'noindex' };

function respond(body: string | null, status: number, type: string, extra: Record<string, string> = {}): Response {
  return new Response(body, {
    status,
    headers: {
      'Content-Type': type,
      // A regra dos 60 min é calculada no render: o navegador sempre revalida.
      'Cache-Control': 'no-cache',
      ...securityHeaders(),
      ...extra,
    },
  });
}
const page = (body: string, status = 200, extra: Record<string, string> = {}) => respond(body, status, 'text/html; charset=utf-8', extra);

function platformParam(url: URL): Platform | null {
  const v = url.searchParams.get('plataforma');
  return v === 'shopee' || v === 'ml' ? v : null;
}

export async function handle(request: Request, env: Env, now: Date = new Date()): Promise<Response> {
  const url = new URL(request.url);
  const method = request.method;
  if (method !== 'GET' && method !== 'HEAD') {
    return respond(null, 405, 'text/plain; charset=utf-8', { Allow: 'GET, HEAD' });
  }
  const path = url.pathname.length > 1 ? url.pathname.replace(/\/$/, '') : url.pathname;
  const origin = (env.SITE_URL ?? url.origin).replace(/\/$/, '');
  const ctx: Ctx = { origin, now, social: readSocial(env) };

  let res: Response;
  try {
    res = await route(path, url, env, ctx, request);
  } catch (err) {
    console.error('vitrine: erro ao renderizar', path, err instanceof Error ? err.message : err);
    res = page(errorPage(ctx, path), 503);
    res.headers.set('Retry-After', '60');
  }
  return method === 'HEAD' ? new Response(null, { status: res.status, headers: res.headers }) : res;
}

async function route(path: string, url: URL, env: Env, ctx: Ctx, request?: Request): Promise<Response> {
  if (path.startsWith('/a/')) return env.ASSETS.fetch(new Request(url));
  if (path === '/') {
    const platform = platformParam(url);
    const [products, categories] = await Promise.all([listProducts(env.DB, { platform: platform ?? undefined }), listCategories(env.DB)]);
    return page(homePage(ctx, products, categories, { platform }));
  }
  const cat = /^\/c\/([^/]+)$/.exec(path);
  if (cat) {
    const slug = cat[1]!;
    if (!SLUG_RE.test(slug)) return notFound(ctx, path);
    const categories = await listCategories(env.DB);
    const category = categories.find((c) => c.slug === slug);
    if (!category) return notFound(ctx, path);
    const platform = platformParam(url);
    const products = await listProducts(env.DB, { category: slug, platform: platform ?? undefined });
    return page(homePage(ctx, products, categories, { category, platform }));
  }
  // P29: clique no botão da loja: conta (só GET, sem robô) e redireciona ao link de afiliado validado.
  const ir = /^\/ir\/([1-9]\d{0,8})\/(shopee|ml)$/.exec(path);
  if (ir) {
    const number = Number(ir[1]);
    const platform = ir[2] as Platform;
    const dest = await affiliateFor(env.DB, number, platform);
    // Só o link JÁ guardado para esse produto e loja (nenhuma URL vem da requisição). Sem oferta: 404, não conta.
    if (!dest || !isAffiliateUrl(dest, platform)) return page(notFoundPage(ctx, '/404'), 404, { 'Cache-Control': 'no-store', ...NOINDEX });
    const ua = (request?.headers.get('user-agent') ?? '').toLowerCase();
    if (request?.method === 'GET' && !/bot|crawl|spider|preview|facebookexternalhit|whatsapp|telegram/u.test(ua)) {
      await recordClick(env.DB, number, platform, ctx.now).catch((e) => console.error('vitrine: clique não gravado', e instanceof Error ? e.message : e));
    }
    return respond(null, 302, 'text/plain; charset=utf-8', { Location: dest, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', ...NOINDEX });
  }
  const prod = /^\/p\/([^/]+)$/.exec(path);
  if (prod) {
    const slug = prod[1]!;
    if (!SLUG_RE.test(slug)) return notFound(ctx, path);
    const p = await getProduct(env.DB, slug);
    if (p && p.offers.length) return page(productPage(ctx, p), 200, NOINDEX);
    // Fora da vitrine: 200 (não 404) para quem chegou por link compartilhado, com o que está ativo hoje.
    const ativos = (await listProducts(env.DB, { limit: 24 })).filter((x) => isActive(x, ctx.now)).slice(0, 4);
    return page(endedPage(ctx, slug, ativos), 200, NOINDEX);
  }
  switch (path) {
    case '/como-funciona': return respond(null, 301, 'text/plain; charset=utf-8', { Location: `${ctx.origin}/sobre`, 'Cache-Control': 'public, max-age=86400' });
    case '/sobre': return page(aboutPage(ctx));
    case '/privacidade': return page(policyPage(ctx, 'privacidade'));
    case '/termos': return page(policyPage(ctx, 'termos'));
    case '/contato': return page(contactPage(ctx));
    case '/tiktok/retorno':
      // Nada de cache nem de log: o code vem na URL. O erro do catch acima loga só o path, nunca a query.
      return respond(tiktokReturnPage(ctx, url.searchParams), 200, 'text/html; charset=utf-8', { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow' });
    case '/tiktokQ85OXldOs7U4zBfoclyDJNJG46LR8NNR.txt':
      // Verificação de domínio do TikTok: texto puro, sem layout, sem quebra de linha final, fora do sitemap.
      return respond('tiktok-developers-site-verification=Q85OXldOs7U4zBfoclyDJNJG46LR8NNR', 200, 'text/plain; charset=utf-8', { 'Cache-Control': 'public, max-age=3600' });
    case '/robots.txt':
      return respond(`User-agent: *\nAllow: /\nDisallow: /tiktok/\nDisallow: /ir/\n\nSitemap: ${ctx.origin}/sitemap.xml\n`, 200, 'text/plain; charset=utf-8', { 'Cache-Control': 'public, max-age=3600' });
    case '/sitemap.xml': return sitemap(ctx);
    default: return notFound(ctx, path);
  }
}

function notFound(ctx: Ctx, path: string): Response {
  return page(notFoundPage(ctx, path === '/' ? '/' : '/404'), 404);
}

function sitemap(ctx: Ctx): Response {
  const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${SITEMAP_PAGES.map((u) => `  <url><loc>${ctx.origin}${u}</loc></url>`).join('\n')}\n</urlset>\n`;
  return respond(xml, 200, 'application/xml; charset=utf-8', { 'Cache-Control': 'public, max-age=3600' });
}

export default { fetch: (request: Request, env: Env) => handle(request, env) } satisfies ExportedHandler<Env>;
