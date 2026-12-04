// P24: cliente da YouTube Data API v3 (OAuth com refresh token + upload resumível) e publicador de Shorts.
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import type { PublishPayload } from '../src/agenda/service.js';
import { CanalIndisponivel, EnvioRecusado } from '../src/channels/erros.js';
import { createYoutubeClient, YoutubeError, type YoutubeClient } from '../src/channels/youtube-api.js';
import { createYoutubePublisher, loadYoutubeConfig, textoShorts } from '../src/channels/youtube.js';

const CID = '123-abc.apps.googleusercontent.com';
const SECRET = 'GOCSPX-segredo-nunca-no-log';
const REFRESH = '1//refresh-token-nunca-no-log';
const ACCESS = 'ya29.access-token-nunca-no-log';

interface Call { url: string; method: string; headers: Record<string, string>; body: unknown }
type Resp = { status?: number; body?: unknown; headers?: Record<string, string> };
function mockFetch(responder: (c: Call, i: number) => Resp) {
  const calls: Call[] = [];
  const f = (async (input: string | URL, init?: RequestInit) => {
    const headers = Object.fromEntries(new Headers(init?.headers).entries());
    const raw = init?.body;
    let body: unknown = raw;
    if (typeof raw === 'string') body = headers['content-type']?.includes('json') ? JSON.parse(raw) : raw;
    else if (raw instanceof URLSearchParams) body = Object.fromEntries(raw.entries());
    const c: Call = { url: String(input), method: init?.method ?? 'GET', headers, body };
    calls.push(c);
    const r = responder(c, calls.length - 1);
    return new Response(r.body === undefined ? null : JSON.stringify(r.body), { status: r.status ?? 200, headers: { 'content-type': 'application/json', ...(r.headers ?? {}) } });
  }) as typeof fetch;
  return { f, calls };
}

const LOCATION = 'https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&upload_id=xa298sd_f&part=snippet,status,paidProductPlacementDetails';
const meta = { snippet: { title: 'T', description: 'D', categoryId: '22' }, status: { privacyStatus: 'public' as const, selfDeclaredMadeForKids: false, containsSyntheticMedia: true }, paidProductPlacementDetails: { hasPaidProductPlacement: true } };

function fluxoOk(extra?: (c: Call) => Resp | undefined) {
  return mockFetch((c) => {
    const e = extra?.(c);
    if (e) return e;
    if (c.url === 'https://oauth2.googleapis.com/token') return { body: { access_token: ACCESS, expires_in: 3599, token_type: 'Bearer' } };
    if (c.method === 'POST') return { status: 200, headers: { location: LOCATION } };
    return { status: 201, body: { id: 'VID123', snippet: { channelId: 'UCfuco' } } };
  });
}

