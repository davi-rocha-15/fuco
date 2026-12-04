import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { serveAssets } from '../src/assets.js';

describe('servidor de arquivos do job (só 127.0.0.1)', () => {
  test('serve só os arquivos do job, com CORS e Range, e fecha no fim', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'fuco-assets-'));
    const img = join(dir, 'foto.jpg');
    const other = join(dir, 'outro.txt');
    await writeFile(img, Buffer.from('0123456789'));
    await writeFile(other, 'segredo');
    const s = await serveAssets({ image: img });
    try {
      expect(s.urls.image).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/[0-9a-f]{32}\/image\.jpg$/);
      const r = await fetch(s.urls.image);
      expect(r.status).toBe(200);
      expect(r.headers.get('access-control-allow-origin')).toBe('*');
      expect(Buffer.from(await r.arrayBuffer()).toString()).toBe('0123456789');

      const part = await fetch(s.urls.image, { headers: { range: 'bytes=2-4' } });
      expect(part.status).toBe(206);
      expect(part.headers.get('content-range')).toBe('bytes 2-4/10');
      expect(await part.text()).toBe('234');

      const base = new URL(s.urls.image);
      expect((await fetch(new URL('/outro.txt', base))).status).toBe(404);
      expect((await fetch(new URL(`${base.pathname.split('/')[1]}/../outro.txt`, base))).status).toBe(404);
      expect((await fetch(new URL('/ffffffffffffffffffffffffffffffff/image.jpg', base))).status).toBe(404);
    } finally {
      await s.close();
    }
    await expect(fetch(s.urls.image)).rejects.toThrow();
  });
});
