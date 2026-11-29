import { describe, expect, it } from 'vitest';
import { externalRefs, makeApp, ORIGIN } from './helpers/app.ts';
import { seed } from './helpers/seed.ts';

const IG = 'https://www.instagram.com/fuco_01/';
const TT = 'https://www.tiktok.com/@fuco_01';
const GRUPO = 'https://chat.whatsapp.com/AbCdEfGh123';
const TUDO = { VITRINE_GRUPO_WHATSAPP: 'true', GRUPO_WHATSAPP_URL: GRUPO, INSTAGRAM_URL: IG, TIKTOK_URL: TT };
const faixa = (t: string) => /<section class="faixa"[\s\S]*?<\/section>/.exec(t)?.[0] ?? '';

describe('faixa de entrada na home', () => {
  it('fica acima das ofertas, com título, linha, âncora e link para /sobre', async () => {
    const app = makeApp();
    seed(app.db, [{ slug: 'a', title: 'Achadinho A' }]);
    const { text } = await app.get('/');
    const f = faixa(text);
    expect(f).toContain('Fucei e achei.');
    expect(f).toContain('Achadinhos da Shopee e do Mercado Livre, com preço conferido.');
    expect(f).toMatch(/<a class="fc-btn[^"]*" href="#ofertas">Ver ofertas de hoje<\/a>/);
    expect(f).toMatch(/<a [^>]*href="\/sobre"[^>]*>O que é a Fuçô\?<\/a>/);
    expect(text).toContain('id="ofertas"');
    expect(text.indexOf('class="faixa"')).toBeLessThan(text.indexOf('Achadinho A'));
  });

  it('flag desligada: sem botão do grupo, mesmo com link em config', async () => {
    const app = makeApp({ ...TUDO, VITRINE_GRUPO_WHATSAPP: 'false' });
    const f = faixa((await app.get('/')).text);
    expect(f).not.toContain('Entrar no grupo de promoções');
    expect(f).not.toContain('chat.whatsapp.com');
  });

  it('flag ligada sem link: sem botão do grupo', async () => {
    const app = makeApp({ VITRINE_GRUPO_WHATSAPP: 'true' });
    expect(faixa((await app.get('/')).text)).not.toContain('Entrar no grupo de promoções');
  });

  it('flag ligada com link: botão do grupo', async () => {
    const app = makeApp(TUDO);
    const f = faixa((await app.get('/')).text);
    expect(f).toMatch(new RegExp(`<a [^>]*href="${GRUPO}"[^>]*>Entrar no grupo de promoções`));
  });

  it('ícone sem link não aparece; com link, aparece com nome acessível', async () => {
    const sem = faixa((await makeApp().get('/')).text);
    expect(sem).not.toContain('instagram.com');
    expect(sem).not.toContain('tiktok.com');
    expect(sem).not.toContain('Instagram');
    expect(sem).not.toContain('TikTok');

    const so = faixa((await makeApp({ INSTAGRAM_URL: IG }).get('/')).text);
    expect(so).toMatch(new RegExp(`<a [^>]*href="${IG}"[^>]*>`));
    expect(so).toContain('Instagram');
    expect(so).not.toContain('TikTok');
  });

  it('link de config fora do host esperado é ignorado', async () => {
    const app = makeApp({ VITRINE_GRUPO_WHATSAPP: 'true', GRUPO_WHATSAPP_URL: 'https://evil.example/g', INSTAGRAM_URL: 'javascript:alert(1)', TIKTOK_URL: 'http://www.tiktok.com/@x' });
    const { text } = await app.get('/');
    expect(text).not.toContain('evil.example');
    expect(text).not.toContain('javascript:');
    expect(text).not.toContain('http://www.tiktok.com');
    expect(faixa(text)).not.toContain('Entrar no grupo');
  });

  it('com tudo ligado, os únicos links externos novos são grupo e redes, com rel="noopener"', async () => {
    const app = makeApp(TUDO);
    seed(app.db, [{ slug: 'ok' }]);
    for (const p of ['/', '/sobre', '/p/sumiu']) {
      for (const r of externalRefs((await app.get(p)).text)) {
        if (r.tag === 'img' || r.rel.includes('sponsored')) continue;
        expect([GRUPO, IG, TT], `${p}: ${r.url}`).toContain(r.url);
        expect(r.rel, p).toBe('noopener');
      }
    }
  });

  it('categoria não ganha a faixa', async () => {
    const app = makeApp(TUDO);
    seed(app.db, [{ slug: 'a', category: 'casa' }]);
    expect((await app.get('/c/casa')).text).not.toContain('class="faixa"');
  });
});

