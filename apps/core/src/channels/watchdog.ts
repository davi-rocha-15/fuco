// Vigia da conexão do WhatsApp (P14): com o canal ligado, confere `connectionState` a cada N minutos. Fora de
// `open` (ou Evolution fora do ar) → o canal pausa sozinho e avisa 1 vez (a pausa só avisa na transição).
// Reforça a conferência que o publicador já faz antes de cada envio. Falha aqui nunca derruba o Core.
export function startWhatsappWatchdog(o: {
  everyMs: number;
  ligado: () => Promise<boolean>;
  conexao: () => Promise<string>;
  pausar: (motivo: string) => Promise<boolean>;
  warn: (e: Record<string, unknown>) => void;
}): { stop(): void; runOnce(): Promise<void> } {
  let running = false;
  async function runOnce() {
    if (running) return;
    running = true;
    try {
      if (!(await o.ligado())) return;
      let estado: string;
      try {
        estado = await o.conexao();
      } catch (e) {
        estado = `evolution_fora: ${e instanceof Error ? e.message : String(e)}`.slice(0, 160);
      }
      if (estado !== 'open' && (await o.pausar(estado.startsWith('evolution_fora') ? estado : `desconectado:${estado}`))) {
        o.warn({ type: 'whatsapp.pausado_pelo_vigia', estado });
      }
    } catch (e) {
      o.warn({ type: 'whatsapp.vigia_falhou', err: e instanceof Error ? e.message : String(e) });
    } finally {
      running = false;
    }
  }
  const timer = setInterval(() => void runOnce(), o.everyMs);
  timer.unref();
  return { stop: () => clearInterval(timer), runOnce };
}
