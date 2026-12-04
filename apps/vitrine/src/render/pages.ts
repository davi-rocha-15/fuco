import type { Category, Product, Offer } from '../data.ts';
import { formatBrl, formatChecked, isFresh } from '../format.ts';
import { html, raw, type Raw } from '../html.ts';
import { ASSET } from '../generated/assets.ts';
import { POLICIES } from '../generated/policies.ts';
import { isAffiliateUrl, safeImage, type Platform } from '../security.ts';
import type { Social } from '../social.ts';
import { CONTACT_EMAIL, DEFAULT_DESCRIPTION, IA, layout, tag, type Page } from './layout.ts';

const PLATFORM: Record<Platform, { name: string; button: string }> = {
  shopee: { name: 'Shopee', button: 'Ver na Shopee' },
  ml: { name: 'Mercado Livre', button: 'Ver no Mercado Livre' },
};

/** Tags das lojas separadas por espaço: sem ele o texto sai colado ("Mercado LivreShopee") em leitor de tela e texto puro. */
const offerTags = (offers: { platform: Platform }[]): Raw => raw(offers.map((o) => tag('', PLATFORM[o.platform].name).toString()).join(' '));

export type Ctx = { origin: string; now: Date; social: Social };

// Ícones das redes: SVG inline (sem requisição a mais), cor do texto, escondido do leitor de tela (o nome vai no link).
const ICON = {
  instagram: raw('<svg class="fc-icone" viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" focusable="false"><rect x="3" y="3" width="18" height="18" rx="5" fill="none" stroke="currentColor" stroke-width="2.2"/><circle cx="12" cy="12" r="4" fill="none" stroke="currentColor" stroke-width="2.2"/><circle cx="17.4" cy="6.6" r="1.4" fill="currentColor"/></svg>'),
  tiktok: raw('<svg class="fc-icone" viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" focusable="false"><path fill="currentColor" d="M13.5 2.5h3.2a4.6 4.6 0 0 0 4.3 4.3v3.3a7.8 7.8 0 0 1-4.3-1.4v6.6a6.3 6.3 0 1 1-6.3-6.3h.4v3.4h-.4a2.9 2.9 0 1 0 3.1 2.9Z"/></svg>'),
} as const;
const REDE = { instagram: 'Instagram', tiktok: 'TikTok' } as const;
const EXTERNO = raw(' rel="noopener" target="_blank"');
const novaAba = raw('<span class="sr"> (abre em outra aba)</span>');

const grupoBtn = (s: Social, cls: string): Raw =>
  s.grupo ? html`<a class="fc-btn ${cls}" href="${s.grupo}"${EXTERNO}>Entrar no grupo de promoções${novaAba}</a>` : raw('');

/** Ícones das redes configuradas. Sem link, o ícone não aparece. */
function iconesRedes(s: Social): Raw {
  const links = (['instagram', 'tiktok'] as const).filter((k) => s[k]).map((k) =>
    html`<a class="fc-rede" href="${s[k]!}"${EXTERNO}>${ICON[k]}<span class="sr">${REDE[k]}${novaAba}</span></a>`);
  return links.length ? html`<div class="faixa-redes">${links}</div>` : raw('');
}

/** Faixa de entrada no topo da home (acima das ofertas). Sem JS. */
function faixa(s: Social): Raw {
  return html`<section class="faixa" aria-labelledby="faixa-titulo">
    <div class="faixa-topo"><h1 id="faixa-titulo" class="faixa-titulo">Fucei e achei.</h1>${iconesRedes(s)}</div>
    <p class="faixa-linha">Achadinhos da Shopee e do Mercado Livre, com preço conferido. <a href="/sobre">O que é a Fuçô?</a></p>
    <div class="faixa-botoes"><a class="fc-btn fc-btn-escuro" href="#ofertas">Ver ofertas de hoje</a>${grupoBtn(s, 'fc-btn-creme')}</div>
  </section>`;
}

/** Selo DE/POR da marca. DE só quando DE > POR; sem DE confiável, só o POR. */
function selo(o: Offer): Raw {
  const mostraDe = o.originalPriceCents !== null && o.originalPriceCents > o.priceCents;
  return mostraDe
    ? html`<div class="fc-selo"><div class="fc-selo-de">DE <s>${formatBrl(o.originalPriceCents!)}</s></div><div class="fc-selo-por"><small>POR</small><strong>${formatBrl(o.priceCents)}</strong></div></div>`
    : html`<div class="fc-selo fc-selo-so-por"><div class="fc-selo-por"><small>POR</small><strong>${formatBrl(o.priceCents)}</strong></div></div>`;
}

const conferido = (o: Offer): string => `Conferido ${formatChecked(o.checkedAt)}. Preço pode mudar.`;

