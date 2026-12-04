import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { eq } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { renderJobs } from '../db/schema.js';
import { RuleError } from '../errors.js';
import type { MediaDeps } from '../extract/media.js';
import { cleanMedia } from '../media/cleanup.js';
import { claimNext, completeJob, enqueueVideo2, failJob, getJob } from '../render/jobs.js';
import { requireAdmin, requireRenderer } from './v1.js';

const enqueueBody = z.object({
  productId: z.string().min(1),
  script: z.string().max(5000).optional(),
  hook: z.string().trim().min(1).max(40).optional(),
  benefits: z.array(z.string().trim().min(1).max(40)).max(3).optional(),
});
const idParam = z.object({ id: z.uuid() });
const completeBody = z.object({
  path: z.string().regex(/^produtos\/[0-9a-f-]{36}\/video\/[0-9a-f]{64}\.mp4$/),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  sizeBytes: z.number().int().positive(),
  durationMs: z.number().int().positive(),
  renderMs: z.number().int().nonnegative(),
  audioMediaId: z.string().nullable().optional(),
  preview: z.object({
    path: z.string().regex(/^produtos\/[0-9a-f-]{36}\/video\/[0-9a-f]{64}-720p\.mp4$/),
    sha256: z.string().regex(/^[0-9a-f]{64}$/),
    sizeBytes: z.number().int().positive().lt(50 * 1024 * 1024),
  }),
});
const cleanupBody = z.object({ dryRun: z.boolean().default(true) }).strict();
const failBody = z.object({ reason: z.string().regex(/^[a-z_]{1,64}$/) });

/**
 * Fila do vídeo 2 (P09).
 * - POST /v1/render-jobs {productId, script?, hook?, benefits?} → 201 {jobs} (200 se já estava na fila).
 * - GET  /v1/render-jobs/:id
 * - POST /v1/render-jobs/claim | /:id/complete | /:id/fail → admin ou RENDER_WORKER_KEY.
 */
export function registerRenderRoutes(
  app: FastifyInstance,
  db: Db,
  mediaDeps: MediaDeps | undefined,
  /** P15b: story de prévia (sem item da agenda) pronto → manda ao Telegram. Chamado sem esperar. */
  onStoryPrevia?: () => ((jobId: string) => Promise<void>) | undefined,
  now?: () => Date,
): void {
  const deps = () => {
    if (!mediaDeps) throw new RuleError(503, 'media_not_configured');
    return { db, root: mediaDeps.root, rules: mediaDeps.rules, ...(now ? { now } : {}) };
  };

  app.post('/v1/render-jobs', async (req, reply) => {
    const body = enqueueBody.parse(req.body);
    const jobs = await enqueueVideo2(deps(), body);
    req.log.info({ render: { type: 'render.enqueued', productId: body.productId, jobs: jobs.map((j) => j.id) } }, 'render.enqueued');
    return reply.code(jobs.every((j) => j.reused) ? 200 : 201).send({ jobs });
  });

  app.get('/v1/render-jobs/:id', async (req) => {
    const { id } = idParam.parse(req.params);
    return getJob(db, id);
  });

  app.post('/v1/render-jobs/claim', async (req, reply) => {
    requireRenderer(req.principal);
    const job = await claimNext(deps());
    if (!job) return reply.code(204).send();
    return job;
  });

  app.post('/v1/render-jobs/:id/complete', async (req) => {
    requireRenderer(req.principal);
    const { id } = idParam.parse(req.params);
    const { audioMediaId: _a, ...body } = completeBody.parse(req.body);
    const r = await completeJob(deps(), id, body);
    req.log.info({ render: { type: 'render.done', jobId: id, renderMs: body.renderMs, durationMs: body.durationMs } }, 'render.done');
    const [j] = await db.select({ kind: renderJobs.kind, props: renderJobs.props }).from(renderJobs).where(eq(renderJobs.id, id));
    const previa = onStoryPrevia?.();
    if (j?.kind === 'story' && (j.props as { scheduleItemId?: string | null }).scheduleItemId == null && previa) {
      void previa(id).catch((e) => req.log.warn({ render: { type: 'render.story_previa_falhou', jobId: id, err: e instanceof Error ? e.message : String(e) } }, 'render.story_previa_falhou'));
    }
    return { id, status: 'done', ...r };
  });

  app.post('/v1/render-jobs/:id/fail', async (req) => {
    requireRenderer(req.principal);
    const { id } = idParam.parse(req.params);
    const { reason } = failBody.parse(req.body);
    const r = await failJob(deps(), id, reason);
    req.log.warn({ render: { type: 'render.failed', jobId: id, reason, status: r.status } }, 'render.failed');
    return { id, ...r };
  });

  // Limpeza de mídia (P10b): só admin. Sem corpo = dry-run.
  app.post('/v1/media/cleanup', async (req) => {
    requireAdmin(req.principal);
    const { dryRun } = cleanupBody.parse(req.body ?? {});
    const r = await cleanMedia({ db, root: deps().root }, { dryRun });
    req.log.info({ media: { type: 'media.cleanup', dryRun, rows: r.rows.length, files: r.files.length, bytes: r.bytes } }, 'media.cleanup');
    return r;
  });
}
