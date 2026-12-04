import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { importarSchema, type AnimadosService } from '../animados/service.js';
import { RuleError } from '../errors.js';

/**
 * Vídeos animados (P27a). Só admin.
 * - POST /v1/animados       → importa 1 vídeo já copiado para o MEDIA_ROOT (201 novo; 200 = já importado, mesmo sha256)
 * - POST /v1/animados/lote  → junta os importados sem lote e manda UM pacote ao Telegram
 * - GET  /v1/animados       → lista
 * - GET  /v1/animados/insumos → P27c: produtos aprovados e vigentes com foto (a fábrica do ~/fuco-videos)
 * - POST /v1/animados/alerta  → P27c: aviso da fábrica no Telegram (1 por motivo por dia)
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
  app.get('/v1/animados/insumos', async (req) => {
    if (req.principal.role !== 'admin') throw new RuleError(403, 'admin_only');
    return svc.insumos();
  });
  app.post('/v1/animados/alerta', async (req) => {
    if (req.principal.role !== 'admin') throw new RuleError(403, 'admin_only');
    const b = z.object({ motivo: z.enum(['render_falhou', 'zero_videos', 'importar_falhou']), detalhe: z.string().max(2000).default('') }).parse(req.body);
    return { enviado: await svc.alertaFabrica(b.motivo, b.detalhe) };
  });
  app.get('/v1/animados', async (req) => {
    if (req.principal.role !== 'admin') throw new RuleError(403, 'admin_only');
    return { animados: await svc.listar() };
  });
}
