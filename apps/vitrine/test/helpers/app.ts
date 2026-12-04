import { handle } from '../../src/worker.ts';
import { makeDb } from './d1.ts';
import { NOW } from './seed.ts';

export const ORIGIN = 'https://vitrine.test';
export function makeApp(vars: Record<string, string> = {}) {
  const db = makeDb();
  const env = { ...vars, DB: db, ASSETS: { fetch: async () => new Response('asset', { status: 200 }) } } as unknown as Parameters<typeof handle>[1];
  const get = async (path: string, init?: RequestInit) => {
    const res = await handle(new Request(`${ORIGIN}${path}`, init), env, NOW);
    return { res, text: await res.text(), status: res.status };
  };
  return { db, env, get };
}

/** Todas as URLs absolutas/protocolo-relativas que o HTML referencia. */
export function externalRefs(html: string): { tag: string; attr: string; url: string; rel: string }[] {
  const out: { tag: string; attr: string; url: string; rel: string }[] = [];
  for (const m of html.matchAll(/<(\w+)\b([^>]*)>/g)) {
    const attrs = m[2]!;
    const rel = /\brel="([^"]*)"/.exec(attrs)?.[1] ?? '';
    for (const a of attrs.matchAll(/\b(href|src|action|srcset|poster|data)="([^"]*)"/g)) {
      const url = a[2]!;
      if (/^(https?:)?\/\//i.test(url) && !url.startsWith(ORIGIN)) out.push({ tag: m[1]!, attr: a[1]!, url, rel });
    }
  }
  return out;
}