describe('/sobre', () => {
  it('title, description e textos', async () => {
    const { status, text } = await makeApp().get('/sobre');
    expect(status).toBe(200);
    expect(text).toContain('<title>O que é a Fuçô · achadinhos com preço conferido</title>');
    expect(text).toContain('<meta name="description" content="A Fuçô garimpa ofertas da Shopee e do Mercado Livre, confere o preço e mostra a hora da conferência. Você compra direto na loja.">');
    expect(text).toContain('<h1>O que é a Fuçô</h1>');
    for (const h of ['Como funciona', 'Por que é de graça?', 'Dá pra confiar?']) expect(text).toContain(`<h2>${h}</h2>`);
    expect(text).toContain('A Fuçô é uma vitrine de achadinhos. A gente fuça a Shopee e o Mercado Livre atrás de produto útil com preço bom, confere o preço e mostra quando conferiu. Você vê a oferta aqui e compra direto na loja.');
    expect(text).toContain('Pagamento, entrega e garantia são com a loja.');
    expect(text).toContain('É por isso que tudo aqui tem a marca #publi.');
    expect(text).toContain('O "de/por" só aparece quando o preço anterior existiu de fato.');
    expect(text).toContain('CNPJ 70.142.637/0001-06');
    expect(text).toContain('href="mailto:fuco48011@gmail.com"');
    expect(text).toContain('Fuçô?');
    expect(text).toContain('href="/privacidade"');
    expect(text).toContain('href="/termos"');
    expect(text).not.toContain('noindex');
  });

  it('"Onde mais achar a Fuçô": segue a flag e o config', async () => {
    const tudo = (await makeApp(TUDO).get('/sobre')).text;
    expect(tudo).toContain('<h2>Onde mais achar a Fuçô</h2>');
    expect(tudo).toContain(GRUPO);
    expect(tudo).toContain(IG);
    expect(tudo).toContain(TT);
    const semGrupo = (await makeApp({ INSTAGRAM_URL: IG }).get('/sobre')).text;
    expect(semGrupo).not.toContain('Entrar no grupo de promoções');
    expect(semGrupo).not.toContain('tiktok.com');
    expect(semGrupo).toContain(IG);
  });

  it('/como-funciona dá 301 para /sobre; nenhum link interno aponta para /como-funciona', async () => {
    const app = makeApp();
    const { status, res } = await app.get('/como-funciona');
    expect(status).toBe(301);
    expect(res.headers.get('location')).toBe(`${ORIGIN}/sobre`);
    seed(app.db, [{ slug: 'ok' }]);
    for (const p of ['/', '/sobre', '/p/ok', '/privacidade', '/contato', '/nao-existe']) {
      expect((await app.get(p)).text, p).not.toContain('/como-funciona');
    }
  });
});

describe('oferta encerrada (/p/:slug fora da vitrine)', () => {
  it('responde 200 com noindex, texto da marca e até 4 ofertas ativas', async () => {
    const app = makeApp();
    seed(app.db, [
      ...[1, 2, 3, 4, 5].map((i) => ({ slug: `ativa-${i}`, title: `Ativa ${i}`, minAgo: i })),
      { slug: 'velha', title: 'Preço Velho', minAgo: 0, offers: [{ minAgo: 120 }] },
    ]);
    const { status, text, res } = await app.get('/p/sumiu');
    expect(status).toBe(200);
    expect(text).toContain('<meta name="robots" content="noindex">');
    expect(res.headers.get('x-robots-tag')).toContain('noindex');
    expect(text).toContain('Essa oferta já acabou.');
    expect(text).toContain('Achadinho bom some rápido. Veja o que a gente conferiu hoje.');
    expect(text).toMatch(/href="\/#ofertas">Ver ofertas de hoje</);
    const cards = [...text.matchAll(/<article class="fc-card">/g)];
    expect(cards).toHaveLength(4);
    expect(text).not.toContain('Preço Velho');
    expect(text).toContain('Ativa 1');
    expect(text).not.toContain('Ativa 5');
  });

  it('botão do grupo segue a flag', async () => {
    expect((await makeApp().get('/p/sumiu')).text).not.toContain('Entrar no grupo de promoções');
    expect((await makeApp(TUDO).get('/p/sumiu')).text).toContain('Entrar no grupo de promoções');
  });

  it('slug malformado continua 404', async () => {
    for (const p of ['/p/..%2f..', '/p/UPPER', '/p/']) expect((await makeApp().get(p)).status, p).toBe(404);
  });
});

describe('SEO', () => {
  it('/p/:slug ativo sempre com noindex', async () => {
    const app = makeApp();
    seed(app.db, [{ slug: 'ok' }]);
    const { text, res } = await app.get('/p/ok');
    expect(text).toContain('<meta name="robots" content="noindex">');
    expect(res.headers.get('x-robots-tag')).toContain('noindex');
  });

  it('sitemap só com /, /sobre, /privacidade e /termos', async () => {
    const app = makeApp();
    seed(app.db, [{ slug: 'um' }]);
    const { text } = await app.get('/sitemap.xml');
    const locs = [...text.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
    expect(locs).toEqual(['/', '/sobre', '/privacidade', '/termos'].map((p) => `${ORIGIN}${p}`));
  });

  it('JSON-LD Organization na home e em /sobre; sem Product/Offer em lugar nenhum', async () => {
    const app = makeApp(TUDO);
    seed(app.db, [{ slug: 'ok' }]);
    for (const p of ['/', '/sobre']) {
      const { text } = await app.get(p);
      const m = /<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(text);
      expect(m, p).not.toBeNull();
      const ld = JSON.parse(m![1]!);
      expect(ld).toMatchObject({ '@context': 'https://schema.org', '@type': 'Organization', name: 'Fuçô', url: `${ORIGIN}/`, email: 'fuco48011@gmail.com' });
      expect(ld.logo).toMatch(new RegExp(`^${ORIGIN}/a/quati-amarelo\\.[0-9a-f]{8}\\.svg$`));
    }
    for (const p of ['/', '/sobre', '/p/ok', '/p/sumiu', '/c/casa']) {
      const { text } = await app.get(p);
      expect(text, p).not.toMatch(/"@type":\s*"(Product|Offer)"/);
    }
    expect((await app.get('/p/ok')).text).not.toContain('application/ld+json');
  });
});
