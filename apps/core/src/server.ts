import type { LinkRules } from '@fuco/shared';
import Fastify, { type FastifyInstance, type FastifyServerOptions } from 'fastify';
import { ZodError } from 'zod';
import { registerAuth } from './auth.js';
import type { Db } from './db/client.js';
import { RuleError } from './errors.js';
import { registerV1 } from './routes/v1.js';

export interface ServerDeps {
  db?: Db;
  adminKey?: string | undefined;
  linkRules?: LinkRules;
  logger?: FastifyServerOptions['logger'];
}

/** Nada que possa ter chave ou senha vai para o log. */
const REDACT = ['req.headers.authorization', 'req.headers.cookie', 'headers.authorization'];

export function buildServer(deps: ServerDeps = {}): FastifyInstance {
  const logger =
    deps.logger === false
      ? false
      : { level: 'info', ...(typeof deps.logger === 'object' ? deps.logger : {}), redact: { paths: REDACT, censor: '[redigido]' } };
  // Logs em JSON (pino, embutido no Fastify).
  const app = Fastify({ logger });

  app.get('/health', async () => ({ status: 'ok' as const }));

  app.setErrorHandler((err, req, reply) => {
    if (err instanceof RuleError) {
      return reply.code(err.status).send(err.detail ? { reason: err.reason, message: err.detail } : { reason: err.reason });
    }
    if (err instanceof ZodError) {
      return reply.code(400).send({
        reason: 'invalid_body',
        issues: err.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
      });
    }
    const e = err as { statusCode?: number; message?: string };
    if (typeof e.statusCode === 'number' && e.statusCode >= 400 && e.statusCode < 500) {
      return reply.code(e.statusCode).send({ reason: 'bad_request', message: e.message });
    }
    req.log.error({ err }, 'erro interno');
    return reply.code(500).send({ reason: 'internal_error' });
  });

  if (deps.db) {
    if (!deps.linkRules) throw new Error('linkRules é obrigatório junto com db');
    registerAuth(app, deps.db, deps.adminKey);
    registerV1(app, deps.db, deps.linkRules);
  }

  return app;
}
