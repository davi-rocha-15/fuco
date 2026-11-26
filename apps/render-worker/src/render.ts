// Render do V2 com o Remotion (APIs conferidas em docs/integrations/remotion.md § P09):
// bundle() uma vez por versão do código → selectComposition() → renderMedia() (h264) → sha256 →
// ${MEDIA_ROOT}/produtos/<id>/video/<sha256>.mp4 (arquivo temporário + rename).
import { createHash, randomBytes } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { access, mkdir, rename, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { bundle, type WebpackOverrideFn } from '@remotion/bundler';
import { ensureBrowser, makeCancelSignal, renderMedia, renderStill, selectComposition } from '@remotion/renderer';
import { COMPOSITION_ID, parseVideo2Props, type Video2Input } from '@fuco/video2';
import { serveAssets } from './assets.js';
import { makePreview } from './preview.js';
import type { RenderResult } from './core-client.js';

/** Props do job sem as URLs (o worker põe as do servidor local). */
export type JobProps = Omit<Video2Input, 'imageSrc' | 'audioSrc'>;

export interface RenderInput {
  productId: string;
  props: JobProps;
  imageAbs: string;
  audioAbs: string;
}

export interface Renderer {
  render(input: RenderInput): Promise<RenderResult>;
}

export interface RemotionRenderer extends Renderer {
  still(input: Omit<RenderInput, 'productId'> & { frame: number; output: string }): Promise<void>;
  bundleDir(): Promise<string>;
}

export interface RendererOptions {
  root: string;
  /** Abas do Chrome em paralelo. Medido na P09 (4 threads): 2 → 41,6 s, 3 → 29,5 s, 4 → 27,2 s por 30 s de vídeo. */
  concurrency?: number;
  /** Bundle pronto (feito no build da imagem) ou onde gravar o bundle na primeira vez. */
  bundleDir?: string;
  /** Pasta do pacote @fuco/video2 (src/entry.ts e public/). */
  video2Dir?: string;
  timeoutMs?: number;
  x264Preset?: 'ultrafast' | 'superfast' | 'veryfast' | 'faster' | 'fast' | 'medium';
  log?: (e: Record<string, unknown>) => void;
}

export const DEFAULT_VIDEO2_DIR = fileURLToPath(new URL('../../../packages/video2', import.meta.url));
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const exists = (p: string) =>
  access(p).then(
    () => true,
    () => false,
  );

async function sha256File(abs: string): Promise<string> {
  const h = createHash('sha256');
  for await (const chunk of createReadStream(abs)) h.update(chunk as Buffer);
  return h.digest('hex');
}

/** Os imports do pacote usam ".js" (NodeNext); no webpack, ".js" também acha o .ts/.tsx. */
const webpackOverride: WebpackOverrideFn = (c) => ({
  ...c,
  resolve: { ...c.resolve, extensionAlias: { '.js': ['.tsx', '.ts', '.js'] } },
});

export async function buildBundle(video2Dir: string, outDir: string): Promise<string> {
  return bundle({
    entryPoint: join(video2Dir, 'src', 'entry.ts'),
    publicDir: join(video2Dir, 'public'),
    rootDir: video2Dir,
    outDir,
    webpackOverride,
  });
}

export function createRenderer(opts: RendererOptions): RemotionRenderer {
  const video2Dir = opts.video2Dir ?? DEFAULT_VIDEO2_DIR;
  const log = opts.log ?? (() => {});
  let serve: Promise<string> | null = null;
  const serveUrl = () => {
    serve ??= (async () => {
      await ensureBrowser();
      const dir = opts.bundleDir;
      if (dir && (await exists(join(dir, 'index.html')))) return dir;
      const t0 = Date.now();
      const out = await buildBundle(video2Dir, dir ?? join(opts.root, '.remotion-bundle'));
      log({ type: 'render.bundled', ms: Date.now() - t0 });
      return out;
    })();
    serve.catch(() => {
      serve = null;
    });
    return serve;
  };

  async function withAssets<T>(input: Omit<RenderInput, 'productId'>, fn: (inputProps: Record<string, unknown>) => Promise<T>): Promise<T> {
    const assets = await serveAssets({ image: input.imageAbs, audio: input.audioAbs });
    try {
      const inputProps = parseVideo2Props({ ...input.props, imageSrc: assets.urls.image, audioSrc: assets.urls.audio }) as unknown as Record<
        string,
        unknown
      >;
      return await fn(inputProps);
    } finally {
      await assets.close();
    }
  }

  return {
    bundleDir: serveUrl,

    async render(input) {
      if (!UUID.test(input.productId)) throw new RangeError('productId inválido');
      const url = await serveUrl();
      const dir = join(opts.root, 'produtos', input.productId, 'video');
      await mkdir(dir, { recursive: true });
      const tmp = join(dir, `.tmp-${randomBytes(6).toString('hex')}.mp4`);
      const { cancelSignal, cancel } = makeCancelSignal();
      const timer = setTimeout(cancel, opts.timeoutMs ?? 300_000);
      const t0 = Date.now();
      try {
        const composition = await withAssets(input, async (inputProps) => {
          const composition = await selectComposition({ serveUrl: url, id: COMPOSITION_ID, inputProps, logLevel: 'warn' });
          await renderMedia({
            composition,
            serveUrl: url,
            codec: 'h264',
            outputLocation: tmp,
            inputProps,
            concurrency: opts.concurrency ?? 3,
            x264Preset: opts.x264Preset ?? 'veryfast',
            cancelSignal,
            logLevel: 'warn',
          });
          return composition;
        });
        const renderMs = Date.now() - t0;
        const sha256 = await sha256File(tmp);
        const path = `produtos/${input.productId}/video/${sha256}.mp4`;
        const abs = join(opts.root, path);
        if (await exists(abs)) await rm(tmp, { force: true });
        else await rename(tmp, abs);
        const { size } = await stat(abs);
        const durationMs = Math.round((composition.durationInFrames * 1000) / composition.fps);
        const pv = await makePreview({ root: opts.root, productId: input.productId, srcAbs: abs, durationMs });
        const preview = { path: pv.path, sha256: pv.sha256, sizeBytes: pv.sizeBytes };
        log({
          type: 'render.done',
          productId: input.productId,
          renderMs,
          durationMs,
          sizeBytes: size,
          previewBytes: pv.sizeBytes,
          previewMs: pv.transcodeMs,
          previewAttempts: pv.attempts,
        });
        return { path, sha256, sizeBytes: size, durationMs, renderMs, preview };
      } catch (err) {
        await rm(tmp, { force: true });
        throw err;
      } finally {
        clearTimeout(timer);
      }
    },

    async still(input) {
      const url = await serveUrl();
      await withAssets(input, async (inputProps) => {
        const composition = await selectComposition({ serveUrl: url, id: COMPOSITION_ID, inputProps, logLevel: 'warn' });
        await renderStill({ composition, serveUrl: url, output: input.output, frame: input.frame, inputProps, imageFormat: 'png', logLevel: 'warn' });
      });
    },
  };
}