function bestFresh(p: Product, now: Date): Offer | null {
  const fresh = p.offers.filter((o) => isFresh(o.checkedAt, now));
  return fresh.sort((a, b) => a.priceCents - b.priceCents)[0] ?? null;
}

function foto(p: Product, o: { eager: boolean; cls?: string }): Raw {
  const src = safeImage(p.imageUrl);
  const w = p.imageWidth ?? 600, h = p.imageHeight ?? 600;
  return src
    ? html`<img src="${src}" width="${w}" height="${h}" alt="${p.title}" decoding="async"${o.eager ? raw(' fetchpriority="high"') : raw(' loading="lazy"')}>`
    : html`<img src="${ASSET.quati}" width="64" height="64" alt="">`;
}

function card(p: Product, i: number, now: Date): Raw {
  const best = bestFresh(p, now);
  return html`<li><article class="fc-card">
    <span class="fc-card-num"><span class="sr">Número </span>${p.number}</span>
    <div class="fc-card-foto">${foto(p, { eager: i === 0 })}</div>
    <div class="fc-card-tags">${offerTags(p.offers)}</div>
    <h2 class="fc-card-titulo"><a href="/p/${p.slug}">${p.title}</a></h2>
    ${best ? html`${selo(best)}<p class="fc-card-hora">${conferido(best)}</p>` : html`<p class="conferindo">Conferindo preço</p>`}
  </article></li>`;
}

function platformFilter(basePath: string, active: Platform | null): Raw {
  const link = (label: string, p: Platform | null) =>
    html`<a href="${basePath}${p ? `?plataforma=${p}` : ''}"${active === p ? raw(' aria-current="true"') : ''}>${label}</a>`;
  return html`<nav aria-label="Filtrar por loja"><div class="filtros"><span class="filtros-rotulo">Loja</span>${link('Todas', null)}${link('Shopee', 'shopee')}${link('Mercado Livre', 'ml')}</div></nav>`;
}

export function homePage(c: Ctx, products: Product[], categories: Category[], opts: { category?: Category | undefined; platform: Platform | null }): string {
  const base = opts.category ? `/c/${opts.category.slug}` : '/';
  const title = opts.category ? opts.category.name : 'Fucei e achei';
  const body = html`
    ${opts.category
      ? html`<div class="hero"><h1 class="titulo-pagina">${title}</h1><p>Achadinhos de ${opts.category.name.toLowerCase()} com o preço visto agora.</p></div>`
      : faixa(c.social)}
    <section id="ofertas" aria-label="Ofertas">
    ${platformFilter(base, opts.platform)}
    ${products.length
      ? html`<ul class="grade">${products.map((p, i) => card(p, i, c.now))}</ul>`
      : html`<div class="vazio"><h2 class="titulo-pagina">Nada por aqui… ainda.</h2><p>O quati tá fuçando. Volta daqui a pouco que tem achadinho.</p></div>`}
    </section>`;
  return layout({
    title, path: base, origin: c.origin, body, categories, activeCategory: opts.category?.slug ?? null, organization: !opts.category,
    description: opts.category ? `Achadinhos de ${opts.category.name.toLowerCase()} da Shopee e do Mercado Livre com preço conferido. A Fuçô fuça, você economiza.` : DEFAULT_DESCRIPTION,
  });
}

/** Tem pelo menos uma oferta com preço conferido há no máximo 60 min. */
export const isActive = (p: Product, now: Date): boolean => bestFresh(p, now) !== null;

/** /p/:slug que saiu da vitrine: 200 + noindex (quem chegou por link compartilhado vê o que tem hoje). */
export function endedPage(c: Ctx, slug: string, ativos: Product[]): string {
  const body = html`
    <div class="vazio encerrada"><h1 class="titulo-pagina">Essa oferta já acabou.</h1>
    <p>Achadinho bom some rápido. Veja o que a gente conferiu hoje.</p>
    <div class="botoes"><a class="fc-btn fc-btn-primario" href="/#ofertas">Ver ofertas de hoje</a>${grupoBtn(c.social, '')}</div></div>
    ${ativos.length ? html`<ul class="grade">${ativos.slice(0, 4).map((p, i) => card(p, i, c.now))}</ul>` : ''}`;
  return layout({ title: 'Essa oferta já acabou', path: `/p/${slug}`, origin: c.origin, noindex: true, body,
    description: 'Essa oferta saiu da vitrine. Veja os achadinhos conferidos hoje na Fuçô.' });
}

