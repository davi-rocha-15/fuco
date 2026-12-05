import { beforeEach, describe, expect, it } from 'vitest';
import { IMAGE_HOSTS } from '../src/security.ts';
import { externalRefs, makeApp, ORIGIN } from './helpers/app.ts';
import { seed } from './helpers/seed.ts';

const AVISO = 'Ganhamos comissão quando você compra pelos nossos links, sem custo extra para você';
let app: ReturnType<typeof makeApp>;
beforeEach(() => { app = makeApp(); });

/** <script> que não seja o bloco de dados JSON-LD. */
const SCRIPT_EXEC = /<script(?! type="application\/ld\+json">)/i;
/** P29: o botão da loja passa por /ir/<nº>/<loja> (conta o clique e redireciona ao link de afiliado). */
const affiliateAnchors = (t: string) => [...t.matchAll(/<a\b[^>]*href="\/ir\/\d+\/(?:shopee|ml)"[^>]*>/g)].map((m) => m[0]);

describe('regra dos 60 minutos', () => {
  it('preço fresco: mostra selo, conferência e botão com rel/target corretos', async () => {
    seed(app.db, [{ slug: 'a', offers: [{ minAgo: 10, price: 7990, original: 12990 }] }]);
    const { text, status } = await app.get('/p/a');
    expect(status).toBe(200);
    const [a] = affiliateAnchors(text);
    expect(a).toContain('rel="sponsored nofollow noopener"');
    expect(a).toContain('target="_blank"');
    expect(text).toContain('Ver na Shopee');
    expect(text).toContain('R$ 79,90');
    expect(text).toContain('Conferido 26/11 · 14:50. Preço pode mudar.');
  });

  it('preço velho (> 60 min): sem botão, sem link de afiliado, sem preço, com "Conferindo preço"', async () => {
    seed(app.db, [{ slug: 'v', offers: [{ minAgo: 61, price: 7990, original: 12990 }] }]);
    const { text } = await app.get('/p/v');
    expect(affiliateAnchors(text)).toHaveLength(0);
    expect(text).not.toContain('s.shopee.com.br');
    expect(text).not.toContain('Ver na Shopee');
    expect(text).toContain('Conferindo preço');
    expect(text).not.toContain('R$ 79,90');
  });

  it('tags das lojas no cartão não saem coladas no texto', async () => {
    seed(app.db, [{ slug: 'duas', offers: [{ platform: 'ml', minAgo: 5 }, { platform: 'shopee', minAgo: 5 }] }]);
    const { text } = await app.get('/');
    expect(text).not.toContain('LivreShopee');
    expect(text).toMatch(/Mercado Livre<\/span> <span[^>]*>Shopee/);
  });

  it('exatamente 60 min ainda vale; só a oferta velha perde o botão quando há duas plataformas', async () => {
    seed(app.db, [{ slug: 'm', offers: [{ platform: 'shopee', minAgo: 60 }, { platform: 'ml', minAgo: 90 }] }]);
    const { text } = await app.get('/p/m');
    expect(text).toContain('Ver na Shopee');
    expect(text).not.toContain('Ver no Mercado Livre');
    expect(text).toContain('Conferindo preço');
  });

  it('link de afiliado fora das regras do Core não vira botão', async () => {
    seed(app.db, [{ slug: 'x', offers: [{ url: 'https://evil.example/ABC' }] }]);
    const { text } = await app.get('/p/x');
    expect(text).not.toContain('evil.example');
    expect(text).not.toContain('Ver na Shopee');
  });

  it('cartão da home sem preço fresco também não mostra preço', async () => {
    seed(app.db, [{ slug: 'v', offers: [{ minAgo: 120, price: 7990 }] }]);
    const { text } = await app.get('/');
    expect(text).not.toContain('R$ 79,90');
    expect(text).toContain('Conferindo preço');
  });
});

describe('selo DE/POR', () => {
  it('DE > POR: mostra DE riscado e POR', async () => {
    seed(app.db, [{ slug: 'd', offers: [{ price: 7990, original: 12990 }] }]);
    const { text } = await app.get('/p/d');
    expect(text).toContain('<s>');
    expect(text).toContain('R$ 129,90');
    expect(text).toContain('R$ 79,90');
  });
  it.each([[7990], [5000], [null]])('DE = %s com POR 79,90: sem DE (mesmo se o banco deixasse passar)', async (original) => {
    app.db.raw.exec('PRAGMA ignore_check_constraints = ON');
    seed(app.db, [{ slug: 'e', offers: [{ price: 7990, original }] }]);
    const { text } = await app.get('/p/e');
    expect(text).not.toContain('fc-selo-de');
    expect(text).not.toContain('<s>');
    expect(text).toContain('R$ 79,90');
  });
});

