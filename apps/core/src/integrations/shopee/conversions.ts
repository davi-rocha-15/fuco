import type { ShopeeClient } from './client.js';

/**
 * ⚠️ NÃO VERIFICADO (P05b): a conta não tem pedidos, só a resposta vazia foi vista. Campos tirados do
 * schema real. "Confirmada" = todos os pedidos da conversão em COMPLETED; valor = netCommission.
 * Nenhum job grava isto em /v1/revenue enquanto um pedido real não confirmar campo e formato.
 */
export interface Conversion {
  externalId: string;
  amountCents: number;
  status: 'confirmed' | 'pending';
}

const BAHIA_OFFSET_H = 3; // America/Bahia = UTC−3, sem horário de verão desde 2012

/** Início e fim (inclusive) do mês em America/Bahia, em segundos Unix. */
export function monthRangeBahia(month: string): { start: number; end: number } {
  const m = /^(\d{4})-(\d{2})$/.exec(month);
  const y = Number(m?.[1]);
  const mo = Number(m?.[2]);
  if (!m || mo < 1 || mo > 12) throw new RangeError('mês no formato AAAA-MM');
  const start = Date.UTC(y, mo - 1, 1, BAHIA_OFFSET_H) / 1000;
  const end = Date.UTC(y, mo, 1, BAHIA_OFFSET_H) / 1000 - 1;
  return { start, end };
}

/** Decimal com ponto → centavos, truncando a 3ª casa em diante (comissão pode vir com 3 casas). */
function commissionCents(s: unknown): number | null {
  const m = /^(\d+)(?:\.(\d+))?$/.exec(typeof s === 'string' ? s.trim() : '');
  if (!m) return null;
  const c = Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0').slice(0, 2));
  return Number.isSafeInteger(c) ? c : null;
}

const PAGE = 50;
const MAX_PAGES = 100;

interface RawConversion {
  conversionId?: unknown;
  netCommission?: unknown;
  orders?: { orderStatus?: unknown }[];
}

export async function fetchConfirmedConversions(client: ShopeeClient, month: string): Promise<Conversion[]> {
  const { start, end } = monthRangeBahia(month);
  const out: Conversion[] = [];
  let scrollId: string | undefined;
  for (let i = 0; i < MAX_PAGES; i++) {
    const decl = `$start: Int64, $end: Int64, $limit: Int${scrollId ? ', $scrollId: String' : ''}`;
    const args = `completeTimeStart: $start, completeTimeEnd: $end, orderStatus: COMPLETED, limit: $limit${scrollId ? ', scrollId: $scrollId' : ''}`;
    const query = `query (${decl}) { conversionReport(${args}) { nodes { conversionId netCommission orders { orderStatus } } pageInfo { hasNextPage scrollId } } }`;
    const data = await client.graphql<{
      conversionReport?: { nodes?: RawConversion[]; pageInfo?: { hasNextPage?: boolean; scrollId?: string | null } };
    }>('conversionReport', query, { start: String(start), end: String(end), limit: PAGE, scrollId }); // Int64 como string
    const c = data.conversionReport;
    if (!c || !Array.isArray(c.nodes)) throw new Error('shopee conversionReport: resposta sem nodes');
    for (const n of c.nodes) {
      const amountCents = commissionCents(n.netCommission);
      if (amountCents === null) throw new Error('shopee conversionReport: netCommission ilegível');
      const id = n.conversionId;
      if (typeof id !== 'number' && typeof id !== 'string') throw new Error('shopee conversionReport: conversionId ausente');
      const orders = Array.isArray(n.orders) ? n.orders : [];
      const done = orders.length > 0 && orders.every((o) => o.orderStatus === 'COMPLETED');
      out.push({ externalId: `shopee-conv-${id}`, amountCents, status: done ? 'confirmed' : 'pending' });
    }
    if (!c.pageInfo?.hasNextPage || !c.pageInfo.scrollId) return out;
    scrollId = c.pageInfo.scrollId;
  }
  throw new Error('shopee conversionReport: páginas demais');
}
