// P20: coleta diária das conversões da Shopee → tabela `conversions` e receita do teto.
// - pending: só na tabela (não entra no teto).
// - confirmed: revenue_entries `confirmed` com a comissão LÍQUIDA (netCommission), no mês da conclusão (America/Bahia).
// - estorno: queda da comissão líquida depois de confirmada (reembolso) ou cancelamento depois de confirmada →
//   revenue_entries `reversed` da diferença, no mês em que apareceu (desconta do teto do mês seguinte, P05).
// - atribuição: subId da publicação no utmContent → publicationId; itemId de um listing → listingId (veio pela vitrine).
// ⚠️ Nenhum pedido real conferido ainda: a 1ª conversão manda um alerta para conferir campo e formato no painel da Shopee.
import { and, count, eq, inArray, like, or } from 'drizzle-orm';
import type { Alert } from '../alerts.js';
import type { Db } from '../db/client.js';
import { conversions, listings, publications, revenueEntries, budgetMonths } from '../db/schema.js';
import type { ConversionRow } from '../integrations/shopee/conversions.js';
import { bahiaMonth } from '../time.js';
import { publicacaoDoUtm } from './attribution.js';

export interface SyncResult {
  lidas: number;
  novas: number;
  confirmadas: number;
  estornos: number;
}

const externalId = (c: ConversionRow) => `shopee-conv-${c.conversionId}`;

export async function syncConversions(deps: {
  db: Db;
  fetch: (range: { start: number; end: number }) => Promise<ConversionRow[]>;
  now: () => Date;
  alert: Alert;
  diasJanela: number;
}): Promise<SyncResult> {
  const { db } = deps;
  const now = deps.now();
  const end = Math.floor(now.getTime() / 1000);
  const rows = await deps.fetch({ start: end - deps.diasJanela * 86_400, end });
  const r: SyncResult = { lidas: rows.length, novas: 0, confirmadas: 0, estornos: 0 };
  if (rows.length === 0) return r;
  const [antes] = await db.select({ n: count() }).from(conversions);

  // Atribuição em lote.
  const pubIds = [...new Set(rows.map((c) => publicacaoDoUtm(c.utmContent)).filter((x): x is string => x !== null))];
  const pubsExistentes = new Set(pubIds.length ? (await db.select({ id: publications.id }).from(publications).where(inArray(publications.id, pubIds))).map((p) => p.id) : []);
  const itemIds = [...new Set(rows.flatMap((c) => c.itemIds))].filter((x) => /^\d{1,19}$/.test(x));
  const ls = itemIds.length
    ? await db.select({ id: listings.id, sourceUrl: listings.sourceUrl }).from(listings).where(and(eq(listings.platform, 'shopee'), or(...itemIds.map((i) => like(listings.sourceUrl, `%/${i}`)))))
    : [];
  const listingDoItem = new Map<string, string>();
  for (const l of ls) {
    const m = /\/(\d+)$/.exec(l.sourceUrl ?? '');
    if (m) listingDoItem.set(m[1]!, l.id);
  }

  for (const c of rows) {
    const pid = publicacaoDoUtm(c.utmContent);
    const publicationId = pid && pubsExistentes.has(pid) ? pid : null;
    const listingId = c.itemIds.map((i) => listingDoItem.get(i)).find(Boolean) ?? null;
    await db.transaction(async (tx) => {
      const [atual] = await tx.select().from(conversions).where(and(eq(conversions.platform, 'shopee'), eq(conversions.externalId, externalId(c)))).for('update');
      if (!atual) r.novas++;
      let confirmedCents = atual?.confirmedCents ?? 0;
      let reversedCents = atual?.reversedCents ?? 0;
      // 1ª confirmação: lança a comissão líquida como receita confirmada.
      if (c.status === 'confirmed' && confirmedCents === 0 && c.netCents > 0) {
        const month = bahiaMonth(c.completedAt ?? now);
        await tx.insert(budgetMonths).values({ month }).onConflictDoNothing();
        await tx.insert(revenueEntries).values({ platform: 'shopee', month, amountCents: c.netCents, status: 'confirmed', source: 'api', externalId: externalId(c) }).onConflictDoNothing();
        confirmedCents = c.netCents;
        r.confirmadas++;
      }
      // Estorno: o que já foi confirmado menos o que vale agora (0 se cancelada), descontado o que já foi estornado.
      const vale = c.status === 'cancelled' ? 0 : c.netCents;
      const falta = confirmedCents - reversedCents - vale;
      if (confirmedCents > 0 && falta > 0) {
        const month = bahiaMonth(now);
        await tx.insert(budgetMonths).values({ month }).onConflictDoNothing();
        await tx.insert(revenueEntries).values({ platform: 'shopee', month, amountCents: falta, status: 'reversed', source: 'api', externalId: `${externalId(c)}-estorno-${reversedCents + falta}` }).onConflictDoNothing();
        reversedCents += falta;
        r.estornos++;
      }
      const values = {
        platform: 'shopee' as const, externalId: externalId(c), status: c.status, purchasedAt: c.purchasedAt, completedAt: c.completedAt,
        netCents: c.netCents, confirmedCents, reversedCents, utmContent: c.utmContent || null, itemIds: c.itemIds, publicationId, listingId,
        raw: c.raw as object, updatedAt: now,
      };
      if (atual) await tx.update(conversions).set(values).where(eq(conversions.id, atual.id));
      else await tx.insert(conversions).values(values);
    });
  }
  if (Number(antes?.n ?? 0) === 0 && r.novas > 0) {
    await deps.alert('conversoes.primeira', 'Primeira conversão da Shopee no relatório. Confira no painel de afiliados se a comissão líquida (netCommission) e o status batem com o que o Core gravou (fuco metricas semana).', 'conversoes.primeira');
  }
  return r;
}
