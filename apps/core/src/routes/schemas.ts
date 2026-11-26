import { normalizeTitle, PLATFORMS } from '@fuco/shared';
import { z } from 'zod';
import { LINK_SOURCES } from '../db/schema.js';

export const platform = z.enum(PLATFORMS as [string, ...string[]]).transform((p) => p as (typeof PLATFORMS)[number]);
export const uuidParam = z.object({ id: z.uuid() });
const cents = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const httpUrl = z
  .string()
  .trim()
  .max(2048)
  .refine((s) => {
    try {
      return ['http:', 'https:'].includes(new URL(s).protocol);
    } catch {
      return false;
    }
  }, 'precisa ser uma URL http(s)');

export const newProductBody = z.strictObject({
  title: z.string().max(300).refine((t) => normalizeTitle(t) !== '', 'título vazio'),
  category: z.string().trim().min(1).max(100),
  researchReason: z.string().trim().min(1).max(2000),
});

export const newListingBody = z.strictObject({
  productId: z.uuid(),
  platform: platform.optional(),
  sourceUrl: httpUrl.nullable().optional(),
  // O conteúdo do link é checado pelo validateAffiliateLink (422 com o motivo), não aqui.
  affiliateUrl: z.string().max(2048),
  linkSource: z.enum(LINK_SOURCES),
});

export const priceBody = z.strictObject({
  priceCents: cents,
  originalPriceCents: cents.nullable(),
});

export const listQuery = z.strictObject({ platform: platform.optional() });

export const newKeyBody = z.strictObject({ platform, name: z.string().trim().min(1).max(100) });
