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

describe('P05: orçamento, flags, receita e LLM', () => {
  test('orcamento ver → GET /v1/budget/today', async () => {
    const f = fakeFetch({ 'GET /v1/budget/today': { status: 200, body: { capCents: 0 } } });
    const r = await cli(['orcamento', 'ver'], f.fetch);
    expect(r.code).toBe(0);
    expect(r.json).toEqual({ capCents: 0 });
  });

  test('flags ver / ligar / desligar', async () => {
    const f = fakeFetch({
      'GET /v1/flags': { status: 200, body: { flags: { zero_mode: true } } },
      'PUT /v1/flags/v3': { status: 200, body: { key: 'v3', enabled: true } },
    });
    expect((await cli(['flags', 'ver'], f.fetch)).code).toBe(0);
    expect((await cli(['flags', 'ligar', 'v3'], f.fetch)).code).toBe(0);
    expect((await cli(['flags', 'desligar', 'v3'], f.fetch)).code).toBe(0);
    expect(f.calls.slice(1).map((c) => [c.method, c.url, c.body])).toEqual([
      ['PUT', '/v1/flags/v3', { enabled: true }],
      ['PUT', '/v1/flags/v3', { enabled: false }],
    ]);
  });

  test('flags ligar sem chave → uso (exit 1)', async () => {
    expect((await cli(['flags', 'ligar'], fakeFetch({}).fetch)).code).toBe(1);
  });

  test('receita lancar: valor em formato brasileiro vira centavos', async () => {
    const f = fakeFetch({ 'POST /v1/revenue': { status: 201, body: { id: 'r1' } } });
    const r = await cli(['receita', 'lancar', '--plataforma', 'shopee', '--mes', '2026-10', '--valor', 'R$ 1.299,90', '--status', 'confirmed', '--id-externo', 'c-1'], f.fetch);
    expect(r.code).toBe(0);
    expect(f.calls[0]!.body).toEqual({ platform: 'shopee', month: '2026-10', amountCents: 129_990, status: 'confirmed', source: 'manual', externalId: 'c-1' });
  });

  test('receita lancar: status só pending|confirmed (estorno tem comando próprio)', async () => {
    const r = await cli(['receita', 'lancar', '--plataforma', 'shopee', '--mes', '2026-10', '--valor', '10', '--status', 'reversed'], fakeFetch({}).fetch);
    expect(r.code).toBe(2);
    expect(r.json.reason).toBe('invalid_status');
  });

  test('estorno lancar → status reversed', async () => {
    const f = fakeFetch({ 'POST /v1/revenue': { status: 201, body: { id: 'r2' } } });
    const r = await cli(['estorno', 'lancar', '--plataforma', 'ml', '--mes', '2026-10', '--valor', 'R$ 30,00'], f.fetch);
    expect(r.code).toBe(0);
    expect(f.calls[0]!.body).toEqual({ platform: 'ml', month: '2026-10', amountCents: 3_000, status: 'reversed', source: 'manual', externalId: null });
  });

  test('valor inválido ou grátis → exit 2 sem chamar a API', async () => {
    for (const valor of ['abc', 'grátis', 'R$ 0,00']) {
      const f = fakeFetch({});
      const r = await cli(['estorno', 'lancar', '--plataforma', 'ml', '--mes', '2026-10', '--valor', valor], f.fetch);
      expect(r.code).toBe(2);
      expect(f.calls).toEqual([]);
    }
  });

  test('chave de esteira lançando receita: 403 da API → exit 2', async () => {
    const f = fakeFetch({ 'POST /v1/revenue': { status: 403, body: { reason: 'admin_only' } } });
    const r = await cli(['receita', 'lancar', '--plataforma', 'shopee', '--mes', '2026-10', '--valor', '10', '--status', 'pending'], f.fetch);
    expect(r.code).toBe(2);
    expect(r.json.reason).toBe('admin_only');
  });

  test('llm cota / autorizar / registrar', async () => {
    const f = fakeFetch({
      'GET /v1/llm/quota': { status: 200, body: { models: [] } },
      'POST /v1/llm/authorize': { status: 200, body: { allowed: true } },
      'POST /v1/llm/requests': { status: 201, body: { used: 2 } },
    });
    expect((await cli(['llm', 'cota'], f.fetch)).code).toBe(0);
    expect((await cli(['llm', 'autorizar', '--agente', 'criativos', '--modelo', 'gemini-3.8-flash'], f.fetch)).code).toBe(0);
    expect((await cli(['llm', 'registrar', '--agente', 'criativos', '--modelo', 'gemini-3.8-flash', '--qtd', '2', '--status', '503'], f.fetch)).code).toBe(0);
    expect(f.calls[1]!.body).toEqual({ agent: 'criativos', model: 'gemini-3.8-flash' });
    expect(f.calls[2]!.body).toEqual({ agent: 'criativos', model: 'gemini-3.8-flash', count: 2, status: 503 });
  });

  test('llm autorizar negado → exit 2', async () => {
    const f = fakeFetch({ 'POST /v1/llm/authorize': { status: 200, body: { allowed: false, reason: 'daily_requests' } } });
    const r = await cli(['llm', 'autorizar', '--agente', 'a', '--modelo', 'gemini-3.8-flash'], f.fetch);
    expect(r.code).toBe(2);
    expect(r.json).toEqual({ ok: false, allowed: false, reason: 'daily_requests' });
  });

  test('llm registrar: --qtd precisa ser inteiro ≥ 1', async () => {
    for (const q of ['0', '1.5', 'x']) {
      expect((await cli(['llm', 'registrar', '--agente', 'a', '--modelo', 'm', '--qtd', q], fakeFetch({}).fetch)).code).toBe(1);
    }
  });
});

