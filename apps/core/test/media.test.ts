import { createHash } from 'node:crypto';
import { mkdtemp, readdir, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { media } from '../src/db/schema.js';
import {
  DEFAULT_MEDIA_RULES_PATH,
  downloadImage,
  loadMediaRules,
  MediaRefusal,
  saveProductImage,
  sniffImageType,
  type MediaRules,
} from '../src/extract/media.js';
import { newProduct, setupTestApp, type TestCtx } from './support/app.js';

const CDN = 'https://cf.shopee.com.br/file/br-11134207-teste';
export const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from('jpeg de teste')]);
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('png de teste')]);
const WEBP = Buffer.concat([Buffer.from('RIFF'), Buffer.from([1, 0, 0, 0]), Buffer.from('WEBPVP8 teste')]);
const GIF = Buffer.from('GIF89a gif de teste');

const RULES: MediaRules = {
  allowedHosts: ['cf.shopee.com.br'],
  allowedTypes: ['image/jpeg', 'image/png', 'image/webp'],
  maxBytes: 1000,
  timeoutMs: 200,
  maxRedirects: 3,
  licenses: { shopee_api: 'imagem do anúncio, uso afiliado' },
};

type Route = { status?: number; headers?: Record<string, string>; body?: Buffer | ReadableStream<Uint8Array> } | 'hang';

/** fetch falso por URL; guarda cada chamada e as opções usadas. */
function imageFetch(routes: Record<string, Route>) {
  const calls: { url: string; redirect: RequestInit['redirect'] }[] = [];
  const fn = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = String(input);
    calls.push({ url, redirect: init?.redirect });
    const r = routes[url];
    if (!r) throw new Error(`imageFetch: URL inesperada ${url}`);
    if (r === 'hang') {
      return new Promise((_, rej) => {
        init?.signal?.addEventListener('abort', () => rej(init.signal!.reason));
      });
    }
    const body = r.body instanceof ReadableStream ? r.body : r.body ? new Uint8Array(r.body) : null;
    return new Response(body, { status: r.status ?? 200, headers: r.headers ?? { 'content-type': 'image/jpeg' } });
  };
  return { fetch: fn as typeof fetch, calls };
}

async function refusal(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    if (e instanceof MediaRefusal) return e.reason;
    throw e;
  }
  throw new Error('esperava recusa');
}

describe('config/media.json', () => {
  test('carrega e só libera os CDNs da Shopee e do ML (P29), https, jpeg/png/webp e 10 MB', () => {
    const r = loadMediaRules(DEFAULT_MEDIA_RULES_PATH);
    expect(r.allowedHosts).toEqual(['cf.shopee.com.br', 'http2.mlstatic.com']);
    expect(r.allowedHosts).not.toContain('shopee.com.br');
    expect(r.allowedTypes).toEqual(['image/jpeg', 'image/png', 'image/webp']);
    expect(r.maxBytes).toBe(10 * 1024 * 1024);
    expect(r.licenses.shopee_api).toBe('imagem do anúncio, uso afiliado');
  });
});

describe('sniffImageType (tipo real pelos bytes)', () => {
  test.each([
    [JPEG, 'image/jpeg'],
    [PNG, 'image/png'],
    [WEBP, 'image/webp'],
    [GIF, null],
    [Buffer.from('<html>'), null],
    [Buffer.alloc(0), null],
  ])('%#', (buf, mime) => expect(sniffImageType(buf)).toBe(mime));
});

