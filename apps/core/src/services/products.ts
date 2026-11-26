import { normalizeTitle, type Platform } from '@fuco/shared';
import { and, asc, desc, eq, gt, inArray, isNull, sql } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { approvalItems, approvalPackages, creatives, listings, media, products } from '../db/schema.js';
import { RuleError } from '../errors.js';

export const DUPLICATE_WINDOW_DAYS = 30;

export interface NewProduct {
  title: string;
  category: string;
  researchReason: string;
}

export type CreateProductResult =
  | { created: true; id: string; vitrineNumber: number }
  | { created: false; id: string; vitrineNumber: number; duplicateOf: string };

/**
 * Cria o produto, a menos que o mesmo título normalizado tenha sido trabalhado nos últimos 30 dias.
 * Nesse caso não cria outro: devolve o existente em `duplicateOf`.
 * O advisory lock por título evita duas criações simultâneas do mesmo produto.
 */
export async function createProduct(db: Db, input: NewProduct): Promise<CreateProductResult> {
  const normalized = normalizeTitle(input.title);
  if (normalized === '') throw new RuleError(422, 'empty_title');
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${'product:' + normalized}, 0))`);
    const [dup] = await tx
      .select({ id: products.id, vitrineNumber: products.vitrineNumber })
      .from(products)
      .where(
        and(
          eq(products.normalizedTitle, normalized),
          gt(products.lastWorkedAt, sql`now() - make_interval(days => ${DUPLICATE_WINDOW_DAYS})`),
        ),
      )
      .orderBy(desc(products.lastWorkedAt))
      .limit(1);
    if (dup) return { created: false, id: dup.id, vitrineNumber: dup.vitrineNumber, duplicateOf: dup.id };
    const [row] = await tx
      .insert(products)
      .values({ title: input.title.trim(), normalizedTitle: normalized, category: input.category.trim(), researchReason: input.researchReason.trim() })
      .returning({ id: products.id, vitrineNumber: products.vitrineNumber });
    return { created: true, ...row! };
  });
}

/** Produto com listings (filtrados pela plataforma da chave), mídia, criativos e o pacote mais recente. */
export async function getProduct(db: Db, id: string, platforms: readonly Platform[] | 'all') {
  const [p] = await db.select().from(products).where(eq(products.id, id));
  if (!p) throw new RuleError(404, 'product_not_found');

  const listingWhere =
    platforms === 'all'
      ? eq(listings.productId, id)
      : and(eq(listings.productId, id), inArray(listings.platform, [...platforms]));
  const [ls, ms, cs, [pkg]] = await Promise.all([
    db.select().from(listings).where(listingWhere).orderBy(asc(listings.platform)),
    db.select().from(media).where(and(eq(media.productId, id), isNull(media.deletedAt))).orderBy(asc(media.createdAt)),
    db.select().from(creatives).where(eq(creatives.productId, id)).orderBy(asc(creatives.createdAt)),
    db.select().from(approvalPackages).where(eq(approvalPackages.productId, id)).orderBy(desc(approvalPackages.version)).limit(1),
  ]);
  const items = pkg ? await db.select().from(approvalItems).where(eq(approvalItems.packageId, pkg.id)) : [];

  const { normalizedTitle: _n, ...product } = p;
  return {
    ...product,
    listings: ls,
    media: ms,
    creatives: cs,
    currentPackage: pkg ? { ...pkg, items } : null,
  };
}
