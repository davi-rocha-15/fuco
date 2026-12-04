// P29: ritmo do portal. No máximo `porHora` links numa janela móvel de 1 h e, entre um e outro, uma espera
// aleatória de `esperaMinMs` a `esperaMaxMs` (sorteada uma vez por intervalo).

export interface Limite {
  /** Quanto esperar (ms) antes do próximo pedido, a partir de `agora`. 0 = pode já. */
  espera(agora: number): number;
  /** Um pedido saiu em `agora`. */
  registrar(agora: number): void;
}

export function criarLimite(o: { porHora: number; esperaMinMs: number; esperaMaxMs: number; random?: () => number }): Limite {
  const random = o.random ?? Math.random;
  const feitos: number[] = [];
  let gap = 0;
  const HORA = 3_600_000;
  return {
    espera(agora) {
      while (feitos.length > 0 && feitos[0]! <= agora - HORA) feitos.shift();
      if (feitos.length === 0) return 0;
      const pelaPausa = feitos.at(-1)! + gap - agora;
      const pelaJanela = feitos.length >= o.porHora ? feitos[feitos.length - o.porHora]! + HORA - agora : 0;
      return Math.max(0, Math.floor(pelaPausa), pelaJanela);
    },
    registrar(agora) {
      feitos.push(agora);
      gap = o.esperaMinMs + random() * (o.esperaMaxMs - o.esperaMinMs);
    },
  };
}
