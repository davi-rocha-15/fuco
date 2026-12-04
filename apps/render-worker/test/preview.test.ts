// Prévia para o Telegram (plano P09/P11): 720×1280, H.264 + AAC, menos de 50 MB.
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeAll, describe, expect, test } from 'vitest';
import { makePreview, PreviewError, PREVIEW_MAX_BYTES } from '../src/preview.js';

const PID = '33333333-3333-4333-8333-333333333333';
let root: string;
let src: string;

function probe(abs: string) {
  const out = execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_name,width,height', '-of', 'json', abs]).toString();
  return (JSON.parse(out) as { streams: { codec_name: string; width?: number; height?: number }[] }).streams;
}

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'fuco-preview-'));
  src = join(root, 'src.mp4');
  // 3 s de vídeo 1080×1920 com som, como o V2.
  execFileSync('ffmpeg', [
    '-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=1080x1920:rate=30:duration=3',
    '-f', 'lavfi', '-i', 'sine=frequency=220:duration=3', '-c:v', 'libx264', '-preset', 'veryfast', '-c:a', 'aac', '-shortest', src,
  ]);
});

describe('prévia 720p', () => {
  test('sai em 720×1280, H.264 + AAC, < 50 MB, em produtos/<id>/video/<sha256>-720p.mp4', async () => {
    const p = await makePreview({ root, productId: PID, srcAbs: src, durationMs: 3000 });
    expect(p.path).toMatch(new RegExp(`^produtos/${PID}/video/[0-9a-f]{64}-720p\\.mp4$`));
    const bytes = await readFile(join(root, p.path));
    expect(createHash('sha256').update(bytes).digest('hex')).toBe(p.sha256);
    expect(p.sizeBytes).toBe(bytes.length);
    expect(p.sizeBytes).toBeLessThan(PREVIEW_MAX_BYTES);
    expect(PREVIEW_MAX_BYTES).toBe(50 * 1024 * 1024);
    const s = probe(join(root, p.path));
    expect(s.find((x) => x.codec_name === 'h264')).toMatchObject({ width: 720, height: 1280 });
    expect(s.some((x) => x.codec_name === 'aac')).toBe(true);
  });

  test('passou do limite: reencoda com bitrate menor', async () => {
    const big = await makePreview({ root, productId: PID, srcAbs: src, durationMs: 3000 });
    const p = await makePreview({ root, productId: PID, srcAbs: src, durationMs: 3000, maxBytes: Math.floor(big.sizeBytes * 0.8) });
    expect(p.sizeBytes).toBeLessThan(Math.floor(big.sizeBytes * 0.8));
    expect(p.attempts).toBe(2);
  });

  test('ainda acima do limite: falha com preview_too_large', async () => {
    await expect(makePreview({ root, productId: PID, srcAbs: src, durationMs: 3000, maxBytes: 1000 })).rejects.toThrow(PreviewError);
    await expect(makePreview({ root, productId: PID, srcAbs: src, durationMs: 3000, maxBytes: 1000 })).rejects.toMatchObject({
      code: 'preview_too_large',
    });
  });
});
