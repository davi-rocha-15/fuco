import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { canAccessPlatform } from '../auth.js';
import type { Db } from '../db/client.js';
import { listings } from '../db/schema.js';
import { RuleError } from '../errors.js';
import type { MediaDeps } from '../extract/media.js';
import { extractListing, type ExtractLogEvent } from '../extract/shopee.js';
import type { Categorias } from '../integrations/shopee/categorias.js';
import type { ShopeeAdapter } from '../integrations/shopee/index.js';

const params = z.object({ listingId: z.uuid() });

/** POST /v1/extract/:listingId: dados e fotos do anúncio, só pela API (P07). */
export function registerExtractRoutes(
  app: FastifyInstance,
  db: Db,
  shopee: ShopeeAdapter | undefined,
  categorias: Categorias,
  media: MediaDeps | undefined,
): void {
  app.post('/v1/extract/:listingId', async (req) => {
    const { listingId } = params.parse(req.params);
    const [l] = await db.select({ platform: listings.platform }).from(listings).where(eq(listings.id, listingId));
    if (!l) throw new RuleError(404, 'listing_not_found');
    if (!canAccessPlatform(req.principal, l.platform)) throw new RuleError(403, 'forbidden_platform');
    if (l.platform !== 'shopee') throw new RuleError(422, 'extract_unsupported_platform');
    if (!shopee) throw new RuleError(503, 'shopee_not_configured');
    if (!media) throw new RuleError(503, 'media_not_configured');
    const log = (e: ExtractLogEvent) =>
      e.type === 'extract.media_failed' ? req.log.warn({ extract: e }, e.type) : req.log.info({ extract: e }, e.type);
    return extractListing({ db, source: shopee, categorias, media, log }, listingId);
  });
}
