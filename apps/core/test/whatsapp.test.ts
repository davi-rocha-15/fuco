// P14: publicador real do grupo de WhatsApp (Evolution) e as travas da conta.
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import type { PublishPayload } from '../src/agenda/service.js';
import { CanalIndisponivel, EnvioRecusado } from '../src/channels/erros.js';
import { createEvolutionClient, type EvolutionClient } from '../src/channels/evolution.js';
import { textoWhatsapp } from '../src/channels/texto.js';
import { createWhatsappPublisher, loadWhatsappConfig } from '../src/channels/whatsapp.js';
import { whatsappEnvios } from '../src/db/schema.js';
import { setFlag } from '../src/services/flags.js';
import { setupTestApp, type TestCtx } from './support/app.js';

let ctx: TestCtx;
beforeAll(async () => { ctx = await setupTestApp(); });
afterAll(async () => { await ctx.close(); });
beforeEach(async () => { await ctx.reset(); });

const CFG = loadWhatsappConfig();
const B = (day: string, hhmm: string) => new Date(`${day}T${hhmm}:00.000-03:00`);
const TESTE = '120363000000000001@g.us';
const REAL = '120363000000000002@g.us';
const LINK = 'https://s.shopee.com.br/AbCdEf123';
const ROOT = mkdtempSync(join(tmpdir(), 'fuco-wa-'));
mkdirSync(join(ROOT, 'produtos/p1'), { recursive: true });
writeFileSync(join(ROOT, 'produtos/p1/foto.jpg'), Buffer.from([0xff, 0xd8, 0xff, 0xe0]));

interface FakeEvo extends EvolutionClient {
  state: string;
  sent: { jid: string; caption: string; fileName: string; mimeType: string }[];
  falhaEnvio?: Error | undefined;
}
function fakeEvo(): FakeEvo {
  const f: FakeEvo = {
    state: 'open',
    sent: [],
    async connectionState() { return f.state; },
    async sendImage(jid, img, caption) {
      if (f.falhaEnvio) throw f.falhaEnvio;
      f.sent.push({ jid, caption, fileName: img.fileName, mimeType: img.mimeType });
      return { externalId: `MSG${f.sent.length}` };
    },
  };
  return f;
}

function payload(o: Partial<PublishPayload> = {}): PublishPayload {
  const at = new Date('2026-11-27T11:00:00.000Z');
  return {
    canal: 'whatsapp', rede: 'whatsapp', scheduleItemId: null as unknown as string, productId: 'p1', vitrine: 12, produto: 'Organizador',
    texto: textoWhatsapp({ produto: 'Organizador', porCents: 1099, deCents: null, link: LINK, conferidoEm: at }),
    midia: { tipo: 'photo', caminho: 'produtos/p1/foto.jpg' }, link: LINK, precoCents: 1099, deCents: null, conferidoEm: at.toISOString(), ...o,
  };
}

function wa(o: { grupos?: { teste?: string | undefined; real?: string | undefined }; evo?: FakeEvo | null } = {}) {
  const evo = o.evo === null ? undefined : (o.evo ?? fakeEvo());
  let clock = B('2026-11-27', '10:30');
  const svc = createWhatsappPublisher({
    db: ctx.db, cfg: CFG, evo, grupos: { teste: TESTE, real: REAL, ...o.grupos } as { teste: string | undefined; real: string | undefined },
    mediaRoot: ROOT, now: () => clock, log: () => {},
  });
  return { svc, evo: evo as FakeEvo, set: (d: Date) => { clock = d; } };
}

