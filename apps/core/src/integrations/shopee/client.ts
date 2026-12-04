import { buildSignedRequest } from './sign.js';

export const SHOPEE_ENDPOINT = 'https://open-api.affiliate.shopee.com.br/graphql';

/**
 * Tipos de erro. Os códigos vêm de docs/integrations/shopee-affiliate.md (P05b): a API responde
 * HTTP 200 com o código em errors[0].extensions.code.
 */
export type ShopeeErrorKind =
  | 'system' // 10000: erro genérico; o rate limit não tem código confirmado, então faz backoff
  | 'query' // 10010: query malformada ou variável nula
  | 'auth' // 10020: assinatura, timestamp ou cabeçalho
  | 'access_denied' // 10031
  | 'no_access' // 10035: AppId sem acesso
  | 'params' // 11001: limite > 50, período > 3 meses...
  | 'unknown' // código não observado na P05b (pode ser rate limit): faz backoff
  | 'http' // status HTTP de erro (nunca visto; 429 e 5xx fazem backoff)
  | 'network' // fetch falhou ou estourou o tempo
  | 'invalid_response'; // corpo que não é JSON ou sem data

const KIND_BY_CODE: Record<number, ShopeeErrorKind> = {
  10000: 'system',
  10010: 'query',
  10020: 'auth',
  10031: 'access_denied',
  10035: 'no_access',
  11001: 'params',
};

const RETRYABLE: ReadonlySet<ShopeeErrorKind> = new Set(['system', 'unknown', 'network', 'invalid_response']);

export class ShopeeApiError extends Error {
  override readonly name = 'ShopeeApiError';
  constructor(
    readonly op: string,
    readonly kind: ShopeeErrorKind,
    readonly code: number | null,
    readonly apiMessage: string,
    readonly attempts: number,
    readonly retryable: boolean,
  ) {
    super(
      `shopee ${op}: ${kind}${code === null ? '' : ` ${code}`} "${apiMessage}" depois de ${attempts} tentativa${attempts === 1 ? '' : 's'}`,
    );
  }
}

/** Eventos para log. Nunca carregam chave, assinatura, cabeçalho nem corpo enviado. */
export type ShopeeLogEvent =
  | { type: 'shopee.call'; op: string; attempt: number; ms: number; ok: boolean }
  | { type: 'shopee.retry'; op: string; attempt: number; kind: ShopeeErrorKind; code: number | null; waitMs: number };

export interface ShopeeClientOptions {
  appId: string;
  secret: string;
  endpoint?: string;
  fetch?: typeof fetch;
  /** Relógio em ms (assinatura e intervalo entre chamadas). */
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  /** Retries depois da 1ª tentativa (padrão 3, do plano). Backoff exponencial: base, 2×base, 4×base. */
  maxRetries?: number;
  baseDelayMs?: number;
  /** Intervalo mínimo entre chamadas (padrão 1 s; a P05b fez 63 chamadas com 1 a 2 s sem recusa). */
  minIntervalMs?: number;
  timeoutMs?: number;
  log?: (e: ShopeeLogEvent) => void;
}

export interface ShopeeClient {
  /** Executa a query. `op` é só um rótulo para log e erro. Variáveis undefined/null não são enviadas. */
  graphql<T = unknown>(op: string, query: string, variables?: Record<string, unknown>): Promise<T>;
}

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Só os valores presentes: variável vazia vira null na Shopee e dá 10010 (P05b). */
export function compactVariables(v: Record<string, unknown> | undefined): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, x] of Object.entries(v ?? {})) if (x !== undefined && x !== null) out[k] = x;
  return out;
}

class Attempt extends Error {
  constructor(
    readonly kind: ShopeeErrorKind,
    readonly code: number | null,
    readonly apiMessage: string,
    readonly retryable: boolean = RETRYABLE.has(kind),
  ) {
    super(apiMessage);
  }
}