describe('cliente YouTube (OAuth + upload resumível)', () => {
  const client = (f: typeof fetch, now = () => new Date('2026-12-03T15:00:00Z')) => createYoutubeClient({ clientId: CID, clientSecret: SECRET, refreshToken: REFRESH, fetch: f, now });

  test('troca o refresh token, inicia a sessão resumível e envia o MP4; devolve id e canal', async () => {
    const { f, calls } = fluxoOk();
    const bytes = new Uint8Array([1, 2, 3, 4]);
    const r = await client(f).enviarVideo(meta, bytes);
    expect(r).toEqual({ id: 'VID123', channelId: 'UCfuco' });
    const [tok, init, put] = calls;
    expect(tok!.method).toBe('POST');
    expect(tok!.body).toEqual({ client_id: CID, client_secret: SECRET, refresh_token: REFRESH, grant_type: 'refresh_token' });
    expect(init!.url).toBe('https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet%2Cstatus%2CpaidProductPlacementDetails');
    expect(init!.headers.authorization).toBe(`Bearer ${ACCESS}`);
    expect(init!.headers['x-upload-content-length']).toBe('4');
    expect(init!.headers['x-upload-content-type']).toBe('video/mp4');
    expect(init!.body).toEqual(meta);
    expect(put!.method).toBe('PUT');
    expect(put!.url).toBe(LOCATION);
    expect(put!.headers['content-type']).toBe('video/mp4');
    expect(put!.body).toBeInstanceOf(Uint8Array);
    for (const c of calls) expect(c.url).not.toMatch(/ya29|refresh-token|GOCSPX/);
  });

  test('reaproveita o access token até perto de vencer', async () => {
    let t = new Date('2026-12-03T15:00:00Z');
    const { f, calls } = fluxoOk();
    const c = client(f, () => t);
    await c.enviarVideo(meta, new Uint8Array([1]));
    await c.enviarVideo(meta, new Uint8Array([1]));
    expect(calls.filter((x) => x.url.includes('oauth2')).length).toBe(1);
    t = new Date(t.getTime() + 3600_000);
    await c.enviarVideo(meta, new Uint8Array([1]));
    expect(calls.filter((x) => x.url.includes('oauth2')).length).toBe(2);
  });

  test('refresh token expirado/revogado (invalid_grant) → erro tipo token, sem segredo na mensagem', async () => {
    const { f, calls } = mockFetch(() => ({ status: 400, body: { error: 'invalid_grant', error_description: `Token has been expired or revoked. ${REFRESH}` } }));
    const e = await client(f).enviarVideo(meta, new Uint8Array([1])).catch((x) => x);
    expect(e).toBeInstanceOf(YoutubeError);
    expect((e as YoutubeError).tipo).toBe('token');
    expect(String((e as Error).message)).not.toContain(REFRESH);
    expect(calls).toHaveLength(1);
  });

  test.each([
    [403, 'quotaExceeded', 'cota'],
    [403, 'dailyLimitExceeded', 'cota'],
    [403, 'rateLimitExceeded', 'cota'],
    [429, 'rateLimitExceeded', 'cota'],
    [400, 'uploadLimitExceeded', 'cota'],
    [401, 'authError', 'token'],
    [401, 'expired', 'token'],
    [401, 'youtubeSignupRequired', 'permissao'],
    [403, 'insufficientPermissions', 'permissao'],
    [403, 'forbidden', 'permissao'],
    [400, 'invalidTitle', 'outro'],
  ] as const)('HTTP %i %s → %s', async (status, reason, tipo) => {
    const { f } = fluxoOk((c) => (c.method === 'POST' && c.url.includes('/upload/') ? { status, body: { error: { code: status, message: `msg ${ACCESS}`, errors: [{ reason, domain: 'youtube' }] } } } : undefined));
    const e = (await client(f).enviarVideo(meta, new Uint8Array([1])).catch((x) => x)) as YoutubeError;
    expect(e).toBeInstanceOf(YoutubeError);
    expect(e.tipo).toBe(tipo);
    expect(e.reason).toBe(reason);
    expect(e.message).not.toContain(ACCESS);
  });

  test('Location fora do googleapis.com não recebe o token nem o vídeo', async () => {
    const { f, calls } = fluxoOk((c) => (c.method === 'POST' && c.url.includes('/upload/') ? { status: 200, headers: { location: 'https://evil.example.com/up' } } : undefined));
    await expect(client(f).enviarVideo(meta, new Uint8Array([1]))).rejects.toBeInstanceOf(YoutubeError);
    expect(calls.some((c) => c.url.includes('evil'))).toBe(false);
  });
});

// ---------------------------------------------------------------- publicador

const ROOT = mkdtempSync(join(tmpdir(), 'fuco-yt-'));
mkdirSync(join(ROOT, 'p'), { recursive: true });
writeFileSync(join(ROOT, 'p', 'v2.mp4'), Buffer.from([0, 0, 0, 0x18]));
const CONFERIDO = new Date('2026-12-03T16:07:00Z'); // 13:07 em America/Bahia
const VITRINE = 'https://fuco-vitrine.exemplo.workers.dev';

function payload(o: Partial<PublishPayload> = {}): PublishPayload {
  const base = { produto: 'Garrafa térmica inox 500 ml', porCents: 3990, deCents: 5990, conferidoEm: CONFERIDO, link: `${VITRINE}/p/garrafa-termica-inox-500-ml-12` };
  const t = textoShorts(base);
  return {
    canal: 'youtube_shorts', rede: 'youtube', scheduleItemId: 'item-1', productId: 'prod-1', vitrine: 12, produto: base.produto,
    texto: t.descricao, titulo: t.titulo, midia: { tipo: 'video', caminho: 'p/v2.mp4', duracaoMs: 32_000 }, link: base.link,
    precoCents: 3990, deCents: 5990, conferidoEm: CONFERIDO.toISOString(), ...o,
  };
}

