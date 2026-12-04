import type { FastifyInstance } from 'fastify';
import { importarSchema, type AnimadosService } from '../animados/service.js';
import { RuleError } from '../errors.js';

/**
 * Vídeos animados (P27a). Só admin.
 * - POST /v1/animados       → importa 1 vídeo já copiado para o MEDIA_ROOT (201 novo; 200 = já importado, mesmo sha256)
 * - POST /v1/animados/lote  → junta os importados sem lote e manda UM pacote ao Telegram
 * - GET  /v1/animados       → lista
 */
export function registerAnimadosRoutes(app: FastifyInstance, svc: AnimadosService): void {
  app.post('/v1/animados', async (req, reply) => {
    if (req.principal.role !== 'admin') throw new RuleError(403, 'admin_only');
    const r = await svc.importar(importarSchema.parse(req.body));
    return reply.code(r.novo ? 201 : 200).send(r);
  });
  app.post('/v1/animados/lote', async (req, reply) => {
    if (req.principal.role !== 'admin') throw new RuleError(403, 'admin_only');
    const r = await svc.criarLote();
    return reply.code(r.id ? 201 : 200).send(r);
  });
  app.get('/v1/animados', async (req) => {
    if (req.principal.role !== 'admin') throw new RuleError(403, 'admin_only');
    return { animados: await svc.listar() };
  });
}
