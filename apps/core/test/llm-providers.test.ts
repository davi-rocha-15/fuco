import { describe, expect, test } from 'vitest';
import { geminiProvider, groqProvider } from '../src/llm/providers.js';

const json = (body: unknown, init: ResponseInit = {}) => new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' }, ...init });

describe('provedores', () => {
  test('Gemini: endpoint, header da chave e texto da resposta', async () => {
    let seen: { url: string; headers: Record<string, string> } | undefined;
    const p = geminiProvider({
      apiKey: 'K',
      model: 'gemini-3.8-flash',
      fetch: (async (url: string, init: RequestInit) => {
        seen = { url, headers: init.headers as Record<string, string> };
        return json({ candidates: [{ content: { parts: [{ text: ' oi ' }] } }] });
      }) as unknown as typeof fetch,
    });
    expect(await p.call('x')).toEqual({ ok: true, text: 'oi' });
    expect(seen!.url).toBe('https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:generateContent');
    expect(seen!.headers['x-goog-api-key']).toBe('K');
  });

  test('Gemini 503 e erro de rede viram 503', async () => {
    const f503 = (async () => json({}, { status: 503 })) as unknown as typeof fetch;
    expect(await geminiProvider({ apiKey: 'K', model: 'm', fetch: f503 }).call('x')).toEqual({ ok: false, status: 503 });
    const boom = (async () => {
      throw new Error('rede');
    }) as unknown as typeof fetch;
    expect(await geminiProvider({ apiKey: 'K', model: 'm', fetch: boom }).call('x')).toEqual({ ok: false, status: 503 });
  });

  test('Groq: Bearer, texto e retry-after em segundos', async () => {
    let auth = '';
    const ok = groqProvider({
      apiKey: 'G',
      model: 'openai/gpt-oss-120b',
      fetch: (async (_u: string, init: RequestInit) => {
        auth = (init.headers as Record<string, string>).authorization!;
        return json({ choices: [{ message: { content: 'ola' } }] });
      }) as unknown as typeof fetch,
    });
    expect(await ok.call('x')).toEqual({ ok: true, text: 'ola' });
    expect(auth).toBe('Bearer G');
    const limited = groqProvider({
      apiKey: 'G',
      model: 'm',
      fetch: (async () => json({}, { status: 429, headers: { 'retry-after': '7' } })) as unknown as typeof fetch,
    });
    expect(await limited.call('x')).toEqual({ ok: false, status: 429, retryAfterMs: 7000 });
  });
});
