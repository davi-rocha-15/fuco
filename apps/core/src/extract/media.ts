import { createHash, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { access, mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { and, eq, isNull } from 'drizzle-orm';
import { z } from 'zod';
import type { Db } from '../db/client.js';
import { media, type MEDIA_ORIGINS } from '../db/schema.js';
import { isUniqueViolation } from '../errors.js';

export const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
export type ImageMime = (typeof IMAGE_TYPES)[number];
export type MediaOrigin = (typeof MEDIA_ORIGINS)[number];

const EXT: Record<ImageMime, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };

const rulesSchema = z.object({
  fonte: z.string().optional(),
  allowedHosts: z.array(z.string().regex(/^[a-z0-9.-]+$/)).min(1),
  allowedTypes: z.array(z.enum(IMAGE_TYPES)).min(1),
  maxBytes: z.number().int().positive(),
  timeoutMs: z.number().int().positive(),
  maxRedirects: z.number().int().min(0).max(10),
  licenses: z.record(z.string(), z.string().min(1)),
});
export type MediaRules = Omit<z.infer<typeof rulesSchema>, 'fonte'>;

/** config/media.json na raiz do repo (vale para src/ e dist/). */
export const DEFAULT_MEDIA_RULES_PATH = fileURLToPath(new URL('../../../../config/media.json', import.meta.url));

export function loadMediaRules(path: string = DEFAULT_MEDIA_RULES_PATH): MediaRules {
  return rulesSchema.parse(JSON.parse(readFileSync(path, 'utf8')));
}

export type MediaRefusalReason =
  | 'not_https'
  | 'host_not_allowed'
  | 'redirect_not_allowed'
  | 'too_many_redirects'
  | 'http_error'
  | 'type_not_allowed' // content-type ausente ou fora da lista
  | 'real_type_not_allowed' // bytes não são jpeg/png/webp
  | 'type_mismatch' // bytes de um tipo permitido, mas diferente do declarado
  | 'too_large'
  | 'empty'
  | 'timeout'
  | 'network';

export class MediaRefusal extends Error {
  override readonly name = 'MediaRefusal';
  constructor(
    readonly reason: MediaRefusalReason,
    readonly url: string,
    readonly detail?: string,
  ) {
    super(`mídia recusada (${reason})${detail ? `: ${detail}` : ''}`);
  }
}

/** Tipo real pelos primeiros bytes. Só os 3 permitidos; o resto é null. */
export function sniffImageType(b: Uint8Array): ImageMime | null {
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (b.length >= 8 && png.every((x, i) => b[i] === x)) return 'image/png';
  const ascii = (from: number, to: number) => String.fromCharCode(...b.subarray(from, to));
  if (b.length >= 12 && ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return 'image/webp';
  return null;
}

/** null = URL ok; senão o motivo. Só https, host exato da allowlist, sem usuário/senha e sem porta. */
export function checkImageUrl(raw: string, rules: MediaRules): MediaRefusalReason | null {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return 'host_not_allowed';
  }
  if (u.protocol !== 'https:') return u.protocol === 'http:' ? 'not_https' : 'host_not_allowed';
  if (u.username || u.password || u.port) return 'host_not_allowed';
  if (!rules.allowedHosts.includes(u.hostname.toLowerCase())) return 'host_not_allowed';
  return null;
}

export interface DownloadedImage {
  bytes: Buffer;
  mime: ImageMime;
  ext: string;
  sha256: string;
  finalUrl: string;
}

const REDIRECTS = new Set([301, 302, 303, 307, 308]);

/**
 * Baixa uma imagem só de host da allowlist, só https, seguindo redirecionamento à mão (cada destino
 * passa pela mesma checagem), com limite de tamanho, de tipo (declarado e real) e timeout total.
 */
export async function downloadImage(url: string, rules: MediaRules, fetchFn: typeof fetch = fetch): Promise<DownloadedImage> {
  const first = checkImageUrl(url, rules);
  if (first) throw new MediaRefusal(first, url);
  const signal = AbortSignal.timeout(rules.timeoutMs);
  let current = url;
  try {
    for (let hop = 0; ; hop++) {
      const res = await fetchFn(current, {
        method: 'GET',
        redirect: 'manual',
        signal,
        headers: { accept: rules.allowedTypes.join(', ') },
      });
      if (REDIRECTS.has(res.status)) {
        await res.body?.cancel();
        const loc = res.headers.get('location');
        let next: string | null = null;
        try {
          next = loc ? new URL(loc, current).href : null;
        } catch {
          next = null;
        }
        if (!next || checkImageUrl(next, rules)) throw new MediaRefusal('redirect_not_allowed', url, next ?? 'sem Location');
        if (hop >= rules.maxRedirects) throw new MediaRefusal('too_many_redirects', url);
        current = next;
        continue;
      }
      if (!res.ok) {
        await res.body?.cancel();
        throw new MediaRefusal('http_error', url, `HTTP ${res.status}`);
      }
      const declared = (res.headers.get('content-type') ?? '').split(';')[0]!.trim().toLowerCase();
      if (!(rules.allowedTypes as string[]).includes(declared)) {
        await res.body?.cancel();
        throw new MediaRefusal('type_not_allowed', url, declared || 'sem content-type');
      }
      const len = Number(res.headers.get('content-length'));
      if (Number.isFinite(len) && len > rules.maxBytes) {
        await res.body?.cancel();
        throw new MediaRefusal('too_large', url, `${len} bytes`);
      }
      const bytes = await readLimited(res, rules.maxBytes, url);
      if (bytes.length === 0) throw new MediaRefusal('empty', url);
      const real = sniffImageType(bytes);
      if (!real || !rules.allowedTypes.includes(real)) throw new MediaRefusal('real_type_not_allowed', url);
      if (real !== declared) throw new MediaRefusal('type_mismatch', url, `${declared} declarado, ${real} real`);
      return { bytes, mime: real, ext: EXT[real], sha256: createHash('sha256').update(bytes).digest('hex'), finalUrl: current };
    }
  } catch (err) {
    if (err instanceof MediaRefusal) throw err;
    if (signal.aborted) throw new MediaRefusal('timeout', url, `${rules.timeoutMs} ms`);
    throw new MediaRefusal('network', url, err instanceof Error ? err.name : undefined);
  }
}

async function readLimited(res: Response, max: number, url: string): Promise<Buffer> {
  if (!res.body) return Buffer.alloc(0);
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) {
      await reader.cancel();
      throw new MediaRefusal('too_large', url, `> ${max} bytes`);
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks);
}

