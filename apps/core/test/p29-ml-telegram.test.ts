// P29: Mercado Livre como segunda plataforma (entrada manual pelo Telegram).
// As páginas do ML aqui são HTML de teste no formato público (JSON-LD do schema.org + breadcrumb): nenhuma resposta
// real do ML foi gravada (daqui o ML responde com a verificação de conta).
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { validateAffiliateLink } from '@fuco/shared';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { loadAberturas } from '../src/agentes/aberturas.js';
import { loadAgentesConfig } from '../src/agentes/config.js';
import { createEntradaMl } from '../src/agentes/ml.js';
import { passosReais } from '../src/agentes/passos.js';
import { createAgentesService, type PassosDePreparo } from '../src/agentes/service.js';
import { createApprovalBot } from '../src/approval/bot.js';
import type { TelegramClient } from '../src/approval/telegram.js';
import { hashtagsDe, loadTiktokManualConfig } from '../src/channels/tiktok-manual.js';
import { agentCandidates, agentOpenings, clicks, listings, media, priceChecks, products, renderJobs } from '../src/db/schema.js';
import { linksMlNoTexto, idDaUrl, MlErro, resolverLink } from '../src/integrations/ml/link.js';
import { abaDoMl, createFontePagina, fotoJpg, loadMlConfig, parsePagina, type MlItem, type MlSource } from '../src/integrations/ml/pagina.js';
import type { ShopeeAdapter } from '../src/integrations/shopee/index.js';
import { loadCategorias } from '../src/integrations/shopee/categorias.js';
import { loadReviewRules } from '../src/review/rules.js';
import { importarCliques } from '../src/vitrine/cliques.js';
import { RULES, setupTestApp, type TestCtx } from './support/app.js';
import { NOW } from './support/package.js';

const ML = loadMlConfig();
const CFG = { ...loadAgentesConfig(), pausaEntreAbasMs: 0, llmEspacoMs: 0 };
const HOSTS = ['cf.shopee.com.br', 'http2.mlstatic.com'];
const MELI = 'https://meli.la/1AbCdEf';
const PROD_URL = 'https://produto.mercadolivre.com.br/MLB-4012345678-organizador-de-gaveta-_JM';

