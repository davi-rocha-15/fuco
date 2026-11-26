import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import type { LinkRules } from '@fuco/shared';
import { run, type FetchLike } from '../src/index.js';

const RULES = JSON.parse(readFileSync(new URL('../../../config/link-rules.json', import.meta.url), 'utf8')) as LinkRules;
const FIX = JSON.parse(readFileSync(new URL('../../../packages/shared/test/fixtures/links.json', import.meta.url), 'utf8')) as {
  shopee: string[];
  ml: string[];
  shopeeProduct: string;
};
const ID = '11111111-1111-1111-1111-111111111111';

type Call = { method: string; url: string; body: unknown; auth: string | null };

function fakeFetch(responses: Record<string, { status: number; body: unknown }>) {
  const calls: Call[] = [];
  const fetch: FetchLike = async (input, init) => {
    const method = init?.method ?? 'GET';
    const u = new URL(String(input));
    const headers = new Headers(init?.headers);
    calls.push({ method, url: u.pathname + u.search, body: init?.body ? JSON.parse(String(init.body)) : undefined, auth: headers.get('authorization') });
    const r = responses[`${method} ${u.pathname}`];
    if (!r) throw new Error(`chamada inesperada: ${method} ${u.pathname}`);
    return new Response(JSON.stringify(r.body), { status: r.status, headers: { 'content-type': 'application/json' } });
  };
  return { fetch, calls };
}

async function cli(args: string[], fetch: FetchLike, env: Record<string, string | undefined> = { FUCO_URL: 'http://core:8080', FUCO_KEY: 'k-123' }) {
  let out = '';
  let err = '';
  const code = await run(args, { env, fetch, linkRules: RULES, stdout: (s) => (out += s), stderr: (s) => (err += s) });
  return { code, out, err, json: out ? JSON.parse(out) : null };
}

describe('fuco link gravar', () => {
  test('link inválido para a plataforma da chave → exit 2, sem chamar POST', async () => {
    const f = fakeFetch({ 'GET /v1/me': { status: 200, body: { role: 'esteira', platform: 'shopee' } } });
    const r = await cli(['link', 'gravar', '--produto', ID, '--link', FIX.ml[0]!, '--origem', 'generated'], f.fetch);
    expect(r.code).toBe(2);
    expect(r.json).toEqual({ ok: false, reason: 'wrong_platform', message: 'esse link é de outra plataforma' });
    expect(f.calls.map((c) => c.method)).toEqual(['GET']);
  });

  test('URL do produto → exit 2 com a mensagem do validador', async () => {
    const r = await cli(['link', 'gravar', '--produto', ID, '--link', FIX.shopeeProduct, '--origem', 'manual', '--plataforma', 'shopee'], fakeFetch({}).fetch);
    expect(r.code).toBe(2);
    expect(r.json.message).toBe('isso é o link do produto, não o seu link de afiliado');
  });

  test('link válido: envia o link já limpo, com Bearer e a origem', async () => {
    const f = fakeFetch({ 'POST /v1/listings': { status: 201, body: { id: 'l1' } } });
    const r = await cli(['link', 'gravar', '--produto', ID, '--link', `\n ${FIX.shopee[0]} `, '--origem', 'generated', '--plataforma', 'shopee'], f.fetch);
    expect(r.code).toBe(0);
    expect(f.calls[0]).toEqual({
      method: 'POST',
      url: '/v1/listings',
      auth: 'Bearer k-123',
      body: { productId: ID, platform: 'shopee', affiliateUrl: FIX.shopee[0], linkSource: 'generated', sourceUrl: null },
    });
  });

  test('origem ausente ou fora de generated|manual → exit 2', async () => {
    for (const extra of [[], ['--origem', 'api']]) {
      const r = await cli(['link', 'gravar', '--produto', ID, '--link', FIX.shopee[0]!, '--plataforma', 'shopee', ...extra], fakeFetch({}).fetch);
      expect(r.code).toBe(2);
      expect(r.json.reason).toBe('invalid_link_source');
    }
  });

  test('422 da API vira exit 2', async () => {
    const f = fakeFetch({ 'POST /v1/listings': { status: 422, body: { reason: 'wrong_platform', message: 'x' } } });
    const r = await cli(['link', 'gravar', '--produto', ID, '--link', FIX.shopee[0]!, '--origem', 'manual', '--plataforma', 'shopee'], f.fetch);
    expect(r.code).toBe(2);
    expect(r.json).toMatchObject({ ok: false, status: 422, reason: 'wrong_platform' });
  });
});

describe('fuco preco gravar', () => {
  test.each([
    ['R$ 1.299,90', 129990],
    ['R$49', 4900],
    ['1.299', 129900],
    ['R$ 0,99', 99],
  ])('%s → %i centavos', async (preco, cents) => {
    const f = fakeFetch({ [`PATCH /v1/listings/${ID}/price`]: { status: 200, body: { ok: 1 } } });
    const r = await cli(['preco', 'gravar', '--listing', ID, '--preco', preco], f.fetch);
    expect(r.code).toBe(0);
    expect(f.calls[0]!.body).toEqual({ priceCents: cents, originalPriceCents: null });
  });

  test.each([
    ['grátis', 'preco', 'invalid'],
    ['', 'preco', 'empty'],
  ])('preço %j → exit 2 (%s/%s), sem chamar a API', async (preco, field, error) => {
    const f = fakeFetch({});
    const r = await cli(['preco', 'gravar', '--listing', ID, '--preco', preco], f.fetch);
    expect(r.code).toBe(2);
    expect(r.json).toMatchObject({ ok: false, field, error });
    expect(f.calls).toEqual([]);
  });

  test('preço cheio inválido → exit 2 no campo preco-cheio', async () => {
    const r = await cli(['preco', 'gravar', '--listing', ID, '--preco', '10', '--preco-cheio', '1,2,3'], fakeFetch({}).fetch);
    expect(r.code).toBe(2);
    expect(r.json).toMatchObject({ field: 'preco-cheio', error: 'invalid' });
  });
});

describe('uso e ambiente', () => {
  test('sem FUCO_URL/FUCO_KEY → exit 1', async () => {
    expect((await cli(['produto', 'ver', ID], fakeFetch({}).fetch, {})).code).toBe(1);
  });
  test('comando desconhecido → exit 1', async () => {
    expect((await cli(['voar'], fakeFetch({}).fetch)).code).toBe(1);
  });
  test('falha de rede → exit 1, sem vazar a chave', async () => {
    const fetch: FetchLike = async () => {
      throw new Error('ECONNREFUSED');
    };
    const r = await cli(['produto', 'ver', ID], fetch);
    expect(r.code).toBe(1);
    expect(r.out + r.err).not.toContain('k-123');
  });
  test('produto criar manda o corpo certo', async () => {
    const f = fakeFetch({ 'POST /v1/products': { status: 201, body: { id: ID, vitrineNumber: 7 } } });
    const r = await cli(['produto', 'criar', '--titulo', 'Fone', '--categoria', 'som', '--motivo', 'alta'], f.fetch);
    expect(r.code).toBe(0);
    expect(r.json).toEqual({ id: ID, vitrineNumber: 7 });
    expect(f.calls[0]!.body).toEqual({ title: 'Fone', category: 'som', researchReason: 'alta' });
  });
});