describe('travas da conta', () => {
  test('config: 30 min entre mensagens, no máximo 6 por dia, silêncio 22:00–08:00', () => {
    expect(CFG).toMatchObject({ intervaloMinMin: 30, maxPorDia: 6, silencio: { inicio: '22:00', fim: '08:00' } });
  });

  test('envia 1 foto + o texto ao grupo de TESTE enquanto o Davi não aprovar o real', async () => {
    const { svc, evo } = wa();
    expect(await svc.publisher.publish(payload())).toEqual({ externalId: 'MSG1' });
    expect(evo.sent).toEqual([{ jid: TESTE, caption: payload().texto, fileName: 'foto.jpg', mimeType: 'image/jpeg' }]);
    const [e] = await ctx.db.select().from(whatsappEnvios);
    expect(e).toMatchObject({ groupJid: TESTE, alvo: 'teste', ok: true, externalId: 'MSG1' });
  });

  test('aprovado no Telegram (flag whatsapp_grupo_real) → grupo real', async () => {
    await setFlag(ctx.db, 'whatsapp_grupo_real', true);
    const { svc, evo } = wa();
    await svc.publisher.publish(payload());
    expect(evo.sent[0]!.jid).toBe(REAL);
  });

  test('nunca envia fora do grupo configurado: número, contato ou grupo vazio são recusados sem chamar a rede', async () => {
    for (const teste of ['5571999999999', '5571999999999@s.whatsapp.net', '5571999999999@c.us', '', undefined]) {
      const { svc, evo } = wa({ grupos: { teste } });
      await expect(svc.publisher.publish(payload())).rejects.toBeInstanceOf(CanalIndisponivel);
      expect(evo.sent).toHaveLength(0);
    }
    // o cliente da Evolution também recusa, por conta própria
    const calls: string[] = [];
    const evo = createEvolutionClient({ baseUrl: 'http://evolution:8080', apiKey: 'k', instance: 'fuco', fetch: (async (u: string) => { calls.push(u); return new Response('{}'); }) as unknown as typeof fetch });
    await expect(evo.sendImage('5571999999999@s.whatsapp.net', { bytes: new Uint8Array([1]), fileName: 'a.jpg', mimeType: 'image/jpeg' }, 'x')).rejects.toThrow(/grupo/);
    expect(calls).toHaveLength(0);
  });

  test('1 link só: texto com 2 links ou sem o link de afiliado é recusado', async () => {
    const { svc, evo } = wa();
    await expect(svc.publisher.publish(payload({ texto: `${payload().texto}\nhttps://outro.com` }))).rejects.toMatchObject({ motivo: 'um_link_so' });
    await expect(svc.publisher.publish(payload({ link: 'https://s.shopee.com.br/OUTRO' }))).rejects.toMatchObject({ motivo: 'um_link_so' });
    await expect(svc.publisher.publish(payload({ texto: payload().texto.replace('#publi', '') }))).rejects.toMatchObject({ motivo: 'sem_publi' });
    expect(evo.sent).toHaveLength(0);
  });

  test('janela de silêncio (22:00–08:00): nada sai', async () => {
    for (const h of ['22:00', '23:59', '03:00', '07:59']) {
      const { svc, evo, set } = wa();
      set(B('2026-11-27', h));
      await expect(svc.publisher.publish(payload())).rejects.toMatchObject({ motivo: 'janela_silencio' });
      expect(evo.sent).toHaveLength(0);
    }
    const { svc, set } = wa();
    set(B('2026-11-27', '08:00'));
    await expect(svc.publisher.publish(payload())).resolves.toBeDefined();
  });

  test('intervalo mínimo de 30 min entre mensagens (conta também o envio de teste)', async () => {
    const { svc, evo, set } = wa();
    set(B('2026-11-27', '10:00'));
    await svc.enviar(payload(), 'teste', null);
    set(B('2026-11-27', '10:29'));
    await expect(svc.publisher.publish(payload())).rejects.toMatchObject({ motivo: 'intervalo_minimo' });
    set(B('2026-11-27', '10:30'));
    await svc.publisher.publish(payload());
    expect(evo.sent).toHaveLength(2);
  });

  test('no máximo 6 por dia (tentativas que falharam também contam); no dia seguinte volta', async () => {
    const { svc, evo, set } = wa();
    for (let i = 0; i < 6; i++) {
      set(new Date(B('2026-11-27', '08:00').getTime() + i * 31 * 60_000));
      if (i === 2) evo.falhaEnvio = new Error('HTTP 500');
      await svc.publisher.publish(payload()).catch(() => {});
      evo.falhaEnvio = undefined;
    }
    expect(evo.sent).toHaveLength(5);
    set(B('2026-11-27', '21:30'));
    await expect(svc.publisher.publish(payload())).rejects.toMatchObject({ motivo: 'teto_diario_whatsapp' });
    set(B('2026-11-28', '08:00'));
    await svc.publisher.publish(payload());
    expect(evo.sent).toHaveLength(6);
  });

  test('desconectado → CanalIndisponivel, sem tentar enviar', async () => {
    const { svc, evo } = wa();
    evo.state = 'close';
    await expect(svc.publisher.publish(payload())).rejects.toMatchObject({ motivo: 'desconectado:close' });
    expect(evo.sent).toHaveLength(0);
    expect(await ctx.db.select().from(whatsappEnvios)).toHaveLength(0);
  });

  test('erro de envio → CanalIndisponivel e a tentativa fica registrada', async () => {
    const { svc, evo } = wa();
    evo.falhaEnvio = new Error('HTTP 500: Internal');
    const e = await svc.publisher.publish(payload()).catch((x) => x);
    expect(e).toBeInstanceOf(CanalIndisponivel);
    expect(e.motivo).toMatch(/^erro_envio/);
    expect(await ctx.db.select().from(whatsappEnvios)).toMatchObject([{ ok: false, alvo: 'teste' }]);
  });

  test('sem Evolution configurada → CanalIndisponivel; vídeo → recusado (sem vídeo nesta task)', async () => {
    await expect(wa({ evo: null }).svc.publisher.publish(payload())).rejects.toBeInstanceOf(CanalIndisponivel);
    await expect(wa().svc.publisher.publish(payload({ midia: { tipo: 'video', caminho: 'produtos/p1/v.mp4' } }))).rejects.toBeInstanceOf(EnvioRecusado);
  });

  test('foto fora do MEDIA_ROOT é recusada', async () => {
    await expect(wa().svc.publisher.publish(payload({ midia: { tipo: 'photo', caminho: '../../etc/passwd.jpg' } }))).rejects.toMatchObject({ motivo: 'midia_fora_do_disco' });
  });
});

