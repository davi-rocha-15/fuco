import { createHash } from 'node:crypto';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { media } from '../src/db/schema.js';
import { createTtsHttpClient, TtsEngineError } from '../src/tts/client.js';
import { createTts, parseEngineSpec, TtsError, type Tts, type TtsLogEvent } from '../src/tts/index.js';
import { loadPronuncia } from '../src/tts/normalize.js';
import { loadRoteiroRules } from '../src/tts/roteiro.js';
import { parseWav } from '../src/tts/wav.js';
import { newProduct, setupTestApp, type TestCtx } from './support/app.js';

/** WAV PCM 16 bits mono com `ms` milissegundos de "som" (o valor dos bytes muda com `seed`). */
export function makeWav(ms: number, sampleRate = 24000, seed = 1): Buffer {
  const samples = Math.round((sampleRate * ms) / 1000);
  const data = Buffer.alloc(samples * 2);
  for (let i = 0; i < samples; i++) data.writeInt16LE(((i * 37 + seed * 101) % 2000) - 1000, i * 2);
  const h = Buffer.alloc(44);
  h.write('RIFF', 0);
  h.writeUInt32LE(36 + data.length, 4);
  h.write('WAVE', 8);
  h.write('fmt ', 12);
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20); // PCM
  h.writeUInt16LE(1, 22); // mono
  h.writeUInt32LE(sampleRate, 24);
  h.writeUInt32LE(sampleRate * 2, 28);
  h.writeUInt16LE(2, 32);
  h.writeUInt16LE(16, 34);
  h.write('data', 36);
  h.writeUInt32LE(data.length, 40);
  return Buffer.concat([h, data]);
}

type Timed = { wav: Buffer; words: { text: string; startMs: number; endMs: number }[]; timing: 'tts' | 'estimated' };
type Behaviour = { wav: Buffer } | Timed | { status: number; body?: unknown } | 'down' | 'hang' | { garbage: true } | { badJson: true };
interface Call {
  engine: string;
  voice: string;
  text: string;
  timeoutMs: number;
  speed?: number;
  timings?: boolean;
}

