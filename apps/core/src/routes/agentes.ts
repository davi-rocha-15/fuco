import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { RuleError } from '../errors.js';
import type { AgentesService } from '../agentes/service.js';
import type { LlmGateway } from '../llm/gateway.js';

const agentName = z.string().regex(/^[a-z][a-z0-9_-]{1,40}$/);
const selecionarBody = z.strictObject({ itemIds: z.array(z.string().regex(/^\d{1,19}$/)).max(50).optional() });
const despertarBody = z.strictObject({ agent: agentName });
const encerrarBody = z.strictObject({ wakeId: z.uuid(), requests: z.number().int().min(0).max(1000) });
const reservaBody = z.strictObject({ max: z.number().int().min(1).max(50).optional() });
const completeBody = z.strictObject({ agent: agentName, prompt: z.string().min(1).max(8000) });

/**
 * Agentes (P12). Chave de admin ou da esteira da Shopee (é a que o agente do Paperclip recebe).
 * - GET  /v1/agentes/status                      → limites, candidatos de hoje, despertares
 * - POST /v1/agentes/buscar                      → busca determinística na Shopee; as escolhidas ficam `proposed`
 * - POST /v1/agentes/busca-agendada            → P13c: a busca agendada agora (cota do Groq + busca + confirmação pelo Groq)
 * - GET  /v1/agentes/propostas                   → o que o agente vai confirmar
 * - POST /v1/agentes/selecionar {itemIds?}       → o agente confirma (sem itemIds = todas)
 * - POST /v1/agentes/despertar {agent}           → reserva a cota do Gemini; recusa acima de 2 por dia ou de 14 requisições
 * - POST /v1/agentes/encerrar {wakeId, requests} → o que o agente gastou de fato
 * - POST /v1/agentes/preparar                    → dá um passo no preparo e nos pedidos de "Pedir outro"
 * - POST /v1/agentes/reserva {max?}             → se o agente não confirmou, o Core decide (Groq de reserva)
 * - POST /v1/agentes/resumo                      → resumo diário dos aprovados automáticos
 * - POST /v1/llm/complete {agent, prompt}        → LLM pelo contador (Gemini; Groq de reserva)
 */
export function registerAgentesRoutes(app: FastifyInstance, svc: AgentesService, gateway: LlmGateway | undefined): void {
  app.addHook('preHandler', async (req) => {
    if (!req.url.startsWith('/v1/agentes') && !req.url.startsWith('/v1/llm/complete')) return;
    const p = req.principal;
    if (p.role === 'admin' || (p.role === 'esteira' && p.platform === 'shopee')) return;
    throw new RuleError(403, 'forbidden');
  });

  app.get('/v1/agentes/status', async () => svc.status());
  app.post('/v1/agentes/buscar', async () => svc.buscar());
  app.post('/v1/agentes/busca-agendada', async () => svc.buscaAgendada());
  app.get('/v1/agentes/propostas', async () => ({
    propostas: (await svc.propostas()).map((c) => ({ itemId: c.itemId, title: c.title, aba: c.aba, shopId: c.shopId, priceCents: c.priceCents, sales: c.sales })),
  }));
  app.post('/v1/agentes/selecionar', async (req) => svc.selecionarPropostas(selecionarBody.parse(req.body ?? {}).itemIds));
  app.post('/v1/agentes/despertar', async (req, reply) => {
    const r = await svc.despertar(despertarBody.parse(req.body).agent);
    return reply.code(r.allowed ? 200 : 429).send(r);
  });
  app.post('/v1/agentes/encerrar', async (req) => {
    const b = encerrarBody.parse(req.body);
    return svc.encerrar(b.wakeId, b.requests);
  });
  app.post('/v1/agentes/preparar', async () => ({ preparo: await svc.preparar(), pedidos: await svc.processarPedidos() }));
  app.post('/v1/agentes/reserva', async (req) => svc.confirmarPelaReserva(reservaBody.parse(req.body ?? {}).max));
  app.post('/v1/agentes/resumo', async () => svc.resumoDiario());
  app.post('/v1/llm/complete', async (req, reply) => {
    if (!gateway) throw new RuleError(503, 'llm_not_configured');
    const b = completeBody.parse(req.body);
    const r = await gateway.complete(b);
    return reply.code(r.ok ? 200 : 503).send(r);
  });
}
