export type Platform = 'shopee' | 'ml' | 'tiktok';
export const PLATFORMS: readonly Platform[] = ['shopee', 'ml', 'tiktok'];

export interface PlatformLinkRule {
  /** Hosts exatos dos links de afiliado (sem subdomínio, sem porta). */
  affiliateHosts: string[];
  /** Regex aplicada ao `pathname` do link de afiliado. */
  affiliatePathRegex: string;
  /** Hosts exatos de páginas de produto (link que NÃO é de afiliado). */
  productHosts: string[];
  /** Parâmetros de query obrigatórios (não vazios) no link de afiliado. */
  requiredParams: string[];
  /** De onde veio a regra (documentação). */
  fonte?: string;
  /**
   * P29: outros formatos de link de afiliado da mesma plataforma (ex.: link longo do ML com `matt_tool`). Host da
   * lista + caminho + TODOS os parâmetros obrigatórios presentes. Sem os parâmetros, cai nas outras regras.
   */
  alternates?: { hosts: string[]; pathRegex: string; requiredParams: string[] }[];
}

export type LinkRules = Record<Platform, PlatformLinkRule>;

export type LinkRejection =
  | 'empty'
  | 'not_url'
  | 'not_https'
  | 'has_credentials'
  | 'wrong_platform'
  | 'third_party_shortener'
  | 'untrusted_host'
  | 'product_url_not_affiliate'
  | 'pattern_mismatch'
  | 'missing_affiliate_param';

export type LinkValidation = { ok: true; url: string } | { ok: false; reason: LinkRejection };

export const LINK_REJECTION_MESSAGES: Record<LinkRejection, string> = {
  empty: 'o link está vazio',
  not_url: 'isso não é um link válido',
  not_https: 'o link precisa começar com https://',
  has_credentials: 'o link tem usuário ou senha embutidos e foi recusado',
  wrong_platform: 'esse link é de outra plataforma',
  third_party_shortener: 'link encurtado de terceiros não é aceito; use o link de afiliado da plataforma',
  untrusted_host: 'o endereço não é da plataforma (domínio desconhecido ou parecido)',
  product_url_not_affiliate: 'isso é o link do produto, não o seu link de afiliado',
  pattern_mismatch: 'o link não tem o formato do link de afiliado da plataforma',
  missing_affiliate_param: 'falta o parâmetro de afiliado no link',
};

/** Encurtadores genéricos conhecidos. Qualquer outro host desconhecido cai em `untrusted_host`. */
export const THIRD_PARTY_SHORTENERS: ReadonlySet<string> = new Set([
  'bit.ly', 'tinyurl.com', 't.co', 'cutt.ly', 'encurtador.com.br', 'goo.gl', 'ow.ly',
  'is.gd', 'rebrand.ly', 'shorturl.at', 'tiny.cc', 'buff.ly', 'rb.gy', 'v.gd',
]);

const fail = (reason: LinkRejection): LinkValidation => ({ ok: false, reason });

export function validateAffiliateLink(platform: Platform, raw: string, rules: LinkRules): LinkValidation {
  const input = raw.trim();
  if (input === '') return fail('empty');

  let url: URL;
  try {
    url = new URL(input);
  } catch {
    return fail('not_url');
  }
  if (url.protocol !== 'https:') return fail('not_https');
  if (url.username !== '' || url.password !== '') return fail('has_credentials');

  // O parser já põe o host em minúsculas e converte unicode para punycode,
  // então homógrafos nunca batem com os hosts exatos das regras.
  const host = url.port === '' ? url.hostname : `${url.hostname}:${url.port}`;
  const rule = rules[platform];

  if (rule.affiliateHosts.includes(host)) {
    if (!new RegExp(rule.affiliatePathRegex).test(url.pathname)) return fail('pattern_mismatch');
    for (const p of rule.requiredParams) {
      if (!url.searchParams.get(p)) return fail('missing_affiliate_param');
    }
    return { ok: true, url: url.href };
  }
  for (const a of rule.alternates ?? []) {
    if (!a.hosts.includes(host) || a.requiredParams.length === 0) continue;
    if (!new RegExp(a.pathRegex).test(url.pathname)) continue;
    if (a.requiredParams.every((p) => url.searchParams.get(p))) return { ok: true, url: url.href };
  }
  if (rule.productHosts.includes(host)) return fail('product_url_not_affiliate');

  for (const other of PLATFORMS) {
    if (other === platform) continue;
    const r = rules[other];
    if (r.affiliateHosts.includes(host) || r.productHosts.includes(host)) return fail('wrong_platform');
  }
  if (THIRD_PARTY_SHORTENERS.has(host)) return fail('third_party_shortener');
  return fail('untrusted_host');
}
