import type { Platform } from '@fuco/shared';
import { desc, eq } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { budgetMonths, revenueEntries, REVENUE_SOURCES, REVENUE_STATUSES } from '../db/schema.js';
import { isUniqueViolation, RuleError } from '../errors.js';

export interface NewRevenue {
  platform: Platform;
  /** `YYYY-MM`: o mês a que a comissão pertence. */
  month: string;
  amountCents: number;
  /** `reversed` = estorno (desconta do teto do mês seguinte). */
  status: (typeof REVENUE_STATUSES)[number];
  source: (typeof REVENUE_SOURCES)[number];
  externalId: string | null;
}

type Row = typeof revenueEntries.$inferSelect;
const view = (r: Row) => ({ ...r, month: r.month.slice(0, 7) });

export async function addRevenue(db: Db, input: NewRevenue) {
  const month = `${input.month}-01`;
  try {
    return await db.transaction(async (tx) => {
      await tx.insert(budgetMonths).values({ month }).onConflictDoNothing();
      const [row] = await tx
        .insert(revenueEntries)
        .values({ ...input, month })
        .returning();
      return view(row!);
    });
  } catch (err) {
    if (isUniqueViolation(err, 'revenue_entries_external_uq')) throw new RuleError(409, 'revenue_exists');
    throw err;
  }
}

export async function listRevenue(db: Db, month: string) {
  const rows = await db
    .select()
    .from(revenueEntries)
    .where(eq(revenueEntries.month, `${month}-01`))
    .orderBy(desc(revenueEntries.createdAt));
  return rows.map(view);
}
