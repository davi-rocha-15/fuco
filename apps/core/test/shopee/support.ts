import { readFileSync } from 'node:fs';

/** Fixture real mascarada da P05b (apps/core/test/fixtures/shopee/). */
export function fixture(name: string): any {
  return JSON.parse(readFileSync(new URL(`../fixtures/shopee/${name}.json`, import.meta.url), 'utf8'));
}

export const ERROS = fixture('erros');

export const TEST_APP_ID = '987654321';
export const TEST_SECRET = 'S3CR3T-de-teste-nao-real-0123456789';

export interface SentRequest {
  url: string;
  body: string;
  json: { query: string; variables?: Record<string, unknown> };
  headers: Record<string, string>;
}

type Reply = { status?: number; body: unknown } | Error | ((req: SentRequest) => { status?: number; body: unknown });

/** fetch falso: responde em ordem e guarda o que foi enviado. */
export function fakeFetch(replies: Reply[]) {
  const sent: SentRequest[] = [];
  const queue = [...replies];
  const fn = async (url: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const body = String(init?.body ?? '');
    const headers = Object.fromEntries(Object.entries((init?.headers ?? {}) as Record<string, string>));
    const req: SentRequest = { url: String(url), body, json: JSON.parse(body), headers };
    sent.push(req);
    const next = queue.shift();
    if (next === undefined) throw new Error(`fakeFetch: sem resposta para a chamada ${sent.length}`);
    if (next instanceof Error) throw next;
    const r = typeof next === 'function' ? next(req) : next;
    const text = typeof r.body === 'string' ? r.body : JSON.stringify(r.body);
    return new Response(text, { status: r.status ?? 200, headers: { 'content-type': 'application/json' } });
  };
  return { fetch: fn as typeof fetch, sent, pending: () => queue.length };
}

/** sleep falso: registra as esperas sem esperar. */
export function fakeSleep() {
  const waits: number[] = [];
  return { sleep: async (ms: number) => void waits.push(ms), waits };
}
