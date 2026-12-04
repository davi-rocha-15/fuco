// P29: links do Mercado Livre colados no Telegram → id do anúncio (MLB…). O link ORIGINAL do Davi é o de afiliado;
// aqui só se descobre a que anúncio ele leva (seguindo o redirecionamento do meli.la, só por hosts do ML).

/** Hosts do ML: o encurtador de afiliado e a loja (com subdomínios: produto., www., lista., articulo.). */
export const isHostMl = (host: string): boolean => host === 'meli.la' || host === 'mercadolivre.com.br' || host.endsWith('.mercadolivre.com.br');

/** Links do ML num texto livre (mensagem do Telegram), na ordem, sem repetir. */
export function linksMlNoTexto(texto: string): string[] {
  const out: string[] = [];
  for (const m of texto.matchAll(/https?:\/\/[^\s<>"']+/giu)) {
    const raw = m[0].replace(/[).,;!?]+$/u, '');
    let u: URL;
    try {
      u = new URL(raw);
    } catch {
      continue;
    }
    if (isHostMl(u.hostname) && !out.includes(raw)) out.push(raw);
  }
  return out;
}

export interface IdMl {
  /** "MLB" + dígitos. */
  id: string;
  /** true = página de catálogo (/p/MLB…): o anúncio que vende é o da vez na página. */
  catalogo: boolean;
}

const MLB = /^MLB-?(\d{6,14})$/iu;

/**
 * Id do anúncio pela URL. Ordem: `wid`/`item_id` na query (anúncio exato) → `/MLB-123…` no caminho → `/p/MLB123`
 * (catálogo). null = a URL não diz qual é o anúncio.
 */
export function idDaUrl(raw: string): IdMl | null {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return null;
  }
  if (!isHostMl(u.hostname) || u.hostname === 'meli.la') return null;
  for (const p of ['wid', 'item_id']) {
    const m = MLB.exec(u.searchParams.get(p) ?? '');
    if (m) return { id: `MLB${m[1]}`, catalogo: false };
  }
  const item = /\/MLB-(\d{6,14})(?:[-_/]|$)/iu.exec(u.pathname);
  if (item) return { id: `MLB${item[1]}`, catalogo: false };
  const cat = /\/p\/MLB(\d{6,14})(?:[/?#]|$)/iu.exec(u.pathname);
  if (cat) return { id: `MLB${cat[1]}`, catalogo: true };
  const solto = /\/MLB(\d{6,14})(?:[-_/]|$)/iu.exec(u.pathname);
  return solto ? { id: `MLB${solto[1]}`, catalogo: false } : null;
}

export class MlErro extends Error {
  constructor(
    readonly motivo: 'bloqueado' | 'redirect_fora_do_ml' | 'sem_anuncio' | 'rede' | 'http' | 'pagina_sem_dados' | 'muitos_redirects',
    message: string,
  ) {
    super(message);
    this.name = 'MlErro';
  }
}

/** Página de verificação de conta do ML (anti-robô): a URL de destino vem no `go`. */
export const isVerificacao = (u: URL): boolean => isHostMl(u.hostname) && u.pathname.startsWith('/gz/account-verification');

export interface ResolverDeps {
  fetch: typeof fetch;
  userAgent: string;
  timeoutMs: number;
  maxRedirects: number;
}

export interface LinkResolvido {
  /** URL do anúncio a que o link leva (sem a página de verificação no meio). */
  url: string;
  id: IdMl;
}

/**
 * Segue o link (redirect manual, um passo por vez, só por hosts do ML) até uma URL com o id do anúncio. A página de
 * verificação do ML não é atravessada: só se lê o destino que ela traz no `go` (é a URL do anúncio).
 */
export async function resolverLink(link: string, deps: ResolverDeps): Promise<LinkResolvido> {
  let atual = new URL(link);
  for (let passo = 0; passo <= deps.maxRedirects; passo++) {
    if (isVerificacao(atual)) {
      const go = atual.searchParams.get('go');
      if (!go) throw new MlErro('bloqueado', 'o Mercado Livre pediu verificação de conta');
      atual = new URL(go);
      if (!isHostMl(atual.hostname)) throw new MlErro('redirect_fora_do_ml', 'o link leva para fora do Mercado Livre');
      continue;
    }
    const id = idDaUrl(atual.href);
    if (id) return { url: atual.href, id };
    let res: Response;
    try {
      res = await deps.fetch(atual.href, {
        redirect: 'manual',
        headers: { 'User-Agent': deps.userAgent, Accept: 'text/html', 'Accept-Language': 'pt-BR,pt;q=0.9' },
        signal: AbortSignal.timeout(deps.timeoutMs),
      });
    } catch (e) {
      throw new MlErro('rede', `não consegui abrir o link (${e instanceof Error ? e.message : String(e)})`);
    }
    const loc = res.headers.get('location');
    if (res.status >= 300 && res.status < 400 && loc) {
      await res.body?.cancel().catch(() => {});
      const prox = new URL(loc, atual);
      if (prox.protocol !== 'https:' || !isHostMl(prox.hostname)) throw new MlErro('redirect_fora_do_ml', 'o link leva para fora do Mercado Livre');
      atual = prox;
      continue;
    }
    if (!res.ok) {
      await res.body?.cancel().catch(() => {});
      throw new MlErro('http', `o link respondeu HTTP ${res.status}`);
    }
    // 200 sem redirect (encurtador com página intermediária): a URL do anúncio vem no canonical/og:url/refresh.
    const html = (await res.text()).slice(0, 500_000);
    const achado = urlDoAnuncioNoHtml(html);
    if (!achado) throw new MlErro('sem_anuncio', 'não achei o anúncio para onde o link leva');
    atual = new URL(achado);
    if (!isHostMl(atual.hostname)) throw new MlErro('redirect_fora_do_ml', 'o link leva para fora do Mercado Livre');
  }
  throw new MlErro('muitos_redirects', 'o link redireciona demais');
}

const decodeHtml = (s: string) => s.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#x2F;/gi, '/').replace(/&#47;/g, '/');

/** canonical / og:url / meta refresh / 1ª URL do ML com id de anúncio no HTML. */
export function urlDoAnuncioNoHtml(html: string): string | null {
  const cands: string[] = [];
  for (const re of [
    /<link[^>]+rel=["']canonical["'][^>]*href=["']([^"']+)["']/iu,
    /<meta[^>]+property=["']og:url["'][^>]*content=["']([^"']+)["']/iu,
    /<meta[^>]+http-equiv=["']refresh["'][^>]*content=["'][^"']*url=([^"']+)["']/iu,
  ]) {
    const m = re.exec(html);
    if (m) cands.push(decodeHtml(m[1]!));
  }
  for (const m of html.matchAll(/https:\/\/[a-z.]*mercadolivre\.com\.br\/[^\s"'<>\\]+/giu)) cands.push(decodeHtml(m[0]));
  return cands.find((c) => idDaUrl(c) !== null) ?? null;
}
