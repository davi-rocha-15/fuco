// Cliente mínimo da Bot API (P11): retry limitado, sem vazar o token, upload multipart do vídeo.
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { createTelegramClient, TelegramError } from '../src/approval/telegram.js';

const TOKEN = '123456:SEGREDO-de-teste';
const ok = (result: unknown) => new Response(JSON.stringify({ ok: true, result }), { status: 200 });
const fail = (code: number, description: string, parameters?: object) =>
  new Response(JSON.stringify({ ok: false, error_code: code, description, parameters }), { status: code });

function make(responses: Array<Response | Error>) {
  const calls: { url: string; body: unknown }[] = [];
  const sleeps: number[] = [];
  const fetchFn = (async (url: string, init?: RequestInit) => {
    calls.push({ url, body: init?.body });
    const r = responses.shift();
    if (!r) throw new Error('sem resposta de teste');
    if (r instanceof Error) throw r;
    return r;
  }) as unknown as typeof fetch;
  const client = createTelegramClient({ token: TOKEN, fetch: fetchFn, sleep: async (ms) => void sleeps.push(ms), maxAttempts: 3 });
  return { client, calls, sleeps };
}

describe('cliente do Telegram', () => {
  test('chama o método certo com JSON e devolve result', async () => {
    const { client, calls } = make([ok({ message_id: 7 })]);
    const r = await client.sendMessage(42, 'oi', { inline_keyboard: [[{ text: 'A', callback_data: 'x' }]] });
    expect(r.message_id).toBe(7);
    expect(calls[0]!.url).toBe(`https://api.telegram.org/bot${TOKEN}/sendMessage`);
    expect(JSON.parse(calls[0]!.body as string)).toMatchObject({ chat_id: 42, text: 'oi' });
  });

  test('queda de rede e 5xx: tenta de novo, no máximo maxAttempts', async () => {
    const { client, calls, sleeps } = make([new TypeError('fetch failed'), fail(502, 'Bad Gateway'), ok({ message_id: 1 })]);
    await expect(client.sendMessage(1, 'x')).resolves.toMatchObject({ message_id: 1 });
    expect(calls).toHaveLength(3);
    expect(sleeps).toHaveLength(2);

    const b = make([new TypeError('fetch failed'), new TypeError('fetch failed'), new TypeError('fetch failed'), ok({})]);
    await expect(b.client.sendMessage(1, 'x')).rejects.toMatchObject({ kind: 'network' });
    expect(b.calls).toHaveLength(3);
  });

  test('429 espera retry_after; 4xx comum não repete', async () => {
    const a = make([fail(429, 'Too Many Requests', { retry_after: 3 }), ok({ message_id: 1 })]);
    await a.client.sendMessage(1, 'x');
    expect(a.sleeps[0]).toBeGreaterThanOrEqual(3000);

    const b = make([fail(400, 'Bad Request: chat not found'), ok({})]);
    await expect(b.client.sendMessage(1, 'x')).rejects.toMatchObject({ kind: 'api', code: 400 });
    expect(b.calls).toHaveLength(1);
  });

  test('o token nunca aparece no erro', async () => {
    const { client } = make([new TypeError(`fetch failed https://api.telegram.org/bot${TOKEN}/sendMessage`), new TypeError(`x ${TOKEN}`), new TypeError(`y ${TOKEN}`)]);
    const err = (await client.sendMessage(1, 'x').catch((e) => e)) as TelegramError;
    expect(err).toBeInstanceOf(TelegramError);
    expect(JSON.stringify({ m: err.message, s: err.stack })).not.toContain('SEGREDO');
  });

  test('sendVideo manda o arquivo em multipart', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'tg-'));
    const f = join(dir, 'v.mp4');
    writeFileSync(f, Buffer.from('conteudo'));
    const { client, calls } = make([ok({ message_id: 9 })]);
    await client.sendVideo(5, f, { caption: 'prévia' });
    expect(calls[0]!.url).toMatch(/\/sendVideo$/);
    const fd = calls[0]!.body as FormData;
    expect(fd.get('chat_id')).toBe('5');
    expect(fd.get('caption')).toBe('prévia');
    expect(fd.get('supports_streaming')).toBe('true');
    expect((fd.get('video') as File).size).toBe(8);
  });

  test('getUpdates usa long polling com timeout e offset', async () => {
    const { client, calls } = make([ok([])]);
    await client.getUpdates({ offset: 11, timeoutSec: 30 });
    expect(JSON.parse(calls[0]!.body as string)).toMatchObject({ offset: 11, timeout: 30, allowed_updates: ['callback_query', 'message'] });
  });
});
