// P15: publicador real de Reels (Instagram API com login unificado: graph.facebook.com + rupload.facebook.com).
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import type { PublishPayload } from '../src/agenda/service.js';
import { CanalIndisponivel, EnvioRecusado } from '../src/channels/erros.js';
import { createInstagramPublisher, loadInstagramConfig, textoReels } from '../src/channels/instagram.js';
import { createMetaIgClient, MetaError, type MetaIgClient } from '../src/channels/meta-ig.js';

const TOKEN = 'EAAG-token-secreto-nunca-no-log';
const IG = '17841400000000000';

// ---------------------------------------------------------------- cliente (fetch mockado)

interface Call { url: string; method: string; headers: Record<string, string>; body: unknown }
function mockFetch(responder: (c: Call) => { status?: number; body: unknown }) {
  const calls: Call[] = [];
  const f = (async (input: string | URL, init?: RequestInit) => {
    const headers = Object.fromEntries(new Headers(init?.headers).entries());
    const raw = init?.body;
    const body = typeof raw === 'string' ? (headers['content-type']?.includes('json') ? JSON.parse(raw) : raw) : raw;
    const c: Call = { url: String(input), method: init?.method ?? 'GET', headers, body };
    calls.push(c);
    const r = responder(c);
    return new Response(JSON.stringify(r.body), { status: r.status ?? 200, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
  return { f, calls };
}

describe('cliente Meta (login unificado, v27.0)', () => {
  const client = (f: typeof fetch) => createMetaIgClient({ token: TOKEN, igUserId: IG, version: 'v27.0', fetch: f });

  test('cria o contêiner REELS com upload_type=resumable, caption e is_ai_generated; token só no header', async () => {
    const { f, calls } = mockFetch(() => ({ body: { id: 'C1', uri: 'https://rupload.facebook.com/ig-api-upload/v27.0/C1' } }));
    const r = await client(f).criarContainerReels({ caption: 'oi #publi', aiGenerated: true });
    expect(r).toEqual({ id: 'C1', uri: 'https://rupload.facebook.com/ig-api-upload/v27.0/C1' });
    const c = calls[0]!;
    expect(c.method).toBe('POST');
    expect(c.url).toBe(`https://graph.facebook.com/v27.0/${IG}/media`);
    expect(c.body).toEqual({ media_type: 'REELS', upload_type: 'resumable', caption: 'oi #publi', is_ai_generated: true });
    expect(c.headers.authorization).toBe(`Bearer ${TOKEN}`);
    expect(c.url).not.toContain(TOKEN);
  });

  test('P15b: contêiner STORIES com upload_type=resumable, sem caption; is_ai_generated só se pedido', async () => {
    const { f, calls } = mockFetch(() => ({ body: { id: 'S1', uri: 'https://rupload.facebook.com/ig-api-upload/v27.0/S1' } }));
    const r = await client(f).criarContainerStory({ aiGenerated: false });
    expect(r).toEqual({ id: 'S1', uri: 'https://rupload.facebook.com/ig-api-upload/v27.0/S1' });
    expect(calls[0]!.url).toBe(`https://graph.facebook.com/v27.0/${IG}/media`);
    expect(calls[0]!.body).toEqual({ media_type: 'STORIES', upload_type: 'resumable' });
    await client(f).criarContainerStory({ aiGenerated: true });
    expect(calls[1]!.body).toEqual({ media_type: 'STORIES', upload_type: 'resumable', is_ai_generated: true });
  });

  test('upload resumível: POST no uri do rupload com Authorization OAuth, offset 0, file_size e o binário', async () => {
    const { f, calls } = mockFetch(() => ({ body: { success: true, message: 'Upload successful.' } }));
    const bytes = new Uint8Array([1, 2, 3, 4, 5]);
    await client(f).enviarVideo('https://rupload.facebook.com/ig-api-upload/v27.0/C1', bytes);
    const c = calls[0]!;
    expect(c.url).toBe('https://rupload.facebook.com/ig-api-upload/v27.0/C1');
    expect(c.method).toBe('POST');
    expect(c.headers.authorization).toBe(`OAuth ${TOKEN}`);
    expect(c.headers.offset).toBe('0');
    expect(c.headers.file_size).toBe('5');
    expect(c.body).toBeInstanceOf(Uint8Array);
  });

  test('upload só aceita uri do rupload.facebook.com (não manda o token para outro host)', async () => {
    const { f, calls } = mockFetch(() => ({ body: { success: true } }));
    await expect(client(f).enviarVideo('https://evil.example.com/x', new Uint8Array([1]))).rejects.toBeInstanceOf(MetaError);
    expect(calls).toHaveLength(0);
  });

  test('upload sem success → erro', async () => {
    const { f } = mockFetch(() => ({ body: { success: false, debug_info: { retriable: false, type: 'X', message: 'bad' } } }));
    await expect(client(f).enviarVideo('https://rupload.facebook.com/ig-api-upload/v27.0/C1', new Uint8Array([1]))).rejects.toBeInstanceOf(MetaError);
  });

  test('status, publish, limite e permalink', async () => {
    const { f, calls } = mockFetch((c) => {
      if (c.url.includes('/content_publishing_limit')) return { body: { data: [{ quota_usage: 3, config: { quota_total: 50, quota_duration: 86400 } }] } };
      if (c.url.includes('/media_publish')) return { body: { id: 'M9' } };
      if (c.url.includes('fields=permalink')) return { body: { permalink: 'https://www.instagram.com/reel/abc/', id: 'M9' } };
      return { body: { status_code: 'FINISHED', status: 'Finished: Media has been uploaded', id: 'C1' } };
    });
    const cl = client(f);
    expect(await cl.statusContainer('C1')).toEqual({ statusCode: 'FINISHED', status: 'Finished: Media has been uploaded' });
    expect(calls[0]!.url).toBe('https://graph.facebook.com/v27.0/C1?fields=status_code%2Cstatus');
    expect(await cl.publicar('C1')).toEqual({ mediaId: 'M9' });
    expect(calls[1]!.url).toBe(`https://graph.facebook.com/v27.0/${IG}/media_publish`);
    expect(calls[1]!.body).toEqual({ creation_id: 'C1' });
    const since = new Date('2026-12-01T12:00:00.000Z');
    expect(await cl.limitePublicacao(since)).toEqual({ usado: 3, total: 50, duracaoSeg: 86400 });
    expect(calls[2]!.url).toBe(`https://graph.facebook.com/v27.0/${IG}/content_publishing_limit?fields=quota_usage%2Cconfig&since=${since.getTime() / 1000}`);
    expect(await cl.permalink('M9')).toBe('https://www.instagram.com/reel/abc/');
    for (const c of calls) expect(c.url).not.toContain(TOKEN);
  });

  test('erro da Graph vira MetaError classificado e a mensagem nunca carrega o token', async () => {
    const casos: [unknown, string][] = [
      [{ message: `Invalid OAuth access token - ${TOKEN}`, type: 'OAuthException', code: 190, error_subcode: 467 }, 'token'],
      [{ message: 'API Session', code: 102 }, 'token'],
      [{ message: 'perm', code: 10 }, 'permissao'],
      [{ message: 'perm', code: 200 }, 'permissao'],
      [{ message: 'perm or token', code: 24, error_subcode: 2207006 }, 'permissao'],
      [{ message: 'max posts', code: 9, error_subcode: 2207042 }, 'limite'],
      [{ message: 'too many', code: 4 }, 'limite'],
      [{ message: 'too many', code: 17 }, 'limite'],
      [{ message: 'app limit', code: 341 }, 'limite'],
      [{ message: 'format', code: 352, error_subcode: 2207026 }, 'outro'],
    ];
    for (const [error, tipo] of casos) {
      const { f } = mockFetch(() => ({ status: 400, body: { error } }));
      const e = await client(f).publicar('C1').catch((x: unknown) => x);
      expect(e).toBeInstanceOf(MetaError);
      expect((e as MetaError).tipo).toBe(tipo);
      expect((e as MetaError).message).not.toContain(TOKEN);
      expect(JSON.stringify(e)).not.toContain(TOKEN);
    }
  });

  test('HTTP 401 sem corpo conhecido = token', async () => {
    const { f } = mockFetch(() => ({ status: 401, body: {} }));
    const e = (await client(f).statusContainer('C1').catch((x: unknown) => x)) as MetaError;
    expect(e.tipo).toBe('token');
  });
});

// ---------------------------------------------------------------- legenda

describe('textoReels', () => {
  const at = new Date('2026-12-01T17:05:00.000Z'); // 14:05 em America/Bahia
  test('nome curto, POR, conferido com a hora, Link na bio, #publi e Feito com IA', () => {
    const t = textoReels({ produto: 'Organizador De Gaveta Multiuso, Kit 6 Peças - Branco', porCents: 2990, deCents: null, conferidoEm: at });
    expect(t).toBe(['Organizador De Gaveta Multiuso', 'Por R$ 29,90', 'Conferido hoje às 14:05. Preço pode mudar.', 'Link na bio', '#publi', 'Feito com IA'].join('\n'));
  });
  test('DE só quando existe e é maior', () => {
    expect(textoReels({ produto: 'Fone X', porCents: 5000, deCents: 8000, conferidoEm: at })).toContain('De R$ 80,00 por R$ 50,00');
    expect(textoReels({ produto: 'Fone X', porCents: 5000, deCents: 5000, conferidoEm: at })).not.toContain('De ');
    expect(textoReels({ produto: 'Fone X', porCents: 5000, deCents: null, conferidoEm: at })).not.toContain('De ');
  });
  test('#publi e Feito com IA sempre, sem link no texto', () => {
    const t = textoReels({ produto: 'Mouse https://shopee.com.br/x sem fio', porCents: 100, deCents: null, conferidoEm: at });
    expect(t).toMatch(/#publi/);
    expect(t).toMatch(/Feito com IA/);
    expect(t).not.toMatch(/https?:\/\//);
  });
});

// ---------------------------------------------------------------- publicador

const ROOT = mkdtempSync(join(tmpdir(), 'fuco-ig-'));
mkdirSync(join(ROOT, 'render/p1'), { recursive: true });
writeFileSync(join(ROOT, 'render/p1/v2.mp4'), Buffer.from([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70]));

function payload(o: Partial<PublishPayload> = {}): PublishPayload {
  const at = new Date('2026-12-01T15:00:00.000Z');
  return {
    canal: 'instagram_reels', rede: 'instagram', scheduleItemId: 'item-1', productId: 'p1', vitrine: 12, produto: 'Organizador',
    texto: textoReels({ produto: 'Organizador', porCents: 1099, deCents: null, conferidoEm: at }),
    midia: { tipo: 'video', caminho: 'render/p1/v2.mp4' }, link: 'https://s.shopee.com.br/Ab1', precoCents: 1099, deCents: null, conferidoEm: at.toISOString(), ...o,
  };
}

interface FakeMeta extends MetaIgClient {
  log: string[];
  statuses: string[];
  usado: number;
  falha?: Partial<Record<'criar' | 'enviar' | 'status' | 'publicar' | 'limite', Error>>;
  criado?: { caption: string; aiGenerated: boolean };
  story?: { aiGenerated: boolean };
  bytes?: number;
  since?: Date;
}
function fakeMeta(): FakeMeta {
  const m: FakeMeta = {
    igUserId: IG,
    log: [],
    statuses: ['IN_PROGRESS', 'FINISHED'],
    usado: 0,
    async criarContainerReels(o) {
      m.log.push('criar');
      if (m.falha?.criar) throw m.falha.criar;
      m.criado = o;
      return { id: 'C1', uri: 'https://rupload.facebook.com/ig-api-upload/v27.0/C1' };
    },
    async criarContainerStory(o) {
      m.log.push('criar_story');
      if (m.falha?.criar) throw m.falha.criar;
      m.story = o;
      return { id: 'S1', uri: 'https://rupload.facebook.com/ig-api-upload/v27.0/S1' };
    },
    async enviarVideo(_uri, bytes) {
      m.log.push('enviar');
      if (m.falha?.enviar) throw m.falha.enviar;
      m.bytes = bytes.length;
    },
    async statusContainer() {
      m.log.push('status');
      if (m.falha?.status) throw m.falha.status;
      const s = m.statuses.length > 1 ? m.statuses.shift()! : m.statuses[0]!;
      return { statusCode: s, status: s === 'ERROR' ? '2207026' : null };
    },
    async publicar() {
      m.log.push('publicar');
      if (m.falha?.publicar) throw m.falha.publicar;
      return { mediaId: 'M1' };
    },
    async limitePublicacao(since) {
      m.log.push('limite');
      m.since = since;
      if (m.falha?.limite) throw m.falha.limite;
      return { usado: m.usado, total: 50, duracaoSeg: 86400 };
    },
    async permalink() {
      return 'https://www.instagram.com/reel/XYZ/';
    },
    async insightsMidia() {
      return { data: [] };
    },
    async insightsConta() {
      return { data: [] };
    },
    uso: () => null,
  };
  return m;
}

function ig(o: { meta?: FakeMeta | null; tetoDiario?: number } = {}) {
  const meta = o.meta === null ? undefined : (o.meta ?? fakeMeta());
  const logs: Record<string, unknown>[] = [];
  const sleeps: number[] = [];
  const svc = createInstagramPublisher({
    cfg: { ...loadInstagramConfig(), esperaIntervaloSeg: 60, esperaMaxTentativas: 5 },
    meta,
    igUserId: IG,
    tetoDiario: o.tetoDiario ?? 50,
    mediaRoot: ROOT,
    now: () => new Date('2026-12-01T15:30:00.000Z'),
    sleep: async (ms) => void sleeps.push(ms),
    log: (x) => logs.push(x),
  });
  return { svc, meta: meta as FakeMeta, logs, sleeps };
}

describe('publicador de Reels', () => {
  test('limite → contêiner REELS → upload do MP4 → espera FINISHED → publica; devolve o id e o link', async () => {
    const { svc, meta, sleeps, logs } = ig();
    const r = await svc.publisher.publish(payload());
    expect(meta.log).toEqual(['limite', 'criar', 'enviar', 'status', 'status', 'publicar']);
    expect(meta.criado).toEqual({ caption: payload().texto, aiGenerated: true });
    expect(meta.bytes).toBe(8);
    expect(sleeps).toEqual([60_000, 60_000]);
    expect(r.externalId).toBe('M1');
    // a API recusa since de 24 h exatas ("has to be within 1 days ago", code 100): 23h55
    expect(meta.since!.toISOString()).toBe('2026-11-30T15:35:00.000Z');
    expect(logs.find((l) => l.type === 'instagram.limite')).toMatchObject({ usado: 0, total: 50, duracaoSeg: 86400 });
    expect(logs.find((l) => l.type === 'instagram.publicado')).toMatchObject({ mediaId: 'M1', permalink: 'https://www.instagram.com/reel/XYZ/' });
  });

  test('polling com teto: nunca FINISHED → timeout depois de N consultas, sem publicar e sem pausar o canal', async () => {
    const meta = fakeMeta();
    meta.statuses = ['IN_PROGRESS'];
    const { svc, sleeps } = ig({ meta });
    const e = await svc.publisher.publish(payload()).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(Error);
    expect(e).not.toBeInstanceOf(CanalIndisponivel);
    expect((e as Error).message).toMatch(/timeout_processamento/);
    expect(meta.log.filter((x) => x === 'status')).toHaveLength(5);
    expect(meta.log).not.toContain('publicar');
    expect(sleeps).toHaveLength(5);
  });

  test('status ERROR ou EXPIRED → falha sem publicar', async () => {
    for (const s of ['ERROR', 'EXPIRED']) {
      const meta = fakeMeta();
      meta.statuses = [s];
      const { svc } = ig({ meta });
      await expect(svc.publisher.publish(payload())).rejects.toThrow(new RegExp(`processamento_${s}`));
      expect(meta.log).not.toContain('publicar');
    }
  });

  test('limite atingido (pela API) → CanalIndisponivel, nada criado', async () => {
    const meta = fakeMeta();
    meta.usado = 50;
    const { svc } = ig({ meta });
    const e = await svc.publisher.publish(payload()).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(CanalIndisponivel);
    expect((e as CanalIndisponivel).motivo).toMatch(/^limite/);
    expect(meta.log).toEqual(['limite']);
  });

  test('teto da config menor que o da API também trava', async () => {
    const meta = fakeMeta();
    meta.usado = 10;
    const { svc } = ig({ meta, tetoDiario: 10 });
    await expect(svc.publisher.publish(payload())).rejects.toBeInstanceOf(CanalIndisponivel);
  });

  test('limite atingido no publish (code 9 / 2207042) → CanalIndisponivel', async () => {
    const meta = fakeMeta();
    meta.falha = { publicar: new MetaError('publicar', 400, { message: 'max posts', code: 9, error_subcode: 2207042 }) };
    const { svc } = ig({ meta });
    const e = (await svc.publisher.publish(payload()).catch((x: unknown) => x)) as CanalIndisponivel;
    expect(e).toBeInstanceOf(CanalIndisponivel);
    expect(e.motivo).toMatch(/^limite/);
  });

  test('token inválido → CanalIndisponivel e o token não aparece em erro nem em log', async () => {
    const meta = fakeMeta();
    meta.falha = { limite: new MetaError('limite', 400, { message: `Error validating access token ${TOKEN}`, code: 190, error_subcode: 463 }, [TOKEN]) };
    const { svc, logs } = ig({ meta });
    const e = (await svc.publisher.publish(payload()).catch((x: unknown) => x)) as CanalIndisponivel;
    expect(e).toBeInstanceOf(CanalIndisponivel);
    expect(e.motivo).toMatch(/^token/);
    expect(e.message).not.toContain(TOKEN);
    expect(JSON.stringify(logs)).not.toContain(TOKEN);
    expect(meta.log).toEqual(['limite']);
  });

  test('permissão negada no contêiner → CanalIndisponivel', async () => {
    const meta = fakeMeta();
    meta.falha = { criar: new MetaError('criar', 403, { message: 'perm', code: 10 }) };
    const { svc } = ig({ meta });
    expect(((await svc.publisher.publish(payload()).catch((x: unknown) => x)) as CanalIndisponivel).motivo).toMatch(/^permissao/);
  });

  test('erro comum (formato) → falha o item sem pausar o canal', async () => {
    const meta = fakeMeta();
    meta.falha = { enviar: new MetaError('enviar', 400, { message: 'format', code: 352, error_subcode: 2207026 }) };
    const { svc } = ig({ meta });
    const e = await svc.publisher.publish(payload()).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(Error);
    expect(e).not.toBeInstanceOf(CanalIndisponivel);
  });

  test('travas: sem cliente, conta diferente, sem #publi, sem Feito com IA, foto em vez de vídeo, fora do disco', async () => {
    await expect(ig({ meta: null }).svc.publisher.publish(payload())).rejects.toBeInstanceOf(CanalIndisponivel);
    const outra = { ...fakeMeta(), igUserId: '999' } as FakeMeta;
    await expect(ig({ meta: outra }).svc.publisher.publish(payload())).rejects.toBeInstanceOf(CanalIndisponivel);
    const recusa = async (p: PublishPayload, motivo: string) => {
      const { svc, meta } = ig();
      const e = (await svc.publisher.publish(p).catch((x: unknown) => x)) as EnvioRecusado;
      expect(e).toBeInstanceOf(EnvioRecusado);
      expect(e.motivo).toBe(motivo);
      expect(meta.log).toEqual([]);
    };
    await recusa(payload({ texto: 'oi\nFeito com IA' }), 'sem_publi');
    await recusa(payload({ texto: 'oi\n#publi' }), 'sem_rotulo_ia');
    await recusa(payload({ midia: { tipo: 'photo', caminho: 'render/p1/v2.mp4' } }), 'so_video');
    await recusa(payload({ midia: { tipo: 'video', caminho: '../../etc/passwd.mp4' } }), 'midia_fora_do_disco');
    await recusa(payload({ midia: { tipo: 'video', caminho: 'render/p1/nao.mp4' } }), 'midia_sumiu');
  });
});

// ---------------------------------------------------------------- P15b: stories

function storyPayload(o: Partial<PublishPayload> = {}): PublishPayload {
  return payload({ canal: 'instagram_stories', texto: '', midia: { tipo: 'video', caminho: 'render/p1/v2.mp4' }, ...o });
}

describe('publicador de stories', () => {
  test('limite → contêiner STORIES → upload do MP4 → FINISHED → publica; sem is_ai_generated (a doc não cita para story)', async () => {
    const { svc, meta } = ig();
    const r = await svc.storiesPublisher.publish(storyPayload());
    expect(meta.log).toEqual(['limite', 'criar_story', 'enviar', 'status', 'status', 'publicar']);
    expect(meta.story).toEqual({ aiGenerated: false });
    expect(r.externalId).toBe('M1');
  });

  test('teto compartilhado com os Reels: a API já conta 50 publicações (Reels + stories) → não publica e pausa', async () => {
    const meta = fakeMeta();
    meta.usado = 50;
    const { svc } = ig({ meta });
    await expect(svc.storiesPublisher.publish(storyPayload())).rejects.toBeInstanceOf(CanalIndisponivel);
    expect(meta.log).toEqual(['limite']);
    // o teto da config (compartilhado "instagram") também vale para o story
    const m2 = fakeMeta();
    m2.usado = 10;
    await expect(ig({ meta: m2, tetoDiario: 10 }).svc.storiesPublisher.publish(storyPayload())).rejects.toBeInstanceOf(CanalIndisponivel);
  });

  test('token, permissão ou limite no story → CanalIndisponivel (o despacho pausa e avisa)', async () => {
    for (const [code, sub] of [[190, undefined], [10, undefined], [9, 2207042]] as const) {
      const meta = fakeMeta();
      meta.falha = { criar: new MetaError('criar', 400, { message: 'x', code, ...(sub ? { error_subcode: sub } : {}) }) };
      await expect(ig({ meta }).svc.storiesPublisher.publish(storyPayload())).rejects.toBeInstanceOf(CanalIndisponivel);
    }
  });

  test('travas: só vídeo MP4 do disco, só canal de stories', async () => {
    const { svc } = ig();
    await expect(svc.storiesPublisher.publish(storyPayload({ midia: { tipo: 'photo', caminho: 'render/p1/v2.mp4' } }))).rejects.toBeInstanceOf(EnvioRecusado);
    await expect(svc.storiesPublisher.publish(storyPayload({ midia: { tipo: 'video', caminho: '../fora.mp4' } }))).rejects.toBeInstanceOf(EnvioRecusado);
    await expect(svc.storiesPublisher.publish(storyPayload({ canal: 'instagram_reels' }))).rejects.toBeInstanceOf(EnvioRecusado);
  });
});

describe('P20: versão da Graph API centralizada na config', () => {
  test('config/instagram.json usa a v27.0 (a que a própria API devolve na paginação) e o cliente monta as URLs com ela', async () => {
    const cfg = loadInstagramConfig();
    expect(cfg.graphVersion).toBe('v27.0');
    const { f, calls } = mockFetch(() => ({ body: { permalink: 'https://www.instagram.com/reel/x/' } }));
    await createMetaIgClient({ token: TOKEN, igUserId: IG, version: cfg.graphVersion, fetch: f }).permalink('M1');
    expect(calls[0]!.url.startsWith('https://graph.facebook.com/v27.0/M1?')).toBe(true);
  });
});
