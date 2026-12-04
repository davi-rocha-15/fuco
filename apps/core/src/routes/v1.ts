import type { LinkRules, Platform } from '@fuco/shared';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { canAccessPlatform, platformScope, type Principal } from '../auth.js';
import type { Db } from '../db/client.js';
import { RuleError } from '../errors.js';
import { createEsteiraKey, listEsteiraKeys, revokeEsteiraKey } from '../services/keys.js';
import { createListing, getListing, listListings, updatePrice } from '../services/listings.js';
import { createProduct, getProduct } from '../services/products.js';
import { listQuery, newKeyBody, newListingBody, newProductBody, priceBody, uuidParam } from './schemas.js';

export function requireAdmin(p: Principal): void {
  if (p.role !== 'admin') throw new RuleError(403, 'admin_only');
}

/** Admin ou a chave do render-worker (a auth já limitou o worker às rotas dele). */
export function requireRenderer(p: Principal): void {
  if (p.role !== 'admin' && p.role !== 'render_worker') throw new RuleError(403, 'admin_only');
}

function requirePlatform(p: Principal, platform: Platform): void {
  if (!canAccessPlatform(p, platform)) throw new RuleError(403, 'forbidden_platform');
}

export function registerV1(app: FastifyInstance, db: Db, rules: LinkRules): void {
  const principal = (req: FastifyRequest) => req.principal;

  app.get('/v1/me', async (req) => {
    const p = principal(req);
    return p.role === 'esteira' ? { role: 'esteira', platform: p.platform } : { role: p.role };
  });

  // --- produtos (qualquer chave válida: produto não pertence a uma plataforma) ---
  app.post('/v1/products', async (req, reply) => {
    const body = newProductBody.parse(req.body);
    const r = await createProduct(db, body);
    if (r.created) return reply.code(201).send({ id: r.id, vitrineNumber: r.vitrineNumber });
    return reply.code(200).send({ id: r.id, vitrineNumber: r.vitrineNumber, duplicateOf: r.duplicateOf });
  });

  app.get('/v1/products/:id', async (req) => {
    const { id } = uuidParam.parse(req.params);
    const p = principal(req);
    return getProduct(db, id, platformScope(p));
  });

  // --- listings (chave de esteira: só a própria plataforma) ---
  app.post('/v1/listings', async (req, reply) => {
    const body = newListingBody.parse(req.body);
    const p = principal(req);
    let platform: Platform;
    if (p.role === 'esteira') {
      if (body.platform !== undefined && body.platform !== p.platform) throw new RuleError(403, 'forbidden_platform');
      platform = p.platform;
    } else {
      if (body.platform === undefined) {
        return reply.code(400).send({ reason: 'invalid_body', message: 'admin precisa informar platform' });
      }
      platform = body.platform;
    }
    const row = await createListing(db, rules, {
      productId: body.productId,
      platform,
      sourceUrl: body.sourceUrl ?? null,
      affiliateUrl: body.affiliateUrl,
      linkSource: body.linkSource,
    });
    return reply.code(201).send(row);
  });

  app.get('/v1/listings', async (req) => {
    const q = listQuery.parse(req.query);
    const p = principal(req);
    let platform = q.platform;
    if (p.role === 'esteira') {
      if (platform !== undefined) requirePlatform(p, platform);
      platform = p.platform;
    }
    return { listings: await listListings(db, platform) };
  });

  app.get('/v1/listings/:id', async (req) => {
    const { id } = uuidParam.parse(req.params);
    const row = await getListing(db, id);
    requirePlatform(principal(req), row.platform);
    return row;
  });

  app.patch('/v1/listings/:id/price', async (req) => {
    const { id } = uuidParam.parse(req.params);
    const body = priceBody.parse(req.body);
    const p = principal(req);
    return updatePrice(db, id, (pl) => canAccessPlatform(p, pl), body);
  });

  // --- chaves de esteira (só admin) ---
  app.post('/v1/esteira-keys', async (req, reply) => {
    requireAdmin(principal(req));
    const body = newKeyBody.parse(req.body);
    return reply.code(201).send(await createEsteiraKey(db, body.platform, body.name));
  });

  app.get('/v1/esteira-keys', async (req) => {
    requireAdmin(principal(req));
    return { keys: await listEsteiraKeys(db) };
  });

  app.post('/v1/esteira-keys/:id/revoke', async (req) => {
    requireAdmin(principal(req));
    const { id } = uuidParam.parse(req.params);
    if (!(await revokeEsteiraKey(db, id))) throw new RuleError(404, 'key_not_found');
    return { id, revoked: true };
  });
}