describe('fuco video (P09)', () => {
  test('fuco video <produtoId> enfileira o V2 (roteiro padrão do Core)', async () => {
    const f = fakeFetch({ 'POST /v1/render-jobs': { status: 201, body: { jobs: [{ id: 'j1', platform: null, status: 'queued', reused: false }] } } });
    const r = await cli(['video', ID], f.fetch);
    expect(r.code).toBe(0);
    expect(f.calls[0]).toMatchObject({ method: 'POST', url: '/v1/render-jobs', body: { productId: ID } });
    expect(r.json.jobs[0].id).toBe('j1');
  });

  test('roteiro, gancho e até 3 benefícios', async () => {
    const f = fakeFetch({ 'POST /v1/render-jobs': { status: 201, body: { jobs: [] } } });
    const r = await cli(['video', 'criar', ID, '--roteiro', 'Fucei e achei.', '--gancho', 'TÁ BARATO', '--beneficio', 'USB', '--beneficio', '3 lâminas'], f.fetch);
    expect(r.code).toBe(0);
    expect(f.calls[0]!.body).toEqual({ productId: ID, script: 'Fucei e achei.', hook: 'TÁ BARATO', benefits: ['USB', '3 lâminas'] });
  });

  test('4 benefícios → exit 2 sem chamar a API', async () => {
    const f = fakeFetch({});
    const r = await cli(['video', ID, '--beneficio', 'a', '--beneficio', 'b', '--beneficio', 'c', '--beneficio', 'd'], f.fetch);
    expect(r.code).toBe(2);
    expect(r.json.reason).toBe('too_many_benefits');
    expect(f.calls).toHaveLength(0);
  });

  test('imagem de host não permitido: 422 do Core → exit 2', async () => {
    const f = fakeFetch({ 'POST /v1/render-jobs': { status: 422, body: { reason: 'image_host_not_allowed' } } });
    const r = await cli(['video', ID], f.fetch);
    expect(r.code).toBe(2);
    expect(r.json.reason).toBe('image_host_not_allowed');
  });

  test('fuco video ver <jobId>', async () => {
    const f = fakeFetch({ [`GET /v1/render-jobs/${ID}`]: { status: 200, body: { id: ID, status: 'done' } } });
    const r = await cli(['video', 'ver', ID], f.fetch);
    expect(r.code).toBe(0);
    expect(r.json.status).toBe('done');
  });
});

describe('P10b: fuco midia limpar', () => {
  test('--dry-run manda dryRun:true; sem a flag apaga de verdade (dryRun:false)', async () => {
    const f = fakeFetch({ 'POST /v1/media/cleanup': { status: 200, body: { dryRun: true, rows: [], files: [], bytes: 0, skippedProducts: [] } } });
    expect((await cli(['midia', 'limpar', '--dry-run'], f.fetch)).code).toBe(0);
    expect((await cli(['midia', 'limpar'], f.fetch)).code).toBe(0);
    expect(f.calls.map((c) => c.body)).toEqual([{ dryRun: true }, { dryRun: false }]);
  });

  test('subcomando errado → uso; esteira → 403 da API → exit 2', async () => {
    expect((await cli(['midia', 'voar'], fakeFetch({}).fetch)).code).toBe(1);
    const f = fakeFetch({ 'POST /v1/media/cleanup': { status: 403, body: { reason: 'admin_only' } } });
    expect((await cli(['midia', 'limpar'], f.fetch)).code).toBe(2);
  });
});

describe('fuco pedidos', () => {
  test('lista os pedidos de novo criativo ("Pedir outro"); padrão só abertos', async () => {
    const body = { requests: [{ id: ID, productId: ID, productTitle: 'Spray', sourcePackageId: ID, sourceVersion: 2, status: 'open', createdAt: '2026-11-27T15:00:00.000Z' }] };
    const f = fakeFetch({ 'GET /v1/creative-requests': { status: 200, body } });
    const r = await cli(['pedidos'], f.fetch);
    expect(r.code).toBe(0);
    expect(r.json).toEqual(body);
    expect(f.calls[0]!.url).toBe('/v1/creative-requests');
  });

  test('--status all repassa o filtro', async () => {
    const f = fakeFetch({ 'GET /v1/creative-requests': { status: 200, body: { requests: [] } } });
    await cli(['pedidos', '--status', 'all'], f.fetch);
    expect(f.calls[0]!.url).toBe('/v1/creative-requests?status=all');
  });
});