function pagina(o: { nome?: string; preco?: number | string; antigo?: string; disp?: string; seller?: string; caminho?: string[]; imagens?: string[]; canonical?: string } = {}) {
  const ld = {
    '@context': 'https://schema.org',
    '@type': 'Product',
    name: o.nome ?? 'Organizador de Gaveta Ajustável 6 Divisórias',
    image: o.imagens ?? ['https://http2.mlstatic.com/D_NQ_NP_123-MLB456-O.webp', 'https://http2.mlstatic.com/D_NQ_NP_789-MLB456-O.jpg'],
    description: 'Organiza talheres e utensílios. Divisórias ajustáveis.',
    offers: { '@type': 'Offer', price: o.preco ?? 39.9, priceCurrency: 'BRL', availability: `https://schema.org/${o.disp ?? 'InStock'}`, seller: { '@type': 'Organization', name: 'LOJA CASA BOA' } },
    aggregateRating: { '@type': 'AggregateRating', ratingValue: 4.7, reviewCount: 312 },
  };
  const bc = { '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: (o.caminho ?? ['Casa, Móveis e Decoração', 'Cozinha', 'Organização da Cozinha']).map((name, i) => ({ '@type': 'ListItem', position: i + 1, name })) };
  return `<!doctype html><html><head><title>x</title><link rel="canonical" href="${o.canonical ?? PROD_URL}">
<script type="application/ld+json">${JSON.stringify(ld)}</script><script type="application/ld+json">${JSON.stringify(bc)}</script></head>
<body>${o.antigo ? `<s class="andes-money-amount andes-money-amount--previous" role="img" aria-label="Antes: ${o.antigo}">` : ''}
<script>window.__PRELOADED_STATE__={"item":{"seller_id":${o.seller ?? '123456789'}}}</script></body></html>`;
}

const html = (body: string, status = 200, headers: Record<string, string> = {}) => new Response(body, { status, headers: { 'content-type': 'text/html', ...headers } });
const redirect = (to: string, status = 301) => new Response(null, { status, headers: { location: to } });

describe('links do ML', () => {
  test('acha links do ML no texto (vários, sem repetir, sem pontuação final) e ignora os outros', () => {
    expect(linksMlNoTexto(`olha ${MELI}, e https://www.mercadolivre.com.br/x/p/MLB123456?matt_tool=1). ${MELI} https://s.shopee.com.br/abc`)).toEqual([MELI, 'https://www.mercadolivre.com.br/x/p/MLB123456?matt_tool=1']);
  });
  test('id do anúncio pela URL: wid/item_id > /MLB-123 > /p/MLB (catálogo)', () => {
    expect(idDaUrl(PROD_URL)).toEqual({ id: 'MLB4012345678', catalogo: false });
    expect(idDaUrl('https://www.mercadolivre.com.br/kit/p/MLB19615317?wid=MLB3456789012&sid=x')).toEqual({ id: 'MLB3456789012', catalogo: false });
    expect(idDaUrl('https://www.mercadolivre.com.br/kit/p/MLB19615317')).toEqual({ id: 'MLB19615317', catalogo: true });
    expect(idDaUrl(MELI)).toBeNull();
    expect(idDaUrl('https://evil.com/MLB-4012345678')).toBeNull();
  });
  test('link de afiliado: meli.la e o longo com matt_tool valem; o do produto é recusado', () => {
    expect(validateAffiliateLink('ml', MELI, RULES).ok).toBe(true);
    expect(validateAffiliateLink('ml', 'https://www.mercadolivre.com.br/social/fuco?matt_tool=38524122&matt_word=fuco', RULES).ok).toBe(true);
    expect(validateAffiliateLink('ml', PROD_URL, RULES)).toEqual({ ok: false, reason: 'product_url_not_affiliate' });
    expect(validateAffiliateLink('ml', 'https://www.mercadolivre.com.br.evil.com/x?matt_tool=1', RULES).ok).toBe(false);
    expect(validateAffiliateLink('shopee', 'https://www.mercadolivre.com.br/x?matt_tool=1', RULES)).toEqual({ ok: false, reason: 'wrong_platform' });
  });
  test('resolve o meli.la pelos redirects (só hosts do ML) até o anúncio, sem abrir a página do produto', async () => {
    const f = vi.fn(async (u: string) => (u === MELI ? redirect('https://www.mercadolivre.com.br/social/fuco?matt_tool=1&url=x') : u.includes('/social/') ? redirect(PROD_URL, 302) : html('nunca')));
    const r = await resolverLink(MELI, { fetch: f as unknown as typeof fetch, userAgent: 'x', timeoutMs: 1000, maxRedirects: 5 });
    expect(r).toEqual({ url: PROD_URL, id: { id: 'MLB4012345678', catalogo: false } });
    expect(f).toHaveBeenCalledTimes(2);
  });
  test('verificação de conta no meio: lê o destino do `go` (sem atravessar a verificação); fora do ML é recusado', async () => {
    const go = `https://www.mercadolivre.com.br/gz/account-verification?go=${encodeURIComponent(PROD_URL)}&tid=1`;
    const f = vi.fn(async () => redirect(go));
    expect((await resolverLink(MELI, { fetch: f as unknown as typeof fetch, userAgent: 'x', timeoutMs: 1000, maxRedirects: 5 })).id.id).toBe('MLB4012345678');
    const fora = vi.fn(async () => redirect('https://evil.com/MLB-4012345678'));
    await expect(resolverLink(MELI, { fetch: fora as unknown as typeof fetch, userAgent: 'x', timeoutMs: 1000, maxRedirects: 5 })).rejects.toMatchObject({ motivo: 'redirect_fora_do_ml' });
  });
});

describe('página do anúncio (JSON-LD/HTML)', () => {
  test('título, preço, fotos (webp → jpg), vendedor, categorias, avaliação e descrição; sem "de" se a página não mostra', () => {
    const i = parsePagina(pagina(), PROD_URL);
    expect(i).toMatchObject({
      id: 'MLB4012345678', title: 'Organizador de Gaveta Ajustável 6 Divisórias', priceCents: 3990, originalPriceCents: null,
      imageUrls: ['https://http2.mlstatic.com/D_NQ_NP_123-MLB456-O.jpg', 'https://http2.mlstatic.com/D_NQ_NP_789-MLB456-O.jpg'],
      sellerId: '123456789', sellerName: 'LOJA CASA BOA', categorias: ['Casa, Móveis e Decoração', 'Cozinha', 'Organização da Cozinha'],
      rating: 4.7, reviews: 312, disponivel: true, url: PROD_URL,
    });
    expect(i.description).toContain('Organiza talheres');
  });
  test('preço antigo só quando a página mostra riscado (e maior que o preço)', () => {
    expect(parsePagina(pagina({ antigo: '59 reais com 90 centavos' }), PROD_URL).originalPriceCents).toBe(5990);
    expect(parsePagina(pagina({ antigo: '1.299 reais' }), PROD_URL).originalPriceCents).toBe(129900);
    expect(parsePagina(pagina({ antigo: '19 reais' }), PROD_URL).originalPriceCents).toBeNull();
  });
  test('esgotado vira indisponível; sem JSON-LD de produto é erro', () => {
    expect(parsePagina(pagina({ disp: 'OutOfStock' }), PROD_URL).disponivel).toBe(false);
    expect(() => parsePagina('<html></html>', PROD_URL)).toThrow(MlErro);
  });
  test('fonte: 404 = anúncio sumiu (null); verificação de conta = bloqueado (sem contornar)', async () => {
    const f404 = createFontePagina({ cfg: ML, fetch: (async () => new Response('x', { status: 404 })) as unknown as typeof fetch });
    expect(await f404.getItem(PROD_URL)).toBeNull();
    const fv = createFontePagina({ cfg: ML, fetch: (async () => redirect('https://www.mercadolivre.com.br/gz/account-verification?go=x', 302)) as unknown as typeof fetch });
    await expect(fv.getItem(PROD_URL)).rejects.toMatchObject({ motivo: 'bloqueado' });
    const ok = createFontePagina({ cfg: ML, fetch: (async () => html(pagina())) as unknown as typeof fetch });
    expect((await ok.getItem(PROD_URL))!.priceCents).toBe(3990);
  });
  test('aba pelo caminho de categorias (o mais específico primeiro); nada casa = null', () => {
    expect(abaDoMl(['Casa, Móveis e Decoração', 'Cozinha', 'Organização da Cozinha'], ML)).toBe('cozinha');
    expect(abaDoMl(['Casa, Móveis e Decoração', 'Banheiros'], ML)).toBe('casa');
    expect(abaDoMl(['Pet Shop', 'Cães'], ML)).toBe('pets');
    expect(abaDoMl(['Saúde', 'Suplementos Alimentares'], ML)).toBe('saude');
    expect(abaDoMl(['Ingressos'], ML)).toBeNull();
    expect(fotoJpg('https://cf.shopee.com.br/file/a.webp')).toBe('https://cf.shopee.com.br/file/a.webp');
  });
  test('TikTok: produto do ML leva #mercadolivre no lugar de #shopee', () => {
    const tk = loadTiktokManualConfig();
    expect(hashtagsDe(tk, null, 'ml')).toContain('#mercadolivre');
    expect(hashtagsDe(tk, null, 'ml')).not.toContain('#shopee');
    expect(hashtagsDe(tk, null)).toContain('#shopee');
  });
});

let ctx: TestCtx;
let root: string;
beforeAll(async () => {
  ctx = await setupTestApp();
  root = await mkdtemp(join(tmpdir(), 'midia-ml-'));
});
afterAll(async () => {
  await ctx.close();
  await rm(root, { recursive: true, force: true });
});
beforeEach(async () => {
  await ctx.reset();
  ctx.clock.set(NOW);
});

const item = (over: Partial<MlItem> = {}): MlItem => ({
  id: 'MLB4012345678', title: 'Organizador de Gaveta Ajustável 6 Divisórias', priceCents: 3990, originalPriceCents: null,
  imageUrls: ['https://http2.mlstatic.com/D_NQ_NP_123-O.jpg'], sellerId: '123456789', sellerName: 'LOJA CASA BOA',
  categorias: ['Casa, Móveis e Decoração', 'Cozinha'], rating: 4.7, reviews: 312, disponivel: true, url: PROD_URL, description: null, ...over,
});

function entrada(o: { itens?: Record<string, MlItem | null | Error>; alvo?: (l: string) => string; resolverFalha?: boolean; pendentes?: boolean } = {}) {
  const logs: Record<string, unknown>[] = [];
  const source: MlSource = {
    getItem: async (url) => {
      const x = o.itens && url in o.itens ? o.itens[url]! : item({ url });
      if (x instanceof Error) throw x;
      return x;
    },
  };
  // cada meli.la/<código> leva a um anúncio diferente: MLB400000000<n>
  const resolver = async (l: string) => {
    if (o.resolverFalha) throw new MlErro('bloqueado', 'o Mercado Livre pediu verificação de conta');
    const url = o.alvo ? o.alvo(l) : `https://produto.mercadolivre.com.br/MLB-40000000${l.length % 10}${l.slice(-1).charCodeAt(0) % 10}-x-_JM`;
    return { url, id: idDaUrl(url)! };
  };
  const svc = createEntradaMl({ db: ctx.db, cfg: CFG, mlCfg: { ...ML, pausaEntreChamadasMs: 0 }, linkRules: RULES, imageHosts: HOSTS, source, resolver, now: () => ctx.clock.now(), log: (l) => logs.push(l), ...(o.pendentes ? { pendentes: { casar: (a: Parameters<typeof ctx.app.mlLinks.casar>[0], l: string) => ctx.app.mlLinks.casar(a, l) } } : {}) });
  return { svc, logs };
}

describe('entrada pelo Telegram (/ml ou link colado)', () => {
  test('✅ link meli.la vira candidato `selected` do ML com o link ORIGINAL do Davi', async () => {
    const { svc } = entrada({ alvo: () => PROD_URL });
    const r = await svc.receber(`/ml ${MELI}`);
    expect(r).toBe('✅ MLB4012345678 – Organizador de Gaveta Ajustável 6 Divisórias – R$ 39,90 – na fila');
    const [c] = await ctx.db.select().from(agentCandidates);
    expect(c).toMatchObject({ itemId: 'MLB4012345678', status: 'selected', platform: 'ml', affiliateUrl: MELI, sourceUrl: PROD_URL, shopId: 'ml:123456789', aba: 'cozinha', priceCents: 3990 });
    // colado de novo: não duplica
    expect(await svc.receber(MELI)).toBe('↩️ MLB4012345678 – Organizador de Gaveta Ajustável 6 Divisórias – já recebido (na fila)');
  });
  test('vários links numa mensagem: uma linha por link; texto sem link do ML não é dele', async () => {
    const { svc } = entrada();
    const r = await svc.receber(`achei esses: https://meli.la/AAA1 https://meli.la/BBB2 e https://www.mercadolivre.com.br/p/MLB123456`);
    const linhas = r!.split('\n');
    expect(linhas).toHaveLength(3);
    expect(linhas[0]).toMatch(/^✅ MLB\d+ – .* – R\$ 39,90 – na fila$/);
    expect(linhas[2]).toMatch(/^❌ .* – isso é o link do produto, não o seu link de afiliado/);
    expect(await svc.receber('bom dia')).toBeNull();
    expect(await svc.receber('/ml')).toMatch(/^Uso: \/ml <link>/);
  });
  test('categoria proibida (título ou caminho) e personalizado: ❌ com o motivo, registrado como pulado', async () => {
    const { svc } = entrada({
      itens: {
        'https://produto.mercadolivre.com.br/MLB-4000000001-a-_JM': item({ id: 'MLB4000000001', title: 'Whey Protein Concentrado 900g', url: 'https://produto.mercadolivre.com.br/MLB-4000000001-a-_JM' }),
        'https://produto.mercadolivre.com.br/MLB-4000000002-a-_JM': item({ id: 'MLB4000000002', title: 'Kit Gel Íntimo', categorias: ['Sex Shop'], url: 'https://produto.mercadolivre.com.br/MLB-4000000002-a-_JM' }),
        'https://produto.mercadolivre.com.br/MLB-4000000003-a-_JM': item({ id: 'MLB4000000003', title: 'Caneca Personalizada com Nome', url: 'https://produto.mercadolivre.com.br/MLB-4000000003-a-_JM' }),
      },
      alvo: (l) => `https://produto.mercadolivre.com.br/MLB-400000000${l.slice(-1)}-a-_JM`,
    });
    const r = (await svc.receber('https://meli.la/X1 https://meli.la/X2 https://meli.la/X3'))!.split('\n');
    expect(r[0]).toMatch(/^❌ MLB4000000001 – Whey Protein .* – recusado: Remédios, suplementos/);
    expect(r[1]).toMatch(/^❌ MLB4000000002 – .* – recusado: Produtos adultos e sex shop$/);
    expect(r[2]).toMatch(/recusado: produto personalizado/);
    const rows = await ctx.db.select({ s: agentCandidates.status, m: agentCandidates.skipReason }).from(agentCandidates).orderBy(agentCandidates.itemId);
    expect(rows).toEqual([{ s: 'skipped', m: 'proibida:remedios_saude' }, { s: 'skipped', m: 'proibida:adulto' }, { s: 'skipped', m: 'personalizado' }]);
  });
  test('limite por vendedor no dia (o 3º do mesmo vendedor fica para amanhã, sem registro)', async () => {
    const { svc } = entrada({ alvo: (l) => `https://produto.mercadolivre.com.br/MLB-500000000${l.slice(-1)}-a-_JM` });
    const r = (await svc.receber('https://meli.la/V1 https://meli.la/V2 https://meli.la/V3'))!.split('\n');
    expect(r[0]).toMatch(/^✅/);
    expect(r[1]).toMatch(/^✅/);
    expect(r[2]).toMatch(/^⏸️ MLB5000000003 – .* – o vendedor LOJA CASA BOA já tem 2 hoje \(limite 2\); mande de novo amanhã$/);
    expect(await ctx.db.select().from(agentCandidates)).toHaveLength(2);
  });
  test('anúncio sumido, esgotado ou bloqueio anti-robô: ❌ com o motivo, nada entra', async () => {
    const urls = [1, 2, 3].map((n) => `https://produto.mercadolivre.com.br/MLB-600000000${n}-a-_JM`);
    const { svc } = entrada({
      itens: { [urls[0]!]: null, [urls[1]!]: item({ disponivel: false }), [urls[2]!]: new MlErro('bloqueado', 'x') },
      alvo: (l) => urls[Number(l.slice(-1)) - 1]!,
    });
    const r = (await svc.receber('https://meli.la/Z1 https://meli.la/Z2 https://meli.la/Z3'))!.split('\n');
    expect(r[0]).toBe('❌ MLB6000000001 – o anúncio não existe mais');
    expect(r[1]).toMatch(/anúncio sem estoque ou pausado$/);
    expect(r[2]).toMatch(/bloqueou a leitura do anúncio \(verificação anti-robô\)/);
    expect(await ctx.db.select().from(agentCandidates)).toHaveLength(0);
  });
  test('bot: mensagem com link do ML vai para a entrada e a resposta volta no chat; /reprovar segue igual', async () => {
    const sent: string[] = [];
    const tg = { sendMessage: vi.fn(async (_c: number, t: string) => { sent.push(t); return { message_id: 1, chat: { id: 7 } }; }) } as unknown as TelegramClient;
    const b = createApprovalBot({
      db: ctx.db, approval: ctx.app.approval, tg, rules: { ...loadReviewRules(), links: RULES }, allowedChatIds: [7], mediaRoot: root,
      now: () => ctx.clock.now(), log: () => {}, textoLivre: async (t) => (t.includes('meli.la') ? '✅ MLB1 – x – R$ 1,00 – na fila' : null),
    });
    await b.handleUpdate({ update_id: 1, message: { message_id: 1, from: { id: 7 }, chat: { id: 7 }, text: MELI } });
    await b.handleUpdate({ update_id: 2, message: { message_id: 2, from: { id: 7 }, chat: { id: 7 }, text: 'oi' } });
    await b.handleUpdate({ update_id: 3, message: { message_id: 3, from: { id: 99 }, chat: { id: 99 }, text: MELI } });
    expect(sent).toEqual(['✅ MLB1 – x – R$ 1,00 – na fila']);
  });
});

/** Fetch de mentira: página do anúncio (preço mutável) e a foto JPEG do CDN do ML. */
function fetchMl(estado: { preco: number; antigo?: string; status?: number; disp?: string }) {
  const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from('foto do anúncio do ML')]);
  return (async (u: string | URL) => {
    const url = String(u);
    if (url.startsWith('https://http2.mlstatic.com/')) return new Response(new Uint8Array(JPEG), { headers: { 'content-type': 'image/jpeg' } });
    if (estado.status) return new Response('x', { status: estado.status });
    return html(pagina({ preco: estado.preco / 100, ...(estado.antigo ? { antigo: estado.antigo } : {}), ...(estado.disp ? { disp: estado.disp } : {}) }));
  }) as unknown as typeof fetch;
}

