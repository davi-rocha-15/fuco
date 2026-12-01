import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import type { ClaimedJob, CoreClient } from '../src/core-client.js';
import { PreviewError } from '../src/preview.js';
import { createWorker, JobFailure } from '../src/queue.js';
import type { Renderer } from '../src/render.js';

const PID = '11111111-1111-4111-8111-111111111111';
const SHA = 'a'.repeat(64);
const PV = { path: `produtos/${PID}/video/${'9'.repeat(64)}-720p.mp4`, sha256: '9'.repeat(64), sizeBytes: 5 };

function job(id: string): ClaimedJob {
  return {
    id,
    productId: PID,
    platform: null,
    attempts: 1,
    input: {
      title: 'Produto',
      hook: 'ACHADINHO DO DIA',
      benefits: [],
      priceCents: 7990,
      originalPriceCents: null,
      checkedAt: '2026-11-26T17:02:00.000Z',
      vitrineNumber: 3,
      script: 'Fucei e achei. Fuçô? Link na bio.',
      imagePath: `produtos/${PID}/img/${SHA}.jpg`,
    },
  };
}

async function mediaRoot() {
  const root = await mkdtemp(join(tmpdir(), 'fuco-rw-'));
  await mkdir(join(root, 'produtos', PID, 'img'), { recursive: true });
  await mkdir(join(root, 'produtos', PID, 'audio'), { recursive: true });
  await writeFile(join(root, 'produtos', PID, 'img', `${SHA}.jpg`), Buffer.from([0xff, 0xd8, 0xff, 0xe0]));
  await writeFile(join(root, 'produtos', PID, 'audio', `${'b'.repeat(64)}.wav`), Buffer.from('RIFF'));
  return root;
}

const WORDS = [
  { text: 'Fucei', startMs: 0, endMs: 400 },
  { text: 'achei.', startMs: 450, endMs: 900 },
];

function fakeCore(jobs: ClaimedJob[], log: string[]): CoreClient {
  return {
    async claim() {
      const j = jobs.shift() ?? null;
      log.push(j ? `claim ${j.id}` : 'claim -');
      return j;
    },
    async tts({ productId }) {
      log.push('tts');
      return { mediaId: 'm-audio', durationMs: 5000, path: `produtos/${productId}/audio/${'b'.repeat(64)}.wav`, words: WORDS };
    },
    async unloadTts() {
      log.push('unload');
    },
    async complete(id, r) {
      log.push(`complete ${id} ${r.path}`);
    },
    async fail(id, reason) {
      log.push(`fail ${id} ${reason}`);
    },
  };
}

