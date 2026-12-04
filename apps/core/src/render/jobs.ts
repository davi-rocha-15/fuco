// Fila de render do V2 (Task P09). O Core guarda as regras; o render-worker só executa.
//
// - Enfileirar: produto + listings com preço CONFERIDO + 1 foto da API de host permitido (config/media.json).
//   Preços iguais entre plataformas → 1 job (platform null); diferentes → 1 job por plataforma.
// - Pegar: no máximo 1 job `running` no banco todo (trava + índice único parcial). Job preso além do
//   prazo volta para a fila (ou falha, se já tentou demais).
// - Concluir: confere o MP4 no disco (caminho, tamanho e sha256) e grava `media` (origin=render) e o
//   criativo `v2` pronto.
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import { and, asc, desc, eq, inArray, isNotNull, isNull, lt, sql } from 'drizzle-orm';
import type { Platform } from '@fuco/shared';
import type { Db } from '../db/client.js';
import { creatives, listings, media, ORIGENS_FOTO_ANUNCIO, products, renderJobs } from '../db/schema.js';
import { isUniqueViolation, RuleError } from '../errors.js';
import { checkImageUrl, type MediaRules } from '../extract/media.js';

export const DEFAULT_HOOK = 'ACHADINHO DO DIA';
export const MAX_ATTEMPTS = 2;
/** Prazo de um job rodando: render de 5 min (plano) + TTS + folga. */
export const DEFAULT_RUNNING_TIMEOUT_MS = 10 * 60_000;
/** Falhas que não adianta repetir. */
const PERMANENT = new Set(['image_not_allowed', 'audio_not_allowed', 'invalid_props', 'preview_too_large']);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export interface JobInput {
  title: string;
  hook: string;
  benefits: string[];
  priceCents: number;
  originalPriceCents: number | null;
  /** ISO: hora do último recheck do preço. */
  checkedAt: string;
  vitrineNumber: number;
  script: string;
  imagePath: string;
}

export interface RenderDeps {
  db: Db;
  root: string;
  rules: MediaRules;
  now?: () => Date;
  runningTimeoutMs?: number;
}

