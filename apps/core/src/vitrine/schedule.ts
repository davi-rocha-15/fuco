// Agendador da sincronização: de hora em hora, sem nunca derrubar o Core. Falha (Cloudflare fora do ar, token errado,
// Shopee lenta) vira um log e a rodada seguinte tenta de novo. Uma rodada por vez: se uma demora, as próximas são puladas.
import type { SyncResult } from './sync.js';

export type VitrineSyncEvent =
  | { type: 'vitrine.sync.ok'; products: number; shopeeCalls: number; recheckFailed: number; ms: number }
  | { type: 'vitrine.sync.failed'; error: string }
  | { type: 'vitrine.sync.skipped' };

export interface ScheduleOptions {
  run: () => Promise<SyncResult>;
  intervalMs: number;
  /** Primeira rodada logo depois da subida (o Core precisa estar de pé). */
  firstDelayMs: number;
  log: (e: VitrineSyncEvent) => void;
}

export function startVitrineSync(o: ScheduleOptions): { stop(): void } {
  let running = false;
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const tick = async () => {
    if (stopped) return;
    timer = setTimeout(() => void tick(), o.intervalMs);
    timer.unref?.();
    if (running) { o.log({ type: 'vitrine.sync.skipped' }); return; }
    running = true;
    const t0 = Date.now();
    try {
      const r = await o.run();
      o.log({ type: 'vitrine.sync.ok', ...r, ms: Date.now() - t0 });
    } catch (err) {
      // Só o texto do erro (o D1Error já vem sem token). Nada de objeto de requisição.
      o.log({ type: 'vitrine.sync.failed', error: err instanceof Error ? err.message : String(err) });
    } finally {
      running = false;
    }
  };
  timer = setTimeout(() => void tick(), o.firstDelayMs);
  timer.unref?.();
  return { stop() { stopped = true; if (timer) clearTimeout(timer); } };
}
