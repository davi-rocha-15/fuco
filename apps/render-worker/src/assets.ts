// Servidor de arquivos de UM job, só em 127.0.0.1 e com porta aleatória: a foto e o WAV do produto
// chegam ao Chrome do Remotion por http local (a doc aceita URL remota com CORS em <Img> e <Audio>),
// sem copiar nada para a pasta public e sem abrir porta para fora do container.
// Só responde às chaves pedidas, num prefixo aleatório; o resto é 404. Aceita Range (o <Audio> pede).
import { randomBytes } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { extname } from 'node:path';

const MIME: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.wav': 'audio/wav',
};

export interface ServedAssets<K extends string> {
  urls: Record<K, string>;
  close(): Promise<void>;
}

export async function serveAssets<K extends string>(files: Record<K, string>): Promise<ServedAssets<K>> {
  const token = randomBytes(16).toString('hex');
  const routes = new Map<string, { abs: string; mime: string }>();
  const names = {} as Record<K, string>;
  for (const [key, abs] of Object.entries(files) as [K, string][]) {
    const ext = extname(abs).toLowerCase();
    const mime = MIME[ext];
    if (!mime) throw new RangeError(`tipo de arquivo não servido: ${ext}`);
    names[key] = `/${token}/${key}${ext}`;
    routes.set(names[key], { abs, mime });
  }

  const server = createServer(async (req, res) => {
    res.setHeader('access-control-allow-origin', '*');
    const route = req.method === 'GET' || req.method === 'HEAD' ? routes.get(req.url ?? '') : undefined;
    if (!route) {
      res.writeHead(404).end();
      return;
    }
    try {
      const { size } = await stat(route.abs);
      const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? '');
      let start = 0;
      let end = size - 1;
      if (m && (m[1] || m[2])) {
        if (m[1]) {
          start = Number(m[1]);
          end = m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
        } else {
          start = Math.max(0, size - Number(m[2]));
        }
        if (start > end || start >= size) {
          res.writeHead(416, { 'content-range': `bytes */${size}` }).end();
          return;
        }
        res.writeHead(206, {
          'content-type': route.mime,
          'content-length': end - start + 1,
          'content-range': `bytes ${start}-${end}/${size}`,
          'accept-ranges': 'bytes',
        });
      } else {
        res.writeHead(200, { 'content-type': route.mime, 'content-length': size, 'accept-ranges': 'bytes' });
      }
      if (req.method === 'HEAD') {
        res.end();
        return;
      }
      createReadStream(route.abs, { start, end }).pipe(res);
    } catch {
      res.writeHead(404).end();
    }
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const { port } = server.address() as AddressInfo;
  const urls = Object.fromEntries((Object.keys(names) as K[]).map((k) => [k, `http://127.0.0.1:${port}${names[k]}`])) as Record<K, string>;
  return {
    urls,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}
