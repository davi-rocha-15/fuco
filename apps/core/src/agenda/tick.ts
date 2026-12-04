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

/**
 * P13c: relógio do planejador por canal (de hora em hora): cada canal ligado completa a agenda com os aprovados que
 * ainda não saíram nele. Roda 1 vez logo ao subir (`firstDelayMs`). Falha nunca derruba o Core.
 */
export function startPlanejador(o: {
  svc: { planejarCanais(): Promise<{ enfileirados: number; agendados: number }> };
  everyMs: number;
  firstDelayMs?: number;
  log: (e: Record<string, unknown>) => void;
  warn: (e: Record<string, unknown>) => void;
}): { stop(): void; runOnce(): Promise<void> } {
  let running = false;
  async function runOnce() {
    if (running) return;
    running = true;
    try {
      const r = await o.svc.planejarCanais();
      o.log({ type: 'agenda.planejador_tick', ...r });
    } catch (e) {
      o.warn({ type: 'agenda.planejador_falhou', err: e instanceof Error ? e.message : String(e) });
    } finally {
      running = false;
    }
  }
  const timer = setInterval(() => void runOnce(), o.everyMs);
  timer.unref();
  const first = o.firstDelayMs !== undefined ? setTimeout(() => void runOnce(), o.firstDelayMs) : undefined;
  first?.unref();
  return {
    stop: () => {
      clearInterval(timer);
      if (first) clearTimeout(first);
    },
    runOnce,
  };
}
