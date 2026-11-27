// Fixture do pacote de aprovação (P11): produto pronto para o Revisor, com prévia 720p registrada.
import { createHash, randomBytes } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { listings, media, renderJobs } from '../../src/db/schema.js';
import { FIX, newProduct, type TestCtx } from './app.js';

export const NOW = new Date('2026-11-26T22:00:00.000Z');
export const LINK = FIX.shopee[0]!;
export const IG = 'Borrifador de vidro para azeite. Tá por R$ 10,99, conferido hoje. Fuçô? Link na bio. #publi Feito com IA';
export const WA = `Borrifador de vidro para azeite. Tá por R$ 10,99. ${LINK} #publi`;

export interface Pronto {
  productId: string;
  listingId: string;
  previewMediaId: string;
}

/** Produto com listing (R$ 10,99, recheck há 30 min), legendas IG/WA, vídeo pronto e prévia. */
export async function produtoPronto(ctx: TestCtx, opts: { previewBytes?: number; previewPath?: string; captions?: boolean; title?: string } = {}): Promise<Pronto> {
  const productId = await newProduct(ctx, opts.title ?? 'Spray Borrifador Azeite Vinagre Vidro 100ml');
  const l = await ctx.post('/v1/listings', { productId, platform: 'shopee', affiliateUrl: LINK, linkSource: 'generated' });
  if (l.status !== 201) throw new Error(`listing: ${l.status}`);
  await ctx.db
    .update(listings)
    .set({ priceCents: 1099, originalPriceCents: null, priceCheckedAt: new Date(NOW.getTime() - 30 * 60_000) })
    .where(eq(listings.id, l.body.id));
  if (opts.captions !== false) {
    await ctx.post('/v1/captions', { productId, network: 'instagram', text: IG });
    await ctx.post('/v1/captions', { productId, network: 'whatsapp', text: WA });
  }
  const sha = createHash('sha256').update(randomBytes(8)).digest('hex');
  const [pv] = await ctx.db
    .insert(media)
    .values({
      productId,
      kind: 'preview',
      path: opts.previewPath ?? `produtos/${productId}/video/${sha}-720p.mp4`,
      sha256: sha,
      origin: 'render',
      mimeType: 'video/mp4',
      sizeBytes: opts.previewBytes ?? 1_000_000,
      durationMs: 30_000,
    })
    .returning({ id: media.id });
  await ctx.db.insert(renderJobs).values({
    productId,
    status: 'done',
    finishedAt: NOW,
    previewMediaId: pv!.id,
    props: {
      hook: 'TÁ BARATO, HEIN?',
      title: 'Spray Borrifador Azeite Vinagre Vidro 100ml',
      benefits: ['Vidro 100 ml'],
      script: 'Fucei e achei. Tá por R$ 10,99 na Shopee. Fuçô? Link na bio.',
      priceCents: 1099,
      originalPriceCents: null,
      checkedAt: NOW.toISOString(),
      vitrineNumber: 1,
      imagePath: 'x',
    },
  });
  return { productId, listingId: l.body.id, previewMediaId: pv!.id };
}