describe('fuco agentes', () => {
  test('status e propostas são GET', async () => {
    const f = fakeFetch({ 'GET /v1/agentes/status': { status: 200, body: { day: 'd' } }, 'GET /v1/agentes/propostas': { status: 200, body: { propostas: [] } } });
    expect((await cli(['agentes', 'status'], f.fetch)).json).toEqual({ day: 'd' });
    await cli(['agentes', 'propostas'], f.fetch);
    expect(f.calls.map((c) => c.url)).toEqual(['/v1/agentes/status', '/v1/agentes/propostas']);
  });

  test('selecionar manda os itemIds; sem ids confirma todas', async () => {
    const f = fakeFetch({ 'POST /v1/agentes/selecionar': { status: 200, body: { selected: 1, dismissed: 0 } } });
    await cli(['agentes', 'selecionar', '111', '222'], f.fetch);
    await cli(['agentes', 'selecionar'], f.fetch);
    expect(f.calls.map((c) => c.body)).toEqual([{ itemIds: ['111', '222'] }, {}]);
  });

  test('despertar e encerrar', async () => {
    const f = fakeFetch({ 'POST /v1/agentes/despertar': { status: 200, body: { allowed: true } }, 'POST /v1/agentes/encerrar': { status: 200, body: { wakeId: ID } } });
    await cli(['agentes', 'despertar', 'pesquisador'], f.fetch);
    await cli(['agentes', 'encerrar', ID, '5'], f.fetch);
    expect(f.calls.map((c) => c.body)).toEqual([{ agent: 'pesquisador' }, { wakeId: ID, requests: 5 }]);
    expect((await cli(['agentes', 'encerrar', ID, 'x'], f.fetch)).code).toBe(1);
  });
});

describe('fuco agenda (P13)', () => {
  const body = { dia: '2026-12-02', canais: { whatsapp: true }, itens: [] };
  test('sem argumento ou "hoje" → GET /v1/agenda?dia=hoje', async () => {
    const f = fakeFetch({ 'GET /v1/agenda': { status: 200, body } });
    expect((await cli(['agenda'], f.fetch)).json).toEqual(body);
    await cli(['agenda', 'hoje'], f.fetch);
    expect(f.calls.map((c) => c.url)).toEqual(['/v1/agenda?dia=hoje', '/v1/agenda?dia=hoje']);
  });

  test('"amanha" (e "amanhã") e data AAAA-MM-DD', async () => {
    const f = fakeFetch({ 'GET /v1/agenda': { status: 200, body } });
    await cli(['agenda', 'amanha'], f.fetch);
    await cli(['agenda', 'amanhã'], f.fetch);
    await cli(['agenda', '2026-12-05'], f.fetch);
    expect(f.calls.map((c) => c.url)).toEqual(['/v1/agenda?dia=amanha', '/v1/agenda?dia=amanha', '/v1/agenda?dia=2026-12-05']);
  });

  test('dia inválido → uso (exit 1), sem chamar o Core', async () => {
    const f = fakeFetch({});
    const r = await cli(['agenda', 'ontem'], f.fetch);
    expect(r.code).toBe(1);
    expect(f.calls).toHaveLength(0);
  });

  test('despachar → POST /v1/agenda/despachar', async () => {
    const f = fakeFetch({ 'POST /v1/agenda/despachar': { status: 200, body: { published: 1 } } });
    expect((await cli(['agenda', 'despachar'], f.fetch)).json).toEqual({ published: 1 });
  });
});

describe('fuco metricas (P20)', () => {
  const body = { periodo: 'semana', desde: '2026-11-27', publicacoes: [], conta: [], comissoes: { pendenteCents: 0, confirmadaCents: 0, canceladas: 0, estornoCents: 0 } };
  test('sem argumento ou "semana" → GET /v1/metricas?periodo=semana; "hoje" → periodo=hoje', async () => {
    const f = fakeFetch({ 'GET /v1/metricas': { status: 200, body } });
    expect((await cli(['metricas'], f.fetch)).json).toEqual(body);
    await cli(['metricas', 'semana'], f.fetch);
    await cli(['metricas', 'hoje'], f.fetch);
    expect(f.calls.map((c) => c.url)).toEqual(['/v1/metricas?periodo=semana', '/v1/metricas?periodo=semana', '/v1/metricas?periodo=hoje']);
  });
  test('período desconhecido → uso (exit 1), sem chamada', async () => {
    const f = fakeFetch({});
    expect((await cli(['metricas', 'mes'], f.fetch)).code).toBe(1);
    expect(f.calls).toHaveLength(0);
  });
});
