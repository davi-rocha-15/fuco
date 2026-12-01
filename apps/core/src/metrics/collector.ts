// P20: coletor de insights do Instagram. Roda a cada `cicloMin` no Core.
// - Reel: 1 h, 24 h, 7 d e 28 d depois de publicar; story: a cada 2 h, a última antes de 24 h (config/metricas.json).
// - Story com coleta pendente depois de 24 h: linha `perdida`, NENHUMA chamada, e 1 alerta por dia (não por story).
// - Limite de taxa (doc: "Calls within 24 hours = 4800 * Number of Impressions", por app e usuário): no máximo
//   `maxChamadasPorCiclo` por ciclo; para quando o X-Business-Use-Case-Usage passa de `usoMaxPct`; erro de limite
//   pausa a coleta pela espera do cabeçalho (mínimo `esperaLimiteMin`).
// - Token ou permissão: para o ciclo e avisa 1 vez por dia; o slot fica pendente.
import { and, eq, gte, inArray, isNotNull, max } from 'drizzle-orm';
import type { Alert } from '../alerts.js';
import { CanalIndisponivel } from '../channels/erros.js';
import type { Db } from '../db/client.js';
import { accountMetrics, metrics, publications } from '../db/schema.js';
import { bahiaDay } from '../time.js';
import type { MetricasConfig } from './config.js';
import { LimiteDeTaxa, type Insights } from './insights.js';
import { proximaAcao, type MidiaKind } from './schedule.js';

export interface InsightsDeps {
  midia: (mediaId: string, kind: MidiaKind, metricas: string[]) => Promise<Insights>;
  conta: (metricas: string[], since: Date, until: Date) => Promise<Insights>;
  uso: () => { pct: number; esperaMin: number } | null;
}

export interface CollectResult {
  coletadas: number;
  perdidas: number;
  erros: number;
  parado?: 'max_chamadas' | 'uso_alto' | 'limite' | 'pausado' | 'canal_indisponivel';
}

const H = 3_600_000;
const KIND: Record<string, MidiaKind> = { instagram_reels: 'reel', instagram_stories: 'story' };

/** Início do dia `AAAA-MM-DD` em America/Bahia (UTC−3, sem horário de verão desde 2012). */
export const inicioDiaBahia = (day: string): Date => new Date(`${day}T03:00:00.000Z`);

export function createMetricsCollector(deps: {
  db: Db;
  cfg: MetricasConfig;
  insights: InsightsDeps;
  now: () => Date;
  alert: Alert;
  log: (o: Record<string, unknown>) => void;
}) {
  const { db, cfg } = deps;
  let pausadoAte = 0;

  async function collectDue(): Promise<CollectResult> {
    const now = deps.now();
    const r: CollectResult = { coletadas: 0, perdidas: 0, erros: 0 };
    const janela = new Date(now.getTime() - (Math.max(...cfg.reels.coletasHoras) + 48) * H);
    const pubs = await db
      .select({ id: publications.id, channel: publications.channel, externalId: publications.externalId, publishedAt: publications.publishedAt })
      .from(publications)
      .where(and(eq(publications.network, 'instagram'), eq(publications.dryRun, false), isNotNull(publications.externalId), inArray(publications.channel, ['instagram_reels', 'instagram_stories']), gte(publications.publishedAt, janela)))
      .orderBy(publications.publishedAt);
    if (pubs.length === 0) return r;
    const ult = await db
      .select({ id: metrics.publicationId, slot: max(metrics.slotH) })
      .from(metrics)
      .where(inArray(metrics.publicationId, pubs.map((p) => p.id)))
      .groupBy(metrics.publicationId);
    const ultimo = new Map(ult.map((u) => [u.id, u.slot === null ? null : Number(u.slot)]));

    let chamadas = 0;
    for (const p of pubs) {
      const kind = KIND[p.channel!]!;
      const a = proximaAcao(p.publishedAt, kind, ultimo.get(p.id) ?? null, now, cfg);
      if (a.acao === 'nada') continue;
      if (a.acao === 'perdida') {
        await db.insert(metrics).values({ publicationId: p.id, kind, source: 'instagram', status: 'perdida', slotH: a.slotH, collectedAt: now });
        r.perdidas++;
        continue;
      }
      // Coletar: travas do limite de taxa antes de cada chamada.
      if (now.getTime() < pausadoAte) {
        r.parado = 'pausado';
        continue;
      }
      if (chamadas >= cfg.maxChamadasPorCiclo) {
        r.parado = 'max_chamadas';
        continue;
      }
      const uso = deps.insights.uso();
      if (uso && uso.pct >= cfg.usoMaxPct) {
        r.parado = 'uso_alto';
        continue;
      }
      chamadas++;
      const metricas = kind === 'reel' ? cfg.reels.metricas : cfg.stories.metricas;
      try {
        const ins = await deps.insights.midia(p.externalId!, kind, metricas);
        const v = ins.values;
        await db.insert(metrics).values({
          publicationId: p.id, kind, source: 'instagram', status: 'ok', slotH: a.slotH, collectedAt: now,
          values: v, raw: ins.raw as object, views: v.views ?? null, likes: v.likes ?? null, comments: v.comments ?? null,
        });
        r.coletadas++;
      } catch (e) {
        if (e instanceof LimiteDeTaxa) {
          pausadoAte = now.getTime() + Math.max(e.esperaMin, cfg.esperaLimiteMin) * 60_000;
          r.parado = 'limite';
          deps.log({ type: 'metricas.limite', esperaMin: Math.max(e.esperaMin, cfg.esperaLimiteMin) });
          continue;
        }
        if (e instanceof CanalIndisponivel) {
          r.parado = 'canal_indisponivel';
          await deps.alert('metricas.instagram', `Métricas do Instagram paradas: ${e.motivo}. Confira o token e a permissão instagram_manage_insights.`, `metricas.instagram.indisponivel.${bahiaDay(now)}`);
          break;
        }
        // Erro de uma mídia só (apagada, id inválido): grava `erro` neste slot e segue; o próximo slot tenta de novo.
        await db.insert(metrics).values({ publicationId: p.id, kind, source: 'instagram', status: 'erro', slotH: a.slotH, collectedAt: now, raw: { err: e instanceof Error ? e.message.slice(0, 300) : String(e) } });
        r.erros++;
      }
    }
    if (r.perdidas > 0) {
      await deps.alert('metricas.story.perdida', `Métricas de story perdidas (${r.perdidas}): a coleta não rodou antes de 24 h. Depois disso a Meta não entrega mais.`, `metricas.story.perdida.${bahiaDay(now)}`);
    }
    if (r.coletadas + r.perdidas + r.erros > 0 || r.parado) deps.log({ type: 'metricas.ciclo', ...r });
    return r;
  }

  /** Insights da conta de um dia (America/Bahia). false = já coletado. */
  async function collectAccountDay(day: string): Promise<boolean> {
    const [ja] = await db.select({ id: accountMetrics.id }).from(accountMetrics).where(and(eq(accountMetrics.source, 'instagram'), eq(accountMetrics.day, day)));
    if (ja) return false;
    const since = inicioDiaBahia(day);
    const ins = await deps.insights.conta(cfg.conta.metricas, since, new Date(since.getTime() + 24 * H));
    const r = await db.insert(accountMetrics).values({ source: 'instagram', day, values: ins.values, raw: ins.raw as object, collectedAt: deps.now() }).onConflictDoNothing().returning({ id: accountMetrics.id });
    return r.length > 0;
  }

  return { collectDue, collectAccountDay, pausadoAte: () => pausadoAte };
}
