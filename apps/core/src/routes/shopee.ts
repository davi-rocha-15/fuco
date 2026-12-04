import type { LinkRules } from '@fuco/shared';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { canAccessPlatform } from '../auth.js';
import type { Db } from '../db/client.js';
import { RuleError } from '../errors.js';
import { resolveAba, type Categorias } from '../integrations/shopee/categorias.js';
import type { ShopeeAdapter } from '../integrations/shopee/index.js';
import { createShopeeListing, publicOffer } from '../services/shopee-listings.js';

const offersQuery = z
  .strictObject({
    aba: z.string().max(50).optional(),
    productCatId: z.coerce.number().int().positive().optional(),
    sortBy: z.enum(['sales', 'commission']),
    limit: z.coerce.number().int().min(1).max(250),
  })
  .refine((q) => !(q.aba && q.productCatId !== undefined), 'use aba ou productCatId, não os dois');

const listingBody = z.strictObject({
  productId: z.uuid(),
  itemId: z.string().regex(/^[1-9]\d{0,18}$/),
});

export function registerShopeeRoutes(
  app: FastifyInstance,
  db: Db,
  rules: LinkRules,
  shopee: ShopeeAdapter | undefined,
  categorias: Categorias,
): void {
  const guard = (req: FastifyRequest): ShopeeAdapter => {
    if (!canAccessPlatform(req.principal, 'shopee')) throw new RuleError(403, 'forbidden_platform');
    if (!shopee) throw new RuleError(503, 'shopee_not_configured');
    return shopee;
  };

  app.get('/v1/shopee/categorias', async (req) => {
    if (!canAccessPlatform(req.principal, 'shopee')) throw new RuleError(403, 'forbidden_platform');
    return {
      abas: categorias.abas.map((a) => ({
        slug: a.slug,
        nome: a.nome,
        productCatId: a.shopee.productCatId,
        status: a.shopee.status,
      })),
    };
  });

  app.get('/v1/shopee/offers', async (req) => {
    const q = offersQuery.parse(req.query);
    const s = guard(req);
    const aba = q.aba === undefined ? null : resolveAba(categorias, q.aba);
    const productCatId = aba ? aba.productCatId : q.productCatId;
    const offers = await s.searchOffers({
      sortBy: q.sortBy,
      limit: q.limit,
      ...(productCatId === undefined ? {} : { productCatId }),
    });
    return { aba, offers: offers.map(publicOffer) };
  });

  app.post('/v1/shopee/listings', async (req, reply) => {
    const body = listingBody.parse(req.body);
    const s = guard(req);
    return reply.code(201).send(await createShopeeListing(db, rules, s, body));
  });
}
