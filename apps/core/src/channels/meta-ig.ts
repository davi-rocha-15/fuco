// Cliente mínimo da Instagram API com login unificado (Facebook Login for Business, token de usuário do sistema), P15.
// Só o que a doc oficial documenta (docs/integrations/instagram.md, conferido em 2026-12-01):
//   POST https://graph.facebook.com/{v}/{IG_USER_ID}/media            media_type=REELS, upload_type=resumable, caption, is_ai_generated
//   POST https://graph.facebook.com/{v}/{IG_USER_ID}/media            media_type=STORIES, upload_type=resumable (P15b; sem caption)
//        → {"id", "uri": "https://rupload.facebook.com/ig-api-upload/{v}/{CONTAINER_ID}"}
//   POST {uri}   headers Authorization: OAuth <token>, offset: 0, file_size: <bytes>; corpo = o MP4   → {"success": true}
//   GET  https://graph.facebook.com/{v}/{CONTAINER_ID}?fields=status_code,status   → IN_PROGRESS|FINISHED|ERROR|EXPIRED|PUBLISHED
//   POST https://graph.facebook.com/{v}/{IG_USER_ID}/media_publish    creation_id   → {"id": MEDIA_ID}
//   GET  https://graph.facebook.com/{v}/{IG_USER_ID}/content_publishing_limit?fields=quota_usage,config&since=<unix>
//   GET  https://graph.facebook.com/{v}/{MEDIA_ID}?fields=permalink
//   GET  https://graph.facebook.com/{v}/{MEDIA_ID}/insights?metric=...                       (P20; período sempre lifetime)
//   GET  https://graph.facebook.com/{v}/{IG_USER_ID}/insights?metric=...&period=day&metric_type=total_value&since&until (P20)
// P20: o cabeçalho X-Business-Use-Case-Usage (tipo instagram) de cada resposta fica em uso().
// O token vai SÓ no header Authorization (nunca na URL) e é apagado de toda mensagem de erro.
// O IG_USER_ID é fixo no cliente: não existe chamada que publique em outra conta.
// Sem retry: repetir criação/publicação pode duplicar o Reel.

export type MetaOp = 'criar' | 'enviar' | 'status' | 'publicar' | 'limite' | 'permalink' | 'insights';
/** token = 102/190/401; permissao = 3/10/200-299 e 24/2207006; limite = 9/2207042, 4, 17, 32, 341, 613, 80002 (BUC Instagram); outro = o resto. */
export type MetaTipo = 'token' | 'permissao' | 'limite' | 'outro';

interface GraphErro {
  message?: string;
  type?: string;
  code?: number;
  error_subcode?: number;
}

function classificar(http: number | null, e: GraphErro): MetaTipo {
  const c = e.code;
  const s = e.error_subcode;
  if (c === 190 || c === 102 || (http === 401 && c === undefined)) return 'token';
  if (c === 9 && s === 2207042) return 'limite';
  if (c === 4 || c === 17 || c === 32 || c === 341 || c === 613 || c === 80002) return 'limite';
  if (c === 3 || c === 10 || (c !== undefined && c >= 200 && c <= 299) || (c === 24 && s === 2207006)) return 'permissao';
  return 'outro';
}

