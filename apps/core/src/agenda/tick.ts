// Relógio do despacho (P13): de minuto em minuto confere os itens vencidos. Falha nunca derruba o Core.
import type { DespachoResult } from './service.js';

export function startDespacho(o: {
  svc: { despachar(): Promise<DespachoResult> };
  everyMs: number;
  log: (e: Record<string, unknown>) => void;
  warn: (e: Record<string, unknown>) => void;
}): { stop(): void; runOnce(): Promise<void> } {
  let running = false;
  async function runOnce() {
    if (running) return;
    running = true;
    try {
      const r = await o.svc.despachar();
      if (Object.values(r).some((n) => n > 0)) o.log({ type: 'agenda.despacho', ...r });
    } catch (e) {
      o.warn({ type: 'agenda.despacho_falhou', err: e instanceof Error ? e.message : String(e) });
    } finally {
      running = false;
    }
  }
  const timer = setInterval(() => void runOnce(), o.everyMs);
  timer.unref();
  return { stop: () => clearInterval(timer), runOnce };
}