function fakeClient(o: { erro?: Error; channelId?: string } = {}) {
  const enviados: { meta: unknown; bytes: number }[] = [];
  const c: YoutubeClient = {
    async enviarVideo(m, bytes) {
      if (o.erro) throw o.erro;
      enviados.push({ meta: m, bytes: bytes.length });
      return { id: 'VID123', channelId: o.channelId ?? 'UCfuco' };
    },
  };
  return { c, enviados };
}

function pub(o: { client?: YoutubeClient | undefined; uploadsHoje?: number; channelId?: string | undefined } = {}) {
  return createYoutubePublisher({
    cfg: loadYoutubeConfig(),
    client: 'client' in o ? o.client : fakeClient().c,
    channelId: 'channelId' in o ? o.channelId : 'UCfuco',
    vitrineUrl: VITRINE,
    uploadsUltimas24h: async () => o.uploadsHoje ?? 0,
    mediaRoot: ROOT,
    log: () => {},
  });
}

describe('textoShorts', () => {
  test('título curto com nome e preço, sem < >, até 100 caracteres', () => {
    const t = textoShorts({ produto: 'Kit <3> potes herméticos de vidro com tampa bambu https://x.com/a '.repeat(3), porCents: 4990, deCents: null, conferidoEm: CONFERIDO, link: `${VITRINE}/p/x-1` });
    expect(t.titulo.length).toBeLessThanOrEqual(100);
    expect(t.titulo).not.toMatch(/[<>]/);
    expect(t.titulo).toContain('R$ 49,90');
    expect(t.titulo).not.toContain('http');
  });

  test('descrição: conferido com a hora, link da vitrine, Feito com IA, #publi e #shorts', () => {
    const t = textoShorts({ produto: 'Garrafa térmica inox 500 ml', porCents: 3990, deCents: 5990, conferidoEm: CONFERIDO, link: `${VITRINE}/p/g-12` });
    expect(t.descricao).toContain('Conferido hoje às 13:07. Preço pode mudar.');
    expect(t.descricao).toContain('De R$ 59,90 por R$ 39,90');
    expect(t.descricao).toContain(`${VITRINE}/p/g-12`);
    expect(t.descricao).toContain('Feito com IA');
    expect(t.descricao).toMatch(/#publi\b/);
    expect(t.descricao).toMatch(/#shorts\b/);
    expect(t.descricao).not.toMatch(/[<>]/);
  });

  test('a hora do conferido muda com o recheck (texto feito na hora)', () => {
    const a = textoShorts({ produto: 'X', porCents: 100, deCents: null, conferidoEm: new Date('2026-12-03T12:00:00Z'), link: `${VITRINE}/p/x-1` });
    const b = textoShorts({ produto: 'X', porCents: 100, deCents: null, conferidoEm: new Date('2026-12-03T21:59:00Z'), link: `${VITRINE}/p/x-1` });
    expect(a.descricao).toContain('às 09:00');
    expect(b.descricao).toContain('às 18:59');
  });
});

describe('publicador youtube_shorts', () => {
  test('publica com título, descrição, categoria, público, não infantil, conteúdo sintético e promoção paga', async () => {
    const { c, enviados } = fakeClient();
    const r = await pub({ client: c }).publisher.publish(payload());
    expect(r).toEqual({ externalId: 'VID123' });
    expect(enviados[0]!.bytes).toBe(4);
    expect(enviados[0]!.meta).toEqual({
      snippet: { title: payload().titulo, description: payload().texto, categoryId: '22' },
      status: { privacyStatus: 'public', selfDeclaredMadeForKids: false, containsSyntheticMedia: true },
      paidProductPlacementDetails: { hasPaidProductPlacement: true },
    });
  });

  test('sem #publi, sem "Feito com IA", sem #shorts ou sem título → recusa, nada sobe', async () => {
    const { c, enviados } = fakeClient();
    const p = pub({ client: c });
    await expect(p.publisher.publish(payload({ texto: payload().texto.replace('#publi', '') }))).rejects.toMatchObject({ motivo: 'sem_publi' });
    await expect(p.publisher.publish(payload({ texto: payload().texto.replace('Feito com IA', '') }))).rejects.toMatchObject({ motivo: 'sem_rotulo_ia' });
    await expect(p.publisher.publish(payload({ texto: payload().texto.replace('#shorts', '') }))).rejects.toMatchObject({ motivo: 'sem_shorts' });
    await expect(p.publisher.publish(payload({ titulo: undefined }))).rejects.toMatchObject({ motivo: 'sem_titulo' });
    await expect(p.publisher.publish(payload({ texto: payload().texto.replace(/Conferido hoje às \d\d:\d\d/, 'x') }))).rejects.toMatchObject({ motivo: 'sem_conferido' });
    expect(enviados).toHaveLength(0);
  });

  test('vídeo acima de 60 s, sem duração ou fora do disco → recusa', async () => {
    const p = pub();
    await expect(p.publisher.publish(payload({ midia: { tipo: 'video', caminho: 'p/v2.mp4', duracaoMs: 60_001 } }))).rejects.toMatchObject({ motivo: 'video_longo' });
    await expect(p.publisher.publish(payload({ midia: { tipo: 'video', caminho: 'p/v2.mp4' } }))).rejects.toMatchObject({ motivo: 'sem_duracao' });
    await expect(p.publisher.publish(payload({ midia: { tipo: 'video', caminho: '../fora.mp4', duracaoMs: 1000 } }))).rejects.toMatchObject({ motivo: 'midia_fora_do_disco' });
  });

  test('link que não é da vitrine → recusa', async () => {
    await expect(pub().publisher.publish(payload({ link: 'https://s.shopee.com.br/abc' }))).rejects.toMatchObject({ motivo: 'link_nao_e_da_vitrine' });
  });

  test('cota: com o teto de uploads em 24 h atingido, pausa o canal sem chamar a API', async () => {
    const { c, enviados } = fakeClient();
    const cfg = loadYoutubeConfig();
    const e = await pub({ client: c, uploadsHoje: cfg.cotaUploadsDia }).publisher.publish(payload()).catch((x) => x);
    expect(e).toBeInstanceOf(CanalIndisponivel);
    expect((e as CanalIndisponivel).motivo).toMatch(/^cota/);
    expect(enviados).toHaveLength(0);
  });

  test('token expirado/revogado → CanalIndisponivel (o despacho pausa e avisa)', async () => {
    const { c } = fakeClient({ erro: new YoutubeError('token', 'token', 400, 'invalid_grant', 'Token has been expired or revoked.') });
    const e = await pub({ client: c }).publisher.publish(payload()).catch((x) => x);
    expect(e).toBeInstanceOf(CanalIndisponivel);
    expect((e as CanalIndisponivel).motivo).toMatch(/^token/);
  });

  test('cota da API (quotaExceeded) → CanalIndisponivel; erro de título → falha só o item', async () => {
    const q = await pub({ client: fakeClient({ erro: new YoutubeError('upload', 'cota', 403, 'quotaExceeded', 'quota') }).c }).publisher.publish(payload()).catch((x) => x);
    expect(q).toBeInstanceOf(CanalIndisponivel);
    const t = await pub({ client: fakeClient({ erro: new YoutubeError('upload', 'outro', 400, 'invalidTitle', 'bad') }).c }).publisher.publish(payload()).catch((x) => x);
    expect(t).not.toBeInstanceOf(CanalIndisponivel);
    expect(t).toBeInstanceOf(Error);
  });

  test('sem credenciais → CanalIndisponivel; vídeo subiu em outro canal → CanalIndisponivel', async () => {
    await expect(pub({ client: undefined }).publisher.publish(payload())).rejects.toBeInstanceOf(CanalIndisponivel);
    const e = await pub({ client: fakeClient({ channelId: 'UCoutro' }).c }).publisher.publish(payload()).catch((x) => x);
    expect(e).toBeInstanceOf(CanalIndisponivel);
    expect((e as CanalIndisponivel).motivo).toMatch(/canal_diferente/);
  });

  test('EnvioRecusado não pausa o canal', async () => {
    const e = await pub().publisher.publish(payload({ midia: { tipo: 'photo', caminho: 'p/v2.mp4' } })).catch((x) => x);
    expect(e).toBeInstanceOf(EnvioRecusado);
  });
});