describe('segurança do conteúdo', () => {
  const evil = `<script>alert(1)</script><img src=x onerror=alert(2)>"'`;
  it('nome com HTML é escapado em todas as páginas que o mostram', async () => {
    seed(app.db, [{ slug: 'xss', title: evil, blurb: evil, ai: true, offers: [{ original: 9999 }] }]);
    for (const path of ['/', '/c/casa', '/p/xss']) {
      const { text } = await app.get(path);
      expect(text, path).not.toMatch(SCRIPT_EXEC);
      expect(text, path).not.toContain('<img src=x');
      expect(text, path).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    }
  });
  it('rel="sponsored nofollow noopener" em todo link de afiliado, nas duas plataformas', async () => {
    seed(app.db, [{ slug: 'two', offers: [{ platform: 'shopee' }, { platform: 'ml' }] }]);
    const anchors = affiliateAnchors((await app.get('/p/two')).text);
    expect(anchors).toHaveLength(2);
    for (const a of anchors) { expect(a).toContain('rel="sponsored nofollow noopener"'); expect(a).toContain('target="_blank"'); }
  });
  it('P29: /ir/<nº>/<loja> grava o clique e redireciona ao link de afiliado (sem gravar robô nem HEAD)', async () => {
    seed(app.db, [{ slug: 'r', number: 77, offers: [{ platform: 'shopee' }, { platform: 'ml', url: 'https://www.mercadolivre.com.br/social/fuco?matt_tool=123&matt_word=fuco' }] }]);
    const page = (await app.get('/p/r')).text;
    expect(page).toContain('href="/ir/77/ml"');
    const r = await app.get('/ir/77/ml');
    expect(r.status).toBe(302);
    expect(r.res.headers.get('location')).toBe('https://www.mercadolivre.com.br/social/fuco?matt_tool=123&matt_word=fuco');
    expect(r.res.headers.get('cache-control')).toBe('no-store');
    await app.get('/ir/77/shopee');
    await app.get('/ir/77/shopee', { headers: { 'user-agent': 'WhatsApp/2.23' } });
    await app.get('/ir/77/shopee', { method: 'HEAD' });
    const rows = app.db.raw.prepare('SELECT product_number, platform FROM clicks ORDER BY id').all();
    expect(rows).toEqual([{ product_number: 77, platform: 'ml' }, { product_number: 77, platform: 'shopee' }]);
    expect(r.res.headers.get('x-robots-tag')).toBe('noindex');
    expect(r.res.headers.get('set-cookie')).toBeNull();
    // número inexistente (ou loja sem oferta): 404, noindex, não conta
    const nada = await app.get('/ir/999/ml');
    expect(nada.status).toBe(404);
    expect(nada.res.headers.get('location')).toBeNull();
    expect(nada.res.headers.get('x-robots-tag')).toBe('noindex');
    // sem open redirect: URL por parâmetro é ignorada; formato fora do padrão não é a rota
    const p = await app.get('/ir/77/ml?url=https://evil.com&to=https://evil.com');
    expect(p.res.headers.get('location')).toBe('https://www.mercadolivre.com.br/social/fuco?matt_tool=123&matt_word=fuco');
    expect((await app.get('/ir/77/https:%2F%2Fevil.com')).status).toBe(404);
    expect(app.db.raw.prepare('SELECT count(*) AS n FROM clicks').get()).toEqual({ n: 3 }); // o ?url= também levou ao link guardado
  });
  it('imagem só de host permitido; com width/height, alt com o nome; lazy fora da primeira dobra', async () => {
    seed(app.db, [
      { slug: 'i1', title: 'Um', image: 'https://cf.shopee.com.br/file/1', minAgo: 1 },
      { slug: 'i2', title: 'Dois', image: 'https://cf.shopee.com.br/file/2', minAgo: 2 },
      { slug: 'i3', title: 'Tres', image: 'https://cf.shopee.com.br/file/3', minAgo: 3 },
      { slug: 'i4', title: 'Quatro', image: 'https://cf.shopee.com.br/file/4', minAgo: 4 },
      { slug: 'i5', title: 'Cinco', image: 'https://cf.shopee.com.br/file/5', minAgo: 5 },
      { slug: 'ix', title: 'Fora', image: 'https://evil.example/x.jpg', minAgo: 6 },
    ]);
    const { text } = await app.get('/');
    const imgs = [...text.matchAll(/<img\b[^>]*>/g)].map((m) => m[0]).filter((i) => i.includes('/file/'));
    expect(imgs).toHaveLength(5);
    for (const i of imgs) { expect(i).toMatch(/width="\d+"/); expect(i).toMatch(/height="\d+"/); expect(i).toMatch(/alt="[^"]+"/); }
    expect(imgs[0]).not.toContain('loading="lazy"');
    expect(imgs[0]).toContain('fetchpriority="high"');
    expect(imgs[1]).toContain('loading="lazy"');
    expect(imgs[4]).toContain('loading="lazy"');
    expect(text).not.toContain('evil.example');
  });
  it('HTML sem URL externa além dos hosts de imagem (links de afiliado só como <a rel=sponsored>)', async () => {
    seed(app.db, [{ slug: 'ok', offers: [{ platform: 'shopee' }, { platform: 'ml' }] }]);
    for (const path of ['/', '/c/casa', '/p/ok', '/sobre', '/p/sumiu', '/privacidade', '/termos', '/contato', '/nao-existe']) {
      const { text } = await app.get(path);
      for (const r of externalRefs(text)) {
        const host = new URL(r.url).hostname;
        const okImg = r.tag === 'img' && r.attr === 'src' && IMAGE_HOSTS.includes(host);
        const okAff = r.tag === 'a' && r.attr === 'href' && r.rel.includes('sponsored');
        expect(okImg || okAff, `${path}: ${r.tag} ${r.attr}=${r.url}`).toBe(true);
      }
      expect(text, path).not.toMatch(/googleapis|gstatic|cloudflareinsights|analytics|pixel/i);
    }
  });
  it('nada de JS nem estilo inline (a CSP proíbe); só o bloco de dados JSON-LD', async () => {
    seed(app.db, [{ slug: 'ok' }]);
    for (const path of ['/', '/sobre', '/p/ok', '/p/sumiu', '/privacidade', '/404x']) {
      const { text } = await app.get(path);
      expect(text, path).not.toMatch(SCRIPT_EXEC);
      expect(text, path).not.toMatch(/\sstyle=/i);
      expect(text, path).not.toMatch(/\son\w+=/i);
    }
  });
});

describe('em toda página', () => {
  it('#publi visível, aviso de comissão e landmarks', async () => {
    seed(app.db, [{ slug: 'ok' }]);
    for (const path of ['/', '/c/casa', '/p/ok', '/sobre', '/p/sumiu', '/privacidade', '/termos', '/contato', '/nao-existe']) {
      const { text } = await app.get(path);
      expect(text, path).toContain('fc-tag-publi');
      expect(text, path).toContain('#publi');
      expect(text, path).toContain(AVISO);
      expect(text, path).toContain('<main id="conteudo"');
      expect(text, path).toContain('<header');
      expect(text, path).toContain('<footer');
      expect(text, path).toContain('class="skip"');
      expect(text, path).toContain('<html lang="pt-BR">');
    }
  });
  it('"Feito com IA" só onde há texto gerado', async () => {
    seed(app.db, [{ slug: 'ia', blurb: 'Achei isso.', ai: true }, { slug: 'humano', blurb: 'Texto nosso.', ai: false }]);
    expect((await app.get('/p/ia')).text).toContain('Feito com IA');
    expect((await app.get('/p/humano')).text).not.toContain('Feito com IA');
    expect((await app.get('/contato')).text).not.toContain('Feito com IA');
  });
  it('headers de segurança em HTML, 404, sitemap e robots', async () => {
    seed(app.db, [{ slug: 'ok' }]);
    for (const path of ['/', '/p/ok', '/nao-existe', '/sitemap.xml', '/robots.txt']) {
      const { res } = await app.get(path);
      expect(res.headers.get('content-security-policy'), path).toContain("default-src 'self'");
      expect(res.headers.get('x-content-type-options'), path).toBe('nosniff');
      expect(res.headers.get('referrer-policy'), path).toBe('strict-origin-when-cross-origin');
      expect(res.headers.get('permissions-policy'), path).toContain('camera=()');
    }
  });
  it('SEO: title, description, canonical, Open Graph com imagem da marca', async () => {
    seed(app.db, [{ slug: 'ok', title: 'Mini processador 3 em 1' }]);
    const { text } = await app.get('/p/ok');
    expect(text).toMatch(/<title>Mini processador 3 em 1 · Fuçô<\/title>/);
    expect(text).toMatch(/<meta name="description" content="[^"]{20,}"/);
    expect(text).toContain(`<link rel="canonical" href="${ORIGIN}/p/ok">`);
    expect(text).toContain('property="og:title"');
    expect(text).toMatch(/property="og:image" content="https:\/\/vitrine\.test\/a\/og-fuco\.[0-9a-f]{8}\.png"/);
    expect(text).toContain('rel="preload"');
    expect(text).toMatch(/rel="preload" href="\/a\/anton-400\.[0-9a-f]{8}\.woff2" as="font" type="font\/woff2" crossorigin/);
  });
});

describe('páginas', () => {
  it('home: mais recentes primeiro; estado vazio com o tom da marca', async () => {
    expect((await app.get('/')).text).toContain('Nada por aqui');
    seed(app.db, [{ slug: 'velho', title: 'Velhinho', minAgo: 500 }, { slug: 'novo', title: 'Novinho', minAgo: 1 }, { slug: 'meio', title: 'Meiozinho', minAgo: 50 }]);
    const { text } = await app.get('/');
    const order = ['Novinho', 'Meiozinho', 'Velhinho'].map((t) => text.indexOf(t));
    expect(order.every((i) => i > 0)).toBe(true);
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });
  it('categoria filtra; categoria inexistente é 404', async () => {
    seed(app.db, [{ slug: 'a', title: 'DeCasa', category: 'casa' }, { slug: 'b', title: 'DeTech', category: 'tech' }]);
    const { text } = await app.get('/c/tech');
    expect(text).toContain('DeTech');
    expect(text).not.toContain('DeCasa');
    expect((await app.get('/c/nada')).status).toBe(404);
  });
  it('filtro de plataforma funciona sem JS (?plataforma=ml)', async () => {
    seed(app.db, [{ slug: 'a', title: 'SoShopee', offers: [{ platform: 'shopee' }] }, { slug: 'b', title: 'SoML', offers: [{ platform: 'ml' }] }]);
    const { text } = await app.get('/?plataforma=ml');
    expect(text).toContain('SoML');
    expect(text).not.toContain('SoShopee');
  });
  it('slug malformado ou rota inexistente → 404 com a página da marca', async () => {
    for (const p of ['/p/..%2f..', '/p/UPPER', '/p/', '/c/nada', '/nao-existe']) {
      const { status, text, res } = await app.get(p);
      expect(status, p).toBe(404);
      expect(text, p).toContain('Fuçamos');
      expect(res.headers.get('content-type')).toContain('text/html');
      expect(text).toContain('noindex');
    }
  });
  it('rota desconhecida → 404; método de escrita → 405 sem tocar no banco', async () => {
    expect((await app.get('/admin')).status).toBe(404);
    for (const method of ['POST', 'PUT', 'DELETE', 'PATCH']) {
      const { status, res } = await app.get('/', { method });
      expect(status).toBe(405);
      expect(res.headers.get('allow')).toBe('GET, HEAD');
    }
  });
  it('HEAD não devolve corpo', async () => {
    const { status, text } = await app.get('/', { method: 'HEAD' });
    expect(status).toBe(200);
    expect(text).toBe('');
  });
  it('políticas: renderizadas do .md, com a data do build no lugar de {{DATA}}', async () => {
    for (const [path, titulo] of [['/privacidade', 'Política de Privacidade da Fuçô'], ['/termos', 'Termos de Uso da Fuçô']] as const) {
      const { status, text } = await app.get(path);
      expect(status).toBe(200);
      expect(text).toContain(titulo);
      expect(text).not.toContain('{{DATA}}');
      expect(text).toMatch(/Última atualização: \d{2}\/\d{2}\/\d{4}/);
    }
  });
  it('contato: só o e-mail, sem formulário', async () => {
    const { text } = await app.get('/contato');
    expect(text).toContain('fuco48011@gmail.com');
    expect(text).toContain('href="mailto:fuco48011@gmail.com"');
    expect(text).not.toMatch(/<form|<input|<textarea/);
  });
  it('erro no banco → 503 com a voz da marca, sem vazar detalhe', async () => {
    app.env.DB = { prepare: () => { throw new Error('SEGREDO-INTERNO tabela x'); }, batch: async () => { throw new Error('SEGREDO-INTERNO'); } } as never;
    const { status, text } = await app.get('/');
    expect(status).toBe(503);
    expect(text).not.toContain('SEGREDO-INTERNO');
    expect(text).toContain('Tenta de novo');
  });
  it('sitemap em XML; robots aponta para ele', async () => {
    const sm = await app.get('/sitemap.xml');
    expect(sm.res.headers.get('content-type')).toContain('application/xml');
    const rb = await app.get('/robots.txt');
    expect(rb.text).toContain(`Sitemap: ${ORIGIN}/sitemap.xml`);
  });
  it('cache: HTML sempre revalidado (a regra dos 60 min é calculada na hora)', async () => {
    const { res } = await app.get('/');
    expect(res.headers.get('cache-control')).toMatch(/no-cache|max-age=0/);
  });
});
