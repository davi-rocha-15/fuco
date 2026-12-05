// P29: link do ML via portal (ml-linker) com fallback manual dentro do pacote de aprovação.
import type { AddressInfo } from 'node:net';
import { eq } from 'drizzle-orm';
import { run } from '../../cli/src/index.js';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { controlText } from '../src/approval/message.js';
import { listings, mlLinks } from '../src/db/schema.js';
import { createMlLinker, type MlLinker, type MlLinkResult } from '../src/integrations/ml/linker.js';
import { setFlag } from '../src/services/flags.js';
import { RULES, setupTestApp, type TestCtx } from './support/app.js';

const notes: string[] = [];
const chamadas: string[] = [];
let respostas: MlLinkResult[] = [];
let sessaoNoFim = 'ok';
const linker: MlLinker = {
  async requestMlLink(u) { chamadas.push(u); return respostas.shift() ?? { ok: false, reason: 'timeout' }; },
  async loginIniciar() { return { vncPorta: 5900, senha: 'x' }; },
  async loginFim() { return { sessao: sessaoNoFim }; },
};

let ctx: TestCtx;
beforeAll(async () => {
  ctx = await setupTestApp({ mlLinker: linker, agentesNotify: () => async (t) => void notes.push(t) });
  await ctx.app.listen({ port: 0, host: '127.0.0.1' });
});
afterAll(() => ctx.close());
beforeEach(async () => {
  await ctx.reset();
  notes.length = 0; chamadas.length = 0; respostas = []; sessaoNoFim = 'ok';
  await setFlag(ctx.db, 'ml_linker', true); // P29c: o robô só roda com a flag (os testes da P29 ligam)
});

const ML = (n: number) => `https://www.mercadolivre.com.br/garrafa-termica-${n}/p/MLB${1000 + n}`;
async function produto(n: number) {
  return (await ctx.post('/v1/products', { title: `Garrafa térmica ${n}`, category: 'casa', researchReason: 'teste' })).body.id as string;
}
async function pedido(n: number) {
  const productId = await produto(n);
  const r = await ctx.post('/v1/ml/links', { productId, sourceUrl: ML(n) });
  expect(r.status).toBe(201);
  return { productId, id: r.body.id as string };
}

describe('cliente do ml-linker', () => {
  const resp = (body: unknown, status = 200) => async () => new Response(JSON.stringify(body), { status });
  test('link que passa em validateAffiliateLink(ml) → ok; outro host → layout_changed; rede fora → timeout; motivo do portal passa', async () => {
    const mk = (f: typeof fetch) => createMlLinker({ url: 'http://ml-linker:8100', key: 'k', rules: RULES, fetch: f });
    expect(await mk(resp({ ok: true, url: 'https://meli.la/2aBc9XY' }) as typeof fetch).requestMlLink(ML(1))).toEqual({ ok: true, url: 'https://meli.la/2aBc9XY' });
    expect(await mk(resp({ ok: true, url: 'https://bit.ly/abc' }) as typeof fetch).requestMlLink(ML(1))).toEqual({ ok: false, reason: 'layout_changed' });
    expect(await mk((async () => { throw new Error('ECONNREFUSED'); }) as typeof fetch).requestMlLink(ML(1))).toEqual({ ok: false, reason: 'timeout' });
    expect(await mk(resp({ ok: false, reason: 'captcha' }) as typeof fetch).requestMlLink(ML(1))).toEqual({ ok: false, reason: 'captcha' });
    expect(await mk(resp({ reason: 'x' }, 500) as typeof fetch).requestMlLink(ML(1))).toEqual({ ok: false, reason: 'timeout' });
  });
});

describe('P29c: flag ml_linker', () => {
  test('desligada (padrão): o Core não chama o ml-linker; processar e login respondem 503', async () => {
    await setFlag(ctx.db, 'ml_linker', false);
    expect((await ctx.get('/v1/flags')).body.flags.ml_linker).toBe(false);
    await pedido(1);
    expect(await ctx.app.mlLinks.processar()).toEqual({ gerados: 0, manuais: 0, motivo: null });
    expect((await ctx.post('/v1/ml/links/processar', {})).status).toBe(503);
    expect((await ctx.post('/v1/ml/login/iniciar', {})).status).toBe(503);
    expect(chamadas).toEqual([]);
  });

  test('desligada: o pedido nasce direto como pendente manual; o pacote pede o link pelo Telegram', async () => {
    await setFlag(ctx.db, 'ml_linker', false);
    const p = await pedido(2);
    expect((await ctx.db.select().from(mlLinks).where(eq(mlLinks.id, p.id)))[0]).toMatchObject({ status: 'manual_pending', reason: null });
    expect(await ctx.app.mlLinks.pendenteDo(p.productId)).toEqual({ id: p.id, reason: null });
    const t = controlText({ id: 'x', version: 1, title: 'Garrafa', expiresAt: null, listings: [], captions: [], review: { ok: true, problems: [] }, mlPendente: { id: p.id, reason: null } }, new Date());
    expect(t).toContain('link pendente (robô do portal desligado)');
    expect(t).toContain('/ml https://meli.la/...');
  });
});

