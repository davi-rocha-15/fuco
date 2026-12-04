// P29: um pedido por vez no portal, no ritmo do limite (20/h, 20–90 s entre um e outro), com teto de tempo.
import type { Resultado } from './classificar.js';
import type { Limite } from './limite.js';

export interface FilaDeps {
  limite: Limite;
  agora: () => number;
  dormir: (ms: number) => Promise<void>;
  gerar: (productUrl: string) => Promise<Resultado>;
  timeoutMs: number;
}

export function criarFila(d: FilaDeps) {
  let cauda: Promise<unknown> = Promise.resolve();
  async function um(productUrl: string): Promise<Resultado> {
    const w = d.limite.espera(d.agora());
    if (w > 0) await d.dormir(w);
    d.limite.registrar(d.agora());
    let t: NodeJS.Timeout | undefined;
    const tempo = new Promise<Resultado>((ok) => { t = setTimeout(() => ok({ ok: false, reason: 'timeout' }), d.timeoutMs); });
    try {
      return await Promise.race([d.gerar(productUrl).catch((): Resultado => ({ ok: false, reason: 'timeout' })), tempo]);
    } finally {
      clearTimeout(t);
    }
  }
  return {
    pedir(productUrl: string): Promise<Resultado> {
      const r = cauda.then(() => um(productUrl));
      cauda = r.catch(() => undefined);
      return r;
    },
  };
}
