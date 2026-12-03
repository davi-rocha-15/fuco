// Cliente mínimo da YouTube Data API v3 (P24). Só o que a doc oficial documenta (docs/integrations/youtube.md,
// conferido em 2026-12-03):
//   POST https://oauth2.googleapis.com/token   client_id, client_secret, refresh_token, grant_type=refresh_token
//        → {"access_token", "expires_in"}. Refresh token inválido/expirado/revogado → 400 {"error": "invalid_grant"}.
//   POST https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status,...
//        headers Authorization: Bearer, X-Upload-Content-Length, X-Upload-Content-Type; corpo = recurso video (JSON)
//        → 200 com o header Location (URI da sessão resumível)
//   PUT  {Location}   corpo = o MP4   → 201 (ou 200) com o recurso video criado (id, snippet.channelId)
// Erros (docs/errors e core_errors): 401 authError/expired/required = token; 403 quotaExceeded, dailyLimitExceeded,
// rateLimitExceeded, 429 e 400 uploadLimitExceeded = cota; 401 youtubeSignupRequired, 403 forbidden e
// insufficientPermissions = permissão; o resto = outro.
// Os segredos (client secret, refresh token, access token) vão só no corpo do POST do token e no header Authorization,
// nunca na URL, e são apagados de toda mensagem de erro. Sem retry: repetir o upload pode duplicar o Short.

export type YoutubeOp = 'token' | 'iniciar' | 'upload';
export type YoutubeTipo = 'token' | 'cota' | 'permissao' | 'outro';

export class YoutubeError extends Error {
  constructor(
    readonly op: YoutubeOp,
    readonly tipo: YoutubeTipo,
    readonly httpStatus: number | null,
    readonly reason: string | null,
    msg: string,
  ) {
    super(`youtube ${op}: ${msg}${reason ? ` (${reason})` : ''}`.slice(0, 300));
    this.name = 'YoutubeError';
  }
}

export interface VideoMeta {
  snippet: { title: string; description: string; categoryId: string };
  status: { privacyStatus: 'public' | 'unlisted' | 'private'; selfDeclaredMadeForKids: boolean; containsSyntheticMedia: boolean };
  paidProductPlacementDetails?: { hasPaidProductPlacement: boolean };
}

export interface YoutubeClient {
  /** Sobe 1 vídeo pelo upload resumível. Devolve o id e o canal onde ele caiu. */
  enviarVideo(meta: VideoMeta, bytes: Uint8Array): Promise<{ id: string; channelId: string | null }>;
}

export interface YoutubeClientDeps {
  clientId: string;
  clientSecret: string;
  refreshToken: string;
  fetch?: typeof fetch;
  now?: () => Date;
}

const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const UPLOAD_URL = 'https://www.googleapis.com/upload/youtube/v3/videos';
const COTA = new Set(['quotaExceeded', 'dailyLimitExceeded', 'rateLimitExceeded', 'uploadLimitExceeded', 'quotaExceeded402', 'userRateLimitExceeded']);
const TOKEN = new Set(['authError', 'invalidCredentials', 'expired', 'authTokenExpired', 'required', 'loginRequired']);
const PERMISSAO = new Set(['youtubeSignupRequired', 'forbidden', 'insufficientPermissions', 'accessNotConfigured']);

export function classificar(http: number | null, reason: string | null): YoutubeTipo {
  if (reason && COTA.has(reason)) return 'cota';
  if (reason && PERMISSAO.has(reason)) return 'permissao';
  if (reason && TOKEN.has(reason)) return 'token';
  if (http === 429) return 'cota';
  if (http === 401) return 'token';
  return 'outro';
}