describe('preparo e recheck pela mesma fonte', () => {
  async function candidato() {
    const [c] = await ctx.db
      .insert(agentCandidates)
      .values({ day: '2026-11-26', itemId: 'MLB4012345678', shopId: 'ml:123456789', title: 'Organizador de Gaveta Ajustável 6 Divisórias', aba: 'cozinha', status: 'selected', platform: 'ml', affiliateUrl: MELI, sourceUrl: PROD_URL, priceCents: 3990 })
      .returning();
    return c!;
  }
  const passos = (estado: Parameters<typeof fetchMl>[0]) => {
    const f = fetchMl(estado);
    const rules = { allowedHosts: HOSTS, allowedTypes: ['image/jpeg' as const, 'image/png' as const, 'image/webp' as const], maxBytes: 10_000_000, timeoutMs: 5000, maxRedirects: 2, licenses: { ml_pagina: 'imagem do anúncio do Mercado Livre, uso afiliado' } };
    return passosReais({
      db: ctx.db, linkRules: RULES, shopee: {} as ShopeeAdapter, categorias: loadCategorias(), media: { root, rules, fetch: f }, now: () => ctx.clock.now(),
      ml: { source: createFontePagina({ cfg: ML, fetch: f }), cfg: ML },
    });
  };

  test('prepara: produto + listing do ML com o link original, foto ml_pagina, preço sem "de" inventado, descrição e aba', async () => {
    const c = await candidato();
    const r = await passos({ preco: 3990 }).prepararProduto(c);
    expect(r).toMatchObject({ priceCents: 3990, affiliateUrl: MELI });
    const [l] = await ctx.db.select().from(listings).where(eq(listings.productId, r!.productId));
    expect(l).toMatchObject({ platform: 'ml', affiliateUrl: MELI, sourceUrl: PROD_URL, linkSource: 'manual', priceCents: 3990, originalPriceCents: null, fucoCategory: 'cozinha', rating: 4.7 });
    expect(l!.description).toContain('Organiza talheres');
    expect(l!.priceCheckedAt).not.toBeNull();
    const fotos = await ctx.db.select().from(media).where(eq(media.productId, r!.productId));
    expect(fotos.map((f) => [f.origin, f.mimeType, f.license])).toEqual([['ml_pagina', 'image/jpeg', 'imagem do anúncio do Mercado Livre, uso afiliado']]);
    const [p] = await ctx.db.select().from(products).where(eq(products.id, r!.productId));
    expect(p!.status).toBe('extracted');
  });
  test('recheck: preço novo entra no listing (o "de" nunca vem do histórico); anúncio sumido/esgotado = offer_not_found', async () => {
    const c = await candidato();
    const { productId } = (await passos({ preco: 3990 }).prepararProduto(c))!;
    await passos({ preco: 2990 }).recheck(productId);
    let [l] = await ctx.db.select().from(listings).where(eq(listings.productId, productId));
    expect([l!.priceCents, l!.originalPriceCents]).toEqual([2990, null]); // caiu de 39,90, mas a página não mostra "de"
    await passos({ preco: 2990, antigo: '49 reais com 90 centavos' }).recheck(productId);
    [l] = await ctx.db.select().from(listings).where(eq(listings.productId, productId));
    expect([l!.priceCents, l!.originalPriceCents]).toEqual([2990, 4990]);
    expect(await ctx.db.select().from(priceChecks).where(eq(priceChecks.listingId, l!.id))).toHaveLength(3);
    await expect(passos({ preco: 2990, status: 404 }).recheck(productId)).rejects.toMatchObject({ reason: 'offer_not_found' });
    await expect(passos({ preco: 2990, disp: 'OutOfStock' }).recheck(productId)).rejects.toMatchObject({ reason: 'offer_not_found' });
  });
});