describe('cliente da Evolution', () => {
  test('sendMedia em multipart (number, mediatype=image, file binário, caption, fileName) com apikey; connectionState', async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const fetchFake = (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      if (url.endsWith('/instance/connectionState/fuco')) return new Response(JSON.stringify({ instance: { instanceName: 'fuco', state: 'open' } }));
      return new Response(JSON.stringify({ key: { id: 'ABC' }, status: 'PENDING' }), { status: 201 });
    }) as unknown as typeof fetch;
    const evo = createEvolutionClient({ baseUrl: 'http://evolution:8080/', apiKey: 'segredo', instance: 'fuco', fetch: fetchFake });
    expect(await evo.connectionState()).toBe('open');
    expect(await evo.sendImage(TESTE, { bytes: new Uint8Array([1, 2]), fileName: 'foto.jpg', mimeType: 'image/jpeg' }, 'legenda')).toEqual({ externalId: 'ABC' });
    expect(calls.map((c) => `${c.init.method} ${c.url}`)).toEqual(['GET http://evolution:8080/instance/connectionState/fuco', 'POST http://evolution:8080/message/sendMedia/fuco']);
    expect((calls[1]!.init.headers as Record<string, string>).apikey).toBe('segredo');
    const form = calls[1]!.init.body as FormData;
    expect(form.get('number')).toBe(TESTE);
    expect(form.get('mediatype')).toBe('image');
    expect(form.get('caption')).toBe('legenda');
    expect(form.get('fileName')).toBe('foto.jpg');
    // A spec da doc diz `media`, mas a 2.3.8 usa multer.single("file") (conferido no código da imagem): o binário vai em `file`.
    expect(form.get('file')).toBeInstanceOf(Blob);
    expect(form.get('media')).toBeNull();
  });

  test('erro HTTP vira EvolutionError com o status', async () => {
    const evo = createEvolutionClient({ baseUrl: 'http://e', apiKey: 'k', instance: 'fuco', fetch: (async () => new Response(JSON.stringify({ error: { message: 'Connection Closed' } }), { status: 500 })) as unknown as typeof fetch });
    await expect(evo.connectionState()).rejects.toMatchObject({ status: 500, message: expect.stringContaining('Connection Closed') });
  });
});

describe('vigia da conexão', () => {
  test('canal ligado e desconectado → pausa; ligado e open → nada; desligado → nem consulta', async () => {
    const { startWhatsappWatchdog } = await import('../src/channels/watchdog.js');
    const pausas: string[] = [];
    let ligado = true;
    let estado: string | Error = 'close';
    let consultas = 0;
    const w = startWhatsappWatchdog({
      everyMs: 3_600_000,
      ligado: async () => ligado,
      conexao: async () => { consultas++; if (estado instanceof Error) throw estado; return estado; },
      pausar: async (m) => { pausas.push(m); return true; },
      warn: () => {},
    });
    await w.runOnce();
    estado = 'open';
    await w.runOnce();
    estado = new Error('ECONNREFUSED');
    await w.runOnce();
    ligado = false;
    await w.runOnce();
    w.stop();
    expect(pausas).toEqual(['desconectado:close', 'evolution_fora: ECONNREFUSED']);
    expect(consultas).toBe(3);
  });
});
