import { ASSET } from '../generated/assets.ts';
import { html, raw, type Raw } from '../html.ts';
import type { Category } from '../data.ts';

export const SITE_NAME = 'Fuçô';
export const CONTACT_EMAIL = 'fuco48011@gmail.com';
export const AVISO_COMISSAO = 'Ganhamos comissão quando você compra pelos nossos links, sem custo extra para você';
export const DEFAULT_DESCRIPTION = 'Achadinhos da Shopee e do Mercado Livre com o preço conferido e o horário da conferência. A Fuçô fuça, você economiza.';

export type Page = {
  title: string;            // sem o sufixo da marca
  description: string;
  path: string;             // para o canonical
  origin: string;
  body: Raw;
  noindex?: boolean;
  ogType?: string;
  categories?: Category[];  // abas no topo (só onde fazem sentido)
  activeCategory?: string | null;
  tabsAllLabel?: boolean;
  fullTitle?: string;       // <title> exato, sem o padrão "título · Fuçô"
  organization?: boolean;   // JSON-LD Organization (home e /sobre)
};

/** JSON-LD Organization: dado, não script executável (a CSP com script-src 'none' não o bloqueia). `<` escapado. */
function organizationLd(origin: string): Raw {
  const ld = { '@context': 'https://schema.org', '@type': 'Organization', name: SITE_NAME, url: `${origin}/`, email: CONTACT_EMAIL, logo: `${origin}${ASSET.quatiAmarelo}` };
  return raw(`<script type="application/ld+json">${JSON.stringify(ld).replace(/</g, '\\u003c')}</script>`);
}

export const tag = (cls: string, text: string): Raw => html`<span class="fc-tag ${cls}">${text}</span>`;
export const PUBLI = tag('fc-tag-publi', '#publi');
export const IA = tag('fc-tag-ia', 'Feito com IA');

function tabs(p: Page): Raw {
  if (!p.categories) return raw('');
  return html`<nav aria-label="Categorias"><ul class="abas">
    <li><a href="/"${p.activeCategory == null ? raw(' aria-current="page"') : ''}>Tudo</a></li>
    ${p.categories.map((c) => html`<li><a href="/c/${c.slug}"${p.activeCategory === c.slug ? raw(' aria-current="page"') : ''}>${c.name}</a></li>`)}
  </ul></nav>`;
}

export function layout(p: Page): string {
  const full = p.fullTitle ?? (p.path === '/' ? 'Fuçô · achadinhos com preço conferido' : `${p.title} · ${SITE_NAME}`);
  const url = `${p.origin}${p.path}`;
  const og = `${p.origin}${ASSET.og}`;
  return '<!doctype html>' + html`<html lang="pt-BR"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${full}</title>
<meta name="description" content="${p.description}">
<meta name="color-scheme" content="light dark">
<meta name="theme-color" content="${ASSET.themeColor}">
${p.noindex ? raw('<meta name="robots" content="noindex">') : ''}
<link rel="canonical" href="${url}">
<link rel="icon" type="image/svg+xml" href="${ASSET.quatiAmarelo}">
<link rel="preload" href="${ASSET['anton-400']}" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="${ASSET.css}">
<meta property="og:site_name" content="${SITE_NAME}">
<meta property="og:type" content="${p.ogType ?? 'website'}">
<meta property="og:locale" content="pt_BR">
<meta property="og:title" content="${full}">
<meta property="og:description" content="${p.description}">
<meta property="og:url" content="${url}">
<meta property="og:image" content="${og}">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="Fuçô, o quati que fuça ofertas. Link na bio.">
<meta name="twitter:card" content="summary_large_image">
${p.organization ? organizationLd(p.origin) : ''}
</head><body>
<a class="skip" href="#conteudo">Pular para o conteúdo</a>
<header>
<div class="topo"><div class="pagina">
  <a class="fc-logo" href="/"><img src="${ASSET.quati}" width="40" height="40" alt=""><span class="fc-logo-word">${SITE_NAME}</span></a>
  ${PUBLI}
</div></div>
<div class="aviso"><div class="pagina"><p>${AVISO_COMISSAO}.</p></div></div>
</header>
${tabs(p)}
<main id="conteudo" tabindex="-1"><div class="pagina">${p.body}</div></main>
<footer class="rodape"><div class="pagina">
  <div class="fc-fecho">
    <img src="${ASSET.quati}" width="64" height="64" alt="">
    <p class="fc-fecho-txt"><span>Fuçô?</span><span>Link na bio.</span></p>
    <span class="fc-fecho-listras" aria-hidden="true"></span>
  </div>
  <nav aria-label="Rodapé"><ul>
    <li><a href="/sobre">Sobre a Fuçô</a></li>
    <li><a href="/privacidade">Privacidade</a></li>
    <li><a href="/termos">Termos</a></li>
    <li><a href="/contato">Contato</a></li>
  </ul></nav>
  <div class="rodape-tags">${PUBLI}</div>
  <p>${AVISO_COMISSAO}. A Fuçô divulga ofertas e não vende nada: a compra é feita na loja.</p>
  <p class="nota">Preço pode mudar. Cada preço mostra a hora em que foi conferido.</p>
</div></footer>
</body></html>`.s;
}
