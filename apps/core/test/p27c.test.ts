// P27c: fábrica de animados. Insumos (só aprovados e vigentes, com foto) → render (sem ANTHROPIC_API_KEY) →
// importar → lote no Telegram (auto-aprovação: entra direto). Aviso se o render falhar ou sair 0 vídeo com produto novo.
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { run } from '../../cli/src/index.js';
import type { Render } from '../../cli/src/animados.js';
import { loadMediaRules } from '../src/extract/media.js';
import { approvalPackages, creatives, listings, media } from '../src/db/schema.js';
import { setFlag } from '../src/services/flags.js';
import { LINK, NOW } from './support/package.js';
import { setupTestApp, type TestCtx } from './support/app.js';

const ROOT = mkdtempSync(join(tmpdir(), 'fuco-p27c-'));
const notes: { text: string; buttons?: { text: string; data: string }[][] }[] = [];
const PROBE = { width: 1080, height: 1920, durationMs: 16_000, videoCodec: 'h264', audioCodec: 'aac' };
const LEGENDA = 'Achadinho do dia\n\n1. Garrafa\n\nFuçô? Link na bio.\n\n#publi #achadinhos\n\nFeito com IA.';

let ctx: TestCtx;
let url: string;
beforeAll(async () => {
  ctx = await setupTestApp({
    agentesNotify: () => async (text, buttons) => void notes.push({ text, ...(buttons ? { buttons } : {}) }),
    notifyVideo: () => async () => {},
    media: { root: ROOT, rules: loadMediaRules() },
  });
  await ctx.app.listen({ port: 0, host: '127.0.0.1' });
  url = `http://127.0.0.1:${(ctx.app.server.address() as AddressInfo).port}`;
});
afterAll(async () => { await ctx.close(); });
beforeEach(async () => {
  await ctx.reset();
  ctx.clock.set(NOW);
  notes.length = 0;
});

async function produto(o: { status?: 'approved' | 'pending'; foto?: boolean; title?: string } = {}) {
  const title = o.title ?? `Garrafa térmica inox 500ml, tampa rosqueável ${randomBytes(2).toString('hex')}`;
  const productId = (await ctx.post('/v1/products', { title, category: 'cozinha', researchReason: 'teste' })).body.id as string;
  const l = await ctx.post('/v1/listings', { productId, platform: 'shopee', affiliateUrl: LINK, linkSource: 'generated' });
  await ctx.db.update(listings).set({ priceCents: 3990, priceCheckedAt: NOW, description: 'Mantém a bebida gelada por 12 horas. Inox 304.' }).where(eq(listings.id, l.body.id));
  if (o.foto !== false) {
    const path = `produtos/${productId}/img/foto.jpg`;
    mkdirSync(join(ROOT, 'produtos', productId, 'img'), { recursive: true });
    writeFileSync(join(ROOT, path), Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]));
    await ctx.db.insert(media).values({ productId, kind: 'photo', path, sha256: createHash('sha256').update(randomBytes(8)).digest('hex'), origin: 'shopee_api', mimeType: 'image/jpeg', sizeBytes: 7 });
  }
  await ctx.db.insert(approvalPackages).values({ productId, version: 1, status: o.status ?? 'approved', decidedAt: NOW, snapshot: { listings: [] } });
  return productId;
}

/** Pasta ~/fuco-videos falsa: insumos com arquivos da marca (não podem sumir) e saida vazia. */
function videosDir() {
  const d = mkdtempSync(join(tmpdir(), 'fuco-videos-'));
  mkdirSync(join(d, 'insumos'), { recursive: true });
  writeFileSync(join(d, 'insumos', 'ganchos.json'), '[]');
  mkdirSync(join(d, 'saida'), { recursive: true });
  return d;
}

/** Render falso: um vídeo por produto do produtos.json exportado (como o `novos` faz). */
const renderBom = (seen: { env?: Record<string, string | undefined> } = {}): Render => async ({ cwd, env }) => {
  seen.env = env;
  const ps = JSON.parse(readFileSync(join(cwd, 'insumos', 'produtos.json'), 'utf8')) as { id: string }[];
  for (const p of ps) {
    writeFileSync(join(cwd, 'saida', `${p.id.slice(0, 8)}.mp4`), randomBytes(40));
    writeFileSync(join(cwd, 'saida', `${p.id.slice(0, 8)}.txt`), `Modelo: achado-do-dia\nIDs: ${p.id}\n\n${LEGENDA}\n`);
  }
  return { code: 0, out: `ok\nnovos: gerados ${ps.length}, compilados 0, já existiam 0, falhas 0 | mp4 em saida/: ${ps.length}\n` };
};

async function cli(args: string[], render: Render, env: Record<string, string | undefined> = {}) {
  let out = '';
  const code = await run(args, { env: { FUCO_URL: url, FUCO_KEY: ctx.KEY.admin, ...env }, stdout: (s) => (out += s), stderr: () => {}, probe: async () => PROBE, render });
  return { code, json: JSON.parse(out) };
}

describe('insumos', () => {
  test('só aprovados e vigentes com foto; produtos.json + fotos; o resto da pasta fica', async () => {
    const a = await produto({ title: 'Garrafa térmica inox 500ml, tampa rosqueável' });
    await produto({ status: 'pending' });
    await produto({ foto: false });
    const d = videosDir();
    const r = await cli(['animados', 'insumos', '--dir', join(d, 'insumos'), '--midia', ROOT], renderBom());
    expect(r.code).toBe(0);
    expect(r.json).toMatchObject({ produtos: 1, novos: 1 });
    const ps = JSON.parse(readFileSync(join(d, 'insumos', 'produtos.json'), 'utf8'));
    expect(ps).toEqual([{ id: a, nome: 'Garrafa térmica inox 500ml', categoria: 'cozinha', beneficio: 'Mantém a bebida gelada por 12 horas.' }]);
    expect(existsSync(join(d, 'insumos', 'fotos', `${a}.jpg`))).toBe(true);
    expect(existsSync(join(d, 'insumos', 'ganchos.json'))).toBe(true);
  });
});