export function createYoutubeClient(deps: YoutubeClientDeps): YoutubeClient {
  const f = deps.fetch ?? fetch;
  const now = deps.now ?? (() => new Date());
  const segredos = [deps.clientSecret, deps.refreshToken];
  let cache: { token: string; ate: number } | null = null;

  const limpar = (s: string): string => {
    let out = s;
    for (const k of segredos) if (k) out = out.split(k).join('[redacted]');
    return out.replace(/ya29\.[\w.-]+/g, '[redacted]').replace(/1\/\/[\w.-]+/g, '[redacted]');
  };

  async function erroDa(op: YoutubeOp, r: Response): Promise<YoutubeError> {
    let reason: string | null = null;
    let msg = `HTTP ${r.status}`;
    try {
      const b = (await r.json()) as { error?: unknown; error_description?: string };
      if (typeof b.error === 'string') {
        reason = b.error;
        msg = b.error_description ?? b.error;
      } else if (b.error && typeof b.error === 'object') {
        const e = b.error as { message?: string; errors?: { reason?: string }[] };
        reason = e.errors?.[0]?.reason ?? null;
        msg = e.message ?? msg;
      }
    } catch {
      /* corpo vazio ou não JSON */
    }
    const tipo = op === 'token' && (reason === 'invalid_grant' || reason === 'invalid_client' || reason === 'unauthorized_client' || r.status === 401) ? 'token' : classificar(r.status, reason);
    return new YoutubeError(op, tipo, r.status, reason, limpar(msg));
  }

  async function accessToken(): Promise<string> {
    const t = now().getTime();
    if (cache && cache.ate > t) return cache.token;
    const r = await f(TOKEN_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: deps.clientId, client_secret: deps.clientSecret, refresh_token: deps.refreshToken, grant_type: 'refresh_token' }),
    });
    if (!r.ok) throw await erroDa('token', r);
    const b = (await r.json()) as { access_token?: string; expires_in?: number };
    if (!b.access_token) throw new YoutubeError('token', 'token', r.status, null, 'resposta sem access_token');
    // Renova 5 min antes de vencer.
    cache = { token: b.access_token, ate: t + Math.max(0, (b.expires_in ?? 3600) - 300) * 1000 };
    segredos.push(b.access_token);
    return b.access_token;
  }

  return {
    async enviarVideo(meta, bytes) {
      const token = await accessToken();
      const parts = ['snippet', 'status', ...(meta.paidProductPlacementDetails ? ['paidProductPlacementDetails'] : [])].join(',');
      const url = `${UPLOAD_URL}?${new URLSearchParams({ uploadType: 'resumable', part: parts })}`;
      const ini = await f(url, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${token}`,
          'content-type': 'application/json; charset=UTF-8',
          'x-upload-content-length': String(bytes.length),
          'x-upload-content-type': 'video/mp4',
        },
        body: JSON.stringify(meta),
      });
      if (!ini.ok) throw await erroDa('iniciar', ini);
      const loc = ini.headers.get('location');
      let destino: URL;
      try {
        destino = new URL(loc ?? '');
      } catch {
        throw new YoutubeError('iniciar', 'outro', ini.status, null, 'resposta sem Location');
      }
      // O token e o vídeo só vão para o host de upload do Google.
      if (destino.protocol !== 'https:' || destino.hostname !== 'www.googleapis.com' || !destino.pathname.startsWith('/upload/youtube/v3/videos')) {
        throw new YoutubeError('iniciar', 'outro', ini.status, null, 'Location fora do www.googleapis.com');
      }
      const up = await f(destino.toString(), {
        method: 'PUT',
        headers: { authorization: `Bearer ${token}`, 'content-type': 'video/mp4', 'content-length': String(bytes.length) },
        body: bytes,
      });
      if (!up.ok) throw await erroDa('upload', up);
      const v = (await up.json()) as { id?: string; snippet?: { channelId?: string } };
      if (!v.id) throw new YoutubeError('upload', 'outro', up.status, null, 'resposta sem id do vídeo');
      return { id: v.id, channelId: v.snippet?.channelId ?? null };
    },
  };
}