describe('agentes: candidato do ML na esteira de sempre', () => {
  function svc(o: { passos: PassosDePreparo; notify?: (t: string) => Promise<void>; random?: () => number }) {
    return createAgentesService({
      db: ctx.db, cfg: CFG, aberturas: loadAberturas(), now: ctx.clock.now, random: o.random ?? (() => 0), approval: ctx.app.approval, budget: ctx.controller,
      rules: { ...loadReviewRules(), links: RULES }, categorias: loadCategorias(), imageHosts: HOSTS, passos: o.passos, notify: o.notify, log: () => {},
    });
  }
  test('roteiro do produto do ML nunca usa abertura que cita a Shopee', async () => {
    const scripts: string[] = [];
    const passos: PassosDePreparo = {
      async prepararProduto(c) {
        const r = await ctx.post('/v1/products', { title: c.title, category: c.aba, researchReason: 'ml' });
        await ctx.post('/v1/listings', { productId: r.body.id, platform: 'ml', affiliateUrl: MELI, linkSource: 'manual' });
        return { productId: r.body.id, priceCents: 3990, affiliateUrl: MELI };
      },
      recheck: async () => {},
      enfileirar: async (productId, { script }) => {
        scripts.push(script);
        await ctx.db.insert(renderJobs).values({ productId, status: 'queued', props: {} as never });
      },
    };
    // random fixo em cada posição do pool: nenhuma escolha pode trazer "Shopee"
    for (let k = 0; k < 6; k++) {
      await ctx.reset();
      ctx.clock.set(NOW);
      await ctx.db.insert(agentCandidates).values({ day: '2026-11-26', itemId: `MLB70000000${k}`, shopId: 'ml:1', title: `Organizador de Gaveta Modelo ${k}`, aba: 'achadinhos', status: 'selected', platform: 'ml', affiliateUrl: MELI, sourceUrl: PROD_URL });
      await svc({ passos, random: () => k / 6 }).preparar();
    }
    expect(scripts).toHaveLength(6);
    for (const s of scripts) expect(s).not.toMatch(/shopee/i);
    const [ab] = await ctx.db.select().from(agentOpenings);
    expect(ab!.text).not.toMatch(/shopee/i);
  });
  test('link do ML que falha no preparo avisa no Telegram (a Shopee não avisa)', async () => {
    const avisos: string[] = [];
    const passos: PassosDePreparo = {
      prepararProduto: async () => {
        const { RuleError } = await import('../src/errors.js');
        throw new RuleError(404, 'offer_not_found', 'o anúncio do Mercado Livre não existe mais');
      },
      recheck: async () => {},
      enfileirar: async () => {},
    };
    await ctx.db.insert(agentCandidates).values({ day: '2026-11-26', itemId: 'MLB7100000001', shopId: 'ml:1', title: 'Organizador', aba: 'casa', status: 'selected', platform: 'ml', affiliateUrl: MELI, sourceUrl: PROD_URL });
    await ctx.db.insert(agentCandidates).values({ day: '2026-11-26', itemId: '999', shopId: '1', title: 'Outro da Shopee', aba: 'casa', status: 'selected' });
    await svc({ passos, notify: async (t) => void avisos.push(t) }).preparar();
    await svc({ passos, notify: async (t) => void avisos.push(t) }).preparar();
    expect(avisos).toEqual(['❌ MLB7100000001 – Organizador – saiu da fila: offer_not_found: o anúncio do Mercado Livre não existe mais']);
  });
});

