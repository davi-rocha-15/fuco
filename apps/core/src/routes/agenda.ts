import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { proximoDia } from '../agenda/config.js';
import type { AgendaService } from '../agenda/service.js';
import { RuleError } from '../errors.js';
import { CHANNELS } from '../db/schema.js';

const query = z.object({ dia: z.union([z.enum(['hoje', 'amanha']), z.string().regex(/^\d{4}-\d{2}-\d{2}$/)]).default('hoje') });

/**
 * Agenda de publicações (P13).
 * - GET  /v1/agenda?dia=hoje|amanha|AAAA-MM-DD → {dia, canais (ligados), itens} (qualquer chave lê)
 * - POST /v1/agenda/despachar                  → confere os itens vencidos agora (só admin; o Core já faz sozinho)
 * - POST /v1/agenda/agora {canal}           → P27b: publica já o próximo item do canal (só admin)
 * - POST /v1/agenda/planejar                   → P13c: roda o planejador por canal agora (só admin; o Core faz de hora em hora)
 */
export function registerAgendaRoutes(app: FastifyInstance, svc: AgendaService): void {
  app.get('/v1/agenda', async (req) => {
    const { dia } = query.parse(req.query);
    const hoje = svc.hoje();
    return svc.agendaDoDia(dia === 'hoje' ? hoje : dia === 'amanha' ? proximoDia(hoje) : dia);
  });
  app.post('/v1/agenda/despachar', async (req) => {
    if (req.principal.role !== 'admin') throw new RuleError(403, 'admin_only');
    return svc.despachar();
  });
  app.post('/v1/agenda/agora', async (req) => {
    if (req.principal.role !== 'admin') throw new RuleError(403, 'admin_only');
    const { canal } = z.object({ canal: z.enum(CHANNELS) }).parse(req.body);
    return svc.publicarAgora(canal);
  });
  app.post('/v1/agenda/planejar', async (req) => {
    if (req.principal.role !== 'admin') throw new RuleError(403, 'admin_only');
    return svc.planejarCanais();
  });
}
