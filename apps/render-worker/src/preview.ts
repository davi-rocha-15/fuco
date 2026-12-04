// Prévia do V2 para o Telegram (plano P09; envio na P11): 720×1280, H.264 + AAC, menos de 50 MB
// (limite de envio do bot). Reencoda o MP4 do render com o ffmpeg do sistema (Debian, uso interno).
// 1ª tentativa por qualidade (CRF); se passar do limite, 2ª por bitrate calculado para caber;
// se ainda passar, falha com `preview_too_large`.
import { execFile } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { access, mkdir, rename, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);

export const PREVIEW_MAX_BYTES = 50 * 1024 * 1024;
export const PREVIEW_WIDTH = 720;
export const PREVIEW_HEIGHT = 1280;
const AUDIO_KBPS = 96;

export class PreviewError extends Error {
  override readonly name = 'PreviewError';
  constructor(
    readonly code: 'preview_too_large' | 'preview_failed',
    detail?: string,
  ) {
    super(`${code}${detail ? `: ${detail}` : ''}`);
  }
}

export interface PreviewResult {
  /** Relativo ao MEDIA_ROOT: produtos/<id>/video/<sha256>-720p.mp4. */
  path: string;
  sha256: string;
  sizeBytes: number;
  width: number;
  height: number;
  attempts: number;
  transcodeMs: number;
}

export interface PreviewInput {
  root: string;
  productId: string;
  srcAbs: string;
  durationMs: number;
  maxBytes?: number;
  ffmpegPath?: string;
}

async function sha256File(abs: string): Promise<string> {
  const h = createHash('sha256');
  for await (const chunk of createReadStream(abs)) h.update(chunk as Buffer);
  return h.digest('hex');
}

const exists = (p: string) =>
  access(p).then(
    () => true,
    () => false,
  );

export async function makePreview(input: PreviewInput): Promise<PreviewResult> {
  const max = input.maxBytes ?? PREVIEW_MAX_BYTES;
  const dir = join(input.root, 'produtos', input.productId, 'video');
  await mkdir(dir, { recursive: true });
  const tmp = join(dir, `.tmp-${randomBytes(6).toString('hex')}-720p.mp4`);
  const seconds = Math.max(1, input.durationMs / 1000);
  // Bitrate de vídeo para caber em 90% do limite, descontando o áudio.
  const fitKbps = Math.max(50, Math.floor((max * 0.9 * 8) / 1000 / seconds) - AUDIO_KBPS);
  const videoArgs = [['-crf', '26'], ['-b:v', `${fitKbps}k`, '-maxrate', `${fitKbps}k`, '-bufsize', `${fitKbps * 2}k`]];
  const t0 = Date.now();
  try {
    for (const [i, rate] of videoArgs.entries()) {
      try {
        await run(input.ffmpegPath ?? 'ffmpeg', [
          '-v', 'error', '-y', '-i', input.srcAbs,
          '-vf', `scale=${PREVIEW_WIDTH}:${PREVIEW_HEIGHT}:flags=bicubic`,
          '-c:v', 'libx264', '-preset', 'veryfast', ...rate, '-pix_fmt', 'yuv420p',
          '-c:a', 'aac', '-b:a', `${AUDIO_KBPS}k`,
          '-movflags', '+faststart', tmp,
        ]);
      } catch (err) {
        throw new PreviewError('preview_failed', err instanceof Error ? err.name : undefined);
      }
      const { size } = await stat(tmp);
      if (size < max) {
        const sha256 = await sha256File(tmp);
        const path = `produtos/${input.productId}/video/${sha256}-720p.mp4`;
        const abs = join(input.root, path);
        if (await exists(abs)) await rm(tmp, { force: true });
        else await rename(tmp, abs);
        return { path, sha256, sizeBytes: size, width: PREVIEW_WIDTH, height: PREVIEW_HEIGHT, attempts: i + 1, transcodeMs: Date.now() - t0 };
      }
    }
    throw new PreviewError('preview_too_large', `> ${max} bytes`);
  } finally {
    await rm(tmp, { force: true });
  }
}
