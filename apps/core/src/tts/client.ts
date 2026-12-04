// Cliente do serviço `tts` (infra/tts/server.py), só pela rede interna do Docker (sem porta publicada).
//
// POST /synthesize {engine, voice, text, timeoutMs, speed, timings: true} → 200 JSON {wav (base64), words,
// timing} (P10; um serviço antigo devolve audio/wav puro e fica sem tempos). O próprio serviço mata a
// síntese que passa do timeout (e libera a fila); o Core também aborta a chamada no mesmo prazo.
import { z } from 'zod';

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

/** Uma palavra falada e quando ela soa no áudio (ms desde o começo do WAV). */
export interface WordTiming {
  text: string;
  startMs: number;
  endMs: number;
}
/** `tts` = tempos do próprio modelo (Kokoro, pred_dur); `estimated` = proporcional ao tamanho (Piper). */
export type TimingSource = 'tts' | 'estimated';

export interface SynthOutput {
  wav: Buffer;
  /** null = o serviço não mandou tempos. */
  words: WordTiming[] | null;
  timing: TimingSource | null;
}

export interface SynthRequest extends EngineSpec {
  text: string;
  timeoutMs: number;
  /** Ritmo: 1 = padrão da engine (Kokoro `speed`; Piper `length_scale` = 1/speed). */
  speed?: number;
}

export interface TtsClient {
  synthesize(req: SynthRequest): Promise<SynthOutput>;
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

const timedResponse = z.object({
  wav: z.base64().max(Math.ceil((MAX_WAV_BYTES * 4) / 3) + 4),
  words: z
    .array(z.object({ text: z.string().min(1).max(64), startMs: z.number().int().min(0), endMs: z.number().int().min(0) }).refine((w) => w.endMs >= w.startMs))
    .max(5000),
  timing: z.enum(['tts', 'estimated']),
});

export function createTtsHttpClient(opts: { baseUrl: string; fetch?: typeof fetch }): TtsClient {
  const fetchFn = opts.fetch ?? fetch;
  const url = new URL('/synthesize', opts.baseUrl).href;
  return {
    async synthesize({ engine, voice, text, timeoutMs, speed = 1 }) {
      const signal = AbortSignal.timeout(timeoutMs);
      try {
        const res = await fetchFn(url, {
          method: 'POST',
          headers: { 'content-type': 'application/json', accept: 'application/json, audio/wav' },
          body: JSON.stringify({ engine, voice, text, timeoutMs, speed, timings: true }),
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
        if ((res.headers.get('content-type') ?? '').startsWith('application/json')) {
          const parsed = timedResponse.safeParse(await res.json().catch(() => null));
          if (!parsed.success) throw new TtsEngineError('invalid_wav', 'resposta JSON inválida');
          const wav = Buffer.from(parsed.data.wav, 'base64');
          if (wav.length > MAX_WAV_BYTES) throw new TtsEngineError('invalid_wav', `${wav.length} bytes`);
          return { wav, words: parsed.data.words, timing: parsed.data.timing };
        }
        const buf = Buffer.from(await res.arrayBuffer());
        if (buf.length > MAX_WAV_BYTES) throw new TtsEngineError('invalid_wav', `${buf.length} bytes`);
        return { wav: buf, words: null, timing: null };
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
