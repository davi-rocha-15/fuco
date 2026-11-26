import type { Platform } from '@fuco/shared';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Db } from './db/client.js';
import { findActiveEsteiraKey, sameKey } from './services/keys.js';

export type Principal = { role: 'admin' } | { role: 'esteira'; platform: Platform; keyId: string };

declare module 'fastify' {
  interface FastifyRequest {
    principal: Principal;
  }
}

const BEARER = /^Bearer ([\x21-\x7e]{1,512})$/;

/**
 * Auth por `Authorization: Bearer <chave>`.
 * - ADMIN_KEY (env): Painel e n8n. Se vazia, ninguém entra como admin.
 * - esteira_keys: cada chave presa a uma plataforma (só o sha256 fica no banco).
 * A chave nunca vai para log nem para resposta.
 */
export function registerAuth(app: FastifyInstance, db: Db, adminKey: string | undefined): void {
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
    const row = await findActiveEsteiraKey(db, key);
    if (!row) return reply.code(401).send({ reason: 'unauthorized' });
    req.principal = { role: 'esteira', platform: row.platform, keyId: row.id };
  });
}

/** A plataforma que a chave pode ver: todas (admin) ou só a dela. */
export function canAccessPlatform(p: Principal, platform: Platform): boolean {
  return p.role === 'admin' || p.platform === platform;
}
