import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { run } from '../../cli/src/index.js';
import { listings } from '../src/db/schema.js';
import { FIX, RULES, setupTestApp, type TestCtx } from './support/app.js';

let ctx: TestCtx;
let url: string;
beforeAll(async () => {
  ctx = await setupTestApp();
  await ctx.app.listen({ port: 0, host: '127.0.0.1' });
  url = `http://127.0.0.1:${(ctx.app.server.address() as AddressInfo).port}`;
});
beforeEach(() => ctx.reset());
afterAll(() => ctx.close());

async function runCli(args: string[], key: string | undefined = ctx.KEY.shopee) {
  let out = '';
  let err = '';
  const env: Record<string, string | undefined> = { FUCO_URL: url, FUCO_KEY: key };
  const code = await run(args, {
    env,
    linkRules: RULES,
    stdout: (s) => (out += s),
    stderr: (s) => (err += s),
  });
  let json: any = null;
  try {
    json = JSON.parse(out);
  } catch {
    /* saída não-JSON */
  }
  return { code, out, err, json };
}

async function criarProduto(titulo = 'Fone Bluetooth') {
  const r = await runCli(['produto', 'criar', '--titulo', titulo, '--categoria', 'eletrônicos', '--motivo', 'em alta']);
  expect(r.code).toBe(0);
  return r.json.id as string;
}

describe('CLI fuco contra a API real', () => {
  test('produto criar e ver', async () => {
    const id = await criarProduto();
    const again = await runCli(['produto', 'criar', '--titulo', 'fone  BLUETOOTH!', '--categoria', 'x', '--motivo', 'y']);
    expect(again.code).toBe(0);
    expect(again.json.duplicateOf).toBe(id);
    const ver = await runCli(['produto', 'ver', id]);
    expect(ver.code).toBe(0);
    expect(ver.json).toMatchObject({ id, vitrineNumber: 1, listings: [] });
  });

  test('CLI devolve exit 2 em link inválido', async () => {
    const id = await criarProduto();
    const r = await runCli(['link', 'gravar', '--produto', id, '--link', FIX.ml[0]!, '--origem', 'generated']);
    expect(r.code).toBe(2);
    expect(r.json).toMatchObject({ ok: false, reason: 'wrong_platform' });
    expect(await ctx.db.select().from(listings)).toEqual([]);
  });

  test('link gravar válido (plataforma tirada da chave) e repetido → exit 2', async () => {
    const id = await criarProduto();
    const ok = await runCli(['link', 'gravar', '--produto', id, '--link', ` ${FIX.shopee[0]}\n`, '--origem', 'generated', '--fonte', FIX.shopeeProduct]);
    expect(ok.code).toBe(0);
    expect(ok.json).toMatchObject({ platform: 'shopee', affiliateUrl: FIX.shopee[0], linkSource: 'generated' });
    const dup = await runCli(['link', 'gravar', '--produto', id, '--link', FIX.shopee[1]!, '--origem', 'manual']);
    expect(dup.code).toBe(2);
    expect(dup.json.reason).toBe('listing_exists');
  });

  test('admin grava link manual com --plataforma', async () => {
    const id = await criarProduto();
    const r = await runCli(['link', 'gravar', '--produto', id, '--link', FIX.ml[0]!, '--origem', 'manual', '--plataforma', 'ml'], ctx.KEY.admin);
    expect(r.code).toBe(0);
    expect(r.json.platform).toBe('ml');
  });

  test('preco gravar com preço brasileiro', async () => {
    const id = await criarProduto();
    const l = await runCli(['link', 'gravar', '--produto', id, '--link', FIX.shopee[0]!, '--origem', 'generated']);
    const r = await runCli(['preco', 'gravar', '--listing', l.json.id, '--preco', 'R$ 1.299,90', '--preco-cheio', 'R$ 1.599,90']);
    expect(r.code).toBe(0);
    expect(r.json).toMatchObject({ priceCents: 129990, originalPriceCents: 159990 });
    const semCheio = await runCli(['preco', 'gravar', '--listing', l.json.id, '--preco', 'R$49']);
    expect(semCheio.json).toMatchObject({ priceCents: 4900, originalPriceCents: null });
  });

  test('preço "grátis" → exit 2 sem gravar', async () => {
    const id = await criarProduto();
    const l = await runCli(['link', 'gravar', '--produto', id, '--link', FIX.shopee[0]!, '--origem', 'generated']);
    const r = await runCli(['preco', 'gravar', '--listing', l.json.id, '--preco', 'grátis']);
    expect(r.code).toBe(2);
    expect(r.json).toMatchObject({ ok: false, field: 'preco', error: 'invalid' });
    const [row] = await ctx.db.select().from(listings);
    expect(row!.priceCents).toBeNull();
  });

  test('chave ml não grava preço em listing shopee → exit 2', async () => {
    const id = await criarProduto();
    const l = await runCli(['link', 'gravar', '--produto', id, '--link', FIX.shopee[0]!, '--origem', 'generated']);
    const r = await runCli(['preco', 'gravar', '--listing', l.json.id, '--preco', '10'], ctx.KEY.ml);
    expect(r.code).toBe(2);
  });

  test('chave errada → exit 1 e a chave não aparece na saída', async () => {
    const r = await runCli(['produto', 'ver', '00000000-0000-0000-0000-000000000000'], 'chave-secreta-errada');
    expect(r.code).toBe(1);
    expect(r.out + r.err).not.toContain('chave-secreta-errada');
  });
});

describe('CLI P05 contra a API real', () => {
  test('flags: esteira lê, só admin liga', async () => {
    expect((await runCli(['flags', 'ver'])).json.flags.zero_mode).toBe(true);
    expect((await runCli(['flags', 'desligar', 'zero_mode'])).code).toBe(2);
    expect((await runCli(['flags', 'ligar', 'v3'], ctx.KEY.admin)).json).toEqual({ key: 'v3', enabled: true });
  });

  test('receita e estorno do mês anterior mudam o teto', async () => {
    const now = new Date();
    const prev = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 15));
    ctx.clock.set(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 15, 15)));
    const mes = prev.toISOString().slice(0, 7);
    expect((await runCli(['receita', 'lancar', '--plataforma', 'shopee', '--mes', mes, '--valor', 'R$ 100,00', '--status', 'confirmed'], ctx.KEY.admin)).code).toBe(0);
    expect((await runCli(['estorno', 'lancar', '--plataforma', 'shopee', '--mes', mes, '--valor', 'R$ 25,00'], ctx.KEY.admin)).code).toBe(0);
    expect((await runCli(['receita', 'lancar', '--plataforma', 'shopee', '--mes', mes, '--valor', '10', '--status', 'pending'])).code).toBe(2);
    expect((await runCli(['orcamento', 'ver'])).json.capCents).toBe(7_500);
  });

  test('llm: autoriza Flash e recusa modelo pago no modo zero', async () => {
    expect((await runCli(['llm', 'autorizar', '--agente', 'criativos', '--modelo', 'gemini-3.7-flash'])).code).toBe(0);
    const pago = await runCli(['llm', 'autorizar', '--agente', 'criativos', '--modelo', 'gemini-4-carbon']);
    expect(pago.code).toBe(2);
    expect(pago.json.reason).toBe('zero_mode_flash_only');
    const cota = await runCli(['llm', 'cota']);
    expect(cota.json.models).toContainEqual({ model: 'gemini-3.8-flash', used: 1, remaining: 17 });
  });
});
