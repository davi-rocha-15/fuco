// P20: relógio das métricas. A cada `cicloMin`: insights vencidos. Uma vez por dia, depois da hora da config:
// conta do dia anterior e conversões da Shopee. Falha nunca derruba o Core.
import { bahiaDay } from '../time.js';
import type { CollectResult } from './collector.js';
import { inicioDiaBahia } from './collector.js';
import type { MetricasConfig } from './config.js';

const bahiaHour = (d: Date): number => Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'America/Bahia', hour: '2-digit', hour12: false }).format(d));

export function startMetricasTick(o: {
  cfg: MetricasConfig;
  now: () => Date;
  collectDue?: (() => Promise<CollectResult>) | undefined;
  collectAccountDay?: ((day: string) => Promise<boolean>) | undefined;
  syncConversions?: (() => Promise<unknown>) | undefined;
  log: (e: Record<string, unknown>) => void;
  warn: (e: Record<string, unknown>) => void;
}): { stop(): void; runOnce(): Promise<void> } {
  let running = false;
  let contaDia = '';
  let convDia = '';
  const falhou = (type: string, e: unknown) => o.warn({ type, err: e instanceof Error ? e.message.slice(0, 300) : String(e) });
  async function runOnce() {
    if (running) return;
    running = true;
    try {
      const now = o.now();
      const hoje = bahiaDay(now);
      try {
        await o.collectDue?.();
      } catch (e) {
        falhou('metricas.ciclo_falhou', e);
      }
      if (o.collectAccountDay && bahiaHour(now) >= o.cfg.conta.hora && contaDia !== hoje) {
        contaDia = hoje;
        try {
          await o.collectAccountDay(bahiaDay(new Date(inicioDiaBahia(hoje).getTime() - 12 * 3_600_000)));
        } catch (e) {
          falhou('metricas.conta_falhou', e);
        }
      }
      if (o.syncConversions && bahiaHour(now) >= o.cfg.conversoes.hora && convDia !== hoje) {
        convDia = hoje;
        try {
          const r = await o.syncConversions();
          o.log({ type: 'conversoes.sync', r });
        } catch (e) {
          falhou('conversoes.sync_falhou', e);
        }
      }
    } finally {
      running = false;
    }
  }
  const timer = setInterval(() => void runOnce(), o.cfg.cicloMin * 60_000);
  timer.unref();
  return { stop: () => clearInterval(timer), runOnce };
}