describe('cliques da vitrine', () => {
  test('importa do D1 para `clicks` (pelo nº da vitrine + loja), sem duplicar, e apaga do D1 os importados', async () => {
    const p = await ctx.post('/v1/products', { title: 'Organizador ML', category: 'casa', researchReason: 'x' });
    const l = await ctx.post('/v1/listings', { productId: p.body.id, platform: 'ml', affiliateUrl: MELI, linkSource: 'manual' });
    const [prod] = await ctx.db.select().from(products).where(eq(products.id, p.body.id));
    const d1Rows = [
      { id: 1, product_number: prod!.vitrineNumber, platform: 'ml', clicked_at: NOW.toISOString() },
      { id: 2, product_number: prod!.vitrineNumber, platform: 'ml', clicked_at: NOW.toISOString() },
      { id: 3, product_number: 999999, platform: 'shopee', clicked_at: NOW.toISOString() },
    ];
    const apagados: string[] = [];
    const d1 = { query: async () => d1Rows as never[], batch: async (s: { sql: string }[]) => void apagados.push(...s.map((x) => x.sql)) };
    expect(await importarCliques(ctx.db, d1)).toEqual({ importados: 2, descartados: 1 });
    expect(await importarCliques(ctx.db, d1)).toEqual({ importados: 2, descartados: 1 }); // de novo: onConflictDoNothing
    const cs = await ctx.db.select().from(clicks);
    expect(cs.map((c) => [c.listingId, c.externalId])).toEqual([[l.body.id, 'd1:1'], [l.body.id, 'd1:2']]);
    expect(apagados).toEqual(['DELETE FROM clicks WHERE id <= 3', 'DELETE FROM clicks WHERE id <= 3']);
  });
});

