// P29: cliques da vitrine (/ir/<nº>/<loja>, gravados no D1) → tabela `clicks` do Core, ligada ao listing da loja.
// A cada sincronização: lê até 5000 do D1, grava aqui (id do D1 como external_id: rodar de novo não duplica) e só
// então apaga do D1 os já importados. Clique de produto que não está mais no Core é descartado (contado no log).
import { and, eq, inArray } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { clicks, listings, products } from '../db/schema.js';
import type { D1Client } from './d1.js';

type Row = { id: number; product_number: number; platform: string; clicked_at: string };

export async function importarCliques(db: Db, d1: Pick<D1Client, 'query' | 'batch'>): Promise<{ importados: number; descartados: number }> {
  const rows = await d1.query<Row>({ sql: 'SELECT id, product_number, platform, clicked_at FROM clicks ORDER BY id LIMIT 5000' });
  if (rows.length === 0) return { importados: 0, descartados: 0 };
  const nums = [...new Set(rows.map((r) => Number(r.product_number)))];
  const ls = await db
    .select({ id: listings.id, platform: listings.platform, n: products.vitrineNumber })
    .from(listings)
    .innerJoin(products, eq(products.id, listings.productId))
    .where(and(inArray(products.vitrineNumber, nums), inArray(listings.platform, ['shopee', 'ml'])));
  const de = new Map(ls.map((l) => [`${l.n}:${l.platform}`, l.id]));
  const valores = rows.flatMap((r) => {
    const listingId = de.get(`${r.product_number}:${r.platform}`);
    const at = new Date(r.clicked_at);
    return listingId && !Number.isNaN(at.getTime()) ? [{ listingId, clickedAt: at, externalId: `d1:${r.id}` }] : [];
  });
  if (valores.length > 0) await db.insert(clicks).values(valores).onConflictDoNothing();
  const max = Math.max(...rows.map((r) => Number(r.id)));
  if (!Number.isSafeInteger(max)) throw new RangeError('id de clique inválido');
  await d1.batch([{ sql: `DELETE FROM clicks WHERE id <= ${max}` }]);
  return { importados: valores.length, descartados: rows.length - valores.length };
}
