// Cliente do serviço `tts` (infra/tts/server.py), só pela rede interna do Docker (sem porta publicada).
//
// POST /synthesize {engine, voice, text, timeoutMs} → 200 audio/wav. O próprio serviço mata a síntese
// que passa do timeout (e libera a fila); o Core também aborta a chamada no mesmo prazo.

export const ENGINES = ['kokoro', 'piper'] as const;
export type EngineName = (typeof ENGINES)[number];

export interface EngineSpec {
  engine: EngineName;
  voice: string;
}

export type TtsEngineErrorReason =
  | 'timeout' // passou do prazo
  | 'unavailable' // serviço fora do ar / conexão recusada / rede
  | 'http_error' // o serviço respondeu erro (4xx/5xx)
  | 'invalid_wav'; // resposta não é um WAV com áudio

export class TtsEngineError extends Error {
  override readonly name = 'TtsEngineError';
  constructor(
    readonly reason: TtsEngineErrorReason,
    detail?: string,
    readonly status?: number,
  ) {
    super(`tts ${reason}${detail ? `: ${detail}` : ''}`);
  }
}

export interface TtsClient {
  synthesize(req: EngineSpec & { text: string; timeoutMs: number }): Promise<Buffer>;
  /** Solta a engine carregada (o subprocesso sai e a RAM volta). P09: antes do render. */
  unload?(): Promise<{ unloaded: string | null }>;
}

/** Resposta de erro do serviço: só o código fechado, nunca o texto da narração. */
async function errorCode(res: Response): Promise<string> {
  try {
    const j = (await res.json()) as { error?: unknown };
    return typeof j.error === 'string' ? j.error.slice(0, 64) : `HTTP ${res.status}`;
  } catch {
    return `HTTP ${res.status}`;
  }
}

const MAX_WAV_BYTES = 50 * 1024 * 1024;

export function createTtsHttpClient(opts: { baseUrl: string; fetch?: typeof fetch }): TtsClient {
  const fetchFn = opts.fetch ?? fetch;
  const url = new URL('/synthesize', opts.baseUrl).href;
  return {
    async synthesize({ engine, voice, text, timeoutMs }) {
      const signal = AbortSignal.timeout(timeoutMs);
      try {
        const res = await fetchFn(url, {
          method: 'POST',
          headers: { 'content-type': 'application/json', accept: 'audio/wav' },
          body: JSON.stringify({ engine, voice, text, timeoutMs }),
          signal,
        });
        if (!res.ok) {
          const code = await errorCode(res);
          // 504 = o serviço matou a síntese no prazo.
          throw new TtsEngineError(res.status === 504 ? 'timeout' : 'http_error', code, res.status);
        }
        const len = Number(res.headers.get('content-length'));
        if (Number.isFinite(len) && len > MAX_WAV_BYTES) {
          await res.body?.cancel();
          throw new TtsEngineError('invalid_wav', `${len} bytes`);
        }
        const buf = Buffer.from(await res.arrayBuffer());
        if (buf.length > MAX_WAV_BYTES) throw new TtsEngineError('invalid_wav', `${buf.length} bytes`);
        return buf;
      } catch (err) {
        if (err instanceof TtsEngineError) throw err;
        if (signal.aborted) throw new TtsEngineError('timeout', `${timeoutMs} ms`);
        throw new TtsEngineError('unavailable', err instanceof Error ? err.name : undefined);
      }
    },
    async unload() {
      const res = await fetchFn(new URL('/unload', opts.baseUrl).href, { method: 'POST', signal: AbortSignal.timeout(15_000) });
      if (!res.ok) throw new TtsEngineError('http_error', await errorCode(res), res.status);
      const j = (await res.json()) as { unloaded?: unknown };
      return { unloaded: typeof j.unloaded === 'string' ? j.unloaded : null };
    },
  };
}