describe('pedido e lote', () => {
  test('só URL de produto do mercadolivre.com.br; 1 pedido aberto por produto', async () => {
    const productId = await produto(1);
    expect((await ctx.post('/v1/ml/links', { productId, sourceUrl: 'https://shopee.com.br/x' })).status).toBe(422);
    const a = await ctx.post('/v1/ml/links', { productId, sourceUrl: ML(1) });
    const b = await ctx.post('/v1/ml/links', { productId, sourceUrl: ML(1) });
    expect(b.body.id).toBe(a.body.id);
    expect((await ctx.post('/v1/ml/links', { productId, sourceUrl: ML(1) }, ctx.KEY.ml)).status).toBe(403);
  });

  test('portal ok: listing do ML com o link gerado (linkSource generated)', async () => {
    const p = await pedido(1);
    respostas = [{ ok: true, url: 'https://meli.la/2aBc9XY' }];
    expect((await ctx.post('/v1/ml/links/processar', {})).body).toMatchObject({ gerados: 1, manuais: 0 });
    const [l] = await ctx.db.select().from(listings).where(eq(listings.productId, p.productId));
    expect(l).toMatchObject({ platform: 'ml', affiliateUrl: 'https://meli.la/2aBc9XY', linkSource: 'generated', sourceUrl: ML(1) });
    expect((await ctx.db.select().from(mlLinks))[0]).toMatchObject({ status: 'generated', listingId: l!.id });
    expect(notes).toEqual([]);
  });

  test('lote com a sessão expirada: 1 chamada ao portal, os 5 viram manual e sai 1 aviso só (não 5)', async () => {
    for (let i = 1; i <= 5; i++) await pedido(i);
    respostas = [{ ok: false, reason: 'session_expired' }];
    expect((await ctx.post('/v1/ml/links/processar', {})).body).toMatchObject({ gerados: 0, manuais: 5, motivo: 'session_expired' });
    expect(chamadas).toHaveLength(1);
    expect((await ctx.db.select().from(mlLinks)).every((r) => r.status === 'manual_pending' && r.reason === 'session_expired')).toBe(true);
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatch(/sessão do portal expirou.*fuco ml login/s);
    expect(notes[0]!.match(/fuco ml link /g)).toHaveLength(5);
    // rodar de novo não bate no portal nem avisa de novo
    await ctx.post('/v1/ml/links/processar', {});
    expect(chamadas).toHaveLength(1);
    expect(notes).toHaveLength(1);
    // login com a sessão ok: voltam à fila
    expect((await ctx.post('/v1/ml/login/fim', {})).body).toMatchObject({ sessao: 'ok', voltaramAFila: 5 });
  });

  test('layout mudou num só: esse vira manual, os outros seguem; CAPTCHA para o lote', async () => {
    for (let i = 1; i <= 4; i++) await pedido(i);
    respostas = [{ ok: true, url: 'https://meli.la/aaa1111' }, { ok: false, reason: 'layout_changed' }, { ok: false, reason: 'captcha' }];
    expect((await ctx.post('/v1/ml/links/processar', {})).body).toMatchObject({ gerados: 1, manuais: 3, motivo: 'captcha' });
    expect(chamadas).toHaveLength(3);
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatch(/página do portal mudou/);
    expect(notes[0]).toMatch(/CAPTCHA/);
  });

  test('link feito à mão: valida (meli.la) e cria o listing manual; pelo prefixo de 8', async () => {
    const p = await pedido(1);
    respostas = [{ ok: false, reason: 'timeout' }];
    await ctx.post('/v1/ml/links/processar', {});
    expect((await ctx.post(`/v1/ml/links/${p.id.slice(0, 8)}/manual`, { url: 'https://shopee.com.br/x' })).status).toBe(422);
    const r = await ctx.post(`/v1/ml/links/${p.id.slice(0, 8)}/manual`, { url: 'https://meli.la/9ZzY8xW' });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ status: 'manual' });
    expect((await ctx.db.select().from(listings).where(eq(listings.productId, p.productId)))[0]).toMatchObject({ platform: 'ml', affiliateUrl: 'https://meli.la/9ZzY8xW', linkSource: 'manual' });
  });
});

test('pacote de aprovação mostra o link do ML pendente com o comando', () => {
  const t = controlText({ id: 'x', version: 1, title: 'Garrafa', expiresAt: null, listings: [], captions: [], review: { ok: true, problems: [] }, mlPendente: { id: 'abcdef12-0000-0000-0000-000000000000', reason: 'session_expired' } }, new Date());
  expect(t).toContain('Mercado Livre: 🔗 link pendente (sessão do portal expirada)');
  expect(t).toContain('fuco ml link abcdef12 https://meli.la/...)');
});

test('CLI: fuco ml pedir → processar (sessão expirou) → link à mão', async () => {
  const url = `http://127.0.0.1:${(ctx.app.server.address() as AddressInfo).port}`;
  const cli = async (args: string[]) => {
    let out = '';
    const code = await run(args, { env: { FUCO_URL: url, FUCO_KEY: ctx.KEY.admin }, stdout: (s) => (out += s), stderr: () => {} });
    return { code, json: JSON.parse(out) };
  };
  const productId = await produto(7);
  const p = await cli(['ml', 'pedir', productId, ML(7)]);
  expect(p).toMatchObject({ code: 0, json: { status: 'pending' } });
  respostas = [{ ok: false, reason: 'session_expired' }];
  expect((await cli(['ml', 'processar'])).json).toMatchObject({ manuais: 1 });
  expect((await cli(['ml', 'links', '--status', 'manual_pending'])).json.links).toHaveLength(1);
  expect((await cli(['ml', 'link', p.json.id.slice(0, 8), 'https://meli.la/7QwErTy'])).json).toMatchObject({ status: 'manual' });
  expect((await cli(['ml', 'login'])).json.passo).toMatch(/VNC.*5900.*fuco ml login --fim/);
});