const brl = (cents: number) => {
  const r = String(Math.floor(cents / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `R$ ${r},${String(cents % 100).padStart(2, '0')}`;
};

/** Roteiro mínimo quando o agente não manda um (a normalização do TTS lê "R$ 79,90" certo). */
export function defaultScript(p: { hook: string; title: string; priceCents: number; originalPriceCents: number | null }): string {
  const gancho = p.hook.charAt(0) + p.hook.slice(1).toLowerCase();
  const preco =
    p.originalPriceCents !== null && p.originalPriceCents > p.priceCents
      ? `De ${brl(p.originalPriceCents)} por ${brl(p.priceCents)}.`
      : `Tá por ${brl(p.priceCents)}.`;
  return `${gancho}! Fucei e achei: ${p.title}. ${preco} Preço conferido agora, pode mudar. Fuçô? Link na bio.`;
}

export interface EnqueueInput {
  productId: string;
  script?: string | undefined;
  hook?: string | undefined;
  benefits?: string[] | undefined;
}

export interface EnqueuedJob {
  id: string;
  platform: Platform | null;
  status: string;
  reused: boolean;
}

/** A foto do produto: a mais recente da API, de host permitido (mesma regra do download da P07), no disco. */
async function fotoValidada(deps: RenderDeps, productId: string) {
  const { db } = deps;
  const product = { id: productId };
  const [photo] = await db
    .select()
    .from(media)
    .where(and(eq(media.productId, product.id), eq(media.kind, 'photo'), isNull(media.deletedAt)))
    .orderBy(desc(media.createdAt))
    .limit(1);
  if (!photo) throw new RuleError(422, 'image_missing');
  if (!(ORIGENS_FOTO_ANUNCIO as readonly string[]).includes(photo.origin ?? '') || !photo.sourceUrl || checkImageUrl(photo.sourceUrl, deps.rules) !== null) {
    throw new RuleError(422, 'image_host_not_allowed', 'a foto precisa vir da API, de um host de config/media.json');
  }
  if (!new RegExp(`^produtos/${product.id}/img/[0-9a-f]{64}\\.(jpg|png|webp)$`).test(photo.path)) {
    throw new RuleError(422, 'image_not_allowed');
  }
  try {
    await stat(join(deps.root, photo.path));
  } catch {
    throw new RuleError(422, 'image_file_missing');
  }

  return photo;
}

export async function enqueueVideo2(deps: RenderDeps, input: EnqueueInput): Promise<EnqueuedJob[]> {
  const { db } = deps;
  if (!UUID.test(input.productId)) throw new RuleError(404, 'product_not_found');
  const [product] = await db
    .select({ id: products.id, title: products.title, vitrineNumber: products.vitrineNumber })
    .from(products)
    .where(eq(products.id, input.productId));
  if (!product) throw new RuleError(404, 'product_not_found');

  const ls = (
    await db
      .select()
      .from(listings)
      .where(and(eq(listings.productId, product.id), isNotNull(listings.priceCents), isNotNull(listings.priceCheckedAt)))
      .orderBy(asc(listings.platform))
  ).filter((l) => l.priceCents !== null && l.priceCheckedAt !== null);
  if (ls.length === 0) throw new RuleError(422, 'price_not_checked');

  const photo = await fotoValidada(deps, product.id);

  // DE só quando maior que o POR (MARCA.md, regra 4).
  const priceKey = (l: (typeof ls)[number]) => {
    const de = l.originalPriceCents !== null && l.originalPriceCents > l.priceCents! ? l.originalPriceCents : null;
    return { priceCents: l.priceCents!, originalPriceCents: de };
  };
  const keys = ls.map(priceKey);
  const same = keys.every((k) => k.priceCents === keys[0]!.priceCents && k.originalPriceCents === keys[0]!.originalPriceCents);
  const groups = same ? [{ platform: null, rows: ls }] : ls.map((l) => ({ platform: l.platform, rows: [l] }));

  const hook = input.hook ?? DEFAULT_HOOK;
  const benefits = input.benefits ?? [];
  const out: EnqueuedJob[] = [];
  for (const g of groups) {
    const first = g.rows[0]!;
    const { priceCents, originalPriceCents } = priceKey(first);
    // Um vídeo para várias plataformas mostra a conferência mais antiga (a mais conservadora).
    const checkedAt = new Date(Math.min(...g.rows.map((l) => l.priceCheckedAt!.getTime())));
    const title = (g.platform ? first.title : (ls.find((l) => l.title)?.title ?? null)) ?? product.title;
    const props: JobInput = {
      title,
      hook,
      benefits,
      priceCents,
      originalPriceCents,
      checkedAt: checkedAt.toISOString(),
      vitrineNumber: product.vitrineNumber,
      script: input.script?.trim() || defaultScript({ hook, title, priceCents, originalPriceCents }),
      imagePath: photo.path,
    };
    const samePlatform = g.platform === null ? isNull(renderJobs.platform) : eq(renderJobs.platform, g.platform);
    const [open] = await db
      .select({ id: renderJobs.id, status: renderJobs.status })
      .from(renderJobs)
      .where(and(eq(renderJobs.productId, product.id), eq(renderJobs.kind, 'v2'), samePlatform, inArray(renderJobs.status, ['queued', 'running'])));
    if (open) {
      out.push({ id: open.id, platform: g.platform, status: open.status, reused: true });
      continue;
    }
    const [row] = await db
      .insert(renderJobs)
      .values({ productId: product.id, kind: 'v2', platform: g.platform, props })
      .returning({ id: renderJobs.id, status: renderJobs.status });
    out.push({ id: row!.id, platform: g.platform, status: row!.status, reused: false });
  }
  return out;
}

/** P15b: entrada do Story de oferta. Sem roteiro nem voz; preço conferido há ≤ `recheckMaxMin` ao enfileirar. */
export interface StoryJobInput {
  title: string;
  priceCents: number;
  originalPriceCents: number | null;
  /** ISO: hora do recheck usado no render (o vídeo não mostra; serve para conferir na hora de publicar). */
  checkedAt: string;
  vitrineNumber: number;
  imagePath: string;
  /** Item da agenda que vai publicar este story; null = prévia do 1º story (Telegram). */
  scheduleItemId: string | null;
}

/** Preço conferido há no máximo isto ao renderizar um story (regra do Core: 60 min). */
export const STORY_RECHECK_MAX_MIN = 60;

/**
 * P15b: enfileira o render do Story de oferta de um produto. Usa o 1º listing (a mesma ordem da agenda), que
 * precisa ter preço conferido há ≤ 60 min (quem chama faz o recheck antes). Um story por item da agenda:
 * pedir de novo com o job na fila devolve o mesmo.
 */
export async function enqueueStory(deps: RenderDeps, input: { productId: string; scheduleItemId: string | null }): Promise<EnqueuedJob> {
  const { db } = deps;
  const now = deps.now?.() ?? new Date();
  if (!UUID.test(input.productId)) throw new RuleError(404, 'product_not_found');
  const [product] = await db.select({ id: products.id, title: products.title, vitrineNumber: products.vitrineNumber }).from(products).where(eq(products.id, input.productId));
  if (!product) throw new RuleError(404, 'product_not_found');
  const [l] = await db.select().from(listings).where(eq(listings.productId, product.id)).orderBy(asc(listings.platform)).limit(1);
  if (!l || l.priceCents === null || l.priceCheckedAt === null) throw new RuleError(422, 'price_not_checked');
  if (now.getTime() - l.priceCheckedAt.getTime() > STORY_RECHECK_MAX_MIN * 60_000) throw new RuleError(409, 'preco_velho');
  const photo = await fotoValidada(deps, product.id);
  const mesmoItem = input.scheduleItemId === null ? sql`${renderJobs.props}->>'scheduleItemId' is null` : sql`${renderJobs.props}->>'scheduleItemId' = ${input.scheduleItemId}`;
  const [open] = await db
    .select({ id: renderJobs.id, status: renderJobs.status })
    .from(renderJobs)
    .where(and(eq(renderJobs.productId, product.id), eq(renderJobs.kind, 'story'), mesmoItem, inArray(renderJobs.status, ['queued', 'running'])));
  if (open) return { id: open.id, platform: null, status: open.status, reused: true };
  const props: StoryJobInput = {
    title: l.title ?? product.title,
    priceCents: l.priceCents,
    originalPriceCents: l.originalPriceCents !== null && l.originalPriceCents > l.priceCents ? l.originalPriceCents : null,
    checkedAt: l.priceCheckedAt.toISOString(),
    vitrineNumber: product.vitrineNumber,
    imagePath: photo.path,
    scheduleItemId: input.scheduleItemId,
  };
  const [row] = await db.insert(renderJobs).values({ productId: product.id, kind: 'story', platform: null, props }).returning({ id: renderJobs.id, status: renderJobs.status });
  return { id: row!.id, platform: null, status: row!.status, reused: false };
}

export interface ClaimedJob {
  id: string;
  /** P15b: `v2` (vídeo com voz) ou `story` (StoryOferta, sem voz). */
  kind: 'v2' | 'story';
  productId: string;
  platform: Platform | null;
  attempts: number;
  input: JobInput | StoryJobInput;
}

/** Pega o job mais antigo da fila, se nenhum estiver rodando. null = nada a fazer agora. */
export async function claimNext(deps: RenderDeps): Promise<ClaimedJob | null> {
  const now = deps.now?.() ?? new Date();
  const stale = new Date(now.getTime() - (deps.runningTimeoutMs ?? DEFAULT_RUNNING_TIMEOUT_MS));
  try {
    return await deps.db.transaction(async (tx) => {
      // Uma decisão de fila por vez (claims simultâneos esperam aqui).
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext('fuco.render_jobs'))`);
      await tx
        .update(renderJobs)
        .set({
          status: sql`case when ${renderJobs.attempts} >= ${MAX_ATTEMPTS} then 'failed' else 'queued' end`,
          error: 'timeout',
          finishedAt: sql`case when ${renderJobs.attempts} >= ${MAX_ATTEMPTS} then ${now.toISOString()}::timestamptz else null end`,
        })
        .where(and(eq(renderJobs.status, 'running'), lt(renderJobs.startedAt, stale)));
      // P15b: story com preço conferido há mais de 60 min não renderiza (a agenda pede outro depois de um recheck).
      await tx
        .update(renderJobs)
        .set({ status: 'failed', error: 'preco_velho', finishedAt: now })
        .where(
          and(
            eq(renderJobs.status, 'queued'),
            eq(renderJobs.kind, 'story'),
            sql`(${renderJobs.props}->>'checkedAt')::timestamptz < ${new Date(now.getTime() - STORY_RECHECK_MAX_MIN * 60_000).toISOString()}::timestamptz`,
          ),
        );
      const [running] = await tx.select({ id: renderJobs.id }).from(renderJobs).where(eq(renderJobs.status, 'running')).limit(1);
      if (running) return null;
      const [next] = await tx
        .select({ id: renderJobs.id })
        .from(renderJobs)
        .where(eq(renderJobs.status, 'queued'))
        .orderBy(asc(renderJobs.createdAt))
        .limit(1)
        .for('update', { skipLocked: true });
      if (!next) return null;
      const [row] = await tx
        .update(renderJobs)
        .set({ status: 'running', attempts: sql`${renderJobs.attempts} + 1`, startedAt: now, error: null })
        .where(eq(renderJobs.id, next.id))
        .returning();
      return { id: row!.id, kind: row!.kind, productId: row!.productId, platform: row!.platform, attempts: row!.attempts, input: row!.props as JobInput | StoryJobInput };
    });
  } catch (err) {
    // O índice único também barra dois "running" (defesa extra além da trava).
    if (isUniqueViolation(err, 'render_jobs_one_running_uq')) return null;
    throw err;
  }
}

async function runningJob(db: Db, id: string) {
  if (!UUID.test(id)) throw new RuleError(404, 'job_not_found');
  const [job] = await db.select().from(renderJobs).where(eq(renderJobs.id, id));
  if (!job) throw new RuleError(404, 'job_not_found');
  if (job.status !== 'running') throw new RuleError(409, 'job_not_running');
  return job;
}

async function sha256File(abs: string): Promise<string> {
  const h = createHash('sha256');
  for await (const chunk of createReadStream(abs)) h.update(chunk as Buffer);
  return h.digest('hex');
}

/** Limite de envio de vídeo do bot do Telegram. */
export const PREVIEW_MAX_BYTES = 50 * 1024 * 1024;

export interface CompleteInput {
  path: string;
  sha256: string;
  sizeBytes: number;
  durationMs: number;
  renderMs: number;
  /** Prévia 720p do mesmo render: produtos/<id>/video/<sha256>-720p.mp4, < 50 MB. */
  preview: { path: string; sha256: string; sizeBytes: number };
}

export async function completeJob(
  deps: RenderDeps,
  id: string,
  input: CompleteInput,
): Promise<{ mediaId: string; previewMediaId: string; creativeId: string }> {
  const job = await runningJob(deps.db, id);
  if (input.path !== `produtos/${job.productId}/video/${input.sha256}.mp4`) throw new RangeError('caminho do vídeo fora do padrão');
  if (input.preview.path !== `produtos/${job.productId}/video/${input.preview.sha256}-720p.mp4`) {
    throw new RangeError('caminho da prévia fora do padrão');
  }
  if (input.preview.sizeBytes >= PREVIEW_MAX_BYTES) throw new RangeError('prévia com 50 MB ou mais');
  const sameFile = async (rel: string, size: number, sha: string) => {
    try {
      const abs = join(deps.root, rel);
      return (await stat(abs)).size === size && (await sha256File(abs)) === sha;
    } catch {
      return false;
    }
  };
  if (!(await sameFile(input.path, input.sizeBytes, input.sha256))) throw new RuleError(422, 'video_file_missing');
  if (!(await sameFile(input.preview.path, input.preview.sizeBytes, input.preview.sha256))) {
    throw new RuleError(422, 'preview_file_missing');
  }
  const props = job.props as JobInput | StoryJobInput;
  const kind = job.kind;
  const now = deps.now?.() ?? new Date();
  return deps.db.transaction(async (tx) => {
    const live = and(eq(media.productId, job.productId), isNull(media.deletedAt), eq(media.sha256, input.sha256));
    let [m] = await tx.select({ id: media.id }).from(media).where(live);
    if (!m) {
      [m] = await tx
        .insert(media)
        .values({
          productId: job.productId,
          kind: 'video',
          path: input.path,
          sha256: input.sha256,
          origin: 'render',
          license: 'vídeo gerado (Remotion, licença gratuita)',
          mimeType: 'video/mp4',
          sizeBytes: input.sizeBytes,
          durationMs: input.durationMs,
        })
        .returning({ id: media.id });
    }
    const livePv = and(eq(media.productId, job.productId), isNull(media.deletedAt), eq(media.sha256, input.preview.sha256));
    let [pv] = await tx.select({ id: media.id }).from(media).where(livePv);
    if (!pv) {
      [pv] = await tx
        .insert(media)
        .values({
          productId: job.productId,
          kind: 'preview',
          path: input.preview.path,
          sha256: input.preview.sha256,
          origin: 'render',
          license: 'prévia 720p do vídeo gerado (Remotion + ffmpeg)',
          mimeType: 'video/mp4',
          sizeBytes: input.preview.sizeBytes,
          durationMs: input.durationMs,
        })
        .returning({ id: media.id });
    }
    // Mesmo vídeo (mesmo sha256) já virou criativo desta plataforma: reaproveita.
    const samePlatform = job.platform === null ? isNull(creatives.platform) : eq(creatives.platform, job.platform);
    let [c] = await tx
      .select({ id: creatives.id })
      .from(creatives)
      .where(and(eq(creatives.productId, job.productId), eq(creatives.kind, kind), eq(creatives.mediaId, m!.id), samePlatform));
    c ??= (
      await tx
        .insert(creatives)
        .values({
          productId: job.productId,
          kind,
          platform: job.platform,
          mediaId: m!.id,
          priceSnapshotCents: props.priceCents,
          status: 'ready',
        })
        .returning({ id: creatives.id })
    )[0];
    await tx
      .update(renderJobs)
      .set({ status: 'done', mediaId: m!.id, previewMediaId: pv!.id, creativeId: c!.id, renderMs: input.renderMs, finishedAt: now, error: null })
      .where(eq(renderJobs.id, job.id));
    return { mediaId: m!.id, previewMediaId: pv!.id, creativeId: c!.id };
  });
}

export async function failJob(deps: RenderDeps, id: string, reason: string): Promise<{ status: 'queued' | 'failed' }> {
  const job = await runningJob(deps.db, id);
  const status = job.attempts >= MAX_ATTEMPTS || PERMANENT.has(reason) ? 'failed' : 'queued';
  await deps.db
    .update(renderJobs)
    .set({ status, error: reason, finishedAt: status === 'failed' ? (deps.now?.() ?? new Date()) : null })
    .where(eq(renderJobs.id, job.id));
  return { status };
}

export async function getJob(db: Db, id: string) {
  if (!UUID.test(id)) throw new RuleError(404, 'job_not_found');
  const [job] = await db.select().from(renderJobs).where(eq(renderJobs.id, id));
  if (!job) throw new RuleError(404, 'job_not_found');
  const { props: _p, ...rest } = job;
  return rest;
}