describe('fila do render-worker', () => {
  test('nunca roda 2 jobs ao mesmo tempo, mesmo com vários ticks em paralelo', async () => {
    const root = await mediaRoot();
    const log: string[] = [];
    let running = 0;
    let maxRunning = 0;
    const renderer: Renderer = {
      renderStory: async () => { throw new Error('não usado'); },
      async render({ productId }) {
        running++;
        maxRunning = Math.max(maxRunning, running);
        await new Promise((r) => setTimeout(r, 20));
        running--;
        return { path: `produtos/${productId}/video/${'c'.repeat(64)}.mp4`, sha256: 'c'.repeat(64), sizeBytes: 10, durationMs: 6500, renderMs: 20, preview: PV };
      },
    };
    const w = createWorker({ core: fakeCore([job('j1'), job('j2'), job('j3')], log), renderer, root, unloadTtsBeforeRender: false });
    await Promise.all([w.tick(), w.tick(), w.tick(), w.tick()]);
    while (await w.tick());
    expect(maxRunning).toBe(1);
    expect(log.filter((l) => l.startsWith('complete'))).toHaveLength(3);
  });

  test('ordem do pipeline: TTS → descarrega o TTS → render → complete', async () => {
    const root = await mediaRoot();
    const log: string[] = [];
    const renderer: Renderer = {
      renderStory: async () => { throw new Error('não usado'); },
      async render(input) {
        log.push(`render ${input.props.audioDurationMs} ${input.imageAbs.endsWith('.jpg')} ${input.audioAbs.endsWith('.wav')} words=${input.props.words?.length}`);
        return { path: `produtos/${PID}/video/${'c'.repeat(64)}.mp4`, sha256: 'c'.repeat(64), sizeBytes: 10, durationMs: 6500, renderMs: 1, preview: PV };
      },
    };
    const w = createWorker({ core: fakeCore([job('j1')], log), renderer, root, unloadTtsBeforeRender: true });
    expect(await w.tick()).toBe(true);
    // O tempo por palavra do TTS (P10) vai para a legenda do vídeo.
    expect(log).toEqual(['claim j1', 'tts', 'unload', 'render 5000 true true words=2', `complete j1 produtos/${PID}/video/${'c'.repeat(64)}.mp4`]);
  });

  test('falha do render vira fail com código fechado e a fila continua', async () => {
    const root = await mediaRoot();
    const log: string[] = [];
    let n = 0;
    const renderer: Renderer = {
      renderStory: async () => { throw new Error('não usado'); },
      async render() {
        if (n++ === 0) throw new Error('chrome caiu com /caminho/secreto');
        return { path: `produtos/${PID}/video/${'c'.repeat(64)}.mp4`, sha256: 'c'.repeat(64), sizeBytes: 10, durationMs: 6500, renderMs: 1, preview: PV };
      },
    };
    const w = createWorker({ core: fakeCore([job('j1'), job('j2')], log), renderer, root, unloadTtsBeforeRender: false });
    await w.tick();
    await w.tick();
    expect(log).toContain('fail j1 render_failed');
    expect(log.some((l) => l.startsWith('complete j2'))).toBe(true);
  });

  test('imagem fora de produtos/<id>/img é recusada antes do render', async () => {
    const root = await mediaRoot();
    const log: string[] = [];
    const bad = job('j1');
    bad.input.imagePath = `produtos/${PID}/../../etc/passwd`;
    const renderer: Renderer = {
      renderStory: async () => { throw new Error('não usado'); },
      async render() {
        throw new Error('não devia renderizar');
      },
    };
    const w = createWorker({ core: fakeCore([bad], log), renderer, root, unloadTtsBeforeRender: false });
    await w.tick();
    expect(log).toContain('fail j1 image_not_allowed');
    expect(log).not.toContain('tts');
  });

  test('prévia grande demais vira fail preview_too_large', async () => {
    const root = await mediaRoot();
    const log: string[] = [];
    const renderer: Renderer = {
      renderStory: async () => { throw new Error('não usado'); },
      async render() {
        throw new PreviewError('preview_too_large');
      },
    };
    const w = createWorker({ core: fakeCore([job('j1')], log), renderer, root, unloadTtsBeforeRender: false });
    await w.tick();
    expect(log).toContain('fail j1 preview_too_large');
  });

  test('P15b: story não chama o TTS, descarrega o TTS antes e manda o MP4 sem áudio de voz', async () => {
    const root = await mediaRoot();
    const log: string[] = [];
    const story: ClaimedJob = {
      id: 's1',
      kind: 'story',
      productId: PID,
      platform: null,
      attempts: 1,
      input: { title: 'Lanterna', priceCents: 4990, originalPriceCents: null, checkedAt: '2026-12-01T12:00:00.000Z', vitrineNumber: 7, imagePath: `produtos/${PID}/img/${SHA}.jpg`, scheduleItemId: null },
    };
    const seen: unknown[] = [];
    const renderer: Renderer = {
      async render() {
        throw new Error('story não usa o render do v2');
      },
      async renderStory(input) {
        log.push('renderStory');
        seen.push(input.props);
        return { path: `produtos/${PID}/video/${SHA}.mp4`, sha256: SHA, sizeBytes: 10, durationMs: 7000, renderMs: 5, preview: PV };
      },
    };
    const w = createWorker({ core: fakeCore([story], log), renderer, root, unloadTtsBeforeRender: true });
    await w.tick();
    expect(log).toEqual(['claim s1', 'unload', 'renderStory', `complete s1 produtos/${PID}/video/${SHA}.mp4`]);
    expect(seen[0]).toEqual({ title: 'Lanterna', priceCents: 4990, originalPriceCents: null, vitrineNumber: 7 });
  });

  test('JobFailure leva o código para o Core', () => {
    expect(new JobFailure('tts_failed').code).toBe('tts_failed');
  });
});
