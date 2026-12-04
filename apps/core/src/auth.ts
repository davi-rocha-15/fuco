import type { Platform } from '@fuco/shared';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Db } from './db/client.js';
import { findActiveEsteiraKey, sameKey } from './services/keys.js';

export type Principal = { role: 'admin' } | { role: 'esteira'; platform: Platform; keyId: string } | { role: 'render_worker' };

/** Rotas que a RENDER_WORKER_KEY alcança (P10b): a fila do vídeo e a narração. Nada mais, nem leitura. */
export const RENDER_WORKER_ROUTES = new Set([
  'POST /v1/render-jobs/claim',
  'POST /v1/render-jobs/:id/complete',
  'POST /v1/render-jobs/:id/fail',
  'POST /v1/tts',
  'POST /v1/tts/unload',
]);

declare module 'fastify' {
  interface FastifyRequest {
    principal: Principal;
  }
}

const BEARER = /^Bearer ([\x21-\x7e]{1,512})$/;

/**
 * Auth por `Authorization: Bearer <chave>`.
 * - ADMIN_KEY (env): Painel e n8n. Se vazia, ninguém entra como admin.
 * - RENDER_WORKER_KEY (env): só RENDER_WORKER_ROUTES (P10b). Se vazia, o worker não entra.
 * - esteira_keys: cada chave presa a uma plataforma (só o sha256 fica no banco).
 * A chave nunca vai para log nem para resposta.
 */
export function registerAuth(app: FastifyInstance, db: Db, adminKey: string | undefined, renderWorkerKey?: string | undefined): void {
  app.decorateRequest('principal', null as never);
  app.addHook('onRequest', async (req: FastifyRequest, reply: FastifyReply) => {
    if (!req.url.startsWith('/v1/')) return;
    const m = BEARER.exec(req.headers.authorization ?? '');
    if (!m) return reply.code(401).send({ reason: 'unauthorized' });
    const key = m[1]!;
    if (adminKey && sameKey(key, adminKey)) {
      req.principal = { role: 'admin' };
      return;
    }
    if (renderWorkerKey && sameKey(key, renderWorkerKey)) {
      if (!RENDER_WORKER_ROUTES.has(`${req.method} ${req.routeOptions.url ?? ''}`)) return reply.code(403).send({ reason: 'render_worker_only' });
      req.principal = { role: 'render_worker' };
      return;
    }
    const row = await findActiveEsteiraKey(db, key);
    if (!row) return reply.code(401).send({ reason: 'unauthorized' });
    req.principal = { role: 'esteira', platform: row.platform, keyId: row.id };
  });
}

/** A plataforma que a chave pode ver: todas (admin) ou só a dela. */
export function canAccessPlatform(p: Principal, platform: Platform): boolean {
  return p.role === 'admin' || (p.role === 'esteira' && p.platform === platform);
}

/** Plataformas visíveis: 'all' (admin), a da esteira, ou nenhuma (render-worker). */
export function platformScope(p: Principal): 'all' | Platform[] {
  return p.role === 'admin' ? 'all' : p.role === 'esteira' ? [p.platform] : [];
}
