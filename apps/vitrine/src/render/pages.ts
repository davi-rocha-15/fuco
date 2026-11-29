import type { Category, Product, Offer } from '../data.ts';
import { formatBrl, formatChecked, isFresh } from '../format.ts';
import { html, raw, type Raw } from '../html.ts';
import { ASSET } from '../generated/assets.ts';
import { POLICIES } from '../generated/policies.ts';
import { isAffiliateUrl, safeImage, type Platform } from '../security.ts';
import { CONTACT_EMAIL, DEFAULT_DESCRIPTION, IA, layout, tag, type Page } from './layout.ts';

const PLATFORM: Record<Platform, { name: string; button: string }> = {
  shopee: { name: 'Shopee', button: 'Ver na Shopee' },
  ml: { name: 'Mercado Livre', button: 'Ver no Mercado Livre' },
};

/** Tags das lojas separadas por espaço: sem ele o texto sai colado ("Mercado LivreShopee") em leitor de tela e texto puro. */
const offerTags = (offers: { platform: Platform }[]): Raw => raw(offers.map((o) => tag('', PLATFORM[o.platform].name).toString()).join(' '));

export type Ctx = { origin: string; now: Date };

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
    <div class="hero">
      <h1 class="titulo-pagina">${title}</h1>
      <p>${opts.category ? `Achadinhos de ${opts.category.name.toLowerCase()} com o preço visto agora.` : 'Achadinhos da Shopee e do Mercado Livre com o preço visto agora. Toca no que te interessa.'}</p>
    </div>
    ${platformFilter(base, opts.platform)}
    ${products.length
      ? html`<ul class="grade">${products.map((p, i) => card(p, i, c.now))}</ul>`
      : html`<div class="vazio"><h2 class="titulo-pagina">Nada por aqui… ainda.</h2><p>O quati tá fuçando. Volta daqui a pouco que tem achadinho.</p></div>`}`;
  return layout({
    title, path: base, origin: c.origin, body, categories, activeCategory: opts.category?.slug ?? null,
    description: opts.category ? `Achadinhos de ${opts.category.name.toLowerCase()} da Shopee e do Mercado Livre com preço conferido. A Fuçô fuça, você economiza.` : DEFAULT_DESCRIPTION,
  });
}

function oferta(o: Offer, now: Date): Raw {
  const pf = PLATFORM[o.platform];
  const fresh = isFresh(o.checkedAt, now);
  const ok = fresh && isAffiliateUrl(o.affiliateUrl, o.platform);
  return html`<section class="oferta" aria-labelledby="of-${o.platform}">
    <h2 id="of-${o.platform}">${pf.name}</h2>
    ${fresh ? html`${selo(o)}<p class="fc-card-hora">${conferido(o)}</p>` : html`<p class="conferindo">Conferindo preço</p><p class="nota">Estamos conferindo o preço de novo. O botão volta quando ele estiver certo.</p>`}
    ${ok ? html`<a class="fc-btn fc-btn-primario fc-btn-largo" href="${o.affiliateUrl}" rel="sponsored nofollow noopener" target="_blank">${pf.button}<span class="sr"> (abre em outra aba)</span></a><p class="nota">Link de afiliado, #publi. Você paga o mesmo preço.</p>` : ''}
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
        ${p.offers.map((o) => oferta(o, c.now))}
      </div>
    </article>`;
  return layout({
    title: p.title, path: `/p/${p.slug}`, origin: c.origin, body, ogType: 'website',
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

export function howPage(c: Ctx): string {
  return texto(c, '/como-funciona', 'Como funciona', 'Como a Fuçô escolhe, confere e mostra os preços, e como ganha com isso.', html`
    <h1>Como funciona</h1>
    <p>A Fuçô fuça Shopee e Mercado Livre atrás de achadinho e mostra o preço que vale a pena. A gente não vende nada: você compra direto na loja.</p>
    <h2>O preço tem hora</h2>
    <p>Todo preço aparece com o horário em que foi conferido. O botão de compra só aparece se a conferência tem no máximo 60 minutos. Passou disso, a gente mostra “Conferindo preço” e espera conferir de novo. Mesmo assim, preço pode mudar a qualquer momento.</p>
    <h2>O DE só aparece quando é de verdade</h2>
    <p>O preço “DE” riscado só entra quando vem da própria loja e é maior que o preço de agora. Sem preço cheio confiável, a gente mostra só o “POR”.</p>
    <h2>Como a Fuçô ganha</h2>
    <p>Os links dos botões são links de afiliado. Ganhamos comissão quando você compra por eles, sem custo extra para você. Por isso tudo aqui leva a etiqueta <strong>#publi</strong>.</p>
    <h2>Feito com IA</h2>
    <p>Parte dos textos é escrita com ajuda de inteligência artificial e leva a etiqueta “Feito com IA”. O preço e o link vêm da loja, não da IA.</p>
    <h2>Dúvida ou problema?</h2>
    <p>Fala com a gente em <a href="/contato">Contato</a>. Veja também a <a href="/privacidade">Política de Privacidade</a> e os <a href="/termos">Termos de Uso</a>.</p>`);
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
