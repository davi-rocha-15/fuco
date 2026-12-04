// Saída do Core para a vitrine: D1 pela API HTTP da Cloudflare (a vitrine não tem rota de escrita).
// Docs: https://developers.cloudflare.com/api/resources/d1/subresources/database/methods/query/
//   POST /accounts/{account_id}/d1/database/{database_id}/query, corpo {"batch":[{"sql","params"}]},
//   resposta {"success", "errors", "result":[{"success","results","meta"}]}. Token com D1 Edit (escrita).
// Limites (https://developers.cloudflare.com/d1/platform/limits/): 100 KB por instrução, 100 parâmetros por
// instrução, 30 s por chamada. `params` é "array of string" na API: só texto vai como parâmetro; inteiros vão como literais no SQL.

export interface Stmt {
  sql: string;
  params?: string[];
}

export class D1Error extends Error {
  constructor(message: string, readonly status?: number) {
    super(message);
    this.name = 'D1Error';
  }
}

export interface D1Options {
  accountId: string;
  databaseId: string;
  apiToken: string;
  fetch?: typeof fetch;
  timeoutMs?: number;
}

export interface D1Client {
  batch(statements: Stmt[]): Promise<void>;
  /** P29: uma consulta com resultado (cliques da vitrine). */
  query<T = Record<string, unknown>>(statement: Stmt): Promise<T[]>;
}

const BASE = 'https://api.cloudflare.com/client/v4';

/** Mensagens de erro nunca levam o token nem o corpo da requisição: só status e os códigos/mensagens da Cloudflare. */
export function createD1Client(o: D1Options): D1Client {
  const doFetch = o.fetch ?? fetch;
  const url = `${BASE}/accounts/${encodeURIComponent(o.accountId)}/d1/database/${encodeURIComponent(o.databaseId)}/query`;
  const scrub = (s: string) => s.replaceAll(o.apiToken, '***').slice(0, 300);
  async function call(statements: Stmt[]): Promise<{ success?: boolean; results?: unknown[] }[]> {
    let res: Response;
    try {
      res = await doFetch(url, {
        method: 'POST',
        headers: { Authorization: `Bearer ${o.apiToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ batch: statements }),
        signal: AbortSignal.timeout(o.timeoutMs ?? 30_000),
      });
    } catch (err) {
      throw new D1Error(`falha de rede ao chamar o D1: ${scrub(err instanceof Error ? err.message : String(err))}`);
    }
    type Body = { success?: boolean; errors?: { code?: number; message?: string }[]; result?: { success?: boolean; results?: unknown[] }[] };
    let body = null as Body | null;
    try {
      body = (await res.json()) as Body;
    } catch {
      // corpo que não é JSON (ex.: página 502): cai no erro de status abaixo
    }
    if (!res.ok || !body?.success) {
      const detail = (body?.errors ?? []).map((e) => `${e.code ?? '?'}: ${e.message ?? ''}`).join('; ');
      throw new D1Error(`D1 recusou a chamada (HTTP ${res.status})${detail ? `: ${scrub(detail)}` : ''}`, res.status);
    }
    const bad = (body.result ?? []).findIndex((r) => r.success === false);
    if (bad >= 0) throw new D1Error(`D1: a instrução ${bad + 1} de ${statements.length} falhou`, res.status);
    return (body.result ?? []) as { success?: boolean; results?: unknown[] }[];
  }
  return {
    async batch(statements) {
      if (statements.length === 0) return;
      await call(statements);
    },
    async query<T>(statement: Stmt): Promise<T[]> {
      const [r] = await call([statement]);
      return (r?.results ?? []) as T[];
    },
  };
}