describe('downloadImage', () => {
  test('baixa jpeg do CDN liberado, sem seguir redirecionamento sozinho', async () => {
    const f = imageFetch({ [CDN]: { body: JPEG } });
    const d = await downloadImage(CDN, RULES, f.fetch);
    expect(d).toMatchObject({ mime: 'image/jpeg', ext: 'jpg', finalUrl: CDN, sha256: createHash('sha256').update(JPEG).digest('hex') });
    expect(Buffer.compare(d.bytes, JPEG)).toBe(0);
    expect(f.calls).toEqual([{ url: CDN, redirect: 'manual' }]);
  });

  test.each([
    ['image/png', PNG, 'png'],
    ['image/webp', WEBP, 'webp'],
    ['image/jpeg; charset=binary', JPEG, 'jpg'],
  ])('aceita %s', async (ct, body, ext) => {
    const f = imageFetch({ [CDN]: { body, headers: { 'content-type': ct } } });
    expect((await downloadImage(CDN, RULES, f.fetch)).ext).toBe(ext);
  });

  test('recusa http (só https), sem requisição', async () => {
    const f = imageFetch({});
    expect(await refusal(downloadImage('http://cf.shopee.com.br/file/x', RULES, f.fetch))).toBe('not_https');
    expect(f.calls).toHaveLength(0);
  });

  test.each([
    'https://shopee.com.br/product/1/2', // página do produto: nunca
    'https://evil.example/file/x',
    'https://cf.shopee.com.br.evil.example/file/x',
    'https://xcf.shopee.com.br/file/x',
    'https://user:pw@cf.shopee.com.br/file/x',
    'https://cf.shopee.com.br:8443/file/x',
    'nem-url',
  ])('recusa host fora da allowlist ou URL estranha: %s', async (url) => {
    const f = imageFetch({});
    expect(await refusal(downloadImage(url, RULES, f.fetch))).toBe('host_not_allowed');
    expect(f.calls).toHaveLength(0);
  });

  test('segue redirecionamento dentro da allowlist', async () => {
    const f = imageFetch({
      [CDN]: { status: 302, headers: { location: '/file/outra' } },
      'https://cf.shopee.com.br/file/outra': { body: JPEG },
    });
    expect((await downloadImage(CDN, RULES, f.fetch)).finalUrl).toBe('https://cf.shopee.com.br/file/outra');
  });

  test.each([
    ['https://evil.example/x.jpg'],
    ['http://cf.shopee.com.br/file/x'],
    ['https://shopee.com.br/product/1/2'],
  ])('recusa redirecionamento para fora da allowlist (%s) sem buscar o destino', async (loc) => {
    const f = imageFetch({ [CDN]: { status: 301, headers: { location: loc } } });
    expect(await refusal(downloadImage(CDN, RULES, f.fetch))).toBe('redirect_not_allowed');
    expect(f.calls.map((c) => c.url)).toEqual([CDN]);
  });

  test('recusa redirecionamento sem Location e laço de redirecionamentos', async () => {
    expect(await refusal(downloadImage(CDN, RULES, imageFetch({ [CDN]: { status: 302, headers: {} } }).fetch))).toBe(
      'redirect_not_allowed',
    );
    const loop = imageFetch({ [CDN]: { status: 302, headers: { location: CDN } } });
    expect(await refusal(downloadImage(CDN, RULES, loop.fetch))).toBe('too_many_redirects');
    expect(loop.calls).toHaveLength(RULES.maxRedirects + 1);
  });

  test('recusa content-length acima do limite sem ler o corpo', async () => {
    const f = imageFetch({ [CDN]: { body: JPEG, headers: { 'content-type': 'image/jpeg', 'content-length': '1001' } } });
    expect(await refusal(downloadImage(CDN, RULES, f.fetch))).toBe('too_large');
  });

  test('recusa corpo que passa do limite mesmo sem content-length (para de ler)', async () => {
    let pulled = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(c) {
        pulled++;
        c.enqueue(pulled === 1 ? new Uint8Array(JPEG) : new Uint8Array(400));
        if (pulled > 50) c.close();
      },
    });
    const f = imageFetch({ [CDN]: { body: stream } });
    expect(await refusal(downloadImage(CDN, RULES, f.fetch))).toBe('too_large');
    expect(pulled).toBeLessThan(10);
  });

  test.each([
    ['image/gif', GIF],
    ['text/html', Buffer.from('<html>')],
    ['image/svg+xml', Buffer.from('<svg/>')],
    ['application/octet-stream', JPEG],
  ])('recusa tipo declarado %s', async (ct, body) => {
    const f = imageFetch({ [CDN]: { body, headers: { 'content-type': ct } } });
    expect(await refusal(downloadImage(CDN, RULES, f.fetch))).toBe('type_not_allowed');
  });

  test('recusa sem content-type', async () => {
    const f = imageFetch({ [CDN]: { body: JPEG, headers: {} } });
    // Response sem corpo de string não põe content-type sozinho para Buffer.
    expect(await refusal(downloadImage(CDN, RULES, f.fetch))).toBe('type_not_allowed');
  });

  test('recusa quando os bytes não são de imagem permitida (tipo real)', async () => {
    const f = imageFetch({ [CDN]: { body: GIF, headers: { 'content-type': 'image/jpeg' } } });
    expect(await refusal(downloadImage(CDN, RULES, f.fetch))).toBe('real_type_not_allowed');
  });

  test('recusa quando o tipo real difere do declarado', async () => {
    const f = imageFetch({ [CDN]: { body: PNG, headers: { 'content-type': 'image/jpeg' } } });
    expect(await refusal(downloadImage(CDN, RULES, f.fetch))).toBe('type_mismatch');
  });

  test('recusa corpo vazio e HTTP de erro', async () => {
    expect(await refusal(downloadImage(CDN, RULES, imageFetch({ [CDN]: { body: Buffer.alloc(0) } }).fetch))).toBe('empty');
    expect(await refusal(downloadImage(CDN, RULES, imageFetch({ [CDN]: { status: 404, body: JPEG } }).fetch))).toBe(
      'http_error',
    );
  });

  test('estoura o timeout', async () => {
    const f = imageFetch({ [CDN]: 'hang' });
    const t0 = Date.now();
    expect(await refusal(downloadImage(CDN, RULES, f.fetch))).toBe('timeout');
    expect(Date.now() - t0).toBeLessThan(2000);
  });

  test('erro de rede vira recusa network', async () => {
    const fetchErr = (async () => {
      throw new TypeError('fetch failed');
    }) as typeof fetch;
    expect(await refusal(downloadImage(CDN, RULES, fetchErr))).toBe('network');
  });
});

