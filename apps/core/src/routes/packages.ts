import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { ApprovalService, DecideOutcome } from '../approval/service.js';
import { DECISIONS } from '../approval/service.js';
import { CREATIVE_REQUEST_STATUSES } from '../db/schema.js';
import { RuleError } from '../errors.js';

const openBody = z.strictObject({ productId: z.string().min(1) });
const idParam = z.object({ id: z.string().min(1) });
const decisionBody = z.strictObject({
  version: z.number().int().min(1),
  decision: z.enum(DECISIONS),
  comment: z.string().max(1000).optional(),
});

/** Resposta HTTP de um resultado de decisão (a mesma tabela vale para o Painel, P17). */
export function decisionReply(r: DecideOutcome): { code: number; body: Record<string, unknown> } {
  switch (r.outcome) {
    case 'applied':
    case 'already':
      return { code: 200, body: { outcome: r.outcome, status: r.status } };
    case 'stale':
      return { code: 409, body: { reason: 'stale_package', message: 'pacote desatualizado' } };
    case 'expired':
      return { code: 409, body: { reason: 'expired', message: 'pacote expirado' } };
    case 'price_changed':
      return { code: 409, body: { reason: 'price_changed', message: 'preço mudou, reaprove', changes: r.changes } };
    case 'review_failed':
      return { code: 422, body: { reason: 'review_failed', problems: r.problems } };
  }
}

/**
 * Pacote de aprovação (P11), só admin (Painel e n8n).
 * - POST /v1/packages {productId} → 201 {id, version, status, expiresAt}. Só abre com revisão ok e prévia pronta.
 * - GET /v1/packages/:id
 * - POST /v1/packages/:id/decision {version, decision: approve|reject|regenerate, comment?}
 * - GET /v1/creative-requests[?status=open|done|cancelled|all] → {requests} (pedidos de "Pedir outro"; padrão: abertos)
 */
export function registerPackageRoutes(app: FastifyInstance, svc: ApprovalService): void {
  // P11b: pedidos de novo criativo ("Pedir outro"), qualquer chave lê (P12/P13 consomem). Padrão: só os abertos.
  app.get('/v1/creative-requests', async (req) => {
    const { status } = z.object({ status: z.enum([...CREATIVE_REQUEST_STATUSES, 'all']).default('open') }).parse(req.query);
    return { requests: await svc.listRequests(status === 'all' ? undefined : status) };
  });
  app.addHook('preHandler', async (req) => {
    if (req.url.startsWith('/v1/packages') && req.principal.role !== 'admin') throw new RuleError(403, 'admin_only');
  });
  app.post('/v1/packages', async (req, reply) => reply.code(201).send(await svc.open(openBody.parse(req.body).productId)));
  app.get('/v1/packages/:id', async (req) => {
    const p = await svc.get(idParam.parse(req.params).id);
    return { id: p.id, productId: p.productId, version: p.version, status: p.status, expiresAt: p.expiresAt, sentAt: p.sentAt, sendError: p.sendError };
  });
  app.post('/v1/packages/:id/decision', async (req, reply) => {
    const { id } = idParam.parse(req.params);
    const body = decisionBody.parse(req.body);
    const r = await svc.decide(id, { ...body, via: 'api' });
    const { code, body: out } = decisionReply(r);
    return reply.code(code).send(out);
  });
}
