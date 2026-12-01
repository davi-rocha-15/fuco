// Fila do render-worker (Task P09): UM job por vez. O Core também garante isso no banco (índice único
// parcial em render_jobs.status = 'running'), e aqui uma trava em memória impede dois ticks juntos.
//
// Pipeline de um job: roteiro → Core /v1/tts (normalização + Kokoro/Piper, P08) → [descarrega o TTS]
// → render (Remotion) → Core /complete (linha em media, origin=render, e creative v2).
import { join, normalize, sep } from 'node:path';
import type { ClaimedJob, CoreClient, JobInput, StoryJobInput } from './core-client.js';
import { PreviewError } from './preview.js';
import type { Renderer } from './render.js';

export class JobFailure extends Error {
  override readonly name = 'JobFailure';
  constructor(readonly code: string) {
    super(code);
  }
}

export interface WorkerDeps {
  core: CoreClient;
  renderer: Renderer;
  root: string;
  /** Antes de renderizar, pede ao TTS para soltar o modelo (Kokoro ~1,6 GB + render passa de 2 GiB). */
  unloadTtsBeforeRender: boolean;
  log?: (e: Record<string, unknown>) => void;
}

const SHA = '[0-9a-f]{64}';

/** Caminho relativo do MEDIA_ROOT, dentro de produtos/<id>/<pasta>/, sem "..". */
function safeAbs(root: string, rel: string, productId: string, folder: 'img' | 'audio', ext: RegExp): string | null {
  const re = new RegExp(`^produtos/${productId}/${folder}/${SHA}\\.(${ext.source})$`);
  if (!re.test(rel)) return null;
  const abs = normalize(join(root, rel));
  return abs.startsWith(normalize(join(root, 'produtos', productId, folder)) + sep) ? abs : null;
}

export function createWorker(deps: WorkerDeps) {
  const log = deps.log ?? (() => {});
  let busy = false;

  /** P15b: story sem voz. Descarrega o TTS antes (o Kokoro pode ter ficado na memória do último v2). */
  async function runStory(job: ClaimedJob, input: StoryJobInput, imageAbs: string): Promise<void> {
    const t0 = Date.now();
    if (deps.unloadTtsBeforeRender) await deps.core.unloadTts().catch(() => log({ type: 'render.tts_unload_failed', jobId: job.id }));
    const { title, priceCents, originalPriceCents, vitrineNumber } = input;
    let r;
    try {
      r = await deps.renderer.renderStory({ productId: job.productId, props: { title, priceCents, originalPriceCents, vitrineNumber }, imageAbs });
    } catch (err) {
      log({ type: 'render.failed', jobId: job.id, kind: 'story', error: err instanceof Error ? err.name : 'unknown' });
      throw new JobFailure(err instanceof PreviewError ? err.code : 'render_failed');
    }
    await deps.core.complete(job.id, { ...r, audioMediaId: null });
    log({ type: 'render.job_done', kind: 'story', jobId: job.id, productId: job.productId, renderMs: r.renderMs, totalMs: Date.now() - t0 });
  }

  async function run(job: ClaimedJob): Promise<void> {
    const t0 = Date.now();
    const imageAbs = safeAbs(deps.root, job.input.imagePath, job.productId, 'img', /jpg|jpeg|png|webp/);
    if (!imageAbs) throw new JobFailure('image_not_allowed');
    if (job.kind === 'story') return runStory(job, job.input as StoryJobInput, imageAbs);
    const input = job.input as JobInput;

    let tts;
    try {
      tts = await deps.core.tts({ productId: job.productId, text: input.script });
    } catch {
      throw new JobFailure('tts_failed');
    }
    const audioAbs = safeAbs(deps.root, tts.path, job.productId, 'audio', /wav/);
    if (!audioAbs) throw new JobFailure('audio_not_allowed');
    const ttsMs = Date.now() - t0;

    if (deps.unloadTtsBeforeRender) {
      // Melhor esforço: se o TTS não descarregar, o render ainda roda (o limite é por container).
      await deps.core.unloadTts().catch(() => log({ type: 'render.tts_unload_failed', jobId: job.id }));
    }

    const { title, hook, benefits, priceCents, originalPriceCents, checkedAt, vitrineNumber, script } = input;
    let r;
    try {
      r = await deps.renderer.render({
        productId: job.productId,
        props: {
          title,
          hook,
          benefits,
          priceCents,
          originalPriceCents,
          checkedAt,
          vitrineNumber,
          script,
          audioDurationMs: tts.durationMs,
          ...(tts.words?.length ? { words: tts.words } : {}),
        },
        imageAbs,
        audioAbs,
      });
    } catch (err) {
      log({ type: 'render.failed', jobId: job.id, error: err instanceof Error ? err.name : 'unknown' });
      throw new JobFailure(err instanceof PreviewError ? err.code : 'render_failed');
    }
    await deps.core.complete(job.id, { ...r, audioMediaId: tts.mediaId });
    log({ type: 'render.job_done', jobId: job.id, productId: job.productId, ttsMs, renderMs: r.renderMs, totalMs: Date.now() - t0 });
  }

  return {
    /** Pega e roda no máximo 1 job. true = rodou um (pode haver mais). */
    async tick(): Promise<boolean> {
      if (busy) return false;
      busy = true;
      try {
        const job = await deps.core.claim();
        if (!job) return false;
        try {
          await run(job);
        } catch (err) {
          const code = err instanceof JobFailure ? err.code : 'worker_error';
          await deps.core.fail(job.id, code).catch(() => {});
          log({ type: 'render.job_failed', jobId: job.id, code });
        }
        return true;
      } finally {
        busy = false;
      }
    },
  };
}