describe('P29c: link do Telegram resolve pedido de link do ML pendente', () => {
  async function pendente(url: string, n = 1) {
    const productId = (await ctx.post('/v1/products', { title: `Organizador ${n}`, category: 'casa', researchReason: 'teste' })).body.id as string;
    const r = await ctx.app.mlLinks.pedir(productId, url); // flag ml_linker desligada: nasce manual
    expect(r.status).toBe('manual_pending');
    return { productId, id: r.id };
  }

  test('casa pelo MLB depois do redirect: o link vira o listing manual do pedido, não produto novo', async () => {
    const a = await pendente(PROD_URL, 1);
    await pendente('https://produto.mercadolivre.com.br/MLB-4099999999-outro-_JM', 2);
    const { svc } = entrada({ alvo: () => PROD_URL, pendentes: true });
    expect(await svc.receber(`/ml ${MELI}`)).toMatch(/^🔗 #\d+ Organizador 1 – link do ML salvo \(pelo MLB\)$/);
    expect((await ctx.db.select().from(listings).where(eq(listings.productId, a.productId)))[0]).toMatchObject({ platform: 'ml', affiliateUrl: MELI, linkSource: 'manual' });
    expect(await ctx.db.select().from(agentCandidates)).toHaveLength(0);
  });

  test('link não abriu e há um único pendente: vai para ele; colado em lote, cada um no seu', async () => {
    const a = await pendente(PROD_URL, 1);
    const { svc } = entrada({ resolverFalha: true, pendentes: true });
    expect(await svc.receber(MELI)).toMatch(/link do ML salvo \(único pedido pendente\)$/);
    expect((await ctx.db.select().from(listings).where(eq(listings.productId, a.productId)))).toHaveLength(1);
    // lote: dois pendentes, dois links colados que levam a cada um
    const b = await pendente('https://produto.mercadolivre.com.br/MLB-4000000011-b-_JM', 2);
    const c = await pendente('https://produto.mercadolivre.com.br/MLB-4000000012-c-_JM', 3);
    const { svc: s2 } = entrada({ alvo: (l) => `https://produto.mercadolivre.com.br/MLB-40000000${l.slice(-2)}-x-_JM`, pendentes: true });
    const r = (await s2.receber('https://meli.la/Zz11 https://meli.la/Zz12'))!.split('\n');
    expect(r).toHaveLength(2);
    expect(r.every((x) => x.includes('link do ML salvo (pelo MLB)'))).toBe(true);
    for (const p of [b, c]) expect(await ctx.db.select().from(listings).where(eq(listings.productId, p.productId))).toHaveLength(1);
  });

  test('sem casamento (outro anúncio, mesmo com 1 pendente): segue como produto novo', async () => {
    const a = await pendente('https://produto.mercadolivre.com.br/MLB-4099999999-outro-_JM', 1);
    const { svc } = entrada({ alvo: () => PROD_URL, pendentes: true });
    expect(await svc.receber(MELI)).toMatch(/^✅ MLB4012345678 – .* – na fila$/);
    expect(await ctx.db.select().from(listings).where(eq(listings.productId, a.productId))).toHaveLength(0);
  });
});