export interface MediaDeps {
  /** MEDIA_ROOT (no container: /midia). */
  root: string;
  rules: MediaRules;
  fetch?: typeof fetch;
}

export interface SavedImage {
  mediaId: string;
  sha256: string;
  /** Relativo ao MEDIA_ROOT: produtos/<productId>/img/<sha256>.<ext>. */
  path: string;
  downloaded: boolean;
  /** true = linha de media que já existia (mesma URL ou mesmo sha256). */
  reused: boolean;
}

const exists = (p: string) =>
  access(p).then(
    () => true,
    () => false,
  );

/** Grava sem deixar arquivo pela metade: temporário no mesmo diretório e rename. */
async function writeAtomic(abs: string, dir: string, bytes: Buffer): Promise<void> {
  await mkdir(dir, { recursive: true });
  const tmp = join(dir, `.tmp-${randomBytes(6).toString('hex')}`);
  try {
    await writeFile(tmp, bytes, { flag: 'wx' });
    await rename(tmp, abs);
  } catch (err) {
    await rm(tmp, { force: true });
    throw err;
  }
}

/**
 * Baixa (se preciso) e registra uma foto do produto. Nome do arquivo = sha256 do conteúdo, nunca o
 * título. Não baixa de novo URL já salva (com o arquivo no disco) e não duplica pelo sha256.
 */
export async function saveProductImage(
  db: Db,
  deps: MediaDeps,
  input: { productId: string; url: string; origin: MediaOrigin },
): Promise<SavedImage> {
  // O id vira diretório: só uuid, para nunca sair de MEDIA_ROOT.
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(input.productId)) {
    throw new RangeError('productId inválido');
  }
  const live = and(eq(media.productId, input.productId), isNull(media.deletedAt));
  const [byUrl] = await db
    .select({ id: media.id, sha256: media.sha256, path: media.path })
    .from(media)
    .where(and(live, eq(media.sourceUrl, input.url), eq(media.kind, 'photo')));
  if (byUrl && (await exists(join(deps.root, byUrl.path)))) {
    return { mediaId: byUrl.id, sha256: byUrl.sha256, path: byUrl.path, downloaded: false, reused: true };
  }

  const img = await downloadImage(input.url, deps.rules, deps.fetch);
  const dir = join(deps.root, 'produtos', input.productId, 'img');
  const path = `produtos/${input.productId}/img/${img.sha256}.${img.ext}`;
  const abs = join(deps.root, path);
  if (!(await exists(abs))) await writeAtomic(abs, dir, img.bytes);

  const [bySha] = await db.select({ id: media.id }).from(media).where(and(live, eq(media.sha256, img.sha256)));
  if (bySha) return { mediaId: bySha.id, sha256: img.sha256, path, downloaded: true, reused: true };
  try {
    const [row] = await db
      .insert(media)
      .values({
        productId: input.productId,
        kind: 'photo',
        path,
        sha256: img.sha256,
        sourceUrl: input.url,
        origin: input.origin,
        license: deps.rules.licenses[input.origin] ?? null,
        mimeType: img.mime,
        sizeBytes: img.bytes.length,
      })
      .returning({ id: media.id });
    return { mediaId: row!.id, sha256: img.sha256, path, downloaded: true, reused: false };
  } catch (err) {
    // Duas extrações ao mesmo tempo: a outra gravou primeiro.
    if (!isUniqueViolation(err, 'media_product_sha_uq')) throw err;
    const [dup] = await db.select({ id: media.id }).from(media).where(and(live, eq(media.sha256, img.sha256)));
    return { mediaId: dup!.id, sha256: img.sha256, path, downloaded: true, reused: true };
  }
}
