import { platformScope } from '../auth.js';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Db } from '../db/client.js';
import { NETWORKS } from '../db/schema.js';
import { reviewPackage, saveCaption, type Scope } from '../review/index.js';
import type { ReviewRules } from '../review/rules.js';

const captionBody = z.strictObject({
  productId: z.string().min(1),
  network: z.enum(NETWORKS),
  text: z.string().max(10_000),
});
const productParam = z.object({ productId: z.string().min(1) });

const scopeOf = (req: FastifyRequest): Scope => platformScope(req.principal);

/**
 * Revisor (P10). Qualquer chave válida; esteira só enxerga as próprias listings.
 * - POST /v1/captions {productId, network, text} → 201 {id, ok, problems} (problemas desta legenda).
 * - POST /v1/review/:productId → 200 {ok, problems} (pacote todo: listings, legendas, vídeos).
 */
export function registerReviewRoutes(app: FastifyInstance, db: Db, rules: ReviewRules, now: () => Date): void {
  const deps = { db, rules, now };
  app.post('/v1/captions', async (req, reply) => {
    const body = captionBody.parse(req.body);
    return reply.code(201).send(await saveCaption(deps, body, scopeOf(req)));
  });
  app.post('/v1/review/:productId', async (req) => {
    const { productId } = productParam.parse(req.params);
    return reviewPackage(deps, productId, scopeOf(req));
  });
}
