// Cliente do Core para o worker (rede interna `fuco`; o worker não tem porta publicada).
// Só o Core grava no banco: o worker pede o job, a narração, e devolve o MP4 pronto.
export interface JobInput {
  title: string;
  hook: string;
  benefits: string[];
  priceCents: number;
  originalPriceCents: number | null;
  checkedAt: string;
  vitrineNumber: number;
  script: string;
  /** Relativo ao MEDIA_ROOT: produtos/<productId>/img/<sha256>.<ext> (validado pelo Core). */
  imagePath: string;
}

/** P15b: Story de oferta (sem roteiro, sem voz). */
export interface StoryJobInput {
  title: string;
  priceCents: number;
  originalPriceCents: number | null;
  checkedAt: string;
  vitrineNumber: number;
  imagePath: string;
  scheduleItemId: string | null;
}

export interface ClaimedJob {
  id: string;
  /** P15b: ausente num Core antigo = v2. */
  kind?: 'v2' | 'story';
  productId: string;
  platform: string | null;
  attempts: number;
  input: JobInput | StoryJobInput;
}

export interface PreviewFile {
  /** produtos/<id>/video/<sha256>-720p.mp4 (720×1280, < 50 MB). */
  path: string;
  sha256: string;
  sizeBytes: number;
}

export interface RenderResult {
  path: string;
  sha256: string;
  sizeBytes: number;
  durationMs: number;
  renderMs: number;
  preview: PreviewFile;
}

/** Resposta do /v1/tts que o worker usa. `words` = tempo por palavra (P10); null num Core antigo. */
export interface TtsResult {
  mediaId: string;
  durationMs: number;
  path: string;
  words?: { text: string; startMs: number; endMs: number }[] | null;
}

export interface CoreClient {
  claim(): Promise<ClaimedJob | null>;
  tts(req: { productId: string; text: string }): Promise<TtsResult>;
  unloadTts(): Promise<void>;
  complete(id: string, r: RenderResult & { audioMediaId: string | null }): Promise<void>;
  fail(id: string, reason: string): Promise<void>;
}

export class CoreError extends Error {
  override readonly name = 'CoreError';
  constructor(
    readonly status: number,
    readonly reason: string,
  ) {
    super(`core ${status} ${reason}`);
  }
}

export function createCoreClient(opts: { baseUrl: string; key: string; fetch?: typeof fetch; timeoutMs?: number }): CoreClient {
  const f = opts.fetch ?? fetch;
  async function call<T>(method: string, path: string, body?: unknown, timeoutMs = opts.timeoutMs ?? 30_000): Promise<{ status: number; data: T }> {
    const res = await f(new URL(path, opts.baseUrl), {
      method,
      headers: { authorization: `Bearer ${opts.key}`, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    let data: unknown = null;
    if (res.status !== 204) data = await res.json().catch(() => null);
    if (!res.ok) {
      const reason = data && typeof data === 'object' && 'reason' in data ? String((data as { reason: unknown }).reason) : 'http_error';
      throw new CoreError(res.status, reason);
    }
    return { status: res.status, data: data as T };
  }
  return {
    async claim() {
      const r = await call<ClaimedJob>('POST', '/v1/render-jobs/claim', {});
      return r.status === 204 ? null : r.data;
    },
    // A síntese (Kokoro) pode levar ~15 s, e ainda esperar a fila do TTS.
    async tts(req) {
      return (await call<TtsResult>('POST', '/v1/tts', req, 180_000)).data;
    },
    async unloadTts() {
      await call('POST', '/v1/tts/unload', {});
    },
    async complete(id, r) {
      await call('POST', `/v1/render-jobs/${id}/complete`, r);
    },
    async fail(id, reason) {
      await call('POST', `/v1/render-jobs/${id}/fail`, { reason });
    },
  };
}