/** Servidor TTS falso: responde por engine; conta chamadas e quantas estavam ao mesmo tempo. */
function fakeTtsServer(by: Record<string, Behaviour | (() => Behaviour)>, delayMs = 0) {
  const calls: Call[] = [];
  let inFlight = 0;
  let maxInFlight = 0;
  const fn = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = String(input);
    if (!url.endsWith('/synthesize')) throw new Error(`URL inesperada ${url}`);
    const body = JSON.parse(String(init?.body)) as Call;
    calls.push(body);
    inFlight++;
    maxInFlight = Math.max(maxInFlight, inFlight);
    try {
      if (delayMs) await new Promise((r) => setTimeout(r, delayMs));
      const raw = by[body.engine];
      const b = typeof raw === 'function' ? raw() : raw;
      if (!b) return Response.json({ error: 'unknown_engine' }, { status: 400 });
      if (b === 'down') throw new TypeError('fetch failed', { cause: Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' }) });
      if (b === 'hang') {
        return await new Promise<Response>((_, rej) => init?.signal?.addEventListener('abort', () => rej(init.signal!.reason)));
      }
      if ('garbage' in b) return new Response(new Uint8Array(Buffer.from('isso não é wav')), { headers: { 'content-type': 'audio/wav' } });
      if ('status' in b) return Response.json(b.body ?? { error: 'synthesis_failed' }, { status: b.status });
      if ('badJson' in b) return Response.json({ wav: 'não é base64', words: [], timing: 'tts' });
      if ('words' in b) {
        const t = b as Timed;
        return Response.json({ wav: t.wav.toString('base64'), words: t.words, timing: t.timing });
      }
      return new Response(new Uint8Array(b.wav), { headers: { 'content-type': 'audio/wav' } });
    } finally {
      inFlight--;
    }
  };
  return {
    fetch: fn as typeof fetch,
    calls,
    get maxInFlight() {
      return maxInFlight;
    },
  };
}

const PRON = loadPronuncia();
const PRIMARY = { engine: 'kokoro', voice: 'pf_dora' } as const;
const FALLBACK = { engine: 'piper', voice: 'pt_BR-cadu-medium' } as const;

describe('parseWav', () => {
  test('duração pelo cabeçalho', () => {
    expect(parseWav(makeWav(1500))).toMatchObject({ sampleRate: 24000, channels: 1, durationMs: 1500 });
    expect(parseWav(makeWav(2000, 22050)).durationMs).toBe(2000);
  });
  test.each([
    ['vazio', Buffer.alloc(0)],
    ['não é RIFF', Buffer.from('ID3 mp3 de mentira, longo o bastante para ter 44 bytes...')],
    ['sem dados', makeWav(0)],
    ['cortado', makeWav(1000).subarray(0, 30)],
  ])('recusa %s', (_n, b) => expect(() => parseWav(b)).toThrow());
});

describe('parseEngineSpec', () => {
  test('engine:voz', () => {
    expect(parseEngineSpec('kokoro:pf_dora')).toEqual({ engine: 'kokoro', voice: 'pf_dora' });
    expect(parseEngineSpec(' piper:pt_BR-cadu-medium ')).toEqual({ engine: 'piper', voice: 'pt_BR-cadu-medium' });
  });
  test.each(['', 'kokoro', 'kokoro:', ':pf_dora', 'espeak:pt', 'kokoro:../x', 'kokoro:pf dora'])('recusa %j', (s) =>
    expect(() => parseEngineSpec(s)).toThrow(),
  );
});

describe('cliente HTTP', () => {
  test('erros viram motivos fechados', async () => {
    const srv = fakeTtsServer({ kokoro: 'down', piper: { status: 500 } });
    const c = createTtsHttpClient({ baseUrl: 'http://tts:8000', fetch: srv.fetch });
    const reason = (p: Promise<unknown>) => p.then(() => 'ok', (e: TtsEngineError) => e.reason);
    expect(await reason(c.synthesize({ ...PRIMARY, text: 'oi', timeoutMs: 100 }))).toBe('unavailable');
    expect(await reason(c.synthesize({ ...FALLBACK, text: 'oi', timeoutMs: 100 }))).toBe('http_error');
  });
});

describe('synthesize', () => {
  let ctx: TestCtx;
  let root: string;
  let logs: TtsLogEvent[];

  beforeAll(async () => {
    ctx = await setupTestApp();
  });
  afterAll(async () => {
    await ctx.close();
  });
  beforeEach(async () => {
    await ctx.reset();
    root = await mkdtemp(join(tmpdir(), 'fuco-tts-'));
    logs = [];
    return () => rm(root, { recursive: true, force: true });
  });

  const make = (srv: ReturnType<typeof fakeTtsServer>, over: Partial<Parameters<typeof createTts>[0]> = {}): Tts =>
    createTts({
      db: ctx.db,
      root,
      client: createTtsHttpClient({ baseUrl: 'http://tts:8000', fetch: srv.fetch }),
      primary: PRIMARY,
      fallback: FALLBACK,
      timeoutMs: 60_000,
      pronuncia: PRON,
      log: (e) => logs.push(e),
      ...over,
    });

  async function code(p: Promise<unknown>): Promise<string> {
    try {
      await p;
    } catch (e) {
      if (e instanceof TtsError) return e.reason;
      throw e;
    }
    return 'ok';
  }

  test('texto → WAV no MEDIA_ROOT, duração > 0 e linha em media (origem tts, engine e voz)', async () => {
    const wav = makeWav(2300);
    const srv = fakeTtsServer({ kokoro: { wav } });
    const productId = await newProduct(ctx);
    const r = await make(srv).synthesize({ productId, text: 'Achadinho do dia!' });

    const sha = createHash('sha256').update(wav).digest('hex');
    expect(r).toMatchObject({ durationMs: 2300, engine: 'kokoro', voice: 'pf_dora', fallbackUsed: false, sha256: sha });
    expect(r.path).toBe(`produtos/${productId}/audio/${sha}.wav`);
    expect(await readFile(join(root, r.path))).toEqual(wav);
    const [row] = await ctx.db.select().from(media).where(eq(media.id, r.mediaId));
    expect(row).toMatchObject({
      productId,
      kind: 'audio',
      origin: 'tts',
      ttsEngine: 'kokoro',
      ttsVoice: 'pf_dora',
      durationMs: 2300,
      mimeType: 'audio/wav',
      sizeBytes: wav.length,
      sha256: sha,
      path: r.path,
    });
    // Sem temporários sobrando.
    expect(await readdir(join(root, 'produtos', productId, 'audio'))).toEqual([`${sha}.wav`]);
  });

  test('com regras do roteiro falado: unidade por extenso e preço no fim antes da normalização', async () => {
    const srv = fakeTtsServer({ kokoro: { wav: makeWav(500) } });
    const productId = await newProduct(ctx);
    const r = await make(srv, { roteiro: loadRoteiroRules() }).synthesize({ productId, text: 'Vidro de 100ml. Tá por R$ 10,99 na Shopee.' });
    expect(srv.calls[0]!.text).toBe('Vidro de cem mililitros. Na Shopee, tá por dez reais e noventa e nove centavos.');
    expect(r.scriptWarnings).toEqual([]);
  });

  test('tempo por palavra e ritmo ficam gravados em media (P10)', async () => {
    const words = [
      { text: 'Achadinho', startMs: 100, endMs: 600 },
      { text: 'do', startMs: 625, endMs: 700 },
      { text: 'dia!', startMs: 725, endMs: 1100 },
    ];
    const srv = fakeTtsServer({ kokoro: { wav: makeWav(1200), words, timing: 'tts' } });
    const productId = await newProduct(ctx);
    const r = await make(srv, { speed: 1.1 }).synthesize({ productId, text: 'Achadinho do dia!' });
    expect(srv.calls[0]).toMatchObject({ speed: 1.1, timings: true });
    expect(r).toMatchObject({ words, wordTiming: 'tts', speed: 1.1, durationMs: 1200 });
    const [row] = await ctx.db.select().from(media).where(eq(media.id, r.mediaId));
    expect(row).toMatchObject({ ttsEngine: 'kokoro', ttsVoice: 'pf_dora', ttsParams: { speed: 1.1 }, wordTimings: { source: 'tts', words, spoken: words } });
  });

  test('legenda com o texto escrito: "R$ 10,99" com o tempo das palavras faladas (P10b)', async () => {
    const falado = 'Na Shopee, tá por dez reais e noventa e nove centavos.'.split(' ');
    const words = falado.map((text, i) => ({ text, startMs: i * 100, endMs: i * 100 + 80 }));
    const srv = fakeTtsServer({ kokoro: { wav: makeWav(1200), words, timing: 'tts' } });
    const productId = await newProduct(ctx);
    const r = await make(srv, { roteiro: loadRoteiroRules() }).synthesize({ productId, text: 'Tá por R$ 10,99 na Shopee.' });
    expect(srv.calls[0]!.text).toBe(falado.join(' '));
    expect(r.words!.map((w) => w.text)).toEqual(['Na', 'Shopee,', 'tá', 'por', 'R$ 10,99.']);
    expect(r.words!.at(-1)).toEqual({ text: 'R$ 10,99.', startMs: 400, endMs: 1080 });
    const [row] = await ctx.db.select().from(media).where(eq(media.id, r.mediaId));
    expect(row!.wordTimings).toEqual({ source: 'tts', words: r.words, spoken: words });
  });

  test('serviço antigo (só WAV): sem tempos, media com word_timings null', async () => {
    const srv = fakeTtsServer({ kokoro: { wav: makeWav(800) } });
    const productId = await newProduct(ctx);
    const r = await make(srv).synthesize({ productId, text: 'Oi.' });
    expect(r).toMatchObject({ words: null, wordTiming: null, speed: 1 });
    const [row] = await ctx.db.select().from(media).where(eq(media.id, r.mediaId));
    expect(row).toMatchObject({ ttsParams: { speed: 1 }, wordTimings: null });
  });

  test('JSON inválido do serviço conta como falha da engine (vai para a reserva)', async () => {
    const srv = fakeTtsServer({ kokoro: { badJson: true }, piper: { wav: makeWav(900), words: [{ text: 'Oi.', startMs: 0, endMs: 900 }], timing: 'estimated' } });
    const productId = await newProduct(ctx);
    const r = await make(srv).synthesize({ productId, text: 'Oi.' });
    expect(r).toMatchObject({ engine: 'piper', fallbackUsed: true, wordTiming: 'estimated' });
    expect(logs).toContainEqual(expect.objectContaining({ type: 'tts.fallback', reason: 'invalid_wav' }));
  });

  test('ritmo fora da faixa é recusado na criação', () => {
    const srv = fakeTtsServer({});
    expect(() => make(srv, { speed: 2 })).toThrow(RangeError);
  });

  test('o servidor recebe o texto já normalizado, a voz e o timeout', async () => {
    const srv = fakeTtsServer({ kokoro: { wav: makeWav(500) } });
    const productId = await newProduct(ctx);
    const r = await make(srv).synthesize({ productId, text: 'De R$ 129,90 por R$ 79,90 no ML #publi' });
    expect(srv.calls).toEqual([
      {
        engine: 'kokoro',
        voice: 'pf_dora',
        text: 'De cento e vinte e nove reais e noventa centavos por setenta e nove reais e noventa centavos no Mercado Livre publi',
        timeoutMs: 60_000,
        speed: 1,
        timings: true,
      },
    ]);
    expect(r.spokenText).toBe(srv.calls[0]!.text);
  });

  test('opts.voice troca a voz da principal', async () => {
    const srv = fakeTtsServer({ kokoro: { wav: makeWav(500) } });
    const r = await make(srv).synthesize({ productId: await newProduct(ctx), text: 'oi', voice: 'pm_alex' });
    expect(srv.calls[0]).toMatchObject({ engine: 'kokoro', voice: 'pm_alex' });
    expect(r.voice).toBe('pm_alex');
  });

  test('principal e reserva vêm da config: trocadas, a reserva vira o Kokoro', async () => {
    const srv = fakeTtsServer({ piper: 'down', kokoro: { wav: makeWav(700) } });
    const r = await make(srv, { primary: FALLBACK, fallback: PRIMARY }).synthesize({ productId: await newProduct(ctx), text: 'oi' });
    expect(srv.calls.map((c) => c.engine)).toEqual(['piper', 'kokoro']);
    expect(r).toMatchObject({ engine: 'kokoro', fallbackUsed: true });
  });

  test.each([
    ['fora do ar', 'down' as Behaviour, 'unavailable'],
    ['HTTP 500', { status: 500 } as Behaviour, 'http_error'],
    ['WAV inválido', { garbage: true } as Behaviour, 'invalid_wav'],
  ])('principal %s → usa a reserva e loga tts.fallback', async (_n, primary, reason) => {
    const srv = fakeTtsServer({ kokoro: primary, piper: { wav: makeWav(1200, 22050) } });
    const productId = await newProduct(ctx);
    const r = await make(srv).synthesize({ productId, text: 'oi' });
    expect(r).toMatchObject({ engine: 'piper', voice: 'pt_BR-cadu-medium', fallbackUsed: true, durationMs: 1200 });
    expect(logs).toContainEqual(
      expect.objectContaining({ type: 'tts.fallback', from: 'kokoro:pf_dora', to: 'piper:pt_BR-cadu-medium', reason, productId }),
    );
    const [row] = await ctx.db.select().from(media).where(eq(media.id, r.mediaId));
    expect(row).toMatchObject({ ttsEngine: 'piper', ttsVoice: 'pt_BR-cadu-medium' });
  });

  test('principal passa do timeout → reserva', async () => {
    const srv = fakeTtsServer({ kokoro: 'hang', piper: { wav: makeWav(800) } });
    const t0 = Date.now();
    const r = await make(srv, { timeoutMs: 80 }).synthesize({ productId: await newProduct(ctx), text: 'oi' });
    expect(Date.now() - t0).toBeLessThan(2000);
    expect(r.engine).toBe('piper');
    expect(logs).toContainEqual(expect.objectContaining({ type: 'tts.fallback', reason: 'timeout' }));
  });

  test('as duas falham → tts_failed, sem arquivo nem linha', async () => {
    const srv = fakeTtsServer({ kokoro: 'down', piper: { status: 503 } });
    const productId = await newProduct(ctx);
    expect(await code(make(srv).synthesize({ productId, text: 'oi' }))).toBe('tts_failed');
    expect(await ctx.db.select().from(media).where(eq(media.productId, productId))).toEqual([]);
    expect(await readdir(root)).toEqual([]);
    expect(logs).toContainEqual(expect.objectContaining({ type: 'tts.failed', productId }));
  });

  test('sem reserva configurada: falha da principal → tts_failed', async () => {
    const srv = fakeTtsServer({ kokoro: 'down' });
    expect(await code(make(srv, { fallback: null }).synthesize({ productId: await newProduct(ctx), text: 'oi' }))).toBe('tts_failed');
    expect(srv.calls).toHaveLength(1);
  });

  test.each(['', '   ', ' 🔥 👇 '])('texto vazio %j → empty_text, sem chamar o TTS', async (text) => {
    const srv = fakeTtsServer({ kokoro: { wav: makeWav(500) } });
    expect(await code(make(srv).synthesize({ productId: await newProduct(ctx), text }))).toBe('empty_text');
    expect(srv.calls).toHaveLength(0);
  });

  test('texto longo demais → text_too_long', async () => {
    const srv = fakeTtsServer({ kokoro: { wav: makeWav(500) } });
    expect(await code(make(srv).synthesize({ productId: await newProduct(ctx), text: 'a'.repeat(5001) }))).toBe('text_too_long');
    expect(srv.calls).toHaveLength(0);
  });

  test('produto inexistente → product_not_found, sem chamar o TTS', async () => {
    const srv = fakeTtsServer({ kokoro: { wav: makeWav(500) } });
    expect(await code(make(srv).synthesize({ productId: '00000000-0000-4000-8000-000000000000', text: 'oi' }))).toBe('product_not_found');
    expect(await code(make(srv).synthesize({ productId: '../../etc', text: 'oi' }))).toBe('product_not_found');
    expect(srv.calls).toHaveLength(0);
  });

  test('uma síntese por vez: chamadas simultâneas entram na fila', async () => {
    let seed = 0;
    const srv = fakeTtsServer({ kokoro: () => ({ wav: makeWav(300, 24000, ++seed) }) }, 30);
    const tts = make(srv);
    const productId = await newProduct(ctx);
    const rs = await Promise.all([1, 2, 3, 4].map((i) => tts.synthesize({ productId, text: `frase ${i}` })));
    expect(srv.maxInFlight).toBe(1);
    expect(new Set(rs.map((r) => r.mediaId)).size).toBe(4);
  });

  test('a fila anda mesmo depois de uma falha', async () => {
    let n = 0;
    const srv = fakeTtsServer({ kokoro: () => (++n === 1 ? { status: 400 } : { wav: makeWav(300) }) });
    const tts = make(srv, { fallback: null });
    const productId = await newProduct(ctx);
    // As duas consultam o banco antes de entrar na fila: com a máquina carregada a ordem pode inverter.
    // O que importa: a que pegou a falha não trava a outra.
    const r = await Promise.allSettled([tts.synthesize({ productId, text: 'um' }), tts.synthesize({ productId, text: 'dois' })]);
    expect(r.map((x) => x.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(srv.calls).toHaveLength(2);
  });

  test('o mesmo áudio de novo não duplica arquivo nem linha', async () => {
    const wav = makeWav(900);
    const srv = fakeTtsServer({ kokoro: { wav } });
    const tts = make(srv);
    const productId = await newProduct(ctx);
    const a = await tts.synthesize({ productId, text: 'oi' });
    const b = await tts.synthesize({ productId, text: 'oi' });
    expect(b.mediaId).toBe(a.mediaId);
    expect(await ctx.db.select().from(media).where(eq(media.productId, productId))).toHaveLength(1);
  });
});

describe('POST /v1/tts', () => {
  let ctx: TestCtx;
  let root: string;
  let srv: ReturnType<typeof fakeTtsServer>;

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), 'fuco-tts-route-'));
    srv = fakeTtsServer({ kokoro: { wav: makeWav(1000) } });
    let tts: Tts | undefined;
    ctx = await setupTestApp({ tts: () => tts });
    tts = createTts({
      db: ctx.db,
      root,
      client: createTtsHttpClient({ baseUrl: 'http://tts:8000', fetch: srv.fetch }),
      primary: PRIMARY,
      fallback: FALLBACK,
      timeoutMs: 60_000,
      pronuncia: PRON,
    });
  });
  afterAll(async () => {
    await ctx.close();
    await rm(root, { recursive: true, force: true });
  });
  beforeEach(() => ctx.reset());

  test('201 com mediaId e duração', async () => {
    const productId = await newProduct(ctx);
    const r = await ctx.post('/v1/tts', { productId, text: 'Fuçô? Link na bio.' }, ctx.KEY.shopee);
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ durationMs: 1000, engine: 'kokoro', voice: 'pf_dora', fallbackUsed: false });
    expect(r.body.mediaId).toMatch(/^[0-9a-f-]{36}$/);
  });

  test('sem chave → 401; texto vazio → 422; produto inexistente → 404', async () => {
    const productId = await newProduct(ctx);
    expect((await ctx.post('/v1/tts', { productId, text: 'oi' }, null)).status).toBe(401);
    expect((await ctx.post('/v1/tts', { productId, text: ' ' })).body).toEqual({ reason: 'empty_text' });
    const nf = await ctx.post('/v1/tts', { productId: '00000000-0000-4000-8000-000000000000', text: 'oi' });
    expect(nf.status).toBe(404);
    expect((await ctx.post('/v1/tts', { text: 'oi' })).status).toBe(400);
  });
});

test('sem TTS configurado → 503 tts_not_configured', async () => {
  const ctx = await setupTestApp();
  try {
    await ctx.reset();
    const productId = await newProduct(ctx);
    const r = await ctx.post('/v1/tts', { productId, text: 'oi' });
    expect(r).toEqual({ status: 503, body: { reason: 'tts_not_configured' } });
  } finally {
    await ctx.close();
  }
});

test('TtsEngineError é exportado', () => expect(new TtsEngineError('timeout', 'x').reason).toBe('timeout'));
