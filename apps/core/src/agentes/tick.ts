// Relógio dos agentes (P12): de poucos em poucos minutos avança o que for determinístico. Falha nunca derruba o Core.
import { bahiaDay } from '../time.js';
import type { AgentesConfig } from './config.js';
import type { AgentesService } from './service.js';

const bahiaHHMM = (d: Date): string => new Intl.DateTimeFormat('en-GB', { timeZone: 'America/Bahia', hour: '2-digit', minute: '2-digit', hour12: false }).format(d);
const bahiaHour = (d: Date): number => Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'America/Bahia', hour: '2-digit', hour12: false }).format(d));

export function startAgentesTick(o: {
  svc: Pick<AgentesService, 'confirmarSeParado' | 'preparar' | 'processarPedidos' | 'resumoDiario' | 'buscaAgendada'>;
  cfg: AgentesConfig;
  now: () => Date;
  log: (e: Record<string, unknown>) => void;
  warn: (e: Record<string, unknown>) => void;
}): { stop(): void; runOnce(): Promise<void> } {
  let running = false;
  let resumoDia = '';
  let ultimaBusca = '';
  /** P13c: o último horário de busca que já chegou hoje (America/Bahia); cada horário roda 1 vez. */
  async function buscaAgendada(now: Date) {
    const b = o.cfg.buscaAgendada;
    if (!b.ligada) return;
    const agora = bahiaHHMM(now);
    const vencido = [...b.horarios].sort().filter((h) => h <= agora).pop();
    if (!vencido) return;
    const chave = `${bahiaDay(now)} ${vencido}`;
    if (chave === ultimaBusca) return;
    ultimaBusca = chave; // falha também conta: tenta de novo só no próximo horário (não martela a Shopee)
    try {
      const r = await o.svc.buscaAgendada();
      o.log({ type: 'agentes.busca_agendada_tick', horario: vencido, ...r });
    } catch (e) {
      o.warn({ type: 'agentes.busca_agendada_falhou', horario: vencido, err: e instanceof Error ? e.message : String(e) });
    }
  }
  async function runOnce() {
    if (running) return;
    running = true;
    try {
      await buscaAgendada(o.now());
      const reserva = await o.svc.confirmarSeParado();
      if (reserva) o.log({ type: 'agentes.reserva', ...reserva });
      const prep = await o.svc.preparar();
      const ped = await o.svc.processarPedidos();
      if (prep.started + prep.packaged + prep.failed + ped.started + ped.packaged > 0) o.log({ type: 'agentes.tick', prep, ped });
      const now = o.now();
      if (bahiaHour(now) >= o.cfg.resumoHora && resumoDia !== bahiaDay(now)) {
        const r = await o.svc.resumoDiario();
        resumoDia = bahiaDay(now);
        if (r.sent > 0) o.log({ type: 'agentes.resumo', sent: r.sent });
      }
    } catch (e) {
      o.warn({ type: 'agentes.tick_falhou', err: e instanceof Error ? e.message : String(e) });
    } finally {
      running = false;
    }
  }
  const timer = setInterval(() => void runOnce(), o.cfg.tickMin * 60_000);
  timer.unref();
  return { stop: () => clearInterval(timer), runOnce };
}