function oferta(o: Offer, now: Date, number: number): Raw {
  const pf = PLATFORM[o.platform];
  const fresh = isFresh(o.checkedAt, now);
  const ok = fresh && isAffiliateUrl(o.affiliateUrl, o.platform);
  return html`<section class="oferta" aria-labelledby="of-${o.platform}">
    <h2 id="of-${o.platform}">${pf.name}</h2>
    ${fresh ? html`${selo(o)}<p class="fc-card-hora">${conferido(o)}</p>` : html`<p class="conferindo">Conferindo preço</p><p class="nota">Estamos conferindo o preço de novo. O botão volta quando ele estiver certo.</p>`}
    ${ok ? html`<a class="fc-btn fc-btn-primario fc-btn-largo" href="/ir/${number}/${o.platform}" rel="sponsored nofollow noopener" target="_blank">${pf.button}<span class="sr"> (abre em outra aba)</span></a><p class="nota">Link de afiliado, #publi. Você paga o mesmo preço.</p>` : ''}
  </section>`;
}

export function productPage(c: Ctx, p: Product): string {
  const best = bestFresh(p, c.now);
  const body = html`
    <p class="migalhas"><a href="/">Início</a> › <a href="/c/${p.categorySlug}">${p.categoryName}</a></p>
    <article class="produto">
      <div class="produto-foto">${foto(p, { eager: true })}</div>
      <div class="produto-info">
        <div class="produto-tags"><span class="num"><span class="sr">Número </span>${p.number}</span>${offerTags(p.offers)}</div>
        <h1>${p.title}</h1>
        ${p.blurb ? html`<p class="blurb">${p.blurb}</p>${p.blurbAi ? html`<p>${IA}</p>` : ''}` : ''}
        ${p.offers.map((o) => oferta(o, c.now, p.number))}
      </div>
    </article>`;
  return layout({
    title: p.title, path: `/p/${p.slug}`, origin: c.origin, body, ogType: 'website', noindex: true, // ofertas expiram em horas
    description: best
      ? `${p.title} por ${formatBrl(best.priceCents)} na ${PLATFORM[best.platform].name}. ${conferido(best)}`
      : `${p.title} na ${p.offers.map((o) => PLATFORM[o.platform].name).join(' e ')}. A Fuçô está conferindo o preço.`,
  });
}

function texto(c: Ctx, path: string, title: string, description: string, inner: Raw): string {
  return layout({ title, path, origin: c.origin, description, body: html`<div class="texto">${inner}</div>` });
}

export function policyPage(c: Ctx, which: 'privacidade' | 'termos'): string {
  const pol = POLICIES[which];
  return texto(c, `/${which}`, pol.title.replace(/ da Fuçô$/, ''), `${pol.title}: o que a Fuçô faz e não faz com os seus dados e com as ofertas que divulga.`, raw(pol.html));
}

export const SOBRE_TITLE = 'O que é a Fuçô · achadinhos com preço conferido';
export const SOBRE_DESCRIPTION = 'A Fuçô garimpa ofertas da Shopee e do Mercado Livre, confere o preço e mostra a hora da conferência. Você compra direto na loja.';

function ondeMais(s: Social): Raw {
  const redes = (['instagram', 'tiktok'] as const).filter((k) => s[k]).map((k) =>
    html`<a class="fc-btn" href="${s[k]!}"${EXTERNO}>${ICON[k]}${REDE[k]}${novaAba}</a>`);
  if (!s.grupo && !redes.length) return raw('');
  return html`<h2>Onde mais achar a Fuçô</h2>
    <div class="botoes">${grupoBtn(s, 'fc-btn-primario')}${redes}</div>`;
}

export function aboutPage(c: Ctx): string {
  return layout({ title: 'O que é a Fuçô', fullTitle: SOBRE_TITLE, description: SOBRE_DESCRIPTION, path: '/sobre', origin: c.origin, organization: true, body: html`<div class="texto">
    <h1>O que é a Fuçô</h1>
    <p>A Fuçô é uma vitrine de achadinhos. A gente fuça a Shopee e o Mercado Livre atrás de produto útil com preço bom, confere o preço e mostra quando conferiu. Você vê a oferta aqui e compra direto na loja.</p>
    <h2>Como funciona</h2>
    <ol class="passos">
      <li><strong>A gente fuça.</strong> Procura produtos nas lojas e separa os que valem a pena.</li>
      <li><strong>A gente confere.</strong> Antes de uma oferta aparecer, o preço é conferido na loja. A hora da conferência fica na página.</li>
      <li><strong>Você compra na loja.</strong> O botão leva para a página do produto na Shopee ou no Mercado Livre. Pagamento, entrega e garantia são com a loja.</li>
    </ol>
    <h2>Por que é de graça?</h2>
    <p>Os links da Fuçô são links de afiliado. Quando você compra por eles, a loja paga uma comissão para a Fuçô. Você não paga nada a mais por isso. É por isso que tudo aqui tem a marca #publi.</p>
    <h2>Dá pra confiar?</h2>
    <ul class="confianca">
      <li><strong>Preço com hora.</strong> Toda oferta mostra quando o preço foi conferido. Se a conferência ficou velha, a gente esconde o preço e o botão até conferir de novo.</li>
      <li><strong>Desconto só se for de verdade.</strong> O "de/por" só aparece quando o preço anterior existiu de fato.</li>
      <li><strong>A gente não vende nada.</strong> Não pedimos cadastro, não guardamos cartão e não usamos cookies. A compra acontece no site da loja.</li>
      <li><strong>Feito com IA, com revisão.</strong> Parte dos textos e vídeos é feita com inteligência artificial e leva a marca "Feito com IA". Cada oferta passa pela aprovação de uma pessoa antes de ser publicada.</li>
      <li><strong>Empresa registrada.</strong> CNPJ 70.142.637/0001-06. Contato: <a href="mailto:${CONTACT_EMAIL}">${CONTACT_EMAIL}</a>.</li>
    </ul>
    ${ondeMais(c.social)}
  </div>` });
}

export function contactPage(c: Ctx): string {
  return texto(c, '/contato', 'Contato', 'Fale com a Fuçô por e-mail.', html`
    <h1>Contato</h1>
    <p>Achou um preço errado, um link quebrado ou quer falar de privacidade? Manda um e-mail:</p>
    <p><a class="fc-btn fc-btn-primario" href="mailto:${CONTACT_EMAIL}">${CONTACT_EMAIL}</a></p>
    <p>A gente não tem formulário nem chat: é só o e-mail.</p>`);
}

/** Valores do retorno do TikTok: só texto curto e imprimível. Acima do limite não mostra (um code real tem dezenas de caracteres). */
const TIKTOK_MAX = 512;
const tiktokValor = (v: string | null): string | null => (v && v.length <= TIKTOK_MAX && !/[\u0000-\u001f\u007f]/.test(v) ? v : null);

/**
 * Retorno do OAuth do TikTok (P15): só mostra o code e o state para a dona colar no CLI.
 * Não troca o code por token, não grava e não loga nada.
 */
export function tiktokReturnPage(c: Ctx, q: URLSearchParams): string {
  const code = tiktokValor(q.get('code'));
  const state = tiktokValor(q.get('state'));
  const error = tiktokValor(q.get('error'));
  const errorText = tiktokValor(q.get('error_description'));
  const grande = (q.get('code') ?? '').length > TIKTOK_MAX || (q.get('state') ?? '').length > TIKTOK_MAX;
  let inner: Raw;
  if (error) {
    inner = html`<h1>TikTok não autorizou</h1>
      <p>O TikTok devolveu um erro: <strong>${error}</strong>${errorText ? html` (${errorText})` : raw('')}.</p>
      <p>Nada foi salvo. Volte ao CLI e comece a autorização de novo.</p>`;
  } else if (code) {
    inner = html`<h1>Autorização recebida</h1>
      <p>Falta só um passo. Volte ao terminal onde o CLI está esperando e cole os dois valores abaixo quando ele pedir.</p>
      <h2>code</h2><pre class="codigo"><code>${code}</code></pre>
      <h2>state</h2><pre class="codigo"><code>${state ?? '(não veio)'}</code></pre>
      <p>Esta página não guarda nada. Feche-a depois de colar. O code vale por pouco tempo e só uma vez.</p>`;
  } else {
    inner = html`<h1>Retorno do TikTok</h1>
      <p>${grande ? 'O valor que chegou é grande demais para ser um code do TikTok.' : 'Nenhum code chegou nesta página.'} Ela só serve como destino da autorização do app, uma vez.</p>
      <p>Comece a autorização pelo CLI.</p>`;
  }
  return layout({ title: 'Retorno do TikTok', path: '/tiktok/retorno', origin: c.origin, noindex: true, description: 'Destino da autorização do app no TikTok.', body: html`<div class="texto">${inner}</div>` });
}

export function notFoundPage(c: Ctx, path: string): string {
  return layout({ title: 'Página não encontrada', path, origin: c.origin, noindex: true, description: 'Essa página não existe ou saiu do ar.', body: html`
    <div class="vazio"><h1 class="titulo-pagina">Fuçamos e não achamos.</h1>
    <p>Essa página não existe ou saiu do ar. Mas tem achadinho esperando.</p>
    <p><a class="fc-btn fc-btn-primario" href="/">Ver as ofertas</a></p></div>` });
}

export function errorPage(c: Ctx, path: string): string {
  return layout({ title: 'Vitrine fora do ar', path, origin: c.origin, noindex: true, description: 'A vitrine saiu do ar por um instante.', body: html`
    <div class="vazio"><h1 class="titulo-pagina">Deu ruim do nosso lado.</h1>
    <p>A vitrine saiu do ar por um instante. Tenta de novo daqui a pouco.</p>
    <p><a class="fc-btn fc-btn-primario" href="/">Tentar de novo</a></p></div>` });
}