describe('saveProductImage (disco + tabela media)', () => {
  let ctx: TestCtx;
  let root: string;
  beforeAll(async () => {
    ctx = await setupTestApp();
  });
  beforeEach(async () => {
    await ctx.reset();
    root = await mkdtemp(join(tmpdir(), 'fuco-midia-'));
  });
  afterAll(async () => {
    await ctx.close();
  });

  test('grava em produtos/<id>/img/<sha256>.<ext> e registra origem e licença', async () => {
    const productId = await newProduct(ctx, 'Pão Antiestresse "Fofo" / ../../etc');
    const f = imageFetch({ [CDN]: { body: JPEG } });
    const r = await saveProductImage(ctx.db, { root, rules: RULES, fetch: f.fetch }, { productId, url: CDN, origin: 'shopee_api' });
    const sha = createHash('sha256').update(JPEG).digest('hex');
    expect(r).toMatchObject({ sha256: sha, path: `produtos/${productId}/img/${sha}.jpg`, downloaded: true, reused: false });
    expect(Buffer.compare(await readFile(join(root, r.path)), JPEG)).toBe(0);
    const [row] = await ctx.db.select().from(media).where(eq(media.id, r.mediaId));
    expect(row).toMatchObject({
      productId,
      kind: 'photo',
      path: r.path,
      sha256: sha,
      sourceUrl: CDN,
      origin: 'shopee_api',
      license: 'imagem do anúncio, uso afiliado',
      mimeType: 'image/jpeg',
      sizeBytes: JPEG.length,
    });
    // nome do arquivo nunca vem do título
    expect(r.path).not.toMatch(/fofo|etc|\.\./i);
    await rm(root, { recursive: true, force: true });
  });

  test('a mesma URL já salva não é baixada de novo', async () => {
    const productId = await newProduct(ctx);
    const f = imageFetch({ [CDN]: { body: JPEG } });
    const deps = { root, rules: RULES, fetch: f.fetch };
    const a = await saveProductImage(ctx.db, deps, { productId, url: CDN, origin: 'shopee_api' });
    const b = await saveProductImage(ctx.db, deps, { productId, url: CDN, origin: 'shopee_api' });
    expect(b).toMatchObject({ mediaId: a.mediaId, downloaded: false, reused: true });
    expect(f.calls).toHaveLength(1);
    expect(await ctx.db.select().from(media).where(eq(media.productId, productId))).toHaveLength(1);
  });

  test('mesmo conteúdo em outra URL: baixa, mas não duplica arquivo nem linha (sha256)', async () => {
    const productId = await newProduct(ctx);
    const other = 'https://cf.shopee.com.br/file/mesma-imagem';
    const f = imageFetch({ [CDN]: { body: JPEG }, [other]: { body: JPEG } });
    const deps = { root, rules: RULES, fetch: f.fetch };
    const a = await saveProductImage(ctx.db, deps, { productId, url: CDN, origin: 'shopee_api' });
    const b = await saveProductImage(ctx.db, deps, { productId, url: other, origin: 'shopee_api' });
    expect(b).toMatchObject({ mediaId: a.mediaId, reused: true });
    expect(await readdir(join(root, 'produtos', productId, 'img'))).toHaveLength(1);
    expect(await ctx.db.select().from(media).where(eq(media.productId, productId))).toHaveLength(1);
  });

  test('arquivo sumiu do disco: baixa de novo e regrava', async () => {
    const productId = await newProduct(ctx);
    const f = imageFetch({ [CDN]: { body: JPEG } });
    const deps = { root, rules: RULES, fetch: f.fetch };
    const a = await saveProductImage(ctx.db, deps, { productId, url: CDN, origin: 'shopee_api' });
    await rm(join(root, a.path));
    const b = await saveProductImage(ctx.db, deps, { productId, url: CDN, origin: 'shopee_api' });
    expect(b.mediaId).toBe(a.mediaId);
    expect(f.calls).toHaveLength(2);
    expect((await stat(join(root, a.path))).size).toBe(JPEG.length);
  });

  test('recusa não grava nada', async () => {
    const productId = await newProduct(ctx);
    const f = imageFetch({ [CDN]: { body: GIF, headers: { 'content-type': 'image/gif' } } });
    await expect(saveProductImage(ctx.db, { root, rules: RULES, fetch: f.fetch }, { productId, url: CDN, origin: 'shopee_api' })).rejects.toBeInstanceOf(
      MediaRefusal,
    );
    expect(await ctx.db.select().from(media).where(eq(media.productId, productId))).toHaveLength(0);
    await expect(readdir(join(root, 'produtos'))).rejects.toThrow();
  });
});
