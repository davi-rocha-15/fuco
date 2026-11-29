import { beforeEach, describe, expect, it, vi } from 'vitest';
import { makeApp } from './helpers/app.ts';

let app: ReturnType<typeof makeApp>;
beforeEach(() => { app = makeApp(); });

describe('/tiktok/retorno (só a dona autoriza o app uma vez)', () => {
  it('mostra code e state recebidos, com instrução de colar no CLI', async () => {
    const { text, status } = await app.get('/tiktok/retorno?code=abc123*XYZ!&state=st-9f8e');
    expect(status).toBe(200);
    expect(text).toContain('abc123*XYZ!');
    expect(text).toContain('st-9f8e');
    expect(text).toMatch(/cole/i);
    expect(text).toContain('CLI');
  });

  it('escapa tudo: code e state nunca viram HTML', async () => {
    const evil = encodeURIComponent('"><script>alert(1)</script><img src=x onerror=alert(2)>');
    const { text } = await app.get(`/tiktok/retorno?code=${evil}&state=${evil}&error_description=${evil}`);
    expect(text).not.toContain('<script>alert');
    expect(text).not.toContain('<img src=x');
    expect(text).toContain('&lt;script&gt;');
  });

  it('noindex, no-store e fora do sitemap e do cache', async () => {
    const { res, text } = await app.get('/tiktok/retorno?code=c&state=s');
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    expect(res.headers.get('X-Robots-Tag')).toMatch(/noindex/);
    expect(text).toContain('<meta name="robots" content="noindex">');
    expect((await app.get('/sitemap.xml')).text).not.toContain('tiktok');
    expect((await app.get('/robots.txt')).text).toContain('Disallow: /tiktok/');
  });

  it('segue com os headers de segurança e sem referência externa', async () => {
    const { res } = await app.get('/tiktok/retorno?code=c&state=s');
    expect(res.headers.get('Content-Security-Policy')).toContain("default-src 'self'");
    expect(res.headers.get('Referrer-Policy')).toBe('strict-origin-when-cross-origin');
  });

  it('não grava nem loga nada: nenhum acesso ao D1 e nenhum console.*', async () => {
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((k) => vi.spyOn(console, k).mockImplementation(() => {}));
    const prepare = vi.spyOn(app.env.DB, 'prepare');
    const batch = vi.spyOn(app.env.DB, 'batch');
    await app.get('/tiktok/retorno?code=SEGREDO-DO-CODE&state=SEGREDO-DO-STATE');
    expect(prepare).not.toHaveBeenCalled();
    expect(batch).not.toHaveBeenCalled();
    for (const s of spies) expect(s).not.toHaveBeenCalled();
    spies.forEach((s) => s.mockRestore());
  });

  it('sem code: explica o que fazer; com erro do TikTok: mostra o motivo escapado, sem code', async () => {
    const vazio = await app.get('/tiktok/retorno');
    expect(vazio.status).toBe(200);
    expect(vazio.text).toMatch(/não chegou|nenhum/i);
    const erro = await app.get('/tiktok/retorno?error=access_denied&error_description=Usu%C3%A1ria%20negou&state=s1');
    expect(erro.text).toContain('access_denied');
    expect(erro.text).toContain('Usuária negou');
  });

  it('valor gigante não vira página gigante', async () => {
    const { text, status } = await app.get(`/tiktok/retorno?code=${'a'.repeat(5000)}&state=s`);
    expect(status).toBe(200);
    expect(text.length).toBeLessThan(40_000);
    expect(text).not.toContain('a'.repeat(5000));
  });

  it('só GET e HEAD; o resto dá 405 como nas outras rotas', async () => {
    expect((await app.get('/tiktok/retorno', { method: 'POST' })).status).toBe(405);
  });
});

describe('arquivo de verificação do TikTok', () => {
  const PATH = '/tiktokQ85OXldOs7U4zBfoclyDJNJG46LR8NNR.txt';
  const BODY = 'tiktok-developers-site-verification=Q85OXldOs7U4zBfoclyDJNJG46LR8NNR';

  it('serve o conteúdo exato, sem quebra de linha, como text/plain, sem layout', async () => {
    const { res, text, status } = await app.get(PATH);
    expect(status).toBe(200);
    expect(text).toBe(BODY);
    expect(res.headers.get('Content-Type')).toMatch(/^text\/plain/);
    expect(text).not.toContain('<');
  });

  it('fora do sitemap', async () => {
    expect((await app.get('/sitemap.xml')).text).not.toContain('Q85OXld');
  });

  it('outro nome de arquivo continua 404', async () => {
    expect((await app.get('/tiktokOUTRO.txt')).status).toBe(404);
  });
});