export function createShopeeClient(opts: ShopeeClientOptions): ShopeeClient {
  // As chaves ficam só neste fechamento: não viram propriedade de nenhum objeto devolvido.
  const { appId, secret } = opts;
  if (!appId || !secret) throw new Error('shopee: AppId e Secret são obrigatórios');
  const endpoint = opts.endpoint ?? SHOPEE_ENDPOINT;
  const doFetch = opts.fetch ?? fetch;
  const now = opts.now ?? Date.now;
  const sleep = opts.sleep ?? defaultSleep;
  const maxRetries = opts.maxRetries ?? 3;
  const baseDelayMs = opts.baseDelayMs ?? 1000;
  const minIntervalMs = opts.minIntervalMs ?? 1000;
  const timeoutMs = opts.timeoutMs ?? 15_000;
  const log = opts.log ?? (() => {});

  const mask = (text: string, signature: string): string => {
    let out = text;
    for (const s of [secret, appId, signature]) if (s) out = out.split(s).join('***');
    return out
      .replace(/Signature=[^\s,"]*/g, 'Signature=***')
      .replace(/utm_source=an_[^&#\s"]*/g, 'utm_source=an_***')
      .replace(/gads_t_sig=[^&#\s"]*/g, 'gads_t_sig=***')
      .slice(0, 300);
  };

  // Fila: uma chamada por vez, com intervalo mínimo entre elas.
  let chain: Promise<unknown> = Promise.resolve();
  let lastAt = Number.NEGATIVE_INFINITY;
  const throttled = <T>(fn: () => Promise<T>): Promise<T> => {
    const run = chain.then(async () => {
      const wait = lastAt + minIntervalMs - now();
      if (wait > 0) await sleep(wait);
      try {
        return await fn();
      } finally {
        lastAt = now();
      }
    });
    chain = run.catch(() => {});
    return run;
  };

  async function once(query: string, variables: Record<string, unknown>): Promise<unknown> {
    const req = buildSignedRequest({ appId, secret, query, variables, nowMs: now() });
    let res: Response;
    let text: string;
    try {
      res = await doFetch(endpoint, { method: 'POST', headers: req.headers, body: req.body, signal: AbortSignal.timeout(timeoutMs) });
      text = await res.text();
    } catch (err) {
      const msg = err instanceof Error ? `${err.name}: ${err.message}` : 'falha de rede';
      throw new Attempt('network', null, mask(msg, req.signature));
    }
    if (!res.ok) {
      throw new Attempt('http', res.status, `HTTP ${res.status}`, res.status === 429 || res.status >= 500);
    }
    let body: { data?: unknown; errors?: { message?: string; extensions?: { code?: unknown; message?: string } }[] };
    try {
      body = JSON.parse(text);
    } catch {
      throw new Attempt('invalid_response', null, 'corpo não é JSON');
    }
    const e = body?.errors?.[0];
    if (e) {
      const code = Number(e.extensions?.code);
      const c = Number.isFinite(code) ? code : null;
      const kind = (c !== null && KIND_BY_CODE[c]) || 'unknown';
      throw new Attempt(kind, c, mask(String(e.extensions?.message ?? e.message ?? ''), req.signature));
    }
    if (body?.data === undefined || body.data === null) throw new Attempt('invalid_response', null, 'resposta sem data');
    return body.data;
  }

  return {
    async graphql<T>(op: string, query: string, variables?: Record<string, unknown>): Promise<T> {
      const vars = compactVariables(variables);
      for (let attempt = 1; ; attempt++) {
        const t0 = now();
        try {
          const data = await throttled(() => once(query, vars));
          log({ type: 'shopee.call', op, attempt, ms: now() - t0, ok: true });
          return data as T;
        } catch (err) {
          if (!(err instanceof Attempt)) throw err;
          log({ type: 'shopee.call', op, attempt, ms: now() - t0, ok: false });
          const { retryable } = err;
          if (!retryable || attempt > maxRetries) {
            throw new ShopeeApiError(op, err.kind, err.code, err.apiMessage, attempt, retryable);
          }
          const waitMs = baseDelayMs * 2 ** (attempt - 1);
          log({ type: 'shopee.retry', op, attempt, kind: err.kind, code: err.code, waitMs });
          await sleep(waitMs);
        }
      }
    },
  };
}
