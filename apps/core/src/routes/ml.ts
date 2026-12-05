import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { ML_LINK_STATUSES } from '../db/schema.js';
import { RuleError } from '../errors.js';
import type { MlLinksService } from '../integrations/ml/fallback.js';
import type { MlLinker } from '../integrations/ml/linker.js';

/**
 * Link de afiliado do ML (P29). Só admin.
 * - POST /v1/ml/links {productId, sourceUrl}  → pede o link (idempotente: 1 pedido aberto por produto)
 * - GET  /v1/ml/links?status=                → lista
 * - POST /v1/ml/links/processar              → roda um lote agora (o Core também roda de 10 em 10 min)
 * - POST /v1/ml/links/:id/manual {url}       → o link feito à mão (id ou os 8 primeiros caracteres)
 * - POST /v1/ml/login/iniciar | /fim         → abre/fecha o navegador do portal por VNC (só LAN); no fim, com a
 *   sessão ok, os pedidos que pararam por sessão voltam à fila
 */
export function registerMlRoutes(app: FastifyInstance, svc: MlLinksService, linker: MlLinker | null): void {
  const admin = (req: { principal: { role: string } }) => {
    if (req.principal.role !== 'admin') throw new RuleError(403, 'admin_only');
  };
  const semLinker = () => new RuleError(503, 'ml_linker_off', 'robô do portal desligado (flag ml_linker) ou ML_LINKER_URL/ML_LINKER_KEY ausentes');
  app.post('/v1/ml/links', async (req, reply) => {
    admin(req);
    const b = z.object({ productId: z.uuid(), sourceUrl: z.string().min(1).max(2000) }).parse(req.body);
    return reply.code(201).send(await svc.pedir(b.productId, b.sourceUrl));
  });
  app.get('/v1/ml/links', async (req) => {
    admin(req);
    const q = z.object({ status: z.enum(ML_LINK_STATUSES).optional() }).parse(req.query);
    return { links: await svc.listar(q.status) };
  });
  app.post('/v1/ml/links/processar', async (req) => {
    admin(req);
    if (!linker || !(await svc.ligado())) throw semLinker();
    return svc.processar();
  });
  app.post('/v1/ml/links/:id/manual', async (req) => {
    admin(req);
    const { id } = z.object({ id: z.string().min(8).max(36) }).parse(req.params);
    const b = z.object({ url: z.string().min(1).max(500) }).parse(req.body);
    return svc.manual(id, b.url);
  });
  app.post('/v1/ml/login/iniciar', async (req) => {
    admin(req);
    if (!linker || !(await svc.ligado())) throw semLinker();
    return linker.loginIniciar();
  });
  app.post('/v1/ml/login/fim', async (req) => {
    admin(req);
    if (!linker || !(await svc.ligado())) throw semLinker();
    const r = (await linker.loginFim()) as { sessao?: string };
    return { ...r, voltaramAFila: await svc.depoisDoLogin(r.sessao === 'ok') };
  });
}