describe('fábrica', () => {
  test('insumos → render sem ANTHROPIC_API_KEY → importa → UM lote no Telegram; rodar de novo não duplica', async () => {
    await produto();
    await produto();
    const d = videosDir();
    const seen: { env?: Record<string, string | undefined> } = {};
    const r = await cli(['animados', 'fabrica', '--dir', d, '--midia', ROOT, '--max', '20'], renderBom(seen), { ANTHROPIC_API_KEY: 'sk-nao-pode' });
    expect(r.code).toBe(0);
    expect(seen.env).toBeDefined();
    expect('ANTHROPIC_API_KEY' in seen.env!).toBe(false);
    expect(r.json).toMatchObject({ ok: true, insumos: { produtos: 2, novos: 2 }, render: { codigo: 0, gerados: 2 }, importacao: { importados: 2, lote: { total: 2 } }, alertas: [] });
    expect(notes.filter((n) => n.text.includes('Lote de 2 vídeos animados'))).toHaveLength(1);
    expect(notes[0]!.buttons!.flat().map((b) => b.text)).toEqual(['✅ Aprovar todos', '👀 Ver um a um']);
    // de novo: os produtos já têm vídeo (novos 0), nada novo importado, nenhum lote nem aviso
    const r2 = await cli(['animados', 'fabrica', '--dir', d, '--midia', ROOT], async () => ({ code: 0, out: 'novos: gerados 0, compilados 0, já existiam 2, falhas 0' }));
    expect(r2.json).toMatchObject({ ok: true, insumos: { novos: 0 }, importacao: { importados: 0, jaExistiam: 2 }, alertas: [] });
    expect(notes).toHaveLength(1);
  });

  test('auto-aprovação ligada: o lote entra direto (aviso sem botões)', async () => {
    await setFlag(ctx.db, 'aprovacao_automatica', true);
    await produto();
    const d = videosDir();
    await cli(['animados', 'fabrica', '--dir', d, '--midia', ROOT], renderBom());
    expect((await ctx.db.select().from(creatives)).map((c) => c.status)).toEqual(['ready']);
    expect(notes).toHaveLength(1);
    expect(notes[0]!.text).toMatch(/aprovado automaticamente/);
    expect(notes[0]!.buttons).toBeUndefined();
  });

  test('render falhou: aviso no Telegram (1 por dia); a importação ainda roda', async () => {
    await produto();
    const d = videosDir();
    const quebrado: Render = async () => ({ code: 1, out: 'ERRO C 3a415155: resvg explodiu\n' });
    const r = await cli(['animados', 'fabrica', '--dir', d, '--midia', ROOT], quebrado);
    expect(r.json).toMatchObject({ ok: false, alertas: ['render_falhou'], importacao: { importados: 0 } });
    expect(notes.filter((n) => /render falhou/.test(n.text))).toHaveLength(1);
    expect(notes[0]!.text).toContain('resvg explodiu');
    await cli(['animados', 'fabrica', '--dir', d, '--midia', ROOT], quebrado);
    expect(notes.filter((n) => /render falhou/.test(n.text))).toHaveLength(1);
  });

  test('0 vídeos com produto novo disponível: aviso', async () => {
    await produto();
    const d = videosDir();
    const r = await cli(['animados', 'fabrica', '--dir', d, '--midia', ROOT], async () => ({ code: 0, out: 'novos: gerados 0, compilados 0, já existiam 0, falhas 0' }));
    expect(r.json.alertas).toEqual(['zero_videos']);
    expect(notes.some((n) => /0 vídeos novos/.test(n.text))).toBe(true);
  });

  test('P27e: animado com preço na tela descartado (preço mudou) → a fábrica refaz `F --id` antes dos novos e importa', async () => {
    const pid = await produto();
    const d = videosDir();
    const fComPreco: Render = async ({ cwd }) => {
      writeFileSync(join(cwd, 'saida', `f-${pid.slice(0, 8)}.mp4`), randomBytes(40));
      writeFileSync(join(cwd, 'saida', `f-${pid.slice(0, 8)}.txt`), `Modelo: adivinha-o-preco\nIDs: ${pid}\n\n${LEGENDA}\n`);
      return { code: 0, out: 'novos: gerados 1, compilados 0, já existiam 0, falhas 0' };
    };
    await cli(['animados', 'fabrica', '--dir', d, '--midia', ROOT], fComPreco);
    const [velho] = await ctx.db.select().from(creatives);
    expect(velho).toMatchObject({ modelo: 'F' });
    await ctx.db.update(creatives).set({ status: 'discarded', descarteMotivo: 'preco_mudou' }).where(eq(creatives.id, velho!.id));
    ctx.clock.set(new Date(NOW.getTime() + 60_000));
    const chamadas: (string[] | undefined)[] = [];
    const r = await cli(['animados', 'fabrica', '--dir', d, '--midia', ROOT], async (o) => {
      chamadas.push(o.args);
      if (o.args) return fComPreco(o); // o F refeito (bytes novos, mesmo nome)
      return { code: 0, out: 'novos: gerados 0, compilados 0, já existiam 1, falhas 0' };
    });
    expect(chamadas).toEqual([['F', '--id', pid], undefined]);
    expect(r.json).toMatchObject({ ok: true, refeitos: [{ creativeId: velho!.id, codigo: 0 }], importacao: { importados: 1 } });
    expect((await ctx.get('/v1/animados/insumos')).body.refazer).toEqual([]);
  });
});
