import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Alert } from '../alerts.js';
import { RuleError } from '../errors.js';
import { readLatestTrends } from '../tendencias/read.js';

const alertaBody = z.object({
  kind: z.string().min(1).max(100),
  message: z.string().min(1).max(1000),
  dedupeKey: z.string().min(1).max(200),
});

/**
 * Tendências (P21) e alertas de jobs do host.
 * - GET /v1/tendencias  → {semana, markdown} do arquivo mais recente (≤ 14 dias); senão 404 sem_tendencias. Qualquer chave lê.
 * - POST /v1/alerts     → {kind, message, dedupeKey}: aviso no Telegram, 1 vez por dedupeKey. Só admin.
 */
export function registerTendenciasRoutes(app: FastifyInstance, deps: { dir: string | undefined; now: () => Date; alert: Alert }): void {
  app.get('/v1/tendencias', async () => {
    const t = readLatestTrends(deps.now(), deps.dir);
    if (!t) throw new RuleError(404, 'sem_tendencias');
    return t;
  });
  app.post('/v1/alerts', async (req) => {
    if (req.principal.role !== 'admin') throw new RuleError(403, 'admin_only');
    const b = alertaBody.parse(req.body);
    return { enviado: await deps.alert(b.kind, b.message, b.dedupeKey) };
  });
}
