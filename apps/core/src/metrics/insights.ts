// P20: insights do Instagram (Graph API, login unificado). Só leitura.
// - Mídia: GET /{media-id}/insights?metric=...  O período volta sempre `lifetime` (chamada real, v27.0).
// - Story com menos de 5 espectadores: erro 10 "Not enough viewers" para a chamada INTEIRA (chamada real; a doc
//   fala por métrica). Não é falha: todas as métricas ficam null.
// - Métrica que não volta no `data` = null (a doc: "returns an empty data set instead of 0").
// - Token ou permissão → CanalIndisponivel (como na P15). Limite de taxa → LimiteDeTaxa (o coletor para e espera).
import { CanalIndisponivel } from '../channels/erros.js';
import { MetaError, type MetaIgClient } from '../channels/meta-ig.js';
import type { MidiaKind } from './schedule.js';

export class LimiteDeTaxa extends Error {
  constructor(readonly esperaMin: number) {
    super(`limite de taxa da Graph API (esperar ${esperaMin} min)`);
    this.name = 'LimiteDeTaxa';
  }
}

export interface Insights {
  values: Record<string, number | null>;
  raw: unknown;
}

type Linha = { name?: unknown; values?: { value?: unknown }[]; total_value?: { value?: unknown } };

function valores(body: Record<string, unknown>, metricas: string[]): Record<string, number | null> {
  const data = (Array.isArray(body.data) ? body.data : []) as Linha[];
  const out: Record<string, number | null> = Object.fromEntries(metricas.map((m) => [m, null]));
  for (const d of data) {
    if (typeof d.name !== 'string' || !(d.name in out)) continue;
    const v = d.total_value?.value ?? d.values?.[0]?.value;
    out[d.name] = typeof v === 'number' && Number.isFinite(v) ? v : null;
  }
  return out;
}

const POUCOS_ESPECTADORES = /not enough viewers/i;

function traduzir(e: unknown, meta: Pick<MetaIgClient, 'uso'>, metricas: string[]): Insights | never {
  if (e instanceof MetaError) {
    if (e.code === 10 && POUCOS_ESPECTADORES.test(e.message)) return { values: Object.fromEntries(metricas.map((m) => [m, null])), raw: { error: 'not_enough_viewers' } };
    if (e.tipo === 'limite') throw new LimiteDeTaxa(meta.uso()?.esperaMin ?? 0);
    if (e.tipo === 'token' || e.tipo === 'permissao') throw new CanalIndisponivel(`instagram_insights:${e.tipo}`);
  }
  throw e;
}

export async function fetchMediaInsights(meta: Pick<MetaIgClient, 'insightsMidia' | 'uso'>, mediaId: string, _kind: MidiaKind, metricas: string[]): Promise<Insights> {
  try {
    const body = await meta.insightsMidia(mediaId, metricas);
    return { values: valores(body, metricas), raw: body };
  } catch (e) {
    return traduzir(e, meta, metricas);
  }
}

export async function fetchAccountInsights(meta: Pick<MetaIgClient, 'insightsConta' | 'uso'>, metricas: string[], since: Date, until: Date): Promise<Insights> {
  try {
    const body = await meta.insightsConta(metricas, since, until);
    return { values: valores(body, metricas), raw: body };
  } catch (e) {
    return traduzir(e, meta, metricas);
  }
}