/** Apaga segredos de um texto (o token e qualquer "access_token=..."). */
function limpar(s: string, segredos: string[]): string {
  let out = s;
  for (const k of segredos) if (k) out = out.split(k).join('[redacted]');
  return out.replace(/access_token=[^&\s"]+/gi, 'access_token=[redacted]').slice(0, 300);
}

export class MetaError extends Error {
  readonly tipo: MetaTipo;
  readonly code: number | null;
  readonly subcode: number | null;
  constructor(
    readonly op: MetaOp,
    readonly httpStatus: number | null,
    erro: GraphErro,
    segredos: string[] = [],
  ) {
    super(`${op}: ${limpar(erro.message ?? `HTTP ${httpStatus}`, segredos)}${erro.code !== undefined ? ` (code ${erro.code}${erro.error_subcode !== undefined ? `/${erro.error_subcode}` : ''})` : ''}`);
    this.name = 'MetaError';
    this.tipo = classificar(httpStatus, erro);
    this.code = erro.code ?? null;
    this.subcode = erro.error_subcode ?? null;
  }
}

export interface MetaIgClient {
  readonly igUserId: string;
  criarContainerReels(o: { caption: string; aiGenerated: boolean }): Promise<{ id: string; uri: string }>;
  /** P15b: story em vídeo pelo upload resumível. A doc não lista caption para story; is_ai_generated só se a config pedir. */
  criarContainerStory(o: { aiGenerated: boolean }): Promise<{ id: string; uri: string }>;
  enviarVideo(uri: string, bytes: Uint8Array): Promise<void>;
  statusContainer(id: string): Promise<{ statusCode: string; status: string | null }>;
  publicar(containerId: string): Promise<{ mediaId: string }>;
  limitePublicacao(since: Date): Promise<{ usado: number; total: number | null; duracaoSeg: number | null }>;
  permalink(mediaId: string): Promise<string | null>;
  /** P20: corpo cru de GET /{media-id}/insights. */
  insightsMidia(mediaId: string, metricas: string[]): Promise<Record<string, unknown>>;
  /** P20: corpo cru de GET /{ig-user-id}/insights (period=day, metric_type=total_value). */
  insightsConta(metricas: string[], since: Date, until: Date): Promise<Record<string, unknown>>;
  /** P20: o maior uso (%) do app no último X-Business-Use-Case-Usage tipo instagram, e a espera dada. null = sem cabeçalho ainda. */
  uso(): { pct: number; esperaMin: number } | null;
}

/** Lê o X-Business-Use-Case-Usage (doc de rate limiting): {<id>: [{type, call_count, total_cputime, total_time, estimated_time_to_regain_access}]}. */
export function lerUsoBuc(header: string | null): { pct: number; esperaMin: number } | null {
  if (!header) return null;
  try {
    const o = JSON.parse(header) as Record<string, { type?: string; call_count?: number; total_cputime?: number; total_time?: number; estimated_time_to_regain_access?: number }[]>;
    let r: { pct: number; esperaMin: number } | null = null;
    for (const lista of Object.values(o)) {
      for (const u of Array.isArray(lista) ? lista : []) {
        if (u.type !== 'instagram') continue;
        const pct = Math.max(Number(u.call_count) || 0, Number(u.total_cputime) || 0, Number(u.total_time) || 0);
        const esperaMin = Number(u.estimated_time_to_regain_access) || 0;
        r = { pct: Math.max(pct, r?.pct ?? 0), esperaMin: Math.max(esperaMin, r?.esperaMin ?? 0) };
      }
    }
    return r;
  } catch {
    return null;
  }
}

const RUPLOAD = /^https:\/\/rupload\.facebook\.com\/ig-api-upload\/v\d+\.\d+\/[A-Za-z0-9_]+$/;
const ID = /^[A-Za-z0-9_]+$/;

export function createMetaIgClient(o: { token: string; igUserId: string; version: string; timeoutMs?: number; uploadTimeoutMs?: number; fetch?: typeof fetch }): MetaIgClient {
  const f = o.fetch ?? fetch;
  if (!/^v\d+\.\d+$/.test(o.version)) throw new Error('versão da Graph API inválida');
  if (!/^\d+$/.test(o.igUserId)) throw new Error('META_IG_USER_ID inválido');
  const base = `https://graph.facebook.com/${o.version}`;
  const segredos = [o.token];
  let ultimoUso: { pct: number; esperaMin: number } | null = null;

  async function call(op: MetaOp, url: string, init: RequestInit, auth: string, timeoutMs: number): Promise<Record<string, unknown>> {
    let res: Response;
    try {
      res = await f(url, { ...init, headers: { ...(init.headers as Record<string, string> | undefined), authorization: auth }, signal: AbortSignal.timeout(timeoutMs) });
    } catch (e) {
      throw new MetaError(op, null, { message: `rede: ${e instanceof Error ? e.message : String(e)}` }, segredos);
    }
    const uso = lerUsoBuc(res.headers.get('x-business-use-case-usage'));
    if (uso) ultimoUso = uso;
    const body = ((await res.json().catch(() => null)) ?? {}) as Record<string, unknown>;
    const err = body.error as GraphErro | undefined;
    if (!res.ok || err) throw new MetaError(op, res.status, err ?? { message: `HTTP ${res.status}` }, segredos);
    return body;
  }
  const graph = (op: MetaOp, path: string, init: RequestInit = { method: 'GET' }) => call(op, `${base}${path}`, init, `Bearer ${o.token}`, o.timeoutMs ?? 30_000);
  const postJson = (op: MetaOp, path: string, body: object) =>
    graph(op, path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const checaId = (op: MetaOp, id: string) => {
    if (!ID.test(id)) throw new MetaError(op, null, { message: 'id inválido' });
  };

  return {
    igUserId: o.igUserId,

    async criarContainerReels({ caption, aiGenerated }) {
      const b = await postJson('criar', `/${o.igUserId}/media`, { media_type: 'REELS', upload_type: 'resumable', caption, is_ai_generated: aiGenerated });
      if (typeof b.id !== 'string' || typeof b.uri !== 'string') throw new MetaError('criar', 200, { message: 'resposta sem id/uri' });
      return { id: b.id, uri: b.uri };
    },

    async criarContainerStory({ aiGenerated }) {
      const b = await postJson('criar', `/${o.igUserId}/media`, { media_type: 'STORIES', upload_type: 'resumable', ...(aiGenerated ? { is_ai_generated: true } : {}) });
      if (typeof b.id !== 'string' || typeof b.uri !== 'string') throw new MetaError('criar', 200, { message: 'resposta sem id/uri' });
      return { id: b.id, uri: b.uri };
    },

    async enviarVideo(uri, bytes) {
      // Nunca manda o token para fora do rupload.facebook.com.
      if (!RUPLOAD.test(uri)) throw new MetaError('enviar', null, { message: 'uri de upload fora do rupload.facebook.com' });
      const b = await call('enviar', uri, { method: 'POST', headers: { offset: '0', file_size: String(bytes.length) }, body: bytes }, `OAuth ${o.token}`, o.uploadTimeoutMs ?? 300_000);
      if (b.success !== true) {
        const d = b.debug_info as { message?: string } | undefined;
        throw new MetaError('enviar', 200, { message: `upload sem sucesso: ${d?.message ?? JSON.stringify(b).slice(0, 120)}` }, segredos);
      }
    },

    async statusContainer(id) {
      checaId('status', id);
      const b = await graph('status', `/${id}?${new URLSearchParams({ fields: 'status_code,status' })}`);
      return { statusCode: typeof b.status_code === 'string' ? b.status_code : 'desconhecido', status: typeof b.status === 'string' ? b.status : null };
    },

    async publicar(containerId) {
      checaId('publicar', containerId);
      const b = await postJson('publicar', `/${o.igUserId}/media_publish`, { creation_id: containerId });
      if (typeof b.id !== 'string') throw new MetaError('publicar', 200, { message: 'resposta sem id' });
      return { mediaId: b.id };
    },

    async limitePublicacao(since) {
      const q = new URLSearchParams({ fields: 'quota_usage,config', since: String(Math.floor(since.getTime() / 1000)) });
      const b = await graph('limite', `/${o.igUserId}/content_publishing_limit?${q}`);
      const d = (Array.isArray(b.data) ? b.data[0] : undefined) as { quota_usage?: unknown; config?: { quota_total?: unknown; quota_duration?: unknown } } | undefined;
      if (typeof d?.quota_usage !== 'number') throw new MetaError('limite', 200, { message: 'resposta sem quota_usage' });
      return {
        usado: d.quota_usage,
        total: typeof d.config?.quota_total === 'number' ? d.config.quota_total : null,
        duracaoSeg: typeof d.config?.quota_duration === 'number' ? d.config.quota_duration : null,
      };
    },

    async permalink(mediaId) {
      checaId('permalink', mediaId);
      const b = await graph('permalink', `/${mediaId}?${new URLSearchParams({ fields: 'permalink' })}`);
      return typeof b.permalink === 'string' ? b.permalink : null;
    },

    async insightsMidia(mediaId, metricas) {
      checaId('insights', mediaId);
      return graph('insights', `/${mediaId}/insights?${new URLSearchParams({ metric: metricas.join(',') })}`);
    },

    async insightsConta(metricas, since, until) {
      const q = new URLSearchParams({
        metric: metricas.join(','),
        period: 'day',
        metric_type: 'total_value',
        since: String(Math.floor(since.getTime() / 1000)),
        until: String(Math.floor(until.getTime() / 1000)),
      });
      return graph('insights', `/${o.igUserId}/insights?${q}`);
    },

    uso: () => ultimoUso,
  };
}
