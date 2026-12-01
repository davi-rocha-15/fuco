// P14: envio de teste ao grupo de teste, aprovação do grupo real só pelo Telegram, retomar canal.
import { createHash, randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import type { EvolutionClient } from '../src/channels/evolution.js';
import { loadMediaRules } from '../src/extract/media.js';
import { media } from '../src/db/schema.js';
import { getFlags } from '../src/services/flags.js';
import { NOW, produtoPronto } from './support/package.js';
import { setupTestApp, type TestCtx } from './support/app.js';

const TESTE = '120363000000000001@g.us';
const REAL = '120363000000000002@g.us';
const ROOT = mkdtempSync(join(tmpdir(), 'fuco-wa-rotas-'));
const evo = { state: 'open', sent: [] as { jid: string; caption: string }[] };
const client: EvolutionClient = {
  async connectionState() { return evo.state; },
  async sendImage(jid, _img, caption) { evo.sent.push({ jid, caption }); return { externalId: 'X1' }; },
};
const notes: { text: string; buttons?: { text: string; data: string }[][] }[] = [];

let ctx: TestCtx;
beforeAll(async () => {
  ctx = await setupTestApp({
    evolution: client,
    whatsappGrupos: { teste: TESTE, real: REAL },
    agentesNotify: () => async (text, buttons) => void notes.push({ text, ...(buttons ? { buttons } : {}) }),
    media: { root: ROOT, rules: loadMediaRules() },
  });
});
afterAll(async () => { await ctx.close(); });
beforeEach(async () => { await ctx.reset(); ctx.clock.set(NOW); evo.sent = []; evo.state = 'open'; notes.length = 0; });

async function aprovadoComFoto() {
  const { productId } = await produtoPronto(ctx);
  const p = (await ctx.post('/v1/packages', { productId })).body;
  expect((await ctx.post(`/v1/packages/${p.id}/decision`, { version: 1, decision: 'approve' })).status).toBe(200);
  mkdirSync(join(ROOT, 'produtos', productId), { recursive: true });
  writeFileSync(join(ROOT, 'produtos', productId, 'foto.jpg'), Buffer.from([0xff, 0xd8]));
  const sha = createHash('sha256').update(randomBytes(8)).digest('hex');
  await ctx.db.insert(media).values({ productId, kind: 'photo', path: `produtos/${productId}/foto.jpg`, sha256: sha, origin: 'shopee_api', mimeType: 'image/jpeg', sizeBytes: 2 });
  return productId;
}

describe('grupo de teste → aprovação no Telegram → grupo real', () => {
  test('o teste vai ao grupo de TESTE e pergunta no Telegram; só o botão liga o grupo real', async () => {
    const productId = await aprovadoComFoto();
    const r = await ctx.post('/v1/channels/whatsapp/teste', { productId });
    expect(r.status).toBe(200);
    expect(evo.sent).toHaveLength(1);
    expect(evo.sent[0]!.jid).toBe(TESTE);
    expect(evo.sent[0]!.caption.match(/https?:\/\/\S+/g)).toHaveLength(1);
    expect(evo.sent[0]!.caption).toMatch(/Conferido hoje às \d{2}:\d{2}\. Preço pode mudar\./);
    expect(notes.at(-1)!.buttons!.flat().map((b) => b.data)).toEqual(['wa:real:sim', 'wa:real:nao']);

    // pela API não dá para ligar o grupo real (desligar pode)
    expect((await ctx.put('/v1/flags/whatsapp_grupo_real', { enabled: true })).body).toMatchObject({ reason: 'so_pelo_telegram' });
    expect((await ctx.put('/v1/flags/whatsapp_grupo_real', { enabled: false })).status).toBe(200);
    expect((await ctx.get('/v1/channels/whatsapp')).body).toMatchObject({ alvo: 'teste', conexao: 'open', hoje: { enviados: 1, max: 6 } });

    expect(await ctx.app.canaisCallback('wa:real:nao')).toMatch(/teste/);
    expect((await getFlags(ctx.db)).whatsapp_grupo_real).toBe(false);
    expect(await ctx.app.canaisCallback('wa:real:sim')).toMatch(/grupo real/);
    expect((await getFlags(ctx.db)).whatsapp_grupo_real).toBe(true);
    expect((await ctx.get('/v1/channels/whatsapp')).body.alvo).toBe('real');
    expect(await ctx.app.canaisCallback('outra:coisa')).toBeNull();
  });

  test('o envio de teste respeita as travas: 2º teste em menos de 30 min é recusado (409)', async () => {
    const productId = await aprovadoComFoto();
    expect((await ctx.post('/v1/channels/whatsapp/teste', { productId })).status).toBe(200);
    expect((await ctx.post('/v1/channels/whatsapp/teste', { productId })).body).toMatchObject({ reason: 'intervalo_minimo' });
    expect(evo.sent).toHaveLength(1);
  });

  test('envio de teste só com chave de admin', async () => {
    expect((await ctx.post('/v1/channels/whatsapp/teste', { productId: '00000000-0000-4000-8000-000000000000' }, ctx.KEY.renderWorker)).status).toBe(403);
  });

  test('retomar pelo botão: recusa enquanto desconectado; conectado, religa o canal', async () => {
    evo.state = 'close';
    expect(await ctx.app.canaisCallback('canal:whatsapp:retomar')).toMatch(/desconectado/);
    expect((await getFlags(ctx.db)).canal_whatsapp).toBe(false);
    evo.state = 'open';
    expect(await ctx.app.canaisCallback('canal:whatsapp:retomar')).toMatch(/Retomado/);
    expect((await getFlags(ctx.db)).canal_whatsapp).toBe(true);
  });
});
